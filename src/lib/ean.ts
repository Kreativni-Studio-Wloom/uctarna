/**
 * EAN / čárové kódy produktů.
 *
 * Produkt může mít volitelně EAN (EAN-8, EAN-13, UPC-A, GTIN-14) nebo vlastní
 * interní kód (Code 128). Pro vyhledávání se kód převádí na klíč, aby se
 * stejné zboží našlo, ať ho čtečka přečte jako UPC-A (12 číslic) nebo EAN-13
 * s úvodní nulou.
 */

const GTIN_LENGTHS = new Set([8, 12, 13, 14]);
const MAX_CODE_LENGTH = 48;

/** Ořízne mezery a pomlčky; vrátí '' pro prázdný vstup. */
export function cleanBarcode(raw: string | null | undefined): string {
  if (!raw) return '';
  return String(raw).replace(/[\s-]+/g, '').slice(0, MAX_CODE_LENGTH);
}

/** Kontrolní číslice GTIN (EAN-8/12/13/14) sedí. */
export function hasValidGtinChecksum(code: string): boolean {
  if (!/^\d+$/.test(code) || !GTIN_LENGTHS.has(code.length)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop()!;
  let sum = 0;
  // Zprava: váhy 3, 1, 3, 1 …
  for (let i = digits.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) {
    sum += digits[i] * w;
  }
  return (10 - (sum % 10)) % 10 === check;
}

/** Klíč pro porovnání kódů: GTIN doplněný nulami na 14 číslic, jinak kód velkými písmeny. */
export function barcodeKey(raw: string | null | undefined): string {
  const code = cleanBarcode(raw);
  if (!code) return '';
  if (/^\d+$/.test(code) && GTIN_LENGTHS.has(code.length)) return code.padStart(14, '0');
  return code.toUpperCase();
}

export type BarcodeValidation =
  | { ok: true; value: string }
  | { ok: false; error: string };

/**
 * Ověří kód zadaný k produktu. Prázdný = bez EAN (ok, value '').
 * Číselný kód délky EAN musí mít platnou kontrolní číslici; jiné kódy
 * (interní, Code 128) se přijmou, pokud obsahují jen písmena, číslice a . _ / +.
 */
export function validateProductBarcode(raw: string | null | undefined): BarcodeValidation {
  const value = cleanBarcode(raw);
  if (!value) return { ok: true, value: '' };
  if (!/^[0-9A-Za-z._/+]+$/.test(value)) {
    return { ok: false, error: 'Kód smí obsahovat jen číslice a písmena.' };
  }
  if (/^\d+$/.test(value) && GTIN_LENGTHS.has(value.length) && !hasValidGtinChecksum(value)) {
    return { ok: false, error: 'Neplatný EAN – nesedí kontrolní číslice.' };
  }
  if (value.length < 3) return { ok: false, error: 'Kód je příliš krátký.' };
  return { ok: true, value };
}

/** Mapa klíč kódu → produkt (první produkt vyhrává). */
export function buildBarcodeIndex<T extends { ean?: string }>(products: T[]): Map<string, T> {
  const index = new Map<string, T>();
  for (const p of products) {
    const key = barcodeKey(p.ean);
    if (key && !index.has(key)) index.set(key, p);
  }
  return index;
}
