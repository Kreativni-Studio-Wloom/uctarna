import { z } from 'zod';
import { PATTERNS } from './pattern';

/*
 * Nastavení věrnostního programu: jediná definice pro admin, API, MCP, pokladnu i veřejné stránky.
 * Čistý modul (bez Firebase). Částky jsou v Kč, časy v Europe/Prague.
 * Zůstatek karty je jedno číslo; jeho jednotku (body / razítka) určuje `mode`.
 */

export const LOYALTY_HOST = 'vernostni.uctarna.eu';
export const LOYALTY_URL = `https://${LOYALTY_HOST}`;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'Neplatné ID');
const text = (max: number) => z.string().trim().max(max, `Nejvýš ${max} znaků`);
const kc = z.number().finite().min(0).max(1_000_000);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Barva musí být ve tvaru #RRGGBB');
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum musí být YYYY-MM-DD');
const productIds = z.array(z.string().max(200)).max(500).default([]);
const categories = z.array(z.string().max(200)).max(200).default([]);
const assetId = z.string().regex(/^[A-Za-z0-9_-]{6,60}$/).nullable().default(null);

/* ————— Pravidla, odměny, úrovně ————— */

export const EFFECT_TYPES = ['percent', 'amount', 'product', 'cheapest', 'priciest'] as const;
export const effectSchema = z.object({
  /** percent = sleva v %, amount = sleva v Kč, product = produkt zdarma, cheapest/priciest = nejlevnější/nejdražší položka zdarma */
  type: z.enum(EFFECT_TYPES),
  /** % (1–100) nebo Kč; u položek zdarma se nepoužívá */
  value: z.number().finite().min(0).max(1_000_000).default(0),
  productId: z.string().max(200).nullable().default(null),
  productName: text(200).default(''),
  /** Strop slevy v Kč („zdarma do 150 Kč“), null = bez stropu */
  maxValue: kc.nullable().default(null),
});
export type Effect = z.infer<typeof effectSchema>;

const checkEffect = (e: Effect, ctx: z.RefinementCtx, path: (string | number)[] = ['effect']) => {
  if (e.type === 'percent' && (e.value <= 0 || e.value > 100)) ctx.addIssue({ code: 'custom', path: [...path, 'value'], message: 'Sleva musí být 1–100 %' });
  if (e.type === 'amount' && e.value <= 0) ctx.addIssue({ code: 'custom', path: [...path, 'value'], message: 'Zadejte slevu v Kč' });
  if (e.type === 'product' && !e.productId) ctx.addIssue({ code: 'custom', path: [...path, 'productId'], message: 'Vyberte produkt zdarma' });
};

const checkSlots = (slots: { at: number }[], max: number, ctx: z.RefinementCtx, path: (string | number)[]) => {
  slots.forEach((s, i) => { if (s.at > max) ctx.addIssue({ code: 'custom', path: [...path, i, 'at'], message: `Pozice ${s.at} je mimo kartičku` }); });
  if (new Set(slots.map((s) => s.at)).size !== slots.length) ctx.addIssue({ code: 'custom', path, message: 'Na jedné pozici může být jen jedna výhoda' });
};

/** Políčko kartičky nebo mezikrok pravidla: co zákazník dostane právě na téhle pozici. */
export const slotSchema = z
  .object({ at: z.number().int().min(1).max(1000), effect: effectSchema, /** Prázdné = název se složí sám („5. kus: sleva 50 %“) */ name: text(80).default('') })
  .superRefine((s, ctx) => checkEffect(s.effect, ctx));
export type Slot = z.infer<typeof slotSchema>;

