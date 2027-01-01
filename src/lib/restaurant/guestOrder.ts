import 'server-only';
import { checkoutEet, guestEetProblem } from './guestEet';
import { connectLive } from './guestConnect';
import { paymentShare, liveBytes } from './guestShare';
import { choiceError, optionsFor } from './menu';
import { createHmac, randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { HttpError, ID_RE, compact } from '@/lib/eet/db';
import { cartItemVatFields } from '@/lib/vat';
import type { Store } from '@/types';
import { cents, type Bill, type Line, type Live } from './model';
import {
  type PaymentShare,
  stripeReady,
  tipFor,
  tipOptions,
  GUEST_LOCK_RE,
  GUEST_MAX_STATE_BYTES,
  STRIPE_MIN_CZK_CENTS,
  orderStatusLabelCs,
  type GuestCatalogProductAdmin,
  type GuestMenuItem,
  type GuestOrderDoc,
  type GuestOrderInputItem,
  type GuestOrderItemSnapshot,
  type GuestOrderLifecycleStatus,
  type GuestOrderLinePublic,
  type GuestOrderPublicView,
  type GuestSettingsDoc,
} from './guestTypes';
import {
  findLiveTable,
  getGuestSettings,
  guestPaths,
  normalizeSettings,
  randomAlnum,
  sha256Hex,
  storeKeyOf,
  timingSafeEqualStr,
  type ValidQrContext,
} from './guestStore';

export interface CatalogProductServer {
  id: string;
  name: string;
  price: number;
  cost: number | null;
  category: string;
  isExtra: boolean;
  isTestProduct: boolean;
  isActive: boolean;
  available: boolean;
  vatRate?: 0 | 12 | 21;
}

export async function loadStoreProducts(
  ownerUid: string,
  storeId: string,
  db: Firestore = adminDb,
): Promise<Map<string, CatalogProductServer>> {
  const snap = await db.collection(guestPaths.products(ownerUid, storeId)).get();
  const map = new Map<string, CatalogProductServer>();
  for (const d of snap.docs) {
    const v = d.data() as Record<string, unknown>;
    const price =
      typeof v.price === 'number' && Number.isFinite(v.price) ? Math.round(v.price * 100) / 100 : -1;
    const vat = v.vatRate === 0 || v.vatRate === 12 || v.vatRate === 21 ? v.vatRate : undefined;
    map.set(d.id, {
      id: d.id,
      name: typeof v.name === 'string' && v.name.trim() ? v.name.trim() : '',
      price,
      cost: typeof v.cost === 'number' && Number.isFinite(v.cost) ? v.cost : null,
      category: typeof v.category === 'string' && v.category.trim() ? v.category.trim() : 'Ostatní',
      isExtra: v.isExtra === true,
      isTestProduct: v.isTestProduct === true,
      isActive: v.isActive !== false,
      available: v.available !== false,
      vatRate: vat,
    });
  }
  return map;
}

/** Seznam produktů pro administraci QR menu (NIKDY neposílá `cost`). */
export function buildAdminCatalogList(
  products: Map<string, CatalogProductServer>,
  barProductIds: string[],
): GuestCatalogProductAdmin[] {
  const barSet = new Set(barProductIds);
  const out: GuestCatalogProductAdmin[] = [];
  for (const p of products.values()) {
    if (!p.name || p.isTestProduct || p.price < 0 || p.price >= 1e7) continue;
    out.push({
      id: p.id,
      name: p.name,
      price: p.price,
      category: p.category,
      isExtra: p.isExtra,
      station: barSet.has(p.id) ? 'bar' : 'kitchen',
      activeInCatalog: p.isActive && p.available,
    });
  }
  return out.sort((a, b) => a.category.localeCompare(b.category, 'cs') || a.name.localeCompare(b.name, 'cs'));
}

/** Veřejná nabídka pro hosta: striktně podle allowlistu, bez `cost`, s dostupností a stanicí z `state.bar`. */
export function buildGuestMenuItems(
  products: Map<string, CatalogProductServer>,
  settings: GuestSettingsDoc,
  barProductIds: string[],
): { items: GuestMenuItem[]; extras: GuestMenuItem[] } {
  const barSet = new Set(barProductIds);
  const allowedProducts = new Set(settings.allowedProductIds);
  const allowedExtras = new Set(settings.allowedExtraIds);
  const unavailable = new Set(settings.unavailableProductIds);

  const items: GuestMenuItem[] = [];
  const extras: GuestMenuItem[] = [];

  for (const p of products.values()) {
    if (!p.name || p.isTestProduct || p.price < 0 || p.price >= 1e7) continue;
    const available = p.isActive && p.available && !unavailable.has(p.id);
    if (!p.isExtra && allowedProducts.has(p.id)) {
      items.push({
        id: p.id,
        name: p.name,
        price: p.price,
        category: p.category,
        isExtra: false,
        available,
        station: barSet.has(p.id) ? 'bar' : 'kitchen',
      });
    } else if (p.isExtra && allowedExtras.has(p.id)) {
      extras.push({
        id: p.id,
        name: p.name,
        price: p.price,
        category: p.category,
        isExtra: true,
        available,
        station: barSet.has(p.id) ? 'bar' : 'kitchen',
      });
    }
  }

  items.sort((a, b) => a.category.localeCompare(b.category, 'cs') || a.name.localeCompare(b.name, 'cs'));
  extras.sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  return { items, extras };
}

function sanitizeNote(note: string | undefined): string {
  if (!note) return '';
  return note
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

export function assertStateByteLimit(state: Live): void {
  const bytes = liveBytes(state);
  if (bytes > GUEST_MAX_STATE_BYTES) {
    throw new HttpError(
      409,
      'state_size_limit',
      'Restaurace má momentálně příliš mnoho otevřených objednávek. Objednejte si prosím u obsluhy.',
    );
  }
}

function snapshotItems(lines: Line[]): GuestOrderItemSnapshot[] {
  return lines.map((l) => ({
    itemId: l.itemId,
    parentItemId: l.parentItemId ?? null,
    productId: l.productId,
    productName: l.productName,
    price: l.price,
    quantity: l.quantity,
    station: l.station,
    note: l.note ?? '',
  }));
}

export function sanitizeLineForGuest(line: Line): GuestOrderLinePublic {
  return {
    itemId: line.itemId,
    parentItemId: line.parentItemId ?? null,
    productId: line.productId,
    productName: line.productName,
    price: line.price,
    quantity: line.quantity,
    station: line.station,
    status: line.status,
    note: line.note ?? '',
    at: line.at,
    changed: line.changed,
  };
}

export function isBillApprovedForPayment(bill: Bill): boolean {
  if (!bill.waiter || !bill.waiter.trim()) return false;
  if (!Array.isArray(bill.lines) || bill.lines.length === 0) return false;
  return bill.lines.every((l) => l.status !== 'pending');
}

function hasActivePosPayment(live: Live, billId: string): boolean {
  if (!live.payments) return false;
  return Object.values(live.payments).some((p) => p && p.bill === billId);
}

// This private quote cannot be approved, prepared or paid through the POS.
export async function placeGuestOrder(params: {
  qr: ValidQrContext;
  requestId: string;
  share?: PaymentShare;
  tipPercent?: number;
  expectedBaseCents?: number;
  guests?: number;
  items: GuestOrderInputItem[];
  db?: Firestore;
  nowMs?: number;
}): Promise<{ orderId: string; orderSecret: string; order: GuestOrderPublicView }> {
  const db = params.db ?? adminDb;
  const nowMs = params.nowMs ?? Date.now();
  const { tokenDoc, settings, store } = params.qr;

  const { share, tipPercent = 0 } = params;
  if (
    !settings.enabled ||
    (!share && settings.paymentOnly) ||
    !settings.onlinePaymentEnabled ||
    !stripeReady(settings.stripe) ||
    guestEetProblem(store.eet as Store['eet'], new Date(nowMs))
  )
    throw new HttpError(
      403,
      'guest_ordering_disabled',
      'Online platby nebo objednávání jsou vypnuté. Obraťte se na obsluhu.',
    );
  if (!tipOptions.some((t) => t === tipPercent)) throw new HttpError(400, 'tip', 'Neplatné spropitné.');
  if (share ? params.items.length : !params.items.length)
    throw new HttpError(400, 'empty_order', 'Zkontrolujte košík.');

  const guests = Math.min(20, Math.max(1, Math.round(params.guests ?? 1)));
  const products = share
    ? new Map<string, CatalogProductServer>()
    : await loadStoreProducts(tokenDoc.ownerUid, tokenDoc.storeId, db);
  const allowedProducts = new Set(settings.allowedProductIds);
  const allowedExtras = new Set(settings.allowedExtraIds);
  const unavailable = new Set(settings.unavailableProductIds);
  const vatStore: Pick<Store, 'vatPayer' | 'defaultVatRate'> = {
    vatPayer: store.vatPayer === true,
    defaultVatRate:
      store.defaultVatRate === 0 || store.defaultVatRate === 12 || store.defaultVatRate === 21
        ? store.defaultVatRate
        : 21,
  };

  let totalUnits = 0;
  type PreparedGroup = {
    main: CatalogProductServer;
    note: string;
    extras: CatalogProductServer[];
  };
  const preparedGroups: PreparedGroup[] = [];

  for (const item of params.items) {
    if (!item || typeof item.productId !== 'string' || !ID_RE.test(item.productId)) {
      throw new HttpError(400, 'invalid_product', 'Neplatná položka v objednávce.');
    }
    const qty = Math.round(Number(item.quantity));
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
      throw new HttpError(400, 'invalid_quantity', 'Neplatné množství položky.');
    }
    const main = products.get(item.productId);
    if (
      !main ||
      main.isExtra ||
      main.isTestProduct ||
      !main.isActive ||
      !main.available ||
      !allowedProducts.has(main.id) ||
      unavailable.has(main.id) ||
      main.price < 0 ||
      main.price >= 1e7
    ) {
      throw new HttpError(
        409,
        'product_unavailable',
        `Položka „${main?.name || item.productId}“ není momentálně dostupná.`,
      );
    }

    const note = sanitizeNote(item.note);
    const extrasInput = Array.isArray(item.extras) ? item.extras : [];
    if (extrasInput.length > 15) {
      throw new HttpError(400, 'too_many_extras', 'Příliš mnoho doplňků u jedné položky.');
    }
    const resolvedExtras: CatalogProductServer[] = [];
    for (const ex of extrasInput) {
      if (!ex || typeof ex.productId !== 'string' || !ID_RE.test(ex.productId)) {
        throw new HttpError(400, 'invalid_extra', 'Neplatný doplněk v objednávce.');
      }
      const exQty = Math.round(Number(ex.quantity ?? 1));
      if (!Number.isInteger(exQty) || exQty < 1 || exQty > 5) {
        throw new HttpError(400, 'invalid_extra_quantity', 'Neplatné množství doplňku.');
      }
      const extraProd = products.get(ex.productId);
      if (
        !extraProd ||
        !extraProd.isExtra ||
        extraProd.isTestProduct ||
        !extraProd.isActive ||
        !extraProd.available ||
        !allowedExtras.has(extraProd.id) ||
        unavailable.has(extraProd.id) ||
        extraProd.price < 0 ||
        extraProd.price >= 1e7
      ) {
        throw new HttpError(
          409,
          'extra_unavailable',
          `Doplněk „${extraProd?.name || ex.productId}“ není momentálně dostupný.`,
        );
      }
      for (let k = 0; k < exQty; k++) resolvedExtras.push(extraProd);
    }

    totalUnits += qty;
    if (totalUnits > settings.maxOrderItems) {
      throw new HttpError(
        400,
        'too_many_items',
        `Jedna QR objednávka může obsahovat nejvýše ${settings.maxOrderItems} hlavních položek.`,
      );
    }
    for (let i = 0; i < qty; i++) {
      preparedGroups.push({ main, note, extras: resolvedExtras });
    }
  }

  const nonce = [tokenDoc.tokenHash, params.requestId].join('.');
  const orderId = 'gord_' + sha256Hex(nonce).slice(0, 32);
  const billId = share?.billId ?? `gbill_${randomAlnum(16)}`;
  const orderSecret = createHmac('sha256', params.requestId).update(tokenDoc.tokenHash).digest('base64url');
  const secretHash = sha256Hex(orderSecret);
  const nowIso = new Date(nowMs).toISOString();
  const storeName = typeof store.name === 'string' && store.name.trim() ? store.name.trim() : 'Restaurace';

  const liveRef = db.doc(guestPaths.live(tokenDoc.ownerUid, tokenDoc.storeId));

  const orderRef = db.doc(guestPaths.order(orderId));

  await db.runTransaction(async (tx) => {
    if ((await tx.get(orderRef)).exists) return null;
    const token = (await tx.get(db.doc(guestPaths.token(tokenDoc.tokenHash)))).data();
    const config = (await tx.get(db.doc(guestPaths.settings(tokenDoc.ownerUid, tokenDoc.storeId)))).data();
    if (
      !token ||
      token.revokedAt ||
      (token.expiresAt !== null && !(Date.parse(token.expiresAt) > nowMs)) ||
      (!share && config?.paymentOnly) ||
      !config?.enabled ||
      !config.onlinePaymentEnabled ||
      (config.updatedAt ?? null) !== settings.updatedAt
    )
      throw new HttpError(409, 'changed', 'Nabídka se změnila. Načtěte ji znovu.');
    const ids = [...new Set(preparedGroups.flatMap((g) => [g.main.id, ...g.extras.map((e) => e.id)]))];
    if (ids.length)
      for (const snap of await tx.getAll(
        ...ids.map((id) => db.doc(guestPaths.products(tokenDoc.ownerUid, tokenDoc.storeId) + '/' + id)),
      )) {
        const v = snap.data(),
          prev = products.get(snap.id)!;
        if (
          !v ||
          v.isTestProduct ||
          v.available === false ||
          v.isActive === false ||
          v.name.trim() !== prev.name ||
          !!v.isExtra !== prev.isExtra ||
          Math.round(v.price * 100) !== Math.round(prev.price * 100) ||
          v.vatRate !== prev.vatRate
        )
          throw new HttpError(409, 'changed', 'Položka se změnila. Načtěte nabídku znovu.');
      }
    const liveSnap = await tx.get(liveRef);
    if (!liveSnap.exists) {
      throw new HttpError(409, 'layout_unavailable', 'Plán restaurace není dostupný.');
    }
    const live = liveSnap.data() as Live;
    for (const group of preparedGroups) {
      const error = choiceError(
        optionsFor(live.menuRules, group.main.id),
        group.extras.map((e) => e.id),
      );
      if (error) throw new HttpError(409, 'invalid_options', error);
    }
    const foundTable = findLiveTable(live.rooms, tokenDoc.tableId);
    if (!foundTable) {
      throw new HttpError(410, 'table_unavailable', 'Tento stůl už není v aktuálním plánu restaurace.');
    }

    const barSet = new Set(Array.isArray(live.bar) ? live.bar : []);
    const builtLines: Line[] = [];

    for (const group of preparedGroups) {
      const parentItemId = randomUUID();
      const station: 'bar' | 'kitchen' = barSet.has(group.main.id) ? 'bar' : 'kitchen';
      const mainLine: Line = compact({
        itemId: parentItemId,
        parentItemId: null,
        productId: group.main.id,
        productName: group.main.name,
        price: group.main.price,
        quantity: 1,

        ...cartItemVatFields({ vatRate: group.main.vatRate }, vatStore),
        station,
        status: 'pending' as const,
        note: group.note,
        round: orderId,
        at: nowMs,
        changed: nowMs,
      });
      builtLines.push(mainLine);

      for (const extra of group.extras) {
        const extraLine: Line = compact({
          itemId: randomUUID(),
          parentItemId,
          productId: extra.id,
          productName: extra.name,
          price: extra.price,
          quantity: 1,

          ...cartItemVatFields({ vatRate: extra.vatRate }, vatStore),
          station,
          status: 'pending' as const,
          note: '',
          round: orderId,
          at: nowMs,
          changed: nowMs,
        });
        builtLines.push(extraLine);
      }
    }

    if (builtLines.length > 200) {
      throw new HttpError(400, 'too_many_lines', 'Objednávka obsahuje příliš mnoho řádků.');
    }

    if (share) {
      const bill = live.bills.find((b) => b.id === billId);
      if (
        !bill ||
        bill.table !== tokenDoc.tableId ||
        bill.revision !== share.revision ||
        !isBillApprovedForPayment(bill) ||
        bill.lock ||
        hasActivePosPayment(live, bill.id)
      )
        throw new HttpError(409, 'changed', 'Účet se změnil nebo už někdo platí. Obnovte účet.');
      builtLines.push(...paymentShare(bill.lines, share).items.map((l) => ({ ...l, note: '' })));
    }
    const totalCents = cents(builtLines);
    if (params.expectedBaseCents !== undefined && params.expectedBaseCents !== totalCents)
      throw new HttpError(409, 'changed', 'Cena se změnila. Zkontrolujte výběr.');
    if (totalCents < STRIPE_MIN_CZK_CENTS)
      throw new HttpError(400, 'amount_too_small', 'Minimální platba je 15 Kč.');
    const tipCents = tipFor(totalCents, tipPercent);
    if (!share && totalCents > settings.maxOrderAmountCzk * 100) {
      throw new HttpError(
        400,
        'order_amount_limit',
        `Maximální částka jedné QR objednávky je ${settings.maxOrderAmountCzk} Kč.`,
      );
    }

    if (!share) assertStateByteLimit(live);
    const itemsSnapshot = snapshotItems(builtLines);

    const orderDoc: GuestOrderDoc = {
      orderId,
      ownerUid: tokenDoc.ownerUid,
      storeId: tokenDoc.storeId,
      storeKey: storeKeyOf(tokenDoc.ownerUid, tokenDoc.storeId),
      storeName,
      billId,
      tableId: tokenDoc.tableId,
      tableName: foundTable.table.name || tokenDoc.tableName,
      roomName: foundTable.room.name || tokenDoc.roomName,
      tokenHash: tokenDoc.tokenHash,
      secretHash,
      guests,
      status: 'approved',
      kind: share ? 'table' : 'prepay',
      ...(share ? { share } : { draftLines: builtLines, settingsVersion: settings.updatedAt }),
      tipCents,
      amountCents: totalCents + tipCents,
      currency: 'czk',
      itemsSnapshot,
      createdAt: nowIso,
      updatedAt: nowIso,
      approvedAt: null,
      paidAt: null,
      settledAt: null,
      stripeAccountId: null,
      stripeSessionId: null,
      stripeCheckoutUrl: null,
      stripeLock: null,
      stripePaymentIntentId: null,
      lockedAt: null,
      lastReleaseReason: null,
    };

    tx.set(orderRef, compact(orderDoc));
  });
  return { orderId, orderSecret, order: (await getGuestOrderView({ orderId, orderSecret, db })).view };
}

export async function loadVerifiedGuestOrder(
  orderId: string,
  orderSecret: string | null | undefined,
  db: Firestore = adminDb,
): Promise<GuestOrderDoc> {
  if (!ID_RE.test(orderId) || !orderSecret || orderSecret.length < 16 || orderSecret.length > 128) {
    throw new HttpError(404, 'order_not_found', 'Objednávka nebyla nalezena.');
  }
  const snap = await db.doc(guestPaths.order(orderId)).get();
  if (!snap.exists) {
    throw new HttpError(404, 'order_not_found', 'Objednávka nebyla nalezena.');
  }
  const order = snap.data() as GuestOrderDoc;
  const candidateHash = sha256Hex(orderSecret);
  if (!timingSafeEqualStr(candidateHash, order.secretHash)) {
    throw new HttpError(404, 'order_not_found', 'Objednávka nebyla nalezena.');
  }
  return order;
}

/**
 * Vrátí stav POUZE vlastní objednávky hosta (žádné jiné účty ze stolu ani cizí položky).
 * Pending objednávka nikdy nemůže platit (`canPay: false`).
 */
export async function getGuestOrderView(params: {
  orderId: string;
  orderSecret: string | null | undefined;
  db?: Firestore;
  nowMs?: number;
}): Promise<{
  orderDoc: GuestOrderDoc;
  view: GuestOrderPublicView;
  bill: Bill | null;
  settings: GuestSettingsDoc;
}> {
  const db = params.db ?? adminDb;
  const nowMs = params.nowMs ?? Date.now();
  const orderDoc = await loadVerifiedGuestOrder(params.orderId, params.orderSecret, db);

  const [liveSnap, settings] = await Promise.all([
    db.doc(guestPaths.live(orderDoc.ownerUid, orderDoc.storeId)).get(),
    getGuestSettings(orderDoc.ownerUid, orderDoc.storeId, db),
  ]);

  const live = liveSnap.exists ? (liveSnap.data() as Live) : null;
  const bill = live?.bills?.find((b) => b.id === orderDoc.billId) ?? null;

  let status: GuestOrderLifecycleStatus = orderDoc.status;
  let approvedAt = orderDoc.approvedAt;
  let lines: GuestOrderLinePublic[];
  let amountCents = orderDoc.amountCents;
  let waiterAssigned = Boolean(approvedAt);
  let canPay = false;
  let payBlockedReason: string | null = null;
  let activeCheckoutUrl: string | null = null;

  if (orderDoc.kind) {
    const pending = status === 'checkout_pending';
    activeCheckoutUrl = pending ? orderDoc.stripeCheckoutUrl : null;
    canPay = pending || status === 'approved';
    lines = orderDoc.itemsSnapshot.map((item) => {
      const ticket =
        orderDoc.kind === 'prepay' && status === 'paid'
          ? live?.tickets?.find((t) => t.bill === orderDoc.billId && t.line.itemId === item.itemId)
          : undefined;
      return {
        ...item,
        status: ticket?.line.status ?? (status === 'paid' ? 'served' : 'pending'),
        at: Date.parse(orderDoc.createdAt),
        changed: ticket?.line.changed ?? nowMs,
      };
    });
  } else if (orderDoc.status === 'paid') {
    status = 'paid';
    lines = orderDoc.itemsSnapshot.map((s) => ({
      ...s,
      status: 'served',
      at: Date.parse(orderDoc.createdAt) || nowMs,
      changed: Date.parse(orderDoc.paidAt || orderDoc.updatedAt) || nowMs,
    }));
  } else if (bill) {
    lines = bill.lines.map(sanitizeLineForGuest);
    amountCents = cents(bill.lines);
    const approved = isBillApprovedForPayment(bill);
    waiterAssigned = Boolean(bill.waiter && bill.waiter.trim());

    if (!approved) {
      status = 'pending';
      canPay = false;
      payBlockedReason = 'Platba bude dostupná po potvrzení objednávky obsluhou.';
    } else {
      if (!approvedAt) {
        approvedAt = new Date(nowMs).toISOString();
      }

      if (bill.lock && orderDoc.stripeLock && bill.lock === orderDoc.stripeLock) {
        status = 'checkout_pending';
        activeCheckoutUrl = orderDoc.stripeCheckoutUrl;
        canPay = true;
      } else if (bill.lock || bill.paying || (live && hasActivePosPayment(live, bill.id))) {
        status = 'approved';
        canPay = false;
        payBlockedReason = 'Platbu právě vyřizuje obsluha na pokladně.';
      } else {
        status = 'approved';
        const onlineReady = settings.enabled && settings.onlinePaymentEnabled && stripeReady(settings.stripe);
        if (!onlineReady) {
          canPay = false;
          payBlockedReason = 'Online platba není v této provozovně aktivní. Zaplaťte prosím u obsluhy.';
        } else if (amountCents < STRIPE_MIN_CZK_CENTS) {
          canPay = false;
          payBlockedReason = 'Minimální částka pro online platbu kartou je 15 Kč.';
        } else {
          canPay = true;
        }
      }
    }
  } else {
    // Účet už v `restaurant/live` není a nebyl označen jako `paid`:
    // pokud nebyl nikdy schválen => obsluha ho zamítla (rejection deletes bill);
    // pokud už schválený byl => obsluha ho uzavřela/zaplatila na pokladně.
    status = approvedAt || orderDoc.status === 'closed_at_pos' ? 'closed_at_pos' : 'rejected';
    lines = orderDoc.itemsSnapshot.map((s) => ({
      ...s,
      status: status === 'closed_at_pos' ? 'served' : 'pending',
      at: Date.parse(orderDoc.createdAt) || nowMs,
      changed: nowMs,
    }));
  }

  const view: GuestOrderPublicView = {
    kind: orderDoc.kind,
    tipCents: orderDoc.tipCents,
    orderId: orderDoc.orderId,
    storeName: orderDoc.storeName,
    tableId: orderDoc.tableId,
    tableName: orderDoc.tableName,
    roomName: orderDoc.roomName,
    status,
    statusLabel: orderDoc.kind && status === 'approved' ? 'Čeká na zaplacení' : orderStatusLabelCs(status),
    waiterAssigned,
    guests: orderDoc.guests,
    createdAt: orderDoc.createdAt,
    approvedAt,
    paidAt: orderDoc.paidAt,
    amountCents,
    lines,
    canPay,
    payBlockedReason,
    activeCheckoutUrl,
    stripeSandboxMode: !connectLive(),
  };

  return { orderDoc: { ...orderDoc, status, approvedAt, amountCents }, view, bill, settings };
}

export interface LockBillResult {
  alreadyLocked: boolean;
  lock: string;
  amountCents: number;
  bill: Bill;
  orderDoc: GuestOrderDoc;
}

/**
 * Transakčně uzamkne hostovský účet v `restaurant/live` před založením Stripe Checkoutu:
 * nastaví `bill.lock` (unikátní alfanumerický řetězec 6–40 znaků), zvýší `bill.revision` i `state.version`.
 * Blokuje neodsouhlasené (`pending`) účty i účty placené na pokladně.
 */
export async function lockBillForCheckout(params: {
  orderId: string;
  orderSecret: string;
  stripeAccountId: string;
  db?: Firestore;
  nowMs?: number;
}): Promise<LockBillResult> {
  const db = params.db ?? adminDb;
  const nowMs = params.nowMs ?? Date.now();
  const orderRef = db.doc(guestPaths.order(params.orderId));

  // Nejdřív načteme cestu pro `liveRef`, ověření tajemství proběhne i uvnitř transakce.
  const preOrder = await loadVerifiedGuestOrder(params.orderId, params.orderSecret, db);
  const liveRef = db.doc(guestPaths.live(preOrder.ownerUid, preOrder.storeId));
  const signalRef = db.doc(guestPaths.signal(preOrder.ownerUid, preOrder.storeId));

  const newLock = `GLK${randomAlnum(29)}`;
  if (!GUEST_LOCK_RE.test(newLock)) {
    throw new HttpError(500, 'invalid_lock', 'Nepodařilo se vytvořit zámek platby.');
  }

  return db.runTransaction(async (tx) => {
    const [orderSnap, liveSnap] = await Promise.all([tx.get(orderRef), tx.get(liveRef)]);
    if (!orderSnap.exists) {
      throw new HttpError(404, 'order_not_found', 'Objednávka nebyla nalezena.');
    }
    const order = orderSnap.data() as GuestOrderDoc;
    if (!timingSafeEqualStr(sha256Hex(params.orderSecret), order.secretHash)) {
      throw new HttpError(404, 'order_not_found', 'Objednávka nebyla nalezena.');
    }
    if (order.status === 'paid') {
      throw new HttpError(409, 'already_paid', 'Objednávka je již zaplacena.');
    }
    if (!liveSnap.exists) {
      throw new HttpError(409, 'bill_missing', 'Objednávka je uzavřená.');
    }

    const live = liveSnap.data() as Live;
    const prepay = order.kind === 'prepay';
    const bill = prepay
      ? ({
          id: order.billId,
          lines: order.draftLines!,
          table: order.tableId,
          revision: 1,
          guests: order.guests,
          waiter: '',
          paying: false,
          created: Date.parse(order.createdAt),
          lock: order.stripeLock,
        } as Bill)
      : live.bills.find((b) => b.id === order.billId);
    if (!bill || bill.table !== order.tableId || (!prepay && !isBillApprovedForPayment(bill)))
      throw new HttpError(409, 'bill_missing', 'Účet už není k dispozici. Obnovte stránku.');
    if (hasActivePosPayment(live, bill.id))
      throw new HttpError(409, 'pos_paying', 'Platbu právě vyřizuje obsluha na pokladně.');
    const amountCents = order.amountCents;

    const [settingsSnap, recipientSnap, storeSnap] = await Promise.all([
      tx.get(db.doc(guestPaths.settings(order.ownerUid, order.storeId))),
      tx.get(db.doc(guestPaths.stripeAccount(params.stripeAccountId))),
      tx.get(db.doc(guestPaths.store(order.ownerUid, order.storeId))),
    ]);
    const settings = normalizeSettings(settingsSnap.data());
    const recipient = recipientSnap.data();
    const store = storeSnap.data();
    if (
      store?.type !== 'restaurant' ||
      store.isActive === false ||
      (connectLive() && !settings.agreement) ||
      !settings.enabled ||
      !settings.onlinePaymentEnabled ||
      !stripeReady(settings.stripe)
    ) {
      throw new HttpError(409, 'payment_disabled', 'Platba přes QR není dostupná. Obraťte se na obsluhu.');
    }
    if (
      (!order.kind && bill.orderId !== order.orderId) ||
      settings.stripe.accountId !== params.stripeAccountId ||
      recipient?.ownerUid !== order.ownerUid ||
      recipient.storeId !== order.storeId ||
      (bill.lock && order.stripeLock && order.stripeAccountId !== params.stripeAccountId)
    ) {
      throw new HttpError(409, 'recipient_mismatch', 'U objednávky je uveden jiný příjemce platby.');
    }

    const token = (await tx.get(db.doc(guestPaths.token(order.tokenHash)))).data();
    if (
      !token ||
      token.revokedAt ||
      token.tableId !== bill.table ||
      token.storeId !== order.storeId ||
      token.ownerUid !== order.ownerUid ||
      (token.expiresAt !== null && !(Date.parse(token.expiresAt) > nowMs)) ||
      !findLiveTable(live.rooms, bill.table)
    )
      throw new HttpError(410, 'expired', 'Tento QR kód už není platný.');
    const retry = !!order.stripeLock && bill.lock === order.stripeLock;
    if (
      !retry &&
      (bill.lock ||
        order.stripeLock ||
        order.status !== 'approved' ||
        nowMs - Date.parse(order.createdAt) > 10 * 60000 ||
        (order.share && bill.revision !== order.share.revision))
    )
      throw new HttpError(409, 'changed', 'Účet se změnil nebo už někdo platí. Obnovte účet.');
    const items = order.share
      ? paymentShare(bill.lines, order.share).items.map((l) => ({ ...l, note: '' }))
      : bill.lines;
    if (cents(items) + (order.tipCents ?? 0) !== amountCents || cents(items) < STRIPE_MIN_CZK_CENTS)
      throw new HttpError(409, 'changed', 'Částka se změnila. Zkontrolujte účet.');
    if (retry)
      return {
        alreadyLocked: true,
        lock: order.stripeLock!,
        amountCents,
        bill: { ...bill, lines: items },
        orderDoc: order,
      };
    if (prepay) {
      if (settings.paymentOnly || settings.updatedAt !== order.settingsVersion)
        throw new HttpError(409, 'changed', 'Nabídka se změnila. Obnovte stránku.');
      const products = new Map(
        (
          await tx.getAll(
            ...[...new Set(items.map((l) => l.productId))].map((id) =>
              db.doc(guestPaths.products(order.ownerUid, order.storeId) + '/' + id),
            ),
          )
        ).map((s) => [s.id, s.data()]),
      );
      for (const l of items) {
        const p = products.get(l.productId);
        if (
          !p ||
          p.isTestProduct ||
          p.available === false ||
          p.isActive === false ||
          p.name.trim() !== l.productName ||
          Math.round(p.price * 100) !== Math.round(l.price * 100) ||
          !!p.isExtra !== !!l.parentItemId ||
          (!l.parentItemId &&
            choiceError(
              optionsFor(live.menuRules, l.productId),
              items.filter((x) => x.parentItemId === l.itemId).map((x) => x.productId),
            ))
        )
          throw new HttpError(409, 'changed', 'Položka se změnila. Obnovte nabídku.');
      }
      const tickets = items.map((line) => ({ table: bill.table, bill: bill.id, line, prepaid: true }));
      (live.qrReservations ??= {})[newLock] = {
        table: bill.table,
        bytes: Buffer.byteLength(JSON.stringify(tickets)),
      };
    } else {
      bill.lock = newLock;
      bill.revision++;
    }
    const nowIso = new Date(nowMs).toISOString();
    const fiscal = await checkoutEet(db, order.ownerUid, order.storeId, store.eet, new Date(nowMs));
    live.version++;
    assertStateByteLimit(live);
    const updatedOrder: GuestOrderDoc = {
      ...order,
      status: 'checkout_pending',
      itemsSnapshot: snapshotItems(items),
      approvedAt: order.approvedAt ?? nowIso,
      amountCents,
      stripeAccountId: params.stripeAccountId,
      stripeLock: newLock,
      checkoutEet: fiscal,
      stripeSessionId: null,
      stripeCheckoutUrl: null,
      lockedAt: nowIso,
      updatedAt: nowIso,
    };

    tx.set(liveRef, live);
    tx.set(signalRef, { version: live.version });
    tx.set(orderRef, updatedOrder);

    return {
      alreadyLocked: false,
      lock: newLock,
      amountCents,
      bill: { ...bill, lines: items },
      orderDoc: updatedOrder,
    };
  });
}

/**
 * Uvolní zámek `bill.lock` POUZE po ověřené expiraci nebo zrušení Stripe Checkout session.
 * Ověřuje přesnou shodu `bill.lock === expectedLock`, inkrementuje `bill.revision` i `state.version`.
 */
export async function releaseBillLock(params: {
  ownerUid: string;
  storeId: string;
  billId: string;
  orderId: string;
  expectedLock: string;
  reason: string;
  db?: Firestore;
  nowMs?: number;
}): Promise<{ released: boolean }> {
  const db = params.db ?? adminDb;
  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();
  const liveRef = db.doc(guestPaths.live(params.ownerUid, params.storeId));
  const signalRef = db.doc(guestPaths.signal(params.ownerUid, params.storeId));
  const orderRef = db.doc(guestPaths.order(params.orderId));

  return db.runTransaction(async (tx) => {
    const [orderSnap, liveSnap] = await Promise.all([tx.get(orderRef), tx.get(liveRef)]);
    const order = orderSnap.exists ? (orderSnap.data() as GuestOrderDoc) : null;
    if (!order || order.stripeLock !== params.expectedLock || order.status === 'paid') {
      return { released: false };
    }

    let released = false;
    let billStillExists = false;

    if (liveSnap.exists) {
      const live = liveSnap.data() as Live;
      if (order.kind === 'prepay' && live.qrReservations?.[params.expectedLock]) {
        delete live.qrReservations[params.expectedLock];
        live.version++;
        tx.set(liveRef, live);
        tx.set(signalRef, { version: live.version });
        released = true;
      }
      const bills = Array.isArray(live.bills) ? [...live.bills] : [];
      const idx = bills.findIndex((b) => b.id === params.billId);
      if (idx !== -1) {
        billStillExists = true;
        const bill = bills[idx]!;
        if (bill.lock === params.expectedLock) {
          bills[idx] = {
            ...bill,
            lock: null,
            revision: (bill.revision ?? 1) + 1,
          };
          const nextVersion = (typeof live.version === 'number' ? live.version : 0) + 1;
          tx.set(liveRef, { ...live, bills, version: nextVersion });
          tx.set(signalRef, { version: nextVersion });
          released = true;
        }
      }
    }

    if (released) {
      tx.set(
        orderRef,
        {
          status: order.kind
            ? 'cancelled'
            : billStillExists
              ? 'approved'
              : order.approvedAt
                ? 'closed_at_pos'
                : 'rejected',
          stripeLock: null,
          stripeSessionId: null,
          stripeCheckoutUrl: null,
          lockedAt: null,
          lastReleaseReason: params.reason,
          updatedAt: nowIso,
        },
        { merge: true },
      );
    }

    return { released };
  });
}
