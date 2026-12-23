import { encode } from 'uqr';
import { ean13Modules, modulesToPath } from './codes';

/* Kreslení QR a čárových kódů do SVG. Sdílí ho web, obrázky i tisk. */

export interface QrMatrix {
  size: number;
  data: boolean[][];
}
/** Bez okraje; ten si přidává volající. `ecc: 'H'` unese logo uprostřed. */
export function qrMatrix(text: string, ecc: 'L' | 'M' | 'Q' | 'H' = 'M'): QrMatrix {
  const q = encode(text, { ecc, border: 0 });
  return { size: q.size, data: q.data };
}

export function qrPath(m: QrMatrix, skip?: (x: number, y: number) => boolean): string {
  let d = '';
  for (let y = 0; y < m.size; y++) {
    let x = 0;
    while (x < m.size) {
      if (!m.data[y][x] || skip?.(x, y)) { x++; continue; }
      let w = 1;
      while (x + w < m.size && m.data[y][x + w] && !skip?.(x + w, y)) w++;
      d += `M${x} ${y}h${w}v1h-${w}z`;
      x += w;
    }
  }
  return d;
}

/** Čtverec uprostřed pro logo: do 22 % šířky, ECC H zvládne ~30 % ztrátu. */
export const logoHole = (size: number) => {
  let n = Math.floor(size * 0.22);
  if ((size - n) % 2) n--;
  const from = (size - n) / 2;
  return { from, n, skip: (x: number, y: number) => x >= from && x < from + n && y >= from && y < from + n };
};

export function qrSvg(text: string, o: { ecc?: 'M' | 'Q' | 'H'; margin?: number; color?: string; background?: string; size?: number; logo?: string | null } = {}): string {
  const m = qrMatrix(text, o.logo ? 'H' : o.ecc ?? 'M');
  const margin = o.margin ?? 4;
  const full = m.size + margin * 2;
  const hole = o.logo ? logoHole(m.size) : null;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${full} ${full}"${o.size ? ` width="${o.size}" height="${o.size}"` : ''} shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="${o.background ?? '#ffffff'}"/><path transform="translate(${margin} ${margin})" fill="${o.color ?? '#000000'}" d="${qrPath(m, hole?.skip)}"/>${hole ? `<image x="${margin + hole.from + 0.5}" y="${margin + hole.from + 0.5}" width="${hole.n - 1}" height="${hole.n - 1}" preserveAspectRatio="xMidYMid meet" href="${o.logo}" xlink:href="${o.logo}"/>` : ''}</svg>`;
}

/** EAN-13 s okraji 11 a 7 modulů podle normy. Šířka 113 modulů. */
export function eanSvg(number: string, o: { module?: number; height?: number } = {}): string {
  const mod = o.module ?? 4;
  const h = o.height ?? 100;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${113 * mod}" height="${h}" viewBox="0 0 113 ${h / mod}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="113" height="${h / mod}" fill="#ffffff"/><path transform="translate(11 0)" fill="#000000" d="${modulesToPath(ean13Modules(number), h / mod)}"/></svg>`;
}
export const svgUri = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
