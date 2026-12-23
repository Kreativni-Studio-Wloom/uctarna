import 'server-only';
import { jsPDF } from 'jspdf';
import sharp from 'sharp';
import type { ProgramConfig } from '../config';
import { logoHole, qrMatrix, qrSvg } from '../qr';
import { readAsset } from './assets';
import type { ProgramDoc } from './core';
import { HttpError } from './core';
import { posterBase, POSTERS, type PosterFormat } from './images';
import { programUrl } from './programs';

/* QR kód stránky obchodu: PNG, SVG a PDF k tisku. V kódu je vždy adresa registrace. */

export function qrTarget(p: ProgramDoc, storeId?: string | null): { url: string; label: string; storeName?: string } {
  if (!p.slug) throw new HttpError(400, 'no_slug', 'Nejdřív zvolte adresu stránky.');
  const page = storeId ? p.storePages[storeId] : null;
  if (storeId && !page) throw new HttpError(404, 'no_store_page', 'Prodejna zatím nemá vlastní stránku. Nastavte jí název v adrese.');
  return { url: programUrl(p, page ? `/${page.slug}` : ''), label: `${p.slug}${page ? `-${page.slug}` : ''}`, storeName: page?.name };
}

async function logoTile(c: ProgramConfig): Promise<string | null> {
  const a = await readAsset(c.design.icon ?? c.design.logo ?? '');
  if (!a) return null;
  const png = await sharp({ create: { width: 256, height: 256, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).composite([{ input: await sharp(a.data).resize(220, 220, { fit: 'inside' }).flatten({ background: '#ffffff' }).png().toBuffer(), gravity: 'center' }]).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}
/** Barva kódu podle podniku, jen když je dost tmavá na čtení. */
const qrColor = (c: ProgramConfig) => {
  const h = c.design.colors.primary;
  const lum = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).reduce((s, v, i) => s + v * [0.299, 0.587, 0.114][i], 0);
  return lum < 90 ? h : '#111111';
};

export async function qrFile(p: ProgramDoc, c: ProgramConfig, o: { type: 'png' | 'svg' | 'pdf'; format?: PosterFormat; storeId?: string | null }): Promise<{ data: Buffer; mime: string; filename: string }> {
  const target = qrTarget(p, o.storeId);
  const logo = await logoTile(c);
  const color = qrColor(c);
  if (o.type === 'svg') return { data: Buffer.from(qrSvg(target.url, { ecc: 'Q', logo, color })), mime: 'image/svg+xml', filename: `qr-${target.label}.svg` };
  if (o.type === 'png') return { data: await sharp(Buffer.from(qrSvg(target.url, { ecc: 'Q', logo, color, size: 1600 }))).png().toBuffer(), mime: 'image/png', filename: `qr-${target.label}.png` };

  const format = o.format ?? 'a4';
  const [w, h] = POSTERS[format];
  const base = await posterBase(p, c, format, target.url, target.storeName);
  const doc = new jsPDF({ unit: 'mm', format: [w, h], orientation: 'portrait', compress: true });
  const jpg = await sharp(base.png).jpeg({ quality: 92 }).toBuffer();
  doc.addImage(new Uint8Array(jpg), 'JPEG', 0, 0, w, h);
  const m = qrMatrix(target.url, logo ? 'H' : 'Q');
  const hole = logo ? logoHole(m.size) : null;
  const u = base.qr.size / m.size;
  doc.setFillColor(color);
  for (let y = 0; y < m.size; y++) {
    for (let x = 0; x < m.size; x++) {
      if (!m.data[y][x] || hole?.skip(x, y)) continue;
      let n = 1;
      while (x + n < m.size && m.data[y][x + n] && !hole?.skip(x + n, y)) n++;
      // Nepatrný přesah zabrání bílým linkám mezi moduly při tisku.
      doc.rect(base.qr.x + x * u, base.qr.y + y * u, n * u + 0.02, u + 0.02, 'F');
      x += n - 1;
    }
  }
  if (logo && hole) doc.addImage(logo, 'PNG', base.qr.x + (hole.from + 0.5) * u, base.qr.y + (hole.from + 0.5) * u, (hole.n - 1) * u, (hole.n - 1) * u);
  doc.setProperties({ title: `QR ${c.name}`, creator: 'Účtárna' });
  return { data: Buffer.from(doc.output('arraybuffer')), mime: 'application/pdf', filename: `qr-${target.label}-${format}.pdf` };
}
