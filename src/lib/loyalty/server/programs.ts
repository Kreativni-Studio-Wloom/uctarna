import 'server-only';
import { z } from 'zod';
import { checkDesign, type DesignIssue } from '../colors';
import { configSchema, defaultConfig, mergeConfig, LOYALTY_URL, type ProgramConfig } from '../config';
import { cityFromAddress, slugAlternatives, slugify, slugProblem, STORE_PAGE_SLUGS } from '../slug';
import { col, compact, db, emit, HttpError, nowIso, programRef, rid, storeDoc, versionsCol, audit, type Actor, type ProgramDoc, type StorePage } from './core';
import { LOYALTY_AGREEMENT_VERSION, OPERATOR } from '@/lib/legal';

/** Verze zpracovatelské doložky pro věrnostní karty (pravni/dokumenty/vernostni-karty-podminky.md). */
export { LOYALTY_AGREEMENT_VERSION };

export class ConfigError extends HttpError {
  constructor(public issues: { path: string; message: string }[]) {
    super(400, 'invalid_config', issues.map((i) => i.message).slice(0, 3).join(' · '));
  }
}
export function parseConfig(input: unknown): ProgramConfig {
  const r = configSchema.safeParse(input);
  if (!r.success) throw new ConfigError(r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

/** Krátká cache v instanci: veřejné stránky a pokladna nečtou program z databáze pokaždé. */
const cache = new Map<string, { at: number; doc: ProgramDoc }>();
const CACHE_MS = 15_000;
export const dropProgramCache = (pid: string) => cache.delete(pid);

export async function getProgram(pid: string, fresh = false): Promise<ProgramDoc | null> {
  if (!/^[A-Za-z0-9]{8,40}$/.test(pid)) return null;
  const hit = cache.get(pid);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.doc;
  const snap = await programRef(pid).get();
  if (!snap.exists) return null;
  const doc = hydrate(snap.data() as ProgramDoc);
  if (cache.size > 300) cache.clear();
  cache.set(pid, { at: Date.now(), doc });
  return doc;
}
/** Doplní výchozí hodnoty polí přidaných v novější verzi aplikace. */
export function hydrate(d: ProgramDoc): ProgramDoc {
  const fill = (c: ProgramConfig | null) => (c ? (configSchema.safeParse(c).data ?? c) : null);
  return { ...d, draft: fill(d.draft)!, published: fill(d.published), legacy: d.legacy ? { ...d.legacy, config: fill(d.legacy.config)! } : null };
}

export async function requireProgram(uid: string, pid: string, fresh = true): Promise<ProgramDoc> {
  const p = await getProgram(pid, fresh);
  if (!p || p.ownerUid !== uid) throw new HttpError(404, 'program_not_found', 'Věrnostní program nenalezen');
  return p;
}

/** Program prodejny. Ověřuje vlastníka i to, že prodejna k programu opravdu patří. */
export async function programForStore(uid: string, storeId: string, fresh = false): Promise<ProgramDoc | null> {
  const store = await storeDoc(uid, storeId).get();
  if (!store.exists) throw new HttpError(404, 'store_not_found', 'Prodejna nenalezena');
  const pid = store.data()?.loyalty?.programId as string | undefined;
  if (!pid) return null;
  const p = await getProgram(pid, fresh);
  return p && p.ownerUid === uid && p.storeIds.includes(storeId) ? p : null;
}
export async function requireProgramForStore(uid: string, storeId: string, fresh = true): Promise<ProgramDoc> {
  const p = await programForStore(uid, storeId, fresh);
  if (!p) throw new HttpError(404, 'program_not_found', 'Prodejna zatím nemá věrnostní program. Založte ho v části Věrnostní karty.');
  return p;
}

export const isRunning = (p: Pick<ProgramDoc, 'status' | 'published' | 'endsAt'>) => !!p.published && (p.status === 'active' || (p.status === 'ending' && (!p.endsAt || p.endsAt > nowIso())));
/** Nové registrace přijímá jen běžící program, ne ten, který už dobíhá. */
export const acceptsMembers = (p: ProgramDoc) => p.status === 'active' && !!p.published;

/** Pravidla platná pro kartu: karta založená před změnou může dobíhat podle starých pravidel. */
export function configForCard(p: ProgramDoc, createdAt: string, now = nowIso()): ProgramConfig {
  const live = p.published ?? p.draft;
  if (p.legacy && now < p.legacy.until && createdAt < p.legacy.before) return { ...p.legacy.config, design: live.design, terms: live.terms, name: live.name };
  return live;
}

/** Prodejny, které majitel mezitím nesmazal. Zápis do smazané by ji založil znovu jako prázdnou. */
export async function existingStores(p: Pick<ProgramDoc, 'ownerUid' | 'storeIds'>): Promise<string[]> {
  if (!p.storeIds.length) return [];
  const snaps = await db.getAll(...p.storeIds.map((s) => storeDoc(p.ownerUid, s)), { fieldMask: ['name'] });
  return snaps.filter((s) => s.exists).map((s) => s.id);
}

/** Údaj na prodejně, podle kterého pokladna pozná zapnutý program (žádný dotaz navíc). */
function syncStores(batch: FirebaseFirestore.WriteBatch, p: ProgramDoc, removed: string[] = []) {
  const live = p.published ?? p.draft;
  for (const sid of p.storeIds) batch.set(storeDoc(p.ownerUid, sid), { loyalty: { programId: p.id, enabled: isRunning(p), name: live.name, lateAttachHours: live.lateAttachHours } }, { merge: true });
  for (const sid of removed) batch.set(storeDoc(p.ownerUid, sid), { loyalty: null }, { merge: true });
}

export async function listStoresOf(uid: string) {
  const snap = await db.collection(`users/${uid}/stores`).get();
  return snap.docs.map((d) => {
    const s = d.data();
    return { id: d.id, name: (s.name as string) ?? 'Prodejna', companyName: (s.companyName as string) ?? '', ico: (s.ico as string) ?? '', address: (s.companyAddress as string) ?? '', programId: (s.loyalty?.programId as string) ?? null, brandHue: (s.brandHue as number) ?? null };
  });
}

export async function createProgram(uid: string, input: { storeIds: string[]; name?: string; config?: unknown }, actor: Actor): Promise<ProgramDoc> {
  const stores = await listStoresOf(uid);
  const chosen = stores.filter((s) => input.storeIds.includes(s.id));
  if (!chosen.length || chosen.length !== new Set(input.storeIds).size) throw new HttpError(404, 'store_not_found', 'Prodejna nenalezena');
  const taken = chosen.find((s) => s.programId);
  if (taken) throw new HttpError(409, 'store_has_program', `Prodejna ${taken.name} už věrnostní program má.`);
  const first = chosen[0];
  const name = (input.name || first.name).trim().slice(0, 60);
  const base = mergeConfig(defaultConfig(name), {
    design: { contact: { address: first.address } },
    terms: { operator: { name: first.companyName || first.name, ico: first.ico, address: first.address } },
  });
  const now = nowIso();
  const p: ProgramDoc = {
    id: rid(16), ownerUid: uid, storeIds: chosen.map((s) => s.id), status: 'off', slug: null, storePages: {},
    draft: parseConfig(input.config ? mergeConfig(base, input.config) : base), published: null, version: 0, draftRev: 1, legacy: null,
    createdAt: now, updatedAt: now, publishedAt: null, endsAt: null, members: 0, webhookSecret: rid(40),
    plan: { tier: 'free', maxMembers: 20_000, maxMessagesPerMonth: 5_000 }, agreement: null, messages: { month: now.slice(0, 7), sent: 0 },
  };
  await db.runTransaction(async (t) => {
    const snaps = await Promise.all(p.storeIds.map((s) => t.get(storeDoc(uid, s))));
    if (snaps.some((s) => s.data()?.loyalty?.programId)) throw new HttpError(409, 'store_has_program', 'Prodejna už věrnostní program má.');
    t.set(programRef(p.id), compact(p));
    for (const sid of p.storeIds) t.set(storeDoc(uid, sid), { loyalty: { programId: p.id, enabled: false, name, lateAttachHours: 24 } }, { merge: true });
    audit(t, p.id, actor, 'program.create', `Založen program „${name}“`);
  });
  return p;
}

/** Úprava konceptu. `rev` hlídá, aby si dvě okna navzájem nepřepsala změny. */
export async function updateDraft(p: ProgramDoc, patch: unknown, actor: Actor, opts: { rev?: number; replace?: boolean; detail?: string } = {}): Promise<ProgramDoc> {
  const next = await db.runTransaction(async (t) => {
    const cur = hydrate((await t.get(programRef(p.id))).data() as ProgramDoc);
    if (opts.rev !== undefined && opts.rev !== cur.draftRev) throw new HttpError(409, 'draft_changed', 'Nastavení mezitím někdo změnil. Načtěte stránku znovu.');
    const draft = parseConfig(opts.replace ? patch : mergeConfig(cur.draft, patch));
    // Logo vyměněné jen podle ID (MCP): rozbor barev musí patřit k novému obrázku.
    if (draft.design.logo !== cur.draft.design.logo && JSON.stringify(draft.design.logoInfo) === JSON.stringify(cur.draft.design.logoInfo)) draft.design.logoInfo = (await (await import('./assets')).assetInfo(draft.design.logo))?.logo ?? null;
    const doc: ProgramDoc = { ...cur, draft, draftRev: cur.draftRev + 1, updatedAt: nowIso() };
    t.update(programRef(p.id), { draft: compact(draft), draftRev: doc.draftRev, updatedAt: doc.updatedAt });
    // Editor ukládá průběžně; do historie jdou jen změny s popisem (pravidla, odměny, MCP).
    if (opts.detail) audit(t, p.id, actor, 'program.draft', opts.detail);
    return doc;
  });
  dropProgramCache(p.id);
  return next;
}

const RULE_KEYS = ['mode', 'points', 'stamps', 'expiryMonths', 'rules', 'combine', 'combineWithRewards', 'combineWithManual', 'rewards', 'tiers', 'excluded'] as const;
/** Co se publikováním změní na pravidlech (kvůli upozornění zákazníků a dobíhání starých pravidel). */
export function changedRules(a: ProgramConfig | null, b: ProgramConfig): string[] {
  if (!a) return [];
  const labels: Record<(typeof RULE_KEYS)[number], string> = { mode: 'režim', points: 'sbírání bodů', stamps: 'razítka', expiryMonths: 'platnost bodů', rules: 'automatické slevy', combine: 'slučování slev', combineWithRewards: 'slučování s odměnami', combineWithManual: 'slučování s ruční slevou', rewards: 'odměny', tiers: 'úrovně', excluded: 'vyloučené zboží' };
  return RULE_KEYS.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => labels[k]);
}

export interface PublishCheck {
  blockers: string[];
  issues: DesignIssue[];
  changedRules: string[];
  needsAgreement: boolean;
}
export async function checkPublish(p: ProgramDoc): Promise<PublishCheck> {
  const blockers: string[] = [];
  if (!p.slug) blockers.push('Zvolte adresu stránky.');
  const op = p.draft.terms.operator;
  if (!op.name || !op.address) blockers.push('Doplňte provozovatele programu (název a sídlo) – uvádí se v podmínkách a zásadách ochrany údajů.');
  if (!op.email && !p.draft.design.contact.email) blockers.push('Doplňte kontaktní e-mail, na který se zákazníci obrátí.');
  if (p.draft.mode === 'stamps' && !p.draft.stamps.slots.length && !p.draft.rewards.some((r) => r.active) && !p.draft.rules.some((r) => r.active)) blockers.push('Přidejte slevu na některé políčko kartičky, nebo odměnu za razítka.');
  const logo = p.draft.design.logo ? await assetSize(p.draft.design.logo) : null;
  return { blockers, issues: checkDesign(p.draft.design, p.draft.tiers, logo), changedRules: changedRules(p.published, p.draft), needsAgreement: p.agreement?.version !== LOYALTY_AGREEMENT_VERSION };
}
async function assetSize(id: string) {
  const s = await col.assets().doc(id).get();
  return s.exists ? { width: s.data()!.srcWidth as number, height: s.data()!.srcHeight as number } : null;
}

export async function publish(p: ProgramDoc, actor: Actor, opts: { acceptAgreement?: boolean; note?: string; transition?: 'convert' | 'finish'; transitionDays?: number; notify?: boolean } = {}): Promise<{ program: ProgramDoc; eventId: string }> {
  const check = await checkPublish(p);
  if (check.blockers.length) throw new HttpError(400, 'not_ready', check.blockers.join(' '));
  if (check.needsAgreement && !opts.acceptAgreement) throw new HttpError(400, 'agreement_required', `Před publikováním potvrďte podmínky věrnostních karet pro podniky (${OPERATOR.web}/vernostni-karty-podminky).`);
  const storeIds = await existingStores(p);
  if (!storeIds.length) throw new HttpError(400, 'no_store', 'Program nemá žádnou prodejnu. Přidejte ho k některé z existujících.');
  let eventId = '';
  const next = await db.runTransaction(async (t) => {
    const cur = hydrate((await t.get(programRef(p.id))).data() as ProgramDoc);
    const now = nowIso();
    const rulesChanged = changedRules(cur.published, cur.draft);
    const version = cur.version + 1;
    const legacy = opts.transition === 'finish' && rulesChanged.length && cur.published
      ? { config: cur.published, until: new Date(Date.now() + (opts.transitionDays ?? 30) * 86_400_000).toISOString(), before: now }
      : cur.legacy && cur.legacy.until > now ? cur.legacy : null;
    const doc: ProgramDoc = {
      ...cur, storeIds: cur.storeIds.filter((s) => storeIds.includes(s)), published: cur.draft, version, publishedAt: now, updatedAt: now, legacy,
      status: cur.status === 'off' ? 'active' : cur.status,
      agreement: check.needsAgreement ? { version: LOYALTY_AGREEMENT_VERSION, acceptedAt: now, uid: actor.uid ?? cur.ownerUid, source: actor.source } : cur.agreement,
    };
    t.set(programRef(p.id), compact(doc));
    t.set(versionsCol(p.id).doc(String(version).padStart(6, '0')), compact({ version, at: now, config: doc.published, note: (opts.note ?? '').slice(0, 300), actorUid: actor.uid, source: actor.source, changedRules: rulesChanged }));
    syncStores(t as unknown as FirebaseFirestore.WriteBatch, doc);
    audit(t, p.id, actor, 'program.publish', `Publikována verze ${version}${rulesChanged.length ? ` (změna: ${rulesChanged.join(', ')})` : ''}`);
    eventId = emit(t, 'program.updated', p.id, null, { version, rulesChanged, notify: opts.notify === true && rulesChanged.length > 0, cursor: '' });
    return doc;
  });
  dropProgramCache(p.id);
  return { program: next, eventId };
}

export async function listVersions(pid: string, limit = 30) {
  const snap = await versionsCol(pid).orderBy('version', 'desc').limit(limit).get();
  return snap.docs.map((d) => ({ version: d.data().version as number, at: d.data().at as string, note: d.data().note as string, source: d.data().source as string, changedRules: (d.data().changedRules as string[]) ?? [] }));
}
/** Vrátí starší verzi do konceptu; zákazníci ji uvidí až po publikování. */
export async function revertTo(p: ProgramDoc, version: number, actor: Actor) {
  const snap = await versionsCol(p.id).doc(String(version).padStart(6, '0')).get();
  if (!snap.exists) throw new HttpError(404, 'version_not_found', `Verze ${version} neexistuje.`);
  return updateDraft(p, snap.data()!.config, actor, { replace: true, detail: `Koncept vrácen na verzi ${version}` });
}

export async function setStatus(p: ProgramDoc, status: 'active' | 'off' | 'ending', actor: Actor, opts: { days?: number } = {}): Promise<ProgramDoc> {
  if (status !== 'off' && !p.published) throw new HttpError(400, 'not_published', 'Program nejdřív publikujte.');
  const endsAt = status === 'ending' ? new Date(Date.now() + Math.max(7, Math.min(365, opts.days ?? 30)) * 86_400_000).toISOString() : null;
  const doc: ProgramDoc = { ...p, storeIds: await existingStores(p), status, endsAt, updatedAt: nowIso() };
  const b = db.batch();
  b.update(programRef(p.id), { storeIds: doc.storeIds, status, endsAt, updatedAt: doc.updatedAt });
  syncStores(b, doc);
  audit(b, p.id, actor, 'program.status', status === 'active' ? 'Program zapnut' : status === 'off' ? 'Program vypnut' : `Program se ukončuje, body lze čerpat do ${endsAt!.slice(0, 10)}`);
  if (status === 'ending') emit(b, 'program.updated', p.id, null, { ending: endsAt, notify: true, cursor: '' });
  await b.commit();
  dropProgramCache(p.id);
  return doc;
}

export async function setStores(p: ProgramDoc, storeIds: string[], actor: Actor): Promise<ProgramDoc> {
  const ids = [...new Set(storeIds)];
  if (!ids.length) throw new HttpError(400, 'no_store', 'Program musí mít aspoň jednu prodejnu.');
  const stores = await listStoresOf(p.ownerUid);
  for (const sid of ids) {
    const s = stores.find((x) => x.id === sid);
    if (!s) throw new HttpError(404, 'store_not_found', 'Prodejna nenalezena');
    if (s.programId && s.programId !== p.id) throw new HttpError(409, 'store_has_program', `Prodejna ${s.name} patří k jinému programu.`);
  }
  const removed = p.storeIds.filter((s) => !ids.includes(s) && stores.some((x) => x.id === s));
  const storePages = Object.fromEntries(Object.entries(p.storePages).filter(([sid]) => ids.includes(sid)));
  const doc: ProgramDoc = { ...p, storeIds: ids, storePages, updatedAt: nowIso() };
  const b = db.batch();
  b.update(programRef(p.id), { storeIds: ids, storePages, updatedAt: doc.updatedAt });
  syncStores(b, doc, removed);
  audit(b, p.id, actor, 'program.stores', `Prodejny programu: ${stores.filter((s) => ids.includes(s.id)).map((s) => s.name).join(', ')}`);
  await b.commit();
  dropProgramCache(p.id);
  return doc;
}

/* ————— Adresa ————— */

async function slugFree(slug: string, pid: string | null) {
  const s = await col.slugs().doc(slug).get();
  return !s.exists || s.data()!.programId === pid;
}
export async function checkSlug(raw: string, p: Pick<ProgramDoc, 'id' | 'draft'> | null) {
  const slug = slugify(raw);
  const problem = slugProblem(slug, p?.draft.name);
  const free = !problem && (await slugFree(slug, p?.id ?? null));
  let suggestions: string[] = [];
  if (!free) {
    const candidates = slugAlternatives(problem ? p?.draft.name || raw : slug, [cityFromAddress(p?.draft.design.contact.address)]);
    for (const c of candidates) {
      if (suggestions.length >= 3) break;
      if (!slugProblem(c, p?.draft.name) && (await slugFree(c, p?.id ?? null))) suggestions.push(c);
    }
  } else suggestions = [];
  return { slug, available: free, reason: problem ?? (free ? null : `Název „${slug}“ už používá jiný obchod.`), suggestions, url: `${LOYALTY_URL}/${slug}` };
}

/** Změní adresu. Stará zůstane navždy rezervovaná pro tento program a přesměrovává (301). */
export async function setSlug(p: ProgramDoc, raw: string, actor: Actor): Promise<ProgramDoc> {
  const slug = slugify(raw);
  const problem = slugProblem(slug, p.draft.name);
  if (problem) throw new HttpError(400, 'bad_slug', problem);
  await db.runTransaction(async (t) => {
    const ref = col.slugs().doc(slug);
    const [s, cur] = await Promise.all([t.get(ref), t.get(programRef(p.id))]);
    if (s.exists && s.data()!.programId !== p.id) throw new HttpError(409, 'slug_taken', `Název „${slug}“ už používá jiný obchod.`);
    const old = cur.data()!.slug as string | null;
    t.set(ref, { programId: p.id, at: nowIso() });
    t.update(programRef(p.id), { slug, updatedAt: nowIso() });
    if (old !== slug) audit(t, p.id, actor, 'program.slug', old ? `Adresa změněna z „${old}“ na „${slug}“` : `Nastavena adresa „${slug}“`);
  });
  dropProgramCache(p.id);
  return { ...p, slug };
}

const slugCache = new Map<string, { at: number; pid: string | null }>();
export async function programBySlug(slug: string): Promise<{ program: ProgramDoc; redirect: string | null } | null> {
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return null;
  const hit = slugCache.get(slug);
  let pid = hit && Date.now() - hit.at < 60_000 ? hit.pid : undefined;
  if (!pid) {
    const s = await col.slugs().doc(slug).get();
    pid = s.exists ? (s.data()!.programId as string) : null;
    if (slugCache.size > 1000) slugCache.clear();
    if (pid) slugCache.set(slug, { at: Date.now(), pid });
  }
  if (!pid) return null;
  const program = await getProgram(pid);
  if (!program || !program.slug) return null;
  return { program, redirect: program.slug === slug ? null : program.slug };
}

export const storePageSchema = z.object({ slug: z.string().max(60), name: z.string().trim().min(1).max(80), address: z.string().trim().max(200).default(''), hours: z.string().trim().max(500).default('') });
export async function setStorePage(p: ProgramDoc, storeId: string, input: z.infer<typeof storePageSchema> | null, actor: Actor): Promise<ProgramDoc> {
  if (!p.storeIds.includes(storeId)) throw new HttpError(404, 'store_not_found', 'Prodejna není v programu');
  const pages: Record<string, StorePage> = { ...p.storePages };
  if (!input) delete pages[storeId];
  else {
    const slug = slugify(input.slug || input.name);
    if (slug.length < 2 || STORE_PAGE_SLUGS.has(slug)) throw new HttpError(400, 'bad_slug', `Název „${slug}“ v adrese nejde použít.`);
    if (Object.entries(pages).some(([sid, s]) => sid !== storeId && s.slug === slug)) throw new HttpError(409, 'slug_taken', 'Stejnou adresu už má jiná prodejna.');
    pages[storeId] = { slug, name: input.name, address: input.address, hours: input.hours };
  }
  await programRef(p.id).update({ storePages: pages, updatedAt: nowIso() });
  await audit(null, p.id, actor, 'program.storePage', input ? `Stránka prodejny ${input.name}` : 'Stránka prodejny zrušena');
  dropProgramCache(p.id);
  return { ...p, storePages: pages };
}

export const programUrl = (p: Pick<ProgramDoc, 'slug'>, path = '') => `${process.env.LOYALTY_BASE_URL?.replace(/\/$/, '') || LOYALTY_URL}/${p.slug ?? ''}${path}`;
