import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { ID_RE } from '@/lib/eet/db';
import { isQuickSaleProductId } from '@/lib/quickSaleId';

/**
 * Serverově doplní nákupní cenu (`cost`) k položkám dokladu z katalogu `products`,
 * pokud ji položka ještě nemá (např. prodej od zaměstnance bez `reportsProfit` nebo ze sdíleného košíku).
 * Nikdy se nevrací v odpovědi klientovi bez `reportsProfit`.
 */
export async function hydrateSaleItemCosts<T extends { productId?: string; cost?: number | null }>(
  db: Firestore,
  ownerUid: string,
  storeId: string,
  items: T[]
): Promise<T[]> {
  const missingIds = new Set<string>();
  for (const item of items) {
    if (
      typeof item.cost !== 'number' &&
      typeof item.productId === 'string' &&
      item.productId &&
      !isQuickSaleProductId(item.productId) &&
      ID_RE.test(item.productId)
    ) {
      missingIds.add(item.productId);
    }
  }
  if (missingIds.size === 0) return items;

  const costMap = new Map<string, number>();
  const entries = await Promise.allSettled(
    Array.from(missingIds).map(async (pid) => {
      const snap = await db.doc(`users/${ownerUid}/stores/${storeId}/products/${pid}`).get();
      if (!snap.exists) return;
      const c = snap.data()?.cost ?? snap.data()?.purchasePrice;
      if (typeof c === 'number' && Number.isFinite(c)) {
        costMap.set(pid, c);
      }
    })
  );
  void entries;

  if (costMap.size === 0) return items;
  return items.map((item) => {
    if (typeof item.cost === 'number' || !item.productId) return item;
    const resolved = costMap.get(item.productId);
    return resolved !== undefined ? { ...item, cost: resolved } : item;
  });
}
