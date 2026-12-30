import 'server-only';
import { loyaltyReturn, type ReturnBasis } from '../returns';
import type { ReturnLine } from '@/lib/receiptReturn';
import { returnTerms } from '../engine';
import { randomBytes } from 'node:crypto';
import { emptyCardState, formatBalance, type CardState, type ProgramConfig, type SaleLoyalty } from '../config';
import { dynamicQr, dynamicSlot, generateCardNumber, generateToken, isCardNumber, parseLoyaltyCode, signToLetters, staticQr } from '../codes';
import { activeRewards, autoRules, convertUnit, credit, debit, debitFrom, evaluate, expireLots, expiryDay, hasSlots, pragueParts, refundLots, STAMP_RULE, tierFor, type EngineLine } from '../engine';
import { leaveFootprint } from './footprint';
import { acceptsMembers, configForCard, getProgram, hydrate, isRunning } from './programs';
import { audit, cardsCol, col, compact, db, emit, FieldValue, hmac, HttpError, keepsFootprint, normEmail, normName, normPhone, nowIso, outboxPath, programRef, rid, saleDoc, txCol, type Actor, type CardDoc, type ProgramDoc, type Transaction, type TxDoc, type TxType } from './core';

/* Karty: založení, načtení na pokladně, připsání po zaplacení, vrácení po stornu, ruční úpravy. */

const HOLD_MS = 10 * 60_000;

/* ————— Kódy ————— */

const codeRef = (key: string) => col.codes().doc(key);
export const dynamicCodeFor = (token: string, now = Date.now(), shift = 0) => signToLetters(hmac('dynamic-qr', `${token}:${dynamicSlot(now) + shift}`));
export const qrContent = (card: Pick<CardDoc, 'token'>, config: Pick<ProgramConfig, 'dynamicQr'>, now = Date.now()) => (config.dynamicQr ? dynamicQr(card.token, dynamicCodeFor(card.token, now)) : staticQr(card.token));

export interface NewCard {
  customerId?: string | null;
  name: string;
  email?: string;
  phone?: string;
  lang?: 'cs' | 'en';
  source: CardDoc['source'];
  verified?: boolean;
  marketing?: boolean;
  terms?: boolean;
  referredBy?: string | null;
  birthday?: string | null;
  /** Předtištěná fyzická karta: použije se její číslo */
  number?: string;
  initialBalance?: number;
}

/** Připraví dokument karty; číslo i token jsou náhodné a jejich obsazenost ověří transakce. */
export function newCardDoc(p: ProgramDoc, input: NewCard): CardDoc {
  const now = nowIso();
  const config = p.published ?? p.draft;
  return {
    id: rid(22), programId: p.id, customerId: input.customerId ?? null,
    number: input.number ?? generateCardNumber(randomBytes), token: generateToken(randomBytes), authToken: rid(32), status: 'active',
    name: input.name.trim().slice(0, 80), nameKey: normName(input.name), email: normEmail(input.email ?? ''), phone: normPhone(input.phone ?? ''), lang: input.lang ?? 'cs',
    state: emptyCardState(config.mode), tierId: tierFor(config, 0)?.id ?? null,
    verified: input.verified ?? false, marketing: input.marketing ?? false, termsVersion: input.terms ? p.version : 0, termsAt: input.terms ? now : null,
    source: input.source, welcome: config.welcome.amount > 0 ? 'pending' : 'none', referredBy: input.referredBy ?? null, referral: input.referredBy ? 'pending' : 'none',
    birthday: input.birthday ? input.birthday.slice(5) : null, birthdayYear: null, birthdaySetAt: input.birthday ? now : null, hold: null, recent: [], spentTotal: 0, savedTotal: 0,
    createdAt: now, updatedAt: now, lastPurchaseAt: null, activeAt: now, reactivatedAt: null, expiryNoticeFor: null, retentionNoticeAt: null, galleryVersion: null,
  };
}

/** Založí kartu. Jeden zákazník má u programu nejvýš jednu kartu (hlídá ji doc `loyaltyCodes/c_…`). */
export async function createCard(p: ProgramDoc, input: NewCard, actor: Actor): Promise<{ card: CardDoc; created: boolean; eventId?: string }> {
  if (!acceptsMembers(p)) throw new HttpError(409, 'program_off', 'Program teď nové karty nezakládá.');
  if (p.members >= p.plan.maxMembers) throw new HttpError(409, 'member_limit', 'Program dosáhl limitu počtu členů.');
  for (let attempt = 0; attempt < 5; attempt++) {
    const card = newCardDoc(p, input);
    const res = await db.runTransaction(async (t) => {
      const link = card.customerId ? codeRef(`c_${p.id}_${card.customerId}`) : null;
      const [num, tok, own] = await Promise.all([t.get(codeRef(card.number)), t.get(codeRef(card.token)), link ? t.get(link) : null]);
      if (own?.exists) {
        const ex = await t.get(cardsCol(p.id).doc(own.data()!.cardId as string));
        if (ex.exists && ex.data()!.status !== 'deleted') return { card: ex.data() as CardDoc, created: false };
      }
      if (input.number) {
        // Fyzická karta: číslo musí patřit k sérii tohoto programu a být volné.
        if (!num.exists || num.data()!.programId !== p.id) throw new HttpError(404, 'card_unknown', 'Tohle číslo karty neznáme.');
        if (num.data()!.cardId) throw new HttpError(409, 'card_used', 'Fyzická karta už patří jinému zákazníkovi.');
      } else if (num.exists) return null;
      if (tok.exists) return null;
      let saved = card;
      if (input.initialBalance && input.initialBalance > 0) saved = { ...card, state: credit(card.state, Math.floor(input.initialBalance), expiryDay(p.published ?? p.draft, new Date())) };
      t.set(cardsCol(p.id).doc(card.id), compact(saved));
      t.set(codeRef(card.number), { programId: p.id, cardId: card.id, kind: input.number ? 'physical' : 'number', at: card.createdAt });
      t.set(codeRef(card.token), { programId: p.id, cardId: card.id, kind: 'token', at: card.createdAt });
      if (link) t.set(link, { programId: p.id, cardId: card.id, kind: 'customer', at: card.createdAt });
      t.update(programRef(p.id), { members: FieldValue.increment(1) });
      if (saved.state.balance > 0) {
        writeTx(t, p.id, txDoc(saved, { type: 'import', delta: saved.state.balance, earned: saved.state.balance, note: 'Počáteční stav', actor }));
        audit(t, p.id, actor, 'card.initial', `Počáteční stav ${formatBalance(saved.state.balance, saved.state.unit)}`, { cardId: card.id, amount: saved.state.balance });
      }
      const eventId = emit(t, 'card.created', p.id, card.id, { source: card.source.type });
      return { card: saved, created: true, eventId };
    });
    if (res) return res;
  }
  throw new HttpError(500, 'card_failed', 'Kartu se nepodařilo založit. Zkuste to znovu.');
}

export async function getCard(pid: string, cardId: string): Promise<CardDoc | null> {
  if (!/^[A-Za-z0-9]{10,40}$/.test(cardId)) return null;
  const s = await cardsCol(pid).doc(cardId).get();
  return s.exists ? (s.data() as CardDoc) : null;
}
export async function requireCard(pid: string, cardId: string): Promise<CardDoc> {
  const c = await getCard(pid, cardId);
  if (!c || c.status === 'deleted') throw new HttpError(404, 'card_not_found', 'Karta nenalezena');
  return c;
}

