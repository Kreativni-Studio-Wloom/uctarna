import 'server-only';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminDb } from '@/lib/firebase-admin';
import { HttpError, ID_RE, compact, serializeEet, toDate } from '@/lib/eet/db';
import { isEetEnabled } from '@/lib/eet/flags';
import { incrementSoldCounts, saleDraftSchema } from '@/lib/eet/finalize';
import { saleRemovalPolicy } from '@/lib/eetUi';
import { loyaltyOutboxPath, outboxEntry } from '@/lib/loyalty/server/sale';
import { prepareCatalogSync } from './catalogSync';
export { hydrateSaleItemCosts } from './saleCosts';
import { isValidVatRate, type VatRate } from '@/lib/vat';
import { assertStorePermission, resolveStoreAccess } from './server';
import type { SaleEet, Store } from '@/types';

export interface SerializedRedactedProduct {
  id: string;
  name: string;
  price: number;
  category?: string;
  isPopular: boolean;
  soldCount: number;
  createdAt: string;
  updatedAt: string;
  isExtra?: boolean;
  isTestProduct?: boolean;
  vatRate?: VatRate;
  ean?: string;
}

export interface SerializedRedactedCartItem {
  itemId?: string;
  productId: string;
  productName: string;
  price: number;
  quantity: number;
  parentItemId?: string | null;
  vatRate?: number;
}

export interface SerializedRedactedSale {
  id: string;
  documentId?: string;
  variableSymbol?: string;
  items: SerializedRedactedCartItem[];
  totalAmount: number;
  paymentMethod: 'cash' | 'card' | 'qr';
  currency: 'CZK' | 'EUR';
  eurRate?: number | null;
  originalAmountCZK?: number | null;
  createdAt: string;
  storeId: string;
  userId: string;
  createdByUid?: string;
  customerName?: string | null;
  isRefund?: boolean;
  refundAmount?: number | null;
  sumUpData?: Record<string, unknown> | null;
  paidAmount?: number | null;
  paidCurrency?: 'CZK' | 'EUR' | null;
  changeAmount?: number | null;
  changeAmountEUR?: number | null;
  discount?: { type: 'percentage' | 'amount'; value: number } | null;
  discountAmount?: number;
  finalAmount?: number;
  tipAmount?: number | null;
  prepared?: boolean;
  preparedAt?: string | null;
  served?: boolean;
  servedAt?: string | null;
  isTest?: boolean;
  receiptNo?: string;
  pendingNumber?: boolean;
  eet?: Record<string, unknown> | null;
  returnedUnits?: number[];
  returnOf?: string;
  stornoOf?: string;
  storno?: { by: string; at: string | null; saleId: string } | null;
  copiedFrom?: { storeId: string; saleId: string; receiptNo?: string };
  loyalty?: Record<string, unknown>;
}

const isoOrNow = (v: unknown): string => toDate(v)?.toISOString() ?? new Date(0).toISOString();
const isoOrNull = (v: unknown): string | null => toDate(v)?.toISOString() ?? null;

/**
 * Explicitní projekce produktu bez nákupních cen (`cost`, `purchasePrice`).
 * Žádné citlivé ani neznámé pole se nikdy nepropustí.
 */
export function redactProduct(id: string, d: Record<string, unknown>): SerializedRedactedProduct {
  const out: SerializedRedactedProduct = {
    id,
    name: typeof d.name === 'string' ? d.name : 'Neznámý produkt',
    price: typeof d.price === 'number' && Number.isFinite(d.price) ? d.price : 0,
    isPopular: d.isPopular === true,
    soldCount: typeof d.soldCount === 'number' && Number.isFinite(d.soldCount) ? d.soldCount : 0,
    createdAt: isoOrNow(d.createdAt),
    updatedAt: isoOrNow(d.updatedAt),
  };
  if (typeof d.category === 'string' && d.category) out.category = d.category;
  if (d.isExtra === true) out.isExtra = true;
  if (d.isTestProduct === true) out.isTestProduct = true;
  if (isValidVatRate(d.vatRate)) out.vatRate = d.vatRate;
  if (typeof d.ean === 'string' && d.ean) out.ean = d.ean;
  return out;
}

