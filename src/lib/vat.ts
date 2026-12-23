// DPH: plátce / neplátce, sazby produktů a rekapitulace DPH na dokladu.
// Čisté funkce bez Firebase (tests/vat.test.ts).
//
// Pravidla:
// - Prodejna je plátce DPH jen při `store.vatPayer === true`. Chybí = neplátce, tedy všechny
//   dosavadní účty a prodejny se chovají přesně jako dřív („Neplátce DPH“ na dokladu).
// - Ceny produktů se zadávají VČETNĚ DPH (maloobchod, B2C). DPH se počítá „shora“
//   (§ 37 odst. 2 ZDPH): daň = cena s daní × sazba / (100 + sazba), zaokrouhleno na haléře.
// - Sazba se při přidání do košíku zmrazí do položky (`CartItem.vatRate`), stejně jako nákupní
//   cena. Pozdější změna sazby u produktu ani vypnutí plátcovství vystavené doklady nemění.
// - Doklad je daňový, právě když aspoň jedna jeho položka nese `vatRate` (číslo, i 0).
//   Doklady bez sazeb (všechny staré) se tisknou jako „Neplátce DPH“.
// - Sleva na celý doklad se rozpočítá na sazby poměrně podle ceny; spropitné není úplatou
//   za plnění, do rekapitulace DPH se nepočítá.

import type { CartItem, Product, Store } from '@/types';

/** Sazby DPH v ČR od 1. 1. 2024. 0 = plnění osvobozené od daně / bez DPH. */
export const VAT_RATES = [21, 12, 0] as const;
export type VatRate = (typeof VAT_RATES)[number];

export const DEFAULT_VAT_RATE: VatRate = 21;

export const VAT_RATE_LABELS: Record<VatRate, string> = {
  21: '21 % – základní',
  12: '12 % – snížená',
  0: '0 % – osvobozeno',
};

/** Hranice zjednodušeného daňového dokladu (§ 30 ZDPH). */
export const SIMPLIFIED_TAX_DOC_LIMIT = 10_000;

/** DIČ: CZ + 8–10 číslic. */
export const RE_DIC = /^CZ\d{8,10}$/;

export const normalizeDic = (value: string | null | undefined) =>
  (value ?? '').replace(/\s+/g, '').toUpperCase();

export function isValidVatRate(value: unknown): value is VatRate {
  return typeof value === 'number' && (VAT_RATES as readonly number[]).includes(value);
}

type VatStore = Pick<Store, 'vatPayer' | 'defaultVatRate'> | null | undefined;

export function isVatPayer(store: VatStore): boolean {
  return store?.vatPayer === true;
}

export function storeDefaultVatRate(store: VatStore): VatRate {
  return isValidVatRate(store?.defaultVatRate) ? store!.defaultVatRate! : DEFAULT_VAT_RATE;
}

/** Sazba produktu; bez vlastní sazby výchozí sazba prodejny. */
export function productVatRate(product: Pick<Product, 'vatRate'> | null | undefined, store: VatStore): VatRate {
  return isValidVatRate(product?.vatRate) ? product!.vatRate! : storeDefaultVatRate(store);
}

/** Pole sazby pro novou položku košíku: u plátce `{ vatRate }`, u neplátce nic (položka jako dřív). */
export function cartItemVatFields(product: Pick<Product, 'vatRate'>, store: VatStore): { vatRate?: VatRate } {
  return isVatPayer(store) ? { vatRate: productVatRate(product, store) } : {};
}

/**
 * Položky dokladu podle nastavení prodejny v okamžiku placení. Plátce: každá položka má sazbu
 * (chybí-li, např. u košíku odloženého před zapnutím plátcovství, doplní se sazba produktu
 * nebo výchozí). Neplátce: sazby se odstraní. Nic se nemění = vrací tentýž objekt.
 */
export function applySaleVat(
  items: CartItem[],
  store: VatStore,
  productRates?: Map<string, VatRate | undefined>
): CartItem[] {
  const payer = isVatPayer(store);
  let changed = false;
  const next = items.map((item) => {
    if (payer) {
      if (isValidVatRate(item.vatRate)) return item;
      changed = true;
      const fromProduct = productRates?.get(item.productId);
      return { ...item, vatRate: isValidVatRate(fromProduct) ? fromProduct : storeDefaultVatRate(store) };
    }
    if (!('vatRate' in item)) return item;
    changed = true;
    const rest = { ...item };
    delete rest.vatRate;
    return rest;
  });
  return changed ? next : items;
}

/** Doklad vystavil plátce DPH (aspoň jedna položka nese sazbu). */
export function isVatSale(sale: { items?: Pick<CartItem, 'vatRate'>[] } | null | undefined): boolean {
  return Array.isArray(sale?.items) && sale!.items.some((item) => typeof item?.vatRate === 'number');
}

export interface VatRow {
  rate: number;
  /** Základ daně v Kč */
  base: number;
  /** DPH v Kč */
  vat: number;
  /** Cena včetně DPH v Kč */
  gross: number;
}

export interface VatBreakdown {
  rows: VatRow[];
  base: number;
  vat: number;
  gross: number;
}

