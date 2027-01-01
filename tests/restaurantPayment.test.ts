import { describe, expect, it, vi } from 'vitest';
import { buildCashCardSaleDraft, buildQrSaleDraft } from '@/lib/checkoutSale';
import { finalizeInputSchema } from '@/lib/eet/finalize';
import { applySaleVat } from '@/lib/vat';

vi.mock('@/lib/firebase', () => ({ db: {}, auth: {} }));
vi.mock('@/lib/eetClient', () => ({ getIdTokenOrNull: vi.fn(async () => 'tok_default') }));

const {
  RESTAURANT_PAY_ENDPOINT,
  buildRestaurantPayPayload,
  calculateRestaurantTotals,
  submitRestaurantPayment,
} = await import('@/components/restaurant/Payment');

const LOCK = 'Ab12Cd34Ef';
const STORE_ID = 'store123';
const OWNER_UID = 'owner456';

const sampleCart = [
  {
    itemId: 'line1',
    productId: 'p1',
    productName: 'Pilsner Urquell 0,5l',
    price: 69,
    quantity: 2,
    cost: 28,
    parentItemId: null,
    vatRate: 21 as const,
    station: 'bar',
    status: 'served',
    note: 'studené',
    round: 'r1',
    at: 1000,
    changed: 1000,
  },
  {
    itemId: 'line2',
    productId: 'p2',
    productName: 'Svíčková na smetaně',
    price: 245,
    quantity: 1,
    cost: 95,
    parentItemId: null,
    vatRate: 12 as const,
  },
];

describe('restaurant Payment adapter: výpočet slev a oprávnění', () => {
  it('bez oprávnění posDiscount ignoruje ruční slevu', () => {
    const res = calculateRestaurantTotals({
      cart: sampleCart,
      discount: { type: 'percentage', value: 20 },
      canDiscount: false,
    });
    expect(res.totalAmount).toBe(383);
    expect(res.effectiveDiscount).toBeNull();
    expect(res.manualDiscountAmount).toBe(0);
    expect(res.discountAmount).toBe(0);
    expect(res.finalAmount).toBe(383);
  });

  it('s oprávněním posDiscount aplikuje procentuální i částkovou slevu a omezí ji tak, aby nevznikla vratka', () => {
    const pct = calculateRestaurantTotals({
      cart: sampleCart,
      discount: { type: 'percentage', value: 10 },
      canDiscount: true,
    });
    expect(pct.discountAmount).toBe(38.3);
    expect(pct.finalAmount).toBe(344.7);

    const over = calculateRestaurantTotals({
      cart: sampleCart,
      discount: { type: 'amount', value: 999 },
      canDiscount: true,
    });
    expect(over.discountAmount).toBe(383);
    expect(over.finalAmount).toBe(0);
  });

  it('kombinuje věrnostní a ruční slevu stejně jako POS', () => {
    const res = calculateRestaurantTotals({
      cart: sampleCart,
      discount: { type: 'percentage', value: 10 },
      canDiscount: true,
      loyaltyResult: { discountTotal: 50, manualAmount: 33.3 },
    });
    expect(res.manualDiscountAmount).toBe(33.3);
    expect(res.discountAmount).toBe(83.3);
    expect(res.finalAmount).toBe(299.7);
  });
});

