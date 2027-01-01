import { guestEetProblem } from './guestEet';
import { QR_TERMS } from './guestLegal';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';
import { getStripeConnectKey, isStripeConnectConfigured, connectWebhookSecret } from './guestConnect';
import type { Firestore } from 'firebase-admin/firestore';
import { cents, type Live, type Room } from './model';
import {
  GUEST_LOCK_RE,
  GUEST_MAX_STATE_BYTES,
  type GuestOrderDoc,
  type GuestSettingsDoc,
} from './guestTypes';
import { guestPaths, issueTableTokens, resolveValidQrToken, revokeStoreTokens } from './guestStore';
import {
  buildGuestMenuItems,
  getGuestOrderView,
  loadStoreProducts,
  lockBillForCheckout,
  placeGuestOrder,
  releaseBillLock,
} from './guestOrder';
import {
  cancelGuestStripeCheckout,
  createGuestStripeCheckout,
  handleConnectedAccountWebhook,
  startOwnerStripeOnboarding,
} from './guestStripe';

/* ---------------------------------------------------------------------------
 * Minimal in-memory Firestore mock supporting doc/collection/where/tx/batch.
 * ------------------------------------------------------------------------- */
function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

class MemoryFirestore {
  readonly store = new Map<string, Record<string, unknown>>();

  doc(path: string) {
    const { store } = this;
    return {
      path,
      id: path.split('/').pop()!,
      async get() {
        const val = store.get(path);
        return {
          exists: val !== undefined,
          id: path.split('/').pop()!,
          data: () => (val ? clone(val) : undefined),
        };
      },
      async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
        if (opts?.merge && store.has(path)) {
          store.set(path, { ...store.get(path)!, ...clone(data) });
        } else {
          store.set(path, clone(data));
        }
      },
      async update(data: Record<string, unknown>) {
        if (!store.has(path)) throw new Error(`Missing doc ${path}`);
        store.set(path, { ...store.get(path)!, ...clone(data) });
      },
      async delete() {
        store.delete(path);
      },
    };
  }

  collection(colPath: string) {
    const { store } = this;
    const listEntries = () => {
      const prefix = `${colPath}/`;
      const out: Array<{ id: string; path: string; data: Record<string, unknown> }> = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          out.push({ id: k.slice(prefix.length), path: k, data: v });
        }
      }
      return out;
    };
    const makeSnap = (entries: Array<{ id: string; path: string; data: Record<string, unknown> }>) => ({
      docs: entries.map((e) => ({
        id: e.id,
        ref: this.doc(e.path),
        exists: true,
        data: () => clone(e.data),
      })),
    });

    return {
      async get() {
        return makeSnap(listEntries());
      },
      where(field: string, op: string, value: unknown) {
        return {
          async get() {
            const filtered = listEntries().filter((e) => op === '==' && e.data[field] === value);
            return makeSnap(filtered);
          },
        };
      },
    };
  }

  batch() {
    const ops: Array<() => void> = [];
    const { store } = this;
    return {
      set(ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
        ops.push(() => {
          if (opts?.merge && store.has(ref.path)) {
            store.set(ref.path, { ...store.get(ref.path)!, ...clone(data) });
          } else {
            store.set(ref.path, clone(data));
          }
        });
      },
      update(ref: { path: string }, data: Record<string, unknown>) {
        ops.push(() => {
          if (!store.has(ref.path)) throw new Error(`Missing doc ${ref.path}`);
          store.set(ref.path, { ...store.get(ref.path)!, ...clone(data) });
        });
      },
      async commit() {
        for (const op of ops) op();
      },
    };
  }

  async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
    const stagedWrites: Array<() => void> = [];
    const { store } = this;
    const tx = {
      async getAll(...refs: { path: string }[]) {
        return Promise.all(refs.map((ref) => this.get(ref)));
      },
      async get(ref: { path: string }) {
        const val = store.get(ref.path);
        return {
          exists: val !== undefined,
          id: ref.path.split('/').pop()!,
          data: () => (val ? clone(val) : undefined),
        };
      },
      set(ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
        stagedWrites.push(() => {
          if (opts?.merge && store.has(ref.path)) {
            store.set(ref.path, { ...store.get(ref.path)!, ...clone(data) });
          } else {
            store.set(ref.path, clone(data));
          }
        });
      },
      update(ref: { path: string }, data: Record<string, unknown>) {
        stagedWrites.push(() => {
          if (!store.has(ref.path)) throw new Error(`Missing doc ${ref.path}`);
          store.set(ref.path, { ...store.get(ref.path)!, ...clone(data) });
        });
      },
    };
    const result = await fn(tx);
    for (const w of stagedWrites) w();
    return result;
  }

  asFirestore(): Firestore {
    return this as unknown as Firestore;
  }
}

const OWNER = 'owner_1';
const STORE = 'store_1';

