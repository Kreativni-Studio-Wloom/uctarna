import 'server-only';
import { randomInt } from 'node:crypto';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON } from '@simplewebauthn/server';
import { LOYALTY_HOST } from '../config';
import { credit, expiryDay } from '../engine';
import { createCard, eraseCard, getCard, mergeCards, mutateCard, cardHistory } from './cards';
import { cardsCol, col, compact, db, emailKey, FieldValue, HttpError, keepsFootprint, normEmail, normName, normPhone, nowIso, plainEmail, rid, sha256, txCol, type Actor, type CardDoc, type ProgramDoc } from './core';
import { applyFootprint, leaveFootprint } from './footprint';
import { getProgram, requireProgram } from './programs';
import { loyaltyUrl, processEvents, sendMail } from './notify';
import { programUrl } from './programs';

/*
 * Zákaznický účet: jedna identita pro všechny obchody. Správcem účtu je Účtárna, správcem karet
 * jednotlivé podniky. E-mail patří účtu až po ověření – do té doby je jen „čekající“, takže cizí
 * adresu si nikdo nepřivlastní; po ověření se případné dva účty se stejným e-mailem sloučí.
 */

const DAY = 86_400_000;
const SESSION_DAYS = 400;
export const SESSION_COOKIE = 'uct_karta';
const CUSTOMER: Actor = { uid: null, source: 'customer' };

export interface CustomerDoc {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  pendingEmail: string;
  phone: string;
  birthday: string | null;
  /** Datum narození už jednou zadal; znovu ho změní jen obchod */
  birthdayLocked?: boolean;
  lang: 'cs' | 'en';
  createdAt: string;
  lastSeenAt: string;
  /** programId → cardId */
  cards: Record<string, string>;
  /** Neaktivní účet: kdy jsme ho upozornili na smazání */
  retentionNoticeAt: string | null;
}

/* ————— Přihlášení (session) ————— */

export async function createSession(customerId: string, ua: string): Promise<{ token: string; maxAge: number }> {
  const token = rid(43);
  await col.sessions().doc(sha256(token)).set({ customerId, createdAt: nowIso(), exp: new Date(Date.now() + SESSION_DAYS * DAY).toISOString(), ua: ua.slice(0, 200) });
  return { token, maxAge: SESSION_DAYS * 86_400 };
}
export async function sessionCustomer(token: string | undefined): Promise<{ customer: CustomerDoc; sessionId: string } | null> {
  if (!token || !/^[A-Za-z0-9]{43}$/.test(token)) return null;
  const id = sha256(token);
  const s = (await col.sessions().doc(id).get()).data();
  if (!s || s.exp < nowIso()) return null;
  const c = (await col.customers().doc(s.customerId).get()).data() as CustomerDoc | undefined;
  if (!c) return null;
  if (Date.now() - Date.parse(c.lastSeenAt) > DAY) col.customers().doc(c.id).update({ lastSeenAt: nowIso(), retentionNoticeAt: null }).catch(() => undefined);
  return { customer: c, sessionId: id };
}
export const endSession = (id: string) => col.sessions().doc(id).delete();
async function endOtherSessions(customerId: string, keep?: string) {
  const s = await col.sessions().where('customerId', '==', customerId).get();
  await Promise.all(s.docs.filter((d) => d.id !== keep).map((d) => d.ref.delete()));
  return s.docs.filter((d) => d.id !== keep).length;
}
export const signOutElsewhere = endOtherSessions;

export async function getCustomer(id: string): Promise<CustomerDoc | null> {
  return ((await col.customers().doc(id).get()).data() as CustomerDoc | undefined) ?? null;
}
async function createCustomer(o: Partial<CustomerDoc>): Promise<CustomerDoc> {
  const now = nowIso();
  const c: CustomerDoc = { id: rid(20), name: '', email: '', emailVerified: false, pendingEmail: '', phone: '', birthday: null, lang: 'cs', createdAt: now, lastSeenAt: now, cards: {}, retentionNoticeAt: null, ...o };
  await col.customers().doc(c.id).set(c);
  return c;
}

/* ————— Souhlasy ————— */

export const CONSENT_TEXTS = {
  terms: { v: '1', cs: 'Souhlasím s podmínkami věrnostního programu a beru na vědomí zásady ochrany osobních údajů.', en: 'I agree to the loyalty programme terms and have read the privacy notice.' },
  age: { v: '1', cs: 'Je mi alespoň 15 let, nebo mám souhlas zákonného zástupce.', en: 'I am at least 15 years old or have my legal guardian’s consent.' },
  marketing: { v: '1', cs: 'Chci dostávat novinky a nabídky obchodu e-mailem a jako upozornění v telefonu. Souhlas můžu kdykoli odvolat.', en: 'I want to receive news and offers from the shop by e-mail and phone notifications. I can withdraw my consent at any time.' },
} as const;

