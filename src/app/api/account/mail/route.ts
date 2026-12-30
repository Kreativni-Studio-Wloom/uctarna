import { after } from 'next/server';
import { z } from 'zod';
import { adminAuth } from '@/lib/firebase-admin';
import { HttpError } from '@/lib/eet/db';
import { parseJson, reply } from '@/lib/eet/http';
import { clientIp, rateLimit } from '@/lib/loyalty/server/core';
import { accountActionEmail } from '@/lib/legalEmails';
import { sendServiceEmail } from '@/lib/mailer';
import { securityNotice } from '@/lib/securityMail';

export const runtime = 'nodejs';
export const preferredRegion = 'fra1';
export const maxDuration = 60;

const input = z.object({ action: z.enum(['reset', 'change']), email: z.string().trim().email().max(254) });

async function verifiedAddress(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  const session = token && (await adminAuth.verifyIdToken(token, true).catch(() => null));
  const denied = new HttpError(401, 'reauth', 'Ověřte znovu své heslo.');
  if (
    !session ||
    session.firebase.sign_in_provider !== 'password' ||
    !session.auth_time ||
    Date.now() / 1000 - session.auth_time > 300
  )
    throw denied;
  const user = await adminAuth.getUser(session.uid);
  if (
    !user.email ||
    user.email !== session.email ||
    !user.emailVerified ||
    user.disabled ||
    (user.multiFactor?.enrolledFactors.length && !session.firebase.sign_in_second_factor)
  )
    throw denied;
  await rateLimit('change-address:' + user.uid, 5, 3600);
  return user.email;
}

async function deliver(email: string, current?: string) {
  try {
    const original = current
      ? await adminAuth.generateVerifyAndChangeEmailLink(current, email)
      : await adminAuth.generatePasswordResetLink(email);
    const code = new URL(original).searchParams.get('oobCode');
    if (!code) throw new Error();
    // Fragment se neposílá do HTTP logů ani v hlavičce Referer. Host není z požadavku.
    const url = new URL('/ucet/potvrzeni', process.env.STRIPE_APP_URL || 'https://app.uctarna.eu');
    url.hash = new URLSearchParams({ code }).toString();
    await sendServiceEmail({ to: email, ...accountActionEmail(current ? 'change' : 'reset', url.href) });
    if (current)
      await securityNotice(
        current,
        'Někdo požádal o změnu přihlašovacího e-mailu. Změna vyžaduje potvrzení na nové adrese.',
      );
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code !== 'auth/user-not-found' && code !== 'auth/email-already-exists')
      console.error('account_action_delivery_failed');
  }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({}, 415);
    const { email, action } = await parseJson(request, input);
    await rateLimit('account-actions-ip:' + clientIp(request), 25, 3600);
    const current = action === 'change' ? await verifiedAddress(request) : undefined;
    if (current?.toLowerCase() === email.toLowerCase()) return reply({}, 400);
    await rateLimit(`account-action:${action}:${email.toLowerCase()}`, 5, 3600);
    // Stejná odpověď i doba zpracování bez ohledu na existenci cílové adresy.
    after(() => deliver(email, current));
    return reply({ accepted: true }, 202);
  } catch (e) {
    if (e instanceof HttpError) return reply({ code: e.code }, e.status);
    if (e instanceof z.ZodError) return reply({}, 400);
    console.error('account_action_request_failed');
    return reply({}, 503);
  }
}
