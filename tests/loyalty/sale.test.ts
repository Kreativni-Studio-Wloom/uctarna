import { describe, expect, it } from 'vitest';
import { buildCashCardSaleDraft, buildQrSaleDraft } from '@/lib/checkoutSale';
import { finalizeInputSchema, finalizeSale } from '@/lib/eet/finalize';
import { stornoSale } from '@/lib/eet/storno';
import { saveSumUpSale } from '@/lib/eet/sumupSale';
import { loyaltyReceiptLines, saleDiscountRows } from '@/lib/saleDiscounts';
import { computeVatBreakdown } from '@/lib/vat';
import type { SaleLoyalty } from '@/lib/loyalty/config';
import { STORE, STORE_PATH, UID, cashDraft, salePath, setup } from '../eet/fixturesC';

/* Věrnostní sleva na dokladu: rozpis, DPH, fronta k připsání bodů a storno. */

const loyalty: SaleLoyalty = {
  programId: 'p1', cardId: 'c1', label: 'Jana', number: '2901234567896', unit: 'points',
  discounts: [{ kind: 'rule', refId: 'r1', name: '10. káva zdarma', amount: 20, lines: [{ index: 0, amount: 20 }] }],
  discountTotal: 20, earned: 8, spent: 0, balanceAfter: 58,
};
const outbox = (id: string) => `${STORE_PATH}/state/loyalty/loyaltyOutbox/${id}`;
const parse = (documentId: string, over: object = {}, top: object = {}) => finalizeInputSchema.parse({ storeId: STORE, documentId, sale: cashDraft({ loyalty, discountAmount: 20, ...over }), ...top });

describe('rozpis slev a DPH', () => {
  it('odliší věrnostní slevu od ruční, součet sedí', () => {
    expect(saleDiscountRows({ discount: { type: 'percentage', value: 10 }, discountAmount: 30, loyalty } as never)).toEqual([{ label: '10. káva zdarma', amount: 20 }, { label: 'Sleva 10%', amount: 10 }]);
    expect(saleDiscountRows({ discountAmount: 20, loyalty } as never)).toHaveLength(1);
    expect(saleDiscountRows({ discountAmount: 0 } as never)).toEqual([]);
  });

  it('na účtence není jméno, jen konec čísla karty', () => {
    const lines = loyaltyReceiptLines({ loyalty });
    expect(lines).toEqual(['Věrnostní karta …7896', 'Připsáno: 8 bodů', 'Na kartě: 58 bodů']);
    expect(lines.join()).not.toContain('Jana');
    expect(loyaltyReceiptLines({ loyalty: { ...loyalty, cardId: '', earned: 0, balanceAfter: null } })[1]).toContain('online');
  });

  it('sleva na konkrétní položku sníží jen její sazbu DPH', () => {
    const items = [{ price: 112, quantity: 1, vatRate: 12 as const }, { price: 121, quantity: 1, vatRate: 21 as const }];
    const l = { discounts: [{ lines: [{ index: 0, amount: 112 }] }] };
    const b = computeVatBreakdown({ items, discountAmount: 112, loyalty: l });
    expect(b.rows.find((r) => r.rate === 21)).toMatchObject({ gross: 121, vat: 21 });
    expect(b.rows.find((r) => r.rate === 12)).toMatchObject({ gross: 0, vat: 0 });
    // Zbytek (ruční sleva 12,10) se dál rozpočítá poměrem.
    expect(computeVatBreakdown({ items, discountAmount: 124.1, loyalty: l }).gross).toBeCloseTo(108.9, 2);
  });

  it('storno má přesně opačné DPH než původní doklad, i s ruční slevou', () => {
    const items = [{ price: 60, quantity: 2, vatRate: 12 as const }, { price: 99, quantity: 1, vatRate: 21 as const }];
    const l = { discounts: [{ lines: [{ index: 0, amount: 60 }] }] };
    const a = computeVatBreakdown({ items, discountAmount: 75, loyalty: l });
    const s = computeVatBreakdown({ items: items.map((i) => ({ ...i, quantity: -i.quantity })), discountAmount: -75, loyalty: { discounts: [{ lines: [{ index: 0, amount: -60 }] }] } });
    expect(a.gross).toBe(144);
    expect(s.gross).toBe(-144);
    expect(s.vat).toBeCloseTo(-a.vat, 2);
  });
});

describe('uložení dokladu s kartou', () => {
  const common = { cart: [], actualTotalAmount: 0, totalAmount: 0, storeId: 's', userId: 'u', customerName: '', isRefund: false, refundAmount: 0, discount: null, discountAmount: undefined, tipParsed: 0 };
  it('bez karty se na dokladu nic nepřidá', () => {
    expect(buildQrSaleDraft({ ...common, documentId: 'a', variableSymbol: '1' } as never)).not.toHaveProperty('loyalty');
    expect(buildQrSaleDraft({ ...common, documentId: 'a', variableSymbol: '1', loyalty } as never)).toMatchObject({ loyalty });
    expect(buildCashCardSaleDraft({ ...common, paymentMethod: 'cash', documentId: 'a' } as never)).not.toHaveProperty('loyalty');
  });

  it('EET doklad zařadí body do fronty ve stejné transakci; bez karty a u testu ne', async () => {
    const { mock, db, now } = setup();
    await finalizeSale(db, UID, parse('karta00001'), { now, registerNow: false });
    expect(mock.read(salePath('karta00001'))).toMatchObject({ loyalty: { cardId: 'c1', discountTotal: 20 } });
    expect(mock.read(outbox('karta00001'))).toMatchObject({ op: 'settle', saleId: 'karta00001' });
    await finalizeSale(db, UID, parse('bezkarty01', { loyalty: undefined }), { now, registerNow: false });
    expect(mock.read(outbox('bezkarty01'))).toBeUndefined();
    await finalizeSale(db, UID, parse('test000001', {}, { isTest: true }), { now, registerNow: false });
    expect(mock.read(outbox('test000001'))).toBeUndefined();
  });

  it('storno zařadí vrácení bodů a nese zápornou kopii slevy', async () => {
    const { mock, db, now } = setup();
    await finalizeSale(db, UID, parse('karta00002'), { now, registerNow: false });
    const r = await stornoSale(db, UID, STORE, 'karta00002', { now, registerNow: false });
    expect(mock.read(outbox('karta00002'))).toMatchObject({ op: 'reverse', saleId: 'karta00002' });
    expect(mock.read(outbox(r.saleId))).toBeUndefined();
    expect(mock.read(salePath(r.saleId))).toMatchObject({ loyalty: { discountTotal: -20, earned: -8, discounts: [{ amount: -20, lines: [{ index: 0, amount: -20 }] }] } });
  });

  it.each([['bez EET', null], ['s EET', undefined]])('SumUp platba %s zařadí body jednou, opakovaný callback nic nepřidá', async (_n, eet) => {
    const { mock, db, now } = setup(eet === null ? { eet: null } : {});
    const input = { userId: UID, storeId: STORE, saleDocId: 'sumup00001', sale: { items: [], totalAmount: 100, loyalty }, authUid: UID, now: now() };
    expect((await saveSumUpSale(db, input)).alreadyExists).toBe(false);
    expect(mock.read(outbox('sumup00001'))).toMatchObject({ op: 'settle' });
    expect((await saveSumUpSale(db, input)).alreadyExists).toBe(true);
    await saveSumUpSale(db, { ...input, saleDocId: 'sumup00002', sale: { items: [], totalAmount: 100 } });
    expect(mock.read(outbox('sumup00002'))).toBeUndefined();
  });
});