/** Evidence souhlasu: přesné znění, verze, čas a způsob udělení. */
export async function recordConsent(o: { customerId: string | null; programId: string; cardId: string; type: keyof typeof CONSENT_TEXTS; granted: boolean; lang: 'cs' | 'en'; source: string; termsVersion?: number }) {
  await col.consents().add(compact({ ...o, version: CONSENT_TEXTS[o.type].v, text: CONSENT_TEXTS[o.type][o.lang], at: nowIso() }));
}

export async function setMarketing(p: ProgramDoc, cardId: string, granted: boolean, source: string): Promise<void> {
  const card = await getCard(p.id, cardId);
  if (!card || card.status === 'deleted' || card.marketing === granted) return;
  await mutateCard(p, cardId, (c) => ({ card: { ...c, marketing: granted }, reason: 'consent', audit: ['card.marketing', granted ? 'Zákazník udělil marketingový souhlas' : 'Zákazník odvolal marketingový souhlas'] }), CUSTOMER);
  await recordConsent({ customerId: card.customerId, programId: p.id, cardId, type: 'marketing', granted, lang: card.lang, source });
}

/* ————— Registrace ————— */

export interface RegisterInput {
  name: string;
  email?: string;
  phone?: string;
  birthday?: string | null;
  marketing: boolean;
  lang: 'cs' | 'en';
  storeId: string | null;
  referral?: string | null;
  /** Odkaz z pokladny: karta už existuje, zákazník ji jen přebírá */
  claim?: string | null;
}

export async function register(p: ProgramDoc, current: CustomerDoc | null, input: RegisterInput): Promise<{ customer: CustomerDoc; card: CardDoc; otpId: string | null }> {
  const email = normEmail(input.email ?? '');
  const phone = normPhone(input.phone ?? '');
  if (!current && !email && !phone) throw new HttpError(400, 'contact_required', input.lang === 'en' ? 'Enter your e-mail or phone number.' : 'Vyplňte e-mail nebo telefon.');
  const customer = current ?? (await createCustomer({ name: input.name.trim(), pendingEmail: email, phone, birthday: input.birthday ?? null, birthdayLocked: !!input.birthday, lang: input.lang }));
  // Smazané datum narození nejde vrátit další registrací.
  const birthday = current?.birthdayLocked ? current.birthday : customer.birthday ?? input.birthday ?? null;
  if (current && ((!current.name && input.name) || (birthday && !current.birthday) || (phone && !current.phone))) {
    const patch = { name: current.name || input.name.trim(), birthday, birthdayLocked: !!current.birthdayLocked || !!birthday, phone: current.phone || phone };
    await col.customers().doc(current.id).update(patch);
    Object.assign(customer, patch);
  }
  const claim = input.claim ? await readClaim(p, input.claim) : null;
  const claimed = claim?.card ?? null;
  let card: CardDoc;
  let eventIds: string[] = [];
  if (claimed && !customer.cards[p.id]) card = await linkCard(p, claimed.id, customer);
  else {
    let referredBy: string | null = null;
    if (input.referral) {
      const r = await getCard(p.id, input.referral);
      // Doporučit sám sebe nejde; stejný e-mail nebo telefon = stejný člověk.
      if (r?.status === 'active' && r.customerId !== customer.id && !((email || customer.email) && plainEmail(r.email) === plainEmail(email || customer.email)) && !(phone && r.phone === phone)) referredBy = r.id;
    }
    const res = await createCard(p, { customerId: customer.id, name: customer.name || input.name, email: customer.email || customer.pendingEmail || email, phone: customer.phone || phone, lang: input.lang, source: { type: 'web', storeId: input.storeId }, verified: customer.emailVerified, terms: true, referredBy, birthday }, CUSTOMER);
    card = res.card;
    if (claimed) card = (await mergeCards(p, claimed.id, card.id, CUSTOMER)).card;
    // Ověřenému zákazníkovi přijde uvítání, novému rovnou ověřovací e-mail (jedna zpráva, ne dvě).
    if (res.eventId && customer.emailVerified) eventIds = [res.eventId];
    else if (res.eventId) await col.events().doc(res.eventId).update({ done: ['email'] }), (eventIds = [res.eventId]);
  }
  await col.customers().doc(customer.id).update({ [`cards.${p.id}`]: card.id });
  customer.cards = { ...customer.cards, [p.id]: card.id };
  if (input.claim) await col.claims().doc(sha256(input.claim)).delete();
  await Promise.all([
    recordConsent({ customerId: customer.id, programId: p.id, cardId: card.id, type: 'terms', granted: true, lang: input.lang, source: 'registrace', termsVersion: p.version }),
    recordConsent({ customerId: customer.id, programId: p.id, cardId: card.id, type: 'age', granted: true, lang: input.lang, source: 'registrace' }),
  ]);
  if (input.marketing) { await setMarketing(p, card.id, true, 'registrace'); card = { ...card, marketing: true }; }
  if (customer.emailVerified) { await applyFootprint(p, card.id, customer.email); await grantWelcome(p, card.id); }
  const pending = !customer.emailVerified && (customer.pendingEmail || email);
  // Odkaz přišel do té schránky, kterou zákazník vyplnil: další kód už nic nového neprokáže.
  if (pending && claim?.proven === pending) {
    const c = await emailVerified(pending, customer.id, false);
    processEvents(eventIds).catch((e) => console.error(e));
    return { customer: c, card: (await getCard(p.id, c.cards[p.id])) ?? card, otpId: null };
  }
  const otpId = pending ? await requestOtp(pending, { purpose: 'verify', customerId: customer.id, program: p, lang: input.lang, welcomeName: customer.name || input.name })
    // Karta už existuje; výpadek pošty ji nesmí zneplatnit. E-mail se dá potvrdit později z karty.
    .catch((e) => { console.error('Věrnostní karty: ověřovací e-mail', (e as Error).message); return null; }) : null;
  processEvents(eventIds).catch((e) => console.error(e));
  return { customer, card, otpId };
}

