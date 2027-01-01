import { adminDb as db } from '@/lib/firebase-admin';
import { paths } from '@/lib/eet/db';
import { finalizeSale, type FinalizeInput } from '@/lib/eet/finalize';
import { applySaleVat } from '@/lib/vat';
import { buildQrSaleDraft } from '@/lib/checkoutSale';
import { check, permit } from './service';
import { connectLive } from './guestConnect';
import { paymentShare } from './guestShare';
import type { GuestOrderDoc } from './guestTypes';
import { cents, type Live, type Bill } from './model';
import type { CartItem } from '@/types';

export async function settle(
  owner: string,
  actor: string,
  input: FinalizeInput,
  online?: { bill: string; amount: number; orderId?: string; paidAt: Date },
  terminal = false,
) {
  const { storeId, documentId: lock, sale } = input;
  const root = db.doc(paths.store(owner, storeId)),
    ref = root.collection('restaurant').doc('live');
  const bill = online?.bill ?? ((await ref.get()).data() as Live)?.payments?.[lock]?.bill;
  if (!bill) {
    const existing = await root.collection('sales').doc(lock).get();
    check(existing.exists && existing.get('restaurantBill') && existing.get('createdByUid') === actor);
    return { saleId: lock, duplicate: true, eet: existing.get('eet'), receiptNo: existing.get('receiptNo') };
  }
  return finalizeSale(db, owner, input, {
    actorUid: actor,
    restaurant: {
      bill,
      prepare: async (tx, store) => {
        const s = (await tx.get(ref)).data() as Live;
        const orderRef = online?.orderId ? db.doc('restaurantGuestOrders/' + online.orderId) : null;
        const order = orderRef ? ((await tx.get(orderRef)).data() as GuestOrderDoc) : null;
        if (orderRef)
          check(
            order &&
              order.ownerUid === owner &&
              order.storeId === storeId &&
              order.billId === bill &&
              order.stripeLock === lock &&
              order.status === 'checkout_pending' &&
              order.amountCents === online?.amount &&
              (order.tipCents ?? 0) === Math.round((sale.tipAmount ?? 0) * 100),
          );
        const prepaid = order?.kind === 'prepay';
        const now = Date.now();
        const b: Bill | undefined = prepaid
          ? {
              id: bill,
              table: order.tableId,
              guests: order.guests,
              lock,
              created: now,
              revision: 1,
              paying: false,
              waiter: owner,
              lines: order.draftLines!.map((line) => ({ ...line, status: 'sent', at: now, changed: now })),
            }
          : s.bills.find((v) => v.id === bill);
        check(store.type === 'restaurant' && b && b.lock === lock && b.waiter);
        if (prepaid) {
          check(s.qrReservations?.[lock]?.table === b.table);
          delete s.qrReservations[lock];
          (s.tickets ??= []).push(...b.lines.map((line) => ({ table: b.table, bill, line, prepaid: true })));
        }
        const payment = s.payments?.[lock];
        if (online)
          check((order?.kind || b.guest) && !payment && online.amount === Math.round(sale.finalAmount * 100));
        else permit(payment?.uid === actor && payment.bill === bill && !!payment.terminal === terminal);
        const part = order?.share ? paymentShare(b.lines, order.share) : payment;
        const items = part?.items ?? b.lines;
        const total = cents(items),
          discount = Math.round(sale.discountAmount * 100),
          tip = Math.round((sale.tipAmount ?? 0) * 100);
        check(
          !input.isTest &&
            !sale.isRefund &&
            sale.refundAmount === null &&
            sale.currency === 'CZK' &&
            discount >= 0 &&
            discount <= total &&
            tip >= 0 &&
            Math.round(sale.finalAmount * 100) === total - discount + tip &&
            sale.totalAmount === sale.finalAmount,
          'Částka nesouhlasí.',
        );
        sale.originalAmountCZK = total / 100;
        sale.items = applySaleVat(
          items.map(({ itemId, parentItemId, productId, productName, quantity, price, vatRate }) => ({
            itemId,
            parentItemId,
            productId,
            productName,
            quantity,
            price,
            vatRate,
          })),
          store,
        ) as typeof sale.items;
        const remaining = part?.remaining ?? [];
        b.lines = remaining.map((l) => ({
          ...b.lines.find((x) => x.itemId === l.itemId)!,
          quantity: l.quantity,
        }));
        b.lock = null;
        b.revision++;
        s.version++;
        if (!b.lines.length) s.bills = s.bills.filter((x) => x !== b);
        if (s.payments) delete s.payments[lock];
        const commit = () => {
          if (orderRef) {
            const at = (online?.paidAt ?? new Date(now)).toISOString();
            tx.update(orderRef, { status: 'paid', paidAt: at, updatedAt: at });
          }
          if (b.orderId && !b.lines.length) {
            const at = (online?.paidAt ?? new Date(now)).toISOString();
            tx.update(db.doc('restaurantGuestOrders/' + b.orderId), {
              status: online && !order?.kind ? 'paid' : 'closed_at_pos',
              paidAt: at,
              updatedAt: at,
            });
          }
          tx.set(ref, s);
          tx.set(root.collection('restaurantSignal').doc('live'), { version: s.version });
        };
        if (!online) return { commit };
        // Changing EET while a customer is already on Stripe must not discard
        // a paid sale. The outbox holds the original data until EET is available.
        const eet = order?.checkoutEet ?? store.eet;
        const environment = connectLive() ? 'production' : 'playground';
        return {
          commit,
          qr: { paidAt: online.paidAt, eet: eet?.enabled ? { ...eet, environment } : undefined },
        };
      },
    },
  });
}
export async function settleOnline(
  ownerUid: string,
  storeId: string,
  billId: string,
  lock: string,
  amountCents: number,
  orderId?: string,
  tipCents = 0,
  paidAt = new Date(),
) {
  const amount = amountCents / 100;
  const draft = buildQrSaleDraft({
    cart: [] as CartItem[],
    documentId: lock,
    variableSymbol: '',
    actualTotalAmount: amount,
    totalAmount: (amountCents - tipCents) / 100,
    storeId,
    userId: ownerUid,
    customerName: null,
    isRefund: false,
    refundAmount: 0,
    discount: null,
    discountAmount: 0,
    tipParsed: tipCents / 100,
  });
  await settle(
    ownerUid,
    ownerUid,
    {
      storeId,
      documentId: lock,
      sale: { ...draft, variableSymbol: undefined, paymentMethod: 'card', items: [], paidCurrency: null },
    },
    { bill: billId, amount: amountCents, orderId, paidAt },
  );
}