const toHal = (kc: number) => Math.round(kc * 100);
const fromHal = (h: number) => h / 100;

/** DPH z ceny včetně daně (v haléřích). */
const vatFromGrossHal = (grossHal: number, rate: number) =>
  rate > 0 ? Math.round((grossHal * rate) / (100 + rate)) : 0;

type VatSaleLike = {
  items?: Pick<CartItem, 'price' | 'quantity' | 'vatRate'>[];
  discountAmount?: number | null;
  /** Věrnostní slevy mají rozpis na řádky dokladu, takže patří přesně k sazbě své položky. */
  loyalty?: { discounts?: { lines: { index: number; amount: number }[] }[] } | null;
};

/**
 * Rekapitulace DPH dokladu v Kč (položky jsou vždy v Kč, i u platby v EUR). Položka bez sazby
 * se u daňového dokladu počítá výchozí sazbou 21 %. Řádky seřazené od nejvyšší sazby.
 */
export function computeVatBreakdown(sale: VatSaleLike): VatBreakdown {
  const groups = new Map<number, number>();
  for (const item of sale.items ?? []) {
    const rate = isValidVatRate(item.vatRate) ? item.vatRate : DEFAULT_VAT_RATE;
    const gross = toHal((Number(item.price) || 0) * (Number(item.quantity) || 0));
    groups.set(rate, (groups.get(rate) ?? 0) + gross);
  }

  const rates = Array.from(groups.keys()).sort((a, b) => b - a);
  const sum = () => rates.reduce((s, r) => s + groups.get(r)!, 0);
  // U storna je sleva záporná stejně jako položky; zůstává tak zrcadlem původního dokladu.
  let discount = toHal(Number(sale.discountAmount) || 0);
  for (const d of sale.loyalty?.discounts ?? []) {
    for (const l of d.lines) {
      const item = sale.items?.[l.index];
      if (!item) continue;
      const rate = isValidVatRate(item.vatRate) ? item.vatRate : DEFAULT_VAT_RATE;
      groups.set(rate, (groups.get(rate) ?? 0) - toHal(l.amount));
      discount -= toHal(l.amount);
    }
  }

  // Poměrné rozpočítání slevy; zbytek po zaokrouhlení dostane skupina s největší částkou.
  const after = new Map<number, number>();
  const subtotal = sum();
  if (discount !== 0 && subtotal !== 0) {
    let allocated = 0;
    let largest = rates[0];
    for (const r of rates) {
      const share = Math.round((discount * groups.get(r)!) / subtotal);
      after.set(r, groups.get(r)! - share);
      allocated += share;
      if (Math.abs(groups.get(r)!) > Math.abs(groups.get(largest)!)) largest = r;
    }
    after.set(largest, after.get(largest)! - (discount - allocated));
  } else {
    rates.forEach((r) => after.set(r, groups.get(r)!));
  }

  const rows: VatRow[] = rates.map((rate) => {
    const grossHal = after.get(rate)!;
    const vatHal = vatFromGrossHal(grossHal, rate);
    return { rate, base: fromHal(grossHal - vatHal), vat: fromHal(vatHal), gross: fromHal(grossHal) };
  });
  const sumHal = (pick: (r: VatRow) => number) => rows.reduce((s, r) => s + toHal(pick(r)), 0);
  return {
    rows,
    base: fromHal(sumHal((r) => r.base)),
    vat: fromHal(sumHal((r) => r.vat)),
    gross: fromHal(sumHal((r) => r.gross)),
  };
}

/** Součet rekapitulací (reporty za den / období). */
export function sumVatBreakdowns(list: VatBreakdown[]): VatBreakdown {
  const map = new Map<number, { base: number; vat: number; gross: number }>();
  for (const b of list) {
    for (const row of b.rows) {
      const acc = map.get(row.rate) ?? { base: 0, vat: 0, gross: 0 };
      acc.base += toHal(row.base);
      acc.vat += toHal(row.vat);
      acc.gross += toHal(row.gross);
      map.set(row.rate, acc);
    }
  }
  const rows = Array.from(map.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([rate, a]) => ({ rate, base: fromHal(a.base), vat: fromHal(a.vat), gross: fromHal(a.gross) }));
  const total = (k: 'base' | 'vat' | 'gross') => fromHal(rows.reduce((s, r) => s + toHal(r[k]), 0));
  return { rows, base: total('base'), vat: total('vat'), gross: total('gross') };
}

/** Titulek daňového dokladu podle částky. */
export function taxDocumentTitle(gross: number): string {
  return Math.abs(gross) <= SIMPLIFIED_TAX_DOC_LIMIT ? 'Zjednodušený daňový doklad' : 'Daňový doklad';
}

/** „1 234,50“ – vždy 2 desetinná místa, mezera jako oddělovač tisíců (bez NBSP, kvůli tiskárnám). */
export function formatVatAmount(kc: number): string {
  const hal = Math.round(Math.abs(kc) * 100);
  const int = Math.floor(hal / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const dec = String(hal % 100).padStart(2, '0');
  return `${kc < 0 && hal > 0 ? '-' : ''}${int},${dec}`;
}

export const formatVatRate = (rate: number) => `${rate} %`;
