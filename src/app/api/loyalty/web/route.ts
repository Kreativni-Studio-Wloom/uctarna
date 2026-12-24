import { z } from 'zod';
import { NextResponse } from 'next/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { col, clientIp, HttpError, nowIso, rateLimit, rateLimitLocal, verifySign, type ProgramDoc } from '@/lib/loyalty/server/core';
import * as U from '@/lib/loyalty/server/customers';
import { cardHistory, getCard, qrContent } from '@/lib/loyalty/server/cards';
import { acceptsMembers, getProgram, isRunning, programBySlug } from '@/lib/loyalty/server/programs';
import { savePush, validPushEndpoint, vapidKeys, sendMail } from '@/lib/loyalty/server/notify';
import { assertSameOrigin, currentCustomer, loyaltyError, originOf, sessionCookie } from '@/lib/loyalty/server/http';
import { customerCard, customerTx, publicProgram } from '@/lib/loyalty/server/view';
import { OPERATOR } from '@/lib/legal';
import { account } from '@/lib/loyalty/server/account';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const slug = z.string().regex(/^[a-z0-9-]{3,40}$/);
const lang = z.enum(['cs', 'en']).default('cs');
const email = z.string().trim().email('Zkontrolujte e-mail').max(120);
const birthday = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => { const y = Number(d.slice(0, 4)); return y > 1900 && Date.parse(d) < Date.now() - 15 * 365.25 * 86_400_000; }, 'Kartu si může založit člověk od 15 let').nullable();
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('me') }),
  z.object({ action: z.literal('card'), slug }),
  z.object({ action: z.literal('history'), slug, before: z.string().max(40).optional() }),
  z.object({ action: z.literal('qr'), slug }),
  z.object({
    action: z.literal('register'), slug, name: z.string().trim().max(80), email: z.union([z.literal(''), email]).default(''), phone: z.union([z.literal(''), z.string().trim().regex(/^\+?[\d\s()-]{9,20}$/, 'Zkontrolujte telefon')]).default(''), birthday: birthday.default(null),
    terms: z.literal(true, { errorMap: () => ({ message: 'Potvrďte souhlas s podmínkami' }) }), age: z.literal(true, { errorMap: () => ({ message: 'Potvrďte věk' }) }), marketing: z.boolean().default(false), lang, store: z.string().max(60).optional(), referral: z.string().regex(/^[A-Za-z0-9]{10,40}$/).optional(), claim: z.string().regex(/^[A-Za-z0-9]{24}$/).optional(), hp: z.string().max(200).default(''),
  }),
  z.object({ action: z.literal('otp'), email, lang, next: z.string().max(200).optional() }),
  z.object({ action: z.literal('verify'), id: z.string().max(40), code: z.string().regex(/^\d{6}$/).optional(), link: z.string().max(60).optional() }),
  z.object({ action: z.literal('resend') }),
  z.object({ action: z.literal('changeEmail'), email }),
  z.object({ action: z.literal('passkeyLoginOptions') }),
  z.object({ action: z.literal('passkeyLogin'), challengeId: z.string().max(40), response: z.record(z.unknown()) }),
  z.object({ action: z.literal('passkeyOptions') }),
  z.object({ action: z.literal('passkeySave'), challengeId: z.string().max(40), response: z.record(z.unknown()), name: z.string().max(60).default('') }),
  z.object({ action: z.literal('passkeyRemove'), id: z.string().max(1000) }),
  z.object({ action: z.literal('profile'), name: z.string().trim().min(1, 'Vyplňte jméno').max(80).optional(), phone: z.union([z.literal(''), z.string().trim().regex(/^\+?[\d\s()-]{9,20}$/, 'Zkontrolujte telefon')]).optional(), birthday: birthday.optional(), lang: z.enum(['cs', 'en']).optional() }),
  z.object({ action: z.literal('marketing'), slug, granted: z.boolean() }),
  z.object({ action: z.literal('leave'), slug }),
  z.object({ action: z.literal('push'), endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }),
  z.object({ action: z.literal('pushKey') }),
  z.object({ action: z.literal('signOutElsewhere') }),
  z.object({ action: z.literal('logout') }),
  z.object({ action: z.literal('export') }),
  z.object({ action: z.literal('delete'), confirm: z.literal('SMAZAT') }),
  z.object({ action: z.literal('search'), q: z.string().max(60) }),
  z.object({ action: z.literal('report'), slug, reason: z.string().trim().min(5, 'Popište, co je špatně').max(1000), contact: z.string().max(120).default('') }),
  z.object({ action: z.literal('unsubscribe'), p: z.string().max(40), c: z.string().max(40), s: z.string().max(64) }),
]);

