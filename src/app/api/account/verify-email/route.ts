import { randomInt } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { clientIp, rateLimit, sha256 } from '@/lib/loyalty/server/core';
import { sendServiceEmail } from '@/lib/mailer';
import { verificationEmail } from '@/lib/legalEmails';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'fra1';
export const maxDuration = 30;

const CODE_MS = 30 * 60_000;
const RESEND_MS = 60_000;
const MAX_ATTEMPTS = 5;

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), resend: z.boolean().default(false) }),
  z.object({ action: z.literal('confirm'), code: z.string().regex(/^\d{6}$/) }),
]);

interface Pending { email: string; codeHash: string; attempts: number; sentAt: Timestamp; expiresAt: Timestamp }

/**
 * POST /api/account/verify-email – potvrzení e-mailu účtu šestimístným kódem.
 * Stav je v emailVerifications/{uid} (jen server), prošlé kódy maže /api/account/retention.
 */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const body = await parseJson(request, Body);
    const user = await adminAuth.getUser(uid);
    if (user.emailVerified) return reply({ verified: true });
    const email = user.email;
    if (!email) throw new HttpError(400, 'no_email', 'Účet nemá e-mail.');
    const ref = adminDb.collection('emailVerifications').doc(uid);

    if (body.action === 'confirm') {
      const ok = await adminDb.runTransaction(async (t) => {
        const d = (await t.get(ref)).data() as Pending | undefined;
        if (!d || d.email !== email || d.expiresAt.toMillis() < Date.now() || d.attempts >= MAX_ATTEMPTS) return false;
        if (d.codeHash !== sha256(`${uid}:${body.code}`)) {
          t.update(ref, { attempts: d.attempts + 1 });
          return false;
        }
        return true;
      });
      if (!ok) throw new HttpError(400, 'bad_code', 'Kód neplatí nebo vypršel. Zkontrolujte ho, nebo si pošlete nový.');
      await adminAuth.updateUser(uid, { emailVerified: true });
      await ref.delete();
      return reply({ verified: true });
    }

    // Opakované otevření obrazovky neposílá další e-mail, dokud platí předchozí kód.
    const active = (d: Pending | undefined) => !!d && d.email === email && d.expiresAt.toMillis() > Date.now() && d.attempts < MAX_ATTEMPTS;
    const check = (d: Pending | undefined) => {
      if (active(d) && !body.resend) return true;
      if (d && d.email === email && Date.now() - d.sentAt.toMillis() < RESEND_MS) throw new HttpError(429, 'too_soon', 'Kód jsme právě poslali. Další si můžete nechat poslat za minutu.');
      return false;
    };
    if (check((await ref.get()).data() as Pending | undefined)) return reply({ verified: false, sent: false });
    await rateLimit(`account-mail:${uid}`, 6, 3600);
    await rateLimit(`account-mail-to:${email.toLowerCase()}`, 6, 3600);
    await rateLimit(`account-mail-ip:${clientIp(request)}`, 20, 3600);

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const reserved = await adminDb.runTransaction(async (t) => {
      if (check((await t.get(ref)).data() as Pending | undefined)) return false;
      t.set(ref, { email, codeHash: sha256(`${uid}:${code}`), attempts: 0, sentAt: Timestamp.now(), expiresAt: Timestamp.fromMillis(Date.now() + CODE_MS) } satisfies Pending);
      return true;
    });
    if (reserved) {
      try {
        await sendServiceEmail({ to: email, ...verificationEmail({ code }) });
      } catch (e) {
        await ref.delete();
        console.error('account/verify-email: kód se nepodařilo odeslat', e instanceof Error ? e.message : e);
        throw new HttpError(502, 'mail_failed', 'E-mail se nepodařilo odeslat. Zkontrolujte adresu a zkuste to znovu.');
      }
    }
    return reply({ verified: false, sent: reserved });
  } catch (e) {
    return errorReply(e, 'account/verify-email');
  }
}
