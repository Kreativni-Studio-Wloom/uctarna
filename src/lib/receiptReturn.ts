import type { Sale } from '@/types';

// Vše v haléřích. Rozdíl kumulativních částek uchová přesný součet i při vracení po kusech.
export function returnLines(sale: Sale) {
  const net = sale.items.map((i) => Math.round(i.price * i.quantity * 100));
  let discount = Math.round((sale.discountAmount || 0) * 100);
  for (const d of sale.loyalty?.discounts ?? [])
    for (const line of d.lines) {
      const cents = Math.round(line.amount * 100);
      net[line.index] -= cents;
      discount -= cents;
    }
  const total = net.reduce((a, b) => a + b, 0);
  if (!total || discount < 0 || discount > total || net.some((n) => !Number.isSafeInteger(n) || n < 0))
    throw new Error('Neplatný rozpis slev');
  let sum = 0;
  const allocate = (amount: number) => Math.round((amount * (total - discount)) / total);
  return sale.items.map((item, index) => {
    const value = allocate(sum + net[index]) - allocate(sum);
    sum += net[index];
    const used = sale.returnedUnits?.[index] ?? 0;
    return { name: item.productName, quantity: item.quantity, used, value };
  });
}
export type ReturnLine = ReturnType<typeof returnLines>[number];
export function returnCents(line: ReturnLine, count: number) {
  const part = (n: number) => Math.round((line.value * n) / line.quantity);
  return part(line.used + count) - part(line.used);
}
