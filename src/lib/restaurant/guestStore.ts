import { connectLive } from './guestConnect';
import { readAgreement } from './guestLegal';
import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { HttpError, ID_RE } from '@/lib/eet/db';
import { requireUser } from '@/lib/eet/http';
import { resolveStoreAccess, type ResolvedStoreAccess } from '@/lib/employees/server';
import type { StorePermissionKey } from '@/lib/employees/permissions';
import { isTable, type Fixture, type Live, type Room } from './model';
import {
  DEFAULT_MAX_ORDER_AMOUNT_CZK,
  DEFAULT_MAX_ORDER_ITEMS,
  DEFAULT_TOKEN_EXPIRY_DAYS,
  MAX_TOKEN_EXPIRY_DAYS,
  MIN_TOKEN_EXPIRY_DAYS,
  type GuestSettingsDoc,
  type GuestStripeSettings,
  type GuestTokenDoc,
  type GuestTokenSummary,
} from './guestTypes';

/**
 * Oprávnění `restaurantQr` se ověřuje přes centrální `resolveStoreAccess`.
 * Majitel má přístup vždy; zaměstnanec potřebuje aktivní oprávnění `restaurantQr`.
 */
const RESTAURANT_QR_PERMISSION = 'restaurantQr' as unknown as StorePermissionKey;

export const GUEST_TOKEN_RE = /^[A-Za-z0-9_-]{20,96}$/;
export const GUEST_ORDER_COOKIE_PREFIX = 'uctarna_guest_ord_';

const ALNUM = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

export function randomAlnum(length: number): string {
  let out = '';
  const max = 256 - (256 % ALNUM.length);
  while (out.length < length) {
    for (const b of randomBytes(length * 2)) {
      if (b < max && out.length < length) out += ALNUM[b % ALNUM.length];
    }
  }
  return out;
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function storeKeyOf(ownerUid: string, storeId: string): string {
  return JSON.stringify([ownerUid, storeId]);
}

export const guestPaths = {
  store: (ownerUid: string, storeId: string) => `users/${ownerUid}/stores/${storeId}`,
  products: (ownerUid: string, storeId: string) => `users/${ownerUid}/stores/${storeId}/products`,
  live: (ownerUid: string, storeId: string) => `users/${ownerUid}/stores/${storeId}/restaurant/live`,
  signal: (ownerUid: string, storeId: string) => `users/${ownerUid}/stores/${storeId}/restaurantSignal/live`,
  /** Samostatný soukromý dokument nastavení (firestore.rules: private/{docId} deny all). */
  settings: (ownerUid: string, storeId: string) =>
    `users/${ownerUid}/stores/${storeId}/private/restaurantGuest`,
  /** Samostatné privátní kolekce bez pravidla v firestore.rules => klientům zcela zakázány. */
  tokensCol: () => 'restaurantGuestTokens',
  token: (tokenHash: string) => `restaurantGuestTokens/${tokenHash}`,
  ordersCol: () => 'restaurantGuestOrders',
  order: (orderId: string) => `restaurantGuestOrders/${orderId}`,
  stripeAccount: (accountId: string) => `restaurantGuestStripeAccounts/${accountId}`,
  webhookEvent: (eventId: string) => `restaurantGuestWebhookEvents/${eventId}`,
  rate: (keyHash: string) => `restaurantGuestRate/${keyHash}`,
};

export function clientIpFromRequest(request: Request): string {
  return (
    request.headers.get('x-real-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown'
  );
}

/**
 * Transakční rate limit v soukromé kolekci `restaurantGuestRate` (platí napříč serverless instancemi, bez složeného indexu).
 */
export async function guestRateLimit(
  key: string,
  max: number,
  windowSec: number,
  db: Firestore = adminDb,
  nowMs: number = Date.now(),
): Promise<void> {
  const slot = Math.floor(nowMs / (windowSec * 1000));
  const ref = db.doc(guestPaths.rate(sha256Hex(`${key}:${slot}`).slice(0, 40)));
  const count = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = (snap.data()?.n as number | undefined) ?? 0;
    const next = current + 1;
    if (next <= max + 1) {
      tx.set(ref, {
        n: next,
        exp: new Date((slot + 2) * windowSec * 1000).toISOString(),
      });
    }
    return next;
  });
  if (count > max) {
    throw new HttpError(429, 'rate_limited', 'Příliš mnoho požadavků. Zkuste to prosím za chvíli.');
  }
}