const json = (body: object, cookie?: ReturnType<typeof sessionCookie>) => {
  const r = NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  if (cookie) r.cookies.set(cookie);
  return r;
};

/** POST /api/loyalty/web – vše, co dělá zákazník. Přihlášení je v HttpOnly cookie. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const b = schema.parse(await request.json().catch(() => null));
    const ip = clientIp(request);
    rateLimitLocal(`web:${ip}`, 120, 60);
    const ua = request.headers.get('user-agent') ?? '';
    const s = await currentCustomer();
    const me = s?.customer ?? null;
    const need = () => { if (!me) throw new HttpError(401, 'signed_out', 'Přihlaste se prosím.'); return me; };
    const program = async (sl: string): Promise<ProgramDoc> => {
      const r = await programBySlug(sl);
      if (!r) throw new HttpError(404, 'shop_not_found', 'Obchod nenalezen');
      return r.program;
    };
    const signIn = async (c: U.CustomerDoc, extra: object = {}) => {
      if (s && s.customer.id === c.id) return json({ customer: await account(c), ...extra });
      const n = await U.createSession(c.id, ua);
      return json({ customer: await account(c), ...extra }, sessionCookie(n.token, n.maxAge));
    };

    switch (b.action) {
      case 'me': return json({ customer: me ? await account(me) : null });
      case 'card': {
        const c = need(); const p = await program(b.slug);
        const card = c.cards[p.id] ? await getCard(p.id, c.cards[p.id]) : null;
        if (!card || card.status === 'deleted') throw new HttpError(404, 'no_card', 'U tohoto obchodu ještě kartu nemáte.');
        return json({ card: customerCard(p, card), program: publicProgram(p, undefined, c.lang) });
      }
      case 'history': {
        const c = need(); const p = await program(b.slug);
        if (!c.cards[p.id]) throw new HttpError(404, 'no_card', 'U tohoto obchodu ještě kartu nemáte.');
        const h = await cardHistory(p.id, c.cards[p.id], 30, b.before);
        return json({ items: h.map(customerTx), next: h.length === 30 ? h[29].at : null });
      }
      case 'qr': {
        const c = need(); const p = await program(b.slug);
        const card = c.cards[p.id] ? await getCard(p.id, c.cards[p.id]) : null;
        if (!card) throw new HttpError(404, 'no_card', 'Karta nenalezena');
        return json({ qr: qrContent(card, p.published ?? p.draft) });
      }
      case 'register': {
        if (b.hp) throw new HttpError(400, 'bot', 'Registraci se nepodařilo dokončit.');
        await rateLimit(`register:${ip}`, 12, 3600);
        if (b.email && !me) await rateLimit(`otp:${b.email.toLowerCase()}`, 5, 900);
        const p = await program(b.slug);
        if (!acceptsMembers(p)) throw new HttpError(409, 'program_off', 'Obchod teď nové karty nevydává.');
        if (!me?.name && !b.name) throw new HttpError(400, 'name_required', 'Vyplňte jméno');
        const storeId = b.store ? Object.entries(p.storePages).find(([, x]) => x.slug === b.store)?.[0] ?? null : null;
        const r = await U.register(p, me, { ...b, storeId });
        return signIn(r.customer, { card: customerCard(p, (await getCard(p.id, r.card.id)) ?? r.card), otpId: r.otpId });
      }
      case 'otp': {
        await rateLimit(`otp:${b.email.toLowerCase()}`, 5, 900);
        await rateLimit(`otp-ip:${ip}`, 20, 3600);
        const next = b.next && /^\/[a-z0-9/-]*$/i.test(b.next) ? b.next : '/moje-karty';
        const m = /^\/([a-z0-9-]{3,40})\//.exec(next);
        return json({ otpId: await U.requestOtp(b.email, { purpose: 'login', lang: b.lang, next, program: m ? (await programBySlug(m[1]))?.program ?? null : null }) });
      }
      case 'verify': {
        await rateLimit(`verify:${ip}`, 40, 900);
        return signIn(await U.verifyOtp(b.id, b, s ? { customerId: s.customer.id, sessionId: s.sessionId } : undefined));
      }
      case 'resend': {
        const c = need();
        const to = c.pendingEmail;
        if (!to) throw new HttpError(400, 'nothing', 'E-mail už máte ověřený.');
        await rateLimit(`otp:${to}`, 5, 900);
        const first = Object.keys(c.cards)[0];
        return json({ otpId: await U.requestOtp(to, { purpose: 'verify', customerId: c.id, lang: c.lang, program: first ? await getProgram(first) : null }), email: to });
      }
      case 'changeEmail': {
        const c = need();
        await rateLimit(`otp:${b.email.toLowerCase()}`, 5, 900);
        if (!c.emailVerified) await col.customers().doc(c.id).update({ pendingEmail: b.email.toLowerCase() });
        return json({ otpId: await U.requestOtp(b.email, { purpose: c.emailVerified ? 'change' : 'verify', customerId: c.id, lang: c.lang, next: '/ucet' }) });
      }
      case 'passkeyLoginOptions': { await rateLimit(`pk:${ip}`, 60, 900); return json(await U.passkeyLoginOptions(originOf(request))); }
      case 'passkeyLogin': return signIn(await U.passkeyLogin(originOf(request), b.challengeId, b.response as unknown as AuthenticationResponseJSON));
      case 'passkeyOptions': return json(await U.passkeyRegisterOptions(need(), originOf(request)));
      case 'passkeySave': { const c = need(); await U.passkeyRegister(c, originOf(request), b.challengeId, b.response as unknown as RegistrationResponseJSON, b.name || deviceName(ua)); return json({ customer: await account(c) }); }
      case 'passkeyRemove': { const c = need(); await U.removePasskey(c.id, b.id); return json({ customer: await account(c) }); }
      case 'profile': return json({ customer: await account(await U.updateProfile(need(), b)) });
      case 'marketing': {
        const c = need(); const p = await program(b.slug);
        if (!c.cards[p.id]) throw new HttpError(404, 'no_card', 'Karta nenalezena');
        await U.setMarketing(p, c.cards[p.id], b.granted, 'ucet');
        return json({ customer: await account(c) });
      }
      case 'leave': { const c = need(); const p = await program(b.slug); await U.leaveProgram(c, p.id); return json({ ok: true }); }
      case 'pushKey': return json({ key: (await vapidKeys()).publicKey });
      case 'push': { const c = need(); if (!validPushEndpoint(b.endpoint)) throw new HttpError(400, 'bad_push', 'Tenhle prohlížeč upozornění nepodporuje.'); await savePush(c.id, b); return json({ ok: true }); }
      case 'signOutElsewhere': { const c = need(); return json({ ended: await U.signOutElsewhere(c.id, s!.sessionId) }); }
      case 'logout': { if (s) await U.endSession(s.sessionId); return json({ ok: true }, sessionCookie('', 0)); }
      case 'export': { const c = need(); await rateLimit(`export:${c.id}`, 5, 3600); return json(await U.exportCustomer(c)); }
      case 'delete': { await U.deleteCustomer(need()); return json({ ok: true }, sessionCookie('', 0)); }
      case 'search': {
        const q = b.q.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        if (q.length < 2) return json({ shops: [] });
        const all = await directory();
        return json({ shops: all.filter((x) => x.key.includes(q)).slice(0, 8).map(({ key, ...x }) => (void key, x)) });
      }
      case 'report': {
        await rateLimit(`report:${ip}`, 5, 3600);
        const p = await program(b.slug);
        await col.reports().add({ programId: p.id, slug: b.slug, reason: b.reason, contact: b.contact, at: nowIso() });
        await sendMail(OPERATOR.email, null, 'cs', { subject: `Nahlášená stránka: ${b.slug}`, title: 'Nahlášené zneužití stránky', paragraphs: [`Stránka: /${b.slug}`, b.reason, `Kontakt: ${b.contact || 'neuveden'}`] }).catch(() => undefined);
        return json({ ok: true });
      }
      case 'unsubscribe': {
        if (!verifySign('unsub', `${b.p}:${b.c}`, b.s)) throw new HttpError(400, 'bad_link', 'Odkaz neplatí.');
        const p = await getProgram(b.p);
        if (p) await U.setMarketing(p, b.c, false, 'odhlášení z e-mailu');
        return json({ ok: true, shop: p ? (p.published ?? p.draft).name : '' });
      }
    }
  } catch (e) {
    return loyaltyError(e, 'web');
  }
}

const deviceName = (ua: string) => (/iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Zařízení');

let dir: { at: number; list: { slug: string; name: string; address: string; logo: string | null; key: string }[] } | null = null;
/** Adresář veřejných obchodů; v paměti 5 minut. */
async function directory() {
  if (dir && Date.now() - dir.at < 300_000) return dir.list;
  const snap = await col.programs().where('status', '==', 'active').select('slug', 'published', 'status').limit(2000).get();
  const list = snap.docs.flatMap((d) => { const x = d.data() as ProgramDoc; return x.slug && isRunning(x) ? [{ slug: x.slug, name: x.published!.name, address: x.published!.design.contact.address, logo: x.published!.design.logo, key: `${x.published!.name} ${x.slug} ${x.published!.design.contact.address}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() }] : []; });
  dir = { at: Date.now(), list };
  return list;
}
