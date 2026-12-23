import 'server-only';
import { z, ZodError } from 'zod';
import { zodSchema } from 'ai';
import { Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { filterSales, isTestSale, summarizeTestSales } from '@/lib/testSales';
import {
  computeClosureTotals,
  executeAddExtra,
  executeCreateProduct,
  executeDeleteInvoice,
  executeSendClosure,
  executeTogglePinnedItem,
  executeUpdateProduct,
  executeUpdateSettings,
  extractSumUpInfo,
  fetchClosure,
  fetchInvoiceByDetails,
  fetchInvoices,
  fetchProductCost,
  fetchProductsCatalog,
  fetchProductsForReport,
  fetchTopProductsFromCatalog,
  fetchTopProductsFromSales,
  getUtcPlus2DayRange,
  normalizeCreatedAt,
  saleAmountInCzk,
  storeRef,
  toIsoDate,
} from '@/lib/posTools';
import { HttpError } from '@/lib/eet/db';
import { confirmed, date, defineTool, resolveStore, storeId, ToolError, ToolOutput, type McpContext, type ResolvedStore, type ToolDef } from '@/lib/mcp/base';
import { LOYALTY_TOOLS } from '@/lib/mcp/loyaltyTools';
import { ConfigError } from '@/lib/loyalty/server/programs';

/*
 * Nástroje MCP serveru Účtárny. Klíč může mít přístup k více účtům, proto každý
 * nástroj nad prodejnou bere `storeId` a účet (uid) dohledáme mezi účty klíče –
 * k prodejně mimo tyto účty se nástroj nedostane.
 */

type StoreInfo = {
  storeId: string;
  name: string;
  type: string | null;
  accountEmail: string | null;
  companyName: string | null;
  ico: string | null;
  eetEnabled: boolean;
  testMode: boolean;
  createdAt: string | null;
};

const TZ = 'Europe/Prague';
const MAX_SALES_SCAN = 50_000;

async function listStores(ctx: McpContext): Promise<Array<StoreInfo & { uid: string }>> {
  const users = await adminAuth.getUsers(ctx.uids.map((uid) => ({ uid })));
  const emails = new Map(users.users.map((u) => [u.uid, u.email ?? null]));

  const perUser = await Promise.all(
    ctx.uids.map(async (uid) => {
      const snap = await adminDb.collection('users').doc(uid).collection('stores').get();
      return snap.docs.map((doc) => {
        const d = doc.data();
        return {
          uid,
          storeId: doc.id,
          name: (d.name as string) ?? 'Bez názvu',
          type: (d.type as string) ?? null,
          accountEmail: emails.get(uid) ?? null,
          companyName: (d.companyName as string) ?? null,
          ico: (d.ico as string) ?? null,
          eetEnabled: d.eet?.enabled === true,
          testMode: d.testMode === true,
          createdAt: toIsoDate(d.createdAt),
        };
      });
    })
  );
  return perUser.flat();
}

async function resolveStores(ctx: McpContext, storeIds?: string[]): Promise<Array<StoreInfo & { uid: string }>> {
  const all = await listStores(ctx);
  if (!storeIds || storeIds.length === 0) return all;
  const wanted = new Set(storeIds);
  const found = all.filter((s) => wanted.has(s.storeId));
  const missing = storeIds.filter((id) => !found.some((s) => s.storeId === id));
  if (missing.length > 0) throw new ToolError(`Prodejny ${missing.join(', ')} nejsou dostupné. Použijte list_stores.`);
  return found;
}

/** Rozsah from/to (YYYY-MM-DD, celé dny v čase prodejny). Bez from = od začátku, bez to = do teď. */
function parseRange(from?: string, to?: string): { start: Date | null; end: Date | null } {
  const start = from ? getUtcPlus2DayRange(from)?.start : null;
  const end = to ? getUtcPlus2DayRange(to)?.end : null;
  if (from && !start) throw new ToolError('Neplatné datum from, použijte YYYY-MM-DD.');
  if (to && !end) throw new ToolError('Neplatné datum to, použijte YYYY-MM-DD.');
  if (start && end && start > end) throw new ToolError('from musí být před to.');
  return { start: start ?? null, end: end ?? null };
}

function salesQuery(store: ResolvedStore, start: Date | null, end: Date | null) {
  let q: FirebaseFirestore.Query = storeRef(store.uid, store.storeId).collection('sales');
  if (start) q = q.where('createdAt', '>=', Timestamp.fromDate(start));
  if (end) q = q.where('createdAt', '<=', Timestamp.fromDate(end));
  return q.orderBy('createdAt', 'desc');
}

function mapSale(doc: FirebaseFirestore.QueryDocumentSnapshot) {
  const d = doc.data();
  const { sumUpTxCode, sumUpStatus } = extractSumUpInfo(d);
  return {
    id: doc.id,
    documentId: (d.documentId as string) ?? null,
    receiptNo: (d.receiptNo as string) ?? null,
    createdAt: normalizeCreatedAt(d.createdAt)?.toISOString() ?? null,
    totalAmount: (d.totalAmount as number) ?? 0,
    amountCzk: saleAmountInCzk(d),
    currency: (d.currency as string) ?? 'CZK',
    paymentMethod: (d.paymentMethod as string) ?? 'unknown',
    discountAmount: (d.discountAmount as number) ?? 0,
    tipAmount: (d.tipAmount as number) ?? 0,
    isTest: isTestSale(d),
    isRefund: Boolean(d.isRefund),
    storno: d.storno ?? d.stornoOf ?? null,
    customerName: (d.customerName as string) ?? null,
    loyalty: d.loyalty ? { card: (d.loyalty.label as string) ?? null, discountTotal: (d.loyalty.discountTotal as number) ?? 0, discounts: ((d.loyalty.discounts ?? []) as Array<{ name: string; amount: number }>).map((x) => ({ name: x.name, amount: x.amount })) } : null,
    eetStatus: (d.eet?.status as string) ?? null,
    sumUpTxCode,
    sumUpStatus,
    items: ((d.items ?? []) as Array<Record<string, unknown>>).map((i) => ({
      productId: (i.productId as string) ?? null,
      productName: (i.productName as string) ?? (i.name as string) ?? null,
      quantity: (i.quantity as number) ?? 0,
      price: (i.price as number) ?? 0,
      cost: typeof i.cost === 'number' ? i.cost : null,
      extras: i.extras ?? i.selectedExtras ?? undefined,
    })),
  };
}

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false });
const weekdayFmt = new Intl.DateTimeFormat('cs-CZ', { timeZone: TZ, weekday: 'long' });