export async function requireStaffGuestAccess(
  request: Request,
  storeId: string,
  ownerUid?: string | null,
  options?: { ownerOnly?: boolean; db?: Firestore },
): Promise<ResolvedStoreAccess> {
  const actorUid = await requireUser(request);
  const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
    ...(options?.ownerOnly ? { ownerOnly: true } : { requireAll: [RESTAURANT_QR_PERMISSION] }),
    ...(options?.db ? { db: options.db } : {}),
  });
  if (access.store.type !== 'restaurant') throw new HttpError(403, 'not_restaurant', 'Pouze pro restaurace.');
  return access;
}

export function defaultStripeSettings(): GuestStripeSettings {
  return {
    accountId: null,
    chargesEnabled: false,
    payoutsEnabled: false,
    detailsSubmitted: false,
    onboardingComplete: false,
    requirementsCurrentlyDue: [],
    email: null,
    updatedAt: null,
  };
}

export function normalizeSettings(raw: Record<string, unknown> | undefined): GuestSettingsDoc {
  const stripeRaw = (raw?.stripe && typeof raw.stripe === 'object' ? raw.stripe : {}) as Record<
    string,
    unknown
  >;
  const maxItemsRaw =
    typeof raw?.maxOrderItems === 'number' ? Math.round(raw.maxOrderItems) : DEFAULT_MAX_ORDER_ITEMS;
  const maxAmountRaw =
    typeof raw?.maxOrderAmountCzk === 'number'
      ? Math.round(raw.maxOrderAmountCzk)
      : DEFAULT_MAX_ORDER_AMOUNT_CZK;
  const strArr = (v: unknown): string[] =>
    Array.isArray(v)
      ? Array.from(new Set(v.filter((x): x is string => typeof x === 'string' && ID_RE.test(x))))
      : [];

  return {
    agreement: readAgreement(raw?.agreement),
    enabled: raw?.enabled === true,
    paymentOnly: raw?.paymentOnly === true,
    onlinePaymentEnabled: raw?.onlinePaymentEnabled === true,
    allowedProductIds: strArr(raw?.allowedProductIds),
    allowedExtraIds: strArr(raw?.allowedExtraIds),
    unavailableProductIds: strArr(raw?.unavailableProductIds),
    welcomeMessage: typeof raw?.welcomeMessage === 'string' ? raw.welcomeMessage.slice(0, 200) : '',
    maxOrderItems: Math.min(60, Math.max(1, maxItemsRaw)),
    maxOrderAmountCzk: Math.min(100000, Math.max(50, maxAmountRaw)),
    stripe: {
      accountId:
        typeof stripeRaw.accountId === 'string' && stripeRaw.accountId.startsWith('acct_')
          ? stripeRaw.accountId
          : null,
      chargesEnabled: stripeRaw.chargesEnabled === true,
      payoutsEnabled: stripeRaw.payoutsEnabled === true,
      detailsSubmitted: stripeRaw.detailsSubmitted === true,
      onboardingComplete: stripeRaw.onboardingComplete === true,
      requirementsCurrentlyDue: Array.isArray(stripeRaw.requirementsCurrentlyDue)
        ? stripeRaw.requirementsCurrentlyDue.filter((x): x is string => typeof x === 'string')
        : [],
      email: typeof stripeRaw.email === 'string' ? stripeRaw.email : null,
      updatedAt: typeof stripeRaw.updatedAt === 'string' ? stripeRaw.updatedAt : null,
    },
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : null,
    updatedBy: typeof raw?.updatedBy === 'string' ? raw.updatedBy : null,
  };
}

export async function getGuestSettings(
  ownerUid: string,
  storeId: string,
  db: Firestore = adminDb,
): Promise<GuestSettingsDoc> {
  const snap = await db.doc(guestPaths.settings(ownerUid, storeId)).get();
  return normalizeSettings(snap.data() as Record<string, unknown> | undefined);
}

export function findLiveTable(
  rooms: Room[] | undefined,
  tableId: string,
): { room: Room; table: Fixture } | null {
  if (!Array.isArray(rooms)) return null;
  for (const room of rooms) {
    if (!room || !Array.isArray(room.objects)) continue;
    for (const obj of room.objects) {
      if (obj && obj.id === tableId && isTable(obj)) {
        return { room, table: obj };
      }
    }
  }
  return null;
}

