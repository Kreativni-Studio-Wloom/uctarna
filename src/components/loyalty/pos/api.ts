'use client';

import { getIdTokenOrNull } from '@/lib/eetClient';

/* Volání věrnostního API z pokladny. Lehký modul, smí do základního balíku. */

export class LoyaltyApiError extends Error {
  constructor(message: string, public code: string, public status = 0) { super(message); }
}

/** Bez odpovědi do 8 s bere pokladna kartu jako načtenou offline a nezdržuje frontu. */
const TIMEOUT_MS = 8000;

export async function posCall<T>(storeId: string, action: string, args: Record<string, unknown> = {}, ownerUid?: string): Promise<T> {
  const go = async (fresh: boolean) =>
    fetch('/api/loyalty/pos', {
      method: 'POST', cache: 'no-store', keepalive: action === 'settle' || action === 'reverse' || action === 'release',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getIdTokenOrNull(4000, fresh)}` },
      body: JSON.stringify({ action, storeId, ...(ownerUid ? { ownerUid } : {}), ...args }), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  let r: Response;
  try {
    r = await go(false);
    if (r.status === 401) r = await go(true);
  } catch {
    throw new LoyaltyApiError('Není připojení k internetu.', 'offline');
  }
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new LoyaltyApiError(b.error ?? 'Něco se pokazilo. Zkuste to znovu.', b.code ?? (r.status >= 500 ? 'offline' : 'http'), r.status);
  return b as T;
}

/** Stálé ID této pokladny, aby si po obnovení stránky nezablokovala vlastní kartu. */
export function posSession(): string {
  const key = 'uctarna_pokladna_id';
  try {
    const old = localStorage.getItem(key);
    if (old) return old;
    const id = crypto.randomUUID();
    localStorage.setItem(key, id);
    return id;
  } catch {
    return 'pokladna-bez-uloziste';
  }
}

/** Připsání / vrácení hned po dokladu. Když nevyjde, dožene to fronta (pokladna nebo cron). */
export const settleSale = (storeId: string, saleId: string, ownerUid?: string) => posCall(storeId, 'settle', { saleId }, ownerUid).catch(() => undefined);
export const reverseSale = (storeId: string, saleId: string, reason = 'Doklad smazán', ownerUid?: string) => posCall(storeId, 'reverse', { saleId, reason }, ownerUid).catch(() => undefined);
