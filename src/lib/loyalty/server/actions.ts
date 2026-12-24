import 'server-only';
import { z, type ZodTypeAny } from 'zod';
import { db as fdb, auditCol, cardsCol, compact, HttpError, normEmail, rateLimit, storeDoc, type Actor, type CardDoc, type ProgramDoc } from './core';
import { formatBalance, mergeConfig, rewardSchema, ruleSchema, tierSchema, type ProgramConfig } from '../config';
import { applyTemplate, TEMPLATES } from '../templates';
import { designFromLogo, infoFromPalette } from '../logo';
import { describeRule, type EngineLine } from '../engine';
import * as P from './programs';
import * as C from './cards';
import * as S from './stats';
import * as M from './campaigns';
import { assertAssets, assetInfo, ASSET_KINDS, fetchImage, MAX_UPLOAD, saveAsset } from './assets';
import { createClaim, createTillCode, getCustomer, rememberOrphan, requestOtp } from './customers';
import { assertPublicUrl, processEvents, sendMail } from './notify';
import { POSTERS } from './images';
import { rid } from './core';

/*
 * Všechny operace správy programu na jednom místě. Administrace (/api/loyalty/admin) i MCP nástroje
 * volají tytéž akce, takže mají stejné kontroly a nic nejde jen přes jedno z nich.
 */

export interface ActionContext {
  uid: string;
  actor: Actor;
  /** Program prodejny; u zakládání chybí */
  program: ProgramDoc | null;
  storeId: string | null;
  /** Události k rozeslání po odpovědi */
  events: string[];
}
interface ActionDef<S extends ZodTypeAny = ZodTypeAny> {
  schema: S;
  write: boolean;
  /** Akce bez programu (založení, seznam) */
  free?: boolean;
  run: (ctx: ActionContext & { program: ProgramDoc }, args: z.output<S>) => Promise<unknown>;
}
const def = <S extends ZodTypeAny>(d: ActionDef<S>) => d;
const none = z.object({}).default({});
const id = z.string().min(1).max(120);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeArgs = z.object({ from: day.optional(), to: day.optional() });

export const programView = (p: ProgramDoc) => ({
  id: p.id, storeIds: p.storeIds, status: p.status, running: P.isRunning(p), slug: p.slug, url: p.slug ? P.programUrl(p) : null, storePages: p.storePages, draft: p.draft, published: p.published, version: p.version, draftRev: p.draftRev,
  unpublishedChanges: JSON.stringify(p.draft) !== JSON.stringify(p.published), legacy: p.legacy ? { until: p.legacy.until } : null, publishedAt: p.publishedAt, endsAt: p.endsAt, members: p.members, plan: p.plan, messagesLeft: M.messagesLeft(p), agreementAccepted: p.agreement?.version === P.LOYALTY_AGREEMENT_VERSION, webhookSecret: p.webhookSecret,
});
export type ProgramView = ReturnType<typeof programView>;

const cardRow = (c: CardDoc, cfg: ProgramConfig) => ({
  id: c.id, name: c.name, email: c.email, phone: c.phone, number: c.number, status: c.status, blockedReason: c.blockedReason ?? null, verified: c.verified, marketing: c.marketing, hasAccount: !!c.customerId, balance: c.state.balance, lifetime: c.state.lifetime, unit: c.state.unit,
  tier: cfg.tiers.find((t) => t.id === c.tierId)?.name ?? null, purchases: c.state.purchases, spent: c.spentTotal, saved: c.savedTotal, source: c.source, createdAt: c.createdAt, lastPurchaseAt: c.lastPurchaseAt,
});
export type CustomerRow = ReturnType<typeof cardRow>;

const imageIds = (c: ProgramConfig) => [c.design.logo, c.design.icon, c.design.cover, c.design.strip, c.design.card.bg.image, c.design.gallery.bg?.image, ...c.tiers.map((t) => t.cardImage), ...c.rewards.map((r) => r.image)];
async function save(ctx: { program: ProgramDoc; actor: Actor }, patch: unknown, o: { rev?: number; detail?: string } = {}) {
  const next = P.parseConfig(mergeConfig(ctx.program.draft, patch));
  await assertAssets(ctx.program.id, imageIds(next));
  if (next.webhook.url && next.webhook.url !== ctx.program.draft.webhook.url) await assertPublicUrl(next.webhook.url).catch((e) => { throw new HttpError(400, 'bad_webhook', `Webhook: ${(e as Error).message}`); });
  const p = await P.updateDraft(ctx.program, patch, ctx.actor, o);
  ctx.program = p;
  return p;
}
const newId = (prefix: string) => `${prefix}${rid(8)}`;