/** Najde kartu podle načteného obsahu. Vrací jen karty daného programu. */
export async function resolveCode(p: ProgramDoc, raw: string): Promise<{ card: CardDoc; live: boolean } | { unassigned: string }> {
  const code = parseLoyaltyCode(raw);
  if (!code) throw new HttpError(404, 'not_a_card', 'Tohle není věrnostní karta.');
  if (code.kind === 'link') throw new HttpError(400, 'status_qr', 'Tenhle malý QR kód jen ukazuje stav bodů. Načtěte velký kód karty.');
  const config = p.published ?? p.draft;
  if (code.kind === 'qr' && config.dynamicQr) throw new HttpError(400, 'static_refused', 'Program používá proměnlivý QR kód. Ať zákazník otevře kartu na webu, nebo načtěte čárový kód.');
  if (code.kind === 'dynamic' && ![0, -1, 1].some((s) => dynamicCodeFor(code.token, Date.now(), s) === code.sign)) throw new HttpError(400, 'code_expired', 'Platnost QR kódu vypršela. Ať zákazník kartu otevře znovu.');
  const key = code.kind === 'number' ? code.number : code.token;
  const s = await codeRef(key).get();
  const d = s.data();
  if (!d || d.programId !== p.id) throw new HttpError(404, 'card_other', d ? 'Karta patří jinému obchodu.' : 'Kartu neznáme. Zkontrolujte číslo.');
  if (d.replaced) throw new HttpError(410, 'card_replaced', 'Kód této karty byl zrušen a nahrazen novým.');
  if (!d.cardId) return { unassigned: key };
  let card = await getCard(p.id, d.cardId as string);
  if (card?.status === 'merged' && card.mergedInto) card = await getCard(p.id, card.mergedInto);
  if (!card || card.status === 'deleted') throw new HttpError(404, 'card_not_found', 'Karta byla zrušena.');
  return { card, live: code.kind === 'dynamic' };
}

/** Kód pro budoucí výpis v seznamu / tisk. */
export const isNumber = isCardNumber;

/* ————— Pohled pro pokladnu ————— */

/** Nastavení potřebné k výpočtu v košíku; vzhled ani texty pokladna nepotřebuje. */
export function posConfig(c: ProgramConfig) {
  const { design, terms, webhook, ...rest } = c;
  void design; void terms; void webhook;
  return rest;
}
export type PosConfig = ReturnType<typeof posConfig>;

export function posCard(p: ProgramDoc, card: CardDoc, holdBy: string | null = null) {
  const config = configForCard(p, card.createdAt);
  const state = expireLots(convertUnit(card.state, config), pragueParts(new Date()).day).card;
  return {
    programId: p.id, cardId: card.id, name: card.name || 'Bez jména', number: card.number, verified: card.verified, status: card.status, blockedReason: card.blockedReason ?? null,
    // Proměnlivý QR: opsané nebo vyfocené číslo jen sbírá body. Odměna chce aktuální QR, nebo PIN vedoucího.
    needsPin: (p.published ?? p.draft).dynamicQr && !(card.hold?.qr && Date.parse(card.hold.until) > Date.now()),
    contact: maskContact(card), emailHint: maskContact({ email: card.email, phone: '' }), hasAccount: !!card.customerId, state: { balance: state.balance, lifetime: state.lifetime, counters: state.counters, granted: state.granted, pending: state.pending ?? 0, purchases: state.purchases, unit: state.unit },
    tierName: config.tiers.find((x) => x.id === tierFor(config, state.lifetime)?.id)?.name ?? null, config: posConfig(config), heldBy: holdBy,
  };
}
export type PosCard = ReturnType<typeof posCard>;

/** Pokladní vidí jen tolik, aby poznala správného člověka. */
export function maskContact(c: Pick<CardDoc, 'email' | 'phone'>): string {
  if (c.phone) return `${c.phone.slice(0, 4)} ••• ••${c.phone.slice(-3)}`;
  if (!c.email) return '';
  const [u, d] = c.email.split('@');
  return `${u.slice(0, 2)}•••@${d}`;
}

/** Rezervuje kartu pro otevřený košík, aby dvě pokladny neuplatnily stejnou slevu. */
export async function holdCard(p: ProgramDoc, cardId: string, session: string, storeId: string, force = false, qr = false): Promise<{ card: CardDoc; heldBy: string | null }> {
  return db.runTransaction(async (t) => {
    const ref = cardsCol(p.id).doc(cardId);
    const card = (await t.get(ref)).data() as CardDoc | undefined;
    if (!card || card.status === 'deleted') throw new HttpError(404, 'card_not_found', 'Karta nenalezena');
    if (card.status === 'blocked') throw new HttpError(403, 'card_blocked', card.blockedReason ? `Karta je zablokovaná: ${card.blockedReason}` : 'Karta je zablokovaná.');
    const now = Date.now();
    if (!force && card.hold && card.hold.session !== session && Date.parse(card.hold.until) > now) return { card, heldBy: card.hold.storeId };
    // Jednou ukázaný QR platí po dobu rezervace na téže pokladně (obnovení stránky, odložený nákup).
    const proven = qr || (card.hold?.session === session && !!card.hold.qr && Date.parse(card.hold.until) > now);
    const hold = { session, storeId, until: new Date(now + HOLD_MS).toISOString(), ...(proven ? { qr: true } : {}) };
    t.update(ref, { hold });
    return { card: { ...card, hold }, heldBy: null };
  });
}
export async function releaseCard(pid: string, cardId: string, session: string): Promise<void> {
  await db.runTransaction(async (t) => {
    const ref = cardsCol(pid).doc(cardId);
    const card = (await t.get(ref)).data() as CardDoc | undefined;
    if (card?.hold?.session === session) t.update(ref, { hold: null });
  });
}

/** Hledání na pokladně: číslo karty, telefon, e-mail nebo začátek jména. */
export async function searchCards(pid: string, q: string, max = 8): Promise<CardDoc[]> {
  const s = q.trim();
  if (s.length < 3) return [];
  const digits = s.replace(/\D/g, '');
  const queries: FirebaseFirestore.Query[] = [];
  if (digits.length === 13) queries.push(cardsCol(pid).where('number', '==', digits).limit(1));
  if (digits.length >= 6) queries.push(cardsCol(pid).where('phone', '>=', normPhone(s)).where('phone', '<', `${normPhone(s)}\uf8ff`).limit(max));
  if (s.includes('@')) queries.push(cardsCol(pid).where('email', '>=', normEmail(s)).where('email', '<', `${normEmail(s)}\uf8ff`).limit(max));
  else if (/^[\w.+-]{3,}$/.test(s) && /[._+\d]/.test(s)) queries.push(cardsCol(pid).where('email', '>=', normEmail(s)).where('email', '<', `${normEmail(s)}\uf8ff`).limit(max));
  if (!s.includes('@') && /\p{L}/u.test(s)) queries.push(cardsCol(pid).where('nameKey', '>=', normName(s)).where('nameKey', '<', `${normName(s)}\uf8ff`).limit(max));
  const out = new Map<string, CardDoc>();
  for (const r of await Promise.all(queries.map((x) => x.get()))) for (const d of r.docs) if (['active', 'blocked'].includes(d.data().status)) out.set(d.id, d.data() as CardDoc);
  return [...out.values()].slice(0, max);
}

