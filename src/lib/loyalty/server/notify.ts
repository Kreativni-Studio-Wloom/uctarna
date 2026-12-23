import 'server-only';
import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import webpush from 'web-push';
import { sendCustomerEmail } from '@/lib/mailer';
import { OPERATOR } from '@/lib/legal';
import { formatBalance, LOYALTY_URL } from '../config';
import { readableOn } from '../colors';
import { cardsCol, col, db, nowIso, sha256, sign, type CardDoc, type EventDoc, type ProgramDoc } from './core';
import { getProgram, programUrl } from './programs';

/*
 * Rozesílání událostí z fronty `loyaltyEvents` do kanálů: web push, e-mail, webhook podniku.
 * Apple / Google Wallet se později přidá jako další kanál do CHANNELS, nic jiného se nemění.
 * Otevřená karta na webu se obnovuje sama (živé čtení karty), frontu k tomu nepotřebuje.
 */

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
type Lang = 'cs' | 'en';
const baseUrl = () => process.env.LOYALTY_BASE_URL?.replace(/\/$/, '') || LOYALTY_URL;
export const loyaltyUrl = (path: string) => `${baseUrl()}${path}`;

export interface MailContent {
  subject: string;
  title: string;
  /** Odstavce prostého textu (HTML se escapuje tady) */
  paragraphs: string[];
  button?: { label: string; url: string };
  /** Velký jednorázový kód */
  code?: string;
  footnote?: string;
}

