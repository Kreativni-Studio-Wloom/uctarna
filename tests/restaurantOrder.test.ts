import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS_TRUE } from '@/lib/employees/permissions';
import type { ResolvedStoreAccess } from '@/lib/employees/server';
import { cents, discountCents, split, type Live, type MenuItem } from '@/lib/restaurant/model';
import { addCounterDish, changeCounterQuantity, counterRows, tableRows } from '@/lib/restaurant/order';
import { command, mutate } from '@/lib/restaurant/service';
import { tableBills } from '@/lib/restaurant/guestShare';
import type { Store } from '@/types';

const products = new Map<string, MenuItem>([
  ['tea', { id: 'tea', name: 'Čaj', price: 39.9, category: 'Nápoje', vatRate: 21, isExtra: false }],
  ['milk', { id: 'milk', name: 'Mléko', price: 5, category: '', vatRate: 12, isExtra: true }],
]);
const tea = { product: 'tea', extras: ['milk'], note: 'Bez cukru' };
const quick = {
  product: 'quick-sale-123',
  extras: [],
  note: '',
  quick: { name: 'Dort', price: 50.55, vatRate: 12 as const },
};
const store = { vatPayer: true } as Store;
function setup() {
  const state: Live = {
    rooms: [
      {
        id: 'hall',
        name: 'Sál',
        objects: [{ id: 't', name: 'Stůl 2', type: 'square', x: 0, y: 0, w: 1, h: 1, angle: 0, seats: 4 }],
      },
    ],
    bills: [],
    wait: 15,
    version: 0,
    bar: ['tea'],
  };
  const access: ResolvedStoreAccess = {
    storeId: 's',
    actorUid: 'u',
    ownerUid: 'u',
    store: { ...store },
    isOwner: false,
    role: 'employee',
    permissions: { ...ALL_PERMISSIONS_TRUE },
  };
  const send = (data: object) =>
    mutate(
      state,
      command.parse({
        key: 'order',
        storeId: 's',
        ownerUid: 'u',
        action: 'send',
        table: 't',
        ...data,
      }),
      access,
      products,
    );
  return { send, state, access };
}

describe('Společný prodej v restauraci', () => {
  it('účtuje klávesnici i bez produktu v katalogu a zachová sazbu DPH', () => {
    const { state, send } = setup();
    send({ draft: [quick] });
    expect(state.bills[0].lines[0]).toMatchObject({ price: 50.55, productName: 'Dort', vatRate: 12 });
    expect(state.tickets).toHaveLength(1);
  });

  it('nepřepisuje cenu katalogu a kontroluje oprávnění i hodnoty', () => {
    for (const data of [
      { ...quick, product: 'tea' },
      { ...quick, extras: ['milk'] },
      { ...quick, quick: { ...quick.quick, price: -1 } },
      { ...quick, quick: { ...quick.quick, vatRate: 17 } },
    ])
      expect(() => setup().send({ draft: [data] })).toThrow();
    const { send, access } = setup();
    access.permissions.posSell = false;
    expect(() => send({ draft: [quick] })).toThrow(/oprávnění/);
    access.permissions.posDiscount = false;
    expect(() => send({ draft: [tea], discount: { type: 'percentage', value: 10 } })).toThrow(/oprávnění/);
    expect(() => setup().send({ draft: [tea], discount: { type: 'amount', value: 50 } })).toThrow(/Sleva/);
  });

  it.each([
    { type: 'percentage' as const, value: 13 },
    { type: 'amount' as const, value: 12.51 },
  ])('počítá slevu $type jen pro doplněné položky i při platbě po částech a přes QR', (discount) => {
    const { state, send } = setup();
    send({ draft: [tea] });
    const bill = state.bills[0];
    const draft = [tea, tea, quick];
    const rows = tableRows(draft, products);
    expect(rows.map((r) => r.quantity)).toEqual([2, 1]);
    const gross = rows.reduce((sum, r) => sum + r.amount, 0);
    send({ bill: bill.id, revision: bill.revision, draft, discount });
    const expected = 4490 + gross - discountCents(gross, discount);
    expect(cents(bill.lines)).toBe(expected);
    expect(tableBills(state, 't')[0].amountCents).toBe(expected);
    const { items, remaining } = split(bill.lines, [bill.lines[0].itemId]);
    expect(cents(items)).toBe(4490);
    expect(cents(remaining)).toBe(expected - 4490);
  });

  it('umožní uzavřít i plně zlevněný stůl', () => {
    const { state, send } = setup();
    send({ draft: [tea], discount: { type: 'percentage', value: 100 } });
    const { items, remaining } = split(state.bills[0].lines, []);
    expect(cents(items)).toBe(0);
    expect(remaining).toEqual([]);
  });

  it('bez stolu zachová poznámku, ceny a vazby doplňků při změně množství i vratce', () => {
    const cart = addCounterDish([], tea, 2, products, store);
    expect(cart[1]).toMatchObject({ parentItemId: cart[0].itemId, quantity: 2, vatRate: 12 });
    expect(counterRows(cart)[0]).toMatchObject({ draft: tea, amount: 8980 });
    const more = changeCounterQuantity(cart, 0, 3);
    expect(cents(more)).toBe(13470);
    const refund = addCounterDish(more, tea, -1, products, store);
    expect(cents(refund)).toBe(8980);
    expect(changeCounterQuantity(refund, 2, 0)).toEqual(more);
    expect(changeCounterQuantity(more, 0, 0)).toEqual([]);
  });
});