function isoWeekKey(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dow);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

type GroupBy = 'none' | 'day' | 'week' | 'month' | 'hour' | 'weekday' | 'paymentMethod' | 'product' | 'store';

function groupKeys(sale: FirebaseFirestore.DocumentData, groupBy: GroupBy, storeName: string): string[] {
  const at = normalizeCreatedAt(sale.createdAt);
  switch (groupBy) {
    case 'day':
      return [at ? dayFmt.format(at) : 'neznámé'];
    case 'week':
      return [at ? isoWeekKey(dayFmt.format(at)) : 'neznámé'];
    case 'month':
      return [at ? dayFmt.format(at).slice(0, 7) : 'neznámé'];
    case 'hour':
      return [at ? `${hourFmt.format(at)}:00` : 'neznámé'];
    case 'weekday':
      return [at ? weekdayFmt.format(at) : 'neznámé'];
    case 'paymentMethod':
      return [(sale.paymentMethod as string) ?? 'unknown'];
    case 'store':
      return [storeName];
    default:
      return ['celkem'];
  }
}

async function salesStats(
  ctx: McpContext,
  args: { storeIds?: string[]; from?: string; to?: string; groupBy: GroupBy; includeTest: boolean; limitGroups: number }
) {
  const stores = await resolveStores(ctx, args.storeIds);
  const { start, end } = parseRange(args.from, args.to);

  type Bucket = { key: string; revenueCzk: number; transactions: number; costCzk: number; quantity?: number };
  const buckets = new Map<string, Bucket>();
  const allSales: FirebaseFirestore.DocumentData[] = [];
  const allProducts: Array<{ id: string; cost?: number }> = [];
  let scanned = 0;
  let truncated = false;

  for (const store of stores) {
    const [snap, products] = await Promise.all([
      salesQuery(store, start, end).limit(MAX_SALES_SCAN - scanned).get(),
      fetchProductsForReport(store.uid, store.storeId),
    ]);
    scanned += snap.size;
    if (scanned >= MAX_SALES_SCAN) truncated = true;
    const productCost = new Map(products.map((p) => [p.id, p.cost]));
    allProducts.push(...products);

    const sales = snap.docs.map((d) => d.data());
    allSales.push(...sales);
    for (const sale of filterSales(sales, args.includeTest)) {
      const items = (sale.items ?? []) as Array<{ productId?: string; productName?: string; quantity?: number; price?: number; cost?: number | null }>;
      const rate = sale.currency === 'EUR' && typeof sale.eurRate === 'number' ? sale.eurRate : 1;

      if (args.groupBy === 'product') {
        for (const item of items) {
          const key = item.productName ?? item.productId ?? 'neznámý produkt';
          const b = buckets.get(key) ?? { key, revenueCzk: 0, transactions: 0, costCzk: 0, quantity: 0 };
          const qty = item.quantity ?? 0;
          const cost = typeof item.cost === 'number' ? item.cost : item.productId ? productCost.get(item.productId) : undefined;
          b.revenueCzk += (item.price ?? 0) * qty * rate;
          b.quantity = (b.quantity ?? 0) + qty;
          b.transactions += 1;
          if (typeof cost === 'number') b.costCzk += cost * qty;
          buckets.set(key, b);
        }
        continue;
      }

      for (const key of groupKeys(sale, args.groupBy, store.name)) {
        const b = buckets.get(key) ?? { key, revenueCzk: 0, transactions: 0, costCzk: 0 };
        b.revenueCzk += saleAmountInCzk(sale);
        b.transactions += 1;
        for (const item of items) {
          const cost = typeof item.cost === 'number' ? item.cost : item.productId ? productCost.get(item.productId) : undefined;
          if (typeof cost === 'number') b.costCzk += cost * (item.quantity ?? 0);
        }
        buckets.set(key, b);
      }
    }
    if (truncated) break;
  }

  const counted = filterSales(allSales, args.includeTest);
  const totals = computeClosureTotals(counted, allProducts);
  const round = (n: number) => Math.round(n * 100) / 100;
  let groups = [...buckets.values()].map((b) => ({
    ...b,
    revenueCzk: round(b.revenueCzk),
    costCzk: round(b.costCzk),
    profitCzk: round(b.revenueCzk - b.costCzk),
    averageTicketCzk: args.groupBy === 'product' ? undefined : b.transactions ? round(b.revenueCzk / b.transactions) : 0,
  }));
  if (args.groupBy === 'product') groups.sort((a, b) => b.revenueCzk - a.revenueCzk);
  else groups.sort((a, b) => a.key.localeCompare(b.key));
  const groupCount = groups.length;
  groups = groups.slice(0, args.limitGroups);

  return {
    stores: stores.map((s) => ({ storeId: s.storeId, name: s.name, accountEmail: s.accountEmail })),
    from: args.from ?? null,
    to: args.to ?? null,
    groupBy: args.groupBy,
    totals: {
      revenueCzk: round(totals.totalSales),
      transactions: totals.customerCount,
      averageTicketCzk: totals.customerCount ? round(totals.totalSales / totals.customerCount) : 0,
      cashCzk: round(totals.cashSales),
      cardCzk: round(totals.cardSales),
      qrCzk: round(totals.qrSales),
      eurCashReceived: round(totals.salesInEUR),
      costCzk: round(totals.totalCosts),
      profitCzk: round(totals.totalProfit),
      discountsCzk: round(totals.totalDiscounts),
      tipsCzk: round(totals.totalTips),
    },
    testSales: { ...summarizeTestSales(allSales), included: args.includeTest },
    groups,
    groupCount,
    truncated,
    note: truncated ? `Započítáno prvních ${MAX_SALES_SCAN} dokladů, zužte období.` : undefined,
  };
}

