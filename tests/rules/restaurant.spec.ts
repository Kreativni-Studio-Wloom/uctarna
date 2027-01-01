import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mutate, command } from '@/lib/restaurant/service';
import { ALL_PERMISSIONS_TRUE } from '@/lib/employees/permissions';
import { cents, type Live } from '@/lib/restaurant/model';
import { buildQrSaleDraft } from '@/lib/checkoutSale';
import { finalizeInputSchema } from '@/lib/eet/finalize';
it('souběžné platby, opakování po výpadku, částečná úhrada a výdej', async () => {
  if (!/^127\.0\.0\.1:|^localhost:/.test(process.env.FIRESTORE_EMULATOR_HOST ?? ''))
    throw Error('Nutný lokální emulátor');
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'demo-uctarna-rules';
  const { adminDb: db } = await import('@/lib/firebase-admin');
  const { settle, settleOnline } = await import('@/lib/restaurant/payment');
  const storeId = randomUUID(),
    owner = 'owner';
  const root = db.doc('users/owner/stores/' + storeId),
    live = root.collection('restaurant').doc('live');
  await root.set({ type: 'restaurant', vatPayer: true });
  const product = root.collection('products').doc('food');
  await product.set({ soldCount: 0, cost: 22, price: 79 });
  const s: Live = {
    rooms: [
      {
        name: 'Sál',
        id: 'r',
        objects: [{ id: 'a', name: 'A', type: 'square', x: 10, y: 10, w: 20, h: 20, seats: 2, angle: 0 }],
      },
    ],
    version: 0,
    bills: [],
    bar: [],
    wait: 15,
  };
  const act = (action: string, data: object) =>
    mutate(
      s,
      command.parse({ key: randomUUID(), storeId, ownerUid: owner, action, ...data }),
      {
        ownerUid: owner,
        actorUid: owner,
        storeId,
        isOwner: true,
        role: 'owner',
        permissions: ALL_PERMISSIONS_TRUE,
        store: {},
      },
      new Map([['food', { price: 79, name: 'Jídlo', vatRate: 12 }]]),
    );
  act('send', { table: 'a', draft: [{ product: 'food', extras: [], note: '' }] });
  const b = s.bills[0];
  act('lock', { bill: b.id, revision: b.revision, amount: 2050 });
  await live.set(s);
  const pay = (amount: number) =>
    settle(
      owner,
      owner,
      finalizeInputSchema.parse({
        storeId,
        documentId: b.lock,
        sale: buildQrSaleDraft({
          cart: b.lines,
          documentId: b.lock!,
          variableSymbol: '123',
          actualTotalAmount: amount,
          totalAmount: amount,
          storeId,
          userId: owner,
          customerName: null,
          isRefund: false,
          refundAmount: 0,
          discount: null,
          discountAmount: 0,
          tipParsed: 0,
        }),
      }),
    );
  await expect(pay(1)).rejects.toThrow();
  await expect(settleOnline(owner, storeId, b.id, b.lock!, 7900)).rejects.toThrow();
  const saves = await Promise.all([pay(20.5), pay(20.5)]);
  expect(saves.filter((x) => x.duplicate)).toHaveLength(1);
  expect((await pay(20.5)).duplicate).toBe(true);
  const next = (await live.get()).data() as Live;
  expect(cents(next.bills[0].lines)).toBe(5850);
  expect(next.tickets).toHaveLength(1);
  const sale = (await root.collection('sales').doc(b.lock!).get()).data()!;
  expect(sale.items[0]).toMatchObject({ cost: 22, vatRate: 12 });
  next.bills[0].guest = true;
  next.bills[0].lock = 'guestlock1';
  await live.set(next);
  await Promise.all([1, 2].map(() => settleOnline(owner, storeId, b.id, 'guestlock1', 5850)));
  expect((await live.get()).data()?.bills).toEqual([]);
  expect((await product.get()).data()?.soldCount).toBeCloseTo(1);
  expect((await root.collection('sales').get()).size).toBe(2);
});
