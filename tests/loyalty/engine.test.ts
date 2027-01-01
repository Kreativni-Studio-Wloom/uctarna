import { describe, expect, it } from 'vitest';
import { configSchema, defaultConfig, emptyCardState, mergeConfig, type ProgramConfig } from '@/lib/loyalty/config';
import { returnTerms, addMonths, allocate, convertUnit, credit, debit, debitFrom, evaluate, expireLots, hitSlots, nextSlot, usedOnce, refundLots, ruleApplies, ruleProgress, tierFor, type EngineLine, type EvaluateInput } from '@/lib/loyalty/engine';

const cfg = (patch: object = {}): ProgramConfig => configSchema.parse(mergeConfig(defaultConfig('Test'), patch));
const L = (index: number, productId: string, price: number, quantity = 1, category = 'jidlo'): EngineLine => ({ index, productId, price, quantity, category });
const NOW = new Date('2026-12-23T10:00:00Z'); // středa 11:00 v Praze
const run = (config: ProgramConfig, lines: EngineLine[], extra: Partial<EvaluateInput> & { counters?: Record<string, number>; balance?: number; lifetime?: number } = {}) =>
  evaluate({ config, lines, storeId: 's1', now: NOW, ...extra, card: { balance: extra.balance ?? 0, lifetime: extra.lifetime ?? 0, counters: extra.counters ?? {} } });
const rule = (o: object = {}) => ({ id: 'r1', name: '10. nákup zdarma', everyN: 10, effect: { type: 'percent', value: 100 }, ...o });

describe('body za útratu', () => {
  it('restaurace může omezit body i jejich vratky na vybrané sekce', () => {
    const config=cfg({points:{scope:{categories:['Polévky']}}});
    const lines=[L(0,'soup',80,1,'Polévky'),L(1,'tea',50,1,'Nápoje')];
    expect(run(config,lines).earned).toBe(8);
    expect(returnTerms(config,lines,0).eligible).toEqual([0]);
  });
  it('zaokrouhlují se dolů', () => {
    expect(run(cfg(), [L(0, 'a', 99)]).earned).toBe(9);
    expect(run(cfg(), [L(0, 'a', 100)]).earned).toBe(10);
    expect(run(cfg({ points: { perCzk: 0.1 } }), [L(0, 'a', 0.3)]).earned).toBe(3);
  });
  it('počítají se z částky po slevách a bez vyloučeného zboží', () => {
    expect(run(cfg(), [L(0, 'a', 200)], { manual: { type: 'percentage', value: 50 } }).earned).toBe(10);
    const c = cfg({ excluded: { categories: ['tabak'] } });
    expect(run(c, [L(0, 'a', 100), L(1, 'cig', 150, 1, 'tabak')]).earned).toBe(10);
    // Ruční sleva 125 Kč z 250 Kč se rozpočítá i na tabák.
    expect(run(c, [L(0, 'a', 100), L(1, 'cig', 150, 1, 'tabak')], { manual: { type: 'amount', value: 125 } }).earned).toBe(5);
  });
  it('minimální nákup a násobič úrovně', () => {
    expect(run(cfg({ points: { minPurchase: 100 } }), [L(0, 'a', 99)]).earned).toBe(0);
    const t = cfg({ tiers: [{ id: 'g', name: 'Gold', threshold: 100, multiplier: 1.5 }] });
    expect(run(t, [L(0, 'a', 100)], { lifetime: 100 }).earned).toBe(15);
    expect(run(t, [L(0, 'a', 100)], { lifetime: 99 }).earned).toBe(10);
  });
  it('vratka odečte body, slevy ani pořadí neřeší', () => {
    const r = run(cfg({ rules: [rule()] }), [L(0, 'a', 100, -1)], { counters: { r1: 9 } });
    expect(r).toMatchObject({ earned: -10, discounts: [], counts: {}, purchase: 0 });
  });
});

