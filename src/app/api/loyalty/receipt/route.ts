import { currentCustomer } from '@/lib/loyalty/server/http';
import { getProgram, programBySlug } from '@/lib/loyalty/server/programs';
import { db, saleDoc, storeDoc, txCol, type TxDoc } from '@/lib/loyalty/server/core';
import { customerTx } from '@/lib/loyalty/server/view';
import { missing, receiptResponse } from '@/lib/receiptResponse';
import type { Sale, Store } from '@/types';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const slug = params.get('slug') ?? '';
  const id = params.get('tx') ?? '';
  if (!/^[a-z0-9-]{1,100}$/.test(slug) || !/^[\w-]{1,200}$/.test(id)) return missing();
  const session = await currentCustomer();
  if (!session) return missing();
  const resolved = await programBySlug(slug);
  const p = resolved && await getProgram(resolved.program.id, true);
  if (!p?.published?.showReceipts) return missing();
  const cardId = session.customer.cards[p.id];
  if (!cardId) return missing();
  const tx = (await txCol(p.id).doc(id).get()).data() as TxDoc | undefined;
  if (!tx || tx.id !== id || tx.cardId !== cardId || !tx.storeId || !customerTx(tx, p).receipt) return missing();
  const [shop, snap] = await db.getAll(storeDoc(p.ownerUid, tx.storeId), saleDoc(p.ownerUid, tx.storeId, id));
  const sale = snap.data() as Sale | undefined;
  if (!shop.exists || !sale || sale.isTest || sale.copiedFrom ||
      sale.loyalty?.programId !== p.id || sale.loyalty.cardId !== cardId) return missing();
  return receiptResponse({ ...sale, id }, shop.data() as Store);
}
