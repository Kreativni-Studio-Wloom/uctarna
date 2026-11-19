import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { isValidIco, TERMS_VERSION } from '@/lib/legal';
import { lookupAres } from '@/lib/ares';
import { sendServiceEmail } from '@/lib/mailer';
import { welcomeEmail } from '@/lib/legalEmails';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'fra1';

const Body = z.object({
  ico: z.string().transform((s) => s.replace(/\s/g, '')),
  accept: z.literal(true),
  source: z.enum(['registration', 'update']).default('update'),
});

/**
 * POST /api/account/consent – záznam souhlasu s podmínkami (a DPA) do legalConsents/{uid}.
 * Zapisuje jen server; klient dokument smí jen číst (firestore.rules).
 */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const body = await parseJson(request, Body);
    if (!isValidIco(body.ico)) throw new HttpError(400, 'invalid_ico', 'IČO není platné (8 číslic s kontrolní číslicí).');

    const ares = await lookupAres(body.ico);
    if (ares.status === 'not_found') {
      throw new HttpError(422, 'ico_not_found', 'Subjekt s tímto IČO v registru ARES neexistuje.');
    }
    const companyName = ares.status === 'found' ? ares.companyName : null;

    const user = await adminAuth.getUser(uid);
    const ref = adminDb.collection('legalConsents').doc(uid);
    const before = await ref.get();
    const now = Timestamp.now();

    await ref.set(
      {
        uid,
        email: user.email ?? null,
        termsVersion: TERMS_VERSION,
        acceptedAt: FieldValue.serverTimestamp(),
        ico: body.ico,
        companyName,
        aresVerified: ares.status === 'found',
        history: FieldValue.arrayUnion({
          termsVersion: TERMS_VERSION,
          acceptedAt: now,
          ico: body.ico,
          companyName,
          source: body.source,
          userAgent: (request.headers.get('user-agent') ?? '').slice(0, 300),
        }),
        ...(before.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
      },
      { merge: true }
    );

    let emailSent = false;
    if (!before.exists && user.email) {
      try {
        await sendServiceEmail({ to: user.email, ...welcomeEmail({ ico: body.ico, companyName, acceptedAt: now.toDate() }) });
        emailSent = true;
      } catch (e) {
        console.error('account/consent: uvítací e-mail se nepodařilo odeslat', e instanceof Error ? e.message : e);
      }
    }

    return reply({ ok: true, termsVersion: TERMS_VERSION, companyName, aresVerified: ares.status === 'found', emailSent });
  } catch (e) {
    return errorReply(e, 'account/consent');
  }
}
