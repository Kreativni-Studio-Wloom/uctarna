import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  QUICK_SALE_DEFAULT_NAME,
  QUICK_SALE_MAX_AMOUNT,
  QUICK_SALE_MAX_LABEL_LENGTH,
  QUICK_SALE_PRODUCT_ID_PREFIX,
  addQuickSaleItemToCart,
  applyKeypadKey,
  buildQuickSaleCartItem,
  computeQuickSaleVatPreview,
  filterCatalogCartItems,
  formatKeypadDisplay,
  formatPosCzk,
  isQuickSaleItem,
  isQuickSaleProductId,
  normalizeKeypadInput,
  parseQuickSaleAmount,
  roundCzk,
  type KeypadKey,
} from '@/components/pos/quickSale';
import { applySaleVat, computeVatBreakdown, isVatSale } from '@/lib/vat';
import { buildCashCardSaleDraft, buildQrSaleDraft, buildSumUpPaymentData } from '@/lib/checkoutSale';
import { defaultTestSaleState } from '@/lib/testSales';
import { buildReceiptEscPos } from '@/lib/receiptPrinter';
import { QuickSaleKeypad } from '@/components/pos/QuickSaleKeypad';
import type { CartItem, Sale } from '@/types';

const pressSequence = (keys: KeypadKey[], initial = '') =>
  keys.reduce((acc, key) => applyKeypadKey(acc, key), initial);

describe('číselná klávesnice rychlého prodeje', () => {
  it('zpracuje číslice, 00, čárku, tečku, backspace i vymazání', () => {
    expect(pressSequence(['1', '2', '5'])).toBe('125');
    expect(pressSequence(['1', '00'])).toBe('100');
    expect(pressSequence(['0', '0', '5'])).toBe('5');
    expect(pressSequence(['00'])).toBe('0');
    expect(pressSequence([',', '5'])).toBe('0,5');
    expect(pressSequence(['.', '9', '9'])).toBe('0,99');
    expect(pressSequence(['4', '9', ',', '5', '0'])).toBe('49,50');
    // Ignoruje druhou čárku i třetí desetinné místo
    expect(pressSequence(['4', '9', ',', '5', ',', '9', '8'])).toBe('49,59');
    // 00 za desetinnou čárkou doplní max. do 2 míst
    expect(pressSequence(['1', '2', ',', '00'])).toBe('12,00');
    expect(pressSequence(['1', '2', ',', '5', '00'])).toBe('12,50');
    // Backspace a C
    expect(pressSequence(['1', '2', '5', 'backspace'])).toBe('12');
    expect(pressSequence(['1', '2', '5', 'clear'])).toBe('');
    expect(applyKeypadKey('', 'backspace')).toBe('');
  });

  it('omezuje celou část na 6 číslic (max 999 999,99 Kč)', () => {
    const maxed = pressSequence(['9', '9', '9', '9', '9', '9', '9']);
    expect(maxed).toBe('999999');
    expect(applyKeypadKey('99999', '00')).toBe('999990');
    expect(applyKeypadKey('999999', '00')).toBe('999999');
    expect(pressSequence([',', '9', '9', '9'], maxed)).toBe('999999,99');
    expect(parseQuickSaleAmount('999999,99')).toBe(QUICK_SALE_MAX_AMOUNT);
  });

  it('normalizuje ruční / vložený vstup a parsuje částku', () => {
    expect(normalizeKeypadInput(' 1 250.55 Kč ')).toBe('1250,55');
    expect(normalizeKeypadInput('00042,509')).toBe('42,50');
    expect(parseQuickSaleAmount('')).toBeNull();
    expect(parseQuickSaleAmount('0')).toBeNull();
    expect(parseQuickSaleAmount('0,00')).toBeNull();
    expect(parseQuickSaleAmount('0,01')).toBe(0.01);
    expect(parseQuickSaleAmount('149,5')).toBe(149.5);
    expect(parseQuickSaleAmount('1 250,90')).toBe(1250.9);
  });

  it('formátuje displej a částky v Kč česky bez chyb plovoucí řádové čárky', () => {
    expect(formatKeypadDisplay('')).toBe('0');
    expect(formatKeypadDisplay('1250')).toBe('1 250');
    expect(formatKeypadDisplay('1250,')).toBe('1 250,');
    expect(formatKeypadDisplay('1250,5')).toBe('1 250,5');
    expect(formatKeypadDisplay('0,50')).toBe('0,50');

    expect(roundCzk(0.1 + 0.2)).toBe(0.3);
    expect(roundCzk(19.9 * 3)).toBe(59.7);
    expect(formatPosCzk(0)).toBe('0 Kč');
    expect(formatPosCzk(1250)).toBe('1 250 Kč');
    expect(formatPosCzk(19.9 * 3)).toBe('59,70 Kč');
    expect(formatPosCzk(-125.5)).toBe('-125,50 Kč');
  });
});