/** Explicitní projekce položky dokladu bez `cost` / `purchasePrice`. */
export function redactCartItem(raw: unknown): SerializedRedactedCartItem {
  const d = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: SerializedRedactedCartItem = {
    productId: typeof d.productId === 'string' ? d.productId : '',
    productName: typeof d.productName === 'string' ? d.productName : '',
    price: typeof d.price === 'number' && Number.isFinite(d.price) ? d.price : 0,
    quantity: typeof d.quantity === 'number' && Number.isFinite(d.quantity) ? d.quantity : 0,
  };
  if (typeof d.itemId === 'string') out.itemId = d.itemId;
  if (d.parentItemId === null || typeof d.parentItemId === 'string') out.parentItemId = d.parentItemId;
  if (typeof d.vatRate === 'number' && Number.isFinite(d.vatRate)) out.vatRate = d.vatRate;
  return out;
}

function serializeSumUpData(raw: unknown): Record<string, unknown> | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ['foreignTxId', 'sumUpTxCode', 'status', 'callbackReceived', 'sentToSumUp', 'terminalTip']) {
    if (key in d && d[key] !== undefined) out[key] = d[key];
  }
  if ('callbackTimestamp' in d && d.callbackTimestamp !== undefined) {
    out.callbackTimestamp = isoOrNull(d.callbackTimestamp);
  }
  return out;
}

/**
 * Explicitní projekce dokladu bez `items[*].cost` a jakýchkoli nákladových/ziskových polí.
 */
