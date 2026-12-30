import type { ReturnLine } from '../receiptReturn';
import type { SaleLoyaltyDiscount } from './config';

export type ReturnBasis = {
  unit: 'points' | 'stamps';
  earned: number;
  spent: number;
  welcomeAmount: number;
  discounts: Pick<SaleLoyaltyDiscount, 'lines' | 'cost' | 'kind'>[];
  // Rozsah a sazba v okamžiku prodeje. Starší doklady používají poměr zaplacených částek.
  terms?: {
    eligible: number[];
    minimum: number;
    perCzk: number;
    multiplier: number;
    perReceipt: boolean;
    gross: number[];
  };
};

export function loyaltyReturn(basis: ReturnBasis, lines: ReturnLine[], counts: number[]) {
  const { terms, earned, spent, unit } = basis;
  const cumulative = (next: boolean) => {
    const units = lines.map((l, i) => l.used + (next ? counts[i] : 0));
    const full = lines.every((l, i) => units[i] === l.quantity);
    const share = (i: number, value: number) => Math.round((value * units[i]) / lines[i].quantity);
    let restored = 0,
      saved = 0;
    for (const d of basis.discounts) {
      let all = 0,
        returned = 0;
      for (const row of d.lines) {
        const cents = Math.round(row.amount * 100);
        all += cents;
        returned += share(row.index, cents);
      }
      saved += returned;
      if (d.kind === 'reward' && all > 0) restored += Math.round(((d.cost ?? 0) * returned) / all);
    }
    const eligible = terms?.eligible ?? lines.map((_, i) => i);
    const total = eligible.reduce((s, i) => s + lines[i].value, 0);
    const returned = eligible.reduce((s, i) => s + share(i, lines[i].value), 0);
    let remaining = total ? earned - Math.round((earned * returned) / total) : earned;
    if (terms && unit === 'points') {
      const net = total - returned;
      remaining =
        net < terms.minimum ? 0 : Math.floor((net * terms.multiplier) / (100 * terms.perCzk) + 1e-9);
    } else if (unit === 'stamps') {
      const gross = eligible.reduce(
        (s, i) => s + (terms?.gross[i] ?? lines[i].value) * (1 - units[i] / lines[i].quantity),
        0,
      );
      const pieces = eligible.reduce((s, i) => s + lines[i].quantity - units[i], 0);
      remaining =
        !pieces || Math.round(gross) < (terms?.minimum ?? 0)
          ? 0
          : terms?.perReceipt || (!terms && earned === 1)
            ? 1
            : pieces;
    }
    const removed = full ? earned : units.some(Boolean) ? Math.max(0, earned - remaining) : 0;
    return { full, removed, restored: full ? spent : Math.min(spent, restored), saved };
  };
  const old = cumulative(false),
    next = cumulative(true);
  return {
    full: next.full,
    earned: next.removed - old.removed,
    spent: next.restored - old.restored,
    offset: old.restored,
    saved: (next.saved - old.saved) / 100,
    bonus: next.full && !old.full ? basis.welcomeAmount : 0,
  };
}
