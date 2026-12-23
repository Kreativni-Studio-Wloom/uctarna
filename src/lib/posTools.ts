import { loyaltyOutboxPath, outboxEntry, reverseLater } from '@/lib/loyalty/server/sale';
import 'server-only';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { endOfDay, format, isValid, parseISO, startOfDay } from 'date-fns';
import { cs } from 'date-fns/locale';
import nodemailer from 'nodemailer';
import { withLegalEmailFooter } from '@/lib/legal';
import { getSmtpConfig } from '@/lib/smtp-config';
import { buildEmailReportData, generateEmailContent } from '@/lib/email';
import { saleTipInCzk } from '@/lib/saleTip';
import { filterSales, isTestSale, summarizeTestSales, type TestSalesSummary } from '@/lib/testSales';
import { adminDb } from '@/lib/firebase-admin';
import { DELETE_BLOCKED_REASON, saleRemovalPolicy } from '@/lib/eetUi';
import type { Store } from '@/types';

/*
 * Datové nástroje nad prodejnou (čtení prodejů, uzávěrky, produkty, nastavení).
 * Sdílí je AI asistent (/api/chat) i MCP server (/api/mcp). Volající vždy předává
 * ověřené userId – tyto funkce samy oprávnění nekontrolují.
 */

export type StoreContext = {
  storeId?: string;
  userId?: string;
};

export type TopProduct = {
  productId: string;
  productName: string;
  quantitySold: number;
};

export type CatalogProduct = {
  id: string;
  name: string;
  price: number;
  category: string | null;
  stock: number | null;
  soldCount: number;
  isExtra: boolean;
};

export type ProductCostMatch = {
  id: string;
  name: string;
  price: number;
  cost: number | null;
  purchasePrice: number | null;
};

export type InvoiceSummary = {
  id: string;
  documentId: string | null;
  createdAt: string;
  totalAmount: number;
  finalAmount: number | null;
  paymentMethod: string;
  currency: string;
  itemCount: number;
  isRefund: boolean;
  sumUpTxCode: string | null;
  sumUpStatus: string | null;
  isTest: boolean;
};

export type InvoiceDetail = {
  invoiceId: string;
  id: string;
  createdAt: string;
  items: Array<{
    productId: string;
    productName: string;
    quantity: number;
    price: number;
  }>;
  totalAmount: number;
  paymentMethod: string;
  currency: string;
  finalAmount: number | null;
  sumUpTxCode: string | null;
  sumUpStatus: string | null;
  isTest: boolean;
};

export type InvoiceByDetailsResult = {
  summary: string;
  count: number;
  invoices: InvoiceDetail[];
  error?: string;
};

export type ClosureReport = {
  date: string;
  source: 'reports' | 'computed';
  totalSales: number;
  cashSales: number;
  cardSales: number;
  qrSales: number;
  customerCount: number;
  totalCosts: number | null;
  totalProfit: number | null;
  totalDiscounts: number;
  totalTips: number;
  /** Jen u výpočtu z prodejů: testovací prodeje v daném dni (započtené jen při includeTest). */
  testSales?: TestSalesSummary;
  includesTestSales?: boolean;
};

export function storeRef(userId: string, storeId: string) {
  return adminDb.collection('users').doc(userId).collection('stores').doc(storeId);
}

export function missingContextError() {
  return 'Missing store context. storeId and userId are required.';
}

export function toIsoDate(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return null;
}

export function parseRequestedDate(date?: string): Date | null {
  if (!date) return new Date();

  const parsed = parseISO(date);
  if (isValid(parsed)) return parsed;

  const dotted = date.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dotted) {
    const [, day, month, year] = dotted;
    const fallback = new Date(Number(year), Number(month) - 1, Number(day));
    return isValid(fallback) ? fallback : null;
  }

  return null;
}

export const INVOICE_TIME_MATCH_WINDOW_MS = 2 * 60 * 1000;
export const STORE_TIMEZONE_SUFFIX = '+02:00';
export const STORE_TIMEZONE_LABEL = 'UTC+2';

export const FIRESTORE_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const FIRESTORE_DISPLAY_REGEX =
  /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})\s+at\s+(\d{1,2}):(\d{2}):(\d{2})\s+(AM|PM)\s+UTC\+2$/i;

export function padTimePart(value: number): string {
  return String(value).padStart(2, '0');
}

export function parseDateAndTimeUtcPlus2(date: string, time: string): Date | null {
  const dateMatch = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = time.match(/^(\d{1,2}):(\d{2})$/);
  if (!dateMatch || !timeMatch) return null;

  const [, year, month, day] = dateMatch;
  const [, hour, minute] = timeMatch;
  const iso = `${year}-${month}-${day}T${padTimePart(Number(hour))}:${minute}:00${STORE_TIMEZONE_SUFFIX}`;
  const parsed = parseISO(iso);

  return isValid(parsed) ? parsed : null;
}

export function getUtcPlus2DayRange(date: string): { start: Date; end: Date } | null {
  const dateMatch = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dateMatch) return null;

  const [, year, month, day] = dateMatch;
  const start = parseISO(`${year}-${month}-${day}T00:00:00${STORE_TIMEZONE_SUFFIX}`);
  const end = parseISO(`${year}-${month}-${day}T23:59:59.999${STORE_TIMEZONE_SUFFIX}`);

  if (!isValid(start) || !isValid(end)) return null;
  return { start, end };
}

export function formatFirestoreUtcPlus2String(instant: Date): string {
  const shifted = new Date(instant.getTime() + 2 * 60 * 60 * 1000);
  const year = shifted.getUTCFullYear();
  const month = FIRESTORE_MONTH_NAMES[shifted.getUTCMonth()];
  const day = shifted.getUTCDate();
  let hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  const ampm = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;

  return `${month} ${day}, ${year} at ${hour}:${padTimePart(minute)}:${padTimePart(second)} ${ampm} ${STORE_TIMEZONE_LABEL}`;
}

export function parseFirestoreUtcPlus2String(value: string): Date | null {
  const match = value.trim().match(FIRESTORE_DISPLAY_REGEX);
  if (!match) return null;

  const [, monthName, day, year, hour12, minute, second, ampm] = match;
  const monthIndex = FIRESTORE_MONTH_NAMES.findIndex(
    (name) => name.toLowerCase() === monthName.toLowerCase()
  );
  if (monthIndex < 0) return null;

  let hour = Number(hour12) % 12;
  if (ampm.toUpperCase() === 'PM') hour += 12;

  const iso = `${year}-${padTimePart(monthIndex + 1)}-${padTimePart(Number(day))}T${padTimePart(hour)}:${minute}:${second}${STORE_TIMEZONE_SUFFIX}`;
  const parsed = parseISO(iso);
  return isValid(parsed) ? parsed : null;
}

export function normalizeCreatedAt(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;

  if (typeof value === 'string') {
    const firestoreDisplay = parseFirestoreUtcPlus2String(value);
    if (firestoreDisplay) return firestoreDisplay;

    const isoParsed = parseISO(value);
    if (isValid(isoParsed)) return isoParsed;

    const genericParsed = new Date(value);
    return isValid(genericParsed) ? genericParsed : null;
  }

  return null;
}

export function toTimestamp(value: unknown): Date | null {
  return normalizeCreatedAt(value);
}

