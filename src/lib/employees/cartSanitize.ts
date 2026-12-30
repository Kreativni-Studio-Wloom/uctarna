import type { CartItem } from '@/types';

/**
 * Odstraní nákupní cenu (`cost`, `purchasePrice`) z položky košíku.
 * Používá se před zápisem do sdíleného stavu pokladny (`state/cart`, `pendingPurchases`,
 * `state/sumup/sumupPending`), aby se přes sdílený košík nedostaly nákupní ceny
 * k zaměstnancům bez oprávnění `reportsProfit`.
 */
export function stripCostFromCartItem<T extends Record<string, unknown>>(item: T): Omit<T, 'cost' | 'purchasePrice'> {
  const out = { ...item };
  delete out.cost;
  delete out.purchasePrice;
  return out;
}

export function stripCostFromCartItems(items: CartItem[]): CartItem[] {
  return items.map((item) => stripCostFromCartItem(item as unknown as Record<string, unknown>) as unknown as CartItem);
}