/** Jednotný e-mail v barvách podniku. `marketing` = označené obchodní sdělení s odhlášením. */
export async function sendMail(to: string, p: ProgramDoc | null, lang: Lang, m: MailContent, marketing?: { cardId: string }) {
  const c = p ? p.published ?? p.draft : null;
  const cs = lang === 'cs';
  const primary = c?.design.colors.primary ?? '#2242B8';
  const shop = c?.name ?? 'Věrnostní karty Účtárna';
  const unsub = marketing && p ? unsubscribeUrl(p.id, marketing.cardId) : null;
  const op = c?.terms.operator;
  const who = c ? `${op?.name || c.name}${op?.ico ? `, IČO ${op.ico}` : ''}${op?.address ? `, ${op.address}` : ''}` : `${OPERATOR.name}, IČO ${OPERATOR.ico}, ${OPERATOR.address}`;
  const privacy = p ? programUrl(p, '/ochrana-udaju') : `${OPERATOR.web}/ochrana-osobnich-udaju`;
  const foot = [
    marketing ? (cs ? `Obchodní sdělení. Dostáváte ho, protože jste s ním souhlasili ve věrnostním programu ${shop}.` : `Marketing message. You receive it because you agreed to it in the ${shop} loyalty programme.`) : cs ? `Servisní zpráva k vaší věrnostní kartě.` : 'Service message about your loyalty card.',
    `${cs ? 'Odesílatel' : 'Sender'}: ${who}.`,
    cs ? 'Technicky zajišťuje Účtárna.' : 'Delivered by Účtárna.',
  ];
  const logo = c?.design.logo ? `<img src="${loyaltyUrl(`/api/loyalty/asset/${c.design.logo}`)}" alt="${esc(shop)}" height="44" style="height:44px;width:auto;max-width:220px;display:block">` : `<div style="font-weight:700;font-size:18px">${esc(shop)}</div>`;
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;background:#f4f4f2;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d211f">
<div style="max-width:540px;margin:0 auto;padding:24px 16px"><div style="padding:4px 4px 18px">${logo}</div>
<div style="background:#fff;border-radius:16px;padding:28px 24px"><h1 style="margin:0 0 12px;font-size:22px;line-height:1.3">${esc(m.title)}</h1>
${m.paragraphs.map((x) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.55;white-space:pre-line">${esc(x)}</p>`).join('\n')}
${m.code ? `<div style="margin:18px 0;padding:16px;border-radius:12px;background:#f4f4f2;text-align:center;font-size:32px;font-weight:700;letter-spacing:8px;font-family:Menlo,Consolas,monospace">${esc(m.code)}</div>` : ''}
${m.button ? `<p style="margin:22px 0 6px"><a href="${esc(m.button.url)}" style="display:inline-block;background:${primary};color:${readableOn(primary)};text-decoration:none;font-weight:600;font-size:16px;padding:14px 22px;border-radius:12px">${esc(m.button.label)}</a></p>` : ''}
${m.footnote ? `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#5c635f">${esc(m.footnote)}</p>` : ''}</div>
<div style="padding:18px 6px;font-size:12px;line-height:1.6;color:#5c635f">${foot.map(esc).join('<br>')}<br><a href="${esc(privacy)}" style="color:#5c635f">${cs ? 'Ochrana osobních údajů' : 'Privacy'}</a>${unsub ? ` · <a href="${esc(unsub)}" style="color:#5c635f">${cs ? 'Odhlásit novinky' : 'Unsubscribe'}</a>` : ''}</div></div></body></html>`;
  const text = [m.title, '', ...m.paragraphs, ...(m.code ? ['', m.code] : []), ...(m.button ? ['', `${m.button.label}: ${m.button.url}`] : []), ...(m.footnote ? ['', m.footnote] : []), '', '--', ...foot, privacy, ...(unsub ? [`${cs ? 'Odhlásit novinky' : 'Unsubscribe'}: ${unsub}`] : [])].join('\n');
  await sendCustomerEmail({
    to, fromName: c ? `${shop} (Účtárna)` : shop, replyTo: c?.design.contact.email || op?.email || undefined,
    subject: marketing ? `${m.subject}` : m.subject, html, text, unsubscribeUrl: unsub ? `${loyaltyUrl('/api/loyalty/unsubscribe')}?${unsub.split('?')[1]}` : undefined,
  });
}

export const unsubscribeUrl = (pid: string, cardId: string) => loyaltyUrl(`/odhlaseni-odberu?p=${pid}&c=${cardId}&s=${sign('unsub', `${pid}:${cardId}`)}`);

/* ————— Web push ————— */

const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|notify\.windows\.com|push\.services\.mozilla\.com|updates\.push\.services\.mozilla\.com)$/;
export const validPushEndpoint = (u: string) => { try { const x = new URL(u); return x.protocol === 'https:' && PUSH_HOSTS.test(x.hostname); } catch { return false; } };

let vapid: { publicKey: string; privateKey: string } | null = null;
/** Klíče pro web push si server vytvoří sám při prvním použití. */
export async function vapidKeys() {
  if (vapid) return vapid;
  const ref = col.config().doc('vapid');
  vapid = await db.runTransaction(async (t) => {
    const s = await t.get(ref);
    if (s.exists) return s.data() as { publicKey: string; privateKey: string };
    const k = webpush.generateVAPIDKeys();
    t.set(ref, { ...k, createdAt: nowIso() });
    return k;
  });
  return vapid;
}

export async function pushToCustomer(customerId: string, payload: { title: string; body: string; url: string; tag?: string; icon?: string }): Promise<number> {
  const subs = await col.push().where('customerId', '==', customerId).limit(20).get();
  if (subs.empty) return 0;
  const k = await vapidKeys();
  let sent = 0;
  await Promise.all(subs.docs.map(async (d) => {
    const s = d.data() as { endpoint: string; keys: { p256dh: string; auth: string } };
    if (!validPushEndpoint(s.endpoint)) return d.ref.delete();
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload), { vapidDetails: { subject: `mailto:${OPERATOR.email}`, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 86_400, timeout: 8000 });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await d.ref.delete();
    }
  }));
  return sent;
}
export async function savePush(customerId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  await col.push().doc(sha256(sub.endpoint).slice(0, 40)).set({ customerId, endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, createdAt: nowIso() });
}

/* ————— Webhook podniku ————— */

const isPrivate = (ip: string) => /^(0\.|10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|22[4-9]\.|2[3-5]\d\.)/.test(ip) || /^(::1?$|::ffff:|f[cd]|fe[89ab])/i.test(ip);
export async function assertPublicUrl(raw: string): Promise<URL> {
  const u = new URL(raw);
  if (u.protocol !== 'https:' || (u.port && u.port !== '443') || u.username) throw new Error('Adresa musí být veřejná a https://');
  const ips = isIP(u.hostname) ? [{ address: u.hostname }] : await lookup(u.hostname, { all: true });
  if (!ips.length || ips.some((i) => isPrivate(i.address))) throw new Error('Adresa nevede na veřejný server');
  return u;
}
async function callWebhook(p: ProgramDoc, ev: EventDoc, card: CardDoc | null) {
  const url = (p.published ?? p.draft).webhook.url;
  if (!url) return;
  await assertPublicUrl(url);
  const body = JSON.stringify({ id: ev.id, type: ev.type, at: ev.at, programId: p.id, card: card ? { id: card.id, number: card.number, balance: card.state.balance, unit: card.state.unit, tierId: card.tierId } : { id: ev.cardId }, data: ev.data });
  const t = Math.floor(Date.now() / 1000);
  const mac = createHmac('sha256', p.webhookSecret).update(`${t}.${body}`).digest('hex');
  const r = await fetch(url, { method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(6000), headers: { 'Content-Type': 'application/json', 'User-Agent': 'Uctarna-Loyalty/1', 'X-Uctarna-Signature': `t=${t},v1=${mac}` } });
  if (r.status >= 500 || r.status === 429) throw new Error(`webhook ${r.status}`);
}

/* ————— Zpracování fronty ————— */

type Channel = (p: ProgramDoc, ev: EventDoc, card: CardDoc | null) => Promise<void>;

const CHANNELS: Record<string, Channel> = {
  async push(p, ev, card) {
    if (ev.type !== 'card.updated' || !card?.customerId) return;
    const delta = Number(ev.data.delta ?? 0);
    const unlocked = (ev.data.unlocked as string[]) ?? [];
    if (!delta && !unlocked.length) return;
    const en = card.lang === 'en';
    const name = (p.published ?? p.draft).name;
    const amount = formatBalance(delta, card.state.unit, card.lang);
    const body = unlocked.length ? (en ? `Reward unlocked: ${unlocked[0]}` : `Máte nárok na odměnu: ${unlocked[0]}`) : `${delta > 0 ? '+' : ''}${amount} · ${en ? 'balance' : 'stav'} ${formatBalance(card.state.balance, card.state.unit, card.lang)}`;
    await pushToCustomer(card.customerId, { title: name, body, url: `/${p.slug}/karta`, tag: `card-${card.id}` });
  },
  async email(p, ev, card) {
    if (!card?.email || !card.verified || card.status !== 'active') return;
    const en = card.lang === 'en';
    const url = programUrl(p, '/karta');
    const unlocked = (ev.data.unlocked as string[]) ?? [];
    const button = { label: en ? 'Open my card' : 'Otevřít kartu', url };
    if (ev.type === 'card.updated' && unlocked.length)
      await sendMail(card.email, p, card.lang, { subject: en ? `Your reward is ready: ${unlocked[0]}` : `Čeká na vás odměna: ${unlocked[0]}`, title: en ? 'You unlocked a reward' : 'Máte nárok na odměnu', paragraphs: [en ? `Your balance is ${formatBalance(card.state.balance, card.state.unit, 'en')}. You can now redeem: ${unlocked.join(', ')}. Just show your card at the till.` : `Máte ${formatBalance(card.state.balance, card.state.unit)}. Můžete si vybrat: ${unlocked.join(', ')}. Stačí na pokladně ukázat kartu.`], button });
    if (ev.type === 'card.created' && ev.data.source !== 'pos')
      await sendMail(card.email, p, card.lang, { subject: en ? 'Your loyalty card is ready' : 'Vaše věrnostní karta je připravená', title: en ? `Welcome, ${card.name}` : `Vítejte, ${card.name}`, paragraphs: [en ? 'Show the code from your card at the till and collect rewards with every purchase.' : 'Na pokladně ukažte kód z karty a sbírejte odměny za každý nákup.'], button });
  },
  webhook: callWebhook,
};

const PROGRAM_BATCH = 100;
/** Změna vzhledu nebo pravidel: projde karty po dávkách, ať se databáze ani pošta nezahltí. */
async function processProgramEvent(p: ProgramDoc, ev: EventDoc): Promise<boolean> {
  const cursor = String(ev.data.cursor ?? '');
  let q: FirebaseFirestore.Query = cardsCol(p.id).orderBy('id').limit(PROGRAM_BATCH);
  if (cursor) q = q.startAfter(cursor);
  const snap = await q.get();
  const live = snap.docs.filter((d) => ['active', 'blocked'].includes(d.data().status));
  const b = db.batch();
  // Změna `designVersion` probudí otevřené karty (a později Wallet).
  for (const d of live) b.update(d.ref, { designVersion: p.version, updatedAt: nowIso() });
  if (live.length) await b.commit();
  if (ev.data.notify) {
    const rules = (ev.data.rulesChanged as string[]) ?? [];
    const ending = ev.data.ending as string | undefined;
    for (const d of live) {
      const c = d.data() as CardDoc;
      if (!c.email || !c.verified) continue;
      const en = c.lang === 'en';
      const day = ending ? new Date(ending).toLocaleDateString(en ? 'en-GB' : 'cs-CZ', { timeZone: 'Europe/Prague' }) : '';
      const legacy = p.legacy ? new Date(p.legacy.until).toLocaleDateString(en ? 'en-GB' : 'cs-CZ', { timeZone: 'Europe/Prague' }) : null;
      await sendMail(c.email, p, c.lang, ending
        ? { subject: en ? 'The loyalty programme is ending' : 'Věrnostní program končí', title: en ? 'Use your points in time' : 'Využijte své body včas', paragraphs: [en ? `The programme ends on ${day}. You have ${formatBalance(c.state.balance, c.state.unit, 'en')}; you can redeem rewards until then.` : `Program končí ${day}. Máte ${formatBalance(c.state.balance, c.state.unit)}, odměny si můžete vybrat do tohoto dne.`], button: { label: en ? 'Open my card' : 'Otevřít kartu', url: programUrl(p, '/karta') } }
        : { subject: en ? 'Changes to the loyalty programme' : 'Změna podmínek věrnostního programu', title: en ? 'We updated the programme rules' : 'Upravili jsme pravidla programu', paragraphs: [en ? `What changed: rules of the programme.${legacy ? ` Your card follows the previous rules until ${legacy}.` : ''}` : `Co se mění: ${rules.join(', ')}.${legacy ? ` Vaše karta do ${legacy} dobíhá podle původních pravidel.` : ''}`], button: { label: en ? 'See the terms' : 'Zobrazit podmínky', url: programUrl(p, '/podminky') } }).catch((e) => console.error('Věrnostní karty: oznámení změny', e));
    }
  }
  if (snap.size === PROGRAM_BATCH) {
    await col.events().doc(ev.id).update({ 'data.cursor': snap.docs[snap.docs.length - 1].id });
    return false;
  }
  return true;
}

export async function processEvent(id: string): Promise<boolean> {
  const ref = col.events().doc(id);
  // Zámek: stejnou událost nesmí zpracovat souběžně pokladna i cron.
  const ev = await db.runTransaction(async (t) => {
    const e = (await t.get(ref)).data() as (EventDoc & { lockUntil?: string }) | undefined;
    if (!e || e.status !== 'pending' || (e.lockUntil && e.lockUntil > nowIso())) return null;
    t.update(ref, { lockUntil: new Date(Date.now() + 90_000).toISOString(), attempts: e.attempts + 1 });
    return e;
  });
  if (!ev) return true;
  const p = await getProgram(ev.programId);
  if (!p) { await ref.update({ status: 'done', lockUntil: null }); return true; }
  try {
    if (ev.type === 'program.updated') {
      const finished = await processProgramEvent(p, ev);
      await ref.update(finished ? { status: 'done', lockUntil: null } : { lockUntil: null, attempts: 0 });
      return finished;
    }
    const card = ev.cardId ? ((await cardsCol(p.id).doc(ev.cardId).get()).data() as CardDoc | undefined) ?? null : null;
    const done = new Set(ev.done);
    const errors: string[] = [];
    for (const [name, fn] of Object.entries(CHANNELS)) {
      if (done.has(name)) continue;
      try { await fn(p, ev, card); done.add(name); } catch (e) { errors.push(`${name}: ${(e as Error).message}`); }
    }
    const status = !errors.length ? 'done' : ev.attempts + 1 >= 5 ? 'failed' : 'pending';
    await ref.update({ status, done: [...done], lockUntil: null, lastError: errors.join('; ').slice(0, 500) });
    if (errors.length) console.error('Věrnostní karty: událost', id, errors);
    return status === 'done';
  } catch (e) {
    await ref.update({ lockUntil: null, status: ev.attempts + 1 >= 5 ? 'failed' : 'pending', lastError: String((e as Error).message).slice(0, 500) });
    console.error('Věrnostní karty: zpracování události selhalo', id, e);
    return false;
  }
}

export async function processEvents(ids: string[]) {
  for (const id of ids) {
    // Velký program se dojede v téže instanci, dokud stačí čas; zbytek převezme cron.
    const deadline = Date.now() + 40_000;
    while (!(await processEvent(id)) && Date.now() < deadline) {
      const e = (await col.events().doc(id).get()).data() as EventDoc | undefined;
      if (!e || e.type !== 'program.updated' || e.status !== 'pending') break;
    }
  }
}
