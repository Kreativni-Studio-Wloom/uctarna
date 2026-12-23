import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import type { ProgramConfig, Rule } from '../config';
import { activeRewards, autoRules, countIncrement, evaluate, hasSlots, pragueParts, ruleApplies, slotsOf, type EngineLine } from '../engine';
import { auditCol, cardsCol, db, txCol, type CardDoc, type ProgramDoc, type TxDoc } from './core';

/* Statistiky programu, odhad nákladů pravidel a podklady pro účetní. */

const pragueDayStart = (day: string) => {
  // Posun Prahy zjistíme z poledne daného dne (letní čas +2, zimní +1).
  const noon = new Date(`${day}T12:00:00Z`);
  const h = Number(pragueParts(noon).time.slice(0, 2));
  return new Date(Date.parse(`${day}T00:00:00Z`) - (h - 12) * 3_600_000);
};
export function range(from?: string, to?: string) {
  const today = pragueParts(new Date()).day;
  const t = to ?? today;
  const f = from ?? pragueParts(new Date(Date.now() - 29 * 86_400_000)).day;
  const end = new Date(pragueDayStart(t).getTime() + 86_400_000);
  return { from: f, to: t, start: pragueDayStart(f), end };
}
const r2 = (n: number) => Math.round(n * 100) / 100;

async function salesIn(p: ProgramDoc, start: Date, end: Date, fields: string[], storeId?: string, max = 20_000) {
  const out: { storeId: string; data: FirebaseFirestore.DocumentData }[] = [];
  for (const sid of storeId ? [storeId] : p.storeIds) {
    const s = await db.collection(`users/${p.ownerUid}/stores/${sid}/sales`).where('createdAt', '>=', Timestamp.fromDate(start)).where('createdAt', '<', Timestamp.fromDate(end)).orderBy('createdAt', 'desc').select(...fields).limit(max - out.length).get();
    for (const d of s.docs) out.push({ storeId: sid, data: d.data() });
    if (out.length >= max) break;
  }
  return out;
}
const paidCzk = (d: FirebaseFirestore.DocumentData) => {
  const items = ((d.items ?? []) as { price?: number; quantity?: number }[]).reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.quantity) || 0), 0);
  return items - (Number(d.discountAmount) || 0);
};

export async function programStats(p: ProgramDoc, from?: string, to?: string) {
  const R = range(from, to);
  const [txSnap, cardSnap, sales] = await Promise.all([
    txCol(p.id).where('at', '>=', R.start.toISOString()).where('at', '<', R.end.toISOString()).get(),
    cardsCol(p.id).select('id', 'status', 'name', 'createdAt', 'source', 'lastPurchaseAt', 'spentTotal', 'savedTotal', 'state', 'marketing', 'verified', 'tierId').get(),
    salesIn(p, R.start, R.end, ['items', 'discountAmount', 'isTest', 'loyalty.programId', 'createdAt']),
  ]);
  const txs = txSnap.docs.map((d) => d.data() as TxDoc).filter((t) => !t.reversedAt);
  const cards = cardSnap.docs.map((d) => d.data() as CardDoc).filter((c) => c.status === 'active' || c.status === 'blocked');
  const purchases = txs.filter((t) => t.type === 'purchase');
  const real = sales.filter((s) => !s.data.isTest);
  const member = real.filter((s) => s.data.loyalty?.programId === p.id);
  const other = real.filter((s) => s.data.loyalty?.programId !== p.id);
  const sum = (l: typeof real) => l.reduce((s, x) => s + paidCzk(x.data), 0);
  const memberRevenue = sum(member), otherRevenue = sum(other);
  const cfg = p.published ?? p.draft;

  const rules = new Map<string, { id: string; name: string; kind: string; uses: number; discount: number; revenue: number }>();
  for (const t of purchases) for (const d of t.discounts) {
    const r = rules.get(d.refId) ?? { id: d.refId, name: d.name, kind: d.kind, uses: 0, discount: 0, revenue: 0 };
    r.uses++; r.discount = r2(r.discount + d.amount); r.revenue = r2(r.revenue + t.amount);
    rules.set(d.refId, r);
  }
  const newCards = cards.filter((c) => c.createdAt >= R.start.toISOString() && c.createdAt < R.end.toISOString());
  const sources: Record<string, number> = {};
  for (const c of newCards) {
    const key = c.source.storeId ? `${c.source.type}:${p.storePages[c.source.storeId]?.name ?? c.source.storeId}` : c.source.type;
    sources[key] = (sources[key] ?? 0) + 1;
  }
  const activeIds = new Set(purchases.map((t) => t.cardId));
  const gone = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const byDay = new Map<string, { day: string; purchases: number; newMembers: number; discount: number }>();
  for (let t = R.start.getTime() + 43_200_000; t < R.end.getTime() && byDay.size < 400; t += 86_400_000) { const day = pragueParts(new Date(t)).day; byDay.set(day, { day, purchases: 0, newMembers: 0, discount: 0 }); }
  for (const t of purchases) { const d = byDay.get(pragueParts(new Date(t.at)).day); if (d) { d.purchases++; d.discount = r2(d.discount + t.discounts.reduce((s, x) => s + x.amount, 0)); } }
  for (const c of newCards) { const d = byDay.get(pragueParts(new Date(c.createdAt)).day); if (d) d.newMembers++; }
  const brief = (c: CardDoc) => ({ cardId: c.id, name: c.name, spent: r2(c.spentTotal), purchases: c.state.purchases, lastPurchaseAt: c.lastPurchaseAt });
  return {
    from: R.from, to: R.to, unit: cfg.mode,
    members: cards.length, verified: cards.filter((c) => c.verified).length, marketing: cards.filter((c) => c.marketing).length, newMembers: newCards.length, sources,
    activeMembers: activeIds.size, purchases: purchases.length, visitsPerActiveMember: activeIds.size ? r2(purchases.length / activeIds.size) : 0,
    memberRevenue: r2(memberRevenue), otherRevenue: r2(otherRevenue), memberShare: memberRevenue + otherRevenue > 0 ? r2((memberRevenue / (memberRevenue + otherRevenue)) * 100) : 0,
    avgMember: member.length ? r2(memberRevenue / member.length) : 0, avgOther: other.length ? r2(otherRevenue / other.length) : 0,
    discountCost: r2(purchases.reduce((s, t) => s + t.discounts.reduce((x, d) => x + d.amount, 0), 0)),
    earned: txs.reduce((s, t) => s + Math.max(0, t.earned) + t.welcomeAmount, 0), spent: txs.reduce((s, t) => s + t.spent, 0), expired: -txs.filter((t) => t.type === 'expire').reduce((s, t) => s + t.delta, 0),
    outstanding: cards.reduce((s, c) => s + Math.max(0, c.state.balance), 0),
    rules: [...rules.values()].sort((a, b) => b.discount - a.discount), days: [...byDay.values()],
    top: [...cards].sort((a, b) => b.spentTotal - a.spentTotal).filter((c) => c.spentTotal > 0).slice(0, 10).map(brief),
    lapsed: cards.filter((c) => c.lastPurchaseAt && c.lastPurchaseAt < gone && c.state.purchases >= 2).sort((a, b) => b.spentTotal - a.spentTotal).slice(0, 10).map(brief),
    truncated: sales.length >= 20_000,
  };
}
export type ProgramStats = Awaited<ReturnType<typeof programStats>>;