export function redactSale(id: string, d: Record<string, unknown>): SerializedRedactedSale {
  const items = Array.isArray(d.items) ? d.items.map(redactCartItem) : [];
  const pm = d.paymentMethod === 'card' || d.paymentMethod === 'qr' ? d.paymentMethod : 'cash';
  const currency = d.currency === 'EUR' ? 'EUR' : 'CZK';
  const out: SerializedRedactedSale = {
    id,
    items,
    totalAmount: typeof d.totalAmount === 'number' && Number.isFinite(d.totalAmount) ? d.totalAmount : 0,
    paymentMethod: pm,
    currency,
    createdAt: isoOrNow(d.createdAt),
    storeId: typeof d.storeId === 'string' ? d.storeId : '',
    userId: typeof d.userId === 'string' ? d.userId : '',
  };

  if (typeof d.documentId === 'string') out.documentId = d.documentId;
  if (typeof d.variableSymbol === 'string') out.variableSymbol = d.variableSymbol;
  if (d.eurRate === null || typeof d.eurRate === 'number') out.eurRate = d.eurRate;
  if (d.originalAmountCZK === null || typeof d.originalAmountCZK === 'number') out.originalAmountCZK = d.originalAmountCZK;
  if (typeof d.createdByUid === 'string') out.createdByUid = d.createdByUid;
  if (d.customerName === null || typeof d.customerName === 'string') out.customerName = d.customerName;
  if (typeof d.isRefund === 'boolean') out.isRefund = d.isRefund;
  if (d.refundAmount === null || typeof d.refundAmount === 'number') out.refundAmount = d.refundAmount;
  const sumUpData = serializeSumUpData(d.sumUpData);
  if (sumUpData !== undefined) out.sumUpData = sumUpData;
  if (d.paidAmount === null || typeof d.paidAmount === 'number') out.paidAmount = d.paidAmount;
  if (d.paidCurrency === null || d.paidCurrency === 'CZK' || d.paidCurrency === 'EUR') out.paidCurrency = d.paidCurrency;
  if (d.changeAmount === null || typeof d.changeAmount === 'number') out.changeAmount = d.changeAmount;
  if (d.changeAmountEUR === null || typeof d.changeAmountEUR === 'number') out.changeAmountEUR = d.changeAmountEUR;
  if (d.discount === null) {
    out.discount = null;
  } else if (d.discount && typeof d.discount === 'object') {
    const disc = d.discount as Record<string, unknown>;
    if ((disc.type === 'percentage' || disc.type === 'amount') && typeof disc.value === 'number') {
      out.discount = { type: disc.type, value: disc.value };
    }
  }
  if (typeof d.discountAmount === 'number') out.discountAmount = d.discountAmount;
  if (typeof d.finalAmount === 'number') out.finalAmount = d.finalAmount;
  if (d.tipAmount === null || typeof d.tipAmount === 'number') out.tipAmount = d.tipAmount;
  if (typeof d.prepared === 'boolean') out.prepared = d.prepared;
  if ('preparedAt' in d && d.preparedAt !== undefined) out.preparedAt = isoOrNull(d.preparedAt);
  if (typeof d.served === 'boolean') out.served = d.served;
  if ('servedAt' in d && d.servedAt !== undefined) out.servedAt = isoOrNull(d.servedAt);
  if (d.isTest === true) out.isTest = true;
  if (typeof d.receiptNo === 'string') out.receiptNo = d.receiptNo;
  if (d.pendingNumber === true) out.pendingNumber = true;
  if (d.eet && typeof d.eet === 'object') {
    out.eet = (serializeEet(d.eet as SaleEet) as unknown as Record<string, unknown> | undefined) ?? null;
  }
  if (Array.isArray(d.returnedUnits)) out.returnedUnits = d.returnedUnits;
  if (typeof d.returnOf === 'string') out.returnOf = d.returnOf;
  if (typeof d.stornoOf === 'string') out.stornoOf = d.stornoOf;
  if (d.storno && typeof d.storno === 'object') {
    const s = d.storno as Record<string, unknown>;
    if (typeof s.saleId === 'string') {
      out.storno = {
        by: typeof s.by === 'string' ? s.by : '',
        at: isoOrNull(s.at),
        saleId: s.saleId,
      };
    }
  }
  if (d.copiedFrom && typeof d.copiedFrom === 'object') {
    const c = d.copiedFrom as Record<string, unknown>;
    if (typeof c.storeId === 'string' && typeof c.saleId === 'string') {
      out.copiedFrom = {
        storeId: c.storeId,
        saleId: c.saleId,
        ...(typeof c.receiptNo === 'string' ? { receiptNo: c.receiptNo } : {}),
      };
    }
  }
  if (d.loyalty && typeof d.loyalty === 'object') {
    out.loyalty = d.loyalty as Record<string, unknown>;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Validace vstupů pro mutace produktů a prodejů
// ---------------------------------------------------------------------------

const vatRateSchema = z.union([z.literal(0), z.literal(12), z.literal(21)]);

export const productCreateSchema = z.object({
  name: z.string().trim().min(1, 'Vyplňte název produktu.').max(200),
  price: z.number().finite().min(0),
  category: z.string().trim().max(120).optional(),
  isExtra: z.boolean().optional(),
  isTestProduct: z.boolean().optional(),
  vatRate: vatRateSchema.optional(),
  ean: z.string().trim().max(64).optional(),
});

export const productUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  price: z.number().finite().min(0).optional(),
  category: z.string().trim().max(120).nullable().optional(),
  isTestProduct: z.boolean().optional(),
  vatRate: vatRateSchema.nullable().optional(),
  ean: z.string().trim().max(64).nullable().optional(),
});

export const legacySaleCreateSchema = z.object({
  storeId: z.string().regex(ID_RE),
  ownerUid: z.string().regex(ID_RE).optional(),
  documentId: z.string().regex(/^[A-Za-z0-9]{6,40}$/).optional(),
  isTest: z.boolean().optional(),
  sale: saleDraftSchema,
});

// ---------------------------------------------------------------------------
// Produkty (store-scoped, redacted)
// ---------------------------------------------------------------------------

const productsCol = (db: Firestore, ownerUid: string, storeId: string) =>
  db.collection(`users/${ownerUid}/stores/${storeId}/products`);

const salesCol = (db: Firestore, ownerUid: string, storeId: string) =>
  db.collection(`users/${ownerUid}/stores/${storeId}/sales`);