describe('razítka', () => {
  it('za nákup i za kus', () => {
    expect(run(cfg({ mode: 'stamps', stamps: { per: 'receipt' } }), [L(0, 'a', 50, 3)]).earned).toBe(1);
    expect(run(cfg({ mode: 'stamps' }), [L(0, 'a', 50, 3)]).earned).toBe(3);
    expect(run(cfg({ mode: 'stamps', stamps: { per: 'item', categories: ['kava'] } }), [L(0, 'a', 50, 3, 'kava'), L(1, 'b', 80)]).earned).toBe(3);
    expect(run(cfg({ mode: 'stamps', stamps: { minPurchase: 100 } }), [L(0, 'a', 50)]).earned).toBe(0);
  });
});

describe('N-tý nákup', () => {
  it('opakování a jednorázovost', () => {
    const effect = { type: 'percent' as const, value: 50, productId: null, productName: '', maxValue: null };
    const rep = { everyN: 5, repeat: true, effect };
    const once = { everyN: 5, repeat: false, effect };
    const hitCount = (...a: Parameters<typeof hitSlots>) => hitSlots(...a).length;
    const remainingToHit = (...a: Parameters<typeof nextSlot>) => nextSlot(...a)?.remaining ?? null;
    expect([3, 4, 5, 9, 10, 14].map((c) => hitCount(rep, c, 1))).toEqual([0, 1, 0, 1, 0, 1]);
    expect([3, 4, 5, 9, 14].map((c) => hitCount(once, c, 1))).toEqual([0, 1, 0, 0, 0]);
    expect(hitCount(rep, 3, 7)).toBe(2);
    // Po stornu 3. nákupu je počítadlo zpět na 4, ale slevu za 5. nákup už zákazník dostal.
    expect(hitCount(rep, 4, 1, 5)).toBe(0);
    expect(remainingToHit(rep, 4, 5)).toBe(6);
    // Změna pravidla z 10. na 5. nákup nesmí dát slevu mimo pořadí.
    expect(hitCount(rep, 6, 1, 0)).toBe(0);
    expect(hitCount(rep, 9, 1, 0)).toBe(1);
    expect(remainingToHit(rep, 8)).toBe(2);
    expect(remainingToHit(once, 5)).toBeNull();
  });
  it('10. nákup zdarma: sleva 100 % rozdělená na položky, nákup se započítá', () => {
    const r = run(cfg({ rules: [rule()] }), [L(0, 'a', 100), L(1, 'b', 45.5, 2)], { counters: { r1: 9 } });
    expect(r.discountTotal).toBe(191);
    expect(r.discounts[0].lines).toEqual([{ index: 0, amount: 100 }, { index: 1, amount: 91 }]);
    expect(r).toMatchObject({ counts: { r1: 1 }, earned: 0, purchase: 1 });
    expect(run(cfg({ rules: [rule()] }), [L(0, 'a', 100)], { counters: { r1: 8 } }).discounts).toEqual([]);
  });
  it('strop, nejlevnější a nejdražší položka', () => {
    const one = (effect: object) => run(cfg({ rules: [rule({ effect })] }), [L(0, 'a', 100, 2), L(1, 'b', 40)], { counters: { r1: 9 } }).discounts[0];
    expect(one({ type: 'percent', value: 100, maxValue: 150 }).amount).toBe(150);
    expect(one({ type: 'cheapest' })).toMatchObject({ amount: 40, lines: [{ index: 1, amount: 40 }] });
    expect(one({ type: 'priciest', maxValue: 80 }).amount).toBe(80);
    expect(one({ type: 'amount', value: 500 }).amount).toBe(240);
    expect(one({ type: 'product', productId: 'a' }).amount).toBe(100);
  });
  it('každá 10. káva zdarma počítá jen kávy a slevu dá na jednu kávu', () => {
    const c = cfg({ rules: [rule({ counts: { type: 'items', categories: ['kava'] } })] });
    const lines = [L(0, 'espresso', 50, 1, 'kava'), L(1, 'latte', 70, 2, 'kava'), L(2, 'dort', 90)];
    const r = run(c, lines, { counters: { r1: 8 } });
    expect(r.counts.r1).toBe(3);
    expect(r.discounts[0]).toMatchObject({ amount: 50, lines: [{ index: 0, amount: 50 }] });
    expect(run(c, lines, { counters: { r1: 6 } }).discounts).toEqual([]);
  });
  it('účtenka pod minimem se nepočítá', () => {
    const c = cfg({ rules: [rule({ counts: { minAmount: 100 } })] });
    expect(run(c, [L(0, 'a', 99)], { counters: { r1: 9 } })).toMatchObject({ counts: {}, discounts: [] });
  });
  it('produkt zdarma, který není v košíku, se nabídne', () => {
    const c = cfg({ rules: [rule({ effect: { type: 'product', productId: 'x', productName: 'Káva' } })] });
    expect(run(c, [L(0, 'a', 99)], { counters: { r1: 9 } }).offers).toMatchObject([{ productId: 'x' }]);
  });
});