describe('DPH a tvorba položky rychlého prodeje', () => {
  it('počítá náhled DPH shora pro sazby 21 %, 12 % a 0 %', () => {
    expect(computeQuickSaleVatPreview(121, 21)).toEqual({ gross: 121, base: 100, vat: 21 });
    expect(computeQuickSaleVatPreview(112, 12)).toEqual({ gross: 112, base: 100, vat: 12 });
    expect(computeQuickSaleVatPreview(50, 0)).toEqual({ gross: 50, base: 50, vat: 0 });

    const odd = computeQuickSaleVatPreview(55, 21);
    expect(odd).toEqual({ gross: 55, base: 45.45, vat: 9.55 });
    expect(roundCzk(odd.base + odd.vat)).toBe(odd.gross);
  });

  it('vytvoří položku neplátce bez pole vatRate a s platným Firestore productId', () => {
    const item = buildQuickSaleCartItem({ amount: 250, store: { vatPayer: false } });
    expect(item.productName).toBe(QUICK_SALE_DEFAULT_NAME);
    expect(item.price).toBe(250);
    expect(item.quantity).toBe(1);
    expect(item.cost).toBeNull();
    expect(item.parentItemId).toBeNull();
    expect('vatRate' in item).toBe(false);
    expect(isQuickSaleItem(item)).toBe(true);
    expect(item.productId.startsWith(QUICK_SALE_PRODUCT_ID_PREFIX)).toBe(true);
    expect(item.productId).not.toContain('/');
    expect(item.productId).not.toMatch(/^__.*__$/);
  });

  it('vytvoří položku plátce se zvolenou sazbou nebo výchozí sazbou prodejny', () => {
    const chosen = buildQuickSaleCartItem({
      amount: 112,
      label: '  Obědové menu  ',
      vatRate: 12,
      store: { vatPayer: true, defaultVatRate: 21 },
    });
    expect(chosen.productName).toBe('Obědové menu');
    expect(chosen.vatRate).toBe(12);

    const zero = buildQuickSaleCartItem({
      amount: 300,
      vatRate: 0,
      store: { vatPayer: true, defaultVatRate: 21 },
    });
    expect(zero.vatRate).toBe(0);

    const fallback = buildQuickSaleCartItem({
      amount: 121,
      store: { vatPayer: true, defaultVatRate: 12 },
    });
    expect(fallback.vatRate).toBe(12);
  });

  it('podporuje vratku, ořízne příliš dlouhý popis a odmítne neplatnou částku', () => {
    const ret = buildQuickSaleCartItem({
      amount: 80.5,
      label: 'x'.repeat(120),
      isReturn: true,
      store: { vatPayer: true },
    });
    expect(ret.quantity).toBe(-1);
    expect(ret.productName).toHaveLength(QUICK_SALE_MAX_LABEL_LENGTH);
    expect(ret.vatRate).toBe(21);

    expect(() => buildQuickSaleCartItem({ amount: 0 })).toThrow();
    expect(() => buildQuickSaleCartItem({ amount: -10 })).toThrow();
    expect(() => buildQuickSaleCartItem({ amount: QUICK_SALE_MAX_AMOUNT + 1 })).toThrow();
  });
});