/** Podklad pro účetní: vydané a uplatněné body a věrnostní slevy po měsících. */
export async function accountingRows(p: ProgramDoc, from?: string, to?: string) {
  const R = range(from, to);
  const snap = await txCol(p.id).where('at', '>=', R.start.toISOString()).where('at', '<', R.end.toISOString()).get();
  const months = new Map<string, { month: string; purchases: number; revenue: number; earned: number; spent: number; expired: number; ruleDiscounts: number; rewardDiscounts: number; reversed: number }>();
  for (const d of snap.docs) {
    const t = d.data() as TxDoc;
    const month = pragueParts(new Date(t.at)).day.slice(0, 7);
    const m = months.get(month) ?? { month, purchases: 0, revenue: 0, earned: 0, spent: 0, expired: 0, ruleDiscounts: 0, rewardDiscounts: 0, reversed: 0 };
    months.set(month, m);
    if (t.reversedAt) { m.reversed++; continue; }
    if (t.type === 'expire') { m.expired -= t.delta; continue; }
    if (t.type === 'purchase') { m.purchases++; m.revenue = r2(m.revenue + t.amount); }
    m.earned += Math.max(0, t.earned) + t.welcomeAmount;
    m.spent += t.spent + (t.type === 'adjust' && t.delta < 0 ? -t.delta : 0);
    for (const x of t.discounts) if (x.kind === 'rule') m.ruleDiscounts = r2(m.ruleDiscounts + x.amount); else m.rewardDiscounts = r2(m.rewardDiscounts + x.amount);
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** Ruční úpravy a upozornění za období (kontrola zneužití). */
export async function auditList(pid: string, o: { limit?: number; before?: string; alerts?: boolean; action?: string }) {
  let q: FirebaseFirestore.Query = auditCol(pid).orderBy('at', 'desc').limit(o.alerts || o.action ? 500 : o.limit ?? 50);
  if (o.before) q = q.startAfter(o.before);
  const rows = (await q.get()).docs.map((d) => ({ id: d.id, ...(d.data() as { at: string; source: string; sourceLabel: string; action: string; detail: string; cardId?: string; saleId?: string; amount?: number; alert?: boolean }) }));
  return rows.filter((r) => (!o.alerts || r.alert) && (!o.action || r.action === o.action)).slice(0, o.limit ?? 50);
}

/* ————— Simulace ————— */

/** Co by dostal zákazník s daným stavem za konkrétní košík. */
export function simulateCart(config: ProgramConfig, o: { lines: EngineLine[]; storeId: string; counters?: Record<string, number>; purchases?: number; balance?: number; lifetime?: number; rewardIds?: string[]; at?: Date }) {
  const counters = o.counters ?? Object.fromEntries(config.rules.map((r) => [r.id, o.purchases ?? 0]));
  const balance = o.balance ?? (hasSlots(config) ? (o.purchases ?? 0) % config.stamps.goal : 0);
  return evaluate({ config, card: { balance, lifetime: o.lifetime ?? 0, counters }, lines: o.lines, storeId: o.storeId, now: o.at ?? new Date(), rewardIds: o.rewardIds });
}

/**
 * Odhad ceny programu ze skutečných prodejů. Historie nezná zákazníky, takže se počítá průměr:
 * na N-tý nákup připadne každý N-tý započítaný doklad členů. Podíl členů je předpoklad.
 */
export async function simulateHistory(p: ProgramDoc, config: ProgramConfig, o: { days: number; memberShare: number; storeId?: string }) {
  const end = new Date();
  const start = new Date(end.getTime() - o.days * 86_400_000);
  const sales = (await salesIn(p, start, end, ['items', 'discountAmount', 'isTest', 'isRefund', 'createdAt'], o.storeId, 10_000)).filter((s) => !s.data.isTest && !s.data.isRefund);
  const cats = new Map<string, string>();
  for (const sid of new Set(sales.map((s) => s.storeId))) for (const d of (await db.collection(`users/${p.ownerUid}/stores/${sid}/products`).select('category').get()).docs) cats.set(d.id, (d.data().category as string) ?? '');
  const share = Math.max(0, Math.min(100, o.memberShare)) / 100;
  let revenue = 0, earned = 0;
  const rules = new Map(autoRules(config).filter((r) => r.active && r.source !== 'tier').map((r) => [r.id, { id: r.id, name: r.name, cost: 0, uses: 0 }]));
  for (const s of sales) {
    const lines: EngineLine[] = ((s.data.items ?? []) as { productId?: string; price?: number; quantity?: number }[]).map((i, index) => ({ index, productId: i.productId ?? '', price: Number(i.price) || 0, quantity: Number(i.quantity) || 0, category: cats.get(i.productId ?? '') }));
    const at = (s.data.createdAt as Timestamp).toDate();
    revenue += paidCzk(s.data);
    const base = { ...config, rules: [], tiers: [], stamps: { ...config.stamps, slots: [] } };
    earned += Math.max(0, evaluate({ config: base, card: { balance: 0, lifetime: 0, counters: {} }, lines, storeId: s.storeId, now: at }).earned);
    for (const r of autoRules(config)) {
      if (r.source === 'tier' || !ruleApplies(r, at, s.storeId, null)) continue;
      const inc = countIncrement(r, lines, config);
      if (!inc) continue;
      const x = rules.get(r.id)!;
      const weight = (inc / r.everyN) * share * (r.repeat ? 1 : 0.5);
      for (const slot of slotsOf(r)) {
        // Každá pozice se ocení zvlášť: právě jeden zásah na tomhle dokladu.
        const everyN = inc + 1;
        const one: Rule = { ...r, everyN, effect: slot.effect, steps: [], active: true, repeat: true, tierIds: [] };
        const hit = evaluate({ config: { ...base, rules: [one], combine: 'best' }, card: { balance: 0, lifetime: 0, counters: { [r.id]: everyN - 1 } }, lines, storeId: s.storeId, now: at });
        x.uses += weight;
        x.cost += hit.discountTotal * weight;
      }
    }
  }
  const rewards = activeRewards(config);
  const priceOf = new Map<string, number>();
  for (const s of sales) for (const i of s.data.items ?? []) if (i.productId) priceOf.set(i.productId, Number(i.price) || 0);
  const avg = sales.length ? revenue / sales.length : 0;
  const valueOf = (r: (typeof rewards)[number]) => { const v = r.effect.type === 'amount' ? r.effect.value : r.effect.type === 'percent' ? (avg * r.effect.value) / 100 : r.effect.type === 'product' ? priceOf.get(r.effect.productId ?? '') ?? avg : avg / 2; return r.effect.maxValue !== null ? Math.min(v, r.effect.maxValue) : v; };
  const perUnit = rewards.length ? Math.max(...rewards.map((r) => valueOf(r) / r.cost)) : 0;
  const ruleRows = [...rules.values()].map((r) => ({ ...r, cost: r2(r.cost), uses: Math.round(r.uses) }));
  // Bez kombinování se na účtence uplatní jen jedno pravidlo, součet je tedy horní odhad.
  const rulesCost = ruleRows.reduce((s, r) => s + r.cost, 0);
  const rewardsCost = r2(earned * share * perUnit);
  return { days: o.days, receipts: sales.length, revenue: r2(revenue), memberShare: o.memberShare, rules: ruleRows, rulesCost: r2(rulesCost), pointsIssued: Math.round(earned * share), rewardsCost, totalCost: r2(rulesCost + rewardsCost), costPercent: revenue > 0 ? r2(((rulesCost + rewardsCost) / revenue) * 100) : 0, note: `Horní odhad: počítá s tím, že členové vyberou všechny odměny a že se slevy nesníží o zvýšenou návštěvnost.${config.tiers.some((t) => t.discount > 0) ? ' Stálé slevy úrovní v něm nejsou.' : ''}` };
}