describe('restaurant Payment adapter: exact finalizeInputSchema payload', () => {
  it('hotovostní platba se spropitným, DPH a slevou projde finalizeInputSchema', () => {
    const vatCart = applySaleVat(sampleCart, { vatPayer: true, defaultVatRate: 21 });
    const draft = buildCashCardSaleDraft({
      cart: vatCart,
      actualTotalAmount: 394.7,
      totalAmount: 383,
      storeId: STORE_ID,
      userId: OWNER_UID,
      customerName: 'Stůl 4',
      isRefund: false,
      refundAmount: 344.7,
      discount: { type: 'percentage', value: 10 },
      discountAmount: 38.3,
      tipParsed: 50,
      paymentMethod: 'cash',
      documentId: LOCK,
      payInEUR: false,
      eurAmount: 0,
      eurRate: 25,
      paidAmount: 500,
      paidCurrency: 'CZK',
      changeAmountCZK: 105.3,
      changeAmountInEUR: 0,
      redirectToSumUp: false,
      manualSumUpCode: '',
    });

    const payload = buildRestaurantPayPayload({
      storeId: STORE_ID,
      ownerUid: OWNER_UID,
      lock: LOCK,
      draft,
      allowCost: false,
    });

    const parsed = finalizeInputSchema.safeParse(payload);
    expect(parsed.success).toBe(true);
    expect(payload.documentId).toBe(LOCK);
    expect(payload.ownerUid).toBe(OWNER_UID);
    expect(payload.sale.currency).toBe('CZK');
    expect(payload.sale.eurRate).toBeNull();
    expect(payload.sale.tipAmount).toBe(50);
    expect('isTest' in payload).toBe(false);
    // Kuchyňská metadata a nákupní cena pro zaměstnance bez reportsProfit se nepropisují.
    expect(payload.sale.items[0]).not.toHaveProperty('station');
    expect(payload.sale.items[0]).not.toHaveProperty('cost');
    expect(payload.sale.items[0].vatRate).toBe(21);
    expect(payload.sale.items[1].vatRate).toBe(12);
  });

  it('ruční platba kartou SumUp přenáší sumUpData s foreignTxId=lock a projde finalizeInputSchema', () => {
    const draft = buildCashCardSaleDraft({
      cart: sampleCart,
      actualTotalAmount: 400,
      totalAmount: 383,
      storeId: STORE_ID,
      userId: OWNER_UID,
      customerName: null,
      isRefund: false,
      refundAmount: 383,
      discount: null,
      discountAmount: 0,
      tipParsed: 17,
      paymentMethod: 'card',
      documentId: LOCK,
      payInEUR: false,
      eurAmount: 0,
      eurRate: 25,
      paidAmount: 0,
      paidCurrency: 'CZK',
      changeAmountCZK: 0,
      changeAmountInEUR: 0,
      redirectToSumUp: false,
      manualSumUpCode: 'SUMUP-TX-99',
    });

    const payload = buildRestaurantPayPayload({
      storeId: STORE_ID,
      ownerUid: OWNER_UID,
      lock: LOCK,
      draft,
      allowCost: true,
    });

    expect(finalizeInputSchema.safeParse(payload).success).toBe(true);
    expect(payload.sale.sumUpData).toEqual({
      foreignTxId: LOCK,
      sumUpTxCode: 'SUMUP-TX-99',
      status: 'success',
      callbackReceived: false,
    });
    expect(payload.sale.items[0].cost).toBe(28);
  });

  it('QR platba a zákonná výjimka EET (bez isTest) projdou finalizeInputSchema', () => {
    const draft = buildQrSaleDraft({
      cart: sampleCart,
      actualTotalAmount: 383,
      totalAmount: 383,
      storeId: STORE_ID,
      userId: OWNER_UID,
      customerName: null,
      isRefund: false,
      refundAmount: 383,
      discount: null,
      discountAmount: 0,
      tipParsed: 0,
      documentId: LOCK,
      variableSymbol: '1234567890',
    });

    const payload = buildRestaurantPayPayload({
      storeId: STORE_ID,
      ownerUid: OWNER_UID,
      lock: LOCK,
      draft,
      nonEvidenceReason: 'Platba převodem na účet bez osobního kontaktu',
      allowCost: true,
    });

    expect(finalizeInputSchema.safeParse(payload).success).toBe(true);
    expect(payload.eetSend).toBe(false);
    expect(payload.nonEvidenceReason).toBe('Platba převodem na účet bez osobního kontaktu');
    expect(payload.sale.variableSymbol).toBe('1234567890');
  });

  it('odmítne neplatný lock (jiná délka nebo znaky) i EUR měnu', () => {
    const qr = buildQrSaleDraft({
      cart: sampleCart,
      actualTotalAmount: 383,
      totalAmount: 383,
      storeId: STORE_ID,
      userId: OWNER_UID,
      customerName: null,
      isRefund: false,
      refundAmount: 383,
      discount: null,
      discountAmount: 0,
      tipParsed: 0,
      documentId: LOCK,
      variableSymbol: '1234567890',
    });

    expect(() =>
      buildRestaurantPayPayload({ storeId: STORE_ID, ownerUid: OWNER_UID, lock: 'short', draft: qr, allowCost: false })
    ).toThrow(/zámek/);

    expect(() =>
      buildRestaurantPayPayload({
        storeId: STORE_ID,
        ownerUid: OWNER_UID,
        lock: 'abc-123456',
        draft: qr,
        allowCost: false,
      })
    ).toThrow(/zámek/);

    const eurDraft = buildCashCardSaleDraft({
      cart: sampleCart,
      actualTotalAmount: 383,
      totalAmount: 383,
      storeId: STORE_ID,
      userId: OWNER_UID,
      customerName: null,
      isRefund: false,
      refundAmount: 383,
      discount: null,
      discountAmount: 0,
      tipParsed: 0,
      paymentMethod: 'cash',
      documentId: LOCK,
      payInEUR: true,
      eurAmount: 15.32,
      eurRate: 25,
      paidAmount: 20,
      paidCurrency: 'EUR',
      changeAmountCZK: 117,
      changeAmountInEUR: 4.68,
      redirectToSumUp: false,
      manualSumUpCode: '',
    });

    expect(() =>
      buildRestaurantPayPayload({
        storeId: STORE_ID,
        ownerUid: OWNER_UID,
        lock: LOCK,
        draft: eurDraft,
        allowCost: false,
      })
    ).toThrow(/CZK/);
  });
});

