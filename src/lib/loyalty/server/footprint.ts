import 'server-only';
import { debit, usedOnce } from '../engine';
import { mutateCard } from './cards';
import { configForCard } from './programs';
import { cardsCol, col, compact, hmac, plainEmail, type CardDoc, type ProgramDoc, type Transaction, type WriteBatch } from './core';

/*
 * Otisk zrušené karty: aby zrušením a novým založením karty nešlo získat bonusy znovu ani se zbavit
 * blokace a dluhu. Drží jen klíčovaný otisk ověřeného e-mailu (HMAC, z databáze ho nejde přečíst),
 * vyčerpané bonusy a jednorázové slevy, blokaci a záporný stav. Po 12 měsících ho smaže cron; při návratu zákazníka se
 * přenese na novou kartu a zanikne hned. Popsáno v zásadách programu (terms.ts).
 */

export const FOOTPRINT_MONTHS = 12;

interface Footprint {
  programId: string;
  welcome: boolean;
  referral: boolean;
  birthdayYear: string | null;
  /** Jednorázové slevy, které už dostal (např. na první nákup) */
  granted?: Record<string, number>;
  blocked: string | null;
  debt: number;
  unit: 'points' | 'stamps';
  exp: string;
}

const ref = (pid: string, email: string) => col.footprints().doc(`${pid}_${hmac('footprint', `${pid}:${plainEmail(email)}`).toString('hex').slice(0, 40)}`);

/** Zapíše otisk karty, pokud je co držet. `debt: false` při změně e-mailu, kdy dluh zůstává na živé kartě. */
export function leaveFootprint(w: Transaction | WriteBatch, p: ProgramDoc, card: CardDoc, email = card.email, o: { debt: boolean } = { debt: true }): void {
  if (!email || !card.verified) return;
  const debt = o.debt ? Math.max(0, -card.state.balance) : 0;
  const blocked = card.status === 'blocked' ? card.blockedReason || 'Zablokovaná předchozí karta' : null;
  const granted = usedOnce(configForCard(p, card.createdAt), card.state);
  if (!Object.keys(granted).length && card.welcome !== 'done' && card.referral !== 'done' && !card.birthdayYear && !blocked && !debt) return;
  const exp = new Date();
  exp.setMonth(exp.getMonth() + FOOTPRINT_MONTHS);
  const doc: Footprint = { programId: p.id, welcome: card.welcome === 'done', referral: card.referral === 'done', birthdayYear: card.birthdayYear, granted, blocked, debt, unit: card.state.unit, exp: exp.toISOString() };
  (w as WriteBatch).set(ref(p.id, email), compact(doc));
}

/** Živé karty stejného člověka s aliasem v adrese (jana+1@…): bonus patří jen jedné z nich. */
async function aliases(pid: string, cardId: string, email: string): Promise<CardDoc[]> {
  const plain = plainEmail(email);
  const at = plain.lastIndexOf('@');
  if (at < 1) return [];
  const local = plain.slice(0, at);
  const [same, plus] = await Promise.all([
    cardsCol(pid).where('email', '==', plain).limit(5).get(),
    cardsCol(pid).where('email', '>=', `${local}+`).where('email', '<', `${local},`).limit(50).get(),
  ]);
  return [...same.docs, ...plus.docs].map((d) => d.data() as CardDoc).filter((c) => c.id !== cardId && c.verified && ['active', 'blocked'].includes(c.status) && plainEmail(c.email) === plain);
}

/** Po ověření e-mailu přenese na kartu, co drží otisk předchozí karty nebo karta s aliasem téže adresy. */
export async function applyFootprint(p: ProgramDoc, cardId: string, email: string): Promise<void> {
  if (!email) return;
  const [snap, others] = await Promise.all([ref(p.id, email).get(), aliases(p.id, cardId, email)]);
  const fp = snap.data() as Footprint | undefined;
  if (!fp && !others.length) return;
  const twin = others.find((c) => c.status === 'blocked');
  const blocked = fp?.blocked ?? (twin ? twin.blockedReason || 'Zablokovaná jiná karta' : null);
  const welcome = !!fp?.welcome || others.some((c) => c.welcome === 'done');
  const referral = !!fp?.referral || others.some((c) => c.referral === 'done');
  const year = [fp?.birthdayYear, ...others.map((c) => c.birthdayYear)].filter((x): x is string => !!x).sort().pop() ?? null;
  const granted: Record<string, number> = { ...fp?.granted };
  for (const c of others) for (const [k, n] of Object.entries(usedOnce(configForCard(p, c.createdAt), c.state))) granted[k] = Math.max(granted[k] ?? 0, n);
  await mutateCard(p, cardId, (card, t, config) => {
    if (fp) t.delete(snap.ref);
    const debt = !fp?.debt ? 0 : fp.unit === config.mode ? fp.debt : config.mode === 'stamps' ? Math.floor(fp.debt / config.stampValue) : Math.round(fp.debt * config.stampValue);
    return {
      card: {
        ...card,
        welcome: welcome && card.welcome === 'pending' ? 'done' : card.welcome,
        referral: referral && card.referral === 'pending' ? 'done' : card.referral,
        birthdayYear: [card.birthdayYear, year].filter((x): x is string => !!x).sort().pop() ?? null,
        ...(blocked && card.status === 'active' ? { status: 'blocked' as const, blockedReason: blocked, hold: null } : {}),
        state: { ...debit(card.state, debt).card, granted: { ...card.state.granted, ...Object.fromEntries(Object.entries(granted).map(([k, n]) => [k, Math.max(n, card.state.granted?.[k] ?? 0)])) } },
      },
      ...(debt ? { tx: { type: 'adjust' as const, delta: -debt, note: 'Nevyrovnaný stav předchozí karty' } } : {}),
      reason: 'footprint',
      ...(blocked && card.status === 'active' ? { audit: ['card.block', `Karta zablokována, protože předchozí karta stejného zákazníka byla zablokovaná: ${blocked}`] as [string, string] } : {}),
    };
  }, { uid: null, source: 'system' });
}