/** Založí, upraví nebo smaže položku seznamu (pravidla, odměny, úrovně). */
async function listItem(ctx: { program: ProgramDoc; actor: Actor }, key: 'rules' | 'rewards' | 'tiers', op: 'create' | 'update' | 'delete', item: Record<string, unknown>) {
  const labels = { rules: 'Automatická sleva', rewards: 'Odměna', tiers: 'Úroveň' };
  const list = ctx.program.draft[key] as unknown as Record<string, unknown>[];
  const found = list.find((x) => x.id === item.id);
  if (op !== 'create' && !found) throw new HttpError(404, 'item_not_found', `${labels[key]} s ID „${item.id}“ neexistuje.`);
  const value = op === 'create' ? { ...item, id: newId(key[0]) } : op === 'update' ? mergeConfig(found!, item) : null;
  const next = op === 'create' ? [...list, value!] : op === 'update' ? list.map((x) => (x.id === item.id ? value! : x)) : list.filter((x) => x.id !== item.id);
  const p = await save(ctx, { [key]: next }, { detail: `${labels[key]} „${String((value ?? found)?.name ?? '')}“ ${{ create: 'přidána', update: 'upravena', delete: 'odstraněna' }[op]}` });
  return { program: programView(p), item: op === 'delete' ? null : (p.draft[key] as { id: string }[]).find((x) => x.id === (value as { id: string }).id) ?? null };
}

/** Rozdělí CSV; umí středník i čárku a uvozovky. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const first = clean.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) { if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && clean[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
/** Buňka začínající = + - @ by se v Excelu spustila jako vzorec. */
export const csvCell = (v: unknown) => { const s = String(v ?? ''); const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) ? `'${s}` : s; return `"${safe.replace(/"/g, '""')}"`; };
export const toCsv = (rows: unknown[][]) => '\uFEFF' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');

const SORTS = { newest: ['createdAt', 'desc'], lastPurchase: ['lastPurchaseAt', 'desc'], name: ['nameKey', 'asc'], balance: ['state.balance', 'desc'], spent: ['spentTotal', 'desc'] } as const;

