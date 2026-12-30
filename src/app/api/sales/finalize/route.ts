import { adminDb } from '@/lib/firebase-admin';
import { serializeEet } from '@/lib/eet/db';
import { finalizeInputSchema, finalizeSale } from '@/lib/eet/finalize';
import { settleLater } from '@/lib/loyalty/server/sale';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { assertStorePermission, resolveStoreAccess } from '@/lib/employees/server';

export const runtime = 'nodejs';
// EET (SPCSS, CZ): z výchozího regionu Vercelu (iad1, USA) spojení nenavázalo (UND_ERR_CONNECT_TIMEOUT), běžet v EU.
export const preferredRegion = 'fra1';
export const dynamic = 'force-dynamic';

/**
 * POST /api/sales/finalize – uložení prodeje u prodejny se zapnutým EET.
 * Tělo: { storeId, ownerUid?, documentId, sale: <draft jako dnešní addDoc>, isTest?, eetSend?, nonEvidenceReason? }
 * 200: { saleId, receiptNo, duplicate, eet }   409 eet_disabled: klient uloží postaru (addDoc).
 * Idempotentní podle documentId (doc id dokladu): opakované volání vrátí uložený doklad.
 */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    const input = await parseJson(request, finalizeInputSchema);
    const access = await resolveStoreAccess(uid, input.storeId, input.ownerUid, { requireAll: ['posSell'] });
    if (input.sale.isRefund || input.sale.totalAmount < 0 || input.sale.finalAmount < 0 || input.sale.refundAmount != null) {
      assertStorePermission(access, 'posRefund', 'Nemáte oprávnění vystavovat vratky.');
    }
    if ((input.sale.discountAmount ?? 0) > 0 || input.sale.discount != null) {
      assertStorePermission(access, 'posDiscount', 'Nemáte oprávnění poskytovat slevy.');
    }
    const r = await finalizeSale(adminDb, access.ownerUid, input, {actorUid:uid});
    if (input.sale.loyalty && !input.isTest) settleLater(access.ownerUid, input.storeId, r.saleId);
    return reply({ saleId: r.saleId, receiptNo: r.receiptNo, duplicate: r.duplicate, eet: serializeEet(r.eet) });
  } catch (e) {
    return errorReply(e, 'sales/finalize');
  }
}
