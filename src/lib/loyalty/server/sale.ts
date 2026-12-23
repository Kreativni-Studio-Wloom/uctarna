import 'server-only';
import { after } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { saleLoyaltySchema, type SaleLoyalty } from '../config';

/*
 * Napojení dokladů na věrnostní karty. Záznam ve frontě se zapisuje ve stejné transakci jako doklad,
 * takže se připsání nemůže ztratit; samotný výpočet běží až po odpovědi a pokladnu nezdrží.
 */

export const loyaltyOutboxPath = (uid: string, storeId: string, saleId: string) => `users/${uid}/stores/${storeId}/state/loyalty/loyaltyOutbox/${saleId}`;
export const outboxEntry = (op: 'settle' | 'reverse', saleId: string, reason?: string) => ({ op, saleId, at: FieldValue.serverTimestamp(), ...(reason ? { reason } : {}) });

/** Údaje o kartě z nedůvěryhodného vstupu; poškozené se zahodí, doklad se uloží bez nich. */
export function parseSaleLoyalty(v: unknown): SaleLoyalty | undefined {
  if (!v) return undefined;
  const r = saleLoyaltySchema.safeParse(v);
  return r.success ? r.data : undefined;
}

function later(label: string, job: () => Promise<unknown>) {
  const run = () => job().then(() => undefined, (e) => console.error(`Věrnostní karty: ${label} odloženo do fronty`, e));
  try { after(run); } catch { void run(); }
}
async function announce(ids: string[]) {
  if (ids.length) await (await import('./notify')).processEvents(ids);
}
export const settleLater = (uid: string, storeId: string, saleId: string) => later('připsání', async () => announce((await (await import('./cards')).settleSale(uid, storeId, saleId)).eventIds));
export const reverseLater = (uid: string, storeId: string, saleId: string, reason: string) => later('vrácení', async () => announce((await (await import('./cards')).reverseSale(uid, storeId, saleId, reason)).eventIds));