export async function listRedactedProducts(
  actorUid: string,
  storeId: string,
  ownerUid?: string | null,
  opts: { isExtra?: boolean; db?: Firestore } = {}
): Promise<SerializedRedactedProduct[]> {
  const db = opts.db ?? adminDb;
  const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
    requireAny: [
      'posSell',
      'catalogView',
      'catalogManage',
      'reportsView',
      'restaurantServe',
      'restaurantPay',
      'restaurantSettings',
    ],
    db,
  });

  const col = productsCol(db, access.ownerUid, storeId);
  const snap =
    opts.isExtra === true
      ? await col.where('isExtra', '==', true).get()
      : await col.get();

  const items = snap.docs
    .map((d) => redactProduct(d.id, (d.data() ?? {}) as Record<string, unknown>))
    .filter((p) => (opts.isExtra === false ? p.isExtra !== true : true));

  items.sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  return items;
}

export async function createRedactedProducts(
  actorUid: string,
  storeId: string,
  ownerUid: string | null | undefined,
  inputs: z.infer<typeof productCreateSchema>[],
  opts: { db?: Firestore; now?: Date } = {}
): Promise<SerializedRedactedProduct[]> {
  const db = opts.db ?? adminDb;
  const now = opts.now ?? new Date();
  if (!inputs.length || inputs.length > 500) {
    throw new HttpError(400, 'invalid_products', 'Zadejte 1 až 500 produktů.');
  }

  const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
    requireAll: ['catalogManage'],
    db,
  });

  const col = productsCol(db, access.ownerUid, storeId);
  const nowTs = Timestamp.fromDate(now);
  const created: SerializedRedactedProduct[] = [];

  // Firestore batch max 500 writes
  const batch = db.batch();
  for (const input of inputs) {
    const ref = col.doc();
    const docData: Record<string, unknown> = {
      name: input.name,
      price: input.price,
      cost: null,
      isPopular: false,
      soldCount: 0,
      createdAt: nowTs,
      updatedAt: nowTs,
      ...(input.category ? { category: input.category } : {}),
      ...(input.isExtra ? { isExtra: true } : {}),
      ...(input.isTestProduct ? { isTestProduct: true } : {}),
      ...(input.vatRate !== undefined ? { vatRate: input.vatRate } : {}),
      ...(input.ean ? { ean: input.ean } : {}),
    };
    batch.set(ref, docData);
    created.push(redactProduct(ref.id, docData));
  }
  await batch.commit();
  return created;
}

export async function updateRedactedProduct(
  actorUid: string,
  storeId: string,
  ownerUid: string | null | undefined,
  productId: string,
  patch: z.infer<typeof productUpdateSchema>,
  opts: { db?: Firestore; now?: Date } = {}
): Promise<SerializedRedactedProduct> {
  const db = opts.db ?? adminDb;
  const now = opts.now ?? new Date();
  if (!ID_RE.test(productId)) {
    throw new HttpError(400, 'invalid_product_id', 'Neplatné ID produktu.');
  }

  const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
    requireAll: ['catalogManage'],
    db,
  });

  const ref = productsCol(db, access.ownerUid, storeId).doc(productId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpError(404, 'product_not_found', 'Produkt nenalezen.');
  }

  // Explicitní allow-list polí: `cost` a `purchasePrice` se NIKDY nečtou ani nepřepisují.
  const updatePayload: Record<string, unknown> = {
    updatedAt: Timestamp.fromDate(now),
  };
  if (patch.name !== undefined) updatePayload.name = patch.name;
  if (patch.price !== undefined) updatePayload.price = patch.price;
  if (patch.category !== undefined) {
    updatePayload.category = patch.category ? patch.category : FieldValue.delete();
  }
  if (patch.isTestProduct !== undefined) updatePayload.isTestProduct = patch.isTestProduct;
  if (patch.vatRate !== undefined) {
    updatePayload.vatRate = patch.vatRate === null ? FieldValue.delete() : patch.vatRate;
  }
  if (patch.ean !== undefined) {
    updatePayload.ean = patch.ean ? patch.ean : FieldValue.delete();
  }

  await ref.update(updatePayload);
  const updatedSnap = await ref.get();
  return redactProduct(productId, (updatedSnap.data() ?? {}) as Record<string, unknown>);
}