/** Vítací bonus: až po ověření e-mailu a (podle nastavení) po prvním nákupu. */
export async function grantWelcome(p: ProgramDoc, cardId: string): Promise<void> {
  const cfg = p.published ?? p.draft;
  if (cfg.welcome.amount <= 0) return;
  const card = await getCard(p.id, cardId);
  if (!card || card.welcome !== 'pending' || card.status !== 'active') return;
  if (cfg.welcome.when === 'first_purchase' && card.state.purchases < 1) return;
  const r = await mutateCard(p, cardId, (c, _t, config) => {
    // Souběh dvou ověření: druhé už bonus nedá.
    if (c.welcome !== 'pending') return { card: c, reason: 'noop' };
    return { card: { ...c, welcome: 'done', state: credit(c.state, config.welcome.amount, expiryDay(config, new Date())) }, tx: { type: 'welcome', delta: config.welcome.amount, earned: config.welcome.amount, note: 'Vítací bonus' }, reason: 'welcome' };
  }, { uid: null, source: 'system' });
  processEvents([r.eventId]).catch((e) => console.error(e));
}

/** Naváže kartu bez účtu (z pokladny, z importu) na zákazníka. */
async function linkCard(p: ProgramDoc, cardId: string, c: CustomerDoc): Promise<CardDoc> {
  const r = await mutateCard(p, cardId, (card, t) => {
    if (card.customerId && card.customerId !== c.id) throw new HttpError(409, 'card_used', 'Karta už patří jinému účtu.');
    t.set(col.codes().doc(`c_${p.id}_${c.id}`), { programId: p.id, cardId, kind: 'customer', at: nowIso() });
    return { card: { ...card, customerId: c.id, name: c.name || card.name, nameKey: normName(c.name || card.name), email: c.email || c.pendingEmail || card.email, phone: c.phone || card.phone, lang: c.lang, verified: c.emailVerified || (card.verified && (!c.pendingEmail || c.pendingEmail === card.email)), termsAt: nowIso(), termsVersion: p.version }, reason: 'link' };
  }, CUSTOMER);
  await col.customers().doc(c.id).update({ [`cards.${p.id}`]: cardId });
  return r.card;
}

/* ————— Odkaz z pokladny ————— */

