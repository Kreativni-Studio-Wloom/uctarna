import { requireUser, reply, errorReply, parseJson } from '@/lib/eet/http';
import { serializeEet } from '@/lib/eet/db';
import { finalizeInputSchema } from '@/lib/eet/finalize';
import { resolveStoreAccess } from '@/lib/employees/server';
import { settleLater } from '@/lib/loyalty/server/sale';
import { settle } from '@/lib/restaurant/payment';
import { permit } from '@/lib/restaurant/service';
export const preferredRegion = 'fra1';
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request),
      input = await parseJson(request, finalizeInputSchema);
    const a = await resolveStoreAccess(uid, input.storeId, input.ownerUid, { requireAll: ['restaurantPay'] });
    permit(
      a.store.type === 'restaurant' &&
        (a.permissions.posDiscount || (!input.sale.discount && !input.sale.discountAmount)),
    );
    const r = await settle(a.ownerUid, uid, input);
    if (input.sale.loyalty) settleLater(a.ownerUid, a.storeId, r.saleId);
    return reply({
      saleId: r.saleId,
      duplicate: r.duplicate,
      receiptNo: r.receiptNo,
      eet: serializeEet(r.eet),
    });
  } catch (e) {
    return errorReply(e, 'restaurant/pay');
  }
}
