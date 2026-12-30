import Papa from 'papaparse';
import { barcodeKey, validateProductBarcode } from './ean';
import type { Product } from '@/types';

export const limit = 500;
export const emptyRow = {
  name: '',
  price: '',
  cost: '',
  category: '',
  ean: '',
  vatRate: '',
  uncertain: false,
};
export type Draft = typeof emptyRow;
const headers = {
  name: [
    'nazev',
    'nazevproduktu',
    'nazevzbozi',
    'produkt',
    'polozka',
    'zbozi',
    'name',
    'product',
    'productname',
    'item',
  ],
  price: ['cena', 'prodejnicena', 'cenasdph', 'prodejnicenasdph', 'price', 'unitprice', 'mjcena', 'cenazaks'],
  cost: ['naklady', 'naklad', 'nakupnicena', 'porizovacicena', 'cost', 'purchaseprice'],
  category: ['kategorie', 'category', 'skupina'],
  ean: ['ean', 'ean13', 'barcode', 'carovykod', 'gtin'],
  vatRate: ['dph', 'sazbadph', 'vat', 'vatrate'],
};
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/(kc|czk)$/, '');

export function tableRows(table: string[][]): Draft[] {
  const rows = table.filter((row) => row.some((s) => s.trim()));
  const start = rows.findIndex(
    (row) =>
      row.some((s) => headers.name.includes(normalize(s))) &&
      row.some(
        (s) =>
          headers.price.includes(normalize(s)) ||
          headers.cost.includes(normalize(s)) ||
          headers.ean.includes(normalize(s)),
      ),
  );
  if (start < 0) {
    if (rows.some((row) => row.length > 3))
      throw Error('Přidejte záhlaví sloupců (Název, Cena, Náklady, Kategorie, EAN, DPH).');
    return rows.map(([name, price = '', cost = '']) => ({ ...emptyRow, name, price, cost, uncertain: true }));
  }
  const columns = rows[start].map(normalize);
  const fields = Object.keys(headers) as (keyof typeof headers)[];
  const indices = fields.map((key) => columns.findIndex((s) => headers[key].includes(s)));
  return rows.slice(start + 1).map((row) => {
    if (row.length > columns.length)
      throw Error('Řádek má více sloupců než záhlaví. Pro desetinnou čárku použijte středník mezi sloupci.');
    const draft = { ...emptyRow };
    fields.forEach((key, i) => {
      draft[key] = row[indices[i]]?.trim() ?? '';
    });
    draft.vatRate = draft.vatRate.replace(/\s*%$/, '');
    return draft;
  });
}

export function parseText(text: string, csv: boolean): Draft[] {
  const first = text.trim().split(/[\r\n]/)[0];
  const delimiter = ['\t', ';', '|'].find((d) => first.includes(d)) || (csv ? ',' : '');
  if (delimiter) {
    const parsed = Papa.parse<string[]>(text.trim(), { delimiter, skipEmptyLines: 'greedy' });
    if (parsed.errors.length) throw Error('Zkontrolujte uvozovky v CSV.');
    return tableRows(parsed.data);
  }
  return text
    .trim()
    .split(/\r?\n/)
    .filter((s) => s.trim())
    .map((line) => {
      const match = line
        .trim()
        .match(
          /^(.+?)(?:\s+(?:[-–—]\s+|:\s*)?|:\s*)(\d+(?:[ ,.\u00a0]\d{3})*(?:[.,]\d{1,2}|,-)?\s*(?:Kč|CZK)?)$/i,
        );
      return { ...emptyRow, name: match?.[1] ?? line, price: match?.[2] ?? '', uncertain: !match };
    });
}

function money(s: string) {
  const value = s
    .trim()
    .replace(/\s*(Kč|CZK)$/i, '')
    .replace(/,-$/, '');
  if (!/^(?:\d+|\d{1,3}(?:\s\d{3})+)(?:[,.]\d{1,2})?$/.test(value)) return NaN;
  const n = Number(value.replace(/\s/g, '').replace(',', '.'));
  return n <= 999999999 ? n : NaN;
}

export function review(rows: Draft[], existing: Pick<Product, 'name' | 'ean'>[], vat: boolean) {
  const names = new Set(existing.map((p) => p.name.trim().toLowerCase()));
  const codes = new Set(existing.map((p) => barcodeKey(p.ean)));
  return rows.map((row) => {
    const name = row.name.trim(),
      price = money(row.price),
      cost = money(row.cost.trim() || '0');
    const code = validateProductBarcode(row.ean);
    const key = barcodeKey(row.ean);
    const error = !name
      ? 'Doplňte název.'
      : !(price > 0)
        ? 'Zadejte kladnou cenu v Kč.'
        : !(cost >= 0)
          ? 'Opravte náklady.'
          : vat && !['', '0', '12', '21'].includes(row.vatRate)
            ? 'Opravte DPH.'
            : row.ean.replace(/[\s-]/g, '').length > 48
              ? 'Příliš dlouhý kód.'
              : !code.ok
                ? code.error
                : key && codes.has(key)
                  ? 'Duplicitní EAN.'
                  : names.has(name.toLowerCase())
                    ? 'Název už je v katalogu nebo v náhledu.'
                    : '';
    names.add(name.toLowerCase());
    codes.add(key);
    return {
      error,
      product: {
        name,
        price,
        cost,
        ...(key && code.ok ? { ean: code.value } : {}),
        ...(row.category.trim() ? { category: row.category.trim() } : {}),
        ...(vat && row.vatRate ? { vatRate: Number(row.vatRate) as 0 | 12 | 21 } : {}),
      },
    };
  });
}