/** `mailed` = odkaz jde jen do e-mailu zákazníka (ne na displej pokladny), takže den prokazuje i adresu. */
export async function createClaim(p: ProgramDoc, card: CardDoc, mailed = false): Promise<string> {
  const token = rid(24);
  await col.claims().doc(sha256(token)).set({ programId: p.id, cardId: card.id, exp: new Date(Date.now() + 90 * DAY).toISOString(), ...(mailed && card.email ? { email: card.email, provenUntil: new Date(Date.now() + DAY).toISOString() } : {}) });
  return `${programUrl(p, '/registrace')}?pozvanka=${token}`;
}
async function readClaim(p: ProgramDoc, token: string): Promise<{ card: CardDoc; proven: string | null } | null> {
  if (!/^[A-Za-z0-9]{24}$/.test(token)) return null;
  const d = (await col.claims().doc(sha256(token)).get()).data();
  if (!d || d.programId !== p.id || d.exp < nowIso()) return null;
  const card = await getCard(p.id, d.cardId);
  if (!card || card.customerId || card.status !== 'active') return null;
  return { card, proven: d.email && d.email === card.email && d.provenUntil > nowIso() ? d.email : null };
}
/** Karta z odkazu; `email` jen u odkazu, který přišel přímo do schránky zákazníka. */
export async function claimInfo(p: ProgramDoc, token: string): Promise<{ card: CardDoc; email: string } | null> {
  const c = await readClaim(p, token);
  return c && { card: c.card, email: c.proven ?? '' };
}
/** Zapamatuje kartu bez účtu pod e-mailem; po ověření adresy se k účtu připojí sama. */
export const rememberOrphan = (email: string, programId: string, cardId: string) =>
  col.emails().doc(emailKey(email)).set({ orphans: FieldValue.arrayUnion(`${programId}/${cardId}`) }, { merge: true });

/* ————— Jednorázový kód a odkaz ————— */

const OTP_MS = 15 * 60_000;
type OtpPurpose = 'login' | 'verify' | 'change';

export async function requestOtp(rawEmail: string, o: { purpose: OtpPurpose; customerId?: string; program?: ProgramDoc | null; lang: 'cs' | 'en'; welcomeName?: string; next?: string }): Promise<string> {
  const email = normEmail(rawEmail);
  const id = rid(20);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const link = rid(32);
  await col.otps().doc(id).set(compact({ kind: 'otp', email, codeHash: sha256(`${id}:${code}`), linkHash: sha256(link), purpose: o.purpose, customerId: o.customerId, programId: o.program?.id, attempts: 0, exp: new Date(Date.now() + OTP_MS).toISOString() }));
  const en = o.lang === 'en';
  const shop = o.program ? (o.program.published ?? o.program.draft).name : 'Účtárna';
  const q = new URLSearchParams({ o: id, t: link });
  const next = o.next ?? (o.program?.slug ? `/${o.program.slug}/karta` : '');
  if (next) q.set('next', next);
  const url = loyaltyUrl(`/prihlaseni/overit?${q}`);
  const verify = o.purpose !== 'login';
  await sendMail(email, o.program ?? null, o.lang, {
    subject: verify ? (en ? `${code} – confirm your e-mail (${shop})` : `${code} – potvrďte svůj e-mail (${shop})`) : en ? `${code} – sign-in code` : `${code} – přihlašovací kód`,
    title: o.welcomeName ? (en ? `Welcome, ${o.welcomeName}` : `Vítejte, ${o.welcomeName}`) : verify ? (en ? 'Confirm your e-mail' : 'Potvrďte svůj e-mail') : en ? 'Your sign-in code' : 'Váš přihlašovací kód',
    paragraphs: [verify ? (en ? 'Your card is ready. Confirm this e-mail so you never lose access to it.' : 'Vaše karta je připravená. Potvrďte tento e-mail, ať o ni nikdy nepřijdete, ani když změníte telefon.') : en ? 'Enter this code or use the button below.' : 'Opište kód do přihlášení, nebo klepněte na tlačítko.'],
    code, button: { label: verify ? (en ? 'Confirm e-mail' : 'Potvrdit e-mail') : en ? 'Sign in' : 'Přihlásit se', url },
    footnote: en ? 'The code is valid for 15 minutes. If it wasn’t you, ignore this message.' : 'Kód platí 15 minut. Pokud jste o něj nežádali, zprávu ignorujte.',
  });
  return id;
}

