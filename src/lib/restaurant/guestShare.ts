import { cents, split, type Line, type Live } from './model';
import { STRIPE_MIN_CZK_CENTS, type PaymentShare, type TableBill } from './guestTypes';
import { HttpError } from '@/lib/eet/db';

// A table QR grants access to open items, never notes, staff details or another guest's payment.
export function tableBills(live: Live, table: string): TableBill[] {
  return live.bills
    .filter(
      (b) => b.table === table && b.waiter && b.lines.length && b.lines.every((l) => l.status !== 'pending'),
    )
    .map((b) => {
      const groups = new Map<string, Line[]>();
      for (const line of b.lines) {
        const id = line.parentItemId || line.itemId;
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id)!.push(line);
      }
      return {
        id: b.id,
        revision: b.revision,
        busy: !!b.lock,
        amountCents: cents(b.lines),
        items: [...groups].map(([id, lines]) => ({
          id,
          name: lines[0].productName,
          extras: lines.slice(1).map((l) => l.productName),
          amountCents: cents(lines),
        })),
      };
    });
}

export function paymentShare(lines: Line[], share: PaymentShare) {
  const ids = share.selected ?? [];
  if (
    (share.selected && (!ids.length || share.amountCents !== undefined)) ||
    ids.some((id) => !lines.some((l) => (l.parentItemId || l.itemId) === id))
  ) {
    throw new HttpError(409, 'changed', 'Výběr se změnil. Zkontrolujte účet.');
  }
  let result;
  try {
    result = split(lines, ids, share.amountCents);
  } catch {
    throw new HttpError(409, 'amount_invalid', 'Zkontrolujte částku platby.');
  }
  const base = cents(result.items);
  const rest = cents(result.remaining);
  if (
    base < STRIPE_MIN_CZK_CENTS ||
    (rest > 0 && rest < STRIPE_MIN_CZK_CENTS) ||
    base + rest !== cents(lines)
  ) {
    throw new HttpError(409, 'amount_invalid', 'Platba i případný zůstatek musí být alespoň 15 Kč.');
  }
  // Zero-priced extras must not leave an unpayable bill behind.
  return rest ? result : { items: lines, remaining: [] };
}

export const liveBytes = (live: Live) =>
  Buffer.byteLength(JSON.stringify(live), 'utf8') +
  Object.values(live.qrReservations ?? {}).reduce((n, r) => n + r.bytes, 0);
