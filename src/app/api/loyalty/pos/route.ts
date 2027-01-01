import { z } from 'zod';
import { reply, requireUser } from '@/lib/eet/http';
import { ID_RE } from '@/lib/eet/db';
import { resolveStoreAccess } from '@/lib/employees/server';
import { createAtTill, sendTillVerification } from '@/lib/loyalty/server/actions';
import * as C from '@/lib/loyalty/server/cards';
import { cardsCol, normEmail, HttpError, rateLimitLocal, storeDoc, type Actor, type CardDoc, type ProgramDoc } from '@/lib/loyalty/server/core';
import { liveCardId, verifyAtTill } from '@/lib/loyalty/server/customers';
import { dispatch, loyaltyError } from '@/lib/loyalty/server/http';
import { adjustFits, requireManager } from '@/lib/loyalty/server/pin';
import { isRunning, requireProgramForStore } from '@/lib/loyalty/server/programs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'fra1';
export const maxDuration = 30;

const id = z.string().regex(ID_RE);
const optId = id.optional();
const card = z.string().regex(/^[A-Za-z0-9]{10,40}$/);
const session = z.string().min(6).max(60);
const pin = z.string().regex(/^\d{4}$/).optional();
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('scan'), storeId: id, ownerUid: optId, code: z.string().min(3).max(300), session }),
  z.object({ action: z.literal('attach'), storeId: id, ownerUid: optId, cardId: card, session, force: z.boolean().default(false) }),
  z.object({ action: z.literal('release'), storeId: id, ownerUid: optId, cardId: card, session }),
  z.object({ action: z.literal('pin'), storeId: id, ownerUid: optId, pin }),
  z.object({ action: z.literal('redeem'), storeId: id, ownerUid: optId, cardId: card, session, pin }),
  z.object({ action: z.literal('receiptEmail'), storeId: id, ownerUid: optId, email: z.string().email().max(254) }),
  z.object({ action: z.literal('search'), storeId: id, ownerUid: optId, q: z.string().max(100) }),
  z.object({ action: z.literal('create'), storeId: id, ownerUid: optId, name: z.string().trim().min(1, 'Vyplňte jméno').max(80), email: z.string().trim().min(1, 'Vyplňte e-mail').max(120).email('Neplatný e-mail'), initialBalance: z.number().int().min(0).max(100_000).default(0), number: z.string().max(20).optional(), pin, session }),
  z.object({ action: z.literal('verifySend'), storeId: id, ownerUid: optId, cardId: card, email: z.union([z.literal(''), z.string().trim().email('Neplatný e-mail').max(120)]).default('') }),
  z.object({ action: z.literal('verifyCode'), storeId: id, ownerUid: optId, cardId: card, session, code: z.string().regex(/^\d{6}$/, 'Kód má 6 číslic') }),
  z.object({ action: z.literal('verifyCheck'), storeId: id, ownerUid: optId, cardId: card, session }),
  z.object({ action: z.literal('pair'), storeId: id, ownerUid: optId, cardId: card, number: z.string().max(20) }),
  z.object({ action: z.literal('settle'), storeId: id, ownerUid: optId, saleId: id }),
  z.object({ action: z.literal('reverse'), storeId: id, ownerUid: optId, saleId: id, reason: z.string().max(200).default('Doklad smazán') }),
  z.object({ action: z.literal('flush'), storeId: id, ownerUid: optId }),
  z.object({ action: z.literal('late'), storeId: id, ownerUid: optId, saleId: id, cardId: card, pin }),
  z.object({ action: z.literal('adjust'), storeId: id, ownerUid: optId, cardId: card, delta: z.number().int(), reason: z.string().trim().min(3, 'Napište důvod').max(300), pin }),
]);

/** Zásah, který smí jen vedoucí. Prodejna bez nastaveného PINu ho nevyžaduje; u rozdávání bodů (`strict`) bez PINu nejde. */
const manager = (ownerUid: string, storeId: string, value: string | undefined, strict = false) => requireManager(ownerUid, storeId, value, { strict });