/** Ověří kód nebo odkaz. Vrací účet, ke kterému se má člověk přihlásit. */
export async function verifyOtp(id: string, proof: { code?: string; link?: string }, session?: { customerId: string; sessionId: string }): Promise<CustomerDoc> {
  if (!/^[A-Za-z0-9]{20}$/.test(id)) throw new HttpError(400, 'bad_code', 'Kód neplatí.');
  const ref = col.otps().doc(id);
  const d = await db.runTransaction(async (t) => {
    const s = (await t.get(ref)).data();
    if (!s || s.kind !== 'otp' || s.exp < nowIso() || s.attempts >= 5) return { bad: true as const };
    const ok = proof.code ? s.codeHash === sha256(`${id}:${proof.code}`) : !!proof.link && s.linkHash === sha256(proof.link);
    if (!ok) { t.update(ref, { attempts: s.attempts + 1 }); return { bad: true as const }; }
    t.delete(ref);
    return { bad: false as const, email: s.email as string, purpose: s.purpose as OtpPurpose, customerId: s.customerId as string | undefined };
  });
  if (d.bad) throw new HttpError(400, 'bad_code', 'Kód neplatí nebo vypršel. Nechte si poslat nový.');
  const target = d.purpose === 'login' || !d.customerId ? null : await getCustomer(d.customerId);
  const c = await emailVerified(d.email, target?.id ?? null, d.purpose === 'change');
  if (target && c.id === target.id) {
    // Účet mohl s cizí adresou založit někdo jiný. Kdo ji teď prokázal, zůstane přihlášený sám;
    // passkeys přidané před ověřením přežijí, jen když kód zadalo přihlášené zařízení.
    const own = session?.customerId === c.id;
    await endOtherSessions(c.id, own ? session.sessionId : undefined);
    if (!target.emailVerified && !own) { const k = await col.passkeys().where('customerId', '==', c.id).get(); await Promise.all(k.docs.map((x) => x.ref.delete())); }
  }
  return c;
}

/* ————— Ověření na pokladně ————— */

const TILL_MS = 60 * 60_000;
const tillOtp = (cardId: string) => col.otps().doc(`till_${cardId}`);

/** Kód do pozvánky: zákazník ho z e-mailu nadiktuje obsluze. */
export async function createTillCode(p: ProgramDoc, card: CardDoc): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await tillOtp(card.id).set({ kind: 'till', email: card.email, programId: p.id, codeHash: sha256(`${card.id}:${code}`), attempts: 0, exp: new Date(Date.now() + TILL_MS).toISOString() });
  return code;
}

/** Potvrdí e-mail karty bez účtu kódem z pokladny. Vrací ID karty (může se sloučit s kartou z účtu). */
export async function verifyAtTill(p: ProgramDoc, cardId: string, code: string, actor: Actor): Promise<string> {
  const ref = tillOtp(cardId);
  const email = await db.runTransaction(async (t) => {
    const s = (await t.get(ref)).data();
    if (!s || s.kind !== 'till' || s.programId !== p.id || s.exp < nowIso() || s.attempts >= 5) return null;
    if (s.codeHash !== sha256(`${cardId}:${code}`)) { t.update(ref, { attempts: s.attempts + 1 }); return null; }
    t.delete(ref);
    return s.email as string;
  });
  if (!email) throw new HttpError(400, 'bad_code', 'Kód neplatí nebo vypršel. Zkontrolujte ho, nebo pošlete nový.');
  const card = await getCard(p.id, cardId);
  if (!card || card.status !== 'active' || card.customerId || card.email !== email) throw new HttpError(409, 'card_changed', 'Karta se mezitím změnila. Načtěte zákazníka znovu.');
  const idx = (await col.emails().doc(emailKey(email)).get()).data();
  if (idx?.customerId && (await getCustomer(idx.customerId))) await emailVerified(email, null, false);
  else {
    // Otisk dřívější karty se přenese dřív, než pokladna slevu uvolní.
    await applyFootprint(p, cardId, email);
    await mutateCard(p, cardId, (c) => ({ card: { ...c, verified: true }, reason: 'verified', audit: ['card.verified', 'E-mail potvrzen kódem na pokladně'] }), actor);
    await grantWelcome(p, cardId);
  }
  return liveCardId(p.id, cardId);
}
/** Sloučená karta vede na tu, do které se slila. */
export async function liveCardId(pid: string, cardId: string): Promise<string> {
  const c = await getCard(pid, cardId);
  return c?.status === 'merged' && c.mergedInto ? c.mergedInto : cardId;
}