export function saleAmountInCzk(sale: FirebaseFirestore.DocumentData): number {
  if (sale.currency === 'EUR' && typeof sale.eurRate === 'number') {
    return (sale.totalAmount ?? 0) * sale.eurRate;
  }
  return sale.totalAmount ?? 0;
}

export async function fetchTopProductsFromSales(
  userId: string,
  storeId: string,
  limit: number,
  includeTest = false
): Promise<TopProduct[]> {
  const salesSnapshot = await storeRef(userId, storeId).collection('sales').get();

  const quantityByProduct = new Map<string, TopProduct>();

  for (const saleDoc of salesSnapshot.docs) {
    if (!includeTest && isTestSale(saleDoc.data())) continue;
    const items = (saleDoc.data().items ?? []) as Array<{
      productId?: string;
      productName?: string;
      quantity?: number;
    }>;

    for (const item of items) {
      if (!item.productId) continue;

      const existing = quantityByProduct.get(item.productId);
      const quantity = item.quantity ?? 0;

      if (existing) {
        existing.quantitySold += quantity;
        continue;
      }

      quantityByProduct.set(item.productId, {
        productId: item.productId,
        productName: item.productName ?? 'Unknown product',
        quantitySold: quantity,
      });
    }
  }

  return Array.from(quantityByProduct.values())
    .sort((a, b) => b.quantitySold - a.quantitySold)
    .slice(0, limit);
}

export async function fetchTopProductsFromCatalog(
  userId: string,
  storeId: string,
  limit: number
): Promise<TopProduct[]> {
  const productsSnapshot = await storeRef(userId, storeId).collection('products').get();

  return productsSnapshot.docs
    .map((productDoc) => {
      const data = productDoc.data();
      return {
        productId: productDoc.id,
        productName: (data.name as string) ?? 'Unknown product',
        quantitySold: (data.soldCount as number) ?? 0,
      };
    })
    .sort((a, b) => b.quantitySold - a.quantitySold)
    .slice(0, limit);
}

export function resolveProductCost(data: FirebaseFirestore.DocumentData): {
  cost: number | null;
  purchasePrice: number | null;
} {
  const cost = typeof data.cost === 'number' ? data.cost : null;
  const purchasePrice = typeof data.purchasePrice === 'number' ? data.purchasePrice : null;

  return { cost, purchasePrice };
}

export function rankProductNameMatches(query: string, name: string): number {
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedName = name.trim().toLowerCase();

  if (!normalizedQuery || !normalizedName.includes(normalizedQuery)) {
    return Number.POSITIVE_INFINITY;
  }

  if (normalizedName === normalizedQuery) return 0;
  if (normalizedName.startsWith(normalizedQuery)) return 1;
  return 2;
}

export async function fetchProductCost(
  userId: string,
  storeId: string,
  productName: string
): Promise<{ products: ProductCostMatch[]; query: string }> {
  const query = productName.trim();
  if (!query) {
    return { products: [], query: productName };
  }

  const productsSnapshot = await storeRef(userId, storeId).collection('products').get();

  const products = productsSnapshot.docs
    .map((productDoc) => {
      const data = productDoc.data();
      const name = (data.name as string) ?? 'Unknown product';
      const { cost, purchasePrice } = resolveProductCost(data);

      return {
        id: productDoc.id,
        name,
        price: (data.price as number) ?? 0,
        cost,
        purchasePrice,
        matchRank: rankProductNameMatches(query, name),
      };
    })
    .filter((product) => product.matchRank !== Number.POSITIVE_INFINITY)
    .sort((a, b) => {
      if (a.matchRank !== b.matchRank) return a.matchRank - b.matchRank;
      return a.name.localeCompare(b.name, 'cs');
    })
    .map(({ matchRank: _matchRank, ...product }) => product);

  return { products, query };
}

export type ProductUpdates = {
  name?: string;
  price?: number;
  cost?: number;
};

export type UpdateProductParams = {
  productId: string;
  updates: ProductUpdates;
  confirmed?: boolean;
};

export function formatProductMoney(value: number | null): string {
  if (value === null) return 'not set';
  return `${value.toLocaleString('cs-CZ')} CZK`;
}

export function buildProductUpdatePayload(
  current: { name: string; price: number; cost: number | null },
  updates: ProductUpdates
): { payload: Record<string, unknown>; changes: string[]; error?: string } {
  const payload: Record<string, unknown> = {};
  const changes: string[] = [];

  if (updates.name !== undefined) {
    const nextName = updates.name.trim();
    if (!nextName) {
      return { payload, changes, error: 'Product name cannot be empty.' };
    }
    if (nextName !== current.name) {
      payload.name = nextName;
      changes.push(`name: "${current.name}" -> "${nextName}"`);
    }
  }

  if (updates.price !== undefined) {
    if (!Number.isFinite(updates.price) || updates.price < 0) {
      return { payload, changes, error: 'Price must be a non-negative number.' };
    }
    if (updates.price !== current.price) {
      payload.price = updates.price;
      changes.push(
        `price: ${formatProductMoney(current.price)} -> ${formatProductMoney(updates.price)}`
      );
    }
  }

  if (updates.cost !== undefined) {
    if (!Number.isFinite(updates.cost) || updates.cost < 0) {
      return { payload, changes, error: 'Cost must be a non-negative number.' };
    }
    const currentCost = current.cost;
    if (updates.cost !== currentCost) {
      payload.cost = updates.cost;
      changes.push(
        `cost: ${formatProductMoney(currentCost)} -> ${formatProductMoney(updates.cost)}`
      );
    }
  }

  return { payload, changes };
}

export async function executeUpdateProduct(userId: string, storeId: string, params: UpdateProductParams) {
  const productId = params.productId?.trim();
  if (!productId) {
    return {
      updated: false,
      requiresConfirmation: false,
      error: 'productId is required.',
      message: 'productId is required.',
    };
  }

  const updates = params.updates ?? {};
  const hasUpdates =
    updates.name !== undefined || updates.price !== undefined || updates.cost !== undefined;

  if (!hasUpdates) {
    return {
      updated: false,
      requiresConfirmation: false,
      error: 'At least one field in updates (name, price, cost) is required.',
      message: 'At least one field in updates (name, price, cost) is required.',
    };
  }

  const productRef = storeRef(userId, storeId).collection('products').doc(productId);
  const productDoc = await productRef.get();

  if (!productDoc.exists) {
    return {
      updated: false,
      requiresConfirmation: false,
      error: `Product with id "${productId}" was not found.`,
      message: `Product with id "${productId}" was not found.`,
    };
  }

  const data = productDoc.data()!;
  const current = {
    name: (data.name as string) ?? 'Unknown product',
    price: (data.price as number) ?? 0,
    cost: typeof data.cost === 'number' ? data.cost : null,
  };

  const { payload, changes, error } = buildProductUpdatePayload(current, updates);
  if (error) {
    return {
      updated: false,
      requiresConfirmation: false,
      error,
      message: error,
    };
  }

  if (changes.length === 0) {
    return {
      updated: false,
      requiresConfirmation: false,
      productId,
      productName: current.name,
      message: 'No changes detected. The requested values already match the current product data.',
    };
  }

  const previewMessage = `I plan to make the following changes to ${current.name}: ${changes.join('; ')}. Do you confirm I should proceed?`;

  if (!params.confirmed) {
    return {
      updated: false,
      requiresConfirmation: true,
      productId,
      productName: current.name,
      current,
      plannedChanges: changes,
      message: previewMessage,
    };
  }

  await productRef.update({
    ...payload,
    updatedAt: Timestamp.now(),
  });

  const updatedName = (payload.name as string | undefined) ?? current.name;

  return {
    updated: true,
    requiresConfirmation: false,
    productId,
    productName: updatedName,
    appliedChanges: changes,
    message: `Product "${updatedName}" was updated successfully.`,
  };
}