describe('karta bez potvrzeného e-mailu', () => {
  const ten = { type: 'percent', value: 10 };
  const buy = [L(0, 'a', 100)];
  it('stálá sleva se zadrží, po potvrzení platí', () => {
    const c = cfg({ rules: [rule({ name: 'Sleva 10 %', everyN: 1, effect: ten })] });
    const r = run(c, buy, { hold: true });
    expect(r).toMatchObject({ discountTotal: 0, hits: [], held: [{ ruleId: 'r1', amount: 10 }], counts: { r1: 1 }, purchase: 1 });
    expect(run(c, buy)).toMatchObject({ discountTotal: 10, held: [] });
    expect(run(c, buy, { hold: true, removedRuleIds: ['r1'] }).held).toEqual([]);
  });
  it('sleva na první nákup se zadržením nevyčerpá', () => {
    const c = cfg({ rules: [rule({ everyN: 1, repeat: false, effect: ten })] });
    expect(run(c, buy, { hold: true })).toMatchObject({ discountTotal: 0, counts: {}, held: [{ amount: 10 }] });
  });
  it('vysloužená sleva se nezadržuje', () => {
    expect(run(cfg({ rules: [rule()] }), buy, { hold: true, counters: { r1: 9 } })).toMatchObject({ discountTotal: 100, held: [] });
  });
  it('sleva na prvním políčku kartičky počká, ostatní políčka platí', () => {
    const c = cfg({ mode: 'stamps', stamps: { goal: 5, per: 'receipt', slots: [{ at: 1, effect: ten }, { at: 5, effect: { type: 'percent', value: 100 } }] } });
    expect(run(c, buy, { hold: true })).toMatchObject({ discountTotal: 0, held: [{ amount: 10 }] });
    expect(run(c, buy, { hold: true, balance: 4, granted: { karticka: 1 } } as never).held).toEqual([]);
  });
  it('vyčerpané jednorázové slevy si nová karta pamatuje, opakované sbírání začíná znovu', () => {
    const once = cfg({ rules: [rule({ everyN: 1, repeat: false, effect: ten })] });
    expect(usedOnce(once, { granted: { r1: 1 }, counters: {} })).toEqual({ r1: 1 });
    expect(usedOnce(once, { granted: {}, counters: {} })).toEqual({});
    expect(evaluate({ config: once, lines: buy, storeId: 's1', now: NOW, card: { balance: 0, lifetime: 0, counters: {}, granted: { r1: 1 } } }).discountTotal).toBe(0);
    expect(usedOnce(cfg({ rules: [rule()] }), { granted: { r1: 10 }, counters: { r1: 12 } })).toEqual({});
    expect(usedOnce(cfg({ rules: [rule({ everyN: 1, effect: ten })] }), { granted: { r1: 3 }, counters: {} })).toEqual({});
  });
});

