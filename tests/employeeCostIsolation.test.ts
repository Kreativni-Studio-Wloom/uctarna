import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { MockFirestore, asDb } from './eet/firestoreMock';
import { ALL_PERMISSIONS_FALSE, PRESET_PERMISSIONS } from '@/lib/employees/permissions';
import { stripCostFromCartItems } from '@/lib/employees/cartSanitize';
import { HttpError } from '@/lib/eet/db';
import { buildEmailReportData, generateEmailContent } from '@/lib/email';

const requirePlanMock = vi.hoisted(() => vi.fn(async (_uid: string) => {}));
vi.mock('@/lib/server/plan', () => ({ requirePlan: requirePlanMock }));

import {
  createLegacyEmployeeSale,
  createRedactedProducts,
  deleteRedactedProduct,
  deleteStoreSales,
  hydrateSaleItemCosts,
  listRedactedProducts,
  queryRedactedSales,
  redactProduct,
  redactSale,
  updateDispatchStatus,
  updateRedactedProduct,
} from '@/lib/employees/redactedData';
import { finalizeSale } from '@/lib/eet/finalize';

function makeDb(nowFn = () => new Date()) {
  const m = new MockFirestore(nowFn);
  const withBatch = m as MockFirestore & {
    batch: () => {
      set: (ref: unknown, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
      update: (ref: unknown, data: Record<string, unknown>) => void;
      delete: (ref: unknown) => void;
      commit: () => Promise<void>;
    };
  };
  withBatch.batch = () => {
    const writes: Array<{ kind: 'set' | 'update' | 'delete'; ref: unknown; data?: Record<string, unknown>; merge?: boolean }> = [];
    return {
      set(ref, data, opts) {
        writes.push({ kind: 'set', ref, data, merge: !!opts?.merge });
      },
      update(ref, data) {
        writes.push({ kind: 'update', ref, data });
      },
      delete(ref) {
        writes.push({ kind: 'delete', ref });
      },
      async commit() {
        (m as unknown as { _applyWrites: (w: unknown[]) => void })._applyWrites(writes);
      },
    };
  };
  return withBatch;
}

describe('čisté redakční funkce a sanitizace košíku', () => {
  it('redactProduct odstraní cost, purchasePrice a neznámá pole', () => {
    const out = redactProduct('p1', {
      name: 'Espresso',
      price: 55,
      cost: 12.5,
      purchasePrice: 12.5,
      margin: 42.5,
      category: 'Káva',
      isPopular: true,
      soldCount: 10,
      ean: '8590000000012',
      vatRate: 21,
      secretField: 'leak',
      createdAt: Timestamp.fromDate(new Date('2026-12-01T10:00:00Z')),
      updatedAt: Timestamp.fromDate(new Date('2026-12-02T10:00:00Z')),
    });
    expect(out).toMatchObject({
      id: 'p1',
      name: 'Espresso',
      price: 55,
      category: 'Káva',
      isPopular: true,
      soldCount: 10,
      ean: '8590000000012',
      vatRate: 21,
    });
    expect(out).not.toHaveProperty('cost');
    expect(out).not.toHaveProperty('purchasePrice');
    expect(out).not.toHaveProperty('margin');
    expect(out).not.toHaveProperty('secretField');
  });

  it('redactSale odstraní items[*].cost i případná souhrnná pole nákladů/zisku', () => {
    const out = redactSale('s1', {
      documentId: 'DOC0000001',
      items: [
        { itemId: 'i1', productId: 'p1', productName: 'Espresso', price: 55, quantity: 2, cost: 12, purchasePrice: 12, parentItemId: null, vatRate: 21 },
      ],
      totalAmount: 110,
      totalCosts: 24,
      totalProfit: 66,
      paymentMethod: 'cash',
      currency: 'CZK',
      storeId: 'storeA',
      userId: 'owner1',
      createdByUid: 'emp1',
      createdAt: Timestamp.fromDate(new Date('2026-12-30T10:00:00Z')),
    });
    expect(out.items).toEqual([
      { itemId: 'i1', productId: 'p1', productName: 'Espresso', price: 55, quantity: 2, parentItemId: null, vatRate: 21 },
    ]);
    expect(JSON.stringify(out)).not.toContain('cost');
    expect(JSON.stringify(out)).not.toContain('totalProfit');
    expect(JSON.stringify(out)).not.toContain('purchasePrice');
  });

  it('stripCostFromCartItems odstraní nákupní ceny před zápisem do sdíleného košíku', () => {
    const items = stripCostFromCartItems([
      { itemId: 'i1', productId: 'p1', productName: 'Káva', price: 60, quantity: 1, cost: 14, parentItemId: null },
    ]);
    expect(items).toEqual([
      { itemId: 'i1', productId: 'p1', productName: 'Káva', price: 60, quantity: 1, parentItemId: null },
    ]);
    expect('cost' in items[0]).toBe(false);
  });
});

describe('store-scoped redigovaný přístup k produktům a prodejům', () => {
  const OWNER = 'owner1';
  const EMP = 'emp1';
  const TEMP = 'temp1';
  const CAT_MGR = 'catmgr1';
  const STORE_A = 'storeA';
  const STORE_B = 'storeB';

  let now: Date;
  let db: ReturnType<typeof makeDb>;

  beforeEach(() => {
    now = new Date('2026-12-30T12:00:00.000Z');
    db = makeDb(() => now);
    requirePlanMock.mockReset();
    requirePlanMock.mockResolvedValue(undefined);

    db.seed(`users/${OWNER}/stores/${STORE_A}`, { name: 'Kavárna A', type: 'bistro', isActive: true });
    db.seed(`users/${OWNER}/stores/${STORE_B}`, { name: 'Obchod B', type: 'prodejna', isActive: true });

    db.seed(`users/${OWNER}/stores/${STORE_A}/products/p1`, {
      name: 'Espresso',
      price: 55,
      cost: 14,
      isPopular: false,
      soldCount: 3,
      createdAt: Timestamp.fromDate(now),
      updatedAt: Timestamp.fromDate(now),
    });
    db.seed(`users/${OWNER}/stores/${STORE_A}/products/x1`, {
      name: 'Ovesné mléko',
      price: 15,
      cost: 4,
      isExtra: true,
      isPopular: false,
      soldCount: 1,
      createdAt: Timestamp.fromDate(now),
      updatedAt: Timestamp.fromDate(now),
    });
    db.seed(`users/${OWNER}/stores/${STORE_B}/products/pb1`, {
      name: 'Tajný produkt B',
      price: 200,
      cost: 50,
      isPopular: false,
      soldCount: 0,
      createdAt: Timestamp.fromDate(now),
      updatedAt: Timestamp.fromDate(now),
    });

    db.seed(`users/${OWNER}/stores/${STORE_A}/sales/sOwner`, {
      documentId: 'DOCOWNER01',
      items: [{ productId: 'p1', productName: 'Espresso', price: 55, quantity: 1, cost: 14 }],
      totalAmount: 55,
      paymentMethod: 'cash',
      currency: 'CZK',
      storeId: STORE_A,
      userId: OWNER,
      createdByUid: OWNER,
      served: false,
      createdAt: Timestamp.fromDate(new Date('2026-12-30T10:00:00.000Z')),
    });
    db.seed(`users/${OWNER}/stores/${STORE_A}/sales/sTemp`, {
      documentId: 'DOCTEMP001',
      items: [{ productId: 'p1', productName: 'Espresso', price: 55, quantity: 2, cost: 14 }],
      totalAmount: 110,
      paymentMethod: 'card',
      currency: 'CZK',
      storeId: STORE_A,
      userId: OWNER,
      createdByUid: TEMP,
      served: false,
      eet: { status: 'queued', saleAt: '2026-12-30T11:00:00.000Z' },
      createdAt: Timestamp.fromDate(new Date('2026-12-30T11:00:00.000Z')),
    });

    db.seed(`users/${OWNER}/stores/${STORE_A}/members/${EMP}`, {
      uid: EMP,
      ownerUid: OWNER,
      storeId: STORE_A,
      status: 'active',
      preset: 'employee',
      permissions: PRESET_PERMISSIONS.employee,
    });
    db.seed(`users/${OWNER}/stores/${STORE_A}/members/${TEMP}`, {
      uid: TEMP,
      ownerUid: OWNER,
      storeId: STORE_A,
      status: 'active',
      preset: 'temp',
      permissions: PRESET_PERMISSIONS.temp,
    });
    db.seed(`users/${OWNER}/stores/${STORE_A}/members/${CAT_MGR}`, {
      uid: CAT_MGR,
      ownerUid: OWNER,
      storeId: STORE_A,
      status: 'active',
      preset: 'custom',
      permissions: {
        ...PRESET_PERMISSIONS.employee,
        catalogManage: true,
        catalogDelete: true,
        posRefund: true,
        reportsView: true,
        reportsProfit: false,
      },
    });
  });

  it('zaměstnanec bez reportsProfit čte produkty a extras bez nákupních cen a je izolován na svou prodejnu', async () => {
    const all = await listRedactedProducts(EMP, STORE_A, OWNER, { db: asDb(db) });
    expect(all).toHaveLength(2);
    expect(JSON.stringify(all)).not.toContain('"cost"');
    expect(JSON.stringify(all)).not.toContain('14');

    const extrasOnly = await listRedactedProducts(TEMP, STORE_A, OWNER, { isExtra: true, db: asDb(db) });
    expect(extrasOnly).toHaveLength(1);
    expect(extrasOnly[0].name).toBe('Ovesné mléko');
    expect(extrasOnly[0]).not.toHaveProperty('cost');

    // Izolace prodejen: zaměstnanec STORE_A nesmí číst STORE_B
    await expect(listRedactedProducts(EMP, STORE_B, OWNER, { db: asDb(db) })).rejects.toMatchObject({
      status: 403,
      code: 'store_access_denied',
    });

    // Bez aktivního plánu majitele přístup selže s 402
    requirePlanMock.mockRejectedValueOnce(new HttpError(402, 'subscription_required', 'Plán vypršel'));
    await expect(listRedactedProducts(EMP, STORE_A, OWNER, { db: asDb(db) })).rejects.toMatchObject({ status: 402 });
  });

  it('catalogManage bez reportsProfit upraví cenu/název, zachová majitelovu nákupku a nesmaže ji', async () => {
    // Běžný zaměstnanec bez catalogManage nesmí upravovat ani přidávat
    await expect(
      updateRedactedProduct(EMP, STORE_A, OWNER, 'p1', { price: 65 }, { db: asDb(db), now })
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      createRedactedProducts(EMP, STORE_A, OWNER, [{ name: 'Čaj', price: 45 }], { db: asDb(db), now })
    ).rejects.toMatchObject({ status: 403 });

    // Správce katalogu bez reportsProfit upraví produkt; původní cost=14 ve Firestore zůstane nedotčena!
    const updated = await updateRedactedProduct(
      CAT_MGR,
      STORE_A,
      OWNER,
      'p1',
      { name: 'Espresso Lungo', price: 59 },
      { db: asDb(db), now }
    );
    expect(updated.name).toBe('Espresso Lungo');
    expect(updated.price).toBe(59);
    expect(updated).not.toHaveProperty('cost');

    const stored = db.read(`users/${OWNER}/stores/${STORE_A}/products/p1`);
    expect(stored?.cost).toBe(14);
    expect(stored?.name).toBe('Espresso Lungo');

    // Přidání produktu uloží cost: null a vrátí produkt bez cost
    const [created] = await createRedactedProducts(
      CAT_MGR,
      STORE_A,
      OWNER,
      [{ name: 'Matcha', price: 85 }],
      { db: asDb(db), now }
    );
    expect(created).not.toHaveProperty('cost');
    expect(db.read(`users/${OWNER}/stores/${STORE_A}/products/${created.id}`)?.cost).toBeNull();

    // Smazání vyžaduje catalogDelete
    await deleteRedactedProduct(CAT_MGR, STORE_A, OWNER, created.id, { db: asDb(db) });
    expect(db.read(`users/${OWNER}/stores/${STORE_A}/products/${created.id}`)).toBeUndefined();
  });

  it('brigádník (temp) bez receiptsView čte jen vlastní single doklad a vlastní EET frontu; cizí jsou 403', async () => {
    // range vyžaduje receiptsView / reportsView / posRefund
    await expect(
      queryRedactedSales(TEMP, STORE_A, OWNER, { mode: 'range' }, { db: asDb(db) })
    ).rejects.toMatchObject({ status: 403 });

    // vlastní single doklad projde bez `cost` (temp má posSell + dispatchManage — otestujeme i čistý posSell)
    db.seed(`users/${OWNER}/stores/${STORE_A}/members/cashierOnly`, {
      uid: 'cashierOnly',
      ownerUid: OWNER,
      storeId: STORE_A,
      status: 'active',
      preset: 'custom',
      permissions: { ...PRESET_PERMISSIONS.temp, dispatchManage: false },
    });
    db.seed(`users/${OWNER}/stores/${STORE_A}/sales/sCashier`, {
      documentId: 'DOCCASH001',
      items: [{ productId: 'p1', productName: 'Espresso', price: 55, quantity: 1, cost: 14 }],
      totalAmount: 55,
      paymentMethod: 'cash',
      currency: 'CZK',
      storeId: STORE_A,
      userId: OWNER,
      createdByUid: 'cashierOnly',
      eet: { status: 'queued', saleAt: '2026-12-30T11:30:00.000Z' },
      createdAt: Timestamp.fromDate(now),
    });

    const own = await queryRedactedSales('cashierOnly', STORE_A, OWNER, { mode: 'single', saleId: 'sCashier' }, { db: asDb(db) });
    expect(own.sale?.documentId).toBe('DOCCASH001');
    expect(JSON.stringify(own)).not.toContain('cost');

    await expect(
      queryRedactedSales('cashierOnly', STORE_A, OWNER, { mode: 'single', saleId: 'sOwner' }, { db: asDb(db) })
    ).rejects.toMatchObject({ status: 403 });

    // EET fronta pro čistého pokladníka vrátí jen jeho vlastní doklady, ne doklady jiných
    const queue = await queryRedactedSales('cashierOnly', STORE_A, OWNER, { mode: 'eetQueue' }, { db: asDb(db) });
    expect(queue.sales?.map((s) => s.id)).toEqual(['sCashier']);
    expect(JSON.stringify(queue)).not.toContain('cost');

    // Zaměstnanec s receiptsView vidí všechny doklady v rozmezí, vždy bez `cost`
    const allRange = await queryRedactedSales(EMP, STORE_A, OWNER, { mode: 'range' }, { db: asDb(db) });
    expect(allRange.sales?.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(allRange)).not.toContain('cost');
  });

  it('vytvoření ne-EET prodeje serverově doplní cost z katalogu, zvýší soldCount a klientovi vrátí redigovaný doklad', async () => {
    const res = await createLegacyEmployeeSale(
      TEMP,
      {
        storeId: STORE_A,
        ownerUid: OWNER,
        documentId: 'NEWSALE001',
        sale: {
          items: [{ productId: 'p1', productName: 'Espresso', price: 55, quantity: 2 }],
          totalAmount: 110,
          paymentMethod: 'cash',
          currency: 'CZK',
          eurRate: null,
          customerName: null,
          isRefund: false,
          refundAmount: null,
          paidAmount: 200,
          paidCurrency: 'CZK',
          changeAmount: 90,
          changeAmountEUR: null,
          discount: null,
          discountAmount: 0,
          finalAmount: 110,
          tipAmount: null,
          served: false,
        },
      },
      { db: asDb(db), now }
    );

    // Klient dostane redigovaný doklad bez `cost`
    expect(res.saleId).toBe('NEWSALE001');
    expect(JSON.stringify(res.sale)).not.toContain('cost');

    // Ve Firestore se zafixovalo autoritativní `cost: 14` pro majitelovy reporty a zvýšil se `soldCount`
    const storedSale = db.read(`users/${OWNER}/stores/${STORE_A}/sales/NEWSALE001`);
    expect((storedSale?.items as Array<{ cost?: number }>)[0].cost).toBe(14);
    expect(storedSale?.createdByUid).toBe(TEMP);
    expect(db.read(`users/${OWNER}/stores/${STORE_A}/products/p1`)?.soldCount).toBe(5);

    // Přepsání existujícího dokladu přes stejné documentId je odmítnuto (409)
    await expect(
      createLegacyEmployeeSale(
        TEMP,
        {
          storeId: STORE_A,
          ownerUid: OWNER,
          documentId: 'NEWSALE001',
          sale: {
            items: [{ productId: 'p1', productName: 'Espresso', price: 1, quantity: 1 }],
            totalAmount: 1,
            paymentMethod: 'cash',
            currency: 'CZK',
            eurRate: null,
            customerName: null,
            isRefund: false,
            refundAmount: null,
            paidAmount: 1,
            paidCurrency: 'CZK',
            changeAmount: 0,
            changeAmountEUR: null,
            discount: null,
            discountAmount: 0,
            finalAmount: 1,
            tipAmount: null,
            served: false,
          },
        },
        { db: asDb(db), now }
      )
    ).rejects.toMatchObject({ status: 409, code: 'sale_exists' });
    expect(db.read(`users/${OWNER}/stores/${STORE_A}/sales/NEWSALE001`)?.totalAmount).toBe(110);

    // Brigádník bez posDiscount a posRefund nepropašuje slevu ani vratku
    await expect(
      createLegacyEmployeeSale(
        TEMP,
        {
          storeId: STORE_A,
          ownerUid: OWNER,
          sale: {
            items: [{ productId: 'p1', productName: 'Espresso', price: 55, quantity: 1 }],
            totalAmount: 55,
            paymentMethod: 'cash',
            currency: 'CZK',
            eurRate: null,
            customerName: null,
            isRefund: false,
            refundAmount: null,
            paidAmount: 50,
            paidCurrency: 'CZK',
            changeAmount: 0,
            changeAmountEUR: null,
            discount: { type: 'amount', value: 5 },
            discountAmount: 5,
            finalAmount: 50,
            tipAmount: null,
            served: false,
          },
        },
        { db: asDb(db), now }
      )
    ).rejects.toMatchObject({ status: 403, code: 'permission_denied' });
  });

  it('dispatch update a mazání dokladů vynucují oprávnění a chrání EET doklady', async () => {
    await updateDispatchStatus(TEMP, STORE_A, OWNER, 'prepare', ['sOwner'], { db: asDb(db), now });
    expect(db.read(`users/${OWNER}/stores/${STORE_A}/sales/sOwner`)?.prepared).toBe(true);

    await updateDispatchStatus(TEMP, STORE_A, OWNER, 'serve', ['sOwner'], { db: asDb(db), now });
    expect(db.read(`users/${OWNER}/stores/${STORE_A}/sales/sOwner`)?.served).toBe(true);

    // Bez posRefund nelze mazat
    await expect(deleteStoreSales(EMP, STORE_A, OWNER, ['sOwner'], { db: asDb(db) })).rejects.toMatchObject({ status: 403 });

    // EET doklad nelze smazat ani s posRefund
    await expect(deleteStoreSales(CAT_MGR, STORE_A, OWNER, ['sTemp'], { db: asDb(db) })).rejects.toMatchObject({
      status: 409,
      code: 'delete_blocked',
    });

    // Běžný doklad bez EET se smaže a odečte soldCount
    const del = await deleteStoreSales(CAT_MGR, STORE_A, OWNER, ['sOwner'], { db: asDb(db) });
    expect(del.deletedIds).toEqual(['sOwner']);
    expect(db.read(`users/${OWNER}/stores/${STORE_A}/sales/sOwner`)).toBeUndefined();
    expect(db.read(`users/${OWNER}/stores/${STORE_A}/products/p1`)?.soldCount).toBe(2);
  });

  it('EET finalizeSale doplní chybějící nákupní cenu na serveru a do odpovědi ji nevrací', async () => {
    db.seed(`users/${OWNER}/stores/${STORE_A}`, {
      name: 'Kavárna A',
      type: 'bistro',
      isActive: true,
      eet: { enabled: true, environment: 'playground', eic: 'CZ00000019', unitId: 1 },
    });

    const hydrated = await hydrateSaleItemCosts(asDb(db), OWNER, STORE_A, [
      { productId: 'p1', cost: null },
      { productId: 'quick-sale:1', cost: null },
    ]);
    expect(hydrated[0].cost).toBe(14);
    expect(hydrated[1].cost).toBeNull();

    const r = await finalizeSale(
      asDb(db),
      OWNER,
      {
        storeId: STORE_A,
        documentId: 'EETSALE001',
        sale: {
          items: [{ productId: 'p1', productName: 'Espresso', price: 55, quantity: 1 }],
          totalAmount: 55,
          paymentMethod: 'cash',
          currency: 'CZK',
          eurRate: null,
          customerName: null,
          isRefund: false,
          refundAmount: null,
          paidAmount: 60,
          paidCurrency: 'CZK',
          changeAmount: 5,
          changeAmountEUR: null,
          discount: null,
          discountAmount: 0,
          finalAmount: 55,
          tipAmount: null,
          served: false,
        },
      },
      { actorUid: TEMP, now: () => now, registerNow: false }
    );

    expect(JSON.stringify(r)).not.toContain('cost');
    const saved = db.read(`users/${OWNER}/stores/${STORE_A}/sales/EETSALE001`);
    expect((saved?.items as Array<{ cost?: number }>)[0].cost).toBe(14);
    expect(saved?.createdByUid).toBe(TEMP);
  });

  it('restaurační zaměstnanec bez reportsProfit čte menu a účtuje stůl bez úniku nákladů; v jiném typu provozovny restaurační práva nefungují', async () => {
    const STORE_R = 'storeR';
    const WAITER = 'waiter1';
    db.seed(`users/${OWNER}/stores/${STORE_R}`, { name: 'Restaurace R', type: 'restaurant', isActive: true });
    db.seed(`users/${OWNER}/stores/${STORE_R}/products/pr1`, {
      name: 'Svíčková',
      price: 245,
      cost: 89,
      isPopular: false,
      soldCount: 2,
      createdAt: Timestamp.fromDate(now),
      updatedAt: Timestamp.fromDate(now),
    });
    db.seed(`users/${OWNER}/stores/${STORE_R}/members/${WAITER}`, {
      uid: WAITER,
      ownerUid: OWNER,
      storeId: STORE_R,
      status: 'active',
      preset: 'custom',
      permissions: {
        ...ALL_PERMISSIONS_FALSE,
        restaurantMap: true,
        restaurantServe: true,
        restaurantPay: true,
        dispatchManage: true, // musí se u restaurace ořezat
      },
    });

    const menu = await listRedactedProducts(WAITER, STORE_R, OWNER, { db: asDb(db) });
    expect(menu).toHaveLength(1);
    expect(menu[0].name).toBe('Svíčková');
    expect(JSON.stringify(menu)).not.toContain('cost');
    expect(JSON.stringify(menu)).not.toContain('89');

    // Bistro výdej je v restauraci zablokovaný i kdyby měl v DB dispatchManage: true
    await expect(
      queryRedactedSales(WAITER, STORE_R, OWNER, { mode: 'dispatch' }, { db: asDb(db) })
    ).rejects.toMatchObject({ status: 403, code: 'permission_denied' });

    // restaurantPay bez posSell nesmí obejít zámek stolu přímým prodejem.
    await expect(createLegacyEmployeeSale(
      WAITER,
      {
        storeId: STORE_R,
        ownerUid: OWNER,
        documentId: 'RESTSALE01',
        sale: {
          items: [{ productId: 'pr1', productName: 'Svíčková', price: 245, quantity: 1 }],
          totalAmount: 245,
          paymentMethod: 'cash',
          currency: 'CZK',
          eurRate: null,
          customerName: null,
          isRefund: false,
          refundAmount: null,
          paidAmount: 250,
          paidCurrency: 'CZK',
          changeAmount: 5,
          changeAmountEUR: null,
          discount: null,
          discountAmount: 0,
          finalAmount: 245,
          tipAmount: null,
          served: false,
        },
      },
      { db: asDb(db), now }
    )).rejects.toMatchObject({status:403});
    expect(db.read(`users/${OWNER}/stores/${STORE_R}/sales/RESTSALE01`)).toBeUndefined();

    // V prodejně (STORE_B) restaurační práva nesmí odemknout ani produkty, ani prodej
    db.seed(`users/${OWNER}/stores/${STORE_B}/members/${WAITER}`, {
      uid: WAITER,
      ownerUid: OWNER,
      storeId: STORE_B,
      status: 'active',
      preset: 'custom',
      permissions: { ...ALL_PERMISSIONS_FALSE, restaurantMap: true, restaurantServe: true, restaurantPay: true },
    });
    await expect(listRedactedProducts(WAITER, STORE_B, OWNER, { db: asDb(db) })).rejects.toMatchObject({
      status: 403,
      code: 'permission_denied',
    });
  });
});

describe('nepřímé úniky: e-mailová uzávěrka bez zisku', () => {
  it('generateEmailContent s hideProfit: true zcela skryje zisk v HTML i textu', () => {
    const data = buildEmailReportData(
      { storeName: 'Kavárna', period: 'Denní', startDate: '30.12.2026', endDate: '30.12.2026' },
      {
        totalSales: 200,
        salesInCZK: 200,
        salesInEUR: 0,
        cashSales: 200,
        cardSales: 0,
        qrSales: 0,
        customerCount: 1,
        totalCosts: 60,
        totalProfit: 140,
      },
      [{ paymentMethod: 'cash', items: [{ productId: 'p1', productName: 'Káva', quantity: 2, price: 100, cost: 30, vatRate: 21 }] }],
      [{ id: 'p1', cost: 30 }]
    );

    const visible = generateEmailContent(data, 'Směna');
    expect(visible.html).toContain('Zisk');
    expect(visible.text).toContain('Zisk:');
    expect(visible.text).toContain('(zisk:');

    const hidden = generateEmailContent(data, 'Směna', { hideProfit: true });
    expect(hidden.html).not.toContain('Zisk');
    expect(hidden.html).not.toContain('140 Kč');
    expect(hidden.text).not.toContain('Zisk');
    expect(hidden.text).not.toContain('(zisk:');
    expect(hidden.html).toContain('200 Kč');
    expect(hidden.text).toContain('200 Kč');
  });
});
