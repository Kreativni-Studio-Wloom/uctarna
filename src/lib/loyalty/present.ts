import { formatBalance, unitLabel, type CardState, type ProgramConfig } from './config';
import { activeRewards, cardProgress, convertUnit, describeAuto, describeEffect, slotLabel, slotsOf, stampRule, expireLots, nextTier, pragueParts, rewardProgress, ruleProgress, tierFor } from './engine';

/* Co vidí veřejnost a zákazník. Čistý modul: stejný výstup používá server i živý náhled v editoru. */

export type Lang = 'cs' | 'en';

export function pageTexts(c: ProgramConfig, lang: 'cs' | 'en' = 'cs') {
  const t = lang === 'en' ? { ...c.design.texts, ...Object.fromEntries(Object.entries(c.design.textsEn).filter(([, v]) => v)) } : c.design.texts;
  const en = lang === 'en';
  const stamps = c.mode === 'stamps';
  // Výchozí nadpis je konkrétní nabídka obchodu, ne obecná fráze.
  const auto = describeAuto(c, lang);
  // U kartičky je tahákem poslední políčko, u pravidel první z nich.
  const rule = auto.filter((r) => r.rule.source === 'stamps').pop() ?? auto[0];
  const reward = activeRewards(c)[0];
  const ruleText = rule?.text ?? '';
  const hook = rule ? (ruleText.length > 32 ? rule.name : ruleText) : reward ? `${formatBalance(reward.cost, c.mode, lang)} = ${reward.name}` : en ? `The ${c.name} loyalty card` : `Věrnostní karta ${c.name}`;
  return {
    headline: (en && !c.design.textsEn.headline ? '' : t.headline) || hook,
    welcome: (en && !c.design.textsEn.welcome ? '' : t.welcome) || (en ? `The ${c.name} loyalty card lives on your phone. It takes a minute to set up.` : `Věrnostní karta ${c.name} v telefonu. Založíte ji za minutu.`),
    cta: (en && !c.design.textsEn.cta ? '' : t.cta) || (en ? 'Get my card' : 'Získat kartu'),
    how: (en && !c.design.textsEn.how ? '' : t.how) || '',
    earn: stamps
      ? c.stamps.per === 'item' ? (c.stamps.productIds.length || c.stamps.categories.length ? (en ? 'Collect a stamp for every selected item.' : 'Za každý vybraný kousek dostanete razítko.') : en ? 'Collect a stamp for every item you buy.' : 'Za každý kousek dostanete razítko.') : en ? 'Collect a stamp for every purchase.' : 'Za každý nákup dostanete razítko.'
      : en ? `Earn 1 point for every ${c.points.perCzk.toLocaleString('en-GB')} CZK.` : `Za každých ${c.points.perCzk.toLocaleString('cs-CZ')} Kč dostanete 1 bod.`,
  };
}

export interface ProgramFacts {
  id: string;
  slug: string;
  running: boolean;
  accepts: boolean;
  endsAt: string | null;
  version: number;
  stores: { slug: string; name: string; address: string; hours: string }[];
}

/** Popisky políček kartičky, na kterých je sleva. */
export const slotLabels = (c: ProgramConfig, lang: Lang = 'cs') => { const r = stampRule(c); return r ? slotsOf(r).map((s) => ({ at: s.at, label: slotLabel(s.effect, lang) })) : []; };

export function presentProgram(p: ProgramFacts, c: ProgramConfig, lang: Lang = 'cs') {
  const d = c.design;
  const today = pragueParts(new Date()).day;
  return {
    ...p, name: c.name, mode: c.mode,
    design: { colors: d.colors, font: d.font, card: d.card, logo: d.logo, logoInfo: d.logoInfo, icon: d.icon, cover: d.cover, blocks: d.blocks, faq: d.faq, contact: d.contact, animations: d.animations },
    texts: pageTexts(c, lang), stampsGoal: c.stamps.goal, slots: slotLabels(c, lang), expiryMonths: c.expiryMonths, dynamicQr: c.dynamicQr,
    welcome: c.welcome.amount > 0 ? c.welcome : null, birthday: c.birthday.enabled ? c.birthday.bonus : 0, referral: c.referral.enabled ? c.referral.bonus : 0,
    rules: describeAuto(c, lang).filter(({ rule: r }) => r.source !== 'tier' && (!r.validTo || r.validTo >= today)).map(({ id, at, name, text, rule: r }) => ({ id, at, name, text, validFrom: r.validFrom, validTo: r.validTo, days: r.days, hours: r.hours })),
    rewards: activeRewards(c).map((r) => ({ id: r.id, name: r.name, description: r.description, cost: r.cost, text: describeEffect(r.effect, lang), image: r.image })),
    tiers: [...c.tiers].sort((a, b) => a.threshold - b.threshold).map((t) => ({ id: t.id, name: t.name, threshold: t.threshold, multiplier: t.multiplier, discount: t.discount, cardColor: t.cardColor, cardColor2: t.cardColor2, cardImage: t.cardImage })),
  };
}
export type PublicProgram = ReturnType<typeof presentProgram>;

/** Stav karty spočítaný podle pravidel: úroveň, nejbližší odměna, postup pravidel, propadání. */
export function presentState(c: ProgramConfig, state: CardState, lang: Lang = 'cs') {
  const s = expireLots(convertUnit(state, c), pragueParts(new Date()).day).card;
  const r = rewardProgress(c, s.balance);
  const slot = cardProgress(c, s, lang);
  const tier = tierFor(c, s.lifetime);
  const up = nextTier(c, s.lifetime);
  const lot = s.lots.find((l) => l.exp);
  const balance = Math.max(0, s.balance);
  return {
    balance, rawBalance: s.balance, unit: s.unit, unitLabel: unitLabel(balance, s.unit, lang), lifetime: s.lifetime, purchases: s.purchases,
    tier: tier ? { id: tier.id, name: tier.name, multiplier: tier.multiplier } : null,
    nextTier: up ? { name: up.name, remaining: up.threshold - s.lifetime, from: tier?.threshold ?? 0, threshold: up.threshold } : null,
    available: r.available.map((x) => x.id), next: slot ? { id: 'karticka', name: slot.name, cost: slot.at, remaining: slot.remaining } : r.next ? { id: r.next.id, name: r.next.name, cost: r.next.cost, remaining: r.next.cost - s.balance } : null, ratio: slot ? Math.min(1, Math.max(0, slot.at - slot.remaining) / slot.at) : r.ratio,
    rules: ruleProgress(c, s, new Date(), lang), expiring: lot ? { amount: lot.left, on: lot.exp } : null,
  };
}