describe('restaurant Payment adapter: submitRestaurantPayment', () => {
  const validPayload = buildRestaurantPayPayload({
    storeId: STORE_ID,
    ownerUid: OWNER_UID,
    lock: LOCK,
    draft: buildQrSaleDraft({
      cart: sampleCart,
      actualTotalAmount: 383,
      totalAmount: 383,
      storeId: STORE_ID,
      userId: OWNER_UID,
      customerName: null,
      isRefund: false,
      refundAmount: 383,
      discount: null,
      discountAmount: 0,
      tipParsed: 0,
      documentId: LOCK,
      variableSymbol: '1234567890',
    }),
    allowCost: false,
  });

  it('posílá POST /api/restaurant/pay s Bearer auth a vrátí odpověď ve tvaru sales/finalize i bez EET', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ saleId: LOCK, duplicate: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const res = await submitRestaurantPayment(validPayload, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      getToken: async () => 'id-token-1',
      isOnline: () => true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(RESTAURANT_PAY_ENDPOINT);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer id-token-1');
    expect(JSON.parse(String(init.body))).toEqual(validPayload);
    expect(res).toEqual({
      ok: true,
      response: { saleId: LOCK, receiptNo: undefined, duplicate: false, eet: undefined },
    });
  });

  it('při 401 obnoví token a zkusí požadavek jednou znovu', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Expired' }), { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ saleId: LOCK, receiptNo: '2026-000001', duplicate: false, eet: { status: 'sent', pok: 'POK123' } }),
          { status: 200 }
        )
      );
    const getToken = vi.fn(async (refresh: boolean) => (refresh ? 'fresh-tok' : 'stale-tok'));

    const res = await submitRestaurantPayment(validPayload, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      getToken,
      isOnline: () => true,
    });

    expect(getToken).toHaveBeenNthCalledWith(1, false);
    expect(getToken).toHaveBeenNthCalledWith(2, true);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.response.receiptNo).toBe('2026-000001');
      expect(res.response.eet?.status).toBe('sent');
    }
  });

  it('offline před odesláním odmítne bez zápisu a bez nejistého stavu', async () => {
    const fetchMock = vi.fn();
    const res = await submitRestaurantPayment(validPayload, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      getToken: async () => 'tok',
      isOnline: () => false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: false, uncertain: false, fromServer: false });
  });

  it('síťový výpadek a 5xx označí stav jako uncertain=true (zámek se nesmí uvolnit)', async () => {
    const netErr = await submitRestaurantPayment(validPayload, {
      fetchImpl: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
      getToken: async () => 'tok',
      isOnline: () => true,
    });
    expect(netErr).toMatchObject({ ok: false, uncertain: true, fromServer: false });

    const serverErr = await submitRestaurantPayment(validPayload, {
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ error: 'Timeout' }), { status: 504 })) as unknown as typeof fetch,
      getToken: async () => 'tok',
      isOnline: () => true,
    });
    expect(serverErr).toMatchObject({ ok: false, uncertain: true, fromServer: true, status: 504 });
  });

  it('jednoznačné 4xx (např. 403/409) vrátí uncertain=false a fromServer=true', async () => {
    const denied = await submitRestaurantPayment(validPayload, {
      fetchImpl: vi.fn(async () =>
        new Response(JSON.stringify({ error: 'Nemáte oprávnění poskytovat slevy.', code: 'forbidden' }), { status: 403 })
      ) as unknown as typeof fetch,
      getToken: async () => 'tok',
      isOnline: () => true,
    });
    expect(denied).toMatchObject({
      ok: false,
      uncertain: false,
      fromServer: true,
      status: 403,
      code: 'forbidden',
      message: 'Nemáte oprávnění poskytovat slevy.',
    });
  });
});