export const ruleSchema = z
  .object({
    id,
    name: text(80).min(1, 'Pojmenujte pravidlo'),
    active: z.boolean().default(true),
    /** Každý / jednou N-tý nákup */
    everyN: z.number().int().min(1).max(1000),
    /** true = každý N-tý, false = jen jednou */
    repeat: z.boolean().default(true),
    effect: effectSchema,
    /** Slevy na dřívějších pozicích stejného kola: „5. za polovic, 10. zdarma, pak znovu“ */
    steps: z.array(slotSchema).max(50).default([]),
    /** Na co se sleva vztahuje; prázdné = celý nákup */
    scope: z.object({ productIds, categories }).default({}),
    /** Co se počítá: účtenky, nebo kusy vybraných produktů */
    counts: z.object({ type: z.enum(['receipts', 'items']).default('receipts'), minAmount: kc.default(0), productIds, categories }).default({}),
    validFrom: isoDay.nullable().default(null),
    validTo: isoDay.nullable().default(null),
    /** 1 = pondělí … 7 = neděle; prázdné = každý den */
    days: z.array(z.number().int().min(1).max(7)).max(7).default([]),
    /** Hodiny HH:MM–HH:MM (happy hour); null = celý den */
    hours: z.object({ from: z.string().regex(/^\d{2}:\d{2}$/), to: z.string().regex(/^\d{2}:\d{2}$/) }).nullable().default(null),
    storeIds: z.array(z.string().max(120)).max(100).default([]),
    tierIds: z.array(id).max(10).default([]),
    /** Nižší číslo = vyšší priorita */
    priority: z.number().int().min(1).max(999).default(10),
    /** false = při kombinování se uplatní samostatně */
    stackable: z.boolean().default(true),
  })
  .superRefine((r, ctx) => {
    checkEffect(r.effect, ctx);
    checkSlots(r.steps, r.everyN - 1, ctx, ['steps']);
    if (r.validFrom && r.validTo && r.validFrom > r.validTo) ctx.addIssue({ code: 'custom', path: ['validTo'], message: 'Konec platnosti je před začátkem' });
    if (r.counts.type === 'items' && !r.counts.productIds.length && !r.counts.categories.length)
      ctx.addIssue({ code: 'custom', path: ['counts'], message: 'Vyberte produkty nebo kategorie, které se počítají' });
  });
export type Rule = z.infer<typeof ruleSchema>;

export const rewardSchema = z
  .object({
    id,
    name: text(80).min(1, 'Pojmenujte odměnu'),
    description: text(300).default(''),
    /** Cena v bodech, v razítkovém režimu v razítkách */
    cost: z.number().int().min(1).max(1_000_000),
    effect: effectSchema,
    active: z.boolean().default(true),
    image: assetId,
  })
  .superRefine((r, ctx) => checkEffect(r.effect, ctx));
export type Reward = z.infer<typeof rewardSchema>;

export const tierSchema = z.object({
  id,
  name: text(40).min(1),
  /** Kolik bodů celkem nasbírat (za celou dobu) */
  threshold: z.number().int().min(0).max(100_000_000),
  multiplier: z.number().min(1).max(10).default(1),
  /** Stálá sleva v % na celý nákup po celou dobu, co je zákazník v úrovni; 0 = žádná */
  discount: z.number().min(0).max(100).default(0),
  /** Vlastní vzhled karty v této úrovni */
  cardColor: color.nullable().default(null),
  cardColor2: color.nullable().default(null),
  cardImage: assetId,
});
export type Tier = z.infer<typeof tierSchema>;

/* ————— Vzhled ————— */

export const FONTS = ['hanken', 'corben', 'barlow', 'zilla', 'gloock', 'baloo', 'familjen'] as const;
export type FontId = (typeof FONTS)[number];
export const FONT_LABELS: Record<FontId, string> = {
  hanken: 'Hanken – čisté',
  corben: 'Corben – kulaté retro',
  barlow: 'Barlow – úzké, plakátové',
  zilla: 'Zilla – jako z razítka',
  gloock: 'Gloock – elegantní',
  baloo: 'Baloo – hravé',
  familjen: 'Familjen – moderní',
};

export const BLOCKS = ['hero', 'how', 'rewards', 'contact', 'faq'] as const;
export const BLOCK_LABELS: Record<(typeof BLOCKS)[number], string> = {
  hero: 'Úvod s kartou',
  how: 'Jak to funguje',
  rewards: 'Odměny a slevy',
  contact: 'Kontakty a otevírací doba',
  faq: 'Časté dotazy',
};