export type CreateProductParams = {
  name: string;
  price: number;
  cost: number;
  category?: string;
  confirmed?: boolean;
};

export function buildCreateProductPreviewMessage(params: {
  name: string;
  price: number;
  cost: number;
  category?: string;
}): string {
  const categorySuffix = params.category ? `, Category: ${params.category}` : '';
  return `I am ready to add a new product: ${params.name}, Price: ${params.price}, Cost: ${params.cost}${categorySuffix}. Do you confirm?`;
}

export async function executeCreateProduct(userId: string, storeId: string, params: CreateProductParams) {
  const name = params.name?.trim();
  if (!name) {
    return {
      created: false,
      requiresConfirmation: false,
      error: 'Product name is required.',
      message: 'Product name is required.',
    };
  }

  if (!Number.isFinite(params.price) || params.price < 0) {
    return {
      created: false,
      requiresConfirmation: false,
      error: 'Price must be a non-negative number.',
      message: 'Price must be a non-negative number.',
    };
  }

  if (!Number.isFinite(params.cost) || params.cost < 0) {
    return {
      created: false,
      requiresConfirmation: false,
      error: 'Cost must be a non-negative number.',
      message: 'Cost must be a non-negative number.',
    };
  }

  const category = params.category?.trim() || undefined;
  const preview = {
    name,
    price: params.price,
    cost: params.cost,
    category,
  };

  const previewMessage = buildCreateProductPreviewMessage(preview);

  if (!params.confirmed) {
    return {
      created: false,
      requiresConfirmation: true,
      product: preview,
      message: previewMessage,
    };
  }

  const now = Timestamp.now();
  const productData: Record<string, unknown> = {
    name,
    price: params.price,
    cost: params.cost,
    isPopular: false,
    soldCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  if (category) {
    productData.category = category;
  }

  const docRef = await storeRef(userId, storeId).collection('products').add(productData);

  return {
    created: true,
    requiresConfirmation: false,
    productId: docRef.id,
    product: preview,
    message: `Product "${name}" was created successfully with ID ${docRef.id}.`,
  };
}

export type TogglePinnedItemParams = {
  productId: string;
  confirmed?: boolean;
};

export async function executeTogglePinnedItem(
  userId: string,
  storeId: string,
  params: TogglePinnedItemParams
) {
  const productId = params.productId?.trim();
  if (!productId) {
    return {
      toggled: false,
      requiresConfirmation: false,
      error: 'productId is required.',
      message: 'productId is required.',
    };
  }

  const productDoc = await storeRef(userId, storeId).collection('products').doc(productId).get();
  if (!productDoc.exists) {
    return {
      toggled: false,
      requiresConfirmation: false,
      error: `Product with id "${productId}" was not found.`,
      message: `Product with id "${productId}" was not found.`,
    };
  }

  const productName = (productDoc.data()?.name as string) ?? 'Unknown product';
  const storeDoc = await storeRef(userId, storeId).get();
  const pinnedProductIds = (storeDoc.data()?.pinnedProductIds as string[] | undefined) ?? [];
  const isPinned = pinnedProductIds.includes(productId);
  const action = isPinned ? 'unpin' : 'pin';
  const previewMessage = `I am about to ${action} the product '${productName}'. Do you confirm?`;

  if (!params.confirmed) {
    return {
      toggled: false,
      requiresConfirmation: true,
      productId,
      productName,
      currentlyPinned: isPinned,
      nextPinned: !isPinned,
      message: previewMessage,
    };
  }

  const nextPinnedProductIds = isPinned
    ? pinnedProductIds.filter((id) => id !== productId)
    : [...pinnedProductIds, productId];

  await storeRef(userId, storeId).update({
    pinnedProductIds: nextPinnedProductIds,
    updatedAt: Timestamp.now(),
  });

  return {
    toggled: true,
    requiresConfirmation: false,
    productId,
    productName,
    pinned: !isPinned,
    message: `Product "${productName}" was ${isPinned ? 'unpinned' : 'pinned'} successfully.`,
  };
}

export type AddExtraParams = {
  name: string;
  price: number;
  category: string;
  confirmed?: boolean;
};

export function buildAddExtraPreviewMessage(params: { name: string; price: number; category: string }): string {
  return `I am ready to add a new extra: ${params.name}, Price: ${params.price}, Category: ${params.category}. Do you confirm?`;
}

export async function executeAddExtra(userId: string, storeId: string, params: AddExtraParams) {
  const name = params.name?.trim();
  if (!name) {
    return {
      created: false,
      requiresConfirmation: false,
      error: 'Extra name is required.',
      message: 'Extra name is required.',
    };
  }

  if (!Number.isFinite(params.price) || params.price < 0) {
    return {
      created: false,
      requiresConfirmation: false,
      error: 'Price must be a non-negative number.',
      message: 'Price must be a non-negative number.',
    };
  }

  const category = params.category?.trim();
  if (!category) {
    return {
      created: false,
      requiresConfirmation: false,
      error: 'Category is required.',
      message: 'Category is required.',
    };
  }

  const preview = {
    name,
    price: params.price,
    category,
  };

  const previewMessage = buildAddExtraPreviewMessage(preview);

  if (!params.confirmed) {
    return {
      created: false,
      requiresConfirmation: true,
      extra: preview,
      message: previewMessage,
    };
  }

  const now = Timestamp.now();
  const docRef = await storeRef(userId, storeId).collection('products').add({
    name,
    price: params.price,
    category,
    cost: null,
    isExtra: true,
    isPopular: false,
    soldCount: 0,
    createdAt: now,
    updatedAt: now,
  });

  return {
    created: true,
    requiresConfirmation: false,
    extraId: docRef.id,
    extra: preview,
    message: `Extra "${name}" was created successfully with ID ${docRef.id}.`,
  };
}

export type SettingTarget = 'store' | 'user';

export type SettingDefinition = {
  field: string;
  target: SettingTarget;
  type: 'number' | 'boolean' | 'string' | 'theme';
  label: string;
  aliases: string[];
};

export const SETTING_DEFINITIONS: SettingDefinition[] = [
  {
    field: 'eurRate',
    target: 'store',
    type: 'number',
    label: 'EUR exchange rate',
    aliases: ['exchangeRate', 'eurRate', 'exchange_rate'],
  },
  {
    field: 'redirectToSumUp',
    target: 'store',
    type: 'boolean',
    label: 'SumUp redirect',
    aliases: ['sumUpRedirect', 'redirectToSumUp', 'sumup_redirect'],
  },
  {
    field: 'tipsEnabled',
    target: 'store',
    type: 'boolean',
    label: 'Tips enabled',
    aliases: ['tipsEnabled', 'tips'],
  },
  {
    field: 'customerNameEnabled',
    target: 'store',
    type: 'boolean',
    label: 'Customer name on order',
    aliases: ['customerNameEnabled', 'orderCustomerName', 'customer_name_enabled'],
  },
  {
    field: 'iban',
    target: 'store',
    type: 'string',
    label: 'IBAN',
    aliases: ['iban'],
  },
  {
    field: 'companyName',
    target: 'store',
    type: 'string',
    label: 'Company name',
    aliases: ['companyName', 'company_name'],
  },
  {
    field: 'ico',
    target: 'store',
    type: 'string',
    label: 'Company ID (IČO)',
    aliases: ['ico'],
  },
  {
    field: 'companyAddress',
    target: 'store',
    type: 'string',
    label: 'Company address',
    aliases: ['companyAddress', 'company_address', 'address'],
  },
  {
    field: 'theme',
    target: 'user',
    type: 'theme',
    label: 'Theme',
    aliases: ['theme'],
  },
];

export const SUPPORTED_SETTING_KEYS = SETTING_DEFINITIONS.flatMap((definition) => [
  definition.field,
  ...definition.aliases,
]);

export function resolveSettingDefinition(settingKey: string): SettingDefinition | null {
  const normalized = settingKey.trim().toLowerCase();
  return (
    SETTING_DEFINITIONS.find(
      (definition) =>
        definition.field.toLowerCase() === normalized ||
        definition.aliases.some((alias) => alias.toLowerCase() === normalized)
    ) ?? null
  );
}

export function formatSettingValue(value: unknown, definition: SettingDefinition): string {
  if (value === null || value === undefined || value === '') {
    return '(not set)';
  }

  if (definition.type === 'boolean') {
    return value ? 'enabled' : 'disabled';
  }

  if (definition.type === 'number' && typeof value === 'number') {
    if (definition.field === 'eurRate') {
      return `${value.toFixed(2)} CZK/EUR`;
    }
    return String(value);
  }

  return String(value);
}

export function normalizeSettingValue(
  definition: SettingDefinition,
  rawValue: unknown
): { value?: string | number | boolean; error?: string } {
  if (rawValue === null || rawValue === undefined) {
    return { error: 'newValue is required.' };
  }

  switch (definition.type) {
    case 'number': {
      const parsed =
        typeof rawValue === 'number' ? rawValue : Number(String(rawValue).trim().replace(',', '.'));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        return { error: `${definition.label} must be a positive number.` };
      }
      return { value: parsed };
    }
    case 'boolean': {
      if (typeof rawValue === 'boolean') {
        return { value: rawValue };
      }
      const normalized = String(rawValue).trim().toLowerCase();
      if (['true', '1', 'yes', 'on', 'enabled'].includes(normalized)) {
        return { value: true };
      }
      if (['false', '0', 'no', 'off', 'disabled'].includes(normalized)) {
        return { value: false };
      }
      return { error: `${definition.label} must be true or false.` };
    }
    case 'theme': {
      const normalized = String(rawValue).trim().toLowerCase();
      if (normalized === 'light' || normalized === 'dark' || normalized === 'auto') {
        return { value: normalized };
      }
      return { error: 'Theme must be light, dark, or auto.' };
    }
    case 'string':
    default:
      return { value: String(rawValue).trim() };
  }
}

