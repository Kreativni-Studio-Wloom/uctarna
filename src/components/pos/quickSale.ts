// Rychlý prodej libovolné částky přes číselnou klávesnici v POS.
// Čisté funkce bez Firebase (tests/quickSale.test.ts).
//
// Pravidla:
// - Položka z rychlého prodeje je standardní `CartItem`, takže funguje s košíkem,
//   odloženými nákupy, slevami, věrnostními kartami, checkoutem (hotovost/EUR/karta/SumUp/QR),
//   EET 2.0, tiskem účtenek i PDF doklady.
// - `productId` má prefix `quick-sale-` (platné Firestore ID bez lomítek a bez `__...__`),
//   podle kterého checkout a mazání dokladů přeskočí aktualizaci `soldCount` v katalogu.
// - U plátce DPH se zvolená sazba DPH (21 / 12 / 0 %) uloží přímo do `CartItem.vatRate`;
//   u neplátce zůstane pole vynechané, aby doklad zůstal „Neplátce DPH“.

import type { CartItem, Store } from '@/types';
import {
  computeVatBreakdown,
  isValidVatRate,
  isVatPayer,
  storeDefaultVatRate,
  type VatRate,
} from '@/lib/vat';

import { QUICK_SALE_PRODUCT_ID_PREFIX, isQuickSaleProductId } from '@/lib/quickSaleId';
export { QUICK_SALE_PRODUCT_ID_PREFIX, isQuickSaleProductId };
export const QUICK_SALE_DEFAULT_NAME = 'Rychlý prodej';
export const QUICK_SALE_MAX_INTEGER_DIGITS = 6;
export const QUICK_SALE_MAX_AMOUNT = 999_999.99;
export const QUICK_SALE_MAX_LABEL_LENGTH = 80;

export type KeypadKey =
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '00'
  | ','
  | '.'
  | 'backspace'
  | 'clear';

export type QuickSaleVatStore = Pick<Store, 'vatPayer' | 'defaultVatRate'> | null | undefined;

export function isQuickSaleItem(item: Pick<CartItem, 'productId'> | null | undefined): boolean {
  return isQuickSaleProductId(item?.productId);
}

/** Vrátí jen katalogové položky (vynechá volné částky bez dokumentu v kolekci `products`). */
export function filterCatalogCartItems<T extends Pick<CartItem, 'productId'>>(items: readonly T[]): T[] {
  return items.filter((item) => !isQuickSaleItem(item));
}

