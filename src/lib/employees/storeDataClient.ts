'use client';

import { authHeaders } from '@/lib/authHeaders';
import type { Product, Sale } from '@/types';
import type { VatRate } from '@/lib/vat';
import type { SaleDraftObject } from '@/lib/checkoutSale';
import type { SerializedRedactedProduct, SerializedRedactedSale } from './redactedData';

export class StoreDataApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

async function requestJson<T>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(await authHeaders()),
    ...(init.headers as Record<string, string>),
  };
  if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, {
    ...init,
    headers,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    cache: 'no-store',
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    throw new StoreDataApiError(res.status, body.code ?? 'http_error', body.error ?? `Chyba požadavku (${res.status}).`);
  }
  return body as T;
}

const parseDate = (v: unknown): Date | undefined => {
  if (!v) return undefined;
  if (v instanceof Date) return v;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d;
};

export function deserializeProduct(raw: SerializedRedactedProduct): Product {
  return {
    id: raw.id,
    name: raw.name,
    price: raw.price,
    category: raw.category,
    isPopular: raw.isPopular,
    soldCount: raw.soldCount,
    createdAt: parseDate(raw.createdAt) ?? new Date(),
    updatedAt: parseDate(raw.updatedAt) ?? new Date(),
    ...(raw.isExtra ? { isExtra: true } : {}),
    ...(raw.isTestProduct ? { isTestProduct: true } : {}),
    ...(raw.vatRate !== undefined ? { vatRate: raw.vatRate } : {}),
    ...(raw.ean ? { ean: raw.ean } : {}),
  };
}

export function deserializeSale(raw: SerializedRedactedSale): Sale {
  const out: Record<string, unknown> = {
    ...raw,
    createdAt: parseDate(raw.createdAt) ?? new Date(),
  };
  if (raw.preparedAt) out.preparedAt = parseDate(raw.preparedAt);
  if (raw.servedAt) out.servedAt = parseDate(raw.servedAt);
  if (raw.sumUpData && typeof raw.sumUpData === 'object') {
    out.sumUpData = {
      ...raw.sumUpData,
      ...(raw.sumUpData.callbackTimestamp ? { callbackTimestamp: parseDate(raw.sumUpData.callbackTimestamp) } : {}),
    };
  }
  if (raw.eet && typeof raw.eet === 'object') {
    const eet = { ...raw.eet };
    if (eet.nextRetryAt) eet.nextRetryAt = parseDate(eet.nextRetryAt) ?? null;
    if (eet.firstAttemptAt) eet.firstAttemptAt = parseDate(eet.firstAttemptAt);
    if (eet.lockUntil) eet.lockUntil = parseDate(eet.lockUntil) ?? null;
    out.eet = eet;
  }
  if (raw.storno && typeof raw.storno === 'object') {
    out.storno = {
      ...raw.storno,
      at: parseDate(raw.storno.at) ?? new Date(),
    };
  }
  return out as unknown as Sale;
}

// Lehké klientské události pro okamžitou synchronizaci pohledů u zaměstnanců bez Firestore listeneru.
const PRODUCTS_EVENT = 'uctarna:redacted-products-changed';
const SALES_EVENT = 'uctarna:redacted-sales-changed';

export function notifyStoreProductsChanged(storeId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PRODUCTS_EVENT, { detail: { storeId } }));
}

export function onStoreProductsChanged(storeId: string, cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<{ storeId?: string }>).detail;
    if (!detail?.storeId || detail.storeId === storeId) cb();
  };
  window.addEventListener(PRODUCTS_EVENT, handler);
  return () => window.removeEventListener(PRODUCTS_EVENT, handler);
}

export function notifyStoreSalesChanged(storeId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SALES_EVENT, { detail: { storeId } }));
}

export function onStoreSalesChanged(storeId: string, cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<{ storeId?: string }>).detail;
    if (!detail?.storeId || detail.storeId === storeId) cb();
  };
  window.addEventListener(SALES_EVENT, handler);
  return () => window.removeEventListener(SALES_EVENT, handler);
}

// ---------------------------------------------------------------------------
// Produkty
// ---------------------------------------------------------------------------