export async function deleteRedactedProduct(
  actorUid: string,
  storeId: string,
  ownerUid: string | null | undefined,
  productId: string,
  opts: { db?: Firestore } = {}
): Promise<void> {
  const db = opts.db ?? adminDb;
  if (!ID_RE.test(productId)) {
    throw new HttpError(400, 'invalid_product_id', 'Neplatné ID produktu.');
  }

  const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
    requireAll: ['catalogManage', 'catalogDelete'],
    db,
  });

  const ref = productsCol(db, access.ownerUid, storeId).doc(productId);
  await ref.delete();
}

// ---------------------------------------------------------------------------
// Prodeje (store-scoped, redacted)
// ---------------------------------------------------------------------------

export type RedactedSalesQuery =
  | { mode: 'page'; limit?: number; cursor?: string | null }
  | { mode: 'range'; fromMs?: number | null; toMs?: number | null }
  | { mode: 'dispatch' }
  | { mode: 'eetQueue' }
  | { mode: 'single'; saleId: string };

function saleCreatedAtMs(d: Record<string, unknown>): number {
  return toDate(d.createdAt)?.getTime() ?? 0;
}

export async function queryRedactedSales(
  actorUid: string,
  storeId: string,
  ownerUid: string | null | undefined,
  params: RedactedSalesQuery,
  opts: { db?: Firestore } = {}
): Promise<{
  sales?: SerializedRedactedSale[];
  sale?: SerializedRedactedSale | null;
  hasMore?: boolean;
  nextCursor?: string | null;
}> {
  const db = opts.db ?? adminDb;

  if (params.mode === 'single') {
    if (!ID_RE.test(params.saleId)) {
      throw new HttpError(400, 'invalid_sale_id', 'Neplatné ID dokladu.');
    }
    const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
      requireAny: ['receiptsView', 'reportsView', 'dispatchManage', 'posSell', 'restaurantPay'],
      db,
    });
    const snap = await salesCol(db, access.ownerUid, storeId).doc(params.saleId).get();
    if (!snap.exists) return { sale: null };
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    const canReadAllSales =
      access.isOwner ||
      access.permissions.receiptsView ||
      access.permissions.reportsView ||
      access.permissions.dispatchManage;
    if (!canReadAllSales && data.createdByUid !== actorUid) {
      throw new HttpError(403, 'permission_denied', 'K tomuto dokladu nemáte oprávnění.');
    }
    return { sale: redactSale(snap.id, data) };
  }

  if (params.mode === 'dispatch') {
    const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
      requireAll: ['dispatchManage'],
      db,
    });
    const snap = await salesCol(db, access.ownerUid, storeId).where('served', '!=', true).get();
    const docs = snap.docs
      .map((d) => ({ id: d.id, data: (d.data() ?? {}) as Record<string, unknown> }))
      .sort((a, b) => saleCreatedAtMs(a.data) - saleCreatedAtMs(b.data));
    return { sales: docs.map((d) => redactSale(d.id, d.data)) };
  }

  if (params.mode === 'eetQueue') {
    const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
      requireAny: ['posSell', 'receiptsView', 'reportsView', 'settingsManage'],
      db,
    });
    const snap = await salesCol(db, access.ownerUid, storeId)
      .where('eet.status', 'in', ['pending', 'queued', 'failed_permanent'])
      .limit(200)
      .get();
    const canReadAllSales =
      access.isOwner ||
      access.permissions.receiptsView ||
      access.permissions.reportsView ||
      access.permissions.settingsManage;
    const sales = snap.docs
      .filter((d) => canReadAllSales || d.data()?.createdByUid === actorUid)
      .map((d) => redactSale(d.id, (d.data() ?? {}) as Record<string, unknown>));
    return { sales };
  }

  if (params.mode === 'page') {
    const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
      requireAny: ['receiptsView', 'reportsView'],
      db,
    });
    const pageSize = Math.min(Math.max(1, Math.trunc(params.limit ?? 12)), 100);
    let q = salesCol(db, access.ownerUid, storeId).orderBy('createdAt', 'desc').limit(pageSize + 1);
    if (params.cursor) {
      if (!ID_RE.test(params.cursor)) {
        throw new HttpError(400, 'invalid_cursor', 'Neplatný kurzor stránkování.');
      }
      const cursorSnap = await salesCol(db, access.ownerUid, storeId).doc(params.cursor).get();
      if (cursorSnap.exists) {
        q = salesCol(db, access.ownerUid, storeId)
          .orderBy('createdAt', 'desc')
          .startAfter(cursorSnap)
          .limit(pageSize + 1);
      }
    }
    const snap = await q.get();
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const sales = pageDocs.map((d) => redactSale(d.id, (d.data() ?? {}) as Record<string, unknown>));
    const nextCursor = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;
    return { sales, hasMore, nextCursor };
  }

  // mode === 'range'
  const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
    requireAny: ['receiptsView', 'reportsView', 'posRefund'],
    db,
  });
  let q: FirebaseFirestore.Query = salesCol(db, access.ownerUid, storeId);
  if (typeof params.fromMs === 'number' && Number.isFinite(params.fromMs)) {
    q = q.where('createdAt', '>=', Timestamp.fromMillis(params.fromMs));
  }
  if (typeof params.toMs === 'number' && Number.isFinite(params.toMs)) {
    q = q.where('createdAt', '<=', Timestamp.fromMillis(params.toMs));
  }
  const snap = await q.get();
  const docs = snap.docs
    .map((d) => ({ id: d.id, data: (d.data() ?? {}) as Record<string, unknown> }))
    .sort((a, b) => saleCreatedAtMs(b.data) - saleCreatedAtMs(a.data));
  return { sales: docs.map((d) => redactSale(d.id, d.data)) };
}