export const ACTIONS = {
  /* ——— Program ——— */
  'program.get': def({ schema: none, write: false, free: true, run: async (ctx) => {
    const stores = await P.listStoresOf(ctx.uid);
    if (!ctx.program) return { program: null, stores };
    const logo = await assetInfo(ctx.program.draft.design.logo);
    return { program: programView(ctx.program), stores, logo, check: await P.checkPublish(ctx.program) };
  } }),
  'program.list': def({ schema: none, write: false, free: true, run: async (ctx) => ({ stores: await P.listStoresOf(ctx.uid) }) }),
  'program.create': def({ schema: z.object({ storeIds: z.array(id).min(1), name: z.string().trim().max(60).optional(), config: z.record(z.unknown()).optional() }), write: true, free: true, run: async (ctx, a) => ({ program: programView(await P.createProgram(ctx.uid, a, ctx.actor)) }) }),
  'program.update': def({ schema: z.object({ patch: z.record(z.unknown()), rev: z.number().int().optional(), detail: z.string().max(200).optional() }), write: true, run: async (ctx, a) => ({ program: programView(await save(ctx, a.patch, a)) }) }),
  'program.check': def({ schema: none, write: false, run: async (ctx) => P.checkPublish(ctx.program) }),
  'program.publish': def({ schema: z.object({ acceptAgreement: z.boolean().optional(), note: z.string().max(300).optional(), transition: z.enum(['convert', 'finish']).default('convert'), transitionDays: z.number().int().min(1).max(365).default(30), notify: z.boolean().default(true) }), write: true, run: async (ctx, a) => {
    const r = await P.publish(ctx.program, ctx.actor, a);
    ctx.events.push(r.eventId);
    return { program: programView(r.program) };
  } }),
  'program.status': def({ schema: z.object({ status: z.enum(['active', 'off', 'ending']), days: z.number().int().min(7).max(365).default(30) }), write: true, run: async (ctx, a) => ({ program: programView(await P.setStatus(ctx.program, a.status, ctx.actor, a)) }) }),
  'program.stores': def({ schema: z.object({ storeIds: z.array(id).min(1) }), write: true, run: async (ctx, a) => ({ program: programView(await P.setStores(ctx.program, a.storeIds, ctx.actor)) }) }),
  'program.versions': def({ schema: none, write: false, run: async (ctx) => ({ versions: await P.listVersions(ctx.program.id) }) }),
  'program.revert': def({ schema: z.object({ version: z.number().int().min(1) }), write: true, run: async (ctx, a) => ({ program: programView(await P.revertTo(ctx.program, a.version, ctx.actor)) }) }),
  'program.catalog': def({ schema: none, write: false, free: true, run: async (ctx) => {
    const ids = ctx.program?.storeIds ?? (ctx.storeId ? [ctx.storeId] : []);
    const names = new Map((await P.listStoresOf(ctx.uid)).map((s) => [s.id, s.name]));
    const products: { id: string; name: string; price: number; category: string; storeId: string; storeName: string }[] = [];
    for (const sid of ids) for (const d of (await fdb.collection(`users/${ctx.uid}/stores/${sid}/products`).select('name', 'price', 'category', 'isTestProduct').limit(3000).get()).docs) if (!d.data().isTestProduct) products.push({ id: d.id, name: d.data().name ?? '', price: Number(d.data().price) || 0, category: d.data().category ?? '', storeId: sid, storeName: names.get(sid) ?? '' });
    return { products: products.sort((a, b) => a.name.localeCompare(b.name, 'cs')), categories: [...new Set(products.map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'cs')) };
  } }),

  /* ——— Pravidla, odměny, úrovně ——— */
  'rule.save': def({ schema: z.object({ item: z.record(z.unknown()) }), write: true, run: (ctx, a) => listItem(ctx, 'rules', a.item.id ? 'update' : 'create', a.item) }),
  'rule.delete': def({ schema: z.object({ id }), write: true, run: (ctx, a) => listItem(ctx, 'rules', 'delete', a) }),
  'reward.save': def({ schema: z.object({ item: z.record(z.unknown()) }), write: true, run: (ctx, a) => listItem(ctx, 'rewards', a.item.id ? 'update' : 'create', a.item) }),
  'reward.delete': def({ schema: z.object({ id }), write: true, run: (ctx, a) => listItem(ctx, 'rewards', 'delete', a) }),
  'tier.save': def({ schema: z.object({ item: z.record(z.unknown()) }), write: true, run: (ctx, a) => listItem(ctx, 'tiers', a.item.id ? 'update' : 'create', a.item) }),
  'tier.delete': def({ schema: z.object({ id }), write: true, run: (ctx, a) => listItem(ctx, 'tiers', 'delete', a) }),

  /* ——— Vzhled ——— */
  'design.template': def({ schema: z.object({ template: z.enum(TEMPLATES.map((t) => t.id) as [string, ...string[]]) }), write: true, run: async (ctx, a) => ({ program: programView(await save(ctx, { design: applyTemplate(ctx.program.draft.design, a.template) })) }) }),
  'design.palette': def({ schema: z.object({ assetId: id.optional(), apply: z.boolean().default(false) }), write: true, run: async (ctx, a) => {
    const info = await assetInfo(a.assetId ?? ctx.program.draft.design.logo);
    if (!info) throw new HttpError(400, 'no_logo', 'Nejdřív nahrajte logo.');
    const suggested = designFromLogo({ ...ctx.program.draft.design, ...(info.id === ctx.program.draft.design.logo && info.logo ? { logoInfo: info.logo } : {}) }, info.logo ?? infoFromPalette(info.palette));
    if (a.apply) return { palette: info.palette, program: programView(await save(ctx, { design: suggested })) };
    return { palette: info.palette, suggested: { colors: suggested.colors, card: suggested.card, wallet: suggested.wallet } };
  } }),
  'asset.upload': def({ schema: z.object({ kind: z.enum(ASSET_KINDS), base64: z.string().max(Math.ceil((MAX_UPLOAD * 4) / 3) + 200).optional(), url: z.string().url().max(2000).optional(), crop: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.01).max(1), h: z.number().min(0.01).max(1) }).nullable().optional(), removeBackground: z.boolean().default(false), /** Rovnou použít ve vzhledu */ use: z.boolean().default(true) }), write: true, run: async (ctx, a) => {
    if (!a.base64 === !a.url) throw new HttpError(400, 'bad_input', 'Pošlete buď base64, nebo url obrázku.');
    const buf = a.base64 ? Buffer.from(a.base64.replace(/^data:[^,]+,/, ''), 'base64') : await fetchImage(a.url!);
    const asset = await saveAsset(ctx.program.id, buf, a, ctx.actor);
    const patch = !a.use ? null : { logo: { design: { logo: asset.id, logoInfo: asset.logo ?? null } }, icon: { design: { icon: asset.id } }, cover: { design: { cover: asset.id } }, strip: { design: { strip: asset.id } }, card: { design: { card: { bg: { type: 'image', image: asset.id } } } }, gallery: { design: { gallery: { bg: { ...(ctx.program.draft.design.gallery.bg ?? ctx.program.draft.design.card.bg), type: 'image', image: asset.id } } } }, reward: null }[a.kind];
    return { asset, ...(patch ? { program: programView(await save(ctx, patch)) } : {}) };
  } }),

  /* ——— Adresa ——— */
  'slug.check': def({ schema: z.object({ slug: z.string().max(100) }), write: false, free: true, run: (ctx, a) => P.checkSlug(a.slug, ctx.program) }),
  'slug.set': def({ schema: z.object({ slug: z.string().max(100) }), write: true, run: async (ctx, a) => ({ program: programView(await P.setSlug(ctx.program, a.slug, ctx.actor)) }) }),
  'storePage.set': def({ schema: z.object({ storeId: id, page: P.storePageSchema.nullable() }), write: true, run: async (ctx, a) => ({ program: programView(await P.setStorePage(ctx.program, a.storeId, a.page, ctx.actor)) }) }),
  'qr.links': def({ schema: z.object({ storeId: id.nullable().default(null) }), write: false, run: async (ctx, a) => {
    if (!ctx.program.slug) throw new HttpError(400, 'no_slug', 'Nejdřív zvolte adresu stránky.');
    const q = a.storeId ? `&store=${encodeURIComponent(a.storeId)}` : '';
    const base = `/api/loyalty/qr/${ctx.program.id}`;
    return { url: P.programUrl(ctx.program, a.storeId && ctx.program.storePages[a.storeId] ? `/${ctx.program.storePages[a.storeId].slug}` : ''), files: { png: `${base}?type=png${q}`, svg: `${base}?type=svg${q}`, ...Object.fromEntries(Object.keys(POSTERS).map((f) => [`pdf_${f}`, `${base}?type=pdf&format=${f}${q}`])) } };
  } }),

  /* ——— Zákazníci ——— */
  'customer.list': def({ schema: z.object({ q: z.string().max(100).default(''), sort: z.enum(['newest', 'lastPurchase', 'name', 'balance', 'spent']).default('newest'), filter: z.enum(['all', 'active', 'inactive', 'blocked', 'marketing', 'unverified']).default('all'), tierId: z.string().max(40).optional(), cursor: z.string().max(60).optional(), limit: z.number().int().min(1).max(100).default(50) }), write: false, run: async (ctx, a) => {
    const cfg = ctx.program.published ?? ctx.program.draft;
    if (a.q.trim().length >= 3) return { rows: (await C.searchCards(ctx.program.id, a.q, 50)).map((c) => cardRow(c, cfg)), cursor: null };
    const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const ok = (c: CardDoc) => (c.status === 'active' || c.status === 'blocked') && (!a.tierId || c.tierId === a.tierId) && { all: true, active: !!c.lastPurchaseAt && c.lastPurchaseAt >= since, inactive: !c.lastPurchaseAt || c.lastPurchaseAt < since, blocked: c.status === 'blocked', marketing: c.marketing, unverified: !c.verified }[a.filter];
    const [field, dir] = SORTS[a.sort];
    let q = cardsCol(ctx.program.id).orderBy(field, dir).limit(200);
    if (a.cursor) { const s = await cardsCol(ctx.program.id).doc(a.cursor).get(); if (s.exists) q = q.startAfter(s); }
    const rows: CardDoc[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 15; page++) {
      const s = await q.get();
      for (const d of s.docs) { const c = d.data() as CardDoc; if (ok(c)) { rows.push(c); if (rows.length === a.limit) { cursor = c.id; break; } } }
      if (cursor || s.size < 200) break;
      q = q.startAfter(s.docs[s.docs.length - 1]);
    }
    return { rows: rows.map((c) => cardRow(c, cfg)), cursor, total: ctx.program.members };
  } }),
  'customer.get': def({ schema: z.object({ cardId: id, before: z.string().max(40).optional() }), write: false, run: async (ctx, a) => {
    const card = await C.requireCard(ctx.program.id, a.cardId);
    const [history, log] = await Promise.all([C.cardHistory(ctx.program.id, card.id, 50, a.before), auditCol(ctx.program.id).where('cardId', '==', card.id).limit(100).get()]);
    return { customer: cardRow(card, ctx.program.published ?? ctx.program.draft), counters: card.state.counters, history, ...(ctx.actor.source === 'admin' ? { birthday: card.birthday } : {}), audit: log.docs.map((d) => d.data() as { at: string; sourceLabel: string; detail: string; alert?: boolean }).sort((x, y) => y.at.localeCompare(x.at)) };
  } }),
  'customer.create': def({ schema: z.object({ name: z.string().trim().min(1, 'Vyplňte jméno').max(80), email: z.union([z.literal(''), z.string().trim().email('Neplatný e-mail')]).default(''), phone: z.string().trim().max(30).default(''), initialBalance: z.number().int().min(0).max(100_000).default(0), number: z.string().max(20).optional(), storeId: id.nullable().default(null), send: z.boolean().default(true) }), write: true, run: (ctx, a) => createAtTill(ctx, a) }),
  'customer.invite': def({ schema: z.object({ cardId: id, send: z.boolean().default(true) }), write: true, run: async (ctx, a) => {
    const card = await C.requireCard(ctx.program.id, a.cardId);
    if (card.customerId) throw new HttpError(409, 'has_account', 'Zákazník už kartu v telefonu má.');
    const url = await createClaim(ctx.program, card);
    if (a.send && card.email) await inviteMail(ctx.program, card, await createClaim(ctx.program, card, true));
    return { url, sent: a.send && !!card.email };
  } }),
  'customer.adjust': def({ schema: z.object({ cardId: id, delta: z.number().int(), reason: z.string().trim().min(3, 'Napište důvod').max(300) }), write: true, run: async (ctx, a) => done(ctx, await C.adjustCard(ctx.program, a.cardId, a.delta, a.reason, ctx.actor)) }),
  /** Oprava data narození: zákazník ho sám zadá jen jednou. Ukládá se jen den a měsíc. */
  'customer.birthday': def({ schema: z.object({ cardId: id, birthday: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'Zadejte den a měsíc').nullable() }), write: true, run: async (ctx, a) => done(ctx, await C.mutateCard(ctx.program, a.cardId, (c) => ({ card: { ...c, birthday: a.birthday, birthdayBy: 'shop', birthdaySetAt: a.birthday ? c.birthdaySetAt ?? new Date().toISOString() : null }, reason: 'profile', audit: ['card.birthday', a.birthday ? 'Obchod opravil datum narození' : 'Obchod smazal datum narození'] }), ctx.actor)) }),
  'customer.block': def({ schema: z.object({ cardId: id, blocked: z.boolean(), reason: z.string().trim().max(200).default('') }), write: true, run: async (ctx, a) => done(ctx, await C.setBlocked(ctx.program, a.cardId, a.blocked, a.reason, ctx.actor)) }),
  'customer.reissue': def({ schema: z.object({ cardId: id, number: z.string().max(20).optional() }), write: true, run: async (ctx, a) => done(ctx, await C.reissueCard(ctx.program, a.cardId, ctx.actor, a.number?.replace(/\D/g, ''))) }),
  'customer.merge': def({ schema: z.object({ fromId: id, intoId: id }), write: true, run: async (ctx, a) => done(ctx, await C.mergeCards(ctx.program, a.fromId, a.intoId, ctx.actor)) }),
  'customer.erase': def({ schema: z.object({ cardId: id }), write: true, run: async (ctx, a) => { await C.eraseCard(ctx.program, a.cardId, ctx.actor, 'na žádost zákazníka'); return { ok: true }; } }),
  'customer.export': def({ schema: z.object({ marketingOnly: z.boolean().default(false) }), write: false, run: async (ctx, a) => {
    const cfg = ctx.program.published ?? ctx.program.draft;
    const cards = (await cardsCol(ctx.program.id).get()).docs.map((d) => d.data() as CardDoc).filter((c) => (c.status === 'active' || c.status === 'blocked') && (!a.marketingOnly || c.marketing)).map((c) => cardRow(c, cfg));
    await auditCol(ctx.program.id).add(compact({ at: new Date().toISOString(), actorUid: ctx.actor.uid, source: ctx.actor.source, sourceLabel: 'Administrace', action: 'customer.export', detail: `Export ${cards.length} zákazníků do CSV` }));
    // Kontakty bez marketingového souhlasu se do exportu nedávají, aby se nedostaly do rozesílky.
    return { filename: 'zakaznici.csv', csv: toCsv([['Jméno', 'E-mail', 'Telefon', 'Marketingový souhlas', 'Číslo karty', cfg.mode === 'points' ? 'Body' : 'Razítka', 'Úroveň', 'Nákupů', 'Útrata Kč', 'Registrace', 'Poslední nákup'], ...cards.map((c) => [c.name, c.marketing ? c.email : '', c.marketing ? c.phone : '', c.marketing ? 'ano' : 'ne', c.number, c.balance, c.tier ?? '', c.purchases, String(c.spent).replace('.', ','), c.createdAt.slice(0, 10), c.lastPurchaseAt?.slice(0, 10) ?? ''])]) };
  } }),
  'customer.import': def({ schema: z.object({ csv: z.string().max(2_000_000), confirmConsent: z.literal(true, { errorMap: () => ({ message: 'Potvrďte, že zákazníci s předáním údajů souhlasili.' }) }), invite: z.boolean().default(true), dryRun: z.boolean().default(true) }), write: true, run: (ctx, a) => importCustomers(ctx, a) }),
  'physical.generate': def({ schema: z.object({ count: z.number().int().min(1).max(1000) }), write: true, run: async (ctx, a) => { const numbers = await C.generatePhysical(ctx.program, a.count, ctx.actor); return { numbers, filename: 'fyzicke-karty.csv', csv: toCsv([['Číslo karty (EAN-13)'], ...numbers.map((n) => [n])]) }; } }),
  'physical.import': def({ schema: z.object({ numbers: z.array(z.string().max(30)).min(1).max(2000) }), write: true, run: (ctx, a) => C.importPhysical(ctx.program, a.numbers, ctx.actor) }),

  /* ——— Přehledy ——— */
  stats: def({ schema: rangeArgs, write: false, run: (ctx, a) => S.programStats(ctx.program, a.from, a.to) }),
  accounting: def({ schema: rangeArgs, write: false, run: async (ctx, a) => {
    const rows = await S.accountingRows(ctx.program, a.from, a.to);
    return { rows, filename: 'vernostni-program-ucetni.csv', csv: toCsv([['Měsíc', 'Nákupů s kartou', 'Tržba s kartou Kč', 'Vydané body', 'Uplatněné body', 'Propadlé body', 'Automatické slevy Kč', 'Odměny za body Kč', 'Zrušené doklady'], ...rows.map((r) => [r.month, r.purchases, String(r.revenue).replace('.', ','), r.earned, r.spent, r.expired, String(r.ruleDiscounts).replace('.', ','), String(r.rewardDiscounts).replace('.', ','), r.reversed])]) };
  } }),
  'audit.list': def({ schema: z.object({ before: z.string().max(40).optional(), alerts: z.boolean().default(false), action: z.string().max(40).optional(), limit: z.number().int().min(1).max(200).default(50) }), write: false, run: async (ctx, a) => ({ rows: await S.auditList(ctx.program.id, a) }) }),
  'simulate.cart': def({ schema: z.object({ items: z.array(z.object({ productId: z.string().max(200).default('vzorek'), category: z.string().max(200).optional(), price: z.number().min(0), quantity: z.number().min(0.001).default(1) })).min(1).max(100), purchases: z.number().int().min(0).default(0), balance: z.number().int().min(0).default(0), lifetime: z.number().int().min(0).optional(), rewardIds: z.array(z.string()).max(10).optional(), useDraft: z.boolean().default(true) }), write: false, run: async (ctx, a) => {
    const cfg = a.useDraft ? ctx.program.draft : ctx.program.published ?? ctx.program.draft;
    const lines: EngineLine[] = a.items.map((i, index) => ({ index, productId: i.productId, category: i.category, price: i.price, quantity: i.quantity }));
    const r = S.simulateCart(cfg, { lines, storeId: ctx.storeId ?? ctx.program.storeIds[0], purchases: a.purchases, balance: a.balance, lifetime: a.lifetime ?? a.balance, rewardIds: a.rewardIds });
    const total = lines.reduce((s, l) => s + l.price * l.quantity, 0);
    return { ...r, total, toPay: Math.round((total - r.discountTotal) * 100) / 100, earnedLabel: formatBalance(r.earned, cfg.mode) };
  } }),
  'simulate.history': def({ schema: z.object({ days: z.number().int().min(1).max(365).default(30), memberShare: z.number().min(1).max(100).default(40), useDraft: z.boolean().default(true) }), write: false, run: (ctx, a) => S.simulateHistory(ctx.program, a.useDraft ? ctx.program.draft : ctx.program.published ?? ctx.program.draft, a) }),

  /* ——— Zprávy zákazníkům ——— */
  'campaign.list': def({ schema: none, write: false, run: async (ctx) => ({ campaigns: await M.listCampaigns(ctx.program.id), left: M.messagesLeft(ctx.program) }) }),
  'campaign.audience': def({ schema: M.campaignSchema.pick({ segment: true }), write: false, run: (ctx, a) => M.audience(ctx.program, M.campaignSchema.parse({ subject: 'xxx', message: 'xxxxx', segment: a.segment })) }),
  'campaign.test': def({ schema: z.object({ campaign: M.campaignSchema, to: z.string().email() }), write: true, run: async (ctx, a) => { await M.sendTest(ctx.program, a.campaign, a.to); return { ok: true }; } }),
  'campaign.send': def({ schema: z.object({ campaign: M.campaignSchema }), write: true, run: async (ctx, a) => ({ campaign: await M.createCampaign(ctx.program, a.campaign, ctx.actor) }) }),
  'campaign.cancel': def({ schema: z.object({ id }), write: true, run: async (ctx, a) => { await M.cancelCampaign(ctx.program, a.id, ctx.actor); return { ok: true }; } }),
};
export type ActionName = keyof typeof ACTIONS;