export async function fetchRedactedProducts(
  storeId: string,
  ownerUid?: string,
  opts: { isExtra?: boolean } = {}
): Promise<Product[]> {
  const qs = new URLSearchParams({ storeId });
  if (ownerUid) qs.set('ownerUid', ownerUid);
  if (opts.isExtra !== undefined) qs.set('isExtra', String(opts.isExtra));
  const data = await requestJson<{ products: SerializedRedactedProduct[] }>(
    `/api/employees/store-data/products?${qs.toString()}`
  );
  return data.products.map(deserializeProduct);
}

export interface RedactedProductCreateInput {
  name: string;
  price: number;
  category?: string;
  isExtra?: boolean;
  isTestProduct?: boolean;
  vatRate?: VatRate;
  ean?: string;
}

export async function createRedactedProduct(
  storeId: string,
  ownerUid: string | undefined,
  product: RedactedProductCreateInput
): Promise<Product> {
  const data = await requestJson<{ product: SerializedRedactedProduct }>('/api/employees/store-data/products', {
    method: 'POST',
    json: { storeId, ...(ownerUid ? { ownerUid } : {}), product },
  });
  notifyStoreProductsChanged(storeId);
  return deserializeProduct(data.product);
}

export async function bulkCreateRedactedProducts(
  storeId: string,
  ownerUid: string | undefined,
  products: RedactedProductCreateInput[]
): Promise<Product[]> {
  const data = await requestJson<{ products: SerializedRedactedProduct[] }>('/api/employees/store-data/products', {
    method: 'POST',
    json: { storeId, ...(ownerUid ? { ownerUid } : {}), products },
  });
  notifyStoreProductsChanged(storeId);
  return data.products.map(deserializeProduct);
}

export async function updateRedactedProduct(
  storeId: string,
  ownerUid: string | undefined,
  productId: string,
  patch: {
    name?: string;
    price?: number;
    category?: string | null;
    isTestProduct?: boolean;
    vatRate?: VatRate | null;
    ean?: string | null;
  }
): Promise<Product> {
  const data = await requestJson<{ product: SerializedRedactedProduct }>('/api/employees/store-data/products', {
    method: 'PATCH',
    json: { storeId, ...(ownerUid ? { ownerUid } : {}), productId, patch },
  });
  notifyStoreProductsChanged(storeId);
  return deserializeProduct(data.product);
}

export async function deleteRedactedProduct(
  storeId: string,
  ownerUid: string | undefined,
  productId: string
): Promise<void> {
  await requestJson<{ ok: true }>('/api/employees/store-data/products', {
    method: 'DELETE',
    json: { storeId, ...(ownerUid ? { ownerUid } : {}), productId },
  });
  notifyStoreProductsChanged(storeId);
}

// ---------------------------------------------------------------------------
// Prodeje
// ---------------------------------------------------------------------------

export async function fetchRedactedSalesPage(
  storeId: string,
  ownerUid: string | undefined,
  opts: { limit?: number; cursor?: string | null } = {}
): Promise<{ sales: Sale[]; hasMore: boolean; nextCursor: string | null }> {
  const qs = new URLSearchParams({ storeId, mode: 'page' });
  if (ownerUid) qs.set('ownerUid', ownerUid);
  if (opts.limit) qs.set('limit', String(opts.limit));
  if (opts.cursor) qs.set('cursor', opts.cursor);
  const data = await requestJson<{ sales: SerializedRedactedSale[]; hasMore: boolean; nextCursor: string | null }>(
    `/api/employees/store-data/sales?${qs.toString()}`
  );
  return {
    sales: data.sales.map(deserializeSale),
    hasMore: data.hasMore,
    nextCursor: data.nextCursor,
  };
}

