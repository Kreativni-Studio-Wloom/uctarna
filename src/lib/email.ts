// Tento modul poskytuje pouze generování obsahu e-mailu pro uzávěrky.

import {
  filterSales,
  formatCzk,
  formatIncludedTestSalesNote,
  isTestSale,
  saleAmountCzk,
  summarizeTestSales,
} from '@/lib/testSales';
import { computeVatBreakdown, formatVatAmount, isVatSale, sumVatBreakdowns, type VatBreakdown } from '@/lib/vat';

export interface ProductSummaryRow {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  totalProfit: number;
}

export interface EmailReportData {
  storeName: string;
  period: string;
  startDate: string;
  endDate: string;
  totalSales: number;
  salesInCZK: number;
  salesInEUR: number;
  cashSales: number;
  cardSales: number;
  qrSales: number;
  customerCount: number;
  totalCosts: number;
  totalProfit: number;
  totalDiscounts?: number;
  salesWithDiscount?: number;
  totalTips?: number;
  numCashSales: number;
  numCardSales: number;
  numQrSales: number;
  totalItemsSold: number;
  productSummary: ProductSummaryRow[];
  /** Jen pokud uzávěrka výslovně zahrnuje testovací prodeje a nějaké v období jsou. */
  testSales?: TestSalesReport;
  /** Rekapitulace DPH z daňových dokladů (jen plátce DPH; jinak chybí a e-mail je jako dřív). */
  vatBreakdown?: VatBreakdown;
}

export interface TestSaleRow {
  documentId: string;
  time: string;
  paymentMethod: string;
  amount: number;
}

export interface TestSalesReport {
  count: number;
  amount: number;
  /** „včetně N testovacích prodejů za X Kč“ */
  note: string;
  rows: TestSaleRow[];
}

type SaleItemForEmail = {
  productId: string;
  productName: string;
  quantity: number;
  price: number;
  cost?: number | null;
  vatRate?: number;
};

type SaleForEmail = {
  items?: SaleItemForEmail[];
  discountAmount?: number | null;
  paymentMethod: string;
  isTest?: boolean;
  totalAmount?: number;
  currency?: string;
  eurRate?: number | null;
  documentId?: string | null;
  createdAt?: unknown;
};