/* ————— Transakce karty ————— */

function txDoc(card: CardDoc, o: { type: TxType; delta: number; actor: Actor; id?: string; at?: string } & Omit<Partial<TxDoc>, 'actor'>): TxDoc {
  const at = o.at ?? nowIso();
  const { type, delta, actor, id, ...rest } = o;
  return {
    id: id ?? rid(20), cardId: card.id, type, storeId: null, storeName: '', saleId: null, receiptNo: null, amount: 0, earned: 0, spent: 0, delta,
    balanceAfter: card.state.balance, unit: card.state.unit, discounts: [], counts: {}, grantedDelta: {}, purchase: 0, exp: '', used: [], welcomeAmount: 0, referral: null,
    reversedAt: null, reverseReason: null, reversalBalance: null, late: false, note: '', ...rest, at, cardAt: `${card.id}_${at}`, actor: actor.source,
  };
}
const writeTx = (t: Transaction, pid: string, tx: TxDoc) => t.set(txCol(pid).doc(tx.id), compact(tx));

/** Uloží nový stav karty a zařadí událost pro všechny kanály. */
function saveCard(t: Transaction, card: CardDoc, before: CardDoc, config: ProgramConfig, change: Record<string, unknown>): { card: CardDoc; eventId: string } {
  const tier = tierFor(config, card.state.lifetime);
  const extra = card.state.balance - before.state.balance;
  // Bonusová a ručně připsaná razítka: slevu z políčka, na které dosáhnou, dá až příští nákup.
  if (hasSlots(config) && extra > 0 && ['adjust', 'welcome', 'birthday', 'referral'].includes(String(change.reason))) card = { ...card, state: { ...card.state, pending: (card.state.pending ?? 0) + extra } };
  const next: CardDoc = { ...card, tierId: tier?.id ?? null, updatedAt: nowIso() };
  t.set(cardsCol(card.programId).doc(card.id), compact(next));
  const unlocked = activeRewards(config).filter((r) => r.cost <= next.state.balance && r.cost > before.state.balance).map((r) => r.name);
  const eventId = emit(t, 'card.updated', card.programId, card.id, { balance: next.state.balance, delta: next.state.balance - before.state.balance, tierUp: tier && tier.id !== before.tierId && next.state.lifetime > before.state.lifetime ? tier.name : null, unlocked, ...change });
  return { card: next, eventId };
}

/** Karta s dopočítanou expirací a převedeným režimem – výchozí bod každé změny. */
function freshState(t: Transaction, p: ProgramDoc, card: CardDoc, config: ProgramConfig): CardDoc {
  let state = convertUnit({ ...card.state, granted: card.state.granted ?? {} }, config);
  const ex = expireLots(state, pragueParts(new Date()).day);
  if (ex.expired > 0) {
    state = ex.card;
    writeTx(t, p.id, txDoc({ ...card, state }, { type: 'expire', delta: -ex.expired, note: 'Propadlé body', actor: { uid: null, source: 'system' } }));
  }
  return { ...card, state };
}

type SaleData = { returnedUnits?: number[]; returnOf?: string; items?: { productId?: string; productName?: string; price?: number; quantity?: number }[]; discountAmount?: number; tipAmount?: number | null; currency?: string; eurRate?: number | null; isTest?: boolean; isRefund?: boolean; stornoOf?: string; storno?: unknown; loyalty?: SaleLoyalty & { settledAt?: string }; receiptNo?: string; documentId?: string; createdAt?: { toDate(): Date } };

/** Kategorie se na doklad neukládají; dohledají se u produktů, jen když je nastavení používá. */
async function saleLines(uid: string, storeId: string, items: NonNullable<SaleData['items']>, config: ProgramConfig): Promise<EngineLine[]> {
  const usesCategories = [config.excluded, config.stamps, ...config.rules.flatMap((r) => [r.scope, r.counts])].some((f) => f.categories.length > 0);
  const cats = new Map<string, string>();
  if (usesCategories) {
    const ids = [...new Set(items.map((i) => i.productId).filter((x): x is string => !!x && !x.includes('/')))];
    if (ids.length) for (const s of await db.getAll(...ids.map((i) => db.doc(`users/${uid}/stores/${storeId}/products/${i}`)))) if (s.exists) cats.set(s.id, (s.data()!.category as string) ?? '');
  }
  return items.map((i, index) => ({ index, productId: i.productId ?? '', name: i.productName, price: Number(i.price) || 0, quantity: Number(i.quantity) || 0, category: cats.get(i.productId ?? '') ?? null }));
}

export interface SettleResult {
  outcome: 'settled' | 'duplicate' | 'skipped';
  reason?: string;
  cardId?: string;
  earned?: number;
  spent?: number;
  balance?: number;
  eventIds: string[];
  programId?: string;
}

/**
 * Připíše body za zaplacený doklad. Idempotentní: ID transakce = ID dokladu, takže opakované
 * volání, výpadek sítě ani dvě cesty najednou nic nezdvojí. Pořadí nákupu se určuje tady,
 * tedy v okamžiku zaplacení.
 */
