import 'server-only';
import { activeRewards, cardProgress } from '../engine';
import { z } from 'zod';
import { pragueParts } from '../engine';
import { audit, campaignsCol, cardsCol, compact, db, HttpError, nowIso, programRef, rid, type Actor, type CardDoc, type ProgramDoc } from './core';
import { getProgram, isRunning, programUrl } from './programs';
import { pushToCustomer, sendMail } from './notify';

/*
 * Obchodní sdělení podniku (§ 7 zákona č. 480/2004 Sb.): jen zákazníkům s marketingovým souhlasem
 * u tohoto podniku a jen na ověřený e-mail. Každá zpráva je označená a má odhlášení jedním klepnutím.
 */

export const campaignSchema = z.object({
  subject: z.string().trim().min(3, 'Napište předmět').max(120),
  message: z.string().trim().min(5, 'Napište text zprávy').max(3000),
  buttonLabel: z.string().trim().max(40).default(''),
  buttonUrl: z.union([z.literal(''), z.string().trim().url().refine((u) => u.startsWith('https://'), 'Odkaz musí začínat https://')]).default(''),
  channels: z.array(z.enum(['email', 'push'])).min(1, 'Vyberte e-mail nebo upozornění').default(['email', 'push']),
  segment: z
    .object({
      type: z.enum(['all', 'inactive', 'active', 'tier', 'new', 'near_reward', 'store']).default('all'),
      /** Dní u neaktivních / aktivních / nových */
      days: z.number().int().min(1).max(720).default(30),
      tierId: z.string().max(40).nullable().default(null),
      storeId: z.string().max(120).nullable().default(null),
    })
    .default({}),
  /** Den odeslání (YYYY-MM-DD), null = hned */
  sendOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
});
export type CampaignInput = z.infer<typeof campaignSchema>;
export interface CampaignDoc extends CampaignInput {
  id: string;
  status: 'scheduled' | 'sending' | 'sent' | 'cancelled';
  createdAt: string;
  finishedAt: string | null;
  cursor: string;
  sentEmail: number;
  sentPush: number;
  failed: number;
  recipients: number;
  lockUntil: string | null;
}

function inSegment(p: ProgramDoc, s: CampaignInput['segment'], c: CardDoc): boolean {
  const since = new Date(Date.now() - s.days * 86_400_000).toISOString();
  switch (s.type) {
    case 'inactive': return !!c.lastPurchaseAt && c.lastPurchaseAt < since;
    case 'active': return !!c.lastPurchaseAt && c.lastPurchaseAt >= since;
    case 'new': return c.createdAt >= since;
    case 'tier': return c.tierId === s.tierId;
    case 'store': return c.source.storeId === s.storeId || c.recent.some((r) => r.storeId === s.storeId);
    case 'near_reward': { const cfg = p.published ?? p.draft; const slot = cardProgress(cfg, c.state); if (slot) return slot.remaining <= 2; const next = activeRewards(cfg).find((r) => r.cost > c.state.balance); return !!next && c.state.balance >= next.cost * 0.7; }
    default: return true;
  }
}
const mayReceive = (c: CardDoc) => c.status === 'active' && c.marketing;

export async function audience(p: ProgramDoc, input: CampaignInput) {
  const snap = await cardsCol(p.id).where('marketing', '==', true).get();
  const list = snap.docs.map((d) => d.data() as CardDoc).filter((c) => mayReceive(c) && inSegment(p, input.segment, c));
  return { consented: snap.size, recipients: list.length, withEmail: list.filter((c) => c.verified && c.email).length, withAccount: list.filter((c) => c.customerId).length };
}
const month = () => pragueParts(new Date()).day.slice(0, 7);
export const messagesLeft = (p: ProgramDoc) => Math.max(0, p.plan.maxMessagesPerMonth - (p.messages.month === month() ? p.messages.sent : 0));