describe('různé slevy na pozicích', () => {
  const half = { type: 'percent', value: 50 }, free = { type: 'percent', value: 100 };
  const card = (o: object = {}) => cfg({ mode: 'stamps', stamps: { goal: 10, per: 'item', slots: [{ at: 5, effect: half }, { at: 10, effect: free }], ...o } });
  const buy = (c: ProgramConfig, balance: number, lines: EngineLine[], o: object = {}) => evaluate({ config: c, lines, storeId: 's1', now: NOW, card: { balance, lifetime: balance, counters: {}, ...o } });
  it('pravidlo: 5. nákup za polovic, 10. zdarma a pak znovu', () => {
    const c = cfg({ rules: [rule({ effect: free, steps: [{ at: 5, effect: half }] })] });
    const got = Array.from({ length: 20 }, (_, i) => run(c, [L(0, 'a', 100)], { counters: { r1: i } }).discountTotal);
    expect(got.map((d, i) => (d ? [i + 1, d] : null)).filter(Boolean)).toEqual([[5, 50], [10, 100], [15, 50], [20, 100]]);
  });
  it('kartička: razítko za kus, sleva na ten jeden kus, plná karta začne znovu', () => {
    expect(buy(card(), 3, [L(0, 'a', 60, 1)])).toMatchObject({ earned: 1, spent: 0, discounts: [] });
    expect(buy(card(), 3, [L(0, 'a', 60, 3)])).toMatchObject({ earned: 3, spent: 0, discountTotal: 30 });
    expect(buy(card(), 9, [L(0, 'a', 60, 2)])).toMatchObject({ earned: 2, spent: 10, completed: 10, discountTotal: 60, peaks: { karticka: 0 } });
  });
  it('jeden velký nákup dostane každou slevu na jiný kus', () => {
    const r = buy(card(), 0, [L(0, 'drahe', 100, 9), L(1, 'levne', 40, 1)]);
    expect(r.discounts).toHaveLength(1);
    expect(r.discounts[0]).toMatchObject({ amount: 90, lines: [{ index: 0, amount: 50 }, { index: 1, amount: 40 }] });
    expect(r).toMatchObject({ earned: 10, spent: 10 });
  });
  it('razítko za nákup dá slevu na celý nákup', () => {
    expect(buy(card({ per: 'receipt' }), 9, [L(0, 'a', 60, 2), L(1, 'b', 30)])).toMatchObject({ discountTotal: 150, earned: 1, spent: 10 });
  });
  it('bonusové razítko slevu nepřeskočí, storno ji nedá podruhé', () => {
    expect(buy(card(), 10, [L(0, 'a', 60)], { pending: 1 })).toMatchObject({ discountTotal: 60, spent: 10 });
    expect(buy(card(), 5, [L(0, 'a', 60)], { pending: 1 }).discountTotal).toBe(30);
    expect(buy(card(), 4, [L(0, 'a', 60)], { granted: { karticka: 5 } }).discountTotal).toBe(0);
  });
  it('když pokladna slevu dát nemohla, počká na další nákup', () => {
    const r = evaluate({ config: card(), lines: [L(0, 'a', 60)], storeId: 's1', now: NOW, recorded: [], defer: true, card: { balance: 9, lifetime: 9, counters: {} } });
    expect(r).toMatchObject({ earned: 1, spent: 0 });
    expect(buy(card(), 10, [L(0, 'a', 60)], { pending: 1 }).discountTotal).toBe(60);
  });
  it('stálá sleva od úrovně: 1 Kč = 1 bod, od 1000 bodů 10 % na vše', () => {
    const c = cfg({ points: { perCzk: 1 }, tiers: [{ id: 'g', name: 'Stálý host', threshold: 1000, discount: 10 }] });
    expect(run(c, [L(0, 'a', 200)], { lifetime: 999 }).discountTotal).toBe(0);
    expect(run(c, [L(0, 'a', 200)], { lifetime: 1000 })).toMatchObject({ discountTotal: 20, earned: 180, counts: {} });
    const once = cfg({ points: { perCzk: 1 }, rewards: [{ id: 'w', name: '10 % na vše', cost: 1000, effect: { type: 'percent', value: 10 } }] });
    expect(run(once, [L(0, 'a', 200)], { balance: 1000, rewardIds: ['w'] })).toMatchObject({ discountTotal: 20, spent: 1000 });
  });
  it('políčko mimo kartu neprojde', () => {
    expect(() => card({ goal: 8 })).toThrow();
  });
});