const url = z.union([z.literal(''), z.string().trim().max(300).url('Zadejte celou adresu včetně https://').refine((u) => /^https?:\/\//i.test(u), 'Adresa musí začínat https://')]).default('');

const background = z.object({
  type: z.enum(['color', 'gradient', 'image']).default('color'),
  color: color.default('#2242B8'),
  color2: color.default('#17308F'),
  angle: z.number().int().min(0).max(360).default(135),
  image: assetId,
});

export const STATUS_TEXT_DEFAULT = 'Aktuální stav bodů a odměn:';

/** Rozbor loga z nahrání: podle něj se pozná, jestli je logo na dané barvě vidět. */
export const logoInfoSchema = z.object({
  /** Barvy a jejich podíl plochy (0–1), od největší */
  colors: z.array(z.object({ c: color, n: z.number().min(0).max(1) })).max(8),
  /** Logo má vlastní neprůhledné pozadí */
  opaque: z.boolean().default(false),
  /** Barva pozadí: u neprůhledného současná, u vyříznutého ta odstraněná */
  bg: color.nullable().default(null),
  w: z.number().int().min(0).default(0),
  h: z.number().int().min(0).default(0),
});
export type LogoInfo = z.infer<typeof logoInfoSchema>;

export const designSchema = z.object({
  template: z.string().max(40).default('kavarna'),
  logo: assetId,
  logoInfo: logoInfoSchema.nullable().default(null),
  /** Čtvercová ikona (PWA, Wallet) */
  icon: assetId,
  cover: assetId,
  /** Široký pruh pro Wallet */
  strip: assetId,
  colors: z.object({ primary: color.default('#2242B8'), background: color.default('#F6F7F9'), text: color.default('#14161A'), surface: color.default('#FFFFFF') }).default({}),
  font: z.enum(FONTS).default('hanken'),
  card: z
    .object({
      bg: background.default({}),
      text: color.default('#FFFFFF'),
      accent: color.default('#FFD34E'),
      /** Tiskový vzor v pozadí karty */
      pattern: z.enum(PATTERNS).default('none'),
      showName: z.boolean().default(true),
      showBalance: z.boolean().default(true),
      showTier: z.boolean().default(true),
      showProgress: z.boolean().default(true),
      logoSize: z.number().min(0.5).max(2).default(1),
    })
    .default({}),
  texts: z
    .object({
      headline: text(90).default(''),
      welcome: text(600).default(''),
      how: text(1500).default(''),
      cta: text(40).default(''),
    })
    .default({}),
  /** Volitelné anglické texty; prázdné = použijí se české / výchozí */
  textsEn: z.object({ headline: text(90).default(''), welcome: text(600).default(''), how: text(1500).default(''), cta: text(40).default('') }).default({}),
  faq: z.array(z.object({ q: text(200).min(1), a: text(1000).min(1) })).max(20).default([]),
  contact: z
    .object({ phone: text(40).default(''), email: z.union([z.literal(''), z.string().trim().email('Neplatný e-mail').max(120)]).default(''), address: text(200).default(''), hours: text(500).default(''), web: url, instagram: url, facebook: url, tiktok: url })
    .default({}),
  blocks: z
    .array(z.object({ id: z.enum(BLOCKS), visible: z.boolean() }))
    .max(BLOCKS.length)
    .default(BLOCKS.map((b) => ({ id: b, visible: true })))
    // Chybějící bloky se doplní na konec, zdvojené zahodí.
    .transform((list) => {
      const seen = new Set<string>();
      const out = list.filter((b) => !seen.has(b.id) && seen.add(b.id));
      for (const b of BLOCKS) if (!seen.has(b)) out.push({ id: b, visible: true });
      return out;
    }),
  animations: z.object({ enabled: z.boolean().default(true), intensity: z.enum(['subtle', 'normal', 'rich']).default('normal') }).default({}),
  gallery: z
    .object({
      /** Vlastní pozadí; null = stejné jako karta */
      bg: background.nullable().default(null),
      text: color.default('#FFFFFF'),
      logoPosition: z.enum(['left', 'center', 'right']).default('left'),
      logoSize: z.number().min(0.5).max(2).default(1),
      title: text(40).default('Věrnostní karta'),
      footer: text(80).default(''),
      statusText: text(80).default(STATUS_TEXT_DEFAULT).transform((s) => s || STATUS_TEXT_DEFAULT),
      showName: z.boolean().default(true),
      showDate: z.boolean().default(false),
      code: z.enum(['ean', 'qr', 'both']).default('ean'),
    })
    .default({}),
  wallet: z
    .object({
      background: color.default('#2242B8'),
      foreground: color.default('#FFFFFF'),
      label: color.default('#FFD34E'),
      balanceLabel: text(20).default(''),
      tierLabel: text(20).default('Úroveň'),
      backText: text(2000).default(''),
    })
    .default({}),
});
export type Design = z.infer<typeof designSchema>;
export type Background = z.infer<typeof background>;

/* ————— Celý program ————— */

export const configSchema = z
  .object({
    name: text(60).min(1, 'Vyplňte název programu'),
    mode: z.enum(['points', 'stamps']).default('points'),
    points: z.object({ scope: z.object({ productIds, categories }).optional(), /** 1 bod za každých X Kč */ perCzk: z.number().min(0.1).max(100_000).default(10), minPurchase: kc.default(0) }).default({}),
    stamps: z
      .object({ /** Počet políček na kartě */ goal: z.number().int().min(2).max(50).default(10), /** Razítko za každý kus zboží, nebo za celý nákup */ per: z.enum(['receipt', 'item']).default('item'), productIds, categories, minPurchase: kc.default(0),
        /** Slevy přímo na políčkách. Pokladna je dá sama a po posledním políčku začne nová karta. Prázdné = razítka se mění za odměny */
        slots: z.array(slotSchema).max(50).default([]) })
      .default({}),
    /** 0 = body nepropadají */
    expiryMonths: z.number().int().min(0).max(120).default(0),
    welcome: z.object({ amount: z.number().int().min(0).max(100_000).default(0), when: z.enum(['first_purchase', 'verified']).default('first_purchase') }).default({}),
    /** Nepočítá se do bodů, razítek ani slev (tabák, poukazy, zálohy…) */
    excluded: z.object({ productIds, categories }).default({}),
    rules: z.array(ruleSchema).max(50).default([]),
    /** best = jen nejvýhodnější, priority = první podle priority, all = kombinovat */
    combine: z.enum(['best', 'priority', 'all']).default('best'),
    /** Automatická sleva a odměna za body na jedné účtence */
    combineWithRewards: z.boolean().default(false),
    /** Automatická sleva a ruční sleva pokladní na jedné účtence */
    combineWithManual: z.boolean().default(true),
    rewards: z.array(rewardSchema).max(50).default([]),
    tiers: z.array(tierSchema).max(10).default([]),
    lateAttachHours: z.number().int().min(0).max(720).default(24),
    /** Kolik bodů denně jde ručně upravit bez PINu vedoucího (součet za program), 0 = PIN vždy */
    adjustPinLimit: z.number().int().min(0).max(1_000_000).default(0),
    showReceipts: z.boolean().default(false),
    dynamicQr: z.boolean().default(false),
    birthday: z.object({ enabled: z.boolean().default(false), bonus: z.number().int().min(0).max(100_000).default(0) }).default({}),
    referral: z
      .object({ enabled: z.boolean().default(false), bonus: z.number().int().min(0).max(100_000).default(0), /** Nejmenší první nákup nového zákazníka v Kč */ minPurchase: kc.default(100), /** Kolik odměn měsíčně může dostat jeden doporučitel */ monthlyLimit: z.number().int().min(1).max(1000).default(5) })
      .default({}),
    reactivation: z.object({ enabled: z.boolean().default(false), days: z.number().int().min(14).max(720).default(60), message: text(500).default('') }).default({}),
    /** Dopis zákazníkům před propadnutím bodů (dní předem) */
    expiryNoticeDays: z.number().int().min(1).max(90).default(30),
    retentionMonths: z.number().int().min(12).max(120).default(36),
    /** Kolik bodů je 1 razítko při změně režimu */
    stampValue: z.number().min(0.01).max(100_000).default(10),
    terms: z
      .object({
        /** Prázdné = automatická šablona podle nastavení */
        custom: text(30_000).default(''),
        extra: text(5000).default(''),
        privacyExtra: text(5000).default(''),
        operator: z.object({ name: text(200).default(''), ico: text(20).default(''), address: text(300).default(''), email: z.union([z.literal(''), z.string().trim().email('Neplatný e-mail')]).default('') }).default({}),
      })
      .default({}),
    webhook: z.object({ url: z.union([z.literal(''), z.string().trim().max(500).url().refine((u) => u.startsWith('https://'), 'Webhook musí být https://')]).default('') }).default({}),
    design: designSchema.default({}),
  })
  .superRefine((c, ctx) => {
    for (const key of ['rules', 'rewards', 'tiers'] as const) {
      const ids = c[key].map((x) => x.id);
      if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: [key], message: 'Dvě položky mají stejné ID' });
    }
    checkSlots(c.stamps.slots, c.stamps.goal, ctx, ['stamps', 'slots']);
  });
export type ProgramConfig = z.infer<typeof configSchema>;

export const defaultConfig = (name: string): ProgramConfig => configSchema.parse({ name: name.trim().slice(0, 60) || 'Věrnostní program' });

/** Sloučí částečnou změnu do nastavení. Pole se nahrazují celá, objekty po klíčích. */
export function mergeConfig<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !base || typeof base !== 'object' || Array.isArray(base)) return (patch === undefined ? base : patch) as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = mergeConfig(out[k], v);
  }
  return out as T;
}

