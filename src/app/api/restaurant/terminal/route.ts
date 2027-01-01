import { z } from 'zod';
import { adminDb as db } from '@/lib/firebase-admin';
import { paths, ID_RE, serializeEet } from '@/lib/eet/db';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { finalizeInputSchema } from '@/lib/eet/finalize';
import { resolveStoreAccess } from '@/lib/employees/server';
import { settleLater } from '@/lib/loyalty/server/sale';
import { verifyTableTerminal } from '@/lib/sumup-server';
import { settle } from '@/lib/restaurant/payment';
import { check, permit } from '@/lib/restaurant/service';
import { cents, type Live } from '@/lib/restaurant/model';
export const preferredRegion = 'fra1';
const schema = z.object({
  storeId: z.string().regex(ID_RE),
  ownerUid: z.string().regex(ID_RE),
  documentId: z.string().regex(/^[A-F0-9]{10}$/),
  start: finalizeInputSchema.optional(),
});
export async function POST(req: Request) {
  try {
    const uid = await requireUser(req),
      { ownerUid, storeId, documentId, start } = await parseJson(req, schema);
    const a = await resolveStoreAccess(uid, storeId, ownerUid, { requireAll: ['restaurantPay'] });
    permit(
      a.store.type === 'restaurant' &&
        process.env.RESTAURANT_SUMUP_OWNER === ownerUid &&
        process.env.RESTAURANT_SUMUP_STORE === storeId &&
        !!process.env.SUMUP_MERCHANT_CODE,
    );
    const root = db.doc(paths.store(ownerUid, storeId)),
      ref = root.collection('restaurant').doc('live');
    const pending = root.collection('restaurantTerminal').doc(documentId);
    if (start) {
      const sale = start.sale;
      permit((!sale.discountAmount && !sale.discount) || a.permissions.posDiscount);
      check(
        start.documentId === documentId &&
          start.ownerUid === ownerUid &&
          start.storeId === storeId &&
          !start.isTest &&
          !sale.isRefund &&
          sale.paymentMethod === 'card' &&
          sale.currency === 'CZK' &&
          sale.totalAmount > 0 &&
          sale.totalAmount === sale.finalAmount,
      );
      await db.runTransaction(async (tx) => {
        const s = (await tx.get(ref)).data() as Live,
          p = s.payments?.[documentId];
        check(p && p.uid === uid && !p.terminal && !(await tx.get(pending)).exists);
        check(
          sale.discountAmount >= 0 &&
            sale.discountAmount * 100 <= cents(p.items) + 0.001 &&
            (sale.tipAmount ?? 0) >= 0 &&
            Math.round(sale.totalAmount * 100) ===
              cents(p.items) -
                Math.round(sale.discountAmount * 100) +
                Math.round((sale.tipAmount ?? 0) * 100),
        );
        p.terminal = true;
        s.version++;
        tx.create(pending, { uid, start });
        tx.set(ref, s);
        tx.set(root.collection('restaurantSignal').doc('live'), { version: s.version });
      });
      return reply({ started: true });
    }
    const saved = await pending.get();
    permit(saved.exists && saved.get('uid') === uid);
    const input = finalizeInputSchema.parse(saved.get('start'));
    const result = await verifyTableTerminal(documentId, input.sale.totalAmount);
    check(result, 'Platbu zatím nelze ověřit. Zkontrolujte terminál a zkuste ověření znovu.');
    if (result.failed) {
      await db.runTransaction(async (tx) => {
        const s = (await tx.get(ref)).data() as Live,
          b = s.bills.find((x) => x.lock === documentId);
        check(b && s.payments?.[documentId]?.terminal);
        delete s.payments[documentId];
        b.lock = null;
        b.revision++;
        s.version++;
        tx.set(ref, s);
        tx.delete(pending);
        tx.set(root.collection('restaurantSignal').doc('live'), { version: s.version });
      });
      return reply({ failed: true });
    }
    input.sale.sumUpData = {
      foreignTxId: documentId,
      sumUpTxCode: result.code,
      status: 'success',
      callbackReceived: true,
    };
    const r = await settle(ownerUid, uid, input, undefined, true);
    if (input.sale.loyalty) settleLater(ownerUid, storeId, r.saleId);
    return reply({ saleId: r.saleId, receiptNo: r.receiptNo, eet: serializeEet(r.eet), sale: input.sale });
  } catch (e) {
    return errorReply(e, 'restaurant/terminal');
  }
}