export function listLiveTables(rooms: Room[] | undefined): Array<{ room: Room; table: Fixture }> {
  const out: Array<{ room: Room; table: Fixture }> = [];
  if (!Array.isArray(rooms)) return out;
  for (const room of rooms) {
    if (!room || !Array.isArray(room.objects)) continue;
    for (const obj of room.objects) {
      if (obj && isTable(obj)) out.push({ room, table: obj });
    }
  }
  return out;
}

export async function loadLiveState(
  ownerUid: string,
  storeId: string,
  db: Firestore = adminDb,
): Promise<Live | null> {
  const snap = await db.doc(guestPaths.live(ownerUid, storeId)).get();
  if (!snap.exists) return null;
  return snap.data() as Live;
}

export function toTokenSummary(doc: GuestTokenDoc, nowMs: number = Date.now()): GuestTokenSummary {
  const expMs = doc.expiresAt === null ? Number.MAX_SAFE_INTEGER : Date.parse(doc.expiresAt);
  const expired = !Number.isFinite(expMs) || expMs <= nowMs;
  const active = !doc.revokedAt && !expired;
  return {
    tokenHash: doc.tokenHash,
    token: doc.token,
    tokenPrefix: doc.tokenPrefix,
    tableId: doc.tableId,
    tableName: doc.tableName,
    roomId: doc.roomId,
    roomName: doc.roomName,
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    revokedAt: doc.revokedAt,
    active,
    expired,
  };
}

export async function listStoreTokens(
  ownerUid: string,
  storeId: string,
  db: Firestore = adminDb,
  nowMs: number = Date.now(),
): Promise<GuestTokenSummary[]> {
  const snap = await db
    .collection(guestPaths.tokensCol())
    .where('storeKey', '==', storeKeyOf(ownerUid, storeId))
    .get();
  const list = snap.docs
    .map((d) => toTokenSummary(d.data() as GuestTokenDoc, nowMs))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return list;
}

/**
 * Vytvoří nový QR token pro konkrétní stůl (nebo více stolů) s EXPLICITNÍ expirací.
 * Stávající aktivní token pro tentýž stůl zneplatní, aby měl stůl jeden aktuální QR.
 */
export async function issueTableTokens(params: {
  ownerUid: string;
  storeId: string;
  actorUid: string;
  tableIds: string[];
  expiresInDays?: number;
  db?: Firestore;
  nowMs?: number;
}): Promise<GuestTokenSummary[]> {
  const db = params.db ?? adminDb;
  const nowMs = params.nowMs ?? Date.now();
  const days = Math.min(
    MAX_TOKEN_EXPIRY_DAYS,
    Math.max(MIN_TOKEN_EXPIRY_DAYS, Math.round(params.expiresInDays ?? DEFAULT_TOKEN_EXPIRY_DAYS)),
  );
  const live = await loadLiveState(params.ownerUid, params.storeId, db);
  if (!live) {
    throw new HttpError(409, 'no_live_layout', 'Plán restaurace ještě nebyl publikován.');
  }

  const targetTables: Array<{ room: Room; table: Fixture }> = [];
  const requested = Array.from(new Set(params.tableIds));
  if (!requested.length) {
    throw new HttpError(400, 'no_tables', 'Vyberte alespoň jeden stůl.');
  }
  for (const tid of requested) {
    const found = findLiveTable(live.rooms, tid);
    if (!found) {
      throw new HttpError(409, 'table_not_live', `Stůl ${tid} není v publikovaném plánu restaurace.`);
    }
    targetTables.push(found);
  }

  const storeKey = storeKeyOf(params.ownerUid, params.storeId);
  const existingSnap = await db.collection(guestPaths.tokensCol()).where('storeKey', '==', storeKey).get();
  const targetSet = new Set(requested);
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt =
    params.expiresInDays === 0 ? null : new Date(nowMs + days * 24 * 60 * 60 * 1000).toISOString();

  const batch = db.batch();
  for (const docSnap of existingSnap.docs) {
    const data = docSnap.data() as GuestTokenDoc;
    if (!data.revokedAt && targetSet.has(data.tableId)) {
      batch.update(docSnap.ref, { revokedAt: nowIso });
    }
  }

  const created: GuestTokenSummary[] = [];
  for (const { room, table } of targetTables) {
    const rawToken = randomBytes(24).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    const record: GuestTokenDoc = {
      tokenHash,
      token: rawToken,
      tokenPrefix: rawToken.slice(0, 6),
      ownerUid: params.ownerUid,
      storeId: params.storeId,
      storeKey,
      tableId: table.id,
      tableName: table.name || table.id,
      roomId: room.id,
      roomName: room.name || '',
      createdAt: nowIso,
      createdBy: params.actorUid,
      expiresAt,
      revokedAt: null,
    };
    batch.set(db.doc(guestPaths.token(tokenHash)), record);
    created.push(toTokenSummary(record, nowMs));
  }

  await batch.commit();
  return created;
}

