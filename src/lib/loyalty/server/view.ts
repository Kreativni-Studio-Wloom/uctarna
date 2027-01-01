import 'server-only';
import type { ProgramConfig } from '../config';
import { presentProgram, presentState, type Lang } from '../present';
import { qrContent } from './cards';
import type { CardDoc, ProgramDoc, TxDoc } from './core';
import { acceptsMembers, configForCard, isRunning } from './programs';

/* Co smí vidět veřejnost a zákazník. Nic z interních údajů podniku se sem nedostane. */

export type { PublicProgram } from '../present';
export const publicProgram = (p: ProgramDoc, c: ProgramConfig = p.published ?? p.draft, lang: Lang = 'cs') =>
  presentProgram({ id: p.id, slug: p.slug ?? '', running: isRunning(p), accepts: acceptsMembers(p), endsAt: p.status === 'ending' ? p.endsAt : null, version: p.version, stores: Object.values(p.storePages).map(({ slug, name, address, hours }) => ({ slug, name, address, hours })) }, c, lang);

export function customerCard(p: ProgramDoc, card: CardDoc) {
  const c = configForCard(p, card.createdAt);
  return {
    id: card.id, programId: p.id, slug: p.slug ?? '', shop: c.name, name: card.name, number: card.number, status: card.status, qr: qrContent(card, c), dynamicQr: c.dynamicQr,
    ...presentState(c, card.state, card.lang),
    verified: card.verified, marketing: card.marketing, welcomePending: card.welcome === 'pending' && c.welcome.amount > 0 ? { amount: c.welcome.amount, when: c.welcome.when } : null,
    outdatedImage: card.galleryVersion !== null && card.galleryVersion < p.version, designVersion: p.version, updatedAt: card.updatedAt, termsOutdated: card.termsVersion > 0 && card.termsVersion < p.version,
    legacyUntil: p.legacy && card.createdAt < p.legacy.before && new Date().toISOString() < p.legacy.until ? p.legacy.until : null,
  };
}
export type CustomerCard = ReturnType<typeof customerCard>;

export const customerTx = (t: TxDoc, program: ProgramDoc) => ({
  receipt: !!(program.published?.showReceipts && t.saleId === t.id && t.storeId && program.storeIds.includes(t.storeId) && (t.type === 'purchase' || t.type === 'refund')),
  id: t.id, at: t.at, type: t.type, store: t.storeName, amount: t.amount, earned: t.earned + t.welcomeAmount, spent: t.spent, delta: t.delta, balanceAfter: t.balanceAfter, unit: t.unit,
  discounts: t.discounts.map((d) => ({ name: d.name, amount: d.amount, kind: d.kind })), reversedAt: t.reversedAt,
  // Důvod ruční úpravy píše podnik pro sebe; zákazník vidí jen systémové popisky.
  note: ['adjust', 'purchase', 'refund'].includes(t.type) ? '' : t.note, late: t.late,
});
export type CustomerTx = ReturnType<typeof customerTx>;
