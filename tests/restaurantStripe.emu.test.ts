import { afterEach, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)(
  'QR karta při souběhu návratu a webhooku vystaví jeden doklad a odečte položky právě jednou',
  async () => {
    const { adminDb: db } = await import('@/lib/firebase-admin');
    const { settleOnline } = await import('@/lib/restaurant/payment');
    const owner = 'stripeTest' + crypto.randomUUID();
    const store = db.doc(`users/${owner}/stores/test`);
    const product = store.collection('products').doc('burger');
    const live = store.collection('restaurant').doc('live');
    const order = db.collection('restaurantGuestOrders').doc();
    const lock = 'GLK' + order.id;
    const line = {
      itemId: 'item1',
      productId: product.id,
      productName: 'Burger',
      quantity: 2,
      price: 125,
      vatRate: 12,
      parentItemId: null,
    };
    await Promise.all([
      store.set({ type: 'restaurant', vatPayer: true }),
      order.set({ status: 'checkout_pending', stripeLock: lock }),
      product.set({ soldCount: 0, cost: 50 }),
      live.set({
        version: 1,
        bills: [
          {
            id: 'guest',
            guest: true,
            orderId: order.id,
            lock,
            revision: 1,
            waiter: 'waiter',
            table: 'table',
            lines: [line],
          },
        ],
      }),
    ]);
    const settle = (amount: number) => settleOnline(owner, store.id, 'guest', lock, amount);
    await expect(settle(24999)).rejects.toThrow();
    expect((await store.collection('sales').get()).size).toBe(0);
    await Promise.all([settle(25000), settle(25000)]);
    const sales = await store.collection('sales').get();
    expect(sales.size).toBe(1);
    expect(sales.docs[0].id).toBe(lock);
    expect(sales.docs[0].data()).toMatchObject({
      restaurantBill: 'guest',
      paymentMethod: 'card',
      finalAmount: 250,
      currency: 'CZK',
      items: [{ ...line, cost: 50 }],
    });
    expect((await product.get()).get('soldCount')).toBe(2);
    expect((await live.get()).get('bills')).toEqual([]);
    expect((await order.get()).get('status')).toBe('paid');
  },
  15000,
);