export function settingsValuesEqual(
  currentValue: unknown,
  nextValue: string | number | boolean,
  definition: SettingDefinition
): boolean {
  if (definition.type === 'number') {
    const currentNumber = typeof currentValue === 'number' ? currentValue : Number(currentValue);
    return Number.isFinite(currentNumber) && currentNumber === nextValue;
  }

  if (definition.type === 'boolean') {
    return Boolean(currentValue) === nextValue;
  }

  const currentString =
    currentValue === null || currentValue === undefined ? '' : String(currentValue).trim();
  return currentString === String(nextValue).trim();
}

export async function getSettingCurrentValue(
  userId: string,
  storeId: string,
  definition: SettingDefinition
): Promise<unknown> {
  if (definition.target === 'store') {
    const storeDoc = await storeRef(userId, storeId).get();
    return storeDoc.data()?.[definition.field] ?? null;
  }

  const userDoc = await adminDb.collection('users').doc(userId).get();
  const settings = userDoc.data()?.settings as Record<string, unknown> | undefined;
  return settings?.[definition.field] ?? null;
}

export type UpdateSettingsParams = {
  settingKey: string;
  newValue: unknown;
  confirmed?: boolean;
};

export function buildUpdateSettingsPreviewMessage(
  definition: SettingDefinition,
  currentValue: unknown,
  nextValue: string | number | boolean
): string {
  return `You are about to change the ${definition.label} from ${formatSettingValue(currentValue, definition)} to ${formatSettingValue(nextValue, definition)}. Do you confirm?`;
}

export async function executeUpdateSettings(userId: string, storeId: string, params: UpdateSettingsParams) {
  const definition = resolveSettingDefinition(params.settingKey);
  if (!definition) {
    return {
      updated: false,
      requiresConfirmation: false,
      error: `Unsupported settingKey "${params.settingKey}".`,
      message: `Unsupported settingKey "${params.settingKey}". Supported keys: ${SUPPORTED_SETTING_KEYS.join(', ')}.`,
      supportedKeys: SUPPORTED_SETTING_KEYS,
    };
  }

  const { value: nextValue, error: normalizationError } = normalizeSettingValue(
    definition,
    params.newValue
  );
  if (normalizationError || nextValue === undefined) {
    return {
      updated: false,
      requiresConfirmation: false,
      error: normalizationError ?? 'Invalid newValue.',
      message: normalizationError ?? 'Invalid newValue.',
    };
  }

  const currentValue = await getSettingCurrentValue(userId, storeId, definition);

  if (settingsValuesEqual(currentValue, nextValue, definition)) {
    return {
      updated: false,
      requiresConfirmation: false,
      settingKey: definition.field,
      currentValue,
      message: `No changes detected. ${definition.label} already matches the requested value.`,
    };
  }

  const previewMessage = buildUpdateSettingsPreviewMessage(definition, currentValue, nextValue);

  if (!params.confirmed) {
    return {
      updated: false,
      requiresConfirmation: true,
      settingKey: definition.field,
      label: definition.label,
      currentValue,
      newValue: nextValue,
      target: definition.target,
      message: previewMessage,
    };
  }

  if (definition.target === 'store') {
    await storeRef(userId, storeId).update({
      [definition.field]: nextValue,
      updatedAt: Timestamp.now(),
    });
  } else {
    await adminDb.collection('users').doc(userId).update({
      [`settings.${definition.field}`]: nextValue,
    });
  }

  return {
    updated: true,
    requiresConfirmation: false,
    settingKey: definition.field,
    label: definition.label,
    previousValue: currentValue,
    newValue: nextValue,
    target: definition.target,
    message: `${definition.label} was updated successfully.`,
  };
}