/* ————— Karta a transakce ————— */

export interface Lot {
  /** Den, kdy propadne (YYYY-MM-DD), nebo '' = bez expirace */
  exp: string;
  left: number;
}

export interface CardState {
  balance: number;
  /** Nasbíráno celkem (pro úrovně); odměny ho nesnižují */
  lifetime: number;
  unit: 'points' | 'stamps';
  /** Počet započítaných nákupů */
  purchases: number;
  /** Počítadla pravidel podle ID pravidla */
  counters: Record<string, number>;
  /** Pořadí, na kterém pravidlo naposledy dalo slevu (aby storno staršího nákupu neodemklo slevu podruhé) */
  granted: Record<string, number>;
  /** Razítka připsaná mimo nákup (bonus, ruční úprava): slevu z jejich políčka dostane zákazník při dalším nákupu */
  pending?: number;
  lots: Lot[];
}

export const emptyCardState = (unit: 'points' | 'stamps'): CardState => ({ balance: 0, lifetime: 0, unit, purchases: 0, counters: {}, granted: {}, lots: [] });

/** Vlastnosti dokladu uložené v `sale.loyalty`. */
export interface SaleLoyaltyDiscount {
  kind: 'rule' | 'reward';
  refId: string;
  name: string;
  amount: number;
  cost?: number;
  lines: { index: number; amount: number }[];
}
export interface SaleLoyalty {
  programId: string;
  /** Prázdné u karty načtené offline (dohledá se podle `code`) */
  cardId: string;
  code?: string;
  label: string;
  number?: string;
  unit: 'points' | 'stamps';
  discounts: SaleLoyaltyDiscount[];
  /** Součet věrnostních slev v Kč (je součástí `discountAmount`) */
  discountTotal: number;
  /** Odhad pokladny pro účtenku; skutečný stav zapisuje server do karty */
  earned: number;
  spent: number;
  balanceAfter: number | null;
  /** Pravidla, která pokladní odebrala, s důvodem */
  removed?: { ruleId: string; reason: string }[];
  /** Karta přiřazená až po zaplacení */
  late?: boolean;
  /** Karta bez potvrzeného e-mailu: slevu pokladna zadržela, nebo ji obsluha výslovně povolila */
  unverified?: 'held' | 'accepted';
}

export const saleLoyaltySchema = z.object({
  programId: id,
  cardId: z.string().max(60).regex(/^[A-Za-z0-9_-]*$/),
  code: z.string().max(80).optional(),
  label: z.string().max(120),
  number: z.string().max(20).optional(),
  unit: z.enum(['points', 'stamps']),
  discounts: z
    .array(
      z.object({
        kind: z.enum(['rule', 'reward']),
        refId: id,
        name: z.string().max(80),
        amount: z.number().finite().min(0),
        cost: z.number().int().min(0).optional(),
        lines: z.array(z.object({ index: z.number().int().min(0).max(500), amount: z.number().finite().min(0) })).max(500),
      })
    )
    .max(60),
  discountTotal: z.number().finite().min(0),
  earned: z.number().int(),
  spent: z.number().int().min(0),
  balanceAfter: z.number().int().nullable(),
  removed: z.array(z.object({ ruleId: id, reason: z.string().max(200) })).max(50).optional(),
  late: z.boolean().optional(),
  unverified: z.enum(['held', 'accepted']).optional(),
});

export { unitLabel, formatBalance } from './units';
