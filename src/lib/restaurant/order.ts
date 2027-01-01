import type { CartItem, Store } from '@/types';
import { cartItemVatFields } from '@/lib/vat';
import { cents, type Draft, type MenuItem } from './model';

type CounterItem = CartItem & { note?: string };
export type OrderRow = {
  draft: Draft;
  name: string;
  extras: string[];
  quantity: number;
  amount: number;
  indexes: number[];
};

export function tableRows(draft: Draft[], products: Map<string, MenuItem>): OrderRow[] {
  const groups = new Map<string, OrderRow>();
  draft.forEach((d, index) => {
    const key = JSON.stringify([d.product, d.extras, d.note, d.quick]);
    const item = d.quick ?? products.get(d.product);
    const extras = d.extras.map((id) => products.get(id));
    const row = groups.get(key) ?? {
      draft: d,
      name: item?.name ?? 'Nedostupná položka',
      extras: extras.map((e) => e?.name ?? 'Nedostupný doplněk'),
      quantity: 0,
      amount: 0,
      indexes: [] as number[],
    };
    row.indexes.push(index);
    row.quantity++;
    row.amount += [item, ...extras].reduce((sum, p) => sum + Math.round((p?.price ?? 0) * 100), 0);
    groups.set(key, row);
  });
  return [...groups.values()];
}

// Preserve the prices, VAT rates and IDs of items already held in the shared POS cart.
export function counterRows(cart: CounterItem[]): OrderRow[] {
  return cart.flatMap((item, index) => {
    if (item.parentItemId) return [];
    const extras = cart.filter((e) => e.parentItemId && e.parentItemId === item.itemId);
    return [
      {
        draft: { product: item.productId, extras: extras.map((e) => e.productId), note: item.note ?? '' },
        name: item.productName,
        extras: extras.map((e) => e.productName),
        quantity: item.quantity,
        amount: cents([item, ...extras]),
        indexes: [index],
      },
    ];
  });
}

export function changeCounterQuantity(cart: CartItem[], index: number, quantity: number) {
  const parent = cart[index];
  const remove = quantity * parent.quantity <= 0;
  return cart.flatMap((item, i) => {
    if (i !== index && !(parent.itemId && item.parentItemId === parent.itemId)) return [item];
    if (remove) return [];
    return [
      { ...item, quantity: i === index || item.quantity === parent.quantity ? quantity : item.quantity },
    ];
  });
}

export function addCounterDish(
  cart: CounterItem[],
  draft: Draft,
  quantity: number,
  products: Map<string, MenuItem>,
  store: Store,
) {
  const parent = crypto.randomUUID();
  const lines = [draft.product, ...draft.extras].map((id, i): CounterItem => {
    const p = products.get(id)!;
    return {
      itemId: i ? crypto.randomUUID() : parent,
      parentItemId: i ? parent : null,
      productId: id,
      productName: p.name,
      quantity,
      price: p.price,
      ...cartItemVatFields(p, store),
      ...(!i && draft.note ? { note: draft.note } : {}),
    };
  });
  const match = counterRows(cart).find((row) => {
    const item = cart[row.indexes[0]];
    return (
      item.productId === draft.product &&
      item.price === lines[0].price &&
      item.vatRate === lines[0].vatRate &&
      row.draft.note === draft.note &&
      item.quantity * quantity > 0 &&
      row.draft.extras.length === draft.extras.length &&
      cart
        .filter((child) => child.parentItemId && child.parentItemId === item.itemId)
        .every(
          (child, i) =>
            child.productId === lines[i + 1].productId &&
            child.quantity === item.quantity &&
            child.price === lines[i + 1].price &&
            child.vatRate === lines[i + 1].vatRate,
        )
    );
  });
  return match
    ? changeCounterQuantity(cart, match.indexes[0], match.quantity + quantity)
    : [...cart, ...lines];
}