describe('souběh pravidel (5. a 10. nákup najednou)', () => {
  const rules = [rule({ id: 'r5', name: '5.', everyN: 5, effect: { type: 'percent', value: 50 }, priority: 1 }), rule({ id: 'r10', name: '10.', priority: 2 })];
  const counters = { r5: 9, r10: 9 };
  const go = (combine: string, over: object = {}) => run(cfg({ rules, combine, ...over }), [L(0, 'a', 100)], { counters }).discounts.map((d) => [d.refId, d.amount]);
  it('nejvýhodnější / priorita / kombinovat', () => {
    expect(go('best')).toEqual([['r10', 100]]);
    expect(go('priority')).toEqual([['r5', 50]]);
    expect(go('all')).toEqual([['r5', 50], ['r10', 50]]);
  });
  it('neslučitelné pravidlo se uplatní samo', () => {
    expect(go('all', { rules: [{ ...rules[0], stackable: false }, rules[1]] })).toEqual([['r5', 50]]);
  });
  it('odebrané pravidlo se nahradí dalším', () => {
    expect(run(cfg({ rules }), [L(0, 'a', 100)], { counters, removedRuleIds: ['r10'] }).discounts[0]).toMatchObject({ refId: 'r5', amount: 50 });
  });
});

describe('odměny a kombinace', () => {
  const rewards = [{ id: 'w1', name: 'Sleva 50 Kč', cost: 100, effect: { type: 'amount', value: 50 } }];
  it('odměna stojí body a uplatní se jako sleva', () => {
    const r = run(cfg({ rewards }), [L(0, 'a', 200)], { balance: 120, rewardIds: ['w1'] });
    expect(r).toMatchObject({ spent: 100, discountTotal: 50, earned: 15 });
  });
  it('bez dostatku bodů neprojde, ani dvakrát z jednoho zůstatku', () => {
    expect(run(cfg({ rewards }), [L(0, 'a', 200)], { balance: 99, rewardIds: ['w1'] }).rejected).toHaveLength(1);
    expect(run(cfg({ rewards }), [L(0, 'a', 200)], { balance: 150, rewardIds: ['w1', 'w1'] })).toMatchObject({ spent: 100 });
  });
  it('s automatikou jen když je to povolené', () => {
    const base = { rewards, rules: [rule({ effect: { type: 'percent', value: 50 } })] };
    const go = (o: object) => run(cfg({ ...base, ...o }), [L(0, 'a', 200)], { balance: 100, rewardIds: ['w1'], counters: { r1: 9 } }).discounts.map((d) => d.kind);
    expect(go({})).toEqual(['reward']);
    expect(go({ combineWithRewards: true })).toEqual(['reward', 'rule']);
  });
  it('ruční sleva vypne automatiku, když se nesmí kombinovat, a nikdy nejde pod nulu', () => {
    const c = cfg({ rules: [rule()], combineWithManual: false });
    expect(run(c, [L(0, 'a', 200)], { counters: { r1: 9 }, manual: { type: 'amount', value: 20 } })).toMatchObject({ discounts: [], manualAmount: 20 });
    expect(run(cfg({ rules: [rule()] }), [L(0, 'a', 200)], { counters: { r1: 9 }, manual: { type: 'amount', value: 20 } })).toMatchObject({ discountTotal: 200, manualAmount: 0 });
  });
});

