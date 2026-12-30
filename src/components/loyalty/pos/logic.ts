import { collection, getDocs, limit, query } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import type { CartItem, Product } from '@/types';
import type { ProgramConfig, SaleLoyalty } from '@/lib/loyalty/config';
import type { PosCard } from '@/lib/loyalty/server/cards';
import { evaluate, type EngineLine, type EvaluateResult } from '@/lib/loyalty/engine';
import { parseLoyaltyCode } from '@/lib/loyalty/codes';
import { formatBalance } from '@/lib/loyalty/units';
import { posCall } from './api';
import type { Removed } from './usePosLoyalty';

export const readCode = parseLoyaltyCode;
/** Kód bez okrasy, jak se uloží na doklad pořízený offline. */
export const storedCode = (raw: string) => raw.trim().replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 80);
/** Pokladna dostává nastavení bez vzhledu a textů; výpočet je nepotřebuje. */
export const configOf = (card: PosCard) => card.config as unknown as ProgramConfig;
export const balanceText = (card: PosCard) => formatBalance(Math.max(0, card.state.balance), card.state.unit);

export function compute(i: { card: PosCard; cart: CartItem[]; products: Product[]; storeId: string; now: Date; rewardIds: string[]; removed: Removed[]; accepted: boolean; discount: { type: 'percentage' | 'amount'; value: number } | null }): EvaluateResult {
  const cats = new Map(i.products.map((p) => [p.id, p.category]));
  const lines: EngineLine[] = i.cart.map((c, index) => ({ index, productId: c.productId, name: c.productName, price: c.price, quantity: c.quantity, category: cats.get(c.productId) ?? null }));
  return evaluate({ config: configOf(i.card), card: i.card.state, lines, storeId: i.storeId, now: i.now, rewardIds: i.rewardIds, removedRuleIds: i.removed.map((r) => r.ruleId), manual: i.discount, hold: !i.card.verified && !i.accepted });
}

export function buildSale(card: PosCard, r: EvaluateResult, removed: Removed[], accepted: boolean): SaleLoyalty {
  // Do dokladu patří jen odebrané slevy, které by zákazník teď opravdu dostal.
  const cut = removed.filter((x) => r.hits.some((h) => h.ruleId === x.ruleId)).map(({ ruleId, reason }) => ({ ruleId, reason }));
  return {
    programId: card.programId, cardId: card.cardId, label: card.name, number: card.number, unit: card.state.unit,
    discounts: r.discounts, discountTotal: r.discountTotal, earned: r.earned, spent: r.spent, balanceAfter: card.state.balance + r.earned - r.spent,
    ...(cut.length ? { removed: cut } : {}),
    ...(r.held.length ? { unverified: 'held' as const } : !card.verified && accepted && r.discounts.some((d) => d.kind === 'rule') ? { unverified: 'accepted' as const } : {}),
  };
}
export const buildOfflineSale = (programId: string, o: { code: string; number?: string }): SaleLoyalty => ({
  programId, cardId: '', code: o.code, label: 'Karta načtená bez internetu', ...(o.number ? { number: o.number } : {}), unit: 'points', discounts: [], discountTotal: 0, earned: 0, spent: 0, balanceAfter: null,
});

/** Doklady, které se nestihly připsat (výpadek internetu, zavřená pokladna). Prázdná fronta = jedno levné čtení. */
export async function flushQueue(storeId: string, ownerUid?: string) {
  const uid = ownerUid || auth.currentUser?.uid;
  if (!uid) return;
  const snap = await getDocs(query(collection(db, 'users', uid, 'stores', storeId, 'state', 'loyalty', 'loyaltyOutbox'), limit(1)));
  if (!snap.empty) await posCall(storeId, 'flush', {}, ownerUid);
}
