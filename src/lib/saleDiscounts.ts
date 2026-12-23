// Rozpis slev na dokladu (účtenka, PDF, detail dokladu). `discountAmount` je součet všech slev;
// věrnostní slevy v něm už jsou započtené a jejich rozpis je v `sale.loyalty`.

import type { Sale } from '@/types';
import { formatBalance } from '@/lib/loyalty/units';

type SaleLike = Pick<Sale, 'discount' | 'discountAmount' | 'loyalty'>;
const round = (n: number) => Math.round(n * 100) / 100;

export function saleDiscountRows(sale: SaleLike): { label: string; amount: number }[] {
  const total = round(sale.discountAmount ?? 0);
  if (!total) return [];
  const loyal = (sale.loyalty?.discounts ?? []).filter((d) => d.amount).map((d) => ({ label: d.name, amount: d.amount }));
  const manual = round(total - loyal.reduce((s, d) => s + d.amount, 0));
  const rows = [...loyal];
  if (manual) rows.push({ label: sale.discount?.type === 'percentage' ? `Sleva ${sale.discount.value}%` : 'Sleva', amount: manual });
  return rows;
}

/** Řádky o věrnostní kartě na konec dokladu. Jméno se kvůli soukromí netiskne, jen konec čísla karty. */
export function loyaltyReceiptLines(sale: Pick<Sale, 'loyalty'>): string[] {
  const l = sale.loyalty;
  if (!l) return [];
  const lines = [`Věrnostní karta${l.number ? ` …${l.number.slice(-4)}` : ''}`];
  if (l.earned > 0) lines.push(`Připsáno: ${formatBalance(l.earned, l.unit)}`);
  if (l.earned < 0) lines.push(`Odečteno: ${formatBalance(-l.earned, l.unit)}`);
  if (l.spent > 0) lines.push(`Uplatněno: ${formatBalance(l.spent, l.unit)}`);
  if (l.spent < 0) lines.push(`Vráceno: ${formatBalance(-l.spent, l.unit)}`);
  if (l.balanceAfter !== null) lines.push(`Na kartě: ${formatBalance(Math.max(0, l.balanceAfter), l.unit)}`);
  else if (!l.cardId) lines.push('Body připíšeme, jakmile bude pokladna online.');
  return lines;
}
