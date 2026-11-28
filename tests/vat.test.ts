import { describe, expect, it } from 'vitest';
import {
  applySaleVat,
  cartItemVatFields,
  computeVatBreakdown,
  formatVatAmount,
  isVatPayer,
  isVatSale,
  productVatRate,
  sumVatBreakdowns,
  taxDocumentTitle,
} from '@/lib/vat';
import type { CartItem } from '@/types';

const item = (price: number, quantity: number, vatRate?: number): CartItem => ({
  productId: `p${price}`,
  productName: 'X',
  price,
  quantity,
  ...(vatRate === undefined ? {} : { vatRate }),
});

describe('plátce / neplátce', () => {
  it('stávající prodejny bez pole jsou neplátci', () => {
    expect(isVatPayer({})).toBe(false);
    expect(isVatPayer(null)).toBe(false);
    expect(isVatPayer({ vatPayer: true })).toBe(true);
  });

  it('neplátce nedává položkám sazbu, plátce ano (produkt, jinak výchozí)', () => {
    expect(cartItemVatFields({ vatRate: 12 }, {})).toEqual({});
    expect(cartItemVatFields({ vatRate: 12 }, { vatPayer: true })).toEqual({ vatRate: 12 });
    expect(cartItemVatFields({}, { vatPayer: true })).toEqual({ vatRate: 21 });
    expect(cartItemVatFields({}, { vatPayer: true, defaultVatRate: 12 })).toEqual({ vatRate: 12 });
    expect(productVatRate({ vatRate: 0 }, { vatPayer: true })).toBe(0);
  });

  it('applySaleVat: neplátce = beze změny / odstraní sazby, plátce doplní chybějící', () => {
    const plain = [item(100, 1)];
    expect(applySaleVat(plain, {})).toBe(plain);
    expect(applySaleVat([item(100, 1, 21)], {})).toEqual([item(100, 1)]);
    const rates = new Map([['p50', 12 as const]]);
    expect(applySaleVat([item(100, 1), item(50, 1), item(10, 1, 0)], { vatPayer: true }, rates)).toEqual([
      item(100, 1, 21),
      item(50, 1, 12),
      item(10, 1, 0),
    ]);
  });

  it('daňový doklad poznám podle sazeb v položkách', () => {
    expect(isVatSale({ items: [item(100, 1)] })).toBe(false);
    expect(isVatSale({ items: [item(100, 1, 0)] })).toBe(true);
    expect(isVatSale({})).toBe(false);
  });
});

describe('rekapitulace DPH', () => {
  it('počítá shora po sazbách', () => {
    const b = computeVatBreakdown({ items: [item(121, 1, 21), item(112, 2, 12), item(50, 1, 0)] });
    expect(b.rows).toEqual([
      { rate: 21, base: 100, vat: 21, gross: 121 },
      { rate: 12, base: 200, vat: 24, gross: 224 },
      { rate: 0, base: 50, vat: 0, gross: 50 },
    ]);
    expect(b).toMatchObject({ base: 350, vat: 45, gross: 395 });
  });

  it('zaokrouhluje na haléře a základ + DPH = cena', () => {
    const b = computeVatBreakdown({ items: [item(55, 1, 21)] });
    expect(b.rows[0]).toEqual({ rate: 21, base: 45.45, vat: 9.55, gross: 55 });
  });

  it('rozpočítá slevu poměrně a součet sedí na haléř', () => {
    const b = computeVatBreakdown({ items: [item(100, 1, 21), item(100, 2, 12)], discountAmount: 10 });
    expect(b.gross).toBe(290);
    expect(b.rows.map((r) => r.gross)).toEqual([96.67, 193.33]);
    b.rows.forEach((r) => expect(Math.round((r.base + r.vat) * 100)).toBe(Math.round(r.gross * 100)));
  });

  it('vratka má záporné částky', () => {
    const b = computeVatBreakdown({ items: [item(121, -1, 21)] });
    expect(b.rows[0]).toEqual({ rate: 21, base: -100, vat: -21, gross: -121 });
  });

  it('sčítá rekapitulace dokladů', () => {
    const a = computeVatBreakdown({ items: [item(121, 1, 21)] });
    const c = computeVatBreakdown({ items: [item(121, 1, 21), item(112, 1, 12)] });
    expect(sumVatBreakdowns([a, c])).toEqual({
      rows: [
        { rate: 21, base: 200, vat: 42, gross: 242 },
        { rate: 12, base: 100, vat: 12, gross: 112 },
      ],
      base: 300,
      vat: 54,
      gross: 354,
    });
  });
});

describe('formátování', () => {
  it('částky a titulek dokladu', () => {
    expect(formatVatAmount(1234.5)).toBe('1 234,50');
    expect(formatVatAmount(-21)).toBe('-21,00');
    expect(formatVatAmount(0)).toBe('0,00');
    expect(taxDocumentTitle(10_000)).toBe('Zjednodušený daňový doklad');
    expect(taxDocumentTitle(10_000.01)).toBe('Daňový doklad');
  });
});

describe('účtenka ESC/POS', async () => {
  const { buildReceiptEscPos } = await import('@/lib/receiptPrinter');
  const sale = (items: CartItem[]) =>
    ({ id: 's1', documentId: 'ABC', items, totalAmount: 233, paymentMethod: 'cash', currency: 'CZK', createdAt: new Date(), storeId: '', userId: '' }) as const;
  const text = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  const store = { companyName: 'Firma', ico: '12345678', dic: 'CZ12345678' };

  it('doklad neplátce zůstává „Neplatce DPH“ bez DIČ a rekapitulace', () => {
    const out = text(buildReceiptEscPos({ ...sale([item(121, 1)]) }, store));
    expect(out).toContain('Neplatce DPH');
    expect(out).not.toContain('DIC:');
    expect(out).not.toContain('Zaklad');
  });

  it('daňový doklad má DIČ, sazby u položek a rekapitulaci', () => {
    const out = text(buildReceiptEscPos({ ...sale([item(121, 1, 21), item(112, 1, 12)]) }, store));
    expect(out).toContain('DIC: CZ12345678');
    expect(out).toContain('Zjednoduseny danovy doklad');
    expect(out).not.toContain('Neplatce DPH');
    expect(out).toMatch(/21%\s+100,00\s+21,00\s+121,00/);
    expect(out).toMatch(/12%\s+100,00\s+12,00\s+112,00/);
  });
});
