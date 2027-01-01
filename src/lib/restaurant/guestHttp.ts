import 'server-only';
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { HttpError } from '@/lib/eet/db';
import { GUEST_ORDER_COOKIE_PREFIX } from './guestStore';

export function guestJson(body: object, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export function guestErrorReply(e: unknown, context: string): NextResponse {
  if (e instanceof HttpError) {
    return guestJson({ error: e.message, code: e.code }, e.status);
  }
  if (e instanceof ZodError) {
    const msg =
      e.issues
        .map((i) => i.message)
        .slice(0, 2)
        .join(' · ') || 'Neplatná data požadavku.';
    return guestJson(
      {
        error: msg,
        code: 'invalid_input',
        issues: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
      400,
    );
  }
  const type = e instanceof Error ? e.name : 'unknown';
  console.error('Restaurant guest', context, type);
  if (type === 'StripePermissionError' && context.startsWith('stripe/') && !context.includes('webhook')) {
    return guestJson(
      {
        error: 'Stripe nepovolil propojení. Kontaktujte podporu Účtárny a uveďte kód stripe_access.',
        code: 'stripe_access',
      },
      502,
    );
  }
  return guestJson({ error: 'Něco se pokazilo. Zkuste to prosím znovu.', code: 'internal' }, 500);
}

export function parseCookieHeader(cookieHeader: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        map.set(key, decodeURIComponent(val));
      } catch {
        map.set(key, val);
      }
    }
  }
  return map;
}

export function readOrderSecret(
  request: Request,
  orderId: string,
  explicitSecret?: string | null,
): string | null {
  const header = request.headers.get('x-guest-order-secret')?.trim();
  if (header) return header;
  if (explicitSecret?.trim()) return explicitSecret.trim();
  const cookies = parseCookieHeader(request.headers.get('cookie'));
  return cookies.get(`${GUEST_ORDER_COOKIE_PREFIX}${orderId}`) ?? null;
}

export function setGuestCookie(res: NextResponse, name: string, value: string, maxAgeSec: number): void {
  res.cookies.set({
    name,
    value,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: Math.max(60, Math.round(maxAgeSec)),
  });
}
