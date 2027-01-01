import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { checkRecent, factorBinding } from '@/lib/accountSecurity';
import { securityNotice } from '@/lib/securityMail';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { HttpError } from '@/lib/eet/db';
import { errorReply, parseJson, reply } from '@/lib/eet/http';
import { clientIp, rateLimit } from '@/lib/loyalty/server/core';

export const runtime = 'nodejs';
export const preferredRegion = 'fra1';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,1400}$/);
const proof = z.object({ challengeId: id, response: z.object({ id }).passthrough() });
const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('remove'), id }),
  z.object({ action: z.literal('startLogin') }),
  z.object({ action: z.literal('startAdd') }),
  proof.extend({ action: z.literal('login') }),
  proof.extend({ action: z.literal('add'), name: z.string().trim().min(1).max(60) }),
]);

const denied = () => new HttpError(403, 'passkey_failed', 'Klíč nelze použít. Přihlaste se heslem.');
async function owner(request: Request, recent: boolean) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  const session = token && (await adminAuth.verifyIdToken(token, true).catch(() => null));
  if (
    !session ||
    (recent && (session.firebase.sign_in_provider !== 'password' || Date.now() / 1000 - session.auth_time > 300))
  )
    throw new HttpError(401, 'reauth', 'Ověřte znovu své heslo.');
  const user = await adminAuth.getUser(session.uid);
  if (recent) checkRecent(session, user);
  return user;
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get('origin');
    if (
      !origin ||
      !(
        origin === 'https://app.uctarna.eu' ||
        origin === 'https://uctarna-sandbox-7f29.vercel.app' ||
        (process.env.NODE_ENV !== 'production' && /^http:\/\/localhost(:\d+)?$/.test(origin))
      )
    )
      throw denied();
    const rpID = new URL(origin).hostname;
    const body = await parseJson(request, Body);
    const keys = adminDb.collection('accountPasskeys');
    const challenges = adminDb.collection('accountChallenges');
    const anonymous = body.action === 'startLogin' || body.action === 'login';
    if (anonymous) await rateLimit('merchant-key:' + clientIp(request), 100, 900);
    const user = anonymous ? null : await owner(request, body.action !== 'list');
    const uid = user?.uid ?? null;
    const binding = user ? factorBinding(user) : null;
    if (user && body.action === 'remove') {
      await rateLimit('merchant-remove:' + user.uid, 15, 900);
      await adminDb.runTransaction(async (tx) => {
        const ref = keys.doc(body.id);
        if ((await tx.get(ref)).data()?.uid !== uid) throw denied();
        tx.delete(ref);
      });
      if (user.email)
        await securityNotice(
          user.email,
          'Z účtu byl odebrán přístupový klíč. Pokud jste změnu neprovedli vy, zkontrolujte přihlášení a změňte si heslo.',
        );
      return reply({ ok: true });
    }
    if (user && body.action === 'list') {
      const rows = await keys.where('uid', '==', uid).get();
      return reply({
        keys: rows.docs.map((d) => ({
          id: d.id,
          name: d.data().name,
          created: d.data().created,
          active: (d.data().binding ?? null) === binding,
          lastUsed: d.data().lastUsed ?? null,
        })),
      });
    }
    if (user && (!user.emailVerified || !user.email)) throw denied();
    if (body.action === 'startAdd' || body.action === 'startLogin') {
      if (uid) await rateLimit('merchant-add:' + uid, 15, 900);
      const existing = user ? (await keys.where('uid', '==', uid).get()).docs : [];
      if (existing.length >= 10) throw new HttpError(400, 'limit', 'Nejdřív některý klíč odeberte.');
      const options = user
        ? await generateRegistrationOptions({
            rpID,
            rpName: 'Účtárna',
            userID: new TextEncoder().encode(user.uid),
            userName: user.email!,
            excludeCredentials: existing.map((d) => ({ id: d.id })),
            authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
          })
        : await generateAuthenticationOptions({ rpID, userVerification: 'required' });
      const ref = challenges.doc();
      await ref.set({
        uid,
        origin,
        binding,
        challenge: options.challenge,
        expiresAt: Timestamp.fromMillis(Date.now() + 180000),
      });
      return reply({ challengeId: ref.id, options });
    }
    if (body.action !== 'login' && body.action !== 'add') throw denied();
    const expectedChallenge = await adminDb.runTransaction(async (tx) => {
      const ref = challenges.doc(body.challengeId);
      const data = (await tx.get(ref)).data();
      if (
        !data ||
        data.uid !== uid ||
        data.origin !== origin ||
        data.binding !== binding ||
        data.expiresAt.toMillis() <= Date.now()
      )
        throw denied();
      tx.delete(ref);
      return data.challenge as string;
    });
    const check = { expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true };
    if (body.action === 'add') {
      const result = await verifyRegistrationResponse({
        ...check,
        response: body.response as unknown as RegistrationResponseJSON,
      }).catch(() => null);
      if (!result?.verified || !uid) throw denied();
      const { credential } = result.registrationInfo;
      await adminDb.runTransaction(async (tx) => {
        tx.create(keys.doc(id.parse(credential.id)), {
          uid,
          binding,
          name: body.name,
          created: Date.now(),
          counter: credential.counter,
          publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        });
      });
      if (user?.email)
        await securityNotice(
          user.email,
          'K účtu byl přidán přístupový klíč. Pokud jste změnu neprovedli vy, klíč ihned odeberte a změňte heslo.',
        );
      return reply({ ok: true });
    }
    const ref = keys.doc(body.response.id);
    const keyOwner = await adminDb.runTransaction(async (tx) => {
      const key = (await tx.get(ref)).data();
      if (!key) throw denied();
      const result = await verifyAuthenticationResponse({
        ...check,
        response: body.response as unknown as AuthenticationResponseJSON,
        credential: { id: ref.id, publicKey: Buffer.from(key.publicKey, 'base64url'), counter: key.counter },
      }).catch(() => null);
      if (!result?.verified) throw denied();
      tx.update(ref, { counter: result.authenticationInfo.newCounter, lastUsed: Date.now() });
      return { uid: key.uid as string, binding: key.binding ?? null };
    });
    // Custom tokens do not run Firebase's second factor challenge.
    const accountId = keyOwner.uid;
    const account = await adminAuth.getUser(accountId);
    if (account.disabled || !account.emailVerified || factorBinding(account) !== keyOwner.binding) throw denied();
    return reply({ token: await adminAuth.createCustomToken(accountId), email: account.email });
  } catch (e) {
    return errorReply(e, 'account/passkeys');
  }
}