export async function settleSale(uid: string, storeId: string, saleId: string, actor: Actor = { uid, source: 'pos' }): Promise<SettleResult> {
  const saleRef = saleDoc(uid, storeId, saleId);
  const outRef = db.doc(outboxPath(uid, storeId, saleId));
  const pre = await saleRef.get();
  const skip = async (reason: string): Promise<SettleResult> => {
    await outRef.delete();
    return { outcome: 'skipped', reason, eventIds: [] };
  };
  if (!pre.exists) return skip('sale_missing');
  const sale0 = pre.data() as SaleData;
  if (!sale0.loyalty?.programId) return skip('no_loyalty');
  if (sale0.isTest) return skip('test_sale');
  if (sale0.returnOf || sale0.stornoOf || sale0.storno) return skip('storno');
  const p = await getProgram(sale0.loyalty.programId, true);
  if (!p || p.ownerUid !== uid || !p.storeIds.includes(storeId)) return skip('program_missing');
  if (!p.published || p.status === 'archived') return skip('program_off');

  let cardId = sale0.loyalty.cardId;
  if (!cardId && sale0.loyalty.code) {
    // Karta načtená offline: pokladna znala jen kód.
    const parsed = parseLoyaltyCode(sale0.loyalty.code);
    const key = parsed?.kind === 'number' ? parsed.number : parsed && 'token' in parsed ? parsed.token : null;
    const d = key ? (await codeRef(key).get()).data() : null;
    if (!d?.cardId || d.programId !== p.id || d.replaced) {
      await audit(null, p.id, actor, 'sale.unknownCard', 'Doklad měl kartu načtenou bez internetu, kterou neznáme', { saleId, alert: true });
      return skip('card_unknown');
    }
    cardId = d.cardId as string;
  }
  for (let hop = 0; hop < 3; hop++) {
    const c = await getCard(p.id, cardId);
    if (c?.status === 'merged' && c.mergedInto) cardId = c.mergedInto;
    else break;
  }
  const storeName = ((await db.doc(`users/${uid}/stores/${storeId}`).get()).data()?.name as string) ?? '';
  const lines = await saleLines(uid, storeId, sale0.items ?? [], p.published);

  const eventIds: string[] = [];
  const result = await db.runTransaction(async (t): Promise<SettleResult> => {
    eventIds.length = 0;
    const cardRef = cardsCol(p.id).doc(cardId);
    const txRef = txCol(p.id).doc(saleId);
    const [saleSnap, txSnap, cardSnap] = await Promise.all([t.get(saleRef), t.get(txRef), t.get(cardRef)]);
    const sale = saleSnap.data() as SaleData | undefined;
    if (!sale?.loyalty || sale.storno) { t.delete(outRef); return { outcome: 'skipped', reason: 'sale_gone', eventIds }; }
    if (txSnap.exists) {
      t.delete(outRef);
      const x = txSnap.data() as TxDoc;
      return { outcome: 'duplicate', cardId: x.cardId, earned: x.earned, spent: x.spent, balance: x.balanceAfter, eventIds, programId: p.id };
    }
    const before = cardSnap.data() as CardDoc | undefined;
    if (!before || before.status === 'deleted') { t.delete(outRef); return { outcome: 'skipped', reason: 'card_deleted', eventIds }; }
    const config = configForCard(p, before.createdAt);
    const saleAt = sale.createdAt?.toDate?.() ?? new Date();

    // Doporučení: kartu toho, kdo doporučil, je nutné přečíst před prvním zápisem.
    let referrer: CardDoc | null = null;
    if (before.referral === 'pending' && before.referredBy && config.referral.enabled && before.referredBy !== before.id) {
      const r = (await t.get(cardsCol(p.id).doc(before.referredBy))).data() as CardDoc | undefined;
      if (r?.status === 'active') referrer = r;
    }

    const manualValue = Math.max(0, (sale.discountAmount ?? 0) - sale.loyalty.discountTotal);
    const gross = lines.reduce((s, l) => s + l.price * l.quantity, 0);
    const start = freshState(t, p, before, config);
    const ev = evaluate({ config, card: start.state, lines, storeId, now: saleAt, manual: manualValue > 0 ? { type: 'amount', value: manualValue } : null, recorded: gross < 0 ? undefined : sale.loyalty.discounts,
      // Bez načtené karty pokladna slevu z políčka dát nemohla; zákazník o ni nepřijde.
      defer: !sale.loyalty.cardId || sale.loyalty.late === true, hold: sale.loyalty.unverified === 'held' });

    const exp = expiryDay(config, saleAt);
    let state: CardState = start.state;
    const { card: afterSpend, used } = debit(state, ev.spent);
    state = ev.earned >= 0 ? credit(afterSpend, ev.earned, exp) : debit(afterSpend, -ev.earned, true).card;
    const counters = { ...state.counters };
    const granted = { ...state.granted };
    const grantedDelta: Record<string, number> = {};
    for (const [k, inc] of Object.entries(ev.counts)) counters[k] = (counters[k] ?? 0) + inc;
    for (const [k, peak] of Object.entries(ev.peaks)) { grantedDelta[k] = peak - (granted[k] ?? 0); granted[k] = peak; }
    const wasPending = state.pending ?? 0;
    // Nákup s razítkem vyřídí i čekající políčka; když slevu dát nešlo, čeká dál i s novými razítky.
    if (hasSlots(config) && ev.earned > 0) state = { ...state, pending: ev.counts[STAMP_RULE] ? 0 : wasPending + ev.earned };
    state = { ...state, counters, granted, purchases: state.purchases + ev.purchase };

    let welcome = before.welcome;
    let welcomeAmount = 0;
    if (welcome === 'pending' && config.welcome.amount > 0 && before.verified && ev.purchase) {
      welcomeAmount = config.welcome.amount;
      state = credit(state, welcomeAmount, exp);
      if (hasSlots(config)) state.pending = (state.pending ?? 0) + welcomeAmount;
      welcome = 'done';
    }
    const paid = Math.round((gross - Math.max(0, sale.discountAmount ?? 0)) * 100) / 100;
    let referral = before.referral;
    let referralTx: TxDoc['referral'] = null;
    // Odměna až za skutečného zákazníka: ověřený e-mail a nákup od nastavené částky. Menší nákup nárok neruší.
    if (referrer && ev.purchase && before.verified && paid >= config.referral.minPurchase) {
      const bonus = config.referral.bonus;
      state = credit(state, bonus, exp);
      if (hasSlots(config)) state.pending = (state.pending ?? 0) + bonus;
      referral = 'done';
      const month = pragueParts(new Date()).day.slice(0, 7);
      const n = referrer.referrals?.month === month ? referrer.referrals.n : 0;
      const capped = n >= config.referral.monthlyLimit;
      referralTx = { cardId: referrer.id, amount: bonus, ...(capped ? { capped } : {}) };
      if (!capped) {
        const rs = freshState(t, p, referrer, config);
        const rNext = { ...rs, referrals: { month, n: n + 1 }, state: credit(rs.state, bonus, exp) };
        const saved = saveCard(t, rNext, referrer, config, { reason: 'referral' });
        eventIds.push(saved.eventId);
        writeTx(t, p.id, txDoc(saved.card, { type: 'referral', delta: bonus, earned: bonus, note: 'Doporučení přítele', saleId, actor }));
      }
    }

    const pendingDelta = (state.pending ?? 0) - wasPending;
    const at = nowIso();
    const recent = [{ at, storeId }, ...before.recent].slice(0, 10);
    const card: CardDoc = {
      ...start, state, welcome, referral, hold: null, recent, spentTotal: Math.round((before.spentTotal + paid) * 100) / 100,
      savedTotal: Math.round((before.savedTotal + sale.loyalty.discountTotal) * 100) / 100, lastPurchaseAt: ev.purchase ? at : before.lastPurchaseAt, activeAt: at, retentionNoticeAt: null,
    };
    const saved = saveCard(t, card, before, config, { reason: gross < 0 ? 'refund' : 'purchase', earned: ev.earned, spent: ev.spent, saleId });
    eventIds.push(saved.eventId);
    writeTx(t, p.id, txDoc(saved.card, {
      returnTerms: returnTerms(config, lines, start.state.lifetime),
      id: saleId, at, type: gross < 0 ? 'refund' : 'purchase', delta: state.balance - start.state.balance, storeId, storeName, saleId, receiptNo: sale.receiptNo ?? sale.documentId ?? null, amount: paid,
      earned: ev.earned, spent: ev.spent, discounts: ev.discounts, counts: ev.counts, grantedDelta, pendingDelta, purchase: ev.purchase, exp, used, welcomeAmount: welcomeAmount + (referralTx?.amount ?? 0), referral: referralTx, late: sale.loyalty.late === true, actor,
    }));
    t.update(saleRef, { 'loyalty.cardId': card.id, 'loyalty.label': card.name, 'loyalty.number': card.number, 'loyalty.unit': config.mode, 'loyalty.earned': ev.earned, 'loyalty.balanceAfter': state.balance, 'loyalty.settledAt': at });
    t.delete(outRef);

    /* Podezřelé vzorce: jen upozornění, nákup se nikdy neblokuje. */
    const alert = (msg: string) => audit(t, p.id, { uid: null, source: 'system' }, 'alert', msg, { cardId: card.id, saleId, alert: true });
    const last = before.recent[0];
    if (last && last.storeId !== storeId && Date.now() - Date.parse(last.at) < 5 * 60_000) alert('Stejná karta na dvou prodejnách během 5 minut');
    if (before.recent.filter((r) => Date.now() - Date.parse(r.at) < 86_400_000).length >= 6) alert('Neobvykle mnoho nákupů na jednu kartu za 24 hodin');
    const redeemed = ev.spent - ev.completed;
    if (redeemed > 0 && paid <= 0) alert('Odměna uplatněna bez placeného nákupu');
    if (redeemed > 0 && start.state.balance < redeemed) alert('Odměna uplatněna při nedostatečném počtu bodů (souběh pokladen nebo pokladna bez internetu)');
    if (before.status === 'blocked') alert('Nákup na zablokovanou kartu');
    if (sale.loyalty.unverified === 'accepted') audit(t, p.id, actor, 'sale.unverified', 'Sleva dána bez potvrzeného e-mailu, obsluha to odsouhlasila', { cardId: card.id, saleId });
    if (sale.loyalty.removed?.length) for (const r of sale.loyalty.removed) audit(t, p.id, actor, 'sale.discountRemoved', `Odebrána automatická sleva „${autoRules(config).find((x) => x.id === r.ruleId)?.name ?? r.ruleId}“: ${r.reason}`, { cardId: card.id, saleId });
    return { outcome: 'settled', cardId: card.id, earned: ev.earned, spent: ev.spent, balance: state.balance, eventIds, programId: p.id };
  });
  return { ...result, programId: p.id };
}