const done = (ctx: ActionContext & { program: ProgramDoc }, r: { card: CardDoc; eventId: string }) => {
  ctx.events.push(r.eventId);
  return { customer: cardRow(r.card, ctx.program.published ?? ctx.program.draft) };
};

async function inviteMail(p: ProgramDoc, card: CardDoc, url: string, code?: string) {
  const name = (p.published ?? p.draft).name;
  // Zákazník stojí u pokladny: kód stačí nadiktovat obsluze, kartu si otevře třeba až doma.
  if (code) return sendMail(card.email, p, card.lang, { subject: `${code} – potvrďte svůj e-mail (${name})`, title: `${card.name}, potvrďte svůj e-mail`, paragraphs: [`V obchodě ${name} jsme vám založili věrnostní kartu. Řekněte tento kód obsluze, nebo si kartu rovnou otevřete v telefonu.`], code, button: { label: 'Otevřít kartu', url }, footnote: 'Kód platí hodinu. Pokud jste o kartu nežádali, zprávu ignorujte.' });
  await sendMail(card.email, p, card.lang, { subject: `Vaše věrnostní karta – ${name}`, title: `${card.name}, kartu máte připravenou`, paragraphs: [`V obchodě ${name} jsme vám založili věrnostní kartu. Otevřete ji v telefonu a příště ji jen ukažte na pokladně.`, card.state.balance > 0 ? `Už na ní máte ${formatBalance(card.state.balance, card.state.unit)}.` : 'Nic se neinstaluje, stačí potvrdit podmínky.'], button: { label: 'Otevřít kartu', url }, footnote: 'Pokud jste o kartu nežádali, zprávu ignorujte. Bez potvrzení ji po 90 dnech nepůjde převzít.' });
}