/** E-mail je prokázaný: připojí ho k účtu, sloučí duplicitní účty a převezme karty z pokladny. */
async function emailVerified(email: string, customerId: string | null, change: boolean): Promise<CustomerDoc> {
  const ref = col.emails().doc(emailKey(email));
  const idx = (await ref.get()).data() as { customerId?: string; orphans?: string[] } | undefined;
  const owner = idx?.customerId ? await getCustomer(idx.customerId) : null;
  let c = customerId ? await getCustomer(customerId) : null;
  if (!c && owner) c = owner;
  if (!c) c = await createCustomer({ email, emailVerified: true });
  // Karty, u kterých je tenhle e-mail nově prokázaný: přenese se na ně otisk dřívější karty.
  const fresh = new Set<string>(!c.emailVerified || c.email !== email ? Object.keys(c.cards) : []);
  if (owner && owner.id !== c.id) { Object.keys(c.cards).forEach((x) => fresh.add(x)); c = await mergeCustomers(c, owner); }
  const old = c.email;
  if (!c.emailVerified || c.email !== email) {
    c = { ...c, email, emailVerified: true, pendingEmail: '' };
    await col.customers().doc(c.id).update({ email, emailVerified: true, pendingEmail: '' });
  }
  await ref.set({ customerId: c.id, orphans: FieldValue.delete() }, { merge: true });
  if (change && old && old !== email) {
    await col.emails().doc(emailKey(old)).delete();
    // Bonusy vyčerpané pod starou adresou by jinak šlo získat znovu na nové kartě s ní.
    for (const [pid, cardId] of Object.entries(c.cards)) { const [p, card] = await Promise.all([getProgram(pid), getCard(pid, cardId)]); if (p && card && keepsFootprint(p)) { const b = db.batch(); leaveFootprint(b, p, card, old, { debt: false }); await b.commit(); } }
  }
  for (const o of idx?.orphans ?? []) {
    const [pid, cardId] = o.split('/');
    const p = await getProgram(pid);
    const card = p ? await getCard(pid, cardId) : null;
    if (!p || !card || card.customerId || !['active', 'blocked'].includes(card.status) || card.email !== email) continue;
    fresh.add(pid);
    try {
      if (c.cards[pid]) await mergeCards(p, cardId, c.cards[pid], CUSTOMER);
      else { await linkCard(p, cardId, c); c.cards[pid] = cardId; if (!c.name && card.name) { c.name = card.name; await col.customers().doc(c.id).update({ name: card.name }); } }
    } catch (e) { console.error('Věrnostní karty: připojení karty k účtu', e); }
  }
  for (const pid of fresh) { const p = c.cards[pid] ? await getProgram(pid) : null; if (p) await applyFootprint(p, c.cards[pid], email); }
  await syncCards(c);
  for (const [pid, cardId] of Object.entries(c.cards)) { const p = await getProgram(pid); if (p) await grantWelcome(p, cardId); }
  return c;
}

async function mergeCustomers(from: CustomerDoc, into: CustomerDoc): Promise<CustomerDoc> {
  const cards = { ...into.cards };
  for (const [pid, cardId] of Object.entries(from.cards)) {
    const p = await getProgram(pid);
    if (!p) continue;
    if (cards[pid]) await mergeCards(p, cardId, cards[pid], CUSTOMER);
    else {
      await mutateCard(p, cardId, (card, t) => {
        t.delete(col.codes().doc(`c_${pid}_${from.id}`));
        t.set(col.codes().doc(`c_${pid}_${into.id}`), { programId: pid, cardId, kind: 'customer', at: nowIso() });
        return { card: { ...card, customerId: into.id }, reason: 'link' };
      }, CUSTOMER);
      cards[pid] = cardId;
    }
  }
  const next: CustomerDoc = { ...into, cards, name: into.name || from.name, phone: into.phone || from.phone, birthday: into.birthday ?? (into.birthdayLocked ? null : from.birthday), birthdayLocked: !!into.birthdayLocked || !!into.birthday || !!from.birthdayLocked || !!from.birthday };
  await col.customers().doc(into.id).set(next);
  // Passkey přidaný před ověřením e-mailu se nepřenáší – mohl by patřit někomu jinému.
  await dropIdentity(from);
  return next;
}

async function dropIdentity(c: CustomerDoc) {
  const [s, k, u] = await Promise.all([col.sessions(), col.passkeys(), col.push()].map((q) => q.where('customerId', '==', c.id).get()));
  await Promise.all([...s.docs, ...k.docs, ...u.docs].map((d) => d.ref.delete()));
  if (c.email) {
    const ref = col.emails().doc(emailKey(c.email));
    if ((await ref.get()).data()?.customerId === c.id) await ref.delete();
  }
  await col.customers().doc(c.id).delete();
}

/** Promítne jméno a kontakty z účtu do karet, aby je podnik viděl aktuální. */
export async function syncCards(c: CustomerDoc, o: { clearBirthday?: boolean } = {}) {
  for (const [pid, cardId] of Object.entries(c.cards)) {
    const card = await getCard(pid, cardId);
    if (!card) continue;
    const day = c.birthday ? c.birthday.slice(5) : null;
    const birthday = o.clearBirthday ? { birthday: null, birthdaySetAt: null, birthdayBy: null } : card.birthdayBy === 'shop' || day === card.birthday ? {} : { birthday: day, birthdaySetAt: day ? nowIso() : null };
    await cardsCol(pid).doc(cardId).update({ name: c.name, nameKey: normName(c.name), email: c.email || c.pendingEmail, phone: c.phone, lang: c.lang, verified: c.emailVerified, ...birthday, updatedAt: nowIso() }).catch(() => undefined);
  }
}