describe('košík a filtrování katalogových položek', () => {
  it('sloučí shodné položky rychlého prodeje, ale odlišnou cenu, DPH, popis nebo vratku drží zvlášť', () => {
    const catalogItem: CartItem = {
      itemId: 'itm_cat',
      productId: 'prod-1',
      productName: 'Káva',
      price: 65,
      quantity: 1,
      cost: 15,
      parentItemId: null,
      vatRate: 12,
    };
    const a1 = buildQuickSaleCartItem({
      amount: 100,
      vatRate: 21,
      store: { vatPayer: true },
      itemId: 'itm_q1',
      productId: 'quick-sale-1',
    });
    const a2 = buildQuickSaleCartItem({
      amount: 100,
      vatRate: 21,
      store: { vatPayer: true },
      itemId: 'itm_q2',
      productId: 'quick-sale-2',
    });
    const diffVat = buildQuickSaleCartItem({
      amount: 100,
      vatRate: 12,
      store: { vatPayer: true },
      itemId: 'itm_q3',
      productId: 'quick-sale-3',
    });
    const diffLabel = buildQuickSaleCartItem({
      amount: 100,
      label: 'Doprava',
      vatRate: 21,
      store: { vatPayer: true },
      itemId: 'itm_q4',
      productId: 'quick-sale-4',
    });
    const diffPrice = buildQuickSaleCartItem({
      amount: 150,
      vatRate: 21,
      store: { vatPayer: true },
      itemId: 'itm_q5',
      productId: 'quick-sale-5',
    });
    const refundSame = buildQuickSaleCartItem({
      amount: 100,
      vatRate: 21,
      isReturn: true,
      store: { vatPayer: true },
      itemId: 'itm_q6',
      productId: 'quick-sale-6',
    });

    let cart: CartItem[] = [catalogItem];
    cart = addQuickSaleItemToCart(cart, a1);
    cart = addQuickSaleItemToCart(cart, a2);
    cart = addQuickSaleItemToCart(cart, diffVat);
    cart = addQuickSaleItemToCart(cart, diffLabel);
    cart = addQuickSaleItemToCart(cart, diffPrice);
    cart = addQuickSaleItemToCart(cart, refundSame);

    expect(cart).toHaveLength(6);
    expect(cart[1]).toMatchObject({ itemId: 'itm_q1', price: 100, quantity: 2, vatRate: 21 });
    expect(cart[2]).toMatchObject({ itemId: 'itm_q3', price: 100, quantity: 1, vatRate: 12 });
    expect(cart[3]).toMatchObject({ itemId: 'itm_q4', productName: 'Doprava', quantity: 1 });
    expect(cart[4]).toMatchObject({ itemId: 'itm_q5', price: 150, quantity: 1 });
    expect(cart[5]).toMatchObject({ itemId: 'itm_q6', price: 100, quantity: -1 });
  });

  it('filterCatalogCartItems vynechá volné částky pro soldCount a zachová katalogové produkty', () => {
    const items: CartItem[] = [
      { itemId: 'i1', productId: 'prod-coffee', productName: 'Káva', price: 65, quantity: 2 },
      buildQuickSaleCartItem({ amount: 199.5, itemId: 'i2', productId: 'quick-sale-abc' }),
      { itemId: 'i3', productId: 'prod-milk', productName: 'Ovesné mléko', price: 15, quantity: 1, parentItemId: 'i1' },
    ];
    expect(isQuickSaleProductId('quick-sale-abc')).toBe(true);
    expect(isQuickSaleProductId('prod-coffee')).toBe(false);
    expect(isQuickSaleProductId(null)).toBe(false);
    expect(filterCatalogCartItems(items).map((i) => i.productId)).toEqual(['prod-coffee', 'prod-milk']);
  });
});

