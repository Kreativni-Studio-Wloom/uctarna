import type { CardState, Effect, Lot, ProgramConfig, Reward, Rule, SaleLoyaltyDiscount, Slot, Tier } from './config';

/*
 * Výpočet věrnostního programu. Čisté funkce bez Firebase: pokladna počítá slevy hned lokálně
 * (bez čekání na síť), server tímtéž kódem dopočítá body po zaplacení.
 * Interně se počítá v haléřích, aby se nesčítaly chyby desetinných čísel.
 */

export interface EngineLine {
  /** Pořadí položky na dokladu */
  index: number;
  productId: string;
  name?: string;
  category?: string | null;
  price: number;
  quantity: number;
}

const hal = (kc: number) => Math.round((Number(kc) || 0) * 100);
const kcs = (h: number) => Math.round(h) / 100;

/* ————— Čas prodejny ————— */

const partsFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
export function pragueParts(d: Date): { day: string; time: string; weekday: number } {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: WEEKDAYS[p.weekday] ?? 1 };
}

/** Den + N měsíců; 31. 1. + 1 měsíc = poslední den února. */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = total % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/* ————— Úrovně ————— */

export const sortedTiers = (config: Pick<ProgramConfig, 'tiers'>): Tier[] => [...config.tiers].sort((a, b) => a.threshold - b.threshold);

export function tierFor(config: Pick<ProgramConfig, 'tiers'>, lifetime: number): Tier | null {
  let found: Tier | null = null;
  for (const t of sortedTiers(config)) if (lifetime >= t.threshold) found = t;
  return found;
}
export const nextTier = (config: Pick<ProgramConfig, 'tiers'>, lifetime: number): Tier | null => sortedTiers(config).find((t) => t.threshold > lifetime) ?? null;

/* ————— Platnost pravidel ————— */

export function ruleApplies(rule: Omit<Rule, 'effect'>, now: Date, storeId: string, tier: Tier | null): boolean {
  if (!rule.active) return false;
  const p = pragueParts(now);
  if (rule.validFrom && p.day < rule.validFrom) return false;
  if (rule.validTo && p.day > rule.validTo) return false;
  if (rule.days.length && !rule.days.includes(p.weekday)) return false;
  if (rule.hours) {
    const { from, to } = rule.hours;
    // Přes půlnoc (22:00–02:00) i běžný rozsah.
    const inside = from <= to ? p.time >= from && p.time < to : p.time >= from || p.time < to;
    if (!inside) return false;
  }
  if (rule.storeIds.length && !rule.storeIds.includes(storeId)) return false;
  if (rule.tierIds.length && (!tier || !rule.tierIds.includes(tier.id))) return false;
  return true;
}

const matches = (l: EngineLine, f: { productIds: string[]; categories: string[] }) =>
  (!f.productIds.length && !f.categories.length) || f.productIds.includes(l.productId) || (!!l.category && f.categories.includes(l.category));
const isExcluded = (l: EngineLine, c: Pick<ProgramConfig, 'excluded'>) =>
  c.excluded.productIds.includes(l.productId) || (!!l.category && c.excluded.categories.includes(l.category));

/** Produkt zdarma: stejný produkt má v každé prodejně jiné ID, proto stačí i shodný název. */
const isGift = (l: EngineLine, e: Pick<Effect, 'productId' | 'productName'>) => l.productId === e.productId || (!!e.productName && !!l.name && l.name.trim().toLowerCase() === e.productName.trim().toLowerCase());

/* ————— Automatické slevy: pravidla, políčka kartičky, stálá sleva úrovně ————— */

export const STAMP_RULE = 'karticka';
/** Pravidlo připravené k výpočtu. U kartičky nemusí mít poslední políčko slevu (effect null). */
export type Auto = Omit<Rule, 'effect'> & { effect: Effect | null; source: 'rule' | 'stamps' | 'tier' };
type Cycle = Pick<Auto, 'everyN' | 'repeat'> & Partial<Pick<Auto, 'steps' | 'effect'>>;
type RuleConfig = Pick<ProgramConfig, 'mode' | 'stamps' | 'rules' | 'tiers'>;

/** Kartička se slevami na políčkách. Odměny za razítka se pak nepoužívají, plná karta se mění za novou. */
export const hasSlots = (c: Pick<ProgramConfig, 'mode' | 'stamps'>) => c.mode === 'stamps' && c.stamps.slots.length > 0;
export const activeRewards = (c: Pick<ProgramConfig, 'mode' | 'stamps' | 'rewards'>): Reward[] => (hasSlots(c) ? [] : c.rewards.filter((r) => r.active).sort((a, b) => a.cost - b.cost));