/** Založení na pokladně nebo v administraci: souhlasy potvrdí zákazník sám v odkazu. */
export async function createAtTill(ctx: ActionContext & { program: ProgramDoc }, a: { name: string; email: string; phone: string; initialBalance: number; number?: string; storeId: string | null; send: boolean }) {
  const p = ctx.program;
  if (!a.email && !a.phone && !a.number) throw new HttpError(400, 'contact_required', 'Vyplňte telefon nebo e-mail, ať kartu příště najdete.');
  const dup = (await Promise.all([a.email ? C.searchCards(p.id, a.email, 3) : [], a.phone.replace(/\D/g, '').length >= 9 ? C.searchCards(p.id, a.phone, 3) : []])).flat()[0];
  if (dup && !a.number) throw new HttpError(409, 'exists', `Zákazník už kartu má: ${dup.name} (${C.maskContact(dup)}).`);
  const r = await C.createCard(p, { name: a.name, email: a.email, phone: a.phone, source: { type: a.number ? 'physical' : ctx.actor.source === 'pos' ? 'pos' : 'import', storeId: a.storeId }, number: a.number?.replace(/\D/g, '') || undefined, initialBalance: a.initialBalance }, ctx.actor);
  if (r.eventId) ctx.events.push(r.eventId);
  if (r.card.email) await rememberOrphan(r.card.email, p.id, r.card.id);
  const url = await createClaim(p, r.card);
  let sent = false;
  if (a.send && r.card.email) sent = await (async () => inviteMail(p, r.card, await createClaim(p, r.card, true), ctx.actor.source === 'pos' ? await createTillCode(p, r.card) : undefined))().then(() => true, (e) => { console.error('Věrnostní karty: pozvánka', (e as Error).message); return false; });
  return { customer: cardRow(r.card, p.published ?? p.draft), inviteUrl: url, sent };
}