describe('kompatibilita s checkoutem, DPH, testovacím režimem a tiskem účtenky', () => {
  it('applySaleVat zachová zvolenou sazbu DPH u plátce a odstraní ji u neplátce', () => {
    const q12 = buildQuickSaleCartItem({ amount: 112, vatRate: 12, store: { vatPayer: true } });
    const q0 = buildQuickSaleCartItem({ amount: 50, vatRate: 0, store: { vatPayer: true } });
    const qNoVat = buildQuickSaleCartItem({ amount: 121, store: { vatPayer: false } });

    const forPayer = applySaleVat([q12, q0, qNoVat], { vatPayer: true, defaultVatRate: 21 });
    expect(forPayer.map((i) => i.vatRate)).toEqual([12, 0, 21]);

    const forNonPayer = applySaleVat([q12, q0], { vatPayer: false });
    expect(forNonPayer.every((i) => !('vatRate' in i))).toBe(true);
    expect(isVatSale({ items: forNonPayer })).toBe(false);
  });

  it('volná částka nikdy omylem nezapne výchozí testovací prodej', () => {
    const quick = buildQuickSaleCartItem({ amount: 100 });
    expect(defaultTestSaleState([quick], ['test-prod-1'])).toBe(false);
    expect(
      defaultTestSaleState(
        [{ productId: 'test-prod-1', parentItemId: null }, quick],
        ['test-prod-1']
      )
    ).toBe(false);
  });

  it('sestaví platné doklady pro hotovost, QR i SumUp a správně spočítá rekapitulaci DPH + ESC/POS', () => {
    const payerStore = { vatPayer: true, defaultVatRate: 21 as const, companyName: 'Kavárna', ico: '12345678', dic: 'CZ12345678' };
    const cart: CartItem[] = [
      { itemId: 'i1', productId: 'p1', productName: 'Espresso', price: 65, quantity: 1, cost: 12, parentItemId: null, vatRate: 12 },
      buildQuickSaleCartItem({ amount: 121, label: 'Dárkový poukaz', vatRate: 21, store: payerStore, itemId: 'i2', productId: 'quick-sale-1' }),
      buildQuickSaleCartItem({ amount: 50, label: 'Kauce', vatRate: 0, store: payerStore, itemId: 'i3', productId: 'quick-sale-2' }),
    ];
    const saleCart = applySaleVat(cart, payerStore);
    const total = roundCzk(saleCart.reduce((s, i) => s + i.price * i.quantity, 0));
    expect(total).toBe(236);

    const cashDraft = buildCashCardSaleDraft({
      cart: saleCart,
      actualTotalAmount: total,
      totalAmount: total,
      storeId: 's1',
      userId: 'u1',
      customerName: null,
      isRefund: false,
      refundAmount: total,
      discount: null,
      discountAmount: 0,
      tipParsed: 0,
      paymentMethod: 'cash',
      documentId: 'DOC1234567',
      payInEUR: false,
      eurAmount: total / 25,
      eurRate: 25,
      paidAmount: 300,
      paidCurrency: 'CZK',
      changeAmountCZK: 64,
      changeAmountInEUR: 64 / 25,
      redirectToSumUp: true,
      manualSumUpCode: '',
    });
    expect(cashDraft.totalAmount).toBe(236);
    expect(cashDraft.items).toHaveLength(3);

    const qrDraft = buildQrSaleDraft({
      cart: saleCart,
      actualTotalAmount: total,
      totalAmount: total,
      storeId: 's1',
      userId: 'u1',
      customerName: null,
      isRefund: false,
      refundAmount: total,
      discount: null,
      discountAmount: 0,
      tipParsed: 0,
      documentId: 'DOC1234567',
      variableSymbol: '1234567890',
    });
    expect(qrDraft.paymentMethod).toBe('qr');
    expect(qrDraft.totalAmount).toBe(236);

    const sumUpData = buildSumUpPaymentData(
      {
        storeId: 's1',
        userId: 'u1',
        cart: saleCart,
        actualTotalAmount: total,
        documentId: 'DOC1234567',
        timestamp: 1760000000000,
        discount: null,
        discountAmount: 0,
        tipAmountKc: 0,
        customerName: null,
      },
      true
    );
    expect(sumUpData.cartItems).toHaveLength(3);
    expect(sumUpData.totalAmount).toBe(236);
    expect(sumUpData.eet).toBe(true);

    // Rekapitulace DPH a ESC/POS účtenka
    const vat = computeVatBreakdown({ items: saleCart });
    expect(vat.gross).toBe(236);
    expect(vat.rows.map((r) => r.rate)).toEqual([21, 12, 0]);
    expect(vat.rows[0]).toEqual({ rate: 21, base: 100, vat: 21, gross: 121 });
    expect(vat.rows[2]).toEqual({ rate: 0, base: 50, vat: 0, gross: 50 });

    const receiptBytes = buildReceiptEscPos(
      {
        ...cashDraft,
        id: 'sale-1',
        createdAt: new Date('2026-12-30T14:00:00Z'),
      } as unknown as Sale,
      payerStore
    );
    const receiptText = Array.from(receiptBytes, (b) => String.fromCharCode(b)).join('');
    expect(receiptText).toContain('Darkovy poukaz');
    expect(receiptText).toContain('Kauce');
    expect(receiptText).toContain('21%');
    expect(receiptText).toContain('12%');
    expect(receiptText).toContain('0%');
    expect(receiptText).toContain('DIC: CZ12345678');
  });
});