it.skipIf(!process.env.FIRESTORE_EMULATOR_HOST).each([false, true])(
  'QR prepayment dispatches exactly once and concurrent shares preserve the balance, items and tips (EET=%s)',
  async (fiscal) => {
    const { adminDb: db } = await import('@/lib/firebase-admin');
    const { issueTableTokens, resolveValidQrToken, guestPaths } = await import('@/lib/restaurant/guestStore');
    const { placeGuestOrder, lockBillForCheckout, releaseBillLock } =
      await import('@/lib/restaurant/guestOrder');
    const { settleVerifiedPaidSession } = await import('@/lib/restaurant/guestStripe');
    const { tableBills } = await import('@/lib/restaurant/guestShare');
    const ownerUid = 'qr' + crypto.randomUUID(),
      storeId = 'cafe',
      account = 'acct_' + ownerUid;
    const store = db.doc(guestPaths.store(ownerUid, storeId));
    const live = db.doc(guestPaths.live(ownerUid, storeId));
    const product = store.collection('products').doc('coffee');
    const line = {
      itemId: 'first',
      productId: product.id,
      productName: 'Káva',
      price: 100,
      quantity: 1,
      parentItemId: null,
      station: 'bar',
      round: 'one',
      note: 'private',
      at: 1,
      changed: 1,
      status: 'served',
    };
    const bill = {
      id: 'bill',
      table: 'table',
      waiter: 'staff',
      revision: 1,
      paying: false,
      guests: 2,
      created: 1,
      lines: [line, { ...line, itemId: 'second' }],
    };
    await Promise.all([
      store.set({ type: 'restaurant', name: 'Café' }),
      db.doc(guestPaths.settings(ownerUid, storeId)).set({
        enabled: true,
        onlinePaymentEnabled: true,
        updatedAt: '2026-01-01',
        allowedProductIds: [product.id],
        stripe: { accountId: account, chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true },
      }),
      db.doc(guestPaths.stripeAccount(account)).set({ ownerUid, storeId }),
      product.set({ name: 'Káva', price: 100, soldCount: 0 }),
      live.set({
        rooms: [{ id: 'room', name: 'Sál', objects: [{ id: 'table', type: 'square', name: 'Stůl 1' }] }],
        bills: [bill, { ...bill, id: 'other', table: 'other' }],
        tickets: [],
        version: 1,
        bar: [product.id],
      }),
    ]);
    const { attrs, creds, eetFetch, eetSettings, okBody } = await import('./eet/fixturesC');
    const transport = eetFetch(okBody, () => 'network', okBody);
    const { Timestamp } = await import('firebase-admin/firestore');
    const certificate = {
      subjectEic: creds.subjectCN,
      serial: creds.serial,
      env: 'playground',
      validFrom: Timestamp.fromDate(creds.notBefore),
      validTo: Timestamp.fromDate(creds.notAfter),
      uploadedAt: Timestamp.now(),
    };
    if (fiscal) {
      vi.setSystemTime(new Date('2026-12-31T12:00:00Z'));
      vi.stubEnv('EET_MASTER_KEY', randomBytes(32).toString('base64'));
      vi.stubEnv('STRIPE_CONNECT_MODE', 'sandbox');
      vi.stubGlobal('fetch', transport.fetchImpl);
      const { playgroundP12, playgroundPassword } = await import('./eet/helpers');
      const { encryptCredentials } = await import('@/lib/eet/credentials');
      await store
        .collection('private')
        .doc('eet')
        .set(encryptCredentials(ownerUid, storeId, playgroundP12(eetSettings.eic), playgroundPassword()));
      await store.update({ eet: { ...eetSettings, certificate, tipsAreBusinessIncome: false } });
    }
    const [token] = await issueTableTokens({ ownerUid, storeId, actorUid: ownerUid, tableIds: ['table'] });
    const qr = await resolveValidQrToken(token.token);
    const publicBills = tableBills(qr.live, 'table');
    const { GET } = await import('@/app/api/restaurant/guest/menu/route');
    const { POST } = await import('@/app/api/restaurant/guest/order/route');
    const menu = await (await GET(new Request('http://localhost/menu?token=' + token.token))).json();
    expect(menu).toMatchObject({ bills: publicBills, items: [{ name: 'Káva' }] });
    expect(menu).not.toHaveProperty('requirePin');
    const response = await POST(
      new Request('http://localhost/order', {
        method: 'POST',
        body: JSON.stringify({
          token: token.token,
          requestId: crypto.randomUUID(),
          items: [],
          tipPercent: 20,
          expectedBaseCents: 10000,
          share: { billId: bill.id, revision: 1, selected: ['first'] },
        }),
      }),
    );
    expect(response.status).toBe(201);
    expect((await response.json()).order).toMatchObject({
      amountCents: 12000,
      tipCents: 2000,
      kind: 'table',
    });
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
    expect(publicBills).toHaveLength(1);
    expect(JSON.stringify(publicBills)).not.toContain('private');
    const quote = (share?: import('@/lib/restaurant/guestTypes').PaymentShare) =>
      placeGuestOrder({
        qr,
        requestId: crypto.randomUUID(),
        tipPercent: 15,
        share,
        items: share ? [] : [{ productId: product.id, quantity: 1, note: 'Ovesné mléko' }],
      });
    const lock = async (q: Awaited<ReturnType<typeof quote>>) =>
      lockBillForCheckout({ ...q, stripeAccountId: account });
    const complete = (result: Awaited<ReturnType<typeof lock>>, delta = 0) => {
      const { orderDoc, lock, amountCents } = result;
      return settleVerifiedPaidSession({
        orderDoc,
        connectedAccountId: account,
        session: {
          id: 'cs_test_' + lock,
          livemode: false,
          status: 'complete',
          payment_status: 'paid',
          currency: 'czk',
          amount_total: amountCents + delta,
          metadata: {
            ownerUid,
            storeId,
            orderId: orderDoc.orderId,
            lock,
            billId: orderDoc.billId,
            connectedAccountId: account,
            sandboxOnly: 'true',
          },
        } as unknown as import('stripe').default.Checkout.Session,
      });
    };
    await expect(quote({ billId: 'other', revision: 1 })).rejects.toThrow();
    if (fiscal) {
      const unsafe = await quote();
      await store.update({ 'eet.environment': 'production' });
      await expect(lock(unsafe)).rejects.toMatchObject({ code: 'qr_eet_unavailable' });
      expect((await live.get()).get('qrReservations')).toBeUndefined();
      await store.update({ 'eet.environment': 'playground' });
    }
    const abandoned = await lock(await quote());
    await releaseBillLock({
      ownerUid,
      storeId,
      billId: abandoned.orderDoc.billId,
      orderId: abandoned.orderDoc.orderId,
      expectedLock: abandoned.lock,
      reason: 'expired',
    });
    expect((await live.get()).get('qrReservations')).toEqual({});
    const prepaid = await lock(await quote());
    await expect(complete(prepaid, -1)).rejects.toThrow();
    expect((await live.get()).get('tickets')).toEqual([]);
    expect((await live.get()).get('bills')).toHaveLength(2);
    if (fiscal) {
      expect(transport.calls).toHaveLength(0);
      await store.update({ 'eet.tipsAreBusinessIncome': true });
    }
    await Promise.all([complete(prepaid), complete(prepaid)]);
    if (fiscal) {
      expect(transport.calls).toHaveLength(1);
      expect(attrs(transport.calls[0].body, 'Data').celk_trzba).toBe('100.00');
    }
    expect((await live.get()).get('tickets')).toMatchObject([
      { table: 'table', line: { station: 'bar', status: 'sent', note: 'Ovesné mléko' } },
    ]);
    expect((await live.get()).get('qrReservations')).toEqual({});
    const share = { billId: 'bill', revision: 1, selected: ['second'] };
    const quotes = await Promise.all([quote(share), quote(share)]);
    const results = await Promise.allSettled(quotes.map(lock));
    expect(results.filter((x) => x.status === 'rejected')).toHaveLength(1);
    const winner = results.find((x) => x.status === 'fulfilled')!;
    if (winner.status !== 'fulfilled') throw Error('missing payment');
    await Promise.all([complete(winner.value), complete(winner.value)]);
    if (fiscal) {
      const failed = store.collection('sales').doc(winner.value.lock);
      expect((await failed.get()).get('eet.status')).toBe('queued');
      expect((await failed.get()).get('eet.data.celk_trzba')).toBe('115.00');
      const { retryDueForStore } = await import('@/lib/eet/queue');
      await retryDueForStore(db, ownerUid, storeId, { now: () => new Date(Date.now() + 120000) });
      expect((await failed.get()).get('eet.status')).toBe('sent');
      expect(attrs(transport.calls[1].body, 'Data')).toEqual(attrs(transport.calls[2].body, 'Data'));
      expect(attrs(transport.calls[2].body, 'Hlavicka').prvni_zaslani).toBe('false');
    }
    const remaining = (await live.get()).get('bills')[0];
    expect(remaining.lines).toEqual([line]);
    expect(remaining.lock).toBeNull();
    await expect(quote(share)).rejects.toThrow();
    const partial = await lock(
      await quote({ billId: 'bill', revision: remaining.revision, amountCents: 3333 }),
    );
    await complete(partial);
    const rest = (await live.get()).get('bills')[0];
    const last = await lock(await quote({ billId: 'bill', revision: rest.revision }));
    expect(last.amountCents).toBe(6667 + 1000);
    if (fiscal) await store.update({ 'eet.enabled': false });
    await complete(last);
    if (fiscal) {
      expect((await store.collection('sales').doc(last.lock).get()).get('eet.status')).toBe('pending');
      await store.update({ 'eet.enabled': true });
      const { retryDueForStore } = await import('@/lib/eet/queue');
      await retryDueForStore(db, ownerUid, storeId, { now: () => new Date(Date.now() + 120000) });
    }
    expect((await live.get()).get('bills')).toEqual([{ ...bill, id: 'other', table: 'other' }]);
    const sales = (await store.collection('sales').get()).docs.map((s) => s.data());
    expect(sales).toHaveLength(4);
    expect(sales.reduce((sum, s) => sum + Math.round(s.finalAmount * 100), 0)).toBe(34500);
    expect(sales.reduce((sum, s) => sum + Math.round(s.tipAmount * 100), 0)).toBe(4500);
    expect((await product.get()).get('soldCount')).toBeCloseTo(3);
    if (fiscal) {
      expect(sales.every((s) => s.eet.status === 'sent' && s.eet.env === 'playground')).toBe(true);
      expect(new Set(sales.map((s) => s.receiptNo)).size).toBe(4);
      expect(sales.map((s) => s.eet.data.celk_trzba).sort()).toEqual(['100.00', '115.00', '38.33', '76.67']);
      const { stornoSale } = await import('@/lib/eet/storno');
      const undo = await stornoSale(db, ownerUid, storeId, prepaid.lock);
      expect(undo.eet).toMatchObject({ status: 'sent', data: { celk_trzba: '-100.00' } });
      expect((await stornoSale(db, ownerUid, storeId, prepaid.lock)).duplicate).toBe(true);
      expect(transport.calls).toHaveLength(6);
    } else {
      expect(sales.every((s) => !s.eet && !s.receiptNo)).toBe(true);
    }
  },
  60000,
);

it.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)(
  'QR úklid ponechá rozpracované platby a stálé kódy',
  async () => {
    const { adminDb: db } = await import('@/lib/firebase-admin');
    const { cleanGuestData } = await import('@/lib/restaurant/guestRetention');
    const orders = db.collection('restaurantGuestOrders');
    const done = orders.doc(),
      pending = orders.doc(),
      locked = orders.doc();
    const token = db.collection('restaurantGuestTokens').doc();
    const updatedAt = '2020-01-01T00:00:00.000Z';
    await Promise.all([
      done.set({ updatedAt, status: 'paid' }),
      pending.set({ updatedAt, status: 'checkout_pending' }),
      locked.set({ updatedAt, stripeLock: 'held' }),
      token.set({ expiresAt: null, revokedAt: null }),
    ]);
    await cleanGuestData(db, new Date('2020-03-01'), new Date('2015-03-01'));
    expect((await db.getAll(done, pending, locked, token)).map((row) => row.exists)).toEqual([
      false,
      true,
      true,
      true,
    ]);
  },
);
