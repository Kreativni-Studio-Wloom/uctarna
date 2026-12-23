import 'server-only';
import { after } from 'next/server';
import { cookies, headers } from 'next/headers';
import { ZodError } from 'zod';
import { reply } from '@/lib/eet/http';
import { LOYALTY_HOST } from '../config';
import { HttpError } from './core';
import { ConfigError } from './programs';
import { processEvents } from './notify';
import { SESSION_COOKIE, sessionCustomer } from './customers';

export function loyaltyError(e: unknown, context: string) {
  if (e instanceof ConfigError) return reply({ error: e.message, code: e.code, issues: e.issues }, 400);
  if (e instanceof HttpError) return reply({ error: e.message, code: e.code }, e.status);
  if (e instanceof ZodError) return reply({ error: e.issues.map((i) => i.message).slice(0, 2).join(' · ') || 'Neplatná data', code: 'invalid_input', issues: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400);
  console.error(`Věrnostní karty ${context}:`, e);
  return reply({ error: 'Něco se pokazilo. Zkuste to prosím znovu.', code: 'internal' }, 500);
}
/** Rozešle události po odpovědi, ať na ně pokladna ani zákazník nečekají. */
export function dispatch(ids: string[]) {
  const list = ids.filter(Boolean);
  if (list.length) after(() => processEvents(list).catch((e) => console.error('Věrnostní karty: události', e)));
}

/** Původ stránky z hlaviček. Přepsané adresy (vernostni.uctarna.eu) mají Host veřejné domény. */
export function originOf(request: Request): string {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? new URL(request.url).host;
  const proto = request.headers.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto.split(',')[0]}://${host}`;
}
/** Změny přijímá jen z vlastní stránky (cookie je navíc SameSite=Lax). */
export function assertSameOrigin(request: Request) {
  const o = request.headers.get('origin');
  if (o && o !== originOf(request)) throw new HttpError(403, 'bad_origin', 'Požadavek přišel z cizí stránky.');
  if (!request.headers.get('content-type')?.includes('application/json')) throw new HttpError(415, 'bad_type', 'Čekáme JSON.');
}
export const sessionCookie = (token: string, maxAge: number) => ({ name: SESSION_COOKIE, value: token, httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/', maxAge });

export async function currentCustomer() {
  return sessionCustomer((await cookies()).get(SESSION_COOKIE)?.value);
}
/** Na vlastní doméně jsou adresy bez předpony, jinde (dev, náhled) pod /vernostni. */
export async function linkBase(): Promise<string> {
  const h = await headers();
  const host = (h.get('x-forwarded-host') ?? h.get('host') ?? '').split(':')[0];
  return host === LOYALTY_HOST ? '' : '/vernostni';
}
