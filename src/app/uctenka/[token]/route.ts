import { createHash } from 'node:crypto';
import { adminDb } from '@/lib/firebase-admin';
import { paths } from '@/lib/eet/db';
import { receiptResponse, missing } from '@/lib/receiptResponse';
import type { Sale, Store } from '@/types';
export const dynamic = 'force-dynamic';
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return missing();
  const link = (
    await adminDb.collection('receiptLinks').doc(createHash('sha256').update(token).digest('hex')).get()
  ).data();
  if (!link || !(link.expires > Date.now())) return missing();
  const storeRef = adminDb.doc(paths.store(link.uid, link.storeId));
  const [shop, snap] = await adminDb.getAll(storeRef, storeRef.collection('sales').doc(link.saleId));
  if (!shop.exists || !snap.createTime?.isEqual(link.created) || snap.get('isTest')) return missing();
  const store = shop.data() as Store;
  const sale = { ...snap.data(), id: snap.id } as Sale;
  return receiptResponse(sale, store);
}