export async function createCampaign(p: ProgramDoc, raw: CampaignInput, actor: Actor): Promise<CampaignDoc> {
  if (!isRunning(p)) throw new HttpError(409, 'program_off', 'Zprávy jde posílat jen u zapnutého programu.');
  const input = campaignSchema.parse(raw);
  const a = await audience(p, input);
  if (!a.recipients) throw new HttpError(400, 'no_recipients', 'Tomuhle výběru nejde nic poslat: nikdo z něj nedal souhlas s novinkami.');
  if (a.recipients > messagesLeft(p)) throw new HttpError(400, 'message_limit', `Tento měsíc můžete poslat ještě ${messagesLeft(p)} zpráv, výběr má ${a.recipients} příjemců.`);
  const today = pragueParts(new Date()).day;
  const later = !!input.sendOn && input.sendOn > today;
  const doc: CampaignDoc = { ...input, id: rid(16), status: later ? 'scheduled' : 'sending', createdAt: nowIso(), finishedAt: null, cursor: '', sentEmail: 0, sentPush: 0, failed: 0, recipients: a.recipients, lockUntil: null };
  const b = db.batch();
  b.set(campaignsCol(p.id).doc(doc.id), compact(doc));
  audit(b, p.id, actor, 'campaign.create', `Zpráva „${doc.subject}“ pro ${a.recipients} zákazníků${later ? `, odešle se ${doc.sendOn}` : ''}`);
  await b.commit();
  return doc;
}
export async function cancelCampaign(p: ProgramDoc, id: string, actor: Actor) {
  const ref = campaignsCol(p.id).doc(id);
  const d = (await ref.get()).data() as CampaignDoc | undefined;
  if (!d || !['scheduled', 'sending'].includes(d.status)) throw new HttpError(400, 'not_cancellable', 'Tuhle zprávu už zastavit nejde.');
  await ref.update({ status: 'cancelled', finishedAt: nowIso() });
  await audit(null, p.id, actor, 'campaign.cancel', `Zpráva „${d.subject}“ zastavena`);
}
export async function listCampaigns(pid: string) {
  return (await campaignsCol(pid).orderBy('createdAt', 'desc').limit(50).get()).docs.map((d) => d.data() as CampaignDoc);
}

export async function sendTest(p: ProgramDoc, input: CampaignInput, to: string) {
  await sendMail(to, p, 'cs', { subject: `[Zkouška] ${input.subject}`, title: input.subject, paragraphs: input.message.split(/\n{2,}/), button: button(p, input) }, { cardId: 'zkouska' });
}
const button = (p: ProgramDoc, c: CampaignInput) => ({ label: c.buttonLabel || 'Otevřít kartu', url: c.buttonUrl || programUrl(p, '/karta') });

/** Rozešle další část. Vrací true, když je hotovo. Souhlas se ověřuje těsně před odesláním. */
export async function runCampaign(pid: string, id: string, deadline: number): Promise<boolean> {
  const ref = campaignsCol(pid).doc(id);
  const doc = await db.runTransaction(async (t) => {
    const d = (await t.get(ref)).data() as CampaignDoc | undefined;
    if (!d || d.status !== 'sending' || (d.lockUntil && d.lockUntil > nowIso())) return null;
    t.update(ref, { lockUntil: new Date(Date.now() + 120_000).toISOString() });
    return d;
  });
  if (!doc) return true;
  const p = await getProgram(pid);
  if (!p) return true;
  const st = { cursor: doc.cursor, sentEmail: doc.sentEmail, sentPush: doc.sentPush, failed: doc.failed };
  let finished = false;
  while (Date.now() < deadline) {
    // Zastavení uprostřed rozesílky.
    if ((await ref.get()).data()?.status !== 'sending') { finished = true; break; }
    let q: FirebaseFirestore.Query = cardsCol(pid).orderBy('id').limit(25);
    if (st.cursor) q = q.startAfter(st.cursor);
    const snap = await q.get();
    if (snap.empty) { finished = true; break; }
    let sent = 0;
    for (const d of snap.docs) {
      const c = d.data() as CardDoc;
      st.cursor = c.id;
      if (!mayReceive(c) || !inSegment(p, doc.segment, c)) continue;
      try {
        let any = false;
        if (doc.channels.includes('push') && c.customerId) { const n = await pushToCustomer(c.customerId, { title: (p.published ?? p.draft).name, body: `${doc.subject}`, url: `/${p.slug}/karta`, tag: `campaign-${id}` }); if (n) { st.sentPush++; any = true; } }
        if (doc.channels.includes('email') && c.email && c.verified) { await sendMail(c.email, p, c.lang, { subject: doc.subject, title: doc.subject, paragraphs: doc.message.split(/\n{2,}/), button: button(p, doc) }, { cardId: c.id }); st.sentEmail++; any = true; }
        if (any) sent++;
      } catch (e) { st.failed++; console.error('Věrnostní karty: zpráva zákazníkovi', (e as Error).message); }
    }
    await ref.update({ ...st, lockUntil: new Date(Date.now() + 120_000).toISOString() });
    if (sent) await db.runTransaction(async (t) => { const m = (await t.get(programRef(pid))).data()!.messages ?? { month: '', sent: 0 }; t.update(programRef(pid), { messages: { month: month(), sent: (m.month === month() ? m.sent : 0) + sent } }); });
    if (snap.size < 25) { finished = true; break; }
  }
  const cur = (await ref.get()).data() as CampaignDoc;
  await ref.update({ lockUntil: null, ...(finished && cur.status === 'sending' ? { status: 'sent', finishedAt: nowIso() } : {}) });
  return finished;
}

export { compact };
