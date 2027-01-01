import { receiptEetInfo, toDateLoose } from '@/lib/eetUi';
import { computeVatBreakdown, isVatSale, taxDocumentTitle } from '@/lib/vat';
import { TEST_RECEIPT_WATERMARK } from './testSales';
import { loyaltyReceiptLines, saleDiscountRows } from '@/lib/saleDiscounts';
import { receiptEan, receiptBars } from '@/lib/receiptCode';
import type { Sale, Store } from '@/types';

const esc = (value: unknown) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const row = (label: unknown, value: unknown) => `<div><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
const money = (n: number, currency = 'CZK') => Number(n).toLocaleString('cs-CZ', { style: 'currency', currency });
export function receiptHtml(sale: Sale, store: Partial<Store>, roll = false) {
  const eet = receiptEetInfo(sale, store);
  const vat = isVatSale(sale) ? computeVatBreakdown(sale) : null;
  const ean = receiptEan(sale.documentId);
  const date = toDateLoose(sale.createdAt)?.toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' });
  const dic = eet.dic || store.dic;
  const currency = sale.currency === 'EUR' ? 'EUR' : 'CZK';
  return (
    `<!doctype html><html lang="cs"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Účtenka</title>
 <style>*{box-sizing:border-box}body{margin:0;padding:20px 10px;background:#eff3f3;color:#172e32;font:15px/1.5 system-ui;font-variant-numeric:tabular-nums}main{max-width:460px;margin:auto;background:white;border-radius:18px;padding:clamp(16px,5vw,32px);overflow-wrap:anywhere}header,footer{text-align:center}h1{font-size:21px;margin:0}small,footer,header{color:#53676b}h1,strong{color:#152f33}section{border-top:1px solid #dfe7e7;margin-top:18px;padding-top:12px}div{display:flex;justify-content:space-between;gap:12px;margin:6px 0}b{font-weight:550;text-align:right}strong div{font-size:21px;color:#10665c}svg{display:block;width:100%;max-width:320px;margin:22px auto 0}table{width:100%;font-size:13px;text-align:right}td:first-child,th:first-child{text-align:left}@media print{body,main{background:white;padding:0}div,footer,tr{break-inside:avoid}}${roll ? `html{overflow:hidden}body,main{background:white;padding:0;border-radius:0}body{font-size:14px;line-height:1.35}main{padding:6px 2px}div{gap:6px;margin:4px 0}section{margin-top:10px;padding-top:7px;border-color:#555}body *{color:black!important}table{font-size:11px;table-layout:fixed}td:first-child,th:first-child{width:15%}b{flex-shrink:0;max-width:60%}svg{width:238px;height:70px;margin-top:12px}` : ''}</style>
 <main><header>${sale.isTest ? '<h1>'+TEST_RECEIPT_WATERMARK+'</h1>' : ''}<h1>${esc(store.companyName || store.name)}</h1>${esc(store.companyAddress)}<br>${store.ico ? 'IČO ' + esc(store.ico) : ''} ${dic ? 'DIČ ' + esc(dic) : ''}
 <p>${sale.storno ? 'STORNOVÁNO' : sale.stornoOf ? 'Storno' : sale.isRefund ? 'Vratka' : 'Účtenka'} · ${vat ? esc(taxDocumentTitle(vat.gross)) : 'Neplátce DPH'}</p></header>
 ${row('Číslo dokladu', eet.receiptNo)}${sale.documentId && sale.documentId !== eet.receiptNo ? row('ID dokladu', sale.documentId) : ''}${row('Datum', date)}${eet.rows.map((r) => row(r.label, r.value)).join('')}
 <section>${sale.items.map((i) => `<div><span>${esc(i.productName)}<br><small>${esc(i.quantity)} × ${money(i.price)} ${i.vatRate != null ? ' · DPH ' + esc(i.vatRate) + ' %' : ''}</small></span><b>${money(i.quantity * i.price)}</b></div>`).join('')}</section>
 <section>${saleDiscountRows(sale)
   .map((d) => row(d.label, money(-d.amount)))
   .join(
     '',
   )}${currency === 'EUR' ? row('Kurz EUR', money(sale.eurRate || 0)) + row('Částka v Kč', money(sale.originalAmountCZK ?? sale.totalAmount * (sale.eurRate || 0))) : ''}${sale.tipAmount ? row('Spropitné', money(sale.tipAmount, currency)) : ''}
 <strong>${row('Celkem', money(sale.totalAmount, currency))}</strong>${row('Platba', sale.paymentMethod === 'card' ? 'Kartou' : sale.paymentMethod === 'qr' ? 'QR platbou' : 'Hotově')}</section>
 ${vat ? `<section><table><thead><tr><th>DPH</th><th>Základ</th><th>Daň</th><th>Celkem Kč</th></tr></thead><tbody>${vat.rows.map((r) => '<tr>' + [r.rate + ' %', ...[r.base, r.vat, r.gross].map((n) => n.toFixed(2).replace('.', ','))].map((v) => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('')}</tbody></table></section>` : ''}
 <footer>${vat && sale.tipAmount ? '<p>Spropitné není předmětem DPH.</p>' : ''}${loyaltyReceiptLines(sale).map(line => esc(line)+'<br>').join('')}<small>${esc([eet.pok, eet.pokNote, ...eet.notes].filter(Boolean).join(' '))}</small>
 ${ean ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 119 35" aria-label="EAN dokladu" shape-rendering="crispEdges">${[...receiptBars(ean)].map((c, i) => (c === '1' ? `<rect x="${12 + i}" width="1" height="35"/>` : '')).join('')}</svg>${ean}` : ''}
 <p>Děkujeme za nákup</p></footer></main></html>`
  );
}