function seedRestaurant(
  mem: MemoryFirestore,
  overrides?: { live?: Partial<Live>; settings?: Partial<GuestSettingsDoc> },
) {
  const rooms: Room[] = [
    {
      id: 'room_main',
      name: 'Hlavní sál',
      objects: [
        { id: 'tbl_1', name: 'Stůl 1', type: 'round', x: 100, y: 100, w: 60, h: 60, angle: 0, seats: 4 },
        { id: 'wall_1', name: 'Zeď', type: 'wall', x: 0, y: 0, w: 200, h: 10, angle: 0, seats: 0 },
      ],
    },
  ];
  const live: Live = {
    rooms,
    bills: [],
    wait: 15,
    bar: ['prod_beer'],
    version: 3,
    ...overrides?.live,
  };
  mem.store.set(guestPaths.store(OWNER, STORE), {
    name: 'Bistro U Kocouře',
    type: 'restaurant',
    isActive: true,
    vatPayer: true,
    defaultVatRate: 21,
  });
  mem.store.set(guestPaths.live(OWNER, STORE), live as unknown as Record<string, unknown>);
  mem.store.set(`${guestPaths.products(OWNER, STORE)}/prod_burger`, {
    name: 'Hovězí burger',
    price: 245,
    cost: 95,
    category: 'Jídlo',
    isExtra: false,
    vatRate: 12,
  });
  mem.store.set(`${guestPaths.products(OWNER, STORE)}/prod_beer`, {
    name: 'Plzeň 0,5l',
    price: 69,
    cost: 28,
    category: 'Nápoje',
    isExtra: false,
    vatRate: 21,
  });
  mem.store.set(`${guestPaths.products(OWNER, STORE)}/prod_secret`, {
    name: 'VIP položka mimo allowlist',
    price: 999,
    cost: 400,
    category: 'VIP',
    isExtra: false,
  });
  mem.store.set(`${guestPaths.products(OWNER, STORE)}/extra_cheese`, {
    name: 'Extra čedar',
    price: 35,
    cost: 10,
    category: 'Doplňky',
    isExtra: true,
    vatRate: 12,
  });
  mem.store.set(guestPaths.settings(OWNER, STORE), {
    agreement: {version: QR_TERMS, by: OWNER, at: '2026-01-01T00:00:00.000Z', seller: {name:'Test', address:'Test 1, Praha', ico:'23007966', email:'test@example.cz', phone:'123456789', register:'Živnostenský rejstřík'}},
    enabled: true,
    onlinePaymentEnabled: true,
    allowedProductIds: ['prod_burger', 'prod_beer'],
    allowedExtraIds: ['extra_cheese'],
    unavailableProductIds: [],
    welcomeMessage: 'Vítejte!',
    maxOrderItems: 20,
    maxOrderAmountCzk: 10000,
    stripe: {
      accountId: 'acct_test_rest_1',
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      onboardingComplete: true,
      requirementsCurrentlyDue: [],
      email: 'owner@example.com',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: OWNER,
    ...overrides?.settings,
  });
  mem.store.set(guestPaths.stripeAccount('acct_test_rest_1'), {
    accountId: 'acct_test_rest_1',
    ownerUid: OWNER,
    storeId: STORE,
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
}

describe('Restaurant guest QR ordering + Stripe Connect', () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    process.env.STRIPE_CONNECT_MODE = 'sandbox';
    delete process.env.STRIPE_CONNECT_LIVE_KEY;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'uctarna-sandbox-7f29';
    process.env.STRIPE_CONNECT_SANDBOX_KEY = 'rk_test_51SandboxOnlyKeyForTests000000';
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = 'whsec_test_connect_secret_1234567890';
  });

  afterEach(() => {
    process.env = { ...prevEnv };
  });

  function liveConfig() {
    delete process.env.FIRESTORE_EMULATOR_HOST;
    delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
    delete process.env.NEXT_PUBLIC_FIREBASE_EMULATORS;
    delete process.env.STRIPE_CONNECT_SANDBOX_KEY;
    Object.assign(process.env, {
      STRIPE_CONNECT_MODE: 'live',
      STRIPE_CONNECT_LIVE_KEY: 'rk_live_fixture',
      STRIPE_CONNECT_LIVE_WEBHOOK_SECRET: 'whsec_live_fixture',
      STRIPE_CONNECT_APP_URL: 'https://app.uctarna.eu',
      VERCEL_ENV: 'production',
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'prodejni-system-uctarna',
      FIREBASE_SERVICE_ACCOUNT_KEY: JSON.stringify({ project_id: 'prodejni-system-uctarna' }),
    });
  }

  it('allows valid production EET with live Stripe and rejects mismatched or expiring certificates', () => {
    const now = new Date('2026-12-31T12:00:00Z');
    const certificate = {
      subjectEic: 'CZ00000019', serial: 'fixture', env: 'production' as const,
      validFrom: new Date('2026-01-01'), validTo: new Date('2027-01-01'), uploadedAt: now,
    };
    const eet = { enabled: true, environment: 'production' as const, eic: certificate.subjectEic, unitId: 303, certificate };
    expect(guestEetProblem(eet, now)).toContain('Playground');
    liveConfig();
    expect(guestEetProblem(eet, now)).toBeNull();
    expect(guestEetProblem(undefined, now)).toBeNull();
    expect(guestEetProblem({ ...eet, enabled: false, certificate: undefined }, now)).toBeNull();
    expect(guestEetProblem({ ...eet, environment: 'playground' }, now)).toContain('Produkce');
    expect(guestEetProblem({ ...eet, certificate: undefined }, now)).toContain('certifikát');
    expect(guestEetProblem({ ...eet, unitId: 0 }, now)).toBeTruthy();
    expect(guestEetProblem({ ...eet, certificate: { ...certificate, validTo: new Date(now.getTime() + 120000) } }, now)).toBeTruthy();
  });

  it('requires an isolated live deployment, a restricted key and a separate webhook', () => {
    liveConfig();
    expect(getStripeConnectKey()).toBe('rk_live_fixture');
    expect(connectWebhookSecret()).toBe('whsec_live_fixture');
    delete process.env.STRIPE_CONNECT_LIVE_WEBHOOK_SECRET;
    expect(connectWebhookSecret()).toBeNull();
    for (const [field, value] of Object.entries({
      VERCEL_ENV: 'preview',
      FIRESTORE_EMULATOR_HOST: 'localhost:8099',
      STRIPE_CONNECT_SANDBOX_KEY: 'rk_test_fixture',
      STRIPE_CONNECT_APP_URL: 'http://localhost:3000',
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'uctarna-sandbox-7f29',
      FIREBASE_SERVICE_ACCOUNT_KEY: '{}',
      STRIPE_CONNECT_MODE: 'sandbox',
      STRIPE_CONNECT_LIVE_KEY: 'rk_test_fixture',
    })) {
      liveConfig();
      process.env[field] = value;
      expect(isStripeConnectConfigured(), field).toBe(false);
    }
    liveConfig();
    process.env.STRIPE_SECRET_KEY = 'sk_live_fixture';
    delete process.env.STRIPE_CONNECT_LIVE_KEY;
    expect(getStripeConnectKey()).toBeNull();
    process.env.STRIPE_CONNECT_LIVE_KEY = 'sk_live_fixture';
    expect(isStripeConnectConfigured()).toBe(false);
  });

  it('enforces sandbox-only restricted key and rejects live or standard keys', () => {
    expect(getStripeConnectKey()).toBe('rk_test_51SandboxOnlyKeyForTests000000');

    process.env.STRIPE_CONNECT_SANDBOX_KEY = 'sk_live_forbidden';
    expect(() => getStripeConnectKey()).toThrow(/omezený klíč/);

    process.env.STRIPE_CONNECT_SANDBOX_KEY = 'rk_live_forbidden';
    expect(() => getStripeConnectKey()).toThrow(/omezený klíč/);

    process.env.STRIPE_CONNECT_SANDBOX_KEY = 'sk_test_not_restricted';
    expect(() => getStripeConnectKey()).toThrow(/omezený klíč/);

    delete process.env.STRIPE_CONNECT_SANDBOX_KEY;
    expect(getStripeConnectKey()).toBeNull();
  });

  it('keeps printed codes valid until revoked, and prevents orders without Stripe', async () => {
    const mem = new MemoryFirestore();
    seedRestaurant(mem, { settings: { onlinePaymentEnabled: false } });
    const db = mem.asFirestore();
    const [token] = await issueTableTokens({
      ownerUid: OWNER,
      storeId: STORE,
      actorUid: OWNER,
      tableIds: ['tbl_1'],
      expiresInDays: 0,
      db,
    });
    expect(token.expiresAt).toBeNull();
    const nowMs = Date.now() + 10 * 365 * 86400000;
    const qr = await resolveValidQrToken(token.token, db, nowMs);
    await expect(
      placeGuestOrder({
        qr,
        db,
        requestId: crypto.randomUUID(),
        items: [{ productId: 'prod_beer', quantity: 1 }],
      }),
    ).rejects.toThrow(/vypnuté/);
    await revokeStoreTokens({ ownerUid: OWNER, storeId: STORE, tokenHash: token.tokenHash, db, nowMs });
    await expect(resolveValidQrToken(token.token, db, nowMs)).rejects.toThrow(/zneplatněn/);
  });

  it('blocks new orders in payment-only mode and supports one payer at a time without a code', async () => {
    const mem = new MemoryFirestore();
    const line = {
      itemId: 'burger',
      productId: 'prod_burger',
      productName: 'Burger',
      quantity: 1,
      price: 245,
      station: 'kitchen' as const,
      status: 'served' as const,
      note: '',
      round: 'r',
      at: 10,
      changed: 20,
    };
    seedRestaurant(mem, {
      settings: { paymentOnly: true },
      live: {
        bills: [
          {
            id: 'bill',
            table: 'tbl_1',
            waiter: OWNER,
            revision: 1,
            lines: [line],
            paying: true,
            guests: 1,
            created: 1,
          },
        ],
      },
    });
    const db = mem.asFirestore();
    const [token] = await issueTableTokens({
      ownerUid: OWNER,
      storeId: STORE,
      actorUid: OWNER,
      tableIds: ['tbl_1'],
      db,
    });
    const qr = await resolveValidQrToken(token.token, db);
    await expect(
      placeGuestOrder({
        qr,
        requestId: crypto.randomUUID(),
        items: [{ productId: 'prod_beer', quantity: 1 }],
        db,
      }),
    ).rejects.toThrow(/vypnuté/);
    const pay = (amountCents: number) =>
      placeGuestOrder({
        qr,
        db,
        requestId: crypto.randomUUID(),
        items: [],
        share: { billId: 'bill', revision: 1, amountCents },
        tipPercent: 15,
      });
    await expect(pay(24501)).rejects.toThrow();
    await expect(pay(24000)).rejects.toThrow();
    await expect(pay(1499)).rejects.toThrow();
    const [a, b] = await Promise.all([pay(10000), pay(14500)]);
    expect(a.order).toMatchObject({ amountCents: 11500, tipCents: 1500, canPay: true });
    const lock = (o: typeof a) => lockBillForCheckout({ ...o, stripeAccountId: 'acct_test_rest_1', db });
    const result = await lock(a);
    expect(cents(result.bill.lines)).toBe(10000);
    await expect(lock(b)).rejects.toThrow();
    await releaseBillLock({
      orderId: a.orderId,
      ownerUid: OWNER,
      storeId: STORE,
      billId: 'bill',
      expectedLock: result.lock,
      reason: 'expired',
      db,
    });
    await expect(lock(b)).rejects.toThrow();
    expect((await resolveValidQrToken(token.token, db)).live.bills[0]).toMatchObject({
      lock: null,
      revision: 3,
      lines: [line],
    });
  });

  it('checks required groups against the current menu when the guest submits', async () => {
    const mem = new MemoryFirestore();
    seedRestaurant(mem);
    const db = mem.asFirestore();
    const [token] = await issueTableTokens({
      ownerUid: OWNER,
      storeId: STORE,
      actorUid: OWNER,
      tableIds: ['tbl_1'],
      db,
    });
    const qr = await resolveValidQrToken(token.token, db);
    mem.store.get(guestPaths.live(OWNER, STORE))!.menuRules = {
      sections: [],
      groups: [{ id: 'cheese', name: 'Sýr', min: 1, max: 1, ids: ['extra_cheese'] }],
      dishes: { prod_burger: { groups: ['cheese'], allergens: [], info: '' } },
    };
    await expect(
      placeGuestOrder({
        qr,
        requestId: crypto.randomUUID(),
        items: [{ productId: 'prod_burger', quantity: 1 }],
        db,
      }),
    ).rejects.toThrow(/Sýr/);
  });

  it('enforces opt-in, explicit QR expiry, live table check, and instant revocation', async () => {
    const mem = new MemoryFirestore();
    seedRestaurant(mem);
    const db = mem.asFirestore();
    const now = Date.parse('2026-06-01T12:00:00.000Z');

    // Non-table fixture cannot get a token
    await expect(
      issueTableTokens({
        ownerUid: OWNER,
        storeId: STORE,
        actorUid: OWNER,
        tableIds: ['wall_1'],
        expiresInDays: 7,
        db,
        nowMs: now,
      }),
    ).rejects.toThrow(/není v publikovaném plánu/);

    const [created] = await issueTableTokens({
      ownerUid: OWNER,
      storeId: STORE,
      actorUid: OWNER,
      tableIds: ['tbl_1'],
      expiresInDays: 2,
      db,
      nowMs: now,
    });
    expect(created.active).toBe(true);

    // Valid right now
    const qr = await resolveValidQrToken(created.token, db, now + 60_000);
    expect(qr.table.id).toBe('tbl_1');

    // Expired after 2 days
    await expect(resolveValidQrToken(created.token, db, now + 2 * 24 * 60 * 60 * 1000 + 1)).rejects.toThrow(
      /vypršela/,
    );

    // Opt-in disabled blocks access
    mem.store.set(guestPaths.settings(OWNER, STORE), {
      ...mem.store.get(guestPaths.settings(OWNER, STORE))!,
      enabled: false,
    });
    await expect(resolveValidQrToken(created.token, db, now + 60_000)).rejects.toThrow(/vypnuté/);

    // Re-enable then revoke -> rejected as revoked
    mem.store.set(guestPaths.settings(OWNER, STORE), {
      ...mem.store.get(guestPaths.settings(OWNER, STORE))!,
      enabled: true,
    });
    await revokeStoreTokens({
      ownerUid: OWNER,
      storeId: STORE,
      tokenHash: created.tokenHash,
      db,
      nowMs: now + 1000,
    });
    await expect(resolveValidQrToken(created.token, db, now + 2000)).rejects.toThrow(/zneplatněn/);
  });

  it('accepts a QR order without a PIN for online payment after the previous visit ended', async () => {
    const mem = new MemoryFirestore();
    seedRestaurant(mem);
    const db = mem.asFirestore();
    const now = Date.parse('2026-06-01T12:00:00.000Z');
    mem.store.get(guestPaths.live(OWNER, STORE))!.visitEnds = { tbl_1: now - 1 };
    const [tok] = await issueTableTokens({
      ownerUid: OWNER,
      storeId: STORE,
      actorUid: OWNER,
      tableIds: ['tbl_1'],
      expiresInDays: 7,
      db,
      nowMs: now,
    });
    const qr = await resolveValidQrToken(tok.token, db, now);
    const request = {
      requestId: crypto.randomUUID(),
      qr,
      items: [{ productId: 'prod_burger', quantity: 1 }],
      db,
      nowMs: now,
    };
    const placed = await placeGuestOrder(request);
    expect(placed.order.canPay).toBe(true);
    await expect(
      placeGuestOrder({ ...request, requestId: crypto.randomUUID(), tipPercent: -1 }),
    ).rejects.toThrow();
    await expect(
      placeGuestOrder({ ...request, requestId: crypto.randomUUID(), expectedBaseCents: 1000 }),
    ).rejects.toThrow();
    expect((await placeGuestOrder(request)).orderId).toBe(placed.orderId);
  });

  it('places guest order with server prices, allowlist, extras, state.bar station, private draft, and 650KB limit', async () => {
    const mem = new MemoryFirestore();
    seedRestaurant(mem);

    const db = mem.asFirestore();
    const now = Date.parse('2026-06-01T12:00:00.000Z');

    const [tok] = await issueTableTokens({
      ownerUid: OWNER,
      storeId: STORE,
      actorUid: OWNER,
      tableIds: ['tbl_1'],
      expiresInDays: 7,
      db,
      nowMs: now,
    });
    const qr = await resolveValidQrToken(tok.token, db, now);

    // Public menu excludes non-allowlisted product and never exposes cost
    const products = await loadStoreProducts(OWNER, STORE, db);
    const menu = buildGuestMenuItems(products, qr.settings, qr.live.bar);
    expect(menu.items.map((i) => i.id).sort()).toEqual(['prod_beer', 'prod_burger']);
    expect(menu.items.find((i) => i.id === 'prod_beer')?.station).toBe('bar');
    expect(menu.items.find((i) => i.id === 'prod_burger')?.station).toBe('kitchen');
    expect('cost' in (menu.items[0] as unknown as Record<string, unknown>)).toBe(false);

    // Reject product outside allowlist
    await expect(
      placeGuestOrder({
        requestId: crypto.randomUUID(),
        qr,
        items: [{ productId: 'prod_secret', quantity: 1 }],
        db,
        nowMs: now,
      }),
    ).rejects.toThrow(/není momentálně dostupná/);

    const orderRequest = {
      requestId: crypto.randomUUID(),
      qr,
      guests: 2,
      items: [
        {
          productId: 'prod_burger',
          quantity: 1,
          note: 'bez cibule',
          extras: [{ productId: 'extra_cheese', quantity: 1 }],
        },
        { productId: 'prod_beer', quantity: 1 },
      ],
      db,
      nowMs: now,
    };
    const placed = await placeGuestOrder(orderRequest);
    const retry = await placeGuestOrder(orderRequest);
    expect(retry.orderId).toBe(placed.orderId);
    expect(retry.orderSecret).toBe(placed.orderSecret);

    expect(placed.order.status).toBe('approved');
    expect(placed.order.canPay).toBe(true);
    expect(placed.order.amountCents).toBe((245 + 35 + 69) * 100);

    const live = mem.store.get(guestPaths.live(OWNER, STORE)) as unknown as Live;
    expect(live.version).toBe(3);
    expect(live.bills).toHaveLength(0);
    const bill = placed.order;
    expect(bill.lines).toHaveLength(3);
    expect(bill.lines.every((l) => !('cost' in l))).toBe(true);
    expect(bill.lines.every((l) => l.status === 'pending')).toBe(true);
    const burgerLine = bill.lines.find((l) => l.productId === 'prod_burger')!;
    const cheeseLine = bill.lines.find((l) => l.productId === 'extra_cheese')!;
    const beerLine = bill.lines.find((l) => l.productId === 'prod_beer')!;
    expect(burgerLine.station).toBe('kitchen');
    expect(cheeseLine.parentItemId).toBe(burgerLine.itemId);
    expect(beerLine.station).toBe('bar');

    // Guest isolation: wrong secret cannot view order
    await expect(
      getGuestOrderView({
        orderId: placed.orderId,
        orderSecret: 'wrong_secret_0000000000000000',
        db,
        nowMs: now,
      }),
    ).rejects.toThrow(/nebyla nalezena/);

    await lockBillForCheckout({ ...placed, db, nowMs: now, stripeAccountId: 'acct_test_rest_1' });
    expect((await resolveValidQrToken(tok.token, db, now)).live.bills).toEqual([]);

    // 650KB state size cap check
    const hugeNote = 'x'.repeat(GUEST_MAX_STATE_BYTES);
    mem.store.set(guestPaths.live(OWNER, STORE), {
      ...live,
      tickets: [{ table: 'tbl_1', bill: 'b', line: { ...burgerLine, note: hugeNote } }],
    } as unknown as Record<string, unknown>);
    await expect(
      placeGuestOrder({
        requestId: crypto.randomUUID(),
        qr,
        items: [{ productId: 'prod_beer', quantity: 1 }],
        db,
        nowMs: now,
      }),
    ).rejects.toThrow(/příliš mnoho otevřených objednávek/);
  });

  it.each([false, true])(
    'live=%s locks approved bill, cancels only after verified Stripe expiry, and settles via connected webhook idempotently',
    async (liveMode) => {
      if (liveMode) liveConfig();
      const webhookKey = liveMode ? 'STRIPE_CONNECT_LIVE_WEBHOOK_SECRET' : 'STRIPE_CONNECT_WEBHOOK_SECRET';
      const mem = new MemoryFirestore();
      seedRestaurant(mem);
      const db = mem.asFirestore();
      const now = Date.parse('2026-06-01T12:00:00.000Z');

      const [tok] = await issueTableTokens({
        ownerUid: OWNER,
        storeId: STORE,
        actorUid: OWNER,
        tableIds: ['tbl_1'],
        expiresInDays: 7,
        db,
        nowMs: now,
      });
      const qr = await resolveValidQrToken(tok.token, db, now);
      const live = mem.store.get(guestPaths.live(OWNER, STORE)) as unknown as Live;
      live.bills.push({
        id: 'b1',
        table: qr.table.id,
        guests: 2,
        waiter: OWNER,
        revision: 2,
        created: now,
        paying: false,
        lines: [
          {
            itemId: 'burger',
            productId: 'prod_burger',
            productName: 'Burger',
            quantity: 1,
            price: 245,
            status: 'served',
            station: 'kitchen',
            round: '1',
            note: 'private',
            at: now,
            changed: now,
          },
        ],
      });
      const quote = (revision: number) =>
        placeGuestOrder({
          qr,
          db,
          items: [],
          requestId: crypto.randomUUID(),
          nowMs: now,
          share: { billId: 'b1', revision },
          tipPercent: 10,
        });
      let placed = await quote(2);
      expect(placed.order.lines[0].note).toBe('');

      // Mock Stripe client for Direct Charge Checkout + expiry + webhook verification
      const sessions = new Map<string, Stripe.Checkout.Session>();
      let seq = 1;
      let payoutsEnabled = true;
      const realStripe = new Stripe('rk_test_51DummyOnlyForWebhookSign00000');
      const mockStripe = {
        webhooks: realStripe.webhooks,
        v2: {
          core: {
            accountLinks: {
              create: vi.fn(async () => ({
                livemode: liveMode,
                url: 'https://connect.stripe.com/setup/s/test_1',
              })),
            },
            accounts: {
              retrieve: vi.fn(async (id: string) => ({
                id,
                livemode: liveMode,
                configuration: { merchant: { capabilities: { card_payments: { status: 'active' }, stripe_balance: { payouts: { status: payoutsEnabled ? 'active' : 'restricted' } } } } },
                requirements: { entries: [] },
                contact_email: 'owner@example.com',
              })),
              create: vi.fn(async () => ({ id: 'acct_test_new_1', livemode: liveMode })),
            },
          },
        },
        checkout: {
          sessions: {
            create: vi.fn(
              async (params: Stripe.Checkout.SessionCreateParams, opts: Stripe.RequestOptions) => {
                expect(opts.stripeAccount).toBe('acct_test_rest_1');
                expect(params.line_items?.at(-1)?.price_data).toMatchObject({
                  unit_amount: 2450,
                  product_data: { name: 'Spropitné' },
                });
                const id = `cs_test_${seq++}`;
                const session = {
                  id,
                  object: 'checkout.session',
                  livemode: liveMode,
                  status: 'open',
                  payment_status: 'unpaid',
                  currency: 'czk',
                  amount_total: params.line_items!.reduce((sum, l) => sum + l.price_data!.unit_amount!, 0),
                  url: `https://checkout.stripe.com/c/pay/${id}`,
                  metadata: params.metadata ?? {},
                  payment_intent: `pi_test_${seq}`,
                } as unknown as Stripe.Checkout.Session;
                sessions.set(id, session);
                return session;
              },
            ),
            retrieve: vi.fn(async (id: string, _params: unknown, opts: Stripe.RequestOptions) => {
              expect(opts.stripeAccount).toBe('acct_test_rest_1');
              return sessions.get(id)!;
            }),
            expire: vi.fn(async (id: string, _params: unknown, opts: Stripe.RequestOptions) => {
              expect(opts.stripeAccount).toBe('acct_test_rest_1');
              const s = sessions.get(id)!;
              const expired = { ...s, status: 'expired' } as Stripe.Checkout.Session;
              sessions.set(id, expired);
              return expired;
            }),
          },
        },
      } as unknown as Stripe;

      const start = () =>
        createGuestStripeCheckout({
          orderId: placed.orderId,
          orderSecret: placed.orderSecret,
          rawToken: tok.token,
          origin: liveMode ? 'https://app.uctarna.eu' : 'https://uctarna-sandbox-7f29.vercel.app',
          db,
          stripeClient: mockStripe,
          nowMs: now + 1000,
        });
      payoutsEnabled = false;
      await expect(start()).rejects.toMatchObject({ code: 'stripe_account_not_ready' });
      payoutsEnabled = true;
      const map = mem.store.get(guestPaths.stripeAccount('acct_test_rest_1'))!;
      map.storeId = 'other';
      await expect(start()).rejects.toMatchObject({ code: 'recipient_mismatch' });
      map.storeId = STORE;
      const secretBefore = process.env[webhookKey];
      delete process.env[webhookKey];
      await expect(start()).rejects.toMatchObject({ code: 'stripe_webhook_unconfigured' });
      process.env[webhookKey] = secretBefore;
      expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();

      // 1. Start checkout -> sets bill.lock (<=40 alnum), increments bill.revision & state.version
      const checkout1 = await start();
      expect(await start()).toEqual(checkout1);
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
      expect('url' in checkout1 && checkout1.url).toContain('checkout.stripe.com');
      const lock1 = 'lock' in checkout1 ? checkout1.lock : '';
      expect(GUEST_LOCK_RE.test(lock1)).toBe(true);

      const liveLocked = mem.store.get(guestPaths.live(OWNER, STORE)) as unknown as Live;
      expect(liveLocked.bills[0]!.lock).toBe(lock1);
      expect(liveLocked.bills[0]!.revision).toBe(3);
      expect(liveLocked.version).toBe(4);

      // 2. Cancel checkout -> expires Stripe session first, then releases bill.lock
      const cancelled = await cancelGuestStripeCheckout({
        orderId: placed.orderId,
        orderSecret: placed.orderSecret,
        db,
        stripeClient: mockStripe,
        nowMs: now + 2000,
      });
      expect(cancelled).toEqual({ released: true, settled: false });
      const liveUnlocked = mem.store.get(guestPaths.live(OWNER, STORE)) as unknown as Live;
      expect(liveUnlocked.bills[0]!.lock).toBeNull();
      expect(liveUnlocked.bills[0]!.revision).toBe(4);
      expect(liveUnlocked.version).toBe(5);

      // 3. Re-start checkout, mark session paid, deliver signed connected account webhook
      placed = await quote(4);
      const checkout2 = await createGuestStripeCheckout({
        orderId: placed.orderId,
        orderSecret: placed.orderSecret,
        rawToken: tok.token,
        origin: liveMode ? 'https://app.uctarna.eu' : 'https://uctarna-sandbox-7f29.vercel.app',
        db,
        stripeClient: mockStripe,
        nowMs: now + 3000,
      });
      if (!('sessionId' in checkout2)) throw new Error('Expected checkout session');
      const paidSession = {
        ...sessions.get(checkout2.sessionId)!,
        status: 'complete',
        payment_status: 'paid',
      } as Stripe.Checkout.Session;
      sessions.set(checkout2.sessionId, paidSession);

      const secret = process.env[webhookKey]!;
      const makeSignedEvent = (overrides: Record<string, unknown>) => {
        const payload = JSON.stringify({
          id: 'evt_test_1',
          object: 'event',
          api_version: '2025-01-27.acacia',
          created: Math.floor(now / 1000),
          livemode: liveMode,
          account: 'acct_test_rest_1',
          type: 'checkout.session.completed',
          data: { object: paidSession },
          ...overrides,
        });
        const sig = realStripe.webhooks.generateTestHeaderString({ payload, secret });
        return { payload, sig };
      };

      const expired = makeSignedEvent({
        id: 'evt_cancelled_1',
        type: 'checkout.session.expired',
        data: { object: sessions.get('cs_test_1') },
      });
      await expect(
        handleConnectedAccountWebhook({
          rawBody: expired.payload,
          signature: 'invalid',
          db,
          stripeClient: mockStripe,
        }),
      ).rejects.toMatchObject({ code: 'invalid_signature' });
      await expect(
        handleConnectedAccountWebhook({
          rawBody: expired.payload,
          signature: expired.sig,
          db,
          stripeClient: mockStripe,
        }),
      ).resolves.toMatchObject({ ignored: true });
      expect(mem.store.get(guestPaths.order(placed.orderId))?.stripeLock).toBe(checkout2.lock);

      const liveEv = makeSignedEvent({ id: 'evt_wrong_mode', livemode: !liveMode });
      const wrongMode = handleConnectedAccountWebhook({
        rawBody: liveEv.payload,
        signature: liveEv.sig,
        webhookSecret: secret,
        db,
        stripeClient: mockStripe,
      });
      if (liveMode) await expect(wrongMode).resolves.toMatchObject({ ignored: true });
      else await expect(wrongMode).rejects.toMatchObject({ code: 'stripe_mode_mismatch' });
      expect(mem.store.has(guestPaths.webhookEvent('evt_wrong_mode'))).toBe(false);
      expect(paidSession.metadata?.sandboxOnly).toBe(String(!liveMode));

      // Transient settlement failure marks failed and allows clean retry
      let shouldFail = true;
      const settleMock = vi.fn(
        async (ownerUid: string, storeId: string, billId: string, lock: string, amountCents: number) => {
          if (shouldFail) {
            shouldFail = false;
            throw new Error('transient_db_error');
          }
          const cur = mem.store.get(guestPaths.live(ownerUid, storeId)) as unknown as Live;
          const b = cur.bills.find((x) => x.id === billId);
          expect(b?.lock).toBe(lock);
          expect(cents(b!.lines)).toBe(24500);
          expect(amountCents).toBe(26950);
          cur.bills = cur.bills.filter((x) => x.id !== billId);
          cur.version++;
          mem.store.set(guestPaths.live(ownerUid, storeId), cur as unknown as Record<string, unknown>);
        },
      );

      const goodEv = makeSignedEvent({ id: 'evt_paid_1', created: (now + 4000) / 1000 });
      await expect(
        handleConnectedAccountWebhook({
          rawBody: goodEv.payload,
          signature: goodEv.sig,
          webhookSecret: secret,
          db,
          stripeClient: mockStripe,
          settleFn: settleMock,
          nowMs: now + 4000,
        }),
      ).rejects.toThrow('transient_db_error');

      // Retry of the exact same event succeeds and settles
      const retryRes = await handleConnectedAccountWebhook({
        rawBody: goodEv.payload,
        signature: goodEv.sig,
        webhookSecret: secret,
        db,
        stripeClient: mockStripe,
        settleFn: settleMock,
        nowMs: now + 5000,
      });
      expect(retryRes).toMatchObject({ status: 200, handled: true });
      expect(mem.store.get(guestPaths.order(placed.orderId))?.paidAt).toBe(new Date(now + 4000).toISOString());
      expect(settleMock).toHaveBeenCalledTimes(2);

      // Duplicate delivery is idempotent no-op
      const dupRes = await handleConnectedAccountWebhook({
        rawBody: goodEv.payload,
        signature: goodEv.sig,
        webhookSecret: secret,
        db,
        stripeClient: mockStripe,
        settleFn: settleMock,
        nowMs: now + 6000,
      });
      expect(dupRes).toMatchObject({ status: 200, duplicate: true });
      expect(settleMock).toHaveBeenCalledTimes(2);

      const finalOrder = mem.store.get(guestPaths.order(placed.orderId)) as unknown as GuestOrderDoc;
      expect(finalOrder.status).toBe('paid');
      expect(finalOrder.stripeLock).toBeNull();
      expect((mem.store.get(guestPaths.live(OWNER, STORE)) as unknown as Live).bills).toHaveLength(0);

      // A new connection does not automatically enable real payments, even after verification.
      const settingsPath = guestPaths.settings(OWNER, STORE);
      mem.store.set(settingsPath,{agreement:mem.store.get(settingsPath)?.agreement});
      const onboard = await startOwnerStripeOnboarding({
        ownerUid: OWNER,
        storeId: STORE,
        actorUid: OWNER,
        ownerEmail: 'owner@example.com',
        storeName: 'Bistro U Kocouře',
        origin: liveMode ? 'https://app.uctarna.eu' : 'https://uctarna-sandbox-7f29.vercel.app',
        db,
        stripeClient: mockStripe,
      });
      expect(onboard.url).toContain('connect.stripe.com');
      expect(onboard.accountId).toBe('acct_test_new_1');
      expect(mockStripe.v2.core.accounts.create).toHaveBeenCalledWith(
        expect.objectContaining({
          dashboard: 'full',
          defaults: {
            currency: 'czk',
            responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
          },
          metadata: expect.objectContaining({ sandboxOnly: String(!liveMode) }),
        }),
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      );
      expect(mem.store.get(guestPaths.settings(OWNER, STORE))?.onlinePaymentEnabled).not.toBe(true);
    },
  );

  it('releases bill.lock ONLY when expectedLock matches', async () => {
    const mem = new MemoryFirestore();
    seedRestaurant(mem);
    const db = mem.asFirestore();
    const live = mem.store.get(guestPaths.live(OWNER, STORE)) as unknown as Live;
    live.bills.push({
      id: 'b_1',
      table: 'tbl_1',
      waiter: 'w1',
      guests: 1,
      created: Date.now(),
      lines: [],
      paying: false,
      lock: 'OTHERLOCK123456',
      guest: true,
      revision: 2,
    });
    mem.store.set(guestPaths.live(OWNER, STORE), live as unknown as Record<string, unknown>);

    const res = await releaseBillLock({
      ownerUid: OWNER,
      storeId: STORE,
      billId: 'b_1',
      orderId: 'missing',
      expectedLock: 'WRONGLOCK123456',
      reason: 'test',
      db,
    });
    expect(res.released).toBe(false);
    expect((mem.store.get(guestPaths.live(OWNER, STORE)) as unknown as Live).bills[0]!.lock).toBe(
      'OTHERLOCK123456',
    );
  });
});
