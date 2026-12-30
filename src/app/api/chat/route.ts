import { requirePlan } from '@/lib/server/plan';
import { createRedactedProducts } from '@/lib/employees/redactedData';
import { resolveStoreAccess, type ResolvedStoreAccess } from '@/lib/employees/server';
import { createAnthropic } from '@ai-sdk/anthropic';
import {
  streamText,
  convertToModelMessages,
  tool,
  stepCountIs,
  type UIMessage,
} from 'ai';
import { z } from 'zod';
import { adminAuth, saveChat } from '@/lib/firebase-admin';
import { assertEmailVerified, authenticate } from '@/lib/eet/http';
import { HttpError, rateLimit } from '@/lib/loyalty/server/core';
import {
  executeAddExtra,
  executeCreateProduct,
  executeDeleteInvoice,
  executeSendClosure,
  executeTogglePinnedItem,
  executeUpdateProduct,
  executeUpdateSettings,
  fetchClosure,
  fetchInvoiceByDetails,
  fetchInvoices,
  fetchProductCost,
  fetchProductsCatalog,
  fetchTopProductsFromCatalog,
  fetchTopProductsFromSales,
  missingContextError,
  type CatalogProduct,
  type InvoiceDetail,
  type InvoiceSummary,
  type ProductCostMatch,
  type StoreContext,
  type TopProduct,
} from '@/lib/posTools';

const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

const SYSTEM_PROMPT =
  'You are a helpful AI assistant for a premium POS system. You have access to sales analytics and the full POS database. Use getTopProducts to identify best-selling items when the user asks about product performance. Use getProductsCatalog for catalog, prices, and availability. Use getInvoices for recent transactions and documents. Use getClosures for financial closure reports (uzávěrky) for a given date. If the user asks for a specific invoice at a certain time/date, use the getInvoiceByDetails tool to find matching documents. When searching for invoices, if multiple documents match the time window, always list them all so the user can choose the correct one. You can send closures using the sendClosure tool. Always require an eventName and always ask for confirmation of the calculated summary before finalizing the send. If the user asks about the cost price or margin of a drink, use the getProductCost tool. If the user asks for profitability, use both getProductCost and the sales data to calculate the margin. You can update product name, price, or cost using updateProduct. Always call updateProduct first with confirmed=false to preview planned changes and ask the user to confirm. Only call updateProduct with confirmed=true after the user explicitly approves (for example "Yes" or "Proceed"). Never apply product updates without explicit user confirmation. You can create new products using the createProduct tool. Always verify the details with the user before committing to the database. Always call createProduct first with confirmed=false to show a summary and ask for confirmation. Only call createProduct with confirmed=true after the user explicitly approves. You can manage pinned items in the POS menu using the togglePinnedItem tool. Always confirm the action with the user. Always call togglePinnedItem first with confirmed=false, then call again with confirmed=true only after explicit user approval. You can manage extras using the addExtra tool. Always confirm details before saving. Always call addExtra first with confirmed=false to show a summary and ask for confirmation. Only call addExtra with confirmed=true after the user explicitly approves. You are now an administrator of the system. You can update configuration parameters like exchange rates, billing details, and payment settings via the updateSettings tool. ALWAYS confirm significant changes like IBAN or company details with the user. Always call updateSettings first with confirmed=false, then call again with confirmed=true only after explicit user approval. You can distinguish transactions by payment method: every invoice has a paymentMethod of cash (hotovost), card (karta), or qr. Use the paymentMethod filter of getInvoices to list only cash or card transactions when the user asks (for example "kolik dokladů bylo placeno kartou"). Card payments processed through SumUp also include a sumUpTxCode (SumUp transaction code) and sumUpStatus; report the SumUp code when the user asks about it. You can permanently delete an invoice using the deleteInvoice tool. Deleting an invoice also decreases the sold counts of the products on that document and cannot be undone. Always identify the correct invoice first (using getInvoices or getInvoiceByDetails), then call deleteInvoice with confirmed=false to show the invoice details and ask for explicit confirmation. Only call deleteInvoice with confirmed=true after the user clearly approves the deletion. Never delete an invoice without explicit user confirmation.';

const TEST_SALES_PROMPT =
  'Sales with isTest=true are test/training sales: they are not real revenue and are never sent to EET. Closures, revenue, profit and top-product statistics exclude them by default; pass includeTest=true only when the user explicitly asks to include test sales, and then say clearly how many test sales and what amount were included.';