export async function revokeStoreTokens(params: {
  ownerUid: string;
  storeId: string;
  tokenHash?: string;
  tableId?: string;
  revokeAll?: boolean;
  db?: Firestore;
  nowMs?: number;
}): Promise<number> {
  const db = params.db ?? adminDb;
  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();
  const storeKey = storeKeyOf(params.ownerUid, params.storeId);

  if (params.tokenHash) {
    const ref = db.doc(guestPaths.token(params.tokenHash));
    const snap = await ref.get();
    if (!snap.exists) return 0;
    const data = snap.data() as GuestTokenDoc;
    if (data.storeKey !== storeKey) {
      throw new HttpError(403, 'forbidden', 'Token nepatří k této prodejně.');
    }
    if (data.revokedAt) return 0;
    await ref.update({ revokedAt: nowIso });
    return 1;
  }

  const snap = await db.collection(guestPaths.tokensCol()).where('storeKey', '==', storeKey).get();
  const batch = db.batch();
  let count = 0;
  for (const d of snap.docs) {
    const data = d.data() as GuestTokenDoc;
    if (data.revokedAt) continue;
    if (params.revokeAll || (params.tableId && data.tableId === params.tableId)) {
      batch.update(d.ref, { revokedAt: nowIso });
      count++;
    }
  }
  if (count > 0) await batch.commit();
  return count;
}

export interface ValidQrContext {
  tokenDoc: GuestTokenDoc;
  settings: GuestSettingsDoc;
  store: Record<string, unknown>;
  live: Live;
  room: Room;
  table: Fixture;
}

/**
 * Ověří veřejný QR token: existuje, není zneplatněn, nevypršela explicitní expirace,
 * prodejna má zapnutý opt-in (`enabled: true`) a stůl stále existuje v `restaurant/live`.
 */
export async function resolveValidQrToken(
  rawToken: string,
  db: Firestore = adminDb,
  nowMs: number = Date.now(),
): Promise<ValidQrContext> {
  if (!GUEST_TOKEN_RE.test(rawToken)) {
    throw new HttpError(404, 'token_invalid', 'QR kód není platný.');
  }
  const tokenHash = sha256Hex(rawToken);
  const tokenSnap = await db.doc(guestPaths.token(tokenHash)).get();
  if (!tokenSnap.exists) {
    throw new HttpError(404, 'token_not_found', 'QR kód nebyl nalezen nebo vypršel.');
  }
  const tokenDoc = tokenSnap.data() as GuestTokenDoc;
  if (tokenDoc.revokedAt) {
    throw new HttpError(410, 'token_revoked', 'Tento QR kód byl zneplatněn obsluhou.');
  }
  const expMs = tokenDoc.expiresAt === null ? Number.MAX_SAFE_INTEGER : Date.parse(tokenDoc.expiresAt);
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    throw new HttpError(410, 'token_expired', 'Platnost tohoto QR kódu vypršela.');
  }

  const [storeSnap, settings, live] = await Promise.all([
    db.doc(guestPaths.store(tokenDoc.ownerUid, tokenDoc.storeId)).get(),
    getGuestSettings(tokenDoc.ownerUid, tokenDoc.storeId, db),
    loadLiveState(tokenDoc.ownerUid, tokenDoc.storeId, db),
  ]);

  if (!storeSnap.exists || storeSnap.data()?.type !== 'restaurant' || storeSnap.data()?.isActive === false) {
    throw new HttpError(404, 'store_unavailable', 'Provozovna není dostupná.');
  }
  if (!settings.enabled || (connectLive() && !settings.agreement)) {
    throw new HttpError(403, 'guest_ordering_disabled', 'QR objednávání je v této provozovně vypnuté.');
  }
  if (!live) {
    throw new HttpError(409, 'layout_unavailable', 'Provozovna momentálně nepřijímá objednávky ke stolům.');
  }
  const found = findLiveTable(live.rooms, tokenDoc.tableId);
  if (!found) {
    throw new HttpError(410, 'table_unavailable', 'Tento stůl už není v aktuálním plánu restaurace.');
  }

  return {
    tokenDoc,
    settings,
    store: (storeSnap.data() ?? {}) as Record<string, unknown>,
    live,
    room: found.room,
    table: found.table,
  };
}