export async function createLegacyEmployeeSale(
  actorUid: string,
  input: z.infer<typeof legacySaleCreateSchema>,
  opts: { db?: Firestore; now?: Date } = {}
): Promise<{ saleId: string; sale: SerializedRedactedSale }> {
  const db = opts.db ?? adminDb;
  const now = opts.now ?? new Date();
  const access = await resolveStoreAccess(actorUid, input.storeId, input.ownerUid, {
    requireAll: ['posSell'],
    db,
  });

  if (
    input.sale.isRefund ||
    input.sale.totalAmount < 0 ||
    input.sale.finalAmount < 0 ||
    input.sale.refundAmount != null
  ) {
    assertStorePermission(access, 'posRefund', 'Nemáte oprávnění vystavovat vratky.');
  }
  if ((input.sale.discountAmount ?? 0) > 0 || input.sale.discount != null) {
    assertStorePermission(access, 'posDiscount', 'Nemáte oprávnění poskytovat slevy.');
  }

  if (isEetEnabled(access.store as Pick<Store, 'eet'>)) {
    throw new HttpError(409, 'eet_enabled', 'Prodejna má zapnuté EET; použijte /api/sales/finalize.');
  }

  const col = salesCol(db, access.ownerUid, input.storeId);
  const saleRef = input.documentId ? col.doc(input.documentId) : col.doc();

  const saleDoc = compact({
    ...input.sale,
    items: input.sale.items,
    ...(input.documentId ? { documentId: input.documentId } : {}),
    createdAt: Timestamp.fromDate(now),
    storeId: input.storeId,
    userId: access.ownerUid,
    createdByUid: actorUid,
    ...(input.isTest ? { isTest: true } : {}),
  });

  await db.runTransaction(async (tx) => {
    const existing = await tx.get(saleRef);
    if (existing.exists) {
      throw new HttpError(409, 'sale_exists', 'Doklad s tímto ID už existuje.');
    }
    const sync = await prepareCatalogSync(tx, db, access.ownerUid, input.storeId, input.sale.items, true);
    sync.apply();
    tx.set(saleRef, { ...saleDoc, items: sync.items });
    if (input.sale.loyalty && !input.isTest) {
      tx.set(
        db.doc(loyaltyOutboxPath(access.ownerUid, input.storeId, saleRef.id)),
        outboxEntry('settle', saleRef.id)
      );
    }
  });

  return {
    saleId: saleRef.id,
    sale: redactSale(saleRef.id, saleDoc as Record<string, unknown>),
  };
}

