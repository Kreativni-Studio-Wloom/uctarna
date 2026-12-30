import { expect, it } from 'vitest';
import { receiptEan, receiptPrefix, receiptBars } from '@/lib/receiptCode';
import { returnLines, returnCents } from '@/lib/receiptReturn';
import { buildReceiptEscPos } from '@/lib/receiptPrinter';
import { generateReceiptPdfBlob } from '@/lib/pdfGenerator';
import type { Sale } from '@/types';

const sale: Sale = {
  id: 'original',
  storeId: 'shop',
  userId: 'owner',
  documentId: 'abc1234567',
  createdAt: new Date(),
  items: [{ productId: 'bread', productName: 'Chléb', quantity: 3, price: 10 }],
  totalAmount: 29,
  currency: 'CZK',
  paymentMethod: 'cash',
  discountAmount: 1,
};
it('keeps leading zeroes, checks the EAN and resolves the original prefix', () => {
  for (const id of ['0000000123', '001aaaazzz', 'zzzzzzzzzz', 'abc1234567']) {
    const code = receiptEan(id);
    expect(code).toMatch(/^2\d{12}$/);
    expect(receiptBars(code)).toHaveLength(95);
    expect(receiptPrefix(code)).toBe(id.slice(0, 7));
    expect(receiptPrefix(code.slice(0, -1) + ((Number(code[12]) + 1) % 10))).toBeNull();
  }
});
it('allocates exact cents and preserves line-specific discounts', () => {
  const line = returnLines(sale)[0];
  expect([0, 1, 2].map((used) => returnCents({ ...line, used }, 1))).toEqual([967, 966, 967]);
  const loyalty = { discounts: [{ amount: 10, lines: [{ index: 1, amount: 10 }] }] } as Sale['loyalty'];
  const lines = returnLines({ ...sale, discountAmount: 15, items: [...sale.items, ...sale.items], loyalty });
  expect(lines.map((l) => l.value)).toEqual([2700, 1800]);
});
it('prints the EAN and signed refund total and creates a PDF', async () => {
  const refund = {
    ...sale,
    totalAmount: -29,
    isRefund: true,
    items: [{ ...sale.items[0], quantity: -3 }],
    discountAmount: -1,
  };
  const bytes = new TextDecoder().decode(buildReceiptEscPos(refund, {}));
  expect(bytes).toContain(receiptEan(sale.documentId));
  expect(bytes).toContain('-29 Kc');
  expect((await generateReceiptPdfBlob(refund, {})).size).toBeGreaterThan(1000);
});