async function undoCardChange(t: Transaction, p: ProgramDoc, x: TxDoc, saleId: string, eventIds: string[], item?: { saved: number }) {
  const pid = p.id;
  let ref = cardsCol(pid).doc(x.cardId);
  let before = (await t.get(ref)).data() as CardDoc | undefined;
  if (before?.status === 'merged' && before.mergedInto) { ref = cardsCol(pid).doc(before.mergedInto); before = (await t.get(ref)).data() as CardDoc | undefined; }
  const refSnap = x.referral ? await t.get(cardsCol(pid).doc(x.referral.cardId)) : null;
  if (!before || before.status === 'deleted') return null;
  const config = configForCard(p, before.createdAt);
  if (item && config.mode !== x.unit) throw new HttpError(409, 'changed_unit', 'Program změnil jednotku. Vratku musí vyřešit vedoucí.');
  const start = freshState(t, p, before, config);
  // Doklad z doby před změnou režimu se přepočte stejně jako zůstatek karty.
  const conv = (n: number) => (x.unit === config.mode ? n : config.mode === 'stamps' ? Math.floor(n / config.stampValue) : Math.round(n * config.stampValue));
  const today = pragueParts(new Date()).day;
  let state = start.state;
  state = x.earned >= 0 ? debitFrom(state, conv(x.earned) + conv(x.welcomeAmount), x.exp) : credit(state, conv(-x.earned), x.exp && x.exp < today ? today : x.exp);
  state = refundLots(state, conv(x.spent), x.used, expiryDay({ expiryMonths: 1 }, new Date()));
  const counters = { ...state.counters };
  const granted = { ...state.granted };
  for (const [k, n] of Object.entries(x.counts)) counters[k] = Math.max(0, (counters[k] ?? 0) - n);
  for (const [k, n] of Object.entries(x.grantedDelta ?? {})) granted[k] = Math.max(0, (granted[k] ?? 0) - n);
  state = { ...state, counters, granted, pending: Math.max(0, (state.pending ?? 0) - (x.pendingDelta ?? 0)), purchases: Math.max(0, state.purchases - x.purchase) };
  const ownWelcome = x.welcomeAmount - (x.referral?.amount ?? 0);
  const card: CardDoc = {
    ...start, state, welcome: ownWelcome > 0 ? 'pending' : before.welcome, referral: x.referral ? 'pending' : before.referral,
    spentTotal: Math.max(0, Math.round((before.spentTotal - x.amount) * 100) / 100), savedTotal: Math.max(0, Math.round((before.savedTotal - (item?.saved ?? x.discounts.reduce((s, d) => s + d.amount, 0))) * 100) / 100),
  };
  const saved = saveCard(t, card, before, config, { reason: item ? 'refund' : 'reversal', saleId });
  eventIds.push(saved.eventId);
  if (x.referral && !x.referral.capped && refSnap?.exists) {
    const rb = refSnap.data() as CardDoc;
    const rs: CardDoc = { ...rb, ...(rb.referrals && rb.referrals.month === pragueParts(new Date(x.at)).day.slice(0, 7) ? { referrals: { ...rb.referrals, n: Math.max(0, rb.referrals.n - 1) } } : {}), state: debitFrom(convertUnit(rb.state, config), x.referral.amount, x.exp) };
    const rSaved = saveCard(t, rs, rb, config, { reason: 'reversal' });
    eventIds.push(rSaved.eventId);
    writeTx(t, pid, txDoc(rSaved.card, { type: 'adjust', delta: -x.referral.amount, note: 'Vrácený bonus za doporučení (zrušený nákup)', actor: { uid: null, source: 'system' } }));
  }
  return { state, card: saved.card, start };
}

async function originalPurchase(uid: string, storeId: string, saleId: string, loyalty: SaleLoyalty, t?: Transaction) {
  const pid = loyalty.programId;
  if (!/^[a-zA-Z0-9_-]+$/.test(pid)) throw new HttpError(409, 'invalid_program', 'Neplatný program dokladu.');
  const ref = txCol(pid).doc(saleId);
  const [program, purchase] = await Promise.all(t ? [t.get(programRef(pid)), t.get(ref)] : [programRef(pid).get(), ref.get()]);
  const x = purchase.data() as TxDoc | undefined;
  if (!program.exists || program.get('ownerUid') !== uid || !x || x.type !== 'purchase' || x.reversedAt ||
      x.storeId !== storeId || x.cardId !== loyalty.cardId || x.saleId !== saleId)
    throw new HttpError(409, 'unsettled', 'Původní nákup na kartě není zaúčtovaný. Zkontrolujte stav karty a načtěte doklad znovu.');
  const basis: ReturnBasis = {
    unit: x.unit, earned: x.earned, spent: x.spent, welcomeAmount: x.welcomeAmount, terms: x.returnTerms,
    discounts: x.discounts.map(({ kind, cost, lines }) => ({ kind, cost, lines })),
  };
  return { basis, x, ref, p: hydrate(program.data() as ProgramDoc) };
}

export async function previewReturn(uid: string, storeId: string, saleId: string, loyalty: SaleLoyalty) {
  return (await originalPurchase(uid, storeId, saleId, loyalty)).basis;
}

