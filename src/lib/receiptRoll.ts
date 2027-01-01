import type { Sale, Store } from '@/types';
import { receiptHtml } from './receiptHtml';

// 203 dpi (8 bodů/mm), tisknutelná plocha 48/72 mm. Výstup řežeme na
// hranicích řádků, aby se i dlouhé nákupy vešly do limitů canvasu a PDF.
export async function renderRoll(sale: Sale, store: Partial<Store>, width: 58 | 80) {
  const { default: html2canvas } = await import('html2canvas');
  const frame = document.createElement('iframe');
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${width === 58 ? 256 : 384}px;height:1px;border:0`;
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve();
      frame.onerror = reject;
      frame.srcdoc = receiptHtml(sale, store, true);
      document.body.appendChild(frame);
    });
    const main = frame.contentDocument!.querySelector('main')!;
    const bottom = Math.ceil(main.getBoundingClientRect().height);
    const breaks = Array.from(main.querySelectorAll('div, tr, footer'), el => Math.floor(el.getBoundingClientRect().top));
    const pages: HTMLCanvasElement[] = [];
    let y = 0;
    while (y < bottom) {
      const limit = y + 4800;
      const end = bottom <= limit ? bottom : breaks.filter(n => n > y && n <= limit).pop() || limit;
      pages.push(await html2canvas(main, { scale: 1.5, y, height: end - y, logging: false, backgroundColor: '#fff' }));
      y = end;
    }
    return pages;
  } finally {
    frame.remove();
  }
}

// GS v 0, jeden bit na bod, nejvyšší bit vlevo. Krátké pásy pro malé buffery.
export function rasterReceipt(pages: HTMLCanvasElement[]) {
  const bytes = [27, 64];
  for (const page of pages) {
    const stride = page.width / 8;
    if (stride !== 48 && stride !== 72) throw new Error('Neplatná šířka účtenky');
    const ctx = page.getContext('2d')!;
    for (let y = 0; y < page.height; y += 128) {
      const rows = Math.min(128, page.height - y);
      bytes.push(29, 118, 48, 0, stride, 0, rows, 0);
      const { data } = ctx.getImageData(0, y, page.width, rows);
      for (let i = 0; i < data.length; i += 32) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) if (data[i + bit * 4] < 160) byte |= 128 >> bit;
        bytes.push(byte);
      }
    }
  }
  bytes.push(27, 100, 4, 29, 86, 66, 0);
  return new Uint8Array(bytes);
}