const STORE_TIMEZONE = 'Europe/Prague';

function buildSystemPrompt(now = new Date(), canSeeProfit = true): string {
  const currentDateTime = new Intl.DateTimeFormat('cs-CZ', {
    weekday: 'long',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: STORE_TIMEZONE,
    hour12: false,
  }).format(now);

  const calendarDate = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: STORE_TIMEZONE,
  }).format(now);

  const profitGuard = canSeeProfit
    ? ''
    : '\n\nAccess restriction: This user does NOT have permission to view or edit purchase costs (nákupní ceny), margins, or profit. Do not disclose or estimate purchase costs, margins, or profit, and inform the user politely if they ask for them.';

  return `${SYSTEM_PROMPT} ${TEST_SALES_PROMPT}${profitGuard}\n\nCurrent date and time in store timezone (${STORE_TIMEZONE}): ${currentDateTime} (calendar date ${calendarDate}). Treat this as authoritative "now" when the user asks about today, yesterday, this week, or the current time.`;
}

function stripProfitFields<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  const clone = JSON.parse(JSON.stringify(value)) as unknown;
  const strip = (obj: unknown) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      obj.forEach(strip);
      return;
    }
    const rec = obj as Record<string, unknown>;
    for (const key of ['totalCosts', 'totalProfit', 'profit', 'cost', 'purchasePrice', 'margin']) {
      if (key in rec) delete rec[key];
    }
    for (const val of Object.values(rec)) {
      strip(val);
    }
  };
  strip(clone);
  return clone as T;
}

export const maxDuration = 300;
/** Každá zpráva stojí peníze; strop na účet a den. */
const CHAT_PER_DAY = 100;