/** POST /api/loyalty/pos – operace pokladny s kartou zákazníka. */
export async function POST(request: Request) {
  try {
    const actorUid = await requireUser(request);
    const b = schema.parse(await request.json().catch(() => null));
    const access = await resolveStoreAccess(actorUid, b.storeId, b.ownerUid, {
      requireAll: [b.action === 'receiptEmail' ? 'receiptsView' : b.action === 'reverse' ? 'posRefund' : 'posSell'],
    });
    const uid = access.ownerUid;
    rateLimitLocal(`pos:${actorUid}:${b.storeId}`, 150, 60);
    const actor: Actor = { uid: actorUid, source: 'pos' };
    if (b.action === 'settle') { const r = await C.settleSale(uid, b.storeId, b.saleId); dispatch(r.eventIds); return reply(r); }
    if (b.action === 'reverse') { const r = await C.reverseSale(uid, b.storeId, b.saleId, b.reason); dispatch(r.eventIds); return reply(r); }
    if (b.action === 'flush') { const r = await C.flushOutbox(uid, b.storeId); dispatch(r.eventIds); return reply(r); }

    const p = await requireProgramForStore(uid, b.storeId, false);
    if (b.action === 'receiptEmail') {
      rateLimitLocal(`receiptEmail:${actorUid}:${b.storeId}`, 40, 60);
      const cards = await cardsCol(p.id).where('email', '==', normEmail(b.email)).select('status').get();
      return reply({ ids: cards.docs.filter(d => ['active', 'blocked'].includes(d.get('status'))).map(d => d.id) });
    }
    if (b.action === 'release') { await C.releaseCard(p.id, b.cardId, b.session); return reply({ ok: true }); }
    if (!isRunning(p)) throw new HttpError(409, 'program_off', 'Věrnostní program je vypnutý.');
    switch (b.action) {
      case 'scan': {
        const r = await C.resolveCode(p, b.code);
        if ('unassigned' in r) return reply({ unassigned: r.unassigned });
        return reply({ card: await attach(p, r.card.id, b.session, b.storeId, uid, false, r.live) });
      }
      case 'attach':
        return reply({ card: await attach(p, b.cardId, b.session, b.storeId, uid, b.force) });
      case 'pin':
        await manager(uid, b.storeId, b.pin);
        return reply({ ok: true });
      case 'redeem':
        // Odměna bez aktuálního QR (zákazník ukázal jen číslo, nebo ho obsluha našla ručně).
        await manager(uid, b.storeId, b.pin, true);
        return reply({ card: await attach(p, b.cardId, b.session, b.storeId, uid, false, true) });
      case 'search': {
        rateLimitLocal(`search:${uid}:${b.storeId}`, 40, 60);
        return reply({ results: (await C.searchCards(p.id, b.q)).map(brief) });
      }
      case 'create': {
        if (b.initialBalance > 0) await manager(uid, b.storeId, b.pin, true);
        const ctx = { uid, actor, program: p, storeId: b.storeId, events: [] as string[] };
        const r = await createAtTill(ctx, { ...b, send: true });
        dispatch(ctx.events);
        return reply({ card: await attach(p, r.customer.id, b.session, b.storeId, uid), inviteUrl: r.inviteUrl, sent: r.sent });
      }
      /* Potvrzení e-mailu, na které čeká sleva v košíku. */
      case 'verifySend': return reply(await sendTillVerification(p, b.cardId, b.email, actor));
      case 'verifyCode': return reply({ card: await attach(p, await verifyAtTill(p, b.cardId, b.code, actor), b.session, b.storeId, uid) });
      case 'verifyCheck': {
        const live = await C.getCard(p.id, await liveCardId(p.id, b.cardId));
        return reply({ card: live?.verified ? await attach(p, live.id, b.session, b.storeId, uid) : null });
      }
      case 'pair': { const r = await C.reissueCard(p, b.cardId, actor, b.number.replace(/\D/g, '')); dispatch([r.eventId]); return reply({ ok: true }); }
      case 'late': { await manager(uid, b.storeId, b.pin); const r = await C.attachLate(p, b.storeId, b.saleId, b.cardId, actor); dispatch(r.eventIds); return reply(r); }
      case 'adjust': {
        if (b.pin || !(await adjustFits(p.id, b.delta, (p.published ?? p.draft).adjustPinLimit))) await manager(uid, b.storeId, b.pin, true);
        const r = await C.adjustCard(p, b.cardId, b.delta, b.reason, actor);
        dispatch([r.eventId]);
        return reply({ card: C.posCard(p, r.card) });
      }
    }
  } catch (e) {
    return loyaltyError(e, 'pos');
  }
}

const brief = (c: CardDoc) => ({ cardId: c.id, name: c.name || 'Bez jména', contact: C.maskContact(c), number: c.number, status: c.status, balance: Math.max(0, c.state.balance), unit: c.state.unit });
async function attach(p: ProgramDoc, cardId: string, session: string, storeId: string, uid: string, force = false, qr = false) {
  const r = await C.holdCard(p, cardId, session, storeId, force, qr);
  const other = r.heldBy ? ((await storeDoc(uid, r.heldBy).get()).data()?.name as string) ?? 'jiná pokladna' : null;
  return C.posCard(p, r.card, other);
}