/** Běží ve stejné transakci jako vratka. Veškerá čtení pokladny musí být hotová. */
export async function refundPurchase(t: Transaction, uid: string, storeId: string, saleId: string, refundId: string,
  loyalty: SaleLoyalty, lines: ReturnLine[], counts: number[], amount: number, actor: Actor) {
  const { basis, x, ref, p } = await originalPurchase(uid, storeId, saleId, loyalty, t);
  const change = loyaltyReturn(basis, lines, counts);
  const eventIds: string[] = [];
  let skip = change.offset;
  const used = x.used.map(lot => {
    const n = Math.min(skip, lot.left);
    skip -= n;
    return { ...lot, left: lot.left - n };
  });
  const part: TxDoc = {
    ...x, amount, earned: change.earned, spent: change.spent, used, welcomeAmount: change.bonus,
    ...(change.full ? {} : { referral: null, counts: {}, grantedDelta: {}, pendingDelta: 0, purchase: 0 }),
  };
  const result = await undoCardChange(t, p, part, refundId, eventIds, change);
  if (!result) throw new HttpError(409, 'card_missing', 'Původní věrnostní karta už není dostupná.');
  const { card, start, state } = result;
  const at = nowIso();
  const delta = state.balance - start.state.balance;
  const earned = -(change.earned + change.bonus);
  const spent = -change.spent;
  t.update(ref, { itemReturn: true });
  writeTx(t, p.id, txDoc(card, { id: refundId, at, type: 'refund', itemReturn: true, delta, earned, spent,
    storeId, storeName: x.storeName, saleId: refundId, receiptNo: refundId, amount: -amount, actor,
    note: 'Vratka k dokladu ' + (x.receiptNo ?? saleId) }));
  audit(t, p.id, actor, 'sale.refund', 'Vratka k dokladu ' + (x.receiptNo ?? saleId), { cardId: card.id, saleId: refundId, amount: delta });
  return { eventIds, loyalty: { programId: p.id, cardId: card.id, label: card.name, number: card.number,
    unit: state.unit, discounts: [], discountTotal: 0, earned, spent, balanceAfter: state.balance, settledAt: at } };
}

/** Vrátí všechno, co doklad udělal: body, razítka, pořadí nákupu, odměnu i bonusy. Idempotentní. */
export async function reverseSale(uid: string, storeId: string, saleId: string, reason: string, actor: Actor = { uid, source: 'pos' }, programId?: string): Promise<SettleResult> {
  const outRef = db.doc(outboxPath(uid, storeId, saleId));
  // Doklad mohl vzniknout u programu, ke kterému prodejna už nepatří – hledá se u všech programů účtu.
  const pids = programId ? [programId] : (await col.programs().where('ownerUid', '==', uid).get()).docs.map((d) => d.id);
  for (const pid of pids) {
    const pre = await txCol(pid).doc(saleId).get();
    if (!pre.exists) continue;
    const progSnap = await programRef(pid).get();
    const p = progSnap.exists ? hydrate(progSnap.data() as ProgramDoc) : null;
    if (!p || p.ownerUid !== uid) continue;
    const eventIds: string[] = [];
    const res = await db.runTransaction(async (t): Promise<SettleResult> => {
      eventIds.length = 0;
      const txRef = txCol(pid).doc(saleId);
      const x = (await t.get(txRef)).data() as TxDoc;
      if (x.itemReturn || x.reversedAt || x.storeId !== storeId) { t.delete(outRef); return { outcome: 'duplicate', cardId: x.cardId, eventIds }; }
      const at = nowIso();
      const result = await undoCardChange(t, p, x, saleId, eventIds);
      t.delete(outRef);
      if (!result) { t.update(txRef, { reversedAt: at, reverseReason: reason }); return { outcome: 'settled', eventIds }; }
      const { state, card, start } = result;
      t.update(txRef, { reversedAt: at, reverseReason: reason, reversalBalance: state.balance });
      audit(t, pid, actor, 'sale.reverse', `Doklad ${x.receiptNo ?? saleId} zrušen (${reason}): vráceno ${formatBalance(-(x.earned + x.welcomeAmount) + x.spent, x.unit)}`, { cardId: card.id, saleId, amount: state.balance - start.state.balance });
      return { outcome: 'settled', cardId: card.id, balance: state.balance, eventIds };
    });
    return { ...res, programId: pid };
  }
  await outRef.delete();
  return { outcome: 'skipped', reason: 'not_settled', eventIds: [] };
}

/* ————— Ruční zásahy ————— */

export async function mutateCard(p: ProgramDoc, cardId: string, fn: (card: CardDoc, t: Transaction, config: ProgramConfig) => { card: CardDoc; tx?: Omit<Partial<TxDoc>, 'actor'> & { type: TxType; delta: number }; reason: string; audit?: [action: string, detail: string, amount?: number] }, actor: Actor): Promise<{ card: CardDoc; eventId: string }> {
  return db.runTransaction(async (t) => {
    const before = (await t.get(cardsCol(p.id).doc(cardId))).data() as CardDoc | undefined;
    if (!before || before.status === 'deleted') throw new HttpError(404, 'card_not_found', 'Karta nenalezena');
    const config = configForCard(p, before.createdAt);
    const start = freshState(t, p, before, config);
    const r = fn(start, t, config);
    const saved = saveCard(t, r.card, before, config, { reason: r.reason });
    if (r.tx) writeTx(t, p.id, txDoc(saved.card, { ...r.tx, actor }));
    if (r.audit) audit(t, p.id, actor, r.audit[0], r.audit[1], { cardId, amount: r.audit[2] });
    return saved;
  });
}

export function adjustCard(p: ProgramDoc, cardId: string, delta: number, reason: string, actor: Actor) {
  const why = reason.trim();
  if (why.length < 3) throw new HttpError(400, 'reason_required', 'Napište důvod úpravy (aspoň 3 znaky).');
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 1_000_000) throw new HttpError(400, 'bad_amount', 'Zadejte celé číslo různé od nuly.');
  return mutateCard(p, cardId, (card, _t, config) => {
    if (delta < 0 && card.state.balance + delta < 0) throw new HttpError(400, 'not_enough', `Zákazník má jen ${formatBalance(card.state.balance, card.state.unit)}.`);
    const state = delta > 0 ? credit(card.state, delta, expiryDay(config, new Date())) : debit(card.state, -delta).card;
    return { card: { ...card, state }, tx: { type: 'adjust', delta, earned: Math.max(0, delta), note: why }, reason: 'adjust', audit: ['card.adjust', `${delta > 0 ? '+' : ''}${formatBalance(delta, card.state.unit)}: ${why}`, delta] };
  }, actor);
}

export const setBlocked = (p: ProgramDoc, cardId: string, blocked: boolean, reason: string, actor: Actor) =>
  mutateCard(p, cardId, (card) => {
    if (blocked && reason.trim().length < 3) throw new HttpError(400, 'reason_required', 'Napište důvod blokace.');
    return { card: { ...card, status: blocked ? 'blocked' : 'active', blockedReason: blocked ? reason.trim().slice(0, 200) : undefined, hold: null }, reason: blocked ? 'blocked' : 'unblocked', audit: [blocked ? 'card.block' : 'card.unblock', blocked ? `Karta zablokována: ${reason.trim()}` : 'Karta odblokována'] };
  }, actor);