/** Pokladna pošle ověření znovu; kartě bez účtu jde při tom e-mail doplnit nebo opravit. */
export async function sendTillVerification(p: ProgramDoc, cardId: string, newEmail: string, actor: Actor): Promise<{ to: string }> {
  let card = await C.requireCard(p.id, cardId);
  if (card.verified) throw new HttpError(409, 'verified', 'E-mail už je potvrzený.');
  if (card.customerId) {
    const c = await getCustomer(card.customerId);
    if (!c?.pendingEmail) throw new HttpError(400, 'no_email', 'Zákazník si e-mail doplní ve svém účtu na kartě.');
    await rateLimit(`otp:${c.pendingEmail}`, 5, 900);
    await requestOtp(c.pendingEmail, { purpose: 'verify', customerId: c.id, program: p, lang: c.lang });
    return { to: C.maskContact({ email: c.pendingEmail, phone: '' }) };
  }
  const email = normEmail(newEmail) || card.email;
  if (!email) throw new HttpError(400, 'no_email', 'Vyplňte e-mail zákazníka.');
  await rateLimit(`otp:${email}`, 5, 900);
  await rateLimit(`till-mail:${p.id}`, 200, 3600);
  if (email !== card.email) {
    const dup = (await C.searchCards(p.id, email, 3)).find((c) => c.id !== card.id && c.email === email);
    if (dup) throw new HttpError(409, 'exists', `S tímto e-mailem už kartu má: ${dup.name}.`);
    card = (await C.mutateCard(p, card.id, (c) => ({ card: { ...c, email }, reason: 'profile', audit: ['card.email', c.email ? 'Obsluha opravila nepotvrzený e-mail' : 'Obsluha doplnila e-mail'] }), actor)).card;
  }
  await rememberOrphan(email, p.id, card.id);
  await inviteMail(p, card, await createClaim(p, card, true), await createTillCode(p, card));
  return { to: C.maskContact({ email, phone: '' }) };
}