function plain(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

// ---------------------------------------------------------------------------

const includeTest = z
  .boolean()
  .default(false)
  .describe('Zahrnout testovací prodeje (isTest). Výchozí false – nejsou to skutečné tržby.');
export const TOOLS = [
  defineTool({
    name: 'list_stores',
    title: 'Seznam účtů a prodejen',
    description:
      'Vypíše všechny prodejny ve všech účtech Účtárny, ke kterým má tento MCP klíč přístup (s e-mailem účtu). Začněte tímto nástrojem – storeId z výsledku používají ostatní nástroje.',
    schema: z.object({}),
    readOnly: true,
    run: async (ctx) => {
      const stores = await listStores(ctx);
      return { accounts: [...new Set(stores.map((s) => s.accountEmail))].length || ctx.uids.length, stores: stores.map(({ uid: _uid, ...s }) => s) };
    },
  }),
  defineTool({
    name: 'get_store_settings',
    title: 'Nastavení prodejny',
    description: 'Vrátí kompletní nastavení prodejny (firma, IČO, DIČ, DPH, IBAN, kurz EUR, SumUp, spropitné, testovací režim, EET bez tajných údajů, design).',
    schema: z.object({ storeId }),
    readOnly: true,
    run: async (ctx, { storeId }) => {
      const s = await resolveStore(ctx, storeId);
      const snap = await storeRef(s.uid, s.storeId).get();
      return { storeId, settings: plain(snap.data()) };
    },
  }),
  defineTool({
    name: 'get_sales',
    title: 'Historie prodejů',
    description:
      'Vrátí doklady (prodeje) prodejny včetně položek za libovolné historické období, od nejnovějších. Pro velká období stránkujte přes cursor (nextCursor z předchozí odpovědi).',
    schema: z.object({
      storeId,
      from: date('Od data YYYY-MM-DD (včetně). Bez = od začátku.').optional(),
      to: date('Do data YYYY-MM-DD (včetně). Bez = do teď.').optional(),
      paymentMethod: z.enum(['cash', 'card', 'qr']).optional().describe('Jen doklady s daným způsobem platby'),
      includeTest,
      limit: z.number().int().min(1).max(500).default(100).describe('Počet dokladů na stránku (max 500)'),
      cursor: z.string().optional().describe('nextCursor z předchozí stránky'),
    }),
    readOnly: true,
    run: async (ctx, args) => {
      const s = await resolveStore(ctx, args.storeId);
      const { start, end } = parseRange(args.from, args.to);
      let q = salesQuery(s, start, end);
      if (args.cursor) {
        const after = await storeRef(s.uid, s.storeId).collection('sales').doc(args.cursor).get();
        if (!after.exists) throw new ToolError('Neplatný cursor.');
        q = q.startAfter(after);
      }
      // Filtry (test, platba) v paměti, ať nepotřebujeme složené indexy.
      const out: ReturnType<typeof mapSale>[] = [];
      let lastId: string | null = null;
      let exhausted = false;
      while (out.length < args.limit) {
        const page = await q.limit(Math.max(args.limit * 2, 100)).get();
        if (page.empty) {
          exhausted = true;
          break;
        }
        for (const doc of page.docs) {
          lastId = doc.id;
          const sale = mapSale(doc);
          if (!args.includeTest && sale.isTest) continue;
          if (args.paymentMethod && sale.paymentMethod !== args.paymentMethod) continue;
          out.push(sale);
          if (out.length >= args.limit) break;
        }
        if (out.length >= args.limit) break;
        q = q.startAfter(page.docs[page.docs.length - 1]);
        if (page.size < Math.max(args.limit * 2, 100)) {
          exhausted = true;
          break;
        }
      }
      return { storeId: args.storeId, count: out.length, sales: out, nextCursor: exhausted ? null : lastId };
    },
  }),
  defineTool({
    name: 'get_sales_stats',
    title: 'Statistiky prodejů',
    description:
      'Souhrnné statistiky tržeb (obrat, počet dokladů, průměrná účtenka, hotovost/karta/QR, náklady, zisk, slevy, spropitné) za období, pro jednu, více nebo všechny prodejny napříč účty. groupBy rozpadne výsledek po dnech, týdnech, měsících, hodinách, dnech v týdnu, způsobu platby, produktech nebo prodejnách.',
    schema: z.object({
      storeIds: z.array(z.string()).optional().describe('ID prodejen; bez = všechny prodejny ve všech účtech klíče'),
      from: date('Od data YYYY-MM-DD').optional(),
      to: date('Do data YYYY-MM-DD').optional(),
      groupBy: z
        .enum(['none', 'day', 'week', 'month', 'hour', 'weekday', 'paymentMethod', 'product', 'store'])
        .default('none'),
      includeTest,
      limitGroups: z.number().int().min(1).max(1000).default(200).describe('Max. počet skupin ve výsledku'),
    }),
    readOnly: true,
    run: salesStats,
  }),
  defineTool({
    name: 'get_top_products',
    title: 'Nejprodávanější produkty',
    description: 'Nejprodávanější produkty prodejny podle prodaného množství (za celou historii). Pro konkrétní období použijte get_sales_stats s groupBy=product.',
    schema: z.object({ storeId, limit: z.number().int().min(1).max(100).default(10), includeTest }),
    readOnly: true,
    run: async (ctx, { storeId, limit, includeTest }) => {
      const s = await resolveStore(ctx, storeId);
      const fromSales = await fetchTopProductsFromSales(s.uid, s.storeId, limit, includeTest);
      if (fromSales.length > 0) return { products: fromSales, source: 'sales' };
      return { products: await fetchTopProductsFromCatalog(s.uid, s.storeId, limit), source: 'products' };
    },
  }),
  defineTool({
    name: 'get_products',
    title: 'Katalog produktů',
    description: 'Celý katalog produktů a doplňků (extras) prodejny s cenami, kategoriemi, skladem a počtem prodaných kusů.',
    schema: z.object({ storeId }),
    readOnly: true,
    run: async (ctx, { storeId }) => {
      const s = await resolveStore(ctx, storeId);
      const products = await fetchProductsCatalog(s.uid, s.storeId);
      return { count: products.length, products };
    },
  }),
  defineTool({
    name: 'get_product_cost',
    title: 'Nákupní cena produktu',
    description: 'Nákupní cena (nákupka) a prodejní cena produktů podle názvu (i částečná shoda).',
    schema: z.object({ storeId, productName: z.string() }),
    readOnly: true,
    run: async (ctx, { storeId, productName }) => {
      const s = await resolveStore(ctx, storeId);
      return fetchProductCost(s.uid, s.storeId, productName);
    },
  }),
  defineTool({
    name: 'get_recent_invoices',
    title: 'Poslední doklady',
    description: 'Nejnovější doklady prodejny (bez položek). Pro historii a položky použijte get_sales.',
    schema: z.object({ storeId, limit: z.number().int().min(1).max(100).default(20), paymentMethod: z.enum(['cash', 'card', 'qr']).optional() }),
    readOnly: true,
    run: async (ctx, { storeId, limit, paymentMethod }) => {
      const s = await resolveStore(ctx, storeId);
      const invoices = await fetchInvoices(s.uid, s.storeId, limit, paymentMethod);
      return { count: invoices.length, invoices };
    },
  }),
  defineTool({
    name: 'find_invoice',
    title: 'Najít doklad podle času',
    description: 'Najde doklady v okně ±2 minuty kolem zadaného data a času (čas prodejny).',
    schema: z.object({ storeId, date: date('Datum YYYY-MM-DD'), time: z.string().regex(/^\d{1,2}:\d{2}$/).describe('Čas HH:MM') }),
    readOnly: true,
    run: async (ctx, { storeId, date, time }) => {
      const s = await resolveStore(ctx, storeId);
      return fetchInvoiceByDetails(s.uid, s.storeId, date, time);
    },
  }),
  defineTool({
    name: 'get_closure',
    title: 'Denní uzávěrka',
    description: 'Uzávěrka prodejny za den (uložená, jinak spočítaná z prodejů).',
    schema: z.object({ storeId, date: date('Datum YYYY-MM-DD, výchozí dnes').optional(), includeTest }),
    readOnly: true,
    run: async (ctx, { storeId, date, includeTest }) => {
      const s = await resolveStore(ctx, storeId);
      return fetchClosure(s.uid, s.storeId, date, includeTest);
    },
  }),
  defineTool({
    name: 'send_closure',
    title: 'Odeslat uzávěrku e-mailem',
    description:
      'Připraví a odešle uzávěrku (denní, za období nebo celkovou) e-mailem na adresu účtu, kterému prodejna patří. Nejdřív zavolejte s confirmed=false (náhled), po souhlasu uživatele s confirmed=true.',
    schema: z.object({
      storeId,
      type: z.enum(['daily', 'period', 'total']),
      date: date("Pro 'daily', výchozí dnes").optional(),
      startDate: date("Pro 'period'").optional(),
      endDate: date("Pro 'period'").optional(),
      startTime: z.string().optional().describe("Pro 'period', HH:mm, výchozí 00:00"),
      endTime: z.string().optional().describe("Pro 'period', HH:mm, výchozí 23:59"),
      eventName: z.string().describe('Název akce / místa pro uzávěrku'),
      includeTest,
      confirmed,
    }),
    run: async (ctx, { storeId, ...params }) => {
      const s = await resolveStore(ctx, storeId);
      return executeSendClosure(s.uid, s.storeId, params);
    },
  }),
  defineTool({
    name: 'update_product',
    title: 'Upravit produkt',
    description: 'Změní název, prodejní cenu nebo nákupní cenu produktu. confirmed=false = náhled.',
    schema: z.object({
      storeId,
      productId: z.string(),
      updates: z.object({
        name: z.string().optional(),
        price: z.number().nonnegative().optional(),
        cost: z.number().nonnegative().optional(),
      }),
      confirmed,
    }),
    run: async (ctx, { storeId, ...params }) => {
      const s = await resolveStore(ctx, storeId);
      return executeUpdateProduct(s.uid, s.storeId, params);
    },
  }),
  defineTool({
    name: 'create_product',
    title: 'Přidat produkt',
    description: 'Přidá nový produkt do katalogu. confirmed=false = náhled.',
    schema: z.object({
      storeId,
      name: z.string(),
      price: z.number().nonnegative(),
      cost: z.number().nonnegative(),
      category: z.string().optional(),
      confirmed,
    }),
    run: async (ctx, { storeId, ...params }) => {
      const s = await resolveStore(ctx, storeId);
      return executeCreateProduct(s.uid, s.storeId, params);
    },
  }),
  defineTool({
    name: 'add_extra',
    title: 'Přidat doplněk',
    description: 'Přidá doplněk/modifikátor (např. ovesné mléko, sirup). confirmed=false = náhled.',
    schema: z.object({ storeId, name: z.string(), price: z.number().nonnegative(), category: z.string(), confirmed }),
    run: async (ctx, { storeId, ...params }) => {
      const s = await resolveStore(ctx, storeId);
      return executeAddExtra(s.uid, s.storeId, params);
    },
  }),
  defineTool({
    name: 'toggle_pinned_product',
    title: 'Připnout / odepnout produkt',
    description: 'Připne nebo odepne produkt v rychlé mřížce pokladny. confirmed=false = náhled.',
    schema: z.object({ storeId, productId: z.string(), confirmed }),
    run: async (ctx, { storeId, ...params }) => {
      const s = await resolveStore(ctx, storeId);
      return executeTogglePinnedItem(s.uid, s.storeId, params);
    },
  }),
  defineTool({
    name: 'update_settings',
    title: 'Změnit nastavení',
    description:
      'Změní nastavení prodejny: exchangeRate (kurz EUR), sumUpRedirect, tipsEnabled, customerNameEnabled, iban, companyName, ico, companyAddress, nebo theme účtu. confirmed=false = náhled. Citlivé změny (IBAN, firma) vždy potvrďte s uživatelem.',
    schema: z.object({ storeId, settingKey: z.string(), newValue: z.union([z.string(), z.number(), z.boolean()]), confirmed }),
    run: async (ctx, { storeId, ...params }) => {
      const s = await resolveStore(ctx, storeId);
      return executeUpdateSettings(s.uid, s.storeId, params);
    },
  }),
  defineTool({
    name: 'delete_invoice',
    title: 'Smazat doklad',
    description:
      'Trvale smaže doklad a sníží prodané počty produktů. Nevratné; doklady evidované v EET smazat nejde (je potřeba storno v aplikaci). confirmed=false = náhled, confirmed=true jen po výslovném souhlasu.',
    schema: z.object({ storeId, invoiceId: z.string().describe('id dokladu nebo 10místné documentId'), confirmed }),
    destructive: true,
    run: async (ctx, { storeId, ...params }) => {
      const s = await resolveStore(ctx, storeId);
      return executeDeleteInvoice(s.uid, s.storeId, params);
    },
  }),
];

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const ALL_TOOLS: ToolDef<any>[] = [...TOOLS, ...LOYALTY_TOOLS];

/** OAuth token s rozsahem jen `loyalty:*` se dostane k prodejnám a věrnostním nástrojům, k ničemu jinému. */
export function toolAllowed(tool: { name: string; readOnly?: boolean }, scopes: string[] | null | undefined): boolean {
  if (!scopes || scopes.includes('mcp')) return true;
  const write = scopes.includes('loyalty:write');
  if (!write && !scopes.includes('loyalty:read')) return false;
  if (tool.name === 'list_stores' || tool.name === 'get_products') return true;
  return tool.name.startsWith('loyalty_') && (write || tool.readOnly === true);
}

export function listToolsForMcp(scopes?: string[] | null) {
  return ALL_TOOLS.filter((t) => toolAllowed(t, scopes)).map((t) => {
    const { $schema: _ignored, ...inputSchema } = zodSchema(t.schema).jsonSchema as Record<string, unknown>;
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema,
      annotations: {
        title: t.title,
        readOnlyHint: t.readOnly === true,
        destructiveHint: t.destructive === true,
        openWorldHint: t.name === 'send_closure' || t.openWorld === true,
      },
    };
  });
}

