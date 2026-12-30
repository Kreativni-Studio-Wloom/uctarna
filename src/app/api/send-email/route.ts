import { requirePlan } from '@/lib/server/plan';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { adminAuth } from '@/lib/firebase-admin';
import { ID_RE } from '@/lib/eet/db';
import { assertEmailVerified, authenticate } from '@/lib/eet/http';
import { resolveStoreAccess } from '@/lib/employees/server';
import { generateEmailContent, reportSubject, type EmailReportData } from '@/lib/email';
import { HttpError, rateLimit } from '@/lib/loyalty/server/core';
import { sendServiceEmail } from '@/lib/mailer';
import { SmtpConfigError } from '@/lib/smtp-config';

export const runtime = 'nodejs';

const PER_DAY = 100;

// NaN a nekonečno se v JSON mění na null.
const num = z.number().nullish().transform((v) => v ?? 0);
const text = (max: number) => z.string().max(max);
const vatRow = z.object({ rate: num, base: num, vat: num, gross: num });
const reportSchema = z.object({
  storeName: text(200), period: text(60), startDate: text(60), endDate: text(60),
  totalSales: num, salesInCZK: num, salesInEUR: num, cashSales: num, cardSales: num, qrSales: num, customerCount: num, totalCosts: num, totalProfit: num,
  totalDiscounts: num, salesWithDiscount: num, totalTips: num, numCashSales: num, numCardSales: num, numQrSales: num, totalItemsSold: num,
  productSummary: z.array(z.object({ name: text(500), quantity: num, unitPrice: num, totalPrice: num, totalProfit: num })).max(5000),
  testSales: z.object({ count: num, amount: num, note: text(300), rows: z.array(z.object({ documentId: text(200), time: text(60), paymentMethod: text(60), amount: num })).max(5000) }).optional(),
  vatBreakdown: z.object({ rows: z.array(vatRow).max(20), base: num, vat: num, gross: num }).optional(),
});
const schema = z.union([
  z.object({ test: z.literal(true) }),
  z.object({
    report: reportSchema,
    actionName: text(200).optional(),
    storeId: z.string().regex(ID_RE).optional(),
    ownerUid: z.string().regex(ID_RE).optional(),
  }),
]);

/**
 * POST /api/send-email – uzávěrka na e-mail přihlášeného účtu. Adresáta ani obsah klient neurčuje:
 * pošle jen čísla uzávěrky a zprávu z nich složí server. Přes náš SMTP tak nejde rozesílat nic jiného.
 */
export async function POST(request: NextRequest) {
  try {
    const uid = await authenticate(request);
    if (!uid) return NextResponse.json({ error: 'Přihlaste se znovu' }, { status: 401 });

    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Neplatná data uzávěrky' }, { status: 400 });
    const user = await adminAuth.getUser(uid);
    const to = user.email;
    if (!to) return NextResponse.json({ error: 'Účet nemá e-mail' }, { status: 400 });
    assertEmailVerified(user);

    let canSeeProfit = true;
    if (!('test' in parsed.data) && parsed.data.storeId) {
      const access = await resolveStoreAccess(uid, parsed.data.storeId, parsed.data.ownerUid, {
        requireAll: ['reportsView', 'reportsClose'],
      });
      canSeeProfit = access.isOwner || access.permissions.reportsProfit;
    } else {
      await requirePlan(uid);
    }

    await rateLimit(`report-mail:${uid}`, PER_DAY, 86_400);

    if ('test' in parsed.data) {
      await sendServiceEmail({ to, subject: 'Test e-mailu', html: '<h1>Test e-mailu</h1><p>Odesílání z Účtárny funguje.</p>', text: 'Odesílání z Účtárny funguje.' });
    } else {
      const rawReport = parsed.data.report as EmailReportData;
      const report: EmailReportData = canSeeProfit
        ? rawReport
        : {
            ...rawReport,
            totalCosts: 0,
            totalProfit: 0,
            productSummary: rawReport.productSummary.map((p) => ({ ...p, totalProfit: 0 })),
          };
      const actionName = parsed.data.actionName?.trim() || undefined;
      await sendServiceEmail({
        to,
        subject: reportSubject(report, actionName),
        ...generateEmailContent(report, actionName, { hideProfit: !canSeeProfit }),
      });
    }
    return NextResponse.json({ success: true, message: 'E-mail byl odeslán' });
  } catch (error) {
    if (error instanceof HttpError) {
      return NextResponse.json({ error: error.code === 'rate_limited' ? 'Dnešní limit e-mailů je vyčerpaný.' : error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof SmtpConfigError) {
      console.error('❌ send-email API: SMTP není nakonfigurováno, chybí:', error.missing.join(', '));
      return NextResponse.json({ error: 'Odesílání e-mailů není na serveru nakonfigurováno. Kontaktujte správce.' }, { status: 500 });
    }
    console.error('❌ Error in send-email API:', error);
    return NextResponse.json({ error: 'E-mail se nepodařilo odeslat.' }, { status: 500 });
  }
}