/** Import, který rozdává počáteční body, chce v administraci PIN. */
export function importHasBalance(csv: string): boolean {
  const { list } = importRows(csv);
  return list.some((x) => x.balance > 0);
}
function importRows(csv: string) {
  const rows = parseCsv(csv);
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const head = (rows[0] ?? []).map(norm);
  const find = (...names: string[]) => head.findIndex((h) => names.some((n) => h.includes(n)));
  const ci = { name: find('jmeno', 'name', 'zakaznik'), email: find('mail'), phone: find('telefon', 'phone', 'mobil'), balance: find('bod', 'razitk', 'points', 'stav') };
  const list = rows.slice(1).map((r, i) => ({ row: i + 2, name: (r[ci.name] ?? '').trim(), email: ci.email >= 0 ? (r[ci.email] ?? '').trim() : '', phone: ci.phone >= 0 ? (r[ci.phone] ?? '').trim() : '', balance: ci.balance >= 0 ? Math.max(0, Math.floor(Number((r[ci.balance] ?? '').replace(/\s/g, '').replace(',', '.')) || 0)) : 0 }));
  return { ci, list };
}

async function importCustomers(ctx: ActionContext & { program: ProgramDoc }, a: { csv: string; invite: boolean; dryRun: boolean }) {
  const { ci, list } = importRows(a.csv);
  if (ci.name < 0 || (ci.email < 0 && ci.phone < 0)) throw new HttpError(400, 'bad_csv', 'V prvním řádku musí být sloupce Jméno a E-mail nebo Telefon (volitelně Body).');
  const errors: { row: number; message: string }[] = [];
  const valid = list.filter((x) => {
    const m = !x.name ? 'chybí jméno' : !x.email && !x.phone ? 'chybí e-mail i telefon' : x.email && !z.string().email().safeParse(x.email).success ? 'neplatný e-mail' : null;
    if (m) errors.push({ row: x.row, message: m });
    return !m;
  });
  if (valid.length > 500) throw new HttpError(400, 'too_many', 'Najednou jde importovat nejvýš 500 zákazníků. Rozdělte soubor.');
  if (a.dryRun) return { dryRun: true, valid: valid.length, errors: errors.slice(0, 50), sample: valid.slice(0, 5) };
  let created = 0;
  const deadline = Date.now() + 50_000;
  let remaining = 0;
  for (const [i, x] of valid.entries()) {
    if (Date.now() > deadline) { remaining = valid.length - i; break; }
    try { await createAtTill(ctx, { name: x.name, email: x.email, phone: x.phone, initialBalance: x.balance, storeId: null, send: a.invite }); created++; } catch (e) { errors.push({ row: x.row, message: (e as Error).message }); }
  }
  return { dryRun: false, created, remaining, errors: errors.slice(0, 100) };
}

export async function runAction(name: string, raw: unknown, base: { uid: string; actor: Actor; storeId?: string | null; programId?: string | null }): Promise<{ result: unknown; events: string[]; program: ProgramDoc | null }> {
  const a = (ACTIONS as unknown as Record<string, ActionDef>)[name];
  if (!a || !Object.prototype.hasOwnProperty.call(ACTIONS, name)) throw new HttpError(404, 'unknown_action', 'Neznámá akce');
  const args = a.schema.parse(raw ?? {});
  const program = base.programId ? await P.requireProgram(base.uid, base.programId) : base.storeId ? await P.programForStore(base.uid, base.storeId, true) : null;
  if (!program && !a.free) throw new HttpError(404, 'program_not_found', 'Prodejna zatím nemá věrnostní program. Založte ho.');
  const ctx: ActionContext = { uid: base.uid, actor: base.actor, program, storeId: base.storeId ?? null, events: [] };
  const result = await a.run(ctx as ActionContext & { program: ProgramDoc }, args);
  return { result, events: ctx.events, program: ctx.program };
}
export { processEvents, describeRule, ruleSchema, rewardSchema, tierSchema, storeDoc };