describe('QuickSaleKeypad renderování (plátce / neplátce / vratka)', () => {
  const noop = () => {};

  it('u plátce DPH zobrazí výběr sazeb 21 / 12 / 0 % a výchozí sazbu prodejny', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSaleKeypad, {
        store: { vatPayer: true, defaultVatRate: 12 },
        isReturnMode: false,
        keyboardEnabled: false,
        onAdd: noop,
        onAddAndCheckout: noop,
      })
    );
    expect(html).toContain('Rychlý prodej · volná částka');
    expect(html).toContain('Cena vč. DPH 12 %');
    expect(html).toContain('21 %');
    expect(html).toContain('12 %');
    expect(html).toContain('0 %');
    expect(html).toContain('Přidat a zaplatit');
  });

  it('u neplátce DPH skryje volbu sazby DPH', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSaleKeypad, {
        store: { vatPayer: false },
        isReturnMode: false,
        keyboardEnabled: false,
        onAdd: noop,
        onAddAndCheckout: noop,
      })
    );
    expect(html).toContain('Rychlý prodej · volná částka');
    expect(html).not.toContain('Sazba DPH');
    expect(html).not.toContain('Cena vč. DPH');
  });

  it('v režimu vratky zobrazí české popisky vratky', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSaleKeypad, {
        store: { vatPayer: false },
        isReturnMode: true,
        keyboardEnabled: false,
        onAdd: noop,
        onAddAndCheckout: noop,
      })
    );
    expect(html).toContain('Rychlá vratka · volná částka');
    expect(html).toContain('Přidat vratku a vyplatit');
  });

  it('při neprázdném košíku zpřesní popisek přímého tlačítka platby', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSaleKeypad, {
        store: { vatPayer: false },
        isReturnMode: false,
        cartItemCount: 2,
        keyboardEnabled: false,
        onAdd: noop,
        onAddAndCheckout: noop,
      })
    );
    expect(html).toContain('Přidat a zaplatit košík');
  });
});