describe('platnost pravidel', () => {
  const c = (o: object) => cfg({ rules: [rule(o)] }).rules[0];
  it('dny, hodiny, období, prodejny, úrovně', () => {
    expect(ruleApplies(c({ days: [3] }), NOW, 's1', null)).toBe(true);
    expect(ruleApplies(c({ days: [1] }), NOW, 's1', null)).toBe(false);
    expect(ruleApplies(c({ hours: { from: '11:00', to: '12:00' } }), NOW, 's1', null)).toBe(true);
    expect(ruleApplies(c({ hours: { from: '22:00', to: '02:00' } }), NOW, 's1', null)).toBe(false);
    expect(ruleApplies(c({ validTo: '2026-12-22' }), NOW, 's1', null)).toBe(false);
    expect(ruleApplies(c({ validFrom: '2026-12-23' }), NOW, 's1', null)).toBe(true);
    expect(ruleApplies(c({ storeIds: ['s2'] }), NOW, 's1', null)).toBe(false);
    expect(ruleApplies(c({ tierIds: ['g'] }), NOW, 's1', null)).toBe(false);
  });
  it('průběh pro kartu', () => {
    expect(ruleProgress(cfg({ rules: [rule()] }), { counters: { r1: 8 }, lifetime: 0 }, NOW)).toMatchObject([{ remaining: 2, done: 8 }]);
  });
});

describe('stav karty', () => {
  const base = emptyCardState('points');
  it('utrácí nejdřív body, které propadnou dřív, a storno je vrátí zpět', () => {
    let c = credit(credit(base, 50, '2027-06-01'), 30, '2027-01-01');
    const d = debit(c, 40);
    expect(d.used).toEqual([{ exp: '2027-01-01', left: 30 }, { exp: '2027-06-01', left: 10 }]);
    expect(d.card).toMatchObject({ balance: 40, lifetime: 80 });
    c = refundLots(d.card, 40, d.used, '2026-12-23');
    expect(c).toMatchObject({ balance: 80, lifetime: 80, lots: [{ exp: '2027-01-01', left: 30 }, { exp: '2027-06-01', left: 50 }] });
  });
  it('storno připsání po utracení jde do mínusu a další nákup ho dorovná', () => {
    const spent = debit(credit(base, 50, ''), 50).card;
    const rev = debitFrom(spent, 50, '');
    expect(rev).toMatchObject({ balance: -50, lifetime: 0, lots: [] });
    expect(credit(rev, 70, '')).toMatchObject({ balance: 20, lots: [{ exp: '', left: 20 }] });
  });
  it('expirace', () => {
    const c = credit(credit(base, 10, '2026-12-22'), 5, '2026-12-23');
    expect(expireLots(c, '2026-12-23')).toMatchObject({ expired: 10, card: { balance: 5, lifetime: 15 } });
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 12)).toBe('2027-12-15');
  });
  it('převod bodů na razítka', () => {
    expect(convertUnit(credit(base, 57, ''), { mode: 'stamps', stampValue: 10 })).toMatchObject({ unit: 'stamps', balance: 5 });
  });
  it('úrovně', () => {
    const t = cfg({ tiers: [{ id: 'g', name: 'G', threshold: 500 }, { id: 'b', name: 'B', threshold: 0 }] });
    expect(tierFor(t, 499)?.id).toBe('b');
    expect(tierFor(t, 500)?.id).toBe('g');
  });
  it('rozpočítání slevy sedí na haléř', () => {
    const a = allocate(100, [{ index: 0, weight: 70 }, { index: 1, weight: 70 }, { index: 2, weight: 70 }]);
    expect(a.reduce((s, x) => s + x.amount, 0)).toBe(100);
  });
});