export async function updateProfile(c: CustomerDoc, patch: { name?: string; phone?: string; birthday?: string | null; lang?: 'cs' | 'en' }): Promise<CustomerDoc> {
  const newBirthday = patch.birthday !== undefined && patch.birthday !== c.birthday;
  // Zadat jde jednou, smazat kdykoli. Jinak by si šlo datum posouvat podle toho, kdy se bonus hodí.
  if (newBirthday && patch.birthday && (c.birthday || c.birthdayLocked)) throw new HttpError(409, 'birthday_locked', c.lang === 'en' ? 'You can enter your date of birth only once. The shop can correct it for you.' : 'Datum narození jde zadat jen jednou. Opravu vám udělá obchod.');
  const next = { ...c, ...(patch.name !== undefined ? { name: patch.name.trim() } : {}), ...(patch.phone !== undefined ? { phone: normPhone(patch.phone) } : {}), ...(newBirthday ? { birthday: patch.birthday ?? null, birthdayLocked: true } : {}), ...(patch.lang ? { lang: patch.lang } : {}) };
  await col.customers().doc(c.id).update({ name: next.name, phone: next.phone, birthday: next.birthday, birthdayLocked: !!next.birthdayLocked, lang: next.lang });
  await syncCards(next, { clearBirthday: newBirthday && !next.birthday });
  return next;
}

/* ————— Export a smazání ————— */

export async function exportCustomer(c: CustomerDoc) {
  const cards = await Promise.all(Object.entries(c.cards).map(async ([pid, cardId]) => {
    const [p, card, history] = await Promise.all([getProgram(pid), getCard(pid, cardId), cardHistory(pid, cardId, 1000)]);
    if (!card) return null;
    const { authToken, token, hold, ...rest } = card;
    void authToken; void token; void hold;
    return { obchod: p ? (p.published ?? p.draft).name : pid, karta: rest, historie: history };
  }));
  const [consents, passkeys, sessions] = await Promise.all([col.consents().where('customerId', '==', c.id).get(), listPasskeys(c.id), col.sessions().where('customerId', '==', c.id).get()]);
  return { format: 'uctarna-vernostni-karty', exportedAt: nowIso(), ucet: c, karty: cards.filter(Boolean), souhlasy: consents.docs.map((d) => d.data()), passkeys, prihlasenaZarizeni: sessions.docs.map((d) => ({ od: d.data().createdAt, zarizeni: d.data().ua })) };
}

export async function deleteCustomer(c: CustomerDoc, why = 'smazání účtu zákazníkem') {
  for (const [pid, cardId] of Object.entries(c.cards)) await eraseCard({ id: pid }, cardId, CUSTOMER, why);
  // Doklad o souhlasech zůstává bez vazby na osobu (obrana právních nároků, 5 let).
  const cons = await col.consents().where('customerId', '==', c.id).get();
  await Promise.all(cons.docs.map((d) => d.ref.update({ customerId: null, customerRef: sha256(`${c.id}`).slice(0, 16), accountDeletedAt: nowIso() })));
  await dropIdentity(c);
}

export async function leaveProgram(c: CustomerDoc, pid: string) {
  const cardId = c.cards[pid];
  if (!cardId) throw new HttpError(404, 'card_not_found', 'Karta nenalezena');
  await eraseCard({ id: pid }, cardId, CUSTOMER, 'zákazník kartu zrušil');
  await col.customers().doc(c.id).update({ [`cards.${pid}`]: FieldValue.delete() });
}

/* ————— Passkeys (WebAuthn) ————— */

/** Passkey patří doméně věrnostních karet; jinde (náhled před spuštěním domény) se nenabízí. */
export function relyingParty(origin: string): { rpID: string; origin: string } | null {
  let u: URL;
  try { u = new URL(origin); } catch { return null; }
  if (u.hostname === LOYALTY_HOST && u.protocol === 'https:') return { rpID: LOYALTY_HOST, origin: u.origin };
  if (u.hostname === 'localhost' && process.env.NODE_ENV !== 'production') return { rpID: 'localhost', origin: u.origin };
  return null;
}
const needRp = (origin: string) => {
  const rp = relyingParty(origin);
  if (!rp) throw new HttpError(400, 'no_passkey_here', 'Passkey na této adrese nefunguje.');
  return rp;
};