const NO_SCOPE = { productIds: [], categories: [] };
const AUTO = { active: true, repeat: true, steps: [], scope: NO_SCOPE, validFrom: null, validTo: null, days: [], hours: null, storeIds: [], tierIds: [], stackable: true };
export function stampRule(c: Pick<ProgramConfig, 'mode' | 'stamps'>): Auto | null {
  if (!hasSlots(c)) return null;
  const s = c.stamps;
  const last = s.slots.find((x) => x.at === s.goal);
  return { ...AUTO, id: STAMP_RULE, name: 'Kartička', source: 'stamps', everyN: s.goal, effect: last?.effect ?? null, steps: s.slots.filter((x) => x !== last), counts: { type: s.per === 'item' ? 'items' : 'receipts', minAmount: s.minPurchase, productIds: s.productIds, categories: s.categories }, priority: 5 };
}
export function autoRules(c: RuleConfig): Auto[] {
  const card = stampRule(c);
  return [
    ...c.rules.map((r): Auto => ({ ...r, source: 'rule' })),
    ...(card ? [card] : []),
    ...c.tiers.filter((t) => t.discount > 0).map((t): Auto => ({ ...AUTO, id: `uroven_${t.id}`.slice(0, 40), name: `${t.name}: sleva ${t.discount.toLocaleString('cs-CZ')} %`, source: 'tier', everyN: 1, effect: { type: 'percent', value: t.discount, productId: null, productName: '', maxValue: null }, tierIds: [t.id], counts: { type: 'receipts', minAmount: 0, ...NO_SCOPE }, priority: 100 })),
  ];
}

/**
 * Sleva bez zásluhy: dostane ji i úplně nová karta hned při prvním nákupu. Jen takovou jde získat
 * opakovaně s vymyšlenými e-maily; na 5. nákup nebo vyšší úroveň si zákazník musí nakoupit.
 */
export const isUnearned = (rule: Pick<Auto, 'tierIds'>, slot: Pick<Slot, 'at'>, tier: Pick<Tier, 'threshold'> | null) => slot.at === 1 && !(rule.tierIds.length > 0 && (tier?.threshold ?? 0) > 0);

/** Program dává slevu, která čeká na potvrzení e-mailu. */
export const hasUnearned = (c: RuleConfig) => autoRules(c).some((r) => r.active && slotsOf(r).some((s) => s.at === 1) && (!r.tierIds.length || c.tiers.some((t) => r.tierIds.includes(t.id) && t.threshold <= 0)));

/**
 * Slevy, které zákazník vyčerpal a nová karta mu je znovu dát nesmí: jednorázová pravidla a sleva
 * na první pozici. Vrací pořadí, na kterém nová karta začíná (`granted`).
 */
export function usedOnce(c: RuleConfig, state: Pick<CardState, 'granted' | 'counters'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of autoRules(c)) {
    if (r.source === 'tier' || (r.repeat && r.everyN === 1)) continue;
    // Kartička si po výměně plné karty pořadí nuluje, první políčko prozradí počítadlo.
    const g = r.source === 'stamps' ? state.counters[r.id] ?? 0 : state.granted?.[r.id] ?? 0;
    if (g <= 0) continue;
    if (!r.repeat) out[r.id] = Math.min(g, r.everyN);
    else if (slotsOf(r).some((s) => s.at === 1)) out[r.id] = 1;
  }
  return out;
}

/** Všechny pozice se slevou v jednom kole, od nejnižší. */
export const slotsOf = (r: Cycle): Slot[] => [...(r.steps ?? []), ...(r.effect ? [{ at: r.everyN, effect: r.effect, name: '' }] : [])].sort((a, b) => a.at - b.at);
const posIn = (r: Cycle, n: number) => (r.repeat ? ((n - 1) % r.everyN) + 1 : n);

/**
 * Které pozice nákup „trefí“, když počítadlo je `count` a přibude `add`.
 * `peak` = pořadí, na kterém zákazník slevu už dostal; po stornu staršího nákupu se neopakuje.
 */
export function hitSlots(rule: Cycle, count: number, add: number, peak = 0): Slot[] {
  if (add <= 0) return [];
  const slots = slotsOf(rule);
  // Sleva na každý nákup nemá pořadí, které by šlo vyčerpat.
  const from = rule.everyN === 1 && rule.repeat ? count : Math.max(count, peak);
  const out: Slot[] = [];
  for (let n = Math.max(0, from) + 1; n <= count + Math.min(add, 100_000); n++) {
    const pos = posIn(rule, n);
    const hit = slots.find((s) => s.at === pos);
    if (hit) out.push(hit);
  }
  return out;
}

/** Nejbližší další sleva a kolik do ní zbývá; null = jednorázové pravidlo už proběhlo. */
export function nextSlot(rule: Cycle, count: number, peak = 0): { slot: Slot; remaining: number } | null {
  const slots = slotsOf(rule);
  const c = Math.max(0, count);
  const from = Math.max(c, peak);
  for (let n = from + 1; n <= from + rule.everyN; n++) {
    const slot = slots.find((s) => s.at === posIn(rule, n));
    if (slot) return { slot, remaining: n - c };
  }
  return null;
}

