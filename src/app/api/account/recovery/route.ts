import { randomBytes, randomInt } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { checkRecent, factorBinding } from '@/lib/accountSecurity';
import { HttpError } from '@/lib/eet/db';
import { reply, errorReply, parseJson } from '@/lib/eet/http';
import { clientIp, rateLimit, sha256 } from '@/lib/loyalty/server/core';
import { securityNotice } from '@/lib/securityMail';

export const runtime = 'nodejs';
export const preferredRegion = 'fra1';
export const maxDuration = 30;

const lookup = z.object({
  email: z.string().trim().email().max(254),
  backup: z
    .string()
    .max(50)
    .transform((s) => s.replace(/[\s-]/g, '').toLowerCase())
    .pipe(z.string().regex(/^[0-9a-f]{24}$/)),
});
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('generate') }),
  lookup.extend({ action: z.literal('send') }),
  lookup.extend({ action: z.literal('recover'), pin: z.string().regex(/^\d{8}$/) }),
]);
const denied = () => new HttpError(403, 'invalid', 'Údaje pro obnovu neplatí nebo kód vypršel.');
export async function POST(request: Request) {
  try {
    const b = await parseJson(request, schema);
    const records = adminDb.collection('accountRecovery');
    if (b.action === 'generate') {
      const bearer = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
      const session = bearer && (await adminAuth.verifyIdToken(bearer, true).catch(() => null));
      if (!session) throw denied();
      const user = await adminAuth.getUser(session.uid);
      const factor = checkRecent(session, user);
      if (!factor || !user.emailVerified || !user.email || user.multiFactor?.enrolledFactors.length !== 1)
        throw denied();
      await rateLimit('recovery-create:' + user.uid, 5, 3600);
      const codes = Array.from({ length: 10 }, () => randomBytes(12).toString('hex'));
      await records.doc(user.uid).set({ factor, hashes: codes.map((c) => sha256(c)), createdAt: Timestamp.now() });
      await securityNotice(
        user.email,
        'Pro váš účet byla vytvořena nová sada záložních kódů. Pokud jste o ni nežádali, změňte si heslo a zkontrolujte přihlášená zařízení.',
      );
      return reply({ codes: codes.map((c) => c.match(/.{4}/g)!.join('-')) });
    }
    await rateLimit('recovery-ip:' + clientIp(request), 30, 900);
    await rateLimit('recovery-email:' + b.email.toLowerCase(), 10, 900);
    const user = await adminAuth.getUserByEmail(b.email).catch(() => null);
    if (!user?.emailVerified || !user.email || user.disabled || user.multiFactor?.enrolledFactors.length !== 1)
      throw denied();
    const factor = factorBinding(user);
    const ref = records.doc(user.uid);
    const hash = sha256(b.backup);
    const pin = b.action === 'send' ? String(randomInt(100000000)).padStart(8, '0') : b.pin;
    const digest = sha256(hash + ':' + pin);
    const accepted = await adminDb.runTransaction(async (tx) => {
      const d = (await tx.get(ref)).data();
      if (!d || !factor || d.factor !== factor || !d.hashes.includes(hash)) return false;
      if (b.action === 'send') {
        if (d.sent && Date.now() - d.sent < 60000)
          throw new HttpError(429, 'wait', 'Počkejte minutu, než si vyžádáte další kód.');
        tx.update(ref, { digest, sent: Date.now(), attempts: 0, email: user.email });
        return true;
      }
      if (!d.sent || d.email !== user.email || Date.now() - d.sent >= 600000 || d.attempts >= 5) return false;
      if (d.digest !== digest) {
        tx.update(ref, { attempts: d.attempts + 1 });
        return false;
      }
      // Po obnově stará sada ani staré TOTP nesmějí zůstat platné.
      tx.delete(ref);
      return true;
    });
    if (!accepted) throw denied();
    if (b.action === 'send') {
      if (
        !(await securityNotice(
          user.email,
          `Kód pro vypnutí dvoufázového ověření je ${pin}. Platí 10 minut. Nikomu ho nesdělujte. Pokud jste o obnovu nežádali, okamžitě vyměňte záložní kódy a heslo.`,
        ))
      )
        throw new HttpError(502, 'delivery', 'Kód se nepodařilo odeslat. Zkuste to za minutu.');
      return reply({ sent: true });
    }
    const latest = await adminAuth.getUser(user.uid);
    if (latest.disabled || !latest.emailVerified || latest.email !== user.email || factorBinding(latest) !== factor)
      throw denied();
    await adminAuth.revokeRefreshTokens(user.uid);
    const keys = await adminDb.collection('accountPasskeys').where('uid', '==', user.uid).get();
    await Promise.all(keys.docs.map((k) => k.ref.delete()));
    await adminAuth.updateUser(user.uid, { multiFactor: { enrolledFactors: null } });
    await securityNotice(
      user.email,
      'Proběhla obnova účtu. Dvoufázové ověření bylo vypnuto a klíče i záložní kódy odebrány. Po přihlášení si ochranu znovu nastavte. Pokud jste o obnovu nežádali, změňte si ihned heslo.',
    );
    return reply({ recovered: true });
  } catch (e) {
    if (e instanceof HttpError || e instanceof z.ZodError) return errorReply(e, 'account/recovery');
    return reply({ error: 'Obnovu se nepodařilo dokončit. Zkuste to znovu.' }, 500);
  }
}
