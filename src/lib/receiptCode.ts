import { ean13CheckDigit, ean13Modules } from './loyalty/codes';
export const receiptBars = ean13Modules;
// Interní EAN-13. Sedm znaků base36 se vejde do 11 číslic.
// Prefix lze vyhledat i u starších dokladů přes index documentId.
export function receiptEan(id?: string) {
  if (!id || !/^[a-z0-9]{7,}$/.test(id)) return '';
  const body = '2' + parseInt(id.slice(0, 7), 36).toString().padStart(11, '0');
  return body + ean13CheckDigit(body);
}

export function receiptPrefix(code: string) {
  if (!/^2\d{12}$/.test(code)) return null;
  const prefix = Number(code.slice(1, 12)).toString(36).padStart(7, '0');
  return receiptEan(prefix) === code ? prefix : null;
}
