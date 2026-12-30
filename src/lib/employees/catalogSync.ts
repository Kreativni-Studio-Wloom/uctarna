import 'server-only';
import { FieldValue, type Transaction } from 'firebase-admin/firestore';
import { ID_RE, parseSalePath, paths, type Db } from '@/lib/eet/db';
import { isQuickSaleProductId } from '@/lib/quickSaleId';

type Item = { productId: string; quantity: number; cost?: number | null };

// Read before allocating a receipt number. Apply only if the sale is committed.
export async function prepareCatalogSync(tx: Transaction, db: Db, uid: string, storeId: string,
  items: Item[], authoritative = false) {
  const quantities = new Map<string, number>();
  for (const item of items) {
    if (typeof item?.productId !== 'string' || !ID_RE.test(item.productId) ||
        isQuickSaleProductId(item.productId) || !Number.isFinite(item.quantity)) continue;
    quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
  }
  const products = await Promise.all([...quantities.keys()].map(id => tx.get(db.doc(paths.product(uid, storeId, id)))));
  const costs = new Map<string, number>();
  for (const product of products) {
    const data = product.data();
    const cost = data?.cost ?? data?.purchasePrice;
    if (typeof cost === 'number' && Number.isFinite(cost)) costs.set(product.ref.id, cost);
  }
  return {
    items: items.map(item => {
      if (!item || (!authoritative && typeof item.cost === 'number')) return item;
      const cost = costs.get(item.productId);
      if (authoritative) {
        const clean = { ...item } as Item & { purchasePrice?: number };
        delete clean.purchasePrice;
        return { ...clean, cost: cost ?? null };
      }
      return cost === undefined ? item : { ...item, cost };
    }),
    apply() {
      for (const product of products) {
        if (product.exists) tx.update(product.ref, {
          soldCount: FieldValue.increment(quantities.get(product.ref.id)!),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    },
  };
}

export async function syncPendingSale(db: Db, uid: string, storeId: string, saleId: string) {
  const ref = db.doc(paths.sale(uid, storeId, saleId));
  return db.runTransaction(async tx => {
    const sale = (await tx.get(ref)).data();
    if (sale?.catalogSyncPending !== true || sale.eet || sale.pendingNumber ||
        !Array.isArray(sale.items) || sale.items.length > 500) return false;
    const sync = await prepareCatalogSync(tx, db, uid, storeId, sale.items, true);
    sync.apply();
    tx.update(ref, { items: sync.items, catalogSyncPending: false });
    return true;
  });
}

// Backstop for clients closed before the Firestore write was acknowledged.
export async function syncPendingCatalog(db: Db) {
  const pending = await db.collectionGroup('sales').where('catalogSyncPending', '==', true).limit(50).get();
  for (let i = 0; i < pending.docs.length; i += 5) {
    await Promise.all(pending.docs.slice(i, i + 5).map(async doc => {
      const path = parseSalePath(doc.ref.path);
      if (path) await syncPendingSale(db, path.uid, path.storeId, path.saleId);
    }));
  }
}