type ToolResult = { isError: boolean; result: unknown; images?: ToolOutput['images'] };

export async function callTool(ctx: McpContext, name: string, rawArgs: unknown): Promise<ToolResult | { unknown: true }> {
  const def = ALL_TOOLS.find((t) => t.name === name);
  if (!def) return { unknown: true as const };
  if (!toolAllowed(def, ctx.scopes)) return { isError: true, result: { error: `Toto připojení nemá pro ${name} oprávnění. Připojte Účtárnu znovu s plným přístupem.` } };
  const parsed = def.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const msg = (parsed.error as ZodError).issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ');
    return { isError: true, result: { error: `Neplatné parametry – ${msg}` } };
  }
  try {
    const out = await (def.run as (c: McpContext, a: unknown) => Promise<unknown>)(ctx, parsed.data);
    if (out instanceof ToolOutput) return { isError: false, result: out.result, images: out.images };
    const isError = !!out && typeof out === 'object' && 'error' in out && !!(out as { error?: unknown }).error;
    return { isError, result: out };
  } catch (e) {
    if (e instanceof ToolError) return { isError: true, result: { error: e.message } };
    if (e instanceof ConfigError) return { isError: true, result: { error: `Nastavení není platné – ${e.issues.slice(0, 8).map((i) => `${i.path}: ${i.message}`).join('; ')}`, issues: e.issues } };
    if (e instanceof ZodError) return { isError: true, result: { error: `Neplatné parametry – ${e.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ')}` } };
    if (e instanceof HttpError && e.status < 500) return { isError: true, result: { error: e.message, code: e.code } };
    console.error(`MCP tool ${name}:`, e);
    return { isError: true, result: { error: 'Interní chyba nástroje' } };
  }
}