export async function updateDispatchStatus(
  actorUid: string,
  storeId: string,
  ownerUid: string | null | undefined,
  action: 'prepare' | 'serve',
  saleIds: string[],
  opts: { db?: Firestore; now?: Date } = {}
): Promise<{ updated: number }> {
  const db = opts.db ?? adminDb;
  const now = opts.now ?? new Date();
  if (!saleIds.length || saleIds.length > 100) {
    throw new HttpError(400, 'invalid_sale_ids', 'Zadejte 1 až 100 objednávek.');
  }
  for (const id of saleIds) {
    if (!ID_RE.test(id)) {
      throw new HttpError(400, 'invalid_sale_id', 'Neplatné ID objednávky.');
    }
  }

  const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
    requireAll: ['dispatchManage'],
    db,
  });

  const nowTs = Timestamp.fromDate(now);
  const col = salesCol(db, access.ownerUid, storeId);
  let updated = 0;

  for (const saleId of saleIds) {
    const ref = col.doc(saleId);
    const snap = await ref.get();
    if (!snap.exists) continue;
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    if (action === 'prepare') {
      await ref.update({ prepared: true, preparedAt: nowTs });
    } else {
      await ref.update({
        prepared: true,
        preparedAt: data.preparedAt ?? nowTs,
        served: true,
        servedAt: nowTs,
      });
    }
    updated += 1;
  }

  return { updated };
}

export async function deleteStoreSales(
  actorUid: string,
  storeId: string,
  ownerUid: string | null | undefined,
  saleIds: string[],
  opts: { reason?: string; adjustSoldCount?: boolean; db?: Firestore } = {}
): Promise<{ ownerUid: string; deletedIds: string[]; loyaltyReversedIds: string[] }> {
  const db = opts.db ?? adminDb;
  if (!saleIds.length || saleIds.length > 100) {
    throw new HttpError(400, 'invalid_sale_ids', 'Zadejte 1 až 100 dokladů.');
  }
  for (const id of saleIds) {
    if (!ID_RE.test(id)) {
      throw new HttpError(400, 'invalid_sale_id', 'Neplatné ID dokladu.');
    }
  }

  const access = await resolveStoreAccess(actorUid, storeId, ownerUid, {
    requireAll: ['posRefund'],
    db,
  });

  const store = access.store as Pick<Store, 'eet'>;
  const col = salesCol(db, access.ownerUid, storeId);
  const reason = opts.reason?.trim().slice(0, 200) || 'Doklad smazán';
  const deletedIds: string[] = [];
  const loyaltyReversedIds: string[] = [];

  for (const saleId of saleIds) {
    const ref = col.doc(saleId);
    const snap = await ref.get();
    if (!snap.exists) continue;
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    const removal = saleRemovalPolicy(store, data);
    if (removal.action !== 'delete') {
      throw new HttpError(409, 'delete_blocked', removal.reason ?? 'Doklad nejde smazat. Použijte Stornovat.');
    }

    if (data.loyalty) {
      const batch = db.batch();
      batch.delete(ref, { lastUpdateTime: snap.updateTime! });
      batch.set(
        db.doc(loyaltyOutboxPath(access.ownerUid, storeId, saleId)),
        outboxEntry('reverse', saleId, reason)
      );
      await batch.commit();
      loyaltyReversedIds.push(saleId);
    } else {
      await ref.delete({ lastUpdateTime: snap.updateTime! });
    }

    if (!data.catalogSyncPending && opts.adjustSoldCount !== false && Array.isArray(data.items)) {
      const items = data.items
        .filter((i): i is { productId: string; quantity: number } =>
          !!i && typeof i === 'object' && typeof (i as { productId?: unknown }).productId === 'string' && typeof (i as { quantity?: unknown }).quantity === 'number'
        );
      if (items.length > 0) {
        await incrementSoldCounts(db, access.ownerUid, storeId, items, -1);
      }
    }
    deletedIds.push(saleId);
  }

  return { ownerUid: access.ownerUid, deletedIds, loyaltyReversedIds };
}