export async function fetchProductsCatalog(userId: string, storeId: string): Promise<CatalogProduct[]> {
  const productsSnapshot = await storeRef(userId, storeId).collection('products').get();

  return productsSnapshot.docs
    .map((productDoc) => {
      const data = productDoc.data();
      const stock =
        typeof data.stock === 'number'
          ? data.stock
          : typeof data.stockLevel === 'number'
            ? data.stockLevel
            : null;

      return {
        id: productDoc.id,
        name: (data.name as string) ?? 'Unknown product',
        price: (data.price as number) ?? 0,
        category: (data.category as string | undefined) ?? null,
        stock,
        soldCount: (data.soldCount as number) ?? 0,
        isExtra: Boolean(data.isExtra),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'cs'));
}

export function extractSumUpInfo(data: FirebaseFirestore.DocumentData): {
  sumUpTxCode: string | null;
  sumUpStatus: string | null;
} {
  const sumUpData = data.sumUpData as
    | { sumUpTxCode?: string; status?: string }
    | undefined;

  return {
    sumUpTxCode: sumUpData?.sumUpTxCode ?? null,
    sumUpStatus: sumUpData?.status ?? null,
  };
}

export async function fetchInvoices(
  userId: string,
  storeId: string,
  limit: number,
  paymentMethod?: string
): Promise<InvoiceSummary[]> {
  // Když filtrujeme podle způsobu platby, načteme širší okno a filtrujeme v paměti,
  // abychom se vyhnuli nutnosti kompozitního indexu (paymentMethod + createdAt).
  const fetchLimit = paymentMethod ? Math.max(limit * 10, 200) : limit;

  const salesSnapshot = await storeRef(userId, storeId)
    .collection('sales')
    .orderBy('createdAt', 'desc')
    .limit(fetchLimit)
    .get();

  const invoices = salesSnapshot.docs.map((saleDoc) => {
    const data = saleDoc.data();
    const items = (data.items ?? []) as unknown[];
    const { sumUpTxCode, sumUpStatus } = extractSumUpInfo(data);

    return {
      id: saleDoc.id,
      documentId: (data.documentId as string | undefined) ?? null,
      createdAt: toIsoDate(data.createdAt) ?? new Date().toISOString(),
      totalAmount: (data.totalAmount as number) ?? 0,
      finalAmount: (data.finalAmount as number | undefined) ?? null,
      paymentMethod: (data.paymentMethod as string) ?? 'unknown',
      currency: (data.currency as string) ?? 'CZK',
      itemCount: items.length,
      isRefund: Boolean(data.isRefund),
      sumUpTxCode,
      sumUpStatus,
      isTest: isTestSale(data),
    };
  });

  const filtered = paymentMethod
    ? invoices.filter((invoice) => invoice.paymentMethod === paymentMethod)
    : invoices;

  return filtered.slice(0, limit);
}

export function mapSaleDocToInvoiceDetail(
  saleDoc: FirebaseFirestore.QueryDocumentSnapshot,
  fallbackCreatedAt?: string
): InvoiceDetail | null {
  const data = saleDoc.data();
  const createdAt = normalizeCreatedAt(data.createdAt);
  const items = ((data.items ?? []) as Array<{
    productId?: string;
    productName?: string;
    quantity?: number;
    price?: number;
  }>).map((item) => ({
    productId: item.productId ?? '',
    productName: item.productName ?? 'Unknown product',
    quantity: item.quantity ?? 0,
    price: item.price ?? 0,
  }));

  const { sumUpTxCode, sumUpStatus } = extractSumUpInfo(data);

  return {
    invoiceId: (data.documentId as string | undefined) ?? saleDoc.id,
    id: saleDoc.id,
    createdAt: createdAt ? formatFirestoreUtcPlus2String(createdAt) : (fallbackCreatedAt ?? 'Unknown time'),
    items,
    totalAmount: (data.totalAmount as number) ?? 0,
    paymentMethod: (data.paymentMethod as string) ?? 'unknown',
    currency: (data.currency as string) ?? 'CZK',
    finalAmount: (data.finalAmount as number | undefined) ?? null,
    sumUpTxCode,
    sumUpStatus,
    isTest: isTestSale(data),
  };
}

export function buildInvoiceSearchSummary(invoices: InvoiceDetail[]): string {
  if (invoices.length === 0) {
    return 'No invoices found in the requested time frame.';
  }

  const list = invoices
    .map((invoice) => {
      const parts = [
        `ID: ${invoice.invoiceId}`,
        `Time: ${invoice.createdAt}`,
        `Total: ${invoice.totalAmount} ${invoice.currency}`,
        `Payment: ${invoice.paymentMethod}`,
      ];
      if (invoice.sumUpTxCode) {
        parts.push(`SumUp code: ${invoice.sumUpTxCode}`);
      }
      return parts.join(', ');
    })
    .join('; ');

  const label = invoices.length === 1 ? 'invoice' : 'invoices';
  return `Here are ${invoices.length} ${label} found in the requested time frame: [${list}]`;
}

export async function fetchInvoiceByDetails(
  userId: string,
  storeId: string,
  date: string,
  time: string
): Promise<InvoiceByDetailsResult> {
  const targetTime = parseDateAndTimeUtcPlus2(date, time);
  if (!targetTime) {
    return {
      summary: 'No invoices found in the requested time frame.',
      count: 0,
      invoices: [],
      error: 'Invalid date or time format. Use date YYYY-MM-DD and time HH:MM (interpreted as UTC+2).',
    };
  }

  const dayRange = getUtcPlus2DayRange(date);
  if (!dayRange) {
    return {
      summary: 'No invoices found in the requested time frame.',
      count: 0,
      invoices: [],
      error: 'Invalid date format. Use YYYY-MM-DD.',
    };
  }

  const targetDisplay = formatFirestoreUtcPlus2String(targetTime);
  const rangeStartMs = targetTime.getTime() - INVOICE_TIME_MATCH_WINDOW_MS;
  const rangeEndMs = targetTime.getTime() + INVOICE_TIME_MATCH_WINDOW_MS;

  let salesSnapshot = await storeRef(userId, storeId)
    .collection('sales')
    .where('createdAt', '>=', Timestamp.fromDate(dayRange.start))
    .where('createdAt', '<=', Timestamp.fromDate(dayRange.end))
    .get();

  if (salesSnapshot.empty) {
    salesSnapshot = await storeRef(userId, storeId).collection('sales').get();
  }

  const rankedMatches = salesSnapshot.docs
    .map((saleDoc) => {
      const rawCreatedAt = saleDoc.data().createdAt;
      const createdAt = normalizeCreatedAt(rawCreatedAt);
      if (!createdAt) return null;

      const createdAtMs = createdAt.getTime();
      const withinRange = createdAtMs >= rangeStartMs && createdAtMs <= rangeEndMs;

      const rawString = typeof rawCreatedAt === 'string' ? rawCreatedAt.trim() : null;
      const stringMatches =
        rawString !== null &&
        (rawString === targetDisplay ||
          (() => {
            const parsedString = parseFirestoreUtcPlus2String(rawString);
            if (!parsedString) return false;
            const parsedMs = parsedString.getTime();
            return parsedMs >= rangeStartMs && parsedMs <= rangeEndMs;
          })());

      if (!withinRange && !stringMatches) return null;

      return {
        saleDoc,
        diffMs: Math.abs(createdAtMs - targetTime.getTime()),
      };
    })
    .filter((match): match is NonNullable<typeof match> => match !== null)
    .sort((a, b) => a.diffMs - b.diffMs);

  const invoices = rankedMatches
    .map(({ saleDoc }) => mapSaleDocToInvoiceDetail(saleDoc, targetDisplay))
    .filter((invoice): invoice is InvoiceDetail => invoice !== null);

  return {
    summary: buildInvoiceSearchSummary(invoices),
    count: invoices.length,
    invoices,
  };
}

export type DeleteInvoiceParams = {
  invoiceId: string;
  confirmed?: boolean;
};

export async function findSaleDocRef(
  userId: string,
  storeId: string,
  invoiceId: string
): Promise<FirebaseFirestore.DocumentSnapshot | null> {
  const salesCollection = storeRef(userId, storeId).collection('sales');

  // Nejprve zkusíme přímo Firestore document ID.
  const directDoc = await salesCollection.doc(invoiceId).get();
  if (directDoc.exists) {
    return directDoc;
  }

  // Jinak hledáme podle documentId (10místné ID dokladu).
  const byDocumentId = await salesCollection.where('documentId', '==', invoiceId).limit(1).get();
  if (!byDocumentId.empty) {
    return byDocumentId.docs[0];
  }

  return null;
}

export async function executeDeleteInvoice(userId: string, storeId: string, params: DeleteInvoiceParams) {
  const invoiceId = params.invoiceId?.trim();
  if (!invoiceId) {
    return {
      deleted: false,
      requiresConfirmation: false,
      error: 'invoiceId is required.',
      message: 'invoiceId is required.',
    };
  }

  const saleDoc = await findSaleDocRef(userId, storeId, invoiceId);
  if (!saleDoc) {
    return {
      deleted: false,
      requiresConfirmation: false,
      error: `Invoice "${invoiceId}" was not found.`,
      message: `Invoice "${invoiceId}" was not found.`,
    };
  }

  const data = saleDoc.data()!;

  // EET 2.0: doklad v EET (číslo z řady / eet) se nikdy nemaže, ani při vypnutém EET; se zapnutým EET jen testovací. Storno v historii.
  const storeSnap = await storeRef(userId, storeId).get();
  const removal = saleRemovalPolicy(storeSnap.data() as Pick<Store, 'eet'> | undefined, data);
  if (removal.action !== 'delete') {
    const reason = removal.reason ?? DELETE_BLOCKED_REASON;
    return {
      deleted: false,
      requiresConfirmation: false,
      error: reason,
      message: `${reason} Storno se dělá v Historii dokladů tlačítkem Stornovat; AI ho neprovádí.`,
    };
  }

  const items = (data.items ?? []) as Array<{ productId?: string; productName?: string; quantity?: number }>;
  const { sumUpTxCode } = extractSumUpInfo(data);

  const invoiceInfo = {
    id: saleDoc.id,
    documentId: (data.documentId as string | undefined) ?? null,
    createdAt: toIsoDate(data.createdAt) ?? 'Unknown time',
    totalAmount: (data.totalAmount as number) ?? 0,
    finalAmount: (data.finalAmount as number | undefined) ?? null,
    currency: (data.currency as string) ?? 'CZK',
    paymentMethod: (data.paymentMethod as string) ?? 'unknown',
    itemCount: items.length,
    isRefund: Boolean(data.isRefund),
    sumUpTxCode,
  };

  if (!params.confirmed) {
    const amount = invoiceInfo.finalAmount ?? invoiceInfo.totalAmount;
    return {
      deleted: false,
      requiresConfirmation: true,
      invoice: invoiceInfo,
      message: `I am about to permanently delete invoice ${invoiceInfo.documentId ?? invoiceInfo.id} (${invoiceInfo.createdAt}, ${amount} ${invoiceInfo.currency}, payment: ${invoiceInfo.paymentMethod}). This will also decrease the sold counts of the products on this document. This action cannot be undone. Do you confirm I should proceed?`,
    };
  }

  const productsCollection = storeRef(userId, storeId).collection('products');
  const batch = adminDb.batch();

  batch.delete(saleDoc.ref);
  if (data.loyalty) batch.set(adminDb.doc(loyaltyOutboxPath(userId, storeId, saleDoc.id)), outboxEntry('reverse', saleDoc.id, 'Doklad smazán'));

  for (const item of items) {
    if (!item.productId || typeof item.quantity !== 'number' || item.quantity === 0) continue;
    batch.set(
      productsCollection.doc(item.productId),
      { soldCount: FieldValue.increment(-item.quantity) },
      { merge: true }
    );
  }

  await batch.commit();
  if (data.loyalty) reverseLater(userId, storeId, saleDoc.id, 'Doklad smazán');

  return {
    deleted: true,
    requiresConfirmation: false,
    invoice: invoiceInfo,
    message: `Invoice ${invoiceInfo.documentId ?? invoiceInfo.id} was deleted successfully and product sold counts were adjusted.`,
  };
}

export async function fetchSavedClosure(
  userId: string,
  storeId: string,
  date: Date
): Promise<ClosureReport | null> {
  const dateKey = date.toISOString().slice(0, 10);
  const reportsSnapshot = await storeRef(userId, storeId).collection('reports').get();

  const matched = reportsSnapshot.docs.find((reportDoc) => {
    const data = reportDoc.data();
    const reportDate =
      (data.date as string | undefined) ??
      (data.periodDate as string | undefined) ??
      toIsoDate(data.createdAt)?.slice(0, 10);

    return reportDate === dateKey;
  });

  if (!matched) return null;

  const data = matched.data();
  return {
    date: dateKey,
    source: 'reports',
    totalSales: (data.totalSales as number) ?? 0,
    cashSales: (data.cashSales as number) ?? 0,
    cardSales: (data.cardSales as number) ?? 0,
    qrSales: (data.qrSales as number) ?? 0,
    customerCount: (data.customerCount as number) ?? 0,
    totalCosts: (data.totalCosts as number | undefined) ?? null,
    totalProfit: (data.totalProfit as number | undefined) ?? null,
    totalDiscounts: (data.totalDiscounts as number) ?? 0,
    totalTips: (data.totalTips as number) ?? 0,
  };
}

export async function computeClosureFromSales(
  userId: string,
  storeId: string,
  date: Date,
  includeTest = false
): Promise<ClosureReport> {
  const rangeStart = startOfDay(date);
  const rangeEnd = endOfDay(date);

  const [salesSnapshot, productsSnapshot] = await Promise.all([
    storeRef(userId, storeId)
      .collection('sales')
      .where('createdAt', '>=', Timestamp.fromDate(rangeStart))
      .where('createdAt', '<=', Timestamp.fromDate(rangeEnd))
      .get(),
    storeRef(userId, storeId).collection('products').get(),
  ]);

  const productMap = new Map(
    productsSnapshot.docs.map((productDoc) => [productDoc.id, productDoc.data()])
  );

  let totalSales = 0;
  let cashSales = 0;
  let cardSales = 0;
  let qrSales = 0;
  let totalCosts = 0;
  let totalDiscounts = 0;
  let totalTips = 0;

  const allSales = salesSnapshot.docs.map((saleDoc) => saleDoc.data());
  const countedSales = filterSales(allSales, includeTest);

  for (const sale of countedSales) {
    const amount = saleAmountInCzk(sale);
    totalSales += amount;
    totalDiscounts += (sale.discountAmount as number) ?? 0;
    totalTips += (sale.tipAmount as number) ?? 0;

    if (sale.paymentMethod === 'cash') cashSales += amount;
    if (sale.paymentMethod === 'card') cardSales += amount;
    if (sale.paymentMethod === 'qr') qrSales += amount;

    for (const item of (sale.items ?? []) as Array<{ productId?: string; quantity?: number; cost?: number | null }>) {
      const product = item.productId ? productMap.get(item.productId) : undefined;
      // Přednostně použij nákupní cenu zafixovanou v prodeji, jinak aktuální katalog.
      const cost = typeof item.cost === 'number' ? item.cost : product?.cost;
      if (typeof cost === 'number') {
        totalCosts += cost * (item.quantity ?? 0);
      }
    }
  }

  return {
    date: rangeStart.toISOString().slice(0, 10),
    source: 'computed',
    totalSales,
    cashSales,
    cardSales,
    qrSales,
    customerCount: countedSales.length,
    totalCosts,
    totalProfit: totalSales - totalCosts,
    totalDiscounts,
    totalTips,
    testSales: summarizeTestSales(allSales),
    includesTestSales: includeTest,
  };
}

export async function fetchClosure(
  userId: string,
  storeId: string,
  date?: string,
  includeTest = false
): Promise<{ closure: ClosureReport | null; error?: string }> {
  const parsedDate = parseRequestedDate(date);
  if (!parsedDate) {
    return { closure: null, error: 'Invalid date format. Use YYYY-MM-DD or D.M.YYYY.' };
  }

  // Uložené reporty o testovacích prodejích nevědí; s includeTest se počítá z prodejů.
  if (!includeTest) {
    const saved = await fetchSavedClosure(userId, storeId, parsedDate);
    if (saved) {
      return { closure: saved };
    }
  }

  const computed = await computeClosureFromSales(userId, storeId, parsedDate, includeTest);
  return { closure: computed };
}

export type ClosureScope = 'daily' | 'period' | 'total';

export type SendClosureParams = {
  type: ClosureScope;
  date?: string;
  startDate?: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  eventName: string;
  confirmed?: boolean;
  includeTest?: boolean;
};

export type ClosureSummaryPreview = {
  eventName: string;
  period: string;
  startDate: string;
  endDate: string;
  totalSales: number;
  customerCount: number;
  cashSales: number;
  cardSales: number;
  qrSales: number;
  totalProfit: number;
  includesTestSales?: boolean;
  testSalesCount?: number;
  testSalesAmount?: number;
};

export const EVENT_NAME_REQUIRED_MESSAGE =
  'Please provide the name of the event/location for this closure.';

export function todayUtcPlus2DateString(): string {
  const shifted = new Date(Date.now() + 2 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${padTimePart(shifted.getUTCMonth() + 1)}-${padTimePart(shifted.getUTCDate())}`;
}

export function formatDisplayDate(date: Date): string {
  return format(date, 'd.M.yyyy', { locale: cs });
}

export function formatDisplayDateTime(date: Date, boundary: 'start' | 'end'): string {
  const time = format(date, 'HH:mm', { locale: cs });
  const prefix = boundary === 'start' ? 'od' : 'do';
  return `${formatDisplayDate(date)} ${prefix} ${time}`;
}

export async function fetchUserEmail(userId: string): Promise<string | null> {
  const userDoc = await adminDb.collection('users').doc(userId).get();
  if (!userDoc.exists) return null;
  return (userDoc.data()?.email as string | undefined) ?? null;
}

export async function fetchStoreName(userId: string, storeId: string): Promise<string> {
  const storeDoc = await storeRef(userId, storeId).get();
  return (storeDoc.data()?.name as string | undefined) ?? 'Neznámá prodejna';
}

export async function fetchProductsForReport(userId: string, storeId: string) {
  const productsSnapshot = await storeRef(userId, storeId).collection('products').get();
  return productsSnapshot.docs.map((productDoc) => ({
    id: productDoc.id,
    cost: productDoc.data().cost as number | undefined,
  }));
}

export async function fetchSalesForClosurePeriod(
  userId: string,
  storeId: string,
  type: ClosureScope,
  date?: string,
  startDate?: string,
  endDate?: string,
  startTime?: string,
  endTime?: string
): Promise<{
  sales: FirebaseFirestore.DocumentData[];
  period: string;
  startDate: string;
  endDate: string;
  error?: string;
}> {
  const storeDoc = await storeRef(userId, storeId).get();
  const storeCreatedAt = normalizeCreatedAt(storeDoc.data()?.createdAt) ?? new Date();

  if (type === 'daily') {
    const day = date ?? todayUtcPlus2DateString();
    const dayRange = getUtcPlus2DayRange(day);
    if (!dayRange) {
      return {
        sales: [],
        period: 'Denní',
        startDate: '',
        endDate: '',
        error: 'Invalid date format. Use YYYY-MM-DD.',
      };
    }

    const salesSnapshot = await storeRef(userId, storeId)
      .collection('sales')
      .where('createdAt', '>=', Timestamp.fromDate(dayRange.start))
      .where('createdAt', '<=', Timestamp.fromDate(dayRange.end))
      .get();

    const label = formatDisplayDate(dayRange.start);
    return {
      sales: salesSnapshot.docs.map((doc) => doc.data()),
      period: 'Denní',
      startDate: label,
      endDate: label,
    };
  }

  if (type === 'period') {
    if (!startDate || !endDate) {
      return {
        sales: [],
        period: 'Vlastní období',
        startDate: '',
        endDate: '',
        error: 'For period closures, both startDate and endDate are required (YYYY-MM-DD).',
      };
    }

    const rangeStart = startTime
      ? parseDateAndTimeUtcPlus2(startDate, startTime)
      : getUtcPlus2DayRange(startDate)?.start;
    const rangeEnd = endTime
      ? parseDateAndTimeUtcPlus2(endDate, endTime)
      : getUtcPlus2DayRange(endDate)?.end;
    if (!rangeStart || !rangeEnd) {
      return {
        sales: [],
        period: 'Vlastní období',
        startDate: '',
        endDate: '',
        error: 'Invalid startDate, endDate, startTime or endTime. Use YYYY-MM-DD and HH:mm.',
      };
    }

    if (rangeStart.getTime() > rangeEnd.getTime()) {
      return {
        sales: [],
        period: 'Vlastní období',
        startDate: '',
        endDate: '',
        error: 'startDate/startTime must be before or equal to endDate/endTime.',
      };
    }

    const salesSnapshot = await storeRef(userId, storeId)
      .collection('sales')
      .where('createdAt', '>=', Timestamp.fromDate(rangeStart))
      .where('createdAt', '<=', Timestamp.fromDate(rangeEnd))
      .get();

    return {
      sales: salesSnapshot.docs.map((doc) => doc.data()),
      period: 'Vlastní období',
      startDate: formatDisplayDateTime(rangeStart, 'start'),
      endDate: formatDisplayDateTime(rangeEnd, 'end'),
    };
  }

  const salesSnapshot = await storeRef(userId, storeId)
    .collection('sales')
    .orderBy('createdAt', 'desc')
    .get();

  return {
    sales: salesSnapshot.docs.map((doc) => doc.data()),
    period: 'Celková',
    startDate: formatDisplayDate(storeCreatedAt),
    endDate: formatDisplayDate(new Date()),
  };
}

export function computeClosureTotals(
  sales: FirebaseFirestore.DocumentData[],
  products: Array<{ id: string; cost?: number }>
) {
  const productMap = new Map(products.map((product) => [product.id, product]));

  let totalSales = 0;
  let salesInCZK = 0;
  let salesInEUR = 0;
  let cashSales = 0;
  let cardSales = 0;
  let qrSales = 0;
  let totalCosts = 0;
  let totalDiscounts = 0;
  let totalTips = 0;

  for (const sale of sales) {
    const totalAmount = (sale.totalAmount as number) ?? 0;
    const currency = sale.currency as string | undefined;
    const eurRate = sale.eurRate as number | undefined;

    if (currency === 'EUR' && typeof eurRate === 'number') {
      totalSales += totalAmount * eurRate;
      if (sale.paidAmount && sale.paidCurrency === 'EUR') {
        const returnedEur =
          sale.changeAmountEUR && (sale.changeAmountEUR as number) > 0
            ? (sale.changeAmountEUR as number)
            : 0;
        salesInEUR += (sale.paidAmount as number) - returnedEur;
      } else {
        salesInEUR += totalAmount;
      }
    } else {
      totalSales += totalAmount;
      salesInCZK += totalAmount;
    }

    const amountInCzk =
      currency === 'EUR' && typeof eurRate === 'number' ? totalAmount * eurRate : totalAmount;

    if (sale.paymentMethod === 'cash') cashSales += amountInCzk;
    if (sale.paymentMethod === 'card') cardSales += amountInCzk;
    if (sale.paymentMethod === 'qr') qrSales += amountInCzk;

    totalDiscounts += (sale.discountAmount as number) ?? 0;
    totalTips += saleTipInCzk({
      tipAmount: sale.tipAmount as number | undefined,
      currency: (sale.currency as 'CZK' | 'EUR') ?? 'CZK',
      eurRate,
    });

    for (const item of (sale.items ?? []) as Array<{ productId?: string; quantity?: number; cost?: number | null }>) {
      const product = item.productId ? productMap.get(item.productId) : undefined;
      // Přednostně nákupní cena zafixovaná v prodeji, jinak aktuální katalog.
      const cost = typeof item.cost === 'number' ? item.cost : product?.cost;
      if (typeof cost === 'number') {
        totalCosts += cost * (item.quantity ?? 0);
      }
    }
  }

  const salesWithDiscount = sales.filter(
    (sale) => (sale.discount || sale.loyalty) && (sale.discountAmount as number) > 0
  ).length;

  return {
    totalSales,
    salesInCZK,
    salesInEUR,
    cashSales,
    cardSales,
    qrSales,
    customerCount: sales.length,
    totalCosts,
    totalProfit: totalSales - totalCosts,
    totalDiscounts,
    salesWithDiscount,
    totalTips,
  };
}

export async function sendClosureReportEmail(
  to: string,
  reportData: ReturnType<typeof buildEmailReportData>,
  eventName: string
) {
  const emailContent = generateEmailContent(reportData, eventName);
  const emailSubject = `${reportData.period} uzávěrka - ${eventName} - ${reportData.storeName}`;

  const smtp = getSmtpConfig();
  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: true,
    pool: true,
    maxConnections: 1,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
    tls: {
      rejectUnauthorized: true,
    },
  });

  await transporter.sendMail({
    from: smtp.from,
    to,
    subject: emailSubject,
    ...withLegalEmailFooter({ html: emailContent.html, text: emailContent.text }),
  });
}

export async function executeSendClosure(
  userId: string,
  storeId: string,
  params: SendClosureParams
) {
  const eventName = params.eventName?.trim();
  if (!eventName) {
    return {
      sent: false,
      requiresConfirmation: false,
      requiresEventName: true,
      message: EVENT_NAME_REQUIRED_MESSAGE,
    };
  }

  const periodData = await fetchSalesForClosurePeriod(
    userId,
    storeId,
    params.type,
    params.date,
    params.startDate,
    params.endDate,
    params.startTime,
    params.endTime
  );

  if (periodData.error) {
    return {
      sent: false,
      requiresConfirmation: false,
      error: periodData.error,
      message: periodData.error,
    };
  }

  const includeTest = params.includeTest === true;
  const testSummary = summarizeTestSales(periodData.sales);
  const closureSales = filterSales(periodData.sales, includeTest);
  const testInfo = {
    includesTestSales: includeTest,
    testSalesCount: testSummary.count,
    testSalesAmount: testSummary.amount,
  };

  if (closureSales.length === 0) {
    return {
      sent: false,
      requiresConfirmation: false,
      message: 'No sales found for the selected closure period.',
      summary: {
        eventName,
        period: periodData.period,
        startDate: periodData.startDate,
        endDate: periodData.endDate,
        totalSales: 0,
        customerCount: 0,
        cashSales: 0,
        cardSales: 0,
        qrSales: 0,
        totalProfit: 0,
        ...testInfo,
      } satisfies ClosureSummaryPreview,
    };
  }

  const [storeName, products, userEmail] = await Promise.all([
    fetchStoreName(userId, storeId),
    fetchProductsForReport(userId, storeId),
    fetchUserEmail(userId),
  ]);

  const totals = computeClosureTotals(closureSales, products);
  const summary: ClosureSummaryPreview = {
    eventName,
    period: periodData.period,
    startDate: periodData.startDate,
    endDate: periodData.endDate,
    totalSales: totals.totalSales,
    customerCount: totals.customerCount,
    cashSales: totals.cashSales,
    cardSales: totals.cardSales,
    qrSales: totals.qrSales,
    totalProfit: totals.totalProfit,
    ...testInfo,
  };

  const testNote = testSummary.count === 0
    ? ''
    : includeTest
      ? ` This total INCLUDES ${testSummary.count} test sales worth ${testSummary.amount.toLocaleString('cs-CZ')} CZK.`
      : ` ${testSummary.count} test sales worth ${testSummary.amount.toLocaleString('cs-CZ')} CZK are excluded.`;
  const previewMessage = `Closure preview for "${eventName}" (${summary.period}, ${summary.startDate}${summary.startDate !== summary.endDate ? ` - ${summary.endDate}` : ''}): total ${summary.totalSales.toLocaleString('cs-CZ')} CZK across ${summary.customerCount} transactions.${testNote} Ask the user to confirm before sending.`;

  if (!params.confirmed) {
    return {
      sent: false,
      requiresConfirmation: true,
      summary,
      message: previewMessage,
    };
  }

  if (!userEmail) {
    return {
      sent: false,
      requiresConfirmation: false,
      summary,
      error: 'User email not found. Cannot send closure report.',
      message: 'User email not found. Cannot send closure report.',
    };
  }

  const emailPayload = buildEmailReportData(
    {
      storeName,
      period: periodData.period,
      startDate: periodData.startDate,
      endDate: periodData.endDate,
    },
    totals,
    closureSales as Array<{
      items?: Array<{
        productId: string;
        productName: string;
        quantity: number;
        price: number;
        cost?: number | null;
      }>;
      paymentMethod: string;
    }>,
    products,
    { includeTest }
  );

  await sendClosureReportEmail(userEmail, emailPayload, eventName);

  return {
    sent: true,
    requiresConfirmation: false,
    summary,
    recipient: userEmail,
    message: `Closure report sent to ${userEmail} for "${eventName}". Total ${summary.totalSales.toLocaleString('cs-CZ')} CZK, ${summary.customerCount} transactions.`,
  };
}