/** O kolik nákup posune počítadlo pravidla (účtenka 1, nebo počet kusů). */
export function countIncrement(rule: Pick<Auto, 'counts'>, lines: EngineLine[], config: Pick<ProgramConfig, 'excluded'>): number {
  const inScope = lines.filter((l) => l.quantity > 0 && l.price > 0 && !isExcluded(l, config) && matches(l, rule.counts));
  const total = inScope.reduce((s, l) => s + hal(l.price * l.quantity), 0);
  if (total <= 0 || total < hal(rule.counts.minAmount)) return 0;
  return rule.counts.type === 'items' ? inScope.reduce((s, l) => s + Math.floor(l.quantity), 0) : 1;
}

/* ————— Výpočet slevy ————— */

/** Zbývající cena položek (haléře) po už uplatněných slevách. */
type Remaining = Map<number, number>;

/** Rozdělí `amount` haléřů mezi položky poměrně k jejich zbývající ceně (metoda největších zbytků). */
export function allocate(amount: number, parts: { index: number; weight: number }[]): { index: number; amount: number }[] {
  const total = parts.reduce((s, p) => s + p.weight, 0);
  if (amount <= 0 || total <= 0) return [];
  const capped = Math.min(amount, total);
  const rows = parts.map((p) => {
    const exact = (capped * p.weight) / total;
    return { index: p.index, amount: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = capped - rows.reduce((s, r) => s + r.amount, 0);
  for (const r of [...rows].sort((a, b) => b.rest - a.rest)) {
    if (left <= 0) break;
    r.amount++;
    left--;
  }
  return rows.filter((r) => r.amount > 0).map(({ index, amount: a }) => ({ index, amount: a }));
}

interface Applied {
  amount: number;
  lines: { index: number; amount: number }[];
}

/** Sleva z efektu na celý rozsah položek (odměna, N-tá účtenka). */
function applyEffect(effect: Effect, lines: EngineLine[], rem: Remaining): Applied {
  if (effect.type !== 'percent' && effect.type !== 'amount') return applyToUnits([effect], lines, rem);
  const usable = lines.filter((l) => l.quantity > 0 && (rem.get(l.index) ?? 0) > 0);
  const parts = usable.map((l) => ({ index: l.index, weight: rem.get(l.index)! }));
  let amount = effect.type === 'percent' ? Math.round((parts.reduce((s, p) => s + p.weight, 0) * Math.min(100, effect.value)) / 100) : hal(effect.value);
  if (effect.maxValue !== null) amount = Math.min(amount, hal(effect.maxValue));
  const alloc = allocate(amount, parts);
  return { amount: alloc.reduce((s, a) => s + a.amount, 0), lines: alloc };
}

const strength = (e: Effect) => (e.type === 'percent' ? e.value : e.type === 'amount' ? 0 : 100);
/**
 * Slevy na jednotlivé kusy: každý efekt dostane vlastní kus, od nejlevnějšího. Když nákup trefí
 * víc políček najednou, největší sleva jde první, takže se výhoda nikdy neuplatní dvakrát na jeden kus.
 */
function applyToUnits(effects: Effect[], lines: EngineLine[], rem: Remaining): Applied {
  const units = lines
    .filter((l) => l.quantity > 0 && (rem.get(l.index) ?? 0) > 0)
    .flatMap((l) => {
      const price = rem.get(l.index)! / l.quantity;
      // Vážené zboží pod 1 kg se bere jako jeden kus.
      const n = Math.max(1, Math.min(effects.length + 1, Math.floor(l.quantity)));
      return Array.from({ length: n }, () => ({ line: l, price: price * Math.min(1, l.quantity) }));
    })
    .sort((a, b) => a.price - b.price || a.line.index - b.line.index);
  const byLine = new Map<number, number>();
  for (const e of [...effects].sort((a, b) => strength(b) - strength(a))) {
    const i = e.type === 'priciest' ? units.length - 1 : e.type === 'product' ? units.findIndex((u) => isGift(u.line, e)) : 0;
    const u = units[i];
    if (!u) continue;
    units.splice(i, 1);
    let v = e.type === 'percent' ? (u.price * Math.min(100, e.value)) / 100 : e.type === 'amount' ? Math.min(u.price, hal(e.value)) : u.price;
    if (e.maxValue !== null) v = Math.min(v, hal(e.maxValue));
    byLine.set(u.line.index, (byLine.get(u.line.index) ?? 0) + v);
  }
  const out = [...byLine].map(([index, v]) => ({ index, amount: Math.min(Math.round(v), rem.get(index)!) })).filter((x) => x.amount > 0).sort((a, b) => a.index - b.index);
  return { amount: out.reduce((s, x) => s + x.amount, 0), lines: out };
}

export interface EvaluateInput {
  config: ProgramConfig;
  card: Pick<CardState, 'balance' | 'lifetime' | 'counters' | 'pending'> & { granted?: Record<string, number> };
  lines: EngineLine[];
  storeId: string;
  now: Date;
  /** Odměny vybrané pokladní */
  rewardIds?: string[];
  /** Automatická pravidla odebraná pokladní */
  removedRuleIds?: string[];
  /** Ruční sleva pokladní; procenta se počítají z ceny po věrnostních slevách */
  manual?: { type: 'percentage' | 'amount'; value: number } | null;
  /** Už uplatněné slevy z dokladu: nepočítají se znovu, jen body a pořadí (server po zaplacení) */
  recorded?: SaleLoyaltyDiscount[];
  /** Karta nemá potvrzený e-mail: slevy, na které není potřeba nic nasbírat, se zadrží */
  hold?: boolean;
  /** Pokladna slevu dát nemohla (karta bez internetu nebo připsaná zpětně): políčka počkají na další nákup */
  defer?: boolean;
}

export interface EvaluateResult {
  discounts: SaleLoyaltyDiscount[];
  discountTotal: number;
  /** Ruční sleva v Kč po věrnostních slevách, nikdy víc než zbývá zaplatit */
  manualAmount: number;
  /** O kolik se posunou počítadla pravidel */
  counts: Record<string, number>;
  /** Nákup se počítá jako návštěva */
  purchase: 0 | 1;
  earned: number;
  spent: number;
  /** Razítka odečtená za plné kartičky (součást `spent`) */
  completed: number;
  /** Nové pořadí, na kterém pravidlo dalo slevu */
  peaks: Record<string, number>;
  /** Pravidlo „produkt zdarma“ platí, ale produkt není v košíku */
  offers: { ruleId: string; name: string; productId: string; productName: string }[];
  /** Pravidla, která právě vychází (i když je pokladní odebrala nebo prohrála s výhodnějším) */
  hits: { ruleId: string; name: string; order: number }[];
  /** Slevy zadržené, dokud zákazník nepotvrdí e-mail */
  held: { ruleId: string; name: string; amount: number }[];
  /** Odměny, které nešlo uplatnit, s důvodem */
  rejected: { rewardId: string; reason: string }[];
}

export function evaluate(input: EvaluateInput): EvaluateResult {
  const { config, card, storeId, now } = input;
  const lines = input.lines.filter((l) => Number.isFinite(l.price) && Number.isFinite(l.quantity) && l.quantity !== 0);
  const gross = lines.reduce((s, l) => s + hal(l.price * l.quantity), 0);
  const out: EvaluateResult = { discounts: [], discountTotal: 0, manualAmount: 0, counts: {}, purchase: 0, earned: 0, spent: 0, completed: 0, peaks: {}, offers: [], hits: [], held: [], rejected: [] };
  const rem: Remaining = new Map(lines.map((l) => [l.index, hal(l.price * l.quantity)]));
  const tier = tierFor(config, card.lifetime);
  const hasManual = !!input.manual && input.manual.value > 0;

  // Vratka: žádné slevy ani pořadí, jen poměrně odečtené body.
  if (gross < 0) {
    out.earned = -earnedFor(config, lines.map((l) => ({ ...l, quantity: -l.quantity })), new Map([...rem].map(([k, v]) => [k, -v])), 0, tier);
    if (out.earned === 0) out.earned = 0; // -0
    return out;
  }

  const eligible = lines.filter((l) => l.quantity > 0 && !isExcluded(l, config));
  if (eligible.some((l) => l.price > 0)) out.purchase = 1;
  const hits: { rule: Auto; slots: Slot[]; order: number }[] = [];
  const held: typeof hits = [];
  for (const rule of autoRules(config)) {
    if (!ruleApplies(rule, now, storeId, tier)) continue;
    const inc = countIncrement(rule, lines, config);
    if (inc <= 0) continue;
    const peak = card.granted?.[rule.id] ?? 0;
    let count = card.counters[rule.id] ?? 0;
    if (rule.source === 'stamps') {
      // Pořadí kartičky je přímo počet razítek. Plná karta bez výměny ještě čeká na svou slevu.
      count = Math.max(0, Math.min(card.balance - (card.pending ?? 0), rule.everyN - 1));
      const after = Math.max(0, card.balance) + inc;
      const all = hitSlots(rule, count, after - count, peak);
      const slots = input.hold ? all.filter((s) => !isUnearned(rule, s, tier)) : all;
      if (slots.length < all.length) held.push({ rule, slots: all.filter((s) => isUnearned(rule, s, tier)), order: 1 });
      // Zadržená sleva z prvního políčka počká stejně jako u karty načtené bez internetu.
      if (all.length && (input.defer || !slots.length)) continue;
      const full = Math.floor(after / rule.everyN);
      out.completed = full * rule.everyN;
      out.counts[rule.id] = inc;
      // Po výměně karty se pamatují jen slevy z té nové.
      const reached = Math.max(0, ...slotsOf(rule).map((s) => s.at).filter((at) => at <= after - out.completed));
      out.peaks[rule.id] = full ? reached : Math.max(peak, slots.length ? reached : 0);
      if (slots.length) hits.push({ rule, slots, order: slots[slots.length - 1].at });
      continue;
    }
    const all = hitSlots(rule, count, inc, peak);
    const slots = input.hold ? all.filter((s) => !isUnearned(rule, s, tier)) : all;
    if (slots.length < all.length) {
      held.push({ rule, slots: all.filter((s) => isUnearned(rule, s, tier)), order: count + inc });
      // Jednorázová sleva na první nákup se nevyčerpá, zákazník ji dostane, až e-mail potvrdí.
      if (!rule.repeat && rule.everyN === 1) continue;
    }
    // Stálá sleva úrovně žádné pořadí nemá.
    if (rule.source === 'rule') out.counts[rule.id] = inc;
    if (!slots.length) continue;
    if (rule.source === 'rule') out.peaks[rule.id] = count + inc;
    hits.push({ rule, slots, order: count + inc });
  }
  hits.sort((a, b) => a.rule.priority - b.rule.priority || b.rule.everyN - a.rule.everyN || a.rule.id.localeCompare(b.rule.id));
  out.hits = hits.map(({ rule, slots, order }) => ({ ruleId: rule.id, name: hitName(rule, slots), order }));

  const take = (d: Omit<SaleLoyaltyDiscount, 'amount' | 'lines'>, a: Applied) => {
    for (const l of a.lines) rem.set(l.index, (rem.get(l.index) ?? 0) - l.amount);
    out.discounts.push({ ...d, amount: kcs(a.amount), lines: a.lines.map((l) => ({ index: l.index, amount: kcs(l.amount) })) });
  };

  if (input.recorded) {
    for (const d of input.recorded) {
      for (const l of d.lines) rem.set(l.index, (rem.get(l.index) ?? 0) - hal(l.amount));
      out.discounts.push(d);
      out.spent += d.kind === 'reward' ? d.cost ?? 0 : 0;
    }
  } else {
    /* Odměny za body: vybrala je pokladní, mají přednost před automatikou. */
    let balance = card.balance;
    const rewards = activeRewards(config);
    for (const rid of input.rewardIds ?? []) {
      const reward = rewards.find((r) => r.id === rid);
      const reject = (reason: string) => out.rejected.push({ rewardId: rid, reason });
      if (!reward) { reject('Odměna už není v nabídce'); continue; }
      if (balance < reward.cost) { reject('Zákazník nemá dost bodů'); continue; }
      const a = applyEffect(reward.effect, eligible, rem);
      if (a.amount <= 0) {
        reject(reward.effect.type === 'product' ? `Přidejte do košíku: ${reward.effect.productName || 'produkt z odměny'}` : 'V košíku není zboží, na které jde odměnu uplatnit');
        continue;
      }
      take({ kind: 'reward', refId: reward.id, name: reward.name, cost: reward.cost }, a);
      balance -= reward.cost;
      out.spent += reward.cost;
    }

    /* Automatické slevy podle pořadí nákupu, políčka kartičky a stálá sleva úrovně. */
    const removed = new Set(input.removedRuleIds ?? []);
    const allowed = (config.combineWithRewards || out.discounts.length === 0) && (config.combineWithManual || !hasManual);
    if (allowed) {
      const compute = ({ rule, slots }: (typeof hits)[number]): Applied => {
        // U počítání kusů se sleva týká jen toho N-tého kusu, u účtenek celého rozsahu.
        const items = rule.counts.type === 'items';
        const scoped = eligible.filter((l) => matches(l, items && !rule.scope.productIds.length && !rule.scope.categories.length ? rule.counts : rule.scope));
        if (items) return applyToUnits(slots.map((s) => s.effect), scoped, rem);
        return slots.map((s) => applyEffect(s.effect, scoped, rem)).reduce((best, a) => (a.amount > best.amount ? a : best));
      };
      const candidates = hits.filter((h) => !removed.has(h.rule.id));
      for (const h of held) {
        const a = removed.has(h.rule.id) ? null : compute(h);
        if (a && a.amount > 0) out.held.push({ ruleId: h.rule.id, name: hitName(h.rule, h.slots), amount: kcs(a.amount) });
      }
      for (const h of candidates) for (const { effect: e } of h.slots) {
        if (e.type === 'product' && e.productId && !eligible.some((l) => isGift(l, e)))
          out.offers.push({ ruleId: h.rule.id, name: hitName(h.rule, h.slots), productId: e.productId, productName: e.productName });
      }
      const put = (h: (typeof hits)[number], a: Applied) => take({ kind: 'rule', refId: h.rule.id, name: hitName(h.rule, h.slots) }, a);
      if (config.combine === 'all') {
        let applied = 0;
        for (const h of candidates) {
          if (applied && !h.rule.stackable) continue;
          const a = compute(h);
          if (a.amount <= 0) continue;
          put(h, a);
          applied++;
          if (!h.rule.stackable) break;
        }
      } else {
        const computed = candidates.map((h) => ({ h, a: compute(h) })).filter((x) => x.a.amount > 0);
        if (config.combine === 'best') computed.sort((x, y) => y.a.amount - x.a.amount);
        if (computed[0]) put(computed[0].h, computed[0].a);
      }
    }
  }

  out.discountTotal = kcs(out.discounts.reduce((s, d) => s + hal(d.amount), 0));
  const rest = Math.max(0, gross - hal(out.discountTotal));
  const manual = !hasManual ? 0 : Math.min(rest, input.manual!.type === 'percentage' ? Math.round((rest * Math.min(100, input.manual!.value)) / 100) : hal(input.manual!.value));
  out.manualAmount = kcs(manual);
  out.earned = earnedFor(config, eligible, rem, manual, tier);
  out.spent += out.completed;
  return out;
}

/** Body z částky po slevách; ruční sleva se rozpočítá poměrně i na vyloučené položky. */
/** Uložená pravidla pro přepočet při pozdější položkové vratce. */
export function returnTerms(config: ProgramConfig, lines: EngineLine[], lifetime: number) {
  const stamps = config.mode === 'stamps';
  return {
    eligible: lines.filter(l => l.price > 0 && !isExcluded(l, config) && (stamps ? matches(l, config.stamps) : !config.points.scope || matches(l, config.points.scope))).map(l => l.index),
    minimum: hal(stamps ? config.stamps.minPurchase : config.points.minPurchase),
    perCzk: config.points.perCzk,
    multiplier: tierFor(config, lifetime)?.multiplier ?? 1,
    perReceipt: config.stamps.per === 'receipt',
    gross: lines.map(l => hal(l.price * l.quantity)),
  };
}

function earnedFor(config: ProgramConfig, lines: EngineLine[], rem: Remaining, manual: number, tier: Tier | null): number {
  const totalRem = [...rem.values()].reduce((s, v) => s + Math.max(0, v), 0);
  const factor = totalRem > 0 ? Math.max(0, totalRem - manual) / totalRem : 0;
  const net = (ls: EngineLine[]) => ls.reduce((s, l) => s + Math.max(0, rem.get(l.index) ?? 0), 0) * factor;
  const el = lines.filter((l) => l.quantity > 0 && !isExcluded(l, config));
  if (config.mode === 'stamps') {
    const s = config.stamps;
    const scoped = el.filter((l) => matches(l, s));
    // Razítko se dává i za nákup, který je díky slevě zdarma, jen musí obsahovat zboží.
    const grossScoped = scoped.reduce((sum, l) => sum + hal(l.price * l.quantity), 0);
    if (grossScoped <= 0 || grossScoped < hal(s.minPurchase)) return 0;
    if (s.per === 'receipt') return 1;
    return scoped.reduce((sum, l) => sum + (l.price > 0 ? Math.floor(l.quantity) : 0), 0);
  }
  const scope = config.points.scope;
  const base = Math.round(net(scope ? el.filter(l => matches(l, scope)) : el));
  if (base <= 0 || base < hal(config.points.minPurchase)) return 0;
  // Malý epsilon proti 2.9999999996 z desetinného násobiče.
  return Math.floor(base / (config.points.perCzk * 100) * (tier?.multiplier ?? 1) + 1e-9);
}

/* ————— Změny stavu karty ————— */

const cleanLots = (lots: Lot[]) => lots.filter((l) => l.left > 0).sort((a, b) => (a.exp || '9999').localeCompare(b.exp || '9999'));

/** Přičte body s datem expirace (body ze stejného dne propadnutí se slučují). */
export function credit(card: CardState, amount: number, exp: string, countsToLifetime = true): CardState {
  if (amount <= 0) return card;
  // Dluh po stornu se nejdřív vyrovná, propadat může jen kladný zbytek.
  const debt = Math.max(0, -card.balance);
  const add = Math.max(0, amount - debt);
  const lots = card.lots.map((l) => ({ ...l }));
  const same = lots.find((l) => l.exp === exp);
  if (add > 0) { if (same) same.left += add; else lots.push({ exp, left: add }); }
  return { ...card, balance: card.balance + amount, lifetime: card.lifetime + (countsToLifetime ? amount : 0), lots: cleanLots(lots) };
}

/** Odečte body, nejdřív ty, které propadnou dřív. Vrací i rozpis, ze kterých dávek (kvůli vrácení). */
export function debit(card: CardState, amount: number, fromLifetime = false): { card: CardState; used: Lot[] } {
  if (amount <= 0) return { card, used: [] };
  let left = amount;
  const used: Lot[] = [];
  const lots = cleanLots(card.lots.map((l) => ({ ...l })));
  for (const l of lots) {
    if (left <= 0) break;
    const q = Math.min(left, l.left);
    l.left -= q;
    left -= q;
    used.push({ exp: l.exp, left: q });
  }
  return { card: { ...card, balance: card.balance - amount, lifetime: fromLifetime ? Math.max(0, card.lifetime - amount) : card.lifetime, lots: cleanLots(lots) }, used };
}

/** Odebere body ze dne `exp` (storno připsání), zbytek z ostatních. */
export function debitFrom(card: CardState, amount: number, exp: string): CardState {
  if (amount <= 0) return card;
  const lots = card.lots.map((l) => ({ ...l }));
  const own = lots.find((l) => l.exp === exp);
  const q = own ? Math.min(own.left, amount) : 0;
  if (own) own.left -= q;
  const first: CardState = { ...card, balance: card.balance - q, lifetime: Math.max(0, card.lifetime - amount), lots: cleanLots(lots) };
  return debit(first, amount - q).card;
}

/** Vrátí utracené body do původních dávek; propadlé dávky dostanou platnost do `minExp`. */
export function refundLots(card: CardState, amount: number, used: Lot[], minExp: string): CardState {
  let left = amount;
  let next = card;
  for (const u of used) {
    const q = Math.min(left, u.left);
    if (q <= 0) continue;
    next = credit(next, q, u.exp && u.exp < minExp ? minExp : u.exp, false);
    left -= q;
  }
  return left > 0 ? credit(next, left, '', false) : next;
}

export function expireLots(card: CardState, today: string): { card: CardState; expired: number } {
  const dead = card.lots.filter((l) => l.exp && l.exp < today);
  const expired = dead.reduce((s, l) => s + l.left, 0);
  if (!expired) return { card, expired: 0 };
  return { card: { ...card, balance: card.balance - expired, lots: card.lots.filter((l) => !dead.includes(l)) }, expired };
}

export const expiryDay = (config: Pick<ProgramConfig, 'expiryMonths'>, now: Date) => (config.expiryMonths > 0 ? addMonths(pragueParts(now).day, config.expiryMonths) : '');

/** Změna režimu body ↔ razítka: zůstatek se přepočte kurzem `stampValue` (dolů, minimálně 0). */
export function convertUnit(card: CardState, config: Pick<ProgramConfig, 'mode' | 'stampValue'>): CardState {
  if (card.unit === config.mode) return card;
  const f = (n: number) => (config.mode === 'stamps' ? Math.floor(n / config.stampValue) : Math.round(n * config.stampValue));
  const lots = cleanLots(card.lots.map((l) => ({ ...l, left: f(l.left) })));
  const fromLots = lots.reduce((s, l) => s + l.left, 0);
  const balance = card.balance < 0 ? -f(-card.balance) || 0 : f(card.balance);
  // Zaokrouhlení po dávkách by ubralo; rozdíl dostane poslední dávka.
  if (balance > fromLots) lots.length ? (lots[lots.length - 1].left += balance - fromLots) : lots.push({ exp: '', left: balance });
  return { ...card, pending: 0, unit: config.mode, balance, lifetime: f(card.lifetime), lots };
}

/* ————— Přehledy pro kartu a pokladnu ————— */

export interface RuleProgress {
  id: string;
  /** Název nejbližší slevy */
  name: string;
  everyN: number;
  /** Kolik je v aktuálním kole splněno */
  done: number;
  remaining: number;
  items: boolean;
  slots: { at: number; label: string }[];
}
export function ruleProgress(config: ProgramConfig, card: Pick<CardState, 'counters' | 'lifetime'> & { granted?: Record<string, number> }, now: Date, lang: 'cs' | 'en' = 'cs'): RuleProgress[] {
  const today = pragueParts(now).day;
  const tier = tierFor(config, card.lifetime);
  return autoRules(config)
    .filter((r) => r.source === 'rule' && r.active && (!r.validTo || r.validTo >= today) && (!r.validFrom || r.validFrom <= today) && (!r.tierIds.length || (!!tier && r.tierIds.includes(tier.id))))
    .flatMap((r) => {
      const count = Math.max(0, card.counters[r.id] ?? 0);
      const next = nextSlot(r, count, card.granted?.[r.id]);
      return next ? [{ id: r.id, name: slotName(r, next.slot, lang), everyN: r.everyN, done: r.repeat ? count % r.everyN : Math.min(count, r.everyN), remaining: next.remaining, items: r.counts.type === 'items', slots: slotsOf(r).map((s) => ({ at: s.at, label: slotLabel(s.effect, lang) })) }] : [];
    });
}

/** Další políčko kartičky se slevou. Razítka navíc (plná karta) znamenají slevu hned při dalším nákupu. */
export function cardProgress(config: ProgramConfig, state: Pick<CardState, 'balance' | 'pending' | 'granted'>, lang: 'cs' | 'en' = 'cs') {
  const rule = stampRule(config);
  if (!rule) return null;
  const count = Math.max(0, Math.min(state.balance - (state.pending ?? 0), rule.everyN - 1));
  const next = nextSlot(rule, count, state.granted?.[STAMP_RULE]);
  return next ? { name: slotName(rule, next.slot, lang), at: next.slot.at, remaining: Math.max(1, next.remaining - Math.max(0, state.balance - count)) } : null;
}

export function rewardProgress(config: ProgramConfig, balance: number) {
  const active = activeRewards(config);
  const next = active.find((r) => r.cost > balance) ?? null;
  return { available: active.filter((r) => r.cost <= balance), next, ratio: next ? Math.max(0, Math.min(1, balance / next.cost)) : active.length ? 1 : 0 };
}

/** Nejkratší popisek do políčka: „50 %“, „zdarma“, „−50 Kč“. */
export const slotLabel = (e: Effect, lang: 'cs' | 'en' = 'cs') => (e.type === 'percent' && e.value < 100 ? `−${e.value.toLocaleString(lang === 'cs' ? 'cs-CZ' : 'en-GB')} %` : e.type === 'amount' ? `−${e.value.toLocaleString(lang === 'cs' ? 'cs-CZ' : 'en-GB')} ${lang === 'cs' ? 'Kč' : 'CZK'}` : lang === 'cs' ? 'zdarma' : 'free');
const nth = (at: number, items: boolean, lang: 'cs' | 'en') => (lang === 'cs' ? `${at}. ${items ? 'kus' : 'nákup'}` : `${items ? 'Item' : 'Purchase'} no. ${at}`);
const isFree = (e: Effect) => e.type === 'percent' && e.value === 100;
/** „5. kus: sleva 50 %“, „10. nákup zdarma“ */
export const describeSlot = (s: Pick<Slot, 'at' | 'effect'>, items: boolean, lang: 'cs' | 'en' = 'cs') => `${nth(s.at, items, lang)}${isFree(s.effect) && lang === 'cs' ? '' : ':'} ${describeEffect(s.effect, lang)}`;
/** Název slevy na účtence a kartě. */
export function slotName(r: Auto, s: Slot, lang: 'cs' | 'en' = 'cs'): string {
  // Pravidlo s jedinou slevou se jmenuje tak, jak ho pojmenoval obchod.
  if (r.source === 'tier' || (r.source === 'rule' && !r.steps.length)) return r.name;
  return (s.name || (r.source === 'rule' && s.at === r.everyN ? r.name : '') || describeSlot(s, r.counts.type === 'items', lang)).slice(0, 80);
}
const hitName = (r: Auto, slots: Slot[]) => [...new Set(slots.map((s) => slotName(r, s)))].join(' + ').slice(0, 80);

/** Krátký český popis efektu: „sleva 50 %“, „nejlevnější položka zdarma do 120 Kč“. */
export function describeEffect(e: Effect, lang: 'cs' | 'en' = 'cs'): string {
  const n = (v: number) => v.toLocaleString(lang === 'cs' ? 'cs-CZ' : 'en-GB');
  const cap = e.maxValue !== null ? (lang === 'cs' ? ` do ${n(e.maxValue)} Kč` : ` up to ${n(e.maxValue)} CZK`) : '';
  const L = lang === 'cs';
  switch (e.type) {
    case 'percent':
      return (e.value === 100 ? (L ? 'zdarma' : 'free') : L ? `sleva ${n(e.value)} %` : `${n(e.value)}% off`) + cap;
    case 'amount':
      return L ? `sleva ${n(e.value)} Kč` : `${n(e.value)} CZK off`;
    case 'product':
      return `${e.productName || (L ? 'produkt' : 'product')} ${L ? 'zdarma' : 'for free'}${cap}`;
    case 'cheapest':
      return (L ? 'nejlevnější položka zdarma' : 'cheapest item free') + cap;
    case 'priciest':
      return (L ? 'nejdražší položka zdarma' : 'most expensive item free') + cap;
  }
}

/** „Každý 10. nákup zdarma“, „5. nákup: sleva 50 %, 10. nákup zdarma, potom znovu“ */
export function describeRule(r: Pick<Rule, 'everyN' | 'repeat' | 'effect' | 'counts'> & { steps?: Slot[] }, lang: 'cs' | 'en' = 'cs'): string {
  const items = r.counts.type === 'items';
  if (r.steps?.length) return `${slotsOf(r).map((s) => describeSlot(s, items, lang)).join(', ')}${r.repeat ? (lang === 'cs' ? ', potom znovu' : ', then again') : ''}`;
  const what = items ? (lang === 'cs' ? 'kus' : 'item') : lang === 'cs' ? 'nákup' : 'purchase';
  const head = lang === 'cs' ? (r.repeat ? `Každý ${r.everyN}. ${what}` : `${r.everyN}. ${what}`) : r.repeat ? `Every ${r.everyN}th ${what}` : `${r.everyN}th ${what}`;
  return `${head}${isFree(r.effect) ? '' : ':'} ${describeEffect(r.effect, lang)}`;
}

/** Všechny automatické slevy programu lidsky: pravidla, kartička i stálé slevy úrovní. */
export function describeAuto(c: RuleConfig, lang: 'cs' | 'en' = 'cs'): { id: string; at: number; name: string; text: string; rule: Auto }[] {
  return autoRules(c).filter((r) => r.active).flatMap((r) => {
    if (r.source === 'stamps') return slotsOf(r).map((s) => ({ id: `${r.id}-${s.at}`, at: s.at, name: slotName(r, s, lang), text: describeSlot(s, r.counts.type === 'items', lang), rule: r }));
    if (r.source === 'tier') { const t = c.tiers.find((x) => r.tierIds.includes(x.id))!; return [{ id: r.id, at: 0, name: r.name, text: lang === 'cs' ? `${describeEffect(r.effect!, lang)} na každý nákup od úrovně ${t.name}` : `${describeEffect(r.effect!, lang)} every purchase at level ${t.name}`, rule: r }]; }
    return [{ id: r.id, at: r.everyN, name: r.name, text: describeRule(r as Rule, lang), rule: r }];
  });
}