export async function fetchRedactedSalesRange(
  storeId: string,
  ownerUid: string | undefined,
  opts: { fromMs?: number | null; toMs?: number | null } = {}
): Promise<Sale[]> {
  const qs = new URLSearchParams({ storeId, mode: 'range' });
  if (ownerUid) qs.set('ownerUid', ownerUid);
  if (opts.fromMs !== undefined && opts.fromMs !== null) qs.set('fromMs', String(opts.fromMs));
  if (opts.toMs !== undefined && opts.toMs !== null) qs.set('toMs', String(opts.toMs));
  const data = await requestJson<{ sales: SerializedRedactedSale[] }>(
    `/api/employees/store-data/sales?${qs.toString()}`
  );
  return data.sales.map(deserializeSale);
}

export async function fetchRedactedDispatchOrders(
  storeId: string,
  ownerUid?: string
): Promise<Sale[]> {
  const qs = new URLSearchParams({ storeId, mode: 'dispatch' });
  if (ownerUid) qs.set('ownerUid', ownerUid);
  const data = await requestJson<{ sales: SerializedRedactedSale[] }>(
    `/api/employees/store-data/sales?${qs.toString()}`
  );
  return data.sales.map(deserializeSale);
}

export async function fetchRedactedEetQueue(
  storeId: string,
  ownerUid?: string
): Promise<Sale[]> {
  const qs = new URLSearchParams({ storeId, mode: 'eetQueue' });
  if (ownerUid) qs.set('ownerUid', ownerUid);
  const data = await requestJson<{ sales: SerializedRedactedSale[] }>(
    `/api/employees/store-data/sales?${qs.toString()}`
  );
  return data.sales.map(deserializeSale);
}

export async function fetchRedactedSingleSale(
  storeId: string,
  ownerUid: string | undefined,
  saleId: string
): Promise<Sale | null> {
  const qs = new URLSearchParams({ storeId, mode: 'single', saleId });
  if (ownerUid) qs.set('ownerUid', ownerUid);
  const data = await requestJson<{ sale: SerializedRedactedSale | null }>(
    `/api/employees/store-data/sales?${qs.toString()}`
  );
  return data.sale ? deserializeSale(data.sale) : null;
}

export async function createRedactedLegacySale(params: {
  storeId: string;
  ownerUid?: string;
  documentId?: string;
  isTest?: boolean;
  sale: SaleDraftObject;
}): Promise<{ saleId: string; sale: Sale }> {
  const data = await requestJson<{ saleId: string; sale: SerializedRedactedSale }>('/api/employees/store-data/sales', {
    method: 'POST',
    json: {
      storeId: params.storeId,
      ...(params.ownerUid ? { ownerUid: params.ownerUid } : {}),
      ...(params.documentId ? { documentId: params.documentId } : {}),
      ...(params.isTest ? { isTest: true } : {}),
      sale: params.sale,
    },
  });
  notifyStoreSalesChanged(params.storeId);
  return { saleId: data.saleId, sale: deserializeSale(data.sale) };
}

export async function updateRedactedDispatch(
  storeId: string,
  ownerUid: string | undefined,
  action: 'prepare' | 'serve',
  saleIds: string[]
): Promise<void> {
  await requestJson<{ ok: true }>('/api/employees/store-data/sales', {
    method: 'PATCH',
    json: { storeId, ...(ownerUid ? { ownerUid } : {}), action, saleIds },
  });
  notifyStoreSalesChanged(storeId);
}

export async function deleteRedactedSales(
  storeId: string,
  ownerUid: string | undefined,
  saleIds: string[],
  opts: { reason?: string; adjustSoldCount?: boolean } = {}
): Promise<string[]> {
  const data = await requestJson<{ ok: true; deletedIds: string[] }>('/api/employees/store-data/sales', {
    method: 'DELETE',
    json: {
      storeId,
      ...(ownerUid ? { ownerUid } : {}),
      saleIds,
      ...(opts.reason ? { reason: opts.reason } : {}),
      ...(opts.adjustSoldCount !== undefined ? { adjustSoldCount: opts.adjustSoldCount } : {}),
    },
  });
  notifyStoreSalesChanged(storeId);
  return data.deletedIds;
}

export async function syncOfflineCatalog(ownerUid: string, storeId: string, saleId: string) {
  await requestJson('/api/employees/store-data/sales', {
    method: 'PATCH', json: { action: 'syncCatalog', ownerUid, storeId, saleId },
  });
}