/** Nové číslo i QR (ztráta, zneužití). Staré kódy přestanou platit. */
export async function reissueCard(p: ProgramDoc, cardId: string, actor: Actor, physicalNumber?: string): Promise<{ card: CardDoc; eventId: string }> {
  if (physicalNumber !== undefined && !isCardNumber(physicalNumber)) throw new HttpError(400, 'bad_number', 'Číslo fyzické karty není platné.');
  return db.runTransaction(async (t) => {
    const before = (await t.get(cardsCol(p.id).doc(cardId))).data() as CardDoc | undefined;
    if (!before || before.status === 'deleted') throw new HttpError(404, 'card_not_found', 'Karta nenalezena');
    const number = physicalNumber ?? generateCardNumber(randomBytes);
    const token = physicalNumber ? before.token : generateToken(randomBytes);
    const [n, k] = await Promise.all([t.get(codeRef(number)), t.get(codeRef(token))]);
    if (physicalNumber) {
      if (!n.exists || n.data()!.programId !== p.id) throw new HttpError(404, 'card_unknown', 'Tohle číslo karty neznáme. Vygenerujte sérii v administraci.');
      if (n.data()!.cardId && n.data()!.cardId !== cardId) throw new HttpError(409, 'card_used', 'Fyzická karta už patří jinému zákazníkovi.');
      // Spárování klíčenky: číslo na webu zůstává, přibude další kód ke stejné kartě.
      t.update(codeRef(number), { cardId, at: nowIso() });
      audit(t, p.id, actor, 'card.physical', `Spárována fyzická karta ${number}`, { cardId });
      return { card: before, eventId: emit(t, 'card.updated', p.id, cardId, { reason: 'physical' }) };
    }
    if (n.exists || k.exists) throw new HttpError(409, 'retry', 'Zkuste to prosím znovu.');
    const now = nowIso();
    t.update(codeRef(before.number), { replaced: true, at: now });
    t.update(codeRef(before.token), { replaced: true, at: now });
    t.set(codeRef(number), { programId: p.id, cardId, kind: 'number', at: now });
    t.set(codeRef(token), { programId: p.id, cardId, kind: 'token', at: now });
    const saved = saveCard(t, { ...before, number, token, galleryVersion: null }, before, configForCard(p, before.createdAt), { reason: 'reissue' });
    audit(t, p.id, actor, 'card.reissue', 'Vydán nový kód karty, starý přestal platit', { cardId });
    return saved;
  });
}

/** Sloučí kartu `fromId` do `intoId`: sečte body, počítadla i útratu, staré kódy vedou na novou kartu. */
export async function mergeCards(p: ProgramDoc, fromId: string, intoId: string, actor: Actor): Promise<{ card: CardDoc; eventId: string }> {
  if (fromId === intoId) throw new HttpError(400, 'same_card', 'Vyberte dvě různé karty.');
  return db.runTransaction(async (t) => {
    const [a, b] = (await Promise.all([t.get(cardsCol(p.id).doc(fromId)), t.get(cardsCol(p.id).doc(intoId))])).map((s) => s.data() as CardDoc | undefined);
    if (!a || !b || !['active', 'blocked'].includes(a.status) || !['active', 'blocked'].includes(b.status)) throw new HttpError(404, 'card_not_found', 'Karta nenalezena');
    const config = configForCard(p, b.createdAt);
    const x = freshState(t, p, a, config).state;
    const y = freshState(t, p, b, config);
    const add = (m: Record<string, number>, n: Record<string, number>) => Object.fromEntries([...new Set([...Object.keys(m), ...Object.keys(n)])].map((k) => [k, (m[k] ?? 0) + (n[k] ?? 0)]));
    let state: CardState = y.state;
    for (const l of x.lots) state = credit(state, l.left, l.exp, false);
    const debt = Math.min(0, x.balance);
    if (debt < 0) state = debit(state, -debt).card;
    const counters = add(x.counters, state.counters);
    // Součtem počítadel nevznikne sleva mimo pořadí: splněná pořadí se označí jako vyčerpaná.
    const granted = { ...counters, [STAMP_RULE]: 0 };
    state = { ...state, lifetime: state.lifetime + x.lifetime, purchases: state.purchases + x.purchases, counters, granted, pending: hasSlots(config) ? Math.min(Math.max(0, x.balance), Math.max(0, y.state.balance)) + (y.state.pending ?? 0) : 0 };
    const card: CardDoc = {
      ...y, state, spentTotal: y.spentTotal + a.spentTotal, savedTotal: y.savedTotal + a.savedTotal, email: y.email || a.email, phone: y.phone || a.phone, name: y.name || a.name, nameKey: y.nameKey || a.nameKey,
      verified: y.verified || a.verified, welcome: y.welcome === 'done' || a.welcome === 'done' ? 'done' : y.welcome, customerId: y.customerId ?? a.customerId, lastPurchaseAt: [y.lastPurchaseAt, a.lastPurchaseAt].filter(Boolean).sort().pop() ?? null,
      birthday: y.birthday ?? a.birthday, birthdaySetAt: (y.birthday ? y.birthdaySetAt : a.birthdaySetAt) ?? null, birthdayYear: [y.birthdayYear, a.birthdayYear].filter((v): v is string => !!v).sort().pop() ?? null,
      referral: y.referral === 'done' || a.referral === 'done' ? 'done' : y.referral,
      // Sloučení účtů zákazníkem blokaci nesmaže. Vedoucí, který karty slučuje sám, rozhoduje podle cílové karty.
      ...(actor.source === 'customer' && (a.status === 'blocked' || b.status === 'blocked') ? { status: 'blocked' as const, blockedReason: b.blockedReason ?? a.blockedReason ?? 'Zablokovaná jiná karta' } : {}),
      marketing: y.marketing || (a.marketing && (a.customerId === y.customerId || !y.customerId)),
    };
    const saved = saveCard(t, card, b, config, { reason: 'merge' });
    const now = nowIso();
    t.set(cardsCol(p.id).doc(a.id), compact({ ...a, status: 'merged', mergedInto: b.id, state: emptyCardState(config.mode), name: '', nameKey: '', email: '', phone: '', customerId: null, hold: null, updatedAt: now }));
    t.update(codeRef(a.number), { cardId: b.id });
    t.update(codeRef(a.token), { cardId: b.id });
    if (a.customerId && a.customerId !== b.customerId) t.set(codeRef(`c_${p.id}_${a.customerId}`), { programId: p.id, cardId: b.id, kind: 'customer', at: now });
    if (card.customerId && !b.customerId) t.set(codeRef(`c_${p.id}_${card.customerId}`), { programId: p.id, cardId: b.id, kind: 'customer', at: now });
    t.update(programRef(p.id), { members: FieldValue.increment(-1) });
    writeTx(t, p.id, txDoc(saved.card, { type: 'merge', delta: x.balance, note: 'Sloučení dvou karet', actor }));
    audit(t, p.id, actor, 'card.merge', `Sloučena karta ${a.number} do ${b.number}`, { cardId: b.id });
    return saved;
  });
}

