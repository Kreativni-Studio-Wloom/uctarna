import type { Sale } from '@/types';
import { receiptEan } from './receiptCode';
import { toDateLoose } from './eetUi';

const day = new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague' });
const normalize = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const methods = { cash: 'hotově hotovost cash', card: 'kartou karta card sumup', qr: 'qr platbou převod spayd' };

export function receiptMatcher(query: string, cards: string[] = []) {
  const terms = normalize(query.trim()).split(/\s+/);
  const hits = new Set(cards);
  return (sale: Sale & { variableSymbol?: string; customerEmail?: string }) => {
    const created = toDateLoose(sale.createdAt);
    const date = created && day.format(created);
    const text = normalize([
      sale.id, sale.documentId, sale.receiptNo, sale.variableSymbol, receiptEan(sale.documentId),
      sale.sumUpData?.sumUpTxCode, sale.sumUpData?.foreignTxId, sale.customerName, sale.customerEmail,
      sale.loyalty?.label, sale.loyalty?.number, methods[sale.paymentMethod], sale.currency || 'CZK',
      sale.totalAmount, sale.totalAmount.toFixed(2).replace('.', ','), date?.replace(/\s/g, ''),
      sale.isRefund && 'vratka', (sale.storno || sale.stornoOf) && 'storno',
      ...sale.items.map(i => i.productName),
    ].filter(x => x !== false).join(' '));
    return terms.every(term => text.includes(term) || (term.includes('@') && hits.has(sale.loyalty?.cardId ?? '')));
  };
}