async function saveChallenge(challenge: string, customerId: string | null) {
  const id = rid(20);
  await col.otps().doc(id).set({ kind: 'webauthn', challenge, customerId, exp: new Date(Date.now() + 5 * 60_000).toISOString() });
  return id;
}
/** Výzva platí jednou. */
async function takeChallenge(id: string, customerId: string | null): Promise<string> {
  if (!/^[A-Za-z0-9]{20}$/.test(id)) throw new HttpError(400, 'bad_challenge', 'Zkuste to prosím znovu.');
  const ref = col.otps().doc(id);
  return db.runTransaction(async (t) => {
    const d = (await t.get(ref)).data();
    if (!d || d.kind !== 'webauthn' || d.exp < nowIso() || d.customerId !== customerId) throw new HttpError(400, 'bad_challenge', 'Platnost vypršela. Zkuste to prosím znovu.');
    t.delete(ref);
    return d.challenge as string;
  });
}

export async function listPasskeys(customerId: string) {
  const s = await col.passkeys().where('customerId', '==', customerId).get();
  return s.docs.map((d) => ({ id: d.id, name: d.data().name as string, createdAt: d.data().createdAt as string, lastUsedAt: (d.data().lastUsedAt as string) ?? null })).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
export async function passkeyRegisterOptions(c: CustomerDoc, origin: string) {
  const rp = needRp(origin);
  const existing = await col.passkeys().where('customerId', '==', c.id).get();
  if (existing.size >= 20) throw new HttpError(400, 'too_many', 'Máte už 20 passkeys. Nejdřív některý odeberte.');
  const options = await generateRegistrationOptions({
    rpName: 'Věrnostní karty Účtárna', rpID: rp.rpID, userName: c.email || c.pendingEmail || c.phone || c.name || 'Zákazník', userDisplayName: c.name || 'Zákazník', userID: new TextEncoder().encode(c.id),
    attestationType: 'none', excludeCredentials: existing.docs.map((d) => ({ id: d.id, transports: d.data().transports })), authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  return { options, challengeId: await saveChallenge(options.challenge, c.id) };
}
export async function passkeyRegister(c: CustomerDoc, origin: string, challengeId: string, response: RegistrationResponseJSON, name: string) {
  const rp = needRp(origin);
  const expectedChallenge = await takeChallenge(challengeId, c.id);
  const v = await verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: true }).catch(() => null);
  if (!v?.verified) throw new HttpError(400, 'passkey_failed', 'Passkey se nepodařilo ověřit.');
  const { credential } = v.registrationInfo;
  await col.passkeys().doc(credential.id).create(compact({ customerId: c.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter, transports: credential.transports ?? [], name: name.slice(0, 60) || 'Passkey', createdAt: nowIso(), lastUsedAt: null }));
}
export async function passkeyLoginOptions(origin: string) {
  const rp = needRp(origin);
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: 'required', allowCredentials: [] });
  return { options, challengeId: await saveChallenge(options.challenge, null) };
}
export async function passkeyLogin(origin: string, challengeId: string, response: AuthenticationResponseJSON): Promise<CustomerDoc> {
  const rp = needRp(origin);
  const expectedChallenge = await takeChallenge(challengeId, null);
  const unknown = () => new HttpError(400, 'passkey_unknown', 'Tenhle passkey neznáme. Přihlaste se e-mailem.');
  if (typeof response?.id !== 'string' || !/^[A-Za-z0-9_-]{10,1000}$/.test(response.id)) throw unknown();
  const ref = col.passkeys().doc(response.id);
  const k = (await ref.get()).data();
  if (!k) throw unknown();
  const v = await verifyAuthenticationResponse({ response, expectedChallenge, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: true, credential: { id: response.id, publicKey: new Uint8Array(Buffer.from(k.publicKey, 'base64url')), counter: k.counter, transports: k.transports } }).catch(() => null);
  if (!v?.verified) throw new HttpError(400, 'passkey_failed', 'Ověření se nepovedlo. Zkuste to znovu.');
  await ref.update({ counter: v.authenticationInfo.newCounter, lastUsedAt: nowIso() });
  const c = await getCustomer(k.customerId);
  if (!c) throw unknown();
  return c;
}
export async function removePasskey(customerId: string, id: string) {
  if (!/^[A-Za-z0-9_-]{10,1000}$/.test(id)) return;
  const ref = col.passkeys().doc(id);
  if ((await ref.get()).data()?.customerId === customerId) await ref.delete();
}

export { requireProgram, txCol };
