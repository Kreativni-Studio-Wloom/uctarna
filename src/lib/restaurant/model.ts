import type { CartItem } from '@/types';
export type Room = { id: string; name: string; objects: Fixture[] };
export type Fixture = {
  id: string;
  name: string;
  type:
    | 'round'
    | 'oval'
    | 'square'
    | 'long'
    | 'seat'
    | 'wall'
    | 'door'
    | 'window'
    | 'column'
    | 'bar'
    | 'kitchen'
    | 'wc'
    | 'entrance'
    | 'text';
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  seats: number;
  uncertain?: boolean;
};
export const isTable = (f: Fixture) => ['round', 'oval', 'square', 'long', 'seat'].includes(f.type);
export type Line = CartItem & {
  originalPrice?: number;
  itemId: string;
  station: 'bar' | 'kitchen';
  status: 'pending' | 'sent' | 'preparing' | 'ready' | 'served';
  note: string;
  round: string;
  at: number;
  changed: number;
};
export type Bill = {
  id: string;
  table: string;
  waiter: string;
  guests: number;
  created: number;
  lines: Line[];
  paying: boolean;
  payingAt?: number;
  lock?: string | null;
  guest?: boolean;
  orderId?: string;
  revision: number;
};
export const cents = (items: CartItem[]) =>
  items.reduce((sum, i) => sum + Math.round(Math.round(i.price * 100) * i.quantity), 0);
export type State = {
  menuVersion?: number;
  menuRules?: import('./menu').MenuRules;
  rooms: Room[];
  bills: Bill[];
  wait: number;
  bar: string[];
  version: number;
};
export type Ticket = { prepaid?: boolean; table: string; bill: string; line: Line };
export type Live = State & {
  qrReservations?: Record<string, { table: string; bytes: number }>;
  terminalEnabled?: boolean;
  layoutVersion?: number;

  tickets?: Ticket[];
  prepaidTickets?: Ticket[];
  payments?: Record<
    string,
    { uid: string; bill: string; terminal?: boolean; items: Line[]; remaining: Line[] }
  >;
};
export type OrderDiscount = { type: 'percentage' | 'amount'; value: number };
export type Draft = {
  product: string;
  extras: string[];
  note: string;
  quick?: { name: string; price: number; vatRate?: 0 | 12 | 21 };
};

export function discountCents(total: number, discount?: OrderDiscount | null) {
  if (!discount || total <= 0) return 0;
  const amount = discount.type === 'percentage' ? (total * discount.value) / 100 : discount.value * 100;
  return Math.min(total, Math.max(0, Math.round(amount)));
}

export type MenuItem = {
  ean?: string;
  vatRate?: 0 | 12 | 21;
  id: string;
  name: string;
  price: number;
  category: string;
  isExtra: boolean;
};
export function split(lines: Line[], selected: string[], amount?: number) {
  const items: Line[] = [],
    remaining: Line[] = [];
  let due = amount ?? cents(lines);
  if (!Number.isSafeInteger(due) || due < 0 || (amount != null && !due) || due > cents(lines))
    throw Error('Částka mimo rozsah');
  for (const line of lines) {
    if (selected.length && !selected.includes(line.parentItemId || line.itemId)) {
      remaining.push(line);
      continue;
    }
    const value = cents([line]);
    if (value <= due) {
      items.push(line);
      due -= value;
    } else if (!due) remaining.push(line);
    else {
      // Preserve the combined quantity and unit price across both receipts.
      const qty = due / Math.round(line.price * 100);
      items.push({ ...line, quantity: qty });
      remaining.push({ ...line, quantity: line.quantity - qty });
      due = 0;
    }
  }
  if (!items.length || (amount != null && due)) throw Error('Neplatný výběr');
  return { items, remaining };
}
