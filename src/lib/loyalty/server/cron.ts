import 'server-only';
import { after } from 'next/server';
import { formatBalance } from '../config';
import { addMonths, credit, expiryDay, pragueParts } from '../engine';
import { flushOutbox, eraseCard, mutateCard } from './cards';
import { campaignsCol, cardsCol, col, db, HttpError, nowIso, programRef, type CardDoc, type EventDoc, type ProgramDoc } from './core';
import { runCampaign, type CampaignDoc } from './campaigns';
import { deleteCustomer, type CustomerDoc } from './customers';
import { processEvent, pushToCustomer, sendMail } from './notify';
import { hydrate, programUrl, setStatus, dropProgramCache, existingStores } from './programs';

/*
 * Denní údržba. Každá část má časový strop a pokračuje tam, kde minule skončila,
 * takže velký program nikoho neblokuje a nic se neztratí.
 */

const SYSTEM = { uid: null, source: 'system' as const };
const DAY = 86_400_000;

/** Doklady, kterým se nepovedlo připsat body hned (výpadek, zavřená pokladna). */
async function sweepOutbox(deadline: number) {
  const snap = await db.collectionGroup('loyaltyOutbox').limit(500).get();
  const stores = new Set(snap.docs.map((d) => /^users\/([^/]+)\/stores\/([^/]+)\//.exec(d.ref.path)?.slice(1, 3).join('/')).filter((x): x is string => !!x));
  let done = 0, failed = 0;
  for (const s of stores) {
    if (Date.now() > deadline) break;
    const [uid, sid] = s.split('/');
    const r = await flushOutbox(uid, sid, 200);
    done += r.done; failed += r.failed;
    for (const id of r.eventIds) await processEvent(id);
  }
  if (failed) console.error(`Věrnostní karty: ${failed} dokladů se nepodařilo připsat`);
  return { done, failed };
}
async function sweepEvents(deadline: number) {
  const snap = await col.events().where('status', '==', 'pending').limit(300).get();
  let n = 0;
  for (const d of snap.docs) { if (Date.now() > deadline) break; await processEvent(d.id); n++; }
  return n;
}
export async function sweepCampaigns(deadline: number) {
  const today = pragueParts(new Date()).day;
  const progs = await col.programs().where('status', 'in', ['active', 'ending']).select('id').get();
  let pending = false;
  for (const p of progs.docs) {
    if (Date.now() > deadline) { pending = true; break; }
    for (const d of (await campaignsCol(p.id).where('status', 'in', ['scheduled', 'sending']).get()).docs) {
      const c = d.data() as CampaignDoc;
      if (c.status === 'scheduled') { if (!c.sendOn || c.sendOn > today) continue; await d.ref.update({ status: 'sending' }); }
      if (!(await runCampaign(p.id, c.id, deadline))) pending = true;
    }
  }
  return pending;
}

async function dailyCard(p: ProgramDoc, c: CardDoc, today: string): Promise<void> {
  const cfg = p.published ?? p.draft;
  const en = c.lang === 'en';
  const button = { label: en ? 'Open my card' : 'Otevřít kartu', url: programUrl(p, '/karta') };
  // Propadnutí bodů zapíše do historie `mutateCard` samo.
  if (c.state.lots.some((l) => l.exp && l.exp < today)) await mutateCard(p, c.id, (card) => ({ card, reason: 'expire' }), SYSTEM);
  if (c.status !== 'active') return;

  const soon = pragueParts(new Date(Date.now() + cfg.expiryNoticeDays * DAY)).day;
  const lot = c.state.lots.find((l) => l.exp && l.exp >= today && l.exp <= soon && l.left > 0);
  if (lot && c.expiryNoticeFor !== lot.exp && c.email && c.verified) {
    const day = new Date(`${lot.exp}T12:00:00Z`).toLocaleDateString(en ? 'en-GB' : 'cs-CZ');
    await sendMail(c.email, p, c.lang, { subject: en ? `${formatBalance(lot.left, c.state.unit, 'en')} expire on ${day}` : `${formatBalance(lot.left, c.state.unit)} vám ${day} propadne`, title: en ? 'Use them in time' : 'Využijte je včas', paragraphs: [en ? `${formatBalance(lot.left, c.state.unit, 'en')} on your card expire on ${day}.` : `Na kartě máte ${formatBalance(lot.left, c.state.unit)} s platností do ${day}. Potom propadnou.`], button });
    await cardsCol(p.id).doc(c.id).update({ expiryNoticeFor: lot.exp });
  }

  // Narozeninový bonus je výhoda programu; přání s nabídkou jde jen se souhlasem.
  if (cfg.birthday.enabled && cfg.birthday.bonus > 0 && c.birthday === today.slice(5) && c.birthdayYear !== today.slice(0, 4) && c.state.purchases > 0 && (!c.birthdaySetAt || Date.now() - Date.parse(c.birthdaySetAt) >= 30 * DAY)) {
    await mutateCard(p, c.id, (card, _t, config) => card.birthdayYear === today.slice(0, 4) ? { card, reason: 'noop' } : { card: { ...card, birthdayYear: today.slice(0, 4), state: credit(card.state, cfg.birthday.bonus, expiryDay(config, new Date())) }, tx: { type: 'birthday', delta: cfg.birthday.bonus, earned: cfg.birthday.bonus, note: 'Narozeninový bonus' }, reason: 'birthday' }, SYSTEM);
    if (c.marketing && c.email && c.verified) await sendMail(c.email, p, c.lang, { subject: en ? 'Happy birthday!' : 'Všechno nejlepší k narozeninám!', title: en ? 'Happy birthday!' : 'Všechno nejlepší!', paragraphs: [en ? `We added ${formatBalance(cfg.birthday.bonus, c.state.unit, 'en')} to your card.` : `Na kartu jsme vám připsali ${formatBalance(cfg.birthday.bonus, c.state.unit)}.`], button }, { cardId: c.id });
  }

  if (cfg.reactivation.enabled && c.marketing && c.lastPurchaseAt && c.lastPurchaseAt < new Date(Date.now() - cfg.reactivation.days * DAY).toISOString() && (!c.reactivatedAt || c.reactivatedAt < c.lastPurchaseAt)) {
    const text = cfg.reactivation.message || (en ? 'We miss you. Your rewards are still waiting.' : 'Dlouho jsme se neviděli. Vaše body na vás pořád čekají.');
    if (c.email && c.verified) await sendMail(c.email, p, c.lang, { subject: en ? 'We miss you' : 'Chybíte nám', title: cfg.name, paragraphs: [text, en ? `Your balance: ${formatBalance(c.state.balance, c.state.unit, 'en')}.` : `Na kartě máte ${formatBalance(c.state.balance, c.state.unit)}.`], button }, { cardId: c.id });
    else if (c.customerId) await pushToCustomer(c.customerId, { title: cfg.name, body: text.slice(0, 120), url: `/${p.slug}/karta` });
    await cardsCol(p.id).doc(c.id).update({ reactivatedAt: nowIso() });
  }

  // Uchování: 30 dní před koncem lhůty upozornění, potom anonymizace.
  const limit = addMonths(c.activeAt.slice(0, 10), cfg.retentionMonths);
  if (c.retentionNoticeAt && today >= limit && Date.now() - Date.parse(c.retentionNoticeAt) >= 30 * DAY) {
    await eraseCard(p, c.id, SYSTEM, `neaktivní ${cfg.retentionMonths} měsíců`);
    if (c.customerId) await col.customers().doc(c.customerId).update({ [`cards.${p.id}`]: (await import('firebase-admin/firestore')).FieldValue.delete() }).catch(() => undefined);
  } else if (!c.retentionNoticeAt && today >= pragueParts(new Date(Date.parse(`${limit}T12:00:00Z`) - 30 * DAY)).day) {
    if (c.email && c.verified) await sendMail(c.email, p, c.lang, { subject: en ? 'Your loyalty card will be deleted' : 'Vaši věrnostní kartu brzy smažeme', title: en ? 'Do you want to keep your card?' : 'Chcete si kartu nechat?', paragraphs: [en ? 'You have not used it for a long time, so we will delete it with your data in 30 days. A purchase with the card keeps it.' : 'Dlouho jste ji nepoužili, proto ji za 30 dní i s vašimi údaji smažeme. Stačí s ní nakoupit a zůstane.'], button });
    await cardsCol(p.id).doc(c.id).update({ retentionNoticeAt: nowIso() });
  }
}

async function dailyPrograms(deadline: number) {
  const today = pragueParts(new Date()).day;
  const snap = await col.programs().where('status', 'in', ['active', 'ending']).get();
  let cards = 0;
  for (const s of snap.docs) {
    const p = hydrate(s.data() as ProgramDoc);
    // Majitel smazal všechny prodejny programu: kartu už není kde použít.
    if ((p.status === 'ending' && p.endsAt && p.endsAt < nowIso()) || !(await existingStores(p)).length) {
      await setStatus(p, 'off', SYSTEM);
      await programRef(p.id).update({ status: 'archived' });
      dropProgramCache(p.id);
      continue;
    }
    const st = (s.data().daily as { day: string; cursor: string; done: boolean } | undefined) ?? { day: '', cursor: '', done: true };
    if (st.day === today && st.done) continue;
    let cursor = st.day === today || !st.done ? st.cursor : '';
    for (;;) {
      if (Date.now() > deadline) { await programRef(p.id).update({ daily: { day: today, cursor, done: false } }); return { cards, complete: false }; }
      let q: FirebaseFirestore.Query = cardsCol(p.id).orderBy('id').limit(100);
      if (cursor) q = q.startAfter(cursor);
      const page = await q.get();
      for (const d of page.docs) {
        const c = d.data() as CardDoc;
        cursor = c.id;
        if (c.status !== 'active' && c.status !== 'blocked') continue;
        cards++;
        await dailyCard(p, c, today).catch((e) => console.error('Věrnostní karty: denní údržba karty', c.id, e));
      }
      if (page.size < 100) break;
    }
    await programRef(p.id).update({ daily: { day: today, cursor: '', done: true } });
  }
  return { cards, complete: true };
}

async function cleanup() {
  const now = nowIso();
  let n = 0;
  for (const c of [col.otps(), col.sessions(), col.claims(), col.rate(), col.footprints()]) {
    const s = await c.where('exp', '<', now).limit(400).get();
    if (s.empty) continue;
    const b = db.batch();
    s.docs.forEach((d) => b.delete(d.ref));
    await b.commit();
    n += s.size;
  }
  const oldConsents = await col.consents().where('endedAt', '<', new Date(Date.now() - 5 * 365.25 * DAY).toISOString()).limit(400).get();
  if (!oldConsents.empty) { const b = db.batch(); oldConsents.docs.forEach((d) => b.delete(d.ref)); await b.commit(); n += oldConsents.size; }
  const oldEvents = await col.events().where('at', '<', new Date(Date.now() - 60 * DAY).toISOString()).limit(400).get();
  if (!oldEvents.empty) { const b = db.batch(); oldEvents.docs.filter((d) => (d.data() as EventDoc).status !== 'pending').forEach((d) => b.delete(d.ref)); await b.commit(); }
  // Účty bez jediné karty, do kterých se 3 roky nikdo nepřihlásil.
  const idle = await col.customers().where('lastSeenAt', '<', new Date(Date.now() - 3 * 365 * DAY).toISOString()).limit(50).get();
  for (const d of idle.docs) { const c = d.data() as CustomerDoc; if (!Object.keys(c.cards).length) await deleteCustomer(c, 'neaktivní účet'); }
  return n;
}

export async function runDaily() {
  const t0 = Date.now();
  const part = async <T,>(name: string, fn: () => Promise<T>) => { try { return await fn(); } catch (e) { console.error(`Věrnostní karty: cron ${name}`, e); return { error: (e as Error).message }; } };
  const outbox = await part('fronta', () => sweepOutbox(t0 + 15_000));
  const events = await part('události', () => sweepEvents(t0 + 22_000));
  const daily = await part('karty', () => dailyPrograms(t0 + 40_000));
  const campaigns = await part('zprávy', () => sweepCampaigns(t0 + 50_000));
  const cleaned = await part('úklid', cleanup);
  return { outbox, events, daily, campaigns, cleaned, ms: Date.now() - t0, more: campaigns === true || (typeof daily === 'object' && 'complete' in daily && !daily.complete) };
}

/** Pokračování dlouhé rozesílky v dalším volání funkce (jedno volání má časový strop). */
export function continueQueue(origin: string) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return;
  after(async () => { await fetch(`${origin}/api/loyalty/cron?job=queue`, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(3000) }).catch(() => undefined); });
}
export { HttpError };