function saleDateForEmail(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (value && typeof (value as { toDate?: unknown }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  return null;
}

const PAYMENT_LABELS: Record<string, string> = { cash: 'Hotovost', card: 'Karta', qr: 'QR kód' };

function buildTestSalesReport(sales: SaleForEmail[]): TestSalesReport | undefined {
  const testSales = sales.filter(isTestSale);
  if (testSales.length === 0) return undefined;
  const summary = summarizeTestSales(testSales);
  return {
    ...summary,
    note: formatIncludedTestSalesNote(summary),
    rows: testSales.map((sale) => {
      const date = saleDateForEmail(sale.createdAt);
      return {
        documentId: sale.documentId || '—',
        time: date
          ? new Intl.DateTimeFormat('cs-CZ', {
              day: 'numeric',
              month: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Europe/Prague',
            }).format(date)
          : '',
        paymentMethod: PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod,
        amount: saleAmountCzk(sale),
      };
    }),
  };
}

type ProductCostLookup = {
  id: string;
  cost?: number;
};

export function buildEmailReportData(
  meta: Pick<EmailReportData, 'storeName' | 'period' | 'startDate' | 'endDate'>,
  totals: Pick<
    EmailReportData,
    | 'totalSales'
    | 'salesInCZK'
    | 'salesInEUR'
    | 'cashSales'
    | 'cardSales'
    | 'qrSales'
    | 'customerCount'
    | 'totalCosts'
    | 'totalProfit'
    | 'totalDiscounts'
    | 'salesWithDiscount'
    | 'totalTips'
  >,
  allSales: SaleForEmail[],
  products: ProductCostLookup[],
  options: { includeTest?: boolean } = {}
): EmailReportData {
  // Součty (totals) počítá volající ze stejně filtrovaných prodejů.
  const includeTest = options.includeTest === true;
  const sales = filterSales(allSales, includeTest);
  const testSales = includeTest ? buildTestSalesReport(sales) : undefined;
  const productMap = new Map(products.map((product) => [product.id, product]));
  const summaryMap = new Map<string, ProductSummaryRow>();

  sales.forEach((sale) => {
    sale.items?.forEach((item) => {
      // Přednostně zafixovaná nákupní cena z prodeje, jinak fallback na aktuální katalog.
      const itemCost = typeof item.cost === 'number' ? item.cost : productMap.get(item.productId)?.cost || 0;
      const totalPrice = item.quantity * item.price;
      // U daňového dokladu (plátce DPH) je zisk ze základu bez DPH.
      const itemVat =
        typeof item.vatRate === 'number' && item.vatRate > 0 ? (totalPrice * item.vatRate) / (100 + item.vatRate) : 0;
      const totalProfit = (item.price - itemCost) * item.quantity - itemVat;
      const existing = summaryMap.get(item.productName);

      if (existing) {
        existing.quantity += item.quantity;
        existing.totalPrice += totalPrice;
        existing.totalProfit += totalProfit;
        return;
      }

      summaryMap.set(item.productName, {
        name: item.productName,
        quantity: item.quantity,
        unitPrice: item.price,
        totalPrice,
        totalProfit,
      });
    });
  });

  const totalItemsSold = sales.reduce(
    (sum, sale) =>
      sum + (sale.items?.reduce((itemSum, item) => itemSum + item.quantity, 0) ?? 0),
    0
  );

  const vatSales = sales.filter(isVatSale);

  return {
    ...meta,
    ...totals,
    numCashSales: sales.filter((sale) => sale.paymentMethod === 'cash').length,
    numCardSales: sales.filter((sale) => sale.paymentMethod === 'card').length,
    numQrSales: sales.filter((sale) => sale.paymentMethod === 'qr').length,
    totalItemsSold,
    productSummary: Array.from(summaryMap.values()).sort((a, b) => b.totalPrice - a.totalPrice),
    ...(testSales ? { testSales } : {}),
    ...(vatSales.length > 0 ? { vatBreakdown: sumVatBreakdowns(vatSales.map((sale) => computeVatBreakdown(sale))) } : {}),
  };
}

function formatPeriodLabel(reportData: EmailReportData) {
  if (reportData.period === 'Denní') {
    return `Denní uzávěrka z ${reportData.startDate}`;
  }
  if (reportData.period === 'Měsíční') {
    return `Uzávěrka za měsíc ${reportData.startDate}`;
  }
  if (reportData.period === 'Vlastní období') {
    return `Uzávěrka ${reportData.startDate} – ${reportData.endDate}`;
  }
  return `Celková uzávěrka od ${reportData.startDate} do ${reportData.endDate}`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

// Bez testovacích prodejů vrací prázdné řetězce, takže e-mail zůstane stejný jako dřív.
function testSalesEmailParts(reportData: EmailReportData) {
  const t = reportData.testSales;
  if (!t || t.count === 0) return { headerHtml: '', sectionHtml: '', headerText: '', sectionText: '' };
  const note = `Uzávěrka je ${t.note}.`;
  const rowsHtml = t.rows
    .map((row) => `<tr><td style="padding: 8px; border-bottom: 1px solid #fde68a;">${escapeHtml(row.documentId)}</td><td style="padding: 8px; border-bottom: 1px solid #fde68a;">${escapeHtml(row.time)}</td><td style="padding: 8px; border-bottom: 1px solid #fde68a;">${escapeHtml(row.paymentMethod)}</td><td style="padding: 8px; border-bottom: 1px solid #fde68a; text-align: right;">${formatCzk(row.amount)}</td></tr>`)
    .join('');
  return {
    headerHtml: `<p style="margin: 12px auto 0; display: inline-block; background: #f97316; color: white; padding: 6px 12px; border-radius: 6px; font-weight: bold;">🧪 ${escapeHtml(note)}</p>`,
    sectionHtml: `<h3>🧪 Testovací prodeje (${t.count})</h3><p style="color: #92400e;">${escapeHtml(note)} Testovací doklady nejsou reálné tržby.</p><table style="background: #fffbeb;"><thead><tr><th>Doklad</th><th>Čas</th><th>Platba</th><th style="text-align: right;">Částka</th></tr></thead><tbody>${rowsHtml}</tbody></table>`,
    headerText: `\n🧪 ${note}\n`,
    sectionText: `\n🧪 TESTOVACÍ PRODEJE (${t.count}) – nejsou reálné tržby:\n${t.rows
      .map((row) => `${row.documentId} ${row.time} ${row.paymentMethod} – ${formatCzk(row.amount)}`)
      .join('\n')}\n`,
  };
}

/** Rekapitulace DPH do uzávěrky (jen plátce). Bez daňových dokladů prázdné = e-mail jako dřív. */
function vatEmailParts(vat: VatBreakdown | undefined, hideProfit = false) {
  if (!vat || vat.rows.length === 0) return { html: '', text: '' };
  const cell = 'padding: 8px 12px; border-bottom: 1px solid #dee2e6;';
  const rows = [
    ...vat.rows.map((r) => ({ label: `${r.rate} %`, ...r, bold: false })),
    { label: 'Celkem', rate: -1, base: vat.base, vat: vat.vat, gross: vat.gross, bold: true },
  ];
  const html = `
            <h3>🧾 Rekapitulace DPH</h3>
            <table>
              <thead>
                <tr><th>Sazba</th><th>Základ daně</th><th>DPH</th><th>Celkem vč. DPH</th></tr>
              </thead>
              <tbody>
                ${rows
                  .map(
                    (r) =>
                      `<tr${r.bold ? ' style="font-weight:bold;"' : ''}><td style="${cell}">${r.label}</td><td style="${cell}">${formatVatAmount(r.base)} Kč</td><td style="${cell}">${formatVatAmount(r.vat)} Kč</td><td style="${cell}">${formatVatAmount(r.gross)} Kč</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>
            <p style="font-size:12px; color:#666;">Z daňových dokladů v období. Spropitné není předmětem DPH.${hideProfit ? '' : ' Zisk je bez DPH.'}</p>`;
  const text = `
🧾 REKAPITULACE DPH:
${rows.map((r) => `- ${r.label}: základ ${formatVatAmount(r.base)} Kč, DPH ${formatVatAmount(r.vat)} Kč, celkem ${formatVatAmount(r.gross)} Kč`).join('\n')}
`;
  return { html, text };
}

/** Předmět uzávěrky; bez konců řádků, název prodejny a akce píše uživatel. */
export const reportSubject = (r: Pick<EmailReportData, 'period' | 'storeName'>, actionName?: string) =>
  `${r.period} uzávěrka${actionName ? ` - ${actionName}` : ''} - ${r.storeName}`.replace(/[\r\n]+/g, ' ').slice(0, 300);

export function generateEmailContent(
  reportData: EmailReportData,
  actionName?: string,
  options: { hideProfit?: boolean } = {}
) {
  const hideProfit = options.hideProfit === true;
  const periodLabel = formatPeriodLabel(reportData);
  const testParts = testSalesEmailParts(reportData);
  const vatParts = vatEmailParts(reportData.vatBreakdown, hideProfit);
  const uniqueProductCount = reportData.productSummary.length;

  const productSummaryRows = reportData.productSummary
    .map((summary) => `
      <tr>
        <td style="padding: 12px; border-bottom: 1px solid #dee2e6; font-weight: bold;">${summary.quantity}x ${escapeHtml(summary.name)}</td>
        <td style="padding: 12px; border-bottom: 1px solid #dee2e6;">${summary.unitPrice.toLocaleString('cs-CZ')} Kč</td>
        <td style="padding: 12px; border-bottom: 1px solid #dee2e6; font-weight: bold; color: #28a745;">${summary.totalPrice.toLocaleString('cs-CZ')} Kč</td>${hideProfit ? '' : `
        <td style="padding: 12px; border-bottom: 1px solid #dee2e6; font-weight: bold;">${summary.totalProfit.toLocaleString('cs-CZ')} Kč</td>`}
      </tr>
    `)
    .join('');

  const productSummaryText = reportData.productSummary
    .map((summary) =>
      hideProfit
        ? `${summary.quantity}x ${summary.name} - ${summary.totalPrice.toLocaleString('cs-CZ')} Kč`
        : `${summary.quantity}x ${summary.name} - ${summary.totalPrice.toLocaleString('cs-CZ')} Kč (zisk: ${summary.totalProfit.toLocaleString('cs-CZ')} Kč)`
    )
    .join('\n');

  return {
    html: `
      <!DOCTYPE html>
      <html lang="cs">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${escapeHtml(reportData.period)} uzávěrka - ${escapeHtml(reportData.storeName)}</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 0; padding: 20px; background: #f5f5f5; }
          .container { max-width: 800px; margin: 0 auto; background: white; border-radius: 10px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.1); }
          .header { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 20px; text-align: center; }
          .header h1 { margin: 0; font-size: 24px; }
          .header p { margin: 10px 0 0 0; opacity: 0.9; }
          .content { padding: 20px; }
          table { width: 100%; border-collapse: collapse; margin: 20px 0; }
          th { background: #f8f9fa; padding: 12px; text-align: left; border-bottom: 1px solid #dee2e6; color: #495057; font-weight: bold; }
          td { padding: 12px; border-bottom: 1px solid #dee2e6; }
          .summary { background: #e9ecef; padding: 15px; border-radius: 8px; margin: 20px 0; }
          .footer { background: #e9ecef; padding: 20px; text-align: center; color: #6c757d; font-size: 12px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>${escapeHtml(reportData.storeName)}${actionName ? ` - ${escapeHtml(actionName)}` : ''}</h1>
            <p>${escapeHtml(periodLabel)}</p>${testParts.headerHtml}
          </div>
          
          <div class="content">
            <h2>📊 Statistiky uzávěrky</h2>
            
            <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="border-collapse: collapse; margin: 20px 0;">
              <tr>
                <td style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center; width:50%;">
                  <div style="font-size:24px; font-weight:bold; color:#28a745; margin-bottom:5px;">${reportData.totalSales.toLocaleString('cs-CZ')} Kč</div>
                  <div style="font-size:14px; color:#666;">Celková tržba</div>
                </td>
                <td style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center; width:50%;">
                  <div style="font-size:24px; font-weight:bold; color:#ffc107; margin-bottom:5px;">${reportData.salesInCZK.toLocaleString('cs-CZ')} Kč</div>
                  <div style="font-size:14px; color:#666;">Koruny (po vrácení)</div>
                </td>
              </tr>
              <tr>
                <td${hideProfit ? ' colspan="2"' : ''} style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center;${hideProfit ? '' : ' width:50%;'}">
                  <div style="font-size:24px; font-weight:bold; color:#6f42c1; margin-bottom:5px;">${reportData.salesInEUR.toFixed(2)} €</div>
                  <div style="font-size:14px; color:#666;">Eura (vybrané)</div>
                </td>${hideProfit ? '' : `
                <td style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center; width:50%;">
                  <div style="font-size:24px; font-weight:bold; color:#28a745; margin-bottom:5px;">${reportData.totalProfit.toLocaleString('cs-CZ')} Kč</div>
                  <div style="font-size:14px; color:#666;">Zisk</div>
                </td>`}
              </tr>
              <tr>
                <td style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center; width:50%;">
                  <div style="font-size:24px; font-weight:bold; color:#007bff; margin-bottom:5px;">${reportData.customerCount}</div>
                  <div style="font-size:14px; color:#666;">Počet zákazníků</div>
                </td>
                <td style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center; width:50%;">
                  <div style="font-size:24px; font-weight:bold; color:#17a2b8; margin-bottom:5px;">${reportData.totalItemsSold.toLocaleString('cs-CZ')}</div>
                  <div style="font-size:14px; color:#666;">Položky (ks)</div>
                </td>
              </tr>
              <tr>
                <td style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center; width:50%;">
                  <div style="font-size:24px; font-weight:bold; color:#6f42c1; margin-bottom:5px;">${reportData.cardSales.toLocaleString('cs-CZ')} Kč</div>
                  <div style="font-size:14px; color:#666;">Karty</div>
                  <div style="font-size:12px; color:#666; margin-top:5px;">${reportData.numCardSales} prodejů</div>
                </td>
                <td style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center; width:50%;">
                  <div style="font-size:24px; font-weight:bold; color:#ffc107; margin-bottom:5px;">${reportData.cashSales.toLocaleString('cs-CZ')} Kč</div>
                  <div style="font-size:14px; color:#666;">Hotovost</div>
                  <div style="font-size:12px; color:#666; margin-top:5px;">${reportData.numCashSales} prodejů</div>
                </td>
              </tr>
              <tr>
                <td colspan="2" style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center;">
                  <div style="font-size:24px; font-weight:bold; color:#0d6efd; margin-bottom:5px;">${reportData.qrSales.toLocaleString('cs-CZ')} Kč</div>
                  <div style="font-size:14px; color:#666;">QR kód</div>
                  <div style="font-size:12px; color:#666; margin-top:5px;">${reportData.numQrSales} prodejů</div>
                </td>
              </tr>
              <tr>
                <td style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center; width:50%;">
                  <div style="font-size:24px; font-weight:bold; color:#dc3545; margin-bottom:5px;">${(reportData.totalDiscounts || 0).toLocaleString('cs-CZ')} Kč</div>
                  <div style="font-size:14px; color:#666;">Slevy</div>
                  <div style="font-size:12px; color:#666; margin-top:5px;">${reportData.salesWithDiscount || 0} prodejů</div>
                </td>
                <td style="background:#f8f9fa; padding:15px; border:1px solid #e9ecef; text-align:center; width:50%;">
                  <div style="font-size:24px; font-weight:bold; color:#d97706; margin-bottom:5px;">${(reportData.totalTips ?? 0).toLocaleString('cs-CZ')} Kč</div>
                  <div style="font-size:14px; color:#666;">Spropitné</div>
                </td>
              </tr>
            </table>
            
            <h3>📋 Souhrn prodaných položek</h3>
            <table>
              <thead>
                <tr>
                  <th>Položka</th>
                  <th>Cena za kus</th>
                  <th>Celková hodnota</th>${hideProfit ? '' : `
                  <th>Zisk</th>`}
                </tr>
              </thead>
              <tbody>
                ${productSummaryRows}
              </tbody>
            </table>
${vatParts.html}
            <div class="summary">
              <h4>📊 Souhrn tržeb</h4>
              <p><strong>Období:</strong> ${escapeHtml(periodLabel)}</p>
              <p><strong>Celková tržba:</strong> ${reportData.totalSales.toLocaleString('cs-CZ')} Kč</p>${hideProfit ? '' : `
              <p><strong>Zisk:</strong> ${reportData.totalProfit.toLocaleString('cs-CZ')} Kč</p>`}
              <p><strong>Hotovost:</strong> ${reportData.cashSales.toLocaleString('cs-CZ')} Kč (${reportData.numCashSales} prodejů)</p>
              <p><strong>Karty:</strong> ${reportData.cardSales.toLocaleString('cs-CZ')} Kč (${reportData.numCardSales} prodejů)</p>
              <p><strong>QR kód:</strong> ${reportData.qrSales.toLocaleString('cs-CZ')} Kč (${reportData.numQrSales} prodejů)</p>
              <p><strong>Spropitné:</strong> ${(reportData.totalTips ?? 0).toLocaleString('cs-CZ')} Kč</p>
              <p><strong>Eura (vybrané):</strong> ${reportData.salesInEUR.toFixed(2)} €</p>
              <p><strong>Koruny (po vrácení):</strong> ${reportData.salesInCZK.toLocaleString('cs-CZ')} Kč</p>
              <p><strong>Prodané položky celkem:</strong> ${reportData.totalItemsSold.toLocaleString('cs-CZ')} ks</p>
              <p><strong>Počet různých produktů:</strong> ${uniqueProductCount}</p>
            </div>${testParts.sectionHtml}
          </div>
          
          <div class="footer">
            <p>Uzávěrka vygenerována automaticky dne ${new Date().toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })}<br>
            <strong>Účtárna</strong> - Profesionální prodejní systém</p>
          </div>
        </div>
      </body>
      </html>
    `,
    text: `
${reportData.period} uzávěrka - ${reportData.storeName}${actionName ? ` - ${actionName}` : ''}

Období: ${periodLabel}${testParts.headerText}

📊 STATISTIKY:
- Celková tržba: ${reportData.totalSales.toLocaleString('cs-CZ')} Kč
- Hotovost: ${reportData.cashSales.toLocaleString('cs-CZ')} Kč (${reportData.numCashSales} prodejů)
- Karty: ${reportData.cardSales.toLocaleString('cs-CZ')} Kč (${reportData.numCardSales} prodejů)
- QR kód: ${reportData.qrSales.toLocaleString('cs-CZ')} Kč (${reportData.numQrSales} prodejů)${hideProfit ? '' : `
- Zisk: ${reportData.totalProfit.toLocaleString('cs-CZ')} Kč`}
- Eura (vybrané): ${reportData.salesInEUR.toFixed(2)} €
- Koruny (po vrácení): ${reportData.salesInCZK.toLocaleString('cs-CZ')} Kč
- Zákazníci: ${reportData.customerCount}
- Položky (ks): ${reportData.totalItemsSold.toLocaleString('cs-CZ')}
- Slevy: ${(reportData.totalDiscounts || 0).toLocaleString('cs-CZ')} Kč (${reportData.salesWithDiscount || 0} prodejů)
- Počet různých produktů: ${uniqueProductCount}

📋 SOUHRN PRODANÝCH POLOŽEK:
${productSummaryText}
${vatParts.text}${testParts.sectionText}
---
Uzávěrka vygenerována automaticky dne ${new Date().toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })}
Účtárna - Profesionální prodejní systém
    `,
  };
}
