import 'server-only';
import { verifyStorePin } from '@/lib/profit-pin-server';
import { col, db, HttpError, sha256 } from './core';
import { pragueParts } from '../engine';

/*
 * PIN vedoucího u zásahů s věrnostními kartami. Volají ho jen routy pokladny a administrace,
 * MCP má vlastní oprávnění.
 */

/**
 * `strict` = akce rozdává body nebo vynáší data, takže bez nastaveného PINu nejde vůbec.
 * Jinak platí: prodejna bez PINu ho nevyžaduje.
 */
export async function requireManager(uid: string, storeId: string, pin: string | undefined, o: { strict: boolean }): Promise<void> {
  const r = await verifyStorePin(`${uid}_${storeId}`, pin ?? '');
  if (!r.ok) throw new HttpError(pin ? r.status ?? 403 : 403, pin ? 'bad_pin' : 'pin_required', pin ? r.error ?? 'Nesprávný PIN.' : 'Potvrďte PINem vedoucího.');
  if (r.unset && o.strict) throw new HttpError(403, 'pin_not_set', 'Nejdřív si nastavte PIN vedoucího: Nastavení, Pokročilé, Soukromí zisku.');
}

/** Ruční úprava bez PINu: vejde se do denního součtu úprav programu? Místo se rovnou odečte. */
export async function adjustFits(pid: string, delta: number, limit: number): Promise<boolean> {
  const amount = Math.abs(delta);
  if (!Number.isFinite(amount) || limit <= 0 || amount > limit) return false;
  const ref = col.rate().doc(sha256(`adjust:${pid}:${pragueParts(new Date()).day}`).slice(0, 40));
  return db.runTransaction(async (t) => {
    const used = ((await t.get(ref)).data()?.n as number) ?? 0;
    if (used + amount > limit) return false;
    t.set(ref, { n: used + amount, exp: new Date(Date.now() + 2 * 86_400_000).toISOString() });
    return true;
  });
}