/** Výmaz osobních údajů. Transakce zůstanou bez jména (účetnictví), karta přestane fungovat. */
export async function eraseCard(p: Pick<ProgramDoc, 'id'>, cardId: string, actor: Actor, why: string): Promise<void> {
  const prog = await getProgram(p.id);
  await db.runTransaction(async (t) => {
    const ref = cardsCol(p.id).doc(cardId);
    const c = (await t.get(ref)).data() as CardDoc | undefined;
    if (!c || c.status === 'deleted') return;
    const now = nowIso();
    if (prog && keepsFootprint(prog)) leaveFootprint(t, prog, c);
    t.set(ref, compact({ ...c, status: 'deleted', customerId: null, name: 'Smazaný zákazník', nameKey: '', email: '', phone: '', birthday: null, birthdaySetAt: null, birthdayYear: null, token: '', authToken: '', number: '', marketing: false, hold: null, recent: [], referredBy: null, source: { type: c.source.type, storeId: c.source.storeId }, updatedAt: now }));
    t.update(codeRef(c.number), { replaced: true, cardId: null });
    t.update(codeRef(c.token), { replaced: true, cardId: null });
    if (c.customerId) t.delete(codeRef(`c_${p.id}_${c.customerId}`));
    t.update(programRef(p.id), { members: FieldValue.increment(-1) });
    audit(t, p.id, actor, 'card.delete', `Karta zrušena a anonymizována (${why})`, { cardId });
    emit(t, 'card.deleted', p.id, cardId, {});
  });
  // Doklady o souhlasech zůstanou 5 let po konci členství (obrana právních nároků), pak je smaže cron.
  const cons = await col.consents().where('cardId', '==', cardId).get();
  await Promise.all(cons.docs.map((d) => d.ref.update({ endedAt: nowIso() })));
  // Jméno zákazníka na dokladech z věrnostní karty.
  const txs = await txCol(p.id).where('cardAt', '>=', `${cardId}_`).where('cardAt', '<', `${cardId}_\uf8ff`).get();
  if (!prog) return;
  for (let i = 0; i < txs.docs.length; i += 200) {
    await Promise.allSettled(txs.docs.slice(i, i + 200).filter((d) => d.data().saleId && d.data().storeId).map((d) => saleDoc(prog.ownerUid, d.data().storeId, d.data().saleId).update({ 'loyalty.label': 'Smazaný zákazník', 'loyalty.number': FieldValue.delete() })));
  }
}

export async function cardHistory(pid: string, cardId: string, limit = 50, before?: string): Promise<TxDoc[]> {
  const q = txCol(pid).where('cardAt', '>=', `${cardId}_`).where('cardAt', '<', before ? `${cardId}_${before}` : `${cardId}_\uf8ff`).orderBy('cardAt', 'desc').limit(limit);
  return (await q.get()).docs.map((d) => d.data() as TxDoc);
}

/** Přiřazení zapomenuté karty k už zaplacenému dokladu. Slevu zpětně nedává, jen body a pořadí. */
export async function attachLate(p: ProgramDoc, storeId: string, saleId: string, cardId: string, actor: Actor): Promise<SettleResult> {
  const config = p.published ?? p.draft;
  if (!isRunning(p)) throw new HttpError(409, 'program_off', 'Věrnostní program je vypnutý.');
  if (config.lateAttachHours <= 0) throw new HttpError(403, 'late_disabled', 'Dodatečné přiřazení karty je v nastavení vypnuté.');
  const ref = saleDoc(p.ownerUid, storeId, saleId);
  const card = await requireCard(p.id, cardId);
  if (card.status !== 'active') throw new HttpError(403, 'card_blocked', 'Karta je zablokovaná.');
  await db.runTransaction(async (t) => {
    const s = (await t.get(ref)).data() as SaleData | undefined;
    if (!s) throw new HttpError(404, 'sale_not_found', 'Doklad nenalezen');
    if (s.loyalty) throw new HttpError(409, 'already_attached', 'Doklad už zákazníka má.');
    if (s.isTest) throw new HttpError(400, 'test_sale', 'Testovací doklad se do věrnostního programu nepočítá.');
    if (s.returnedUnits || s.stornoOf || s.storno || s.isRefund) throw new HttpError(400, 'refund', 'Ke stornu ani vratce kartu přiřadit nejde.');
    const age = Date.now() - (s.createdAt?.toDate().getTime() ?? 0);
    if (age > config.lateAttachHours * 3_600_000) throw new HttpError(400, 'too_late', `Kartu jde přiřadit nejpozději do ${config.lateAttachHours} hodin od zaplacení.`);
    const loyalty: SaleLoyalty = { programId: p.id, cardId, label: card.name, number: card.number, unit: config.mode, discounts: [], discountTotal: 0, earned: 0, spent: 0, balanceAfter: null, late: true };
    t.update(ref, { loyalty });
    t.set(db.doc(outboxPath(p.ownerUid, storeId, saleId)), { op: 'settle', saleId, at: nowIso() });
    audit(t, p.id, actor, 'sale.lateAttach', 'Karta dodatečně přiřazena k dokladu', { cardId, saleId });
  });
  return settleSale(p.ownerUid, storeId, saleId, actor);
}

/** Zpracuje frontu prodejny (výpadek sítě, offline prodeje, smazané doklady). */
export async function flushOutbox(uid: string, storeId: string, max = 50): Promise<{ done: number; failed: number; eventIds: string[] }> {
  const snap = await db.collection(`users/${uid}/stores/${storeId}/state/loyalty/loyaltyOutbox`).limit(max).get();
  const out = { done: 0, failed: 0, eventIds: [] as string[] };
  for (const d of snap.docs) {
    try {
      const x = d.data() as { op?: string; reason?: string };
      const r = x.op === 'reverse' ? await reverseSale(uid, storeId, d.id, x.reason ?? 'Doklad smazán') : await settleSale(uid, storeId, d.id);
      out.eventIds.push(...r.eventIds);
      out.done++;
    } catch (e) {
      out.failed++;
      console.error('Věrnostní karty: připsání dokladu selhalo', storeId, d.id, e);
    }
  }
  return out;
}

/** Vygeneruje sérii čísel fyzických karet / klíčenek k tisku. */
export async function generatePhysical(p: ProgramDoc, count: number, actor: Actor): Promise<string[]> {
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new HttpError(400, 'bad_count', 'Vygenerovat jde 1–1000 karet najednou.');
  const numbers = new Set<string>();
  while (numbers.size < count) numbers.add(generateCardNumber(randomBytes));
  const list = [...numbers];
  for (let i = 0; i < list.length; i += 400) {
    const b = db.batch();
    // create() u kolize selže; pravděpodobnost je 1 : 10 mld. na kartu.
    for (const n of list.slice(i, i + 400)) b.create(codeRef(n), { programId: p.id, cardId: null, kind: 'physical', at: nowIso() });
    await b.commit();
  }
  await audit(null, p.id, actor, 'physical.generate', `Vygenerováno ${count} fyzických karet`);
  return list;
}
/** Zaregistruje vlastní čísla už vytištěných karet (EAN-13 s prefixem 29). */
export async function importPhysical(p: ProgramDoc, numbers: string[], actor: Actor): Promise<{ added: number; invalid: string[]; taken: string[] }> {
  const clean = [...new Set(numbers.map((n) => n.replace(/\D/g, '')).filter(Boolean))].slice(0, 2000);
  const invalid = clean.filter((n) => !isCardNumber(n));
  const valid = clean.filter(isCardNumber);
  const taken: string[] = [];
  let added = 0;
  for (let i = 0; i < valid.length; i += 300) {
    const chunk = valid.slice(i, i + 300);
    const snaps = await db.getAll(...chunk.map(codeRef));
    const b = db.batch();
    snaps.forEach((s, j) => { if (s.exists) taken.push(chunk[j]); else { b.create(codeRef(chunk[j]), { programId: p.id, cardId: null, kind: 'physical', at: nowIso() }); added++; } });
    await b.commit();
  }
  await audit(null, p.id, actor, 'physical.import', `Naimportováno ${added} fyzických karet`);
  return { added, invalid, taken };
}
