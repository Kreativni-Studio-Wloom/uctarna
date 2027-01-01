import { receiptHtml } from './receiptHtml';
import type { Sale, Store } from '@/types';
const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
export const missing = () =>
  new Response('Účtenka není dostupná nebo platnost odkazu vypršela.', { status: 404, headers });
export const receiptResponse = (sale: Sale, store: Store) => new Response(receiptHtml(sale, store), { headers });