/** Zaokrouhlení na haléře bez chyb plovoucí řádové čárky. */
export function roundCzk(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  const rounded = Math.round((amount + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Formátování částky v Kč pro POS: celá čísla bez haléřů (`1 250 Kč`),
 * desetinné částky vždy se 2 místy a českou čárkou (`1 250,50 Kč`).
 */
export function formatPosCzk(amount: number): string {
  const rounded = roundCzk(amount);
  const absHal = Math.round(Math.abs(rounded) * 100);
  const intPart = Math.floor(absHal / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const decPart = absHal % 100;
  const sign = rounded < 0 && absHal > 0 ? '-' : '';
  if (decPart === 0) {
    return `${sign}${intPart} Kč`;
  }
  return `${sign}${intPart},${String(decPart).padStart(2, '0')} Kč`;
}

/** Normalizuje textový vstup (např. z klávesnice nebo schránky) na formát číselníku s čárkou. */
export function normalizeKeypadInput(raw: string): string {
  const cleaned = raw.replace(/\s+/g, '').replace(/\./g, ',').replace(/[^0-9,]/g, '');
  if (!cleaned) return '';

  const commaIndex = cleaned.indexOf(',');
  const hasComma = commaIndex !== -1;
  let intPart = hasComma ? cleaned.slice(0, commaIndex) : cleaned;
  let decPart = hasComma ? cleaned.slice(commaIndex + 1).replace(/,/g, '') : '';

  intPart = intPart.replace(/^0+(?=\d)/, '');
  if (!intPart && hasComma) intPart = '0';
  if (intPart.length > QUICK_SALE_MAX_INTEGER_DIGITS) {
    intPart = intPart.slice(0, QUICK_SALE_MAX_INTEGER_DIGITS);
  }
  if (decPart.length > 2) {
    decPart = decPart.slice(0, 2);
  }

  return hasComma ? `${intPart},${decPart}` : intPart;
}

/** Zpracuje stisk klávesy na číselné klávesnici pokladny. */
export function applyKeypadKey(current: string, key: KeypadKey): string {
  if (key === 'clear') return '';
  if (key === 'backspace') {
    return current.length > 0 ? current.slice(0, -1) : '';
  }

  const normalized = normalizeKeypadInput(current);
  const commaIndex = normalized.indexOf(',');
  const hasComma = commaIndex !== -1;

  if (key === ',' || key === '.') {
    if (hasComma) return normalized;
    return normalized === '' ? '0,' : `${normalized},`;
  }

  if (key === '00') {
    if (hasComma) {
      const decLen = normalized.length - commaIndex - 1;
      if (decLen >= 2) return normalized;
      return decLen === 1 ? `${normalized}0` : `${normalized}00`;
    }
    if (normalized === '' || normalized === '0') return '0';
    const remaining = QUICK_SALE_MAX_INTEGER_DIGITS - normalized.length;
    if (remaining <= 0) return normalized;
    return remaining === 1 ? `${normalized}0` : `${normalized}00`;
  }

  // Jednotlivá číslice 0–9
  if (hasComma) {
    const decLen = normalized.length - commaIndex - 1;
    if (decLen >= 2) return normalized;
    return `${normalized}${key}`;
  }

  if (normalized === '0') {
    return key === '0' ? '0' : key;
  }

  if (normalized.length >= QUICK_SALE_MAX_INTEGER_DIGITS) {
    return normalized;
  }

  return `${normalized}${key}`;
}

/** Převede vstup klávesnice na kladnou částku v Kč (zaokrouhlenou na haléře), nebo `null`. */
export function parseQuickSaleAmount(input: string): number | null {
  const normalized = normalizeKeypadInput(input);
  if (!normalized || normalized === '0' || normalized === '0,' || normalized === '0,0' || normalized === '0,00') {
    return null;
  }
  const numeric = Number(normalized.replace(',', '.'));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const rounded = roundCzk(numeric);
  if (rounded <= 0 || rounded > QUICK_SALE_MAX_AMOUNT) return null;
  return rounded;
}

/** Zformátuje rozepsaný vstup pro velký displej klávesnice (oddělovač tisíců, zachová čárku). */
export function formatKeypadDisplay(input: string): string {
  const normalized = normalizeKeypadInput(input);
  if (!normalized) return '0';
  const commaIndex = normalized.indexOf(',');
  const hasComma = commaIndex !== -1;
  const intRaw = hasComma ? normalized.slice(0, commaIndex) : normalized;
  const decRaw = hasComma ? normalized.slice(commaIndex + 1) : '';
  const intFormatted = (intRaw || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return hasComma ? `${intFormatted},${decRaw}` : intFormatted;
}

/** Náhled rozpisu DPH pro zadanou částku vč. DPH (stejný výpočet shora jako na dokladu). */
export function computeQuickSaleVatPreview(
  amount: number,
  vatRate: VatRate
): { gross: number; base: number; vat: number } {
  const breakdown = computeVatBreakdown({
    items: [{ price: roundCzk(amount), quantity: 1, vatRate }],
  });
  return {
    gross: breakdown.gross,
    base: breakdown.base,
    vat: breakdown.vat,
  };
}

function generateQuickId(prefix: string): string {
  return prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

export interface BuildQuickSaleItemParams {
  amount: number;
  label?: string;
  vatRate?: VatRate;
  store?: QuickSaleVatStore;
  isReturn?: boolean;
  itemId?: string;
  productId?: string;
}

/** Vytvoří položku košíku pro rychlý prodej libovolné částky. */
export function buildQuickSaleCartItem(params: BuildQuickSaleItemParams): CartItem {
  const price = roundCzk(params.amount);
  if (!Number.isFinite(price) || price <= 0 || price > QUICK_SALE_MAX_AMOUNT) {
    throw new Error('Neplatná částka rychlého prodeje');
  }

  const trimmedLabel = (params.label ?? '').trim().slice(0, QUICK_SALE_MAX_LABEL_LENGTH);
  const productName = trimmedLabel || QUICK_SALE_DEFAULT_NAME;
  const itemId = params.itemId || generateQuickId('itm_');
  const productId = params.productId || generateQuickId(QUICK_SALE_PRODUCT_ID_PREFIX);
  const vatFields: { vatRate?: VatRate } = isVatPayer(params.store)
    ? {
        vatRate: isValidVatRate(params.vatRate)
          ? params.vatRate
          : storeDefaultVatRate(params.store),
      }
    : {};

  return {
    itemId,
    productId,
    productName,
    price,
    quantity: params.isReturn ? -1 : 1,
    cost: null,
    parentItemId: null,
    ...vatFields,
  };
}

/**
 * Přidá položku rychlého prodeje do košíku.
 * Shodná položka (stejný název, cena, sazba DPH i znaménko prodej/vratka) zvýší množství;
 * jiná cena, popis nebo sazba DPH vytvoří samostatný řádek.
 */
export function addQuickSaleItemToCart(prevCart: CartItem[], newItem: CartItem): CartItem[] {
  const sameSign = (a: number, b: number) => (a < 0) === (b < 0);
  const matchIndex = prevCart.findIndex(
    (item) =>
      !item.parentItemId &&
      isQuickSaleItem(item) &&
      item.productName === newItem.productName &&
      item.price === newItem.price &&
      item.vatRate === newItem.vatRate &&
      sameSign(item.quantity, newItem.quantity)
  );

  if (matchIndex === -1) {
    return [...prevCart, newItem];
  }

  return prevCart.map((item, idx) =>
    idx === matchIndex
      ? { ...item, quantity: item.quantity + newItem.quantity }
      : item
  );
}