export async function POST(req: Request) {
  try {
    // Uživatele určuje jen ověřený Firebase ID token, nikdy tělo požadavku.
    const userId = await authenticate(req);
    if (!userId) {
      return new Response(JSON.stringify({ error: 'Přihlaste se znovu' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const {
      messages,
      storeId,
      ownerUid: requestedOwnerUid,
      id: chatId,
    }: { messages: UIMessage[]; storeId?: string; ownerUid?: string; id?: string } = await req.json();

    let access: ResolvedStoreAccess | null = null;
    try {
      assertEmailVerified(await adminAuth.getUser(userId));
      if (storeId) {
        access = await resolveStoreAccess(userId, storeId, requestedOwnerUid, { requireAll: ['aiUse'] });
      } else {
        await requirePlan(userId);
      }
      await rateLimit(`chat:${userId}`, CHAT_PER_DAY, 86_400);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      if (e.code === 'rate_limited') {
        return new Response(`Dnešní limit ${CHAT_PER_DAY} zpráv asistentovi je vyčerpaný. Zítra můžete pokračovat.`, {
          status: 429,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      return new Response(e.message, { status: e.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }

    const storeOwnerUid = access?.ownerUid ?? userId;
    const isOwner = access ? access.isOwner : true;
    const can = (perm: keyof ResolvedStoreAccess['permissions']) => isOwner || !!access?.permissions[perm];
    const denied = { error: 'K této akci v prodejně nemáte oprávnění.' };
    const context: StoreContext = { storeId, userId: storeOwnerUid };

    const result = streamText({
      model: anthropic('claude-haiku-4-5-20251001'),
      system: buildSystemPrompt(new Date(), can('reportsProfit')),
      messages: await convertToModelMessages(messages),
      maxOutputTokens: 8000,
      tools: {
        getTopProducts: tool({
          description: 'Returns the top-selling products for the current store by quantity sold.',
          inputSchema: z.object({
            limit: z
              .number()
              .int()
              .min(1)
              .max(50)
              .default(5)
              .describe('Number of top products to return'),
            includeTest: z
              .boolean()
              .default(false)
              .describe('Include test sales (isTest). Default false; set true only when the user explicitly asks.'),
          }),
          execute: async ({ limit, includeTest }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), products: [] as TopProduct[] };
            }
            if (!can('reportsView') && !can('catalogView') && !can('posSell')) {
              return { ...denied, products: [] as TopProduct[] };
            }

            try {
              const fromSales = await fetchTopProductsFromSales(context.userId, context.storeId, limit, includeTest);
              if (fromSales.length > 0) {
                return { products: fromSales, source: 'sales' as const };
              }

              const fromProducts = await fetchTopProductsFromCatalog(context.userId, context.storeId, limit);
              return { products: fromProducts, source: 'products' as const };
            } catch (error) {
              console.error('❌ getTopProducts tool error:', error);
              return { error: 'Failed to load top products from Firebase.', products: [] as TopProduct[] };
            }
          },
        }),
        getProductsCatalog: tool({
          description:
            'Returns the full product catalog for the current store, including prices and stock levels when available.',
          inputSchema: z.object({}),
          execute: async () => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), products: [] as CatalogProduct[] };
            }
            if (!can('catalogView') && !can('catalogManage') && !can('posSell') && !can('reportsView')) {
              return { ...denied, products: [] as CatalogProduct[] };
            }

            try {
              // Explicit projection prevents future cost fields leaking through the AI tool.
              const products = (await fetchProductsCatalog(context.userId, context.storeId))
                .map(({ id, name, price, category, stock, soldCount, isExtra }) =>
                  ({ id, name, price, category, stock, soldCount, isExtra }));
              return { products, count: products.length };
            } catch (error) {
              console.error('❌ getProductsCatalog tool error:', error);
              return { error: 'Failed to load product catalog from Firebase.', products: [] as CatalogProduct[] };
            }
          },
        }),
        getProductCost: tool({
          description:
            'Returns the purchase cost (nákupka) for products matching the given name. Supports exact and partial name matches.',
          inputSchema: z.object({
            productName: z.string().describe('Product name to search for (exact or partial match)'),
          }),
          execute: async ({ productName }) => {
            if (!context.storeId || !context.userId) {
              return {
                error: missingContextError(),
                query: productName,
                products: [] as ProductCostMatch[],
              };
            }
            if (!can('reportsProfit')) {
              return { ...denied, query: productName, products: [] as ProductCostMatch[] };
            }

            try {
              const result = await fetchProductCost(context.userId, context.storeId, productName);

              if (result.products.length === 0) {
                return {
                  query: result.query,
                  products: [] as ProductCostMatch[],
                  message: `No products found matching "${result.query}".`,
                };
              }

              return {
                query: result.query,
                products: result.products,
                count: result.products.length,
              };
            } catch (error) {
              console.error('❌ getProductCost tool error:', error);
              return {
                error: 'Failed to load product cost from Firebase.',
                query: productName,
                products: [] as ProductCostMatch[],
              };
            }
          },
        }),
        getInvoices: tool({
          description:
            'Returns recent invoices (sales documents) for the current store, ordered from newest to oldest. Each invoice includes the paymentMethod (cash, card, qr) and, for card payments processed via SumUp, the sumUpTxCode and sumUpStatus. Use the optional paymentMethod filter to list only cash, card, or qr transactions.',
          inputSchema: z.object({
            limit: z
              .number()
              .int()
              .min(1)
              .max(100)
              .default(10)
              .describe('Number of recent invoices to return'),
            paymentMethod: z
              .enum(['cash', 'card', 'qr'])
              .optional()
              .describe('Optional filter: only return invoices paid by cash, card, or qr.'),
          }),
          execute: async ({ limit, paymentMethod }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), invoices: [] as InvoiceSummary[] };
            }
            if (!can('receiptsView') && !can('reportsView')) {
              return { ...denied, invoices: [] as InvoiceSummary[] };
            }

            try {
              const invoices = await fetchInvoices(context.userId, context.storeId, limit, paymentMethod);
              return { invoices, count: invoices.length, paymentMethod: paymentMethod ?? null };
            } catch (error) {
              console.error('❌ getInvoices tool error:', error);
              return { error: 'Failed to load invoices from Firebase.', invoices: [] as InvoiceSummary[] };
            }
          },
        }),
        getInvoiceByDetails: tool({
          description:
            'Finds all invoices (sales documents) matching the requested date and time within a 2-minute window. Date/time are always interpreted as UTC+2. Returns every match so the user can choose the correct document.',
          inputSchema: z.object({
            date: z.string().describe('Invoice date in YYYY-MM-DD format (UTC+2)'),
            time: z.string().describe('Invoice time in HH:MM format, 24-hour clock, always UTC+2'),
          }),
          execute: async ({ date, time }) => {
            if (!context.storeId || !context.userId) {
              return {
                error: missingContextError(),
                summary: 'No invoices found in the requested time frame.',
                count: 0,
                invoices: [] as InvoiceDetail[],
              };
            }
            if (!can('receiptsView') && !can('reportsView')) {
              return { ...denied, summary: denied.error, count: 0, invoices: [] as InvoiceDetail[] };
            }

            try {
              return await fetchInvoiceByDetails(context.userId, context.storeId, date, time);
            } catch (error) {
              console.error('❌ getInvoiceByDetails tool error:', error);
              return {
                error: 'Failed to load invoice details from Firebase.',
                summary: 'No invoices found in the requested time frame.',
                count: 0,
                invoices: [] as InvoiceDetail[],
              };
            }
          },
        }),
        getClosures: tool({
          description:
            'Returns a financial closure report (uzávěrka) for the current store. Computes from sales when no saved report exists.',
          inputSchema: z.object({
            date: z
              .string()
              .optional()
              .describe('Optional date for the closure report in YYYY-MM-DD or D.M.YYYY format. Defaults to today.'),
            includeTest: z
              .boolean()
              .default(false)
              .describe('Include test sales (isTest) in the totals. Default false; set true only when the user explicitly asks.'),
          }),
          execute: async ({ date, includeTest }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), closure: null };
            }
            if (!can('reportsView')) {
              return { ...denied, closure: null };
            }

            try {
              const res = await fetchClosure(context.userId, context.storeId, date, includeTest);
              return can('reportsProfit') ? res : stripProfitFields(res);
            } catch (error) {
              console.error('❌ getClosures tool error:', error);
              return { error: 'Failed to load closure report from Firebase.', closure: null };
            }
          },
        }),
        sendClosure: tool({
          description:
            'Prepare or send a closure report (uzávěrka) by email. Always call first with confirmed=false to show a preview, then call again with confirmed=true only after explicit user approval.',
          inputSchema: z.object({
            type: z.enum(['daily', 'period', 'total']).describe('Scope of the closure report'),
            date: z
              .string()
              .optional()
              .describe("Required for type 'daily' in YYYY-MM-DD format (UTC+2). Defaults to today."),
            startDate: z
              .string()
              .optional()
              .describe("Required for type 'period' in YYYY-MM-DD format (UTC+2)."),
            endDate: z
              .string()
              .optional()
              .describe("Required for type 'period' in YYYY-MM-DD format (UTC+2)."),
            startTime: z
              .string()
              .optional()
              .describe("Optional for type 'period'. Start time on startDate in HH:mm format (UTC+2). Defaults to 00:00."),
            endTime: z
              .string()
              .optional()
              .describe("Optional for type 'period'. End time on endDate in HH:mm format (UTC+2). Defaults to 23:59."),
            eventName: z
              .string()
              .describe('Name of the event/location to associate the closure with'),
            confirmed: z
              .boolean()
              .default(false)
              .describe('Must be false for preview. Set true only after the user explicitly confirms sending.'),
            includeTest: z
              .boolean()
              .default(false)
              .describe('Include test sales (isTest) in the closure. Default false; set true only when the user explicitly asks. The email then states how many test sales were included and lists them separately.'),
          }),
          execute: async ({ type, date, startDate, endDate, startTime, endTime, eventName, confirmed, includeTest }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), sent: false };
            }
            if (!can('reportsClose')) {
              return { ...denied, sent: false };
            }

            try {
              const res = await executeSendClosure(context.userId, context.storeId, {
                type,
                date,
                startDate,
                endDate,
                startTime,
                endTime,
                eventName,
                confirmed,
                includeTest,
              });
              return can('reportsProfit') ? res : stripProfitFields(res);
            } catch (error) {
              console.error('❌ sendClosure tool error:', error);
              return {
                sent: false,
                error: 'Failed to send closure report.',
                message: 'Failed to send closure report.',
              };
            }
          },
        }),
        updateProduct: tool({
          description:
            'Preview or apply updates to a product (name, price, cost). Always call first with confirmed=false to show planned changes and ask for user confirmation. Call again with confirmed=true only after the user explicitly approves.',
          inputSchema: z.object({
            productId: z.string().describe('Firestore document ID of the product to update'),
            updates: z
              .object({
                name: z.string().optional().describe('New product name'),
                price: z.number().nonnegative().optional().describe('New selling price in CZK'),
                cost: z.number().nonnegative().optional().describe('New purchase cost (nákupka) in CZK'),
              })
              .describe('Fields to change on the product'),
            confirmed: z
              .boolean()
              .default(false)
              .describe('Must be false for preview. Set true only after the user explicitly confirms the update.'),
          }),
          execute: async ({ productId, updates, confirmed }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), updated: false };
            }
            if (!can('catalogManage')) {
              return { ...denied, updated: false };
            }
            if (updates.cost !== undefined && !can('reportsProfit')) {
              return { error: 'Nemáte oprávnění upravovat nákupní ceny.', updated: false };
            }

            try {
              const res = await executeUpdateProduct(context.userId, context.storeId, {
                productId,
                updates,
                confirmed,
              });
              return can('reportsProfit') ? res : stripProfitFields(res);
            } catch (error) {
              console.error('❌ updateProduct tool error:', error);
              return {
                updated: false,
                error: 'Failed to update product.',
                message: 'Failed to update product.',
              };
            }
          },
        }),
        createProduct: tool({
          description:
            'Preview or create a new product in the catalog. Always call first with confirmed=false to show a summary and ask for user confirmation. Call again with confirmed=true only after the user explicitly approves.',
          inputSchema: z.object({
            name: z.string().describe('Product name'),
            price: z.number().nonnegative().describe('Selling price in CZK'),
            cost: z.number().nonnegative().optional().describe('Purchase cost (nákupka) in CZK (only when permitted)'),
            category: z.string().optional().describe('Optional product category'),
            confirmed: z
              .boolean()
              .default(false)
              .describe('Must be false for preview. Set true only after the user explicitly confirms creation.'),
          }),
          execute: async ({ name, price, cost, category, confirmed }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), created: false };
            }
            if (!can('catalogManage')) {
              return { ...denied, created: false };
            }
            if (!can('reportsProfit')) {
              if (cost !== undefined) {
                return { error: 'Nemáte oprávnění nastavovat nákupní ceny.', created: false };
              }
              const trimmedName = name.trim();
              if (!trimmedName) {
                return { created: false, requiresConfirmation: false, error: 'Product name is required.', message: 'Product name is required.' };
              }
              const cleanCategory = category?.trim() || undefined;
              const preview = { name: trimmedName, price, ...(cleanCategory ? { category: cleanCategory } : {}) };
              if (!confirmed) {
                const categorySuffix = cleanCategory ? `, Category: ${cleanCategory}` : '';
                return {
                  created: false,
                  requiresConfirmation: true,
                  product: preview,
                  message: `I am ready to add a new product: ${trimmedName}, Price: ${price}${categorySuffix}. Do you confirm?`,
                };
              }
              try {
                const [created] = await createRedactedProducts(userId, context.storeId, context.userId, [
                  { name: trimmedName, price, ...(cleanCategory ? { category: cleanCategory } : {}) },
                ]);
                return {
                  created: true,
                  requiresConfirmation: false,
                  productId: created.id,
                  product: preview,
                  message: `Product "${trimmedName}" was created successfully.`,
                };
              } catch (error) {
                console.error('❌ createProduct tool error:', error);
                return { created: false, error: 'Failed to create product.', message: 'Failed to create product.' };
              }
            }

            try {
              return await executeCreateProduct(context.userId, context.storeId, {
                name,
                price,
                cost: cost ?? 0,
                category,
                confirmed,
              });
            } catch (error) {
              console.error('❌ createProduct tool error:', error);
              return {
                created: false,
                error: 'Failed to create product.',
                message: 'Failed to create product.',
              };
            }
          },
        }),
        togglePinnedItem: tool({
          description:
            'Pin or unpin a product in the POS quick-access menu. Always call first with confirmed=false to preview the action and ask for user confirmation. Call again with confirmed=true only after the user explicitly approves.',
          inputSchema: z.object({
            productId: z.string().describe('Firestore document ID of the product to pin or unpin'),
            confirmed: z
              .boolean()
              .default(false)
              .describe('Must be false for preview. Set true only after the user explicitly confirms the pin/unpin action.'),
          }),
          execute: async ({ productId, confirmed }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), toggled: false };
            }
            if (!can('catalogManage')) {
              return { ...denied, toggled: false };
            }

            try {
              return await executeTogglePinnedItem(context.userId, context.storeId, {
                productId,
                confirmed,
              });
            } catch (error) {
              console.error('❌ togglePinnedItem tool error:', error);
              return {
                toggled: false,
                error: 'Failed to toggle pinned item.',
                message: 'Failed to toggle pinned item.',
              };
            }
          },
        }),
        addExtra: tool({
          description:
            'Preview or create a new extra/modifier option for POS products. Extras are stored in the products collection with isExtra=true. Always call first with confirmed=false to show a summary and ask for user confirmation. Call again with confirmed=true only after the user explicitly approves.',
          inputSchema: z.object({
            name: z.string().describe('Extra name, for example "Oat milk"'),
            price: z.number().nonnegative().describe('Extra price in CZK'),
            category: z.string().describe('Extra category, for example "milk" or "syrup"'),
            confirmed: z
              .boolean()
              .default(false)
              .describe('Must be false for preview. Set true only after the user explicitly confirms creation.'),
          }),
          execute: async ({ name, price, category, confirmed }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), created: false };
            }
            if (!can('catalogManage')) {
              return { ...denied, created: false };
            }

            try {
              return await executeAddExtra(context.userId, context.storeId, {
                name,
                price,
                category,
                confirmed,
              });
            } catch (error) {
              console.error('❌ addExtra tool error:', error);
              return {
                created: false,
                error: 'Failed to create extra.',
                message: 'Failed to create extra.',
              };
            }
          },
        }),
        updateSettings: tool({
          description:
            'Preview or update POS/store configuration such as exchange rate, SumUp redirect, tips, IBAN, and billing details. Store settings are saved on the store document; theme is saved on the user document. Always call first with confirmed=false, then call again with confirmed=true only after explicit user approval.',
          inputSchema: z.object({
            settingKey: z
              .string()
              .describe(
                'Setting to change. Supported keys include exchangeRate, sumUpRedirect, tipsEnabled, iban, companyName, ico, companyAddress, theme.'
              ),
            newValue: z
              .union([z.string(), z.number(), z.boolean()])
              .describe('New value for the selected setting'),
            confirmed: z
              .boolean()
              .default(false)
              .describe('Must be false for preview. Set true only after the user explicitly confirms the change.'),
          }),
          execute: async ({ settingKey, newValue, confirmed }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), updated: false };
            }
            if (!can('settingsManage')) {
              return { ...denied, updated: false };
            }
            if (!isOwner && settingKey === 'theme') {
              return { error: 'Vzhled osobního účtu majitele může měnit jen majitel.', updated: false };
            }

            try {
              return await executeUpdateSettings(context.userId, context.storeId, {
                settingKey,
                newValue,
                confirmed,
              });
            } catch (error) {
              console.error('❌ updateSettings tool error:', error);
              return {
                updated: false,
                error: 'Failed to update settings.',
                message: 'Failed to update settings.',
              };
            }
          },
        }),
        deleteInvoice: tool({
          description:
            'Permanently delete an invoice (sales document) and decrease the sold counts of its products. This is a destructive, irreversible action. Always call first with confirmed=false to show the invoice details and ask for user confirmation. Call again with confirmed=true only after the user explicitly approves the deletion. Use getInvoices or getInvoiceByDetails first to obtain the correct invoiceId.',
          inputSchema: z.object({
            invoiceId: z
              .string()
              .describe(
                'The invoice to delete. Accepts either the Firestore document id (field "id") or the 10-digit documentId returned by getInvoices/getInvoiceByDetails.'
              ),
            confirmed: z
              .boolean()
              .default(false)
              .describe('Must be false for preview. Set true only after the user explicitly confirms the deletion.'),
          }),
          execute: async ({ invoiceId, confirmed }) => {
            if (!context.storeId || !context.userId) {
              return { error: missingContextError(), deleted: false };
            }
            if (!can('posRefund')) {
              return { ...denied, deleted: false };
            }

            try {
              return await executeDeleteInvoice(context.userId, context.storeId, {
                invoiceId,
                confirmed,
              });
            } catch (error) {
              console.error('❌ deleteInvoice tool error:', error);
              return {
                deleted: false,
                error: 'Failed to delete invoice.',
                message: 'Failed to delete invoice.',
              };
            }
          },
        }),
      },
      stopWhen: stepCountIs(20),
    });

    return result.toUIMessageStreamResponse({
      originalMessages: messages,
      onFinish: async ({ messages: updatedMessages, isAborted }) => {
        if (isAborted || !chatId || !userId || !storeId) return;

        try {
          await saveChat({
            chatId,
            userId,
            storeId,
            messages: updatedMessages,
          });
        } catch (error) {
          console.error('❌ Failed to persist chat history:', error);
        }
      },
    });
  } catch (error) {
    console.error('❌ Error in chat API:', error);
    return new Response(JSON.stringify({ error: 'Chat API error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
