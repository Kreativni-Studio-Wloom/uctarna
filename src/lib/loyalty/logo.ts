import { contrast, ensureContrast, luminance, mix, readableOn } from './colors';
import { designSchema, mergeConfig, type Design, type LogoInfo } from './config';

/*
 * Logo podniku: odstranění pozadí, rozbor barev a rozhodnutí, jak logo na dané ploše ukázat.
 * Čistý modul: stejný výsledek na serveru, v živém náhledu editoru i při ořezu v prohlížeči.
 */

type Px = Uint8Array | Uint8ClampedArray;
type Rgb = [number, number, number];
const toHex = (c: number[]) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const toRgb = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const gap = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sat = (c: number[]) => { const max = Math.max(...c); return max ? (max - Math.min(...c)) / max : 0; };

/** Obdélník, ve kterém něco je (alfa nad prahem). */
export function contentBox(d: Px, w: number, h: number, min = 10) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0, i = 3; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (d[i] > min) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Barva jednobarevného neprůhledného pozadí podle okraje obrázku; null = průhledné nebo pestré. */
export function plainBackground(d: Px, w: number, h: number): Rgb | null {
  const b = contentBox(d, w, h, 250);
  if (!b || b.w < 4 || b.h < 4) return null;
  // O pixel dovnitř: krajní řádek bývá po zmenšení poloprůhledný.
  const edge: number[] = [];
  for (let x = b.x + 1; x < b.x + b.w - 1; x++) edge.push((b.y + 1) * w + x, (b.y + b.h - 2) * w + x);
  for (let y = b.y + 1; y < b.y + b.h - 1; y++) edge.push(y * w + b.x + 1, y * w + b.x + b.w - 2);
  const solid = edge.filter((p) => d[p * 4 + 3] > 250);
  if (solid.length < edge.length * 0.97) return null;
  const mid = (k: number) => { const v = solid.map((p) => d[p * 4 + k]).sort((m, n) => m - n); return v[v.length >> 1]; };
  const bg: Rgb = [mid(0), mid(1), mid(2)];
  const same = solid.filter((p) => Math.hypot(d[p * 4] - bg[0], d[p * 4 + 1] - bg[1], d[p * 4 + 2] - bg[2]) < 28).length;
  return same >= solid.length * 0.9 ? bg : null;
}

/**
 * Odstraní barvu pozadí všude, i uvnitř písmen (o, e, a…). Přechodové pixely na hraně dostanou
 * barvu tvaru a odpovídající průhlednost, takže na jiném podkladu nezůstane světlý lem.
 */
export function cutBackground(d: Px, w: number, h: number, bg: Rgb): void {
  const NOISE = 20;
  const src = new Uint8ClampedArray(d);
  const dist = new Float32Array(w * h);
  for (let p = 0, i = 0; p < dist.length; p++, i += 4) dist[p] = src[i + 3] < 8 ? 0 : Math.hypot(src[i] - bg[0], src[i + 1] - bg[1], src[i + 2] - bg[2]);
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
    const i = p * 4, own = dist[p];
    if (own < NOISE) { d[i + 3] = 0; continue; }
    // Nejvýraznější soused = skutečná barva tvaru, do které hrana přechází.
    let best = p;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(h - 1, y + 2); yy++) for (let xx = Math.max(0, x - 2); xx <= Math.min(w - 1, x + 2); xx++) { const q = yy * w + xx; if (dist[q] > dist[best]) best = q; }
    const full = dist[best], j = best * 4;
    const dot = (src[i] - bg[0]) * (src[j] - bg[0]) + (src[i + 1] - bg[1]) * (src[j + 1] - bg[1]) + (src[i + 2] - bg[2]) * (src[j + 2] - bg[2]);
    const a = own / full;
    // Jiný odstín než soused je samostatná barva loga, ne vyhlazená hrana.
    if (a > 0.88 || dot / (own * full) < 0.965) continue;
    d[i] = src[j]; d[i + 1] = src[j + 1]; d[i + 2] = src[j + 2];
    d[i + 3] = Math.round(src[i + 3] * a);
  }
}

/** Barvy loga s podílem plochy, od největší. Poloprůhledné hrany se nepočítají. */
export function logoColors(d: Px): LogoInfo['colors'] {
  const bins = new Map<number, { n: number; c: Rgb }>();
  let total = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 200) continue;
    total++;
    const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    const b = bins.get(k) ?? { n: 0, c: [0, 0, 0] as Rgb };
    b.n++; b.c[0] += d[i]; b.c[1] += d[i + 1]; b.c[2] += d[i + 2];
    bins.set(k, b);
  }
  const groups: { n: number; c: number[] }[] = [];
  for (const b of [...bins.values()].map((x) => ({ n: x.n, c: x.c.map((v) => v / x.n) })).sort((m, n) => n.n - m.n)) {
    const near = groups.find((g) => gap(g.c, b.c) < 52);
    if (near) near.n += b.n; else groups.push({ ...b });
  }
  const kept = groups.filter((g) => g.n > total * 0.025).sort((m, n) => n.n - m.n).slice(0, 6);
  const sum = kept.reduce((s, g) => s + g.n, 0) || 1;
  return kept.map((g) => ({ c: toHex(g.c), n: Math.round((g.n / sum) * 1000) / 1000 }));
}

/* ————— Jak logo ukázat na dané ploše ————— */

export type LogoLook = { as: 'original' } | { as: 'mono'; ink: string } | { as: 'plate'; plate: string };

/** Podíl plochy loga, který na podkladu splývá. */
const lost = (l: LogoInfo, bg: string) => l.colors.reduce((s, x) => s + (contrast(x.c, bg) < 1.9 ? x.n : 0), 0);
const fits = (l: LogoInfo, bg: string) => lost(l, bg) <= (luminance(bg) > 0.8 ? 0.35 : 0.12);
/** Logo z jedné barvy (a jejích odstínů) jde přebarvit, aniž by se slilo. */
const oneColor = (l: LogoInfo) => !!l.colors.length && l.colors[0].n >= 0.93;

/**
 * Původní barvy, když jsou na podkladu vidět; jednobarevné logo se přebarví na barvu textu;
 * ostatní dostanou vlastní destičku. Logo tak nikdy nezmizí, ani po změně barvy karty.
 */
export function logoOn(l: LogoInfo | null, bg: string, ink: string): LogoLook {
  if (!l || !l.colors.length) return { as: 'original' };
  if (l.opaque) return l.bg && gap(toRgb(l.bg), toRgb(bg)) < 10 ? { as: 'original' } : { as: 'plate', plate: l.bg ?? '#FFFFFF' };
  if (fits(l, bg)) return { as: 'original' };
  if (oneColor(l)) return { as: 'mono', ink: ensureContrast(ink, bg, 3) };
  return { as: 'plate', plate: lost(l, '#FFFFFF') <= lost(l, '#17191C') ? '#FFFFFF' : '#17191C' };
}

/** Rozměr loga podle plochy, ne podle výšky: široké i čtvercové logo pak působí stejně velké. */
export function logoBox(ratio: number, area: number, maxW: number, maxH: number) {
  let w = Math.min(maxW, Math.sqrt(area * ratio));
  let h = w / ratio;
  if (h > maxH) { h = maxH; w = h * ratio; }
  return { w, h };
}
/** Nejhorší z barev pozadí karty, proti které musí být logo vidět. */
export const cardBase = (bg: { type: string; color: string; color2: string }, text: string) => (bg.type === 'image' ? (luminance(text) > 0.4 ? '#303030' : '#E0E0E0') : bg.type === 'gradient' ? mix(bg.color, bg.color2, 0.3) : bg.color);
/** Počet sloupců kartičky: do pěti políček jedna řada, pak dvě. */
export const stampCols = (goal: number) => (goal <= 5 ? goal : Math.ceil(goal / 2));

/** Fajfka v razítku: barva karty, když je na razítku čitelná. */
export const stampInk = (accent: string, card: string) => (contrast(card, accent) >= 4 ? card : readableOn(accent));

/* ————— Návrh celé karty z loga ————— */

export function designFromLogo(design: Design, l: LogoInfo): Design {
  if (!l.colors.length) return design;
  const usable = l.colors.filter((x) => { const y = luminance(x.c); return y < 0.8 && y > 0.004; });
  // Značková barva: sytá a zároveň s velkou plochou. Černobílé logo zůstane černobílé.
  const vivid = usable.filter((x) => sat(toRgb(x.c)) > 0.22);
  const pool = vivid.length ? vivid : usable.length ? usable : l.colors;
  const brand = [...pool].sort((a, b) => b.n * (0.3 + sat(toRgb(b.c))) - a.n * (0.3 + sat(toRgb(a.c))))[0].c;
  const paper = l.bg && luminance(l.bg) > 0.8 ? l.bg : null;
  const dark = mix(brand, '#0B0C0E', 0.72);
  const deep = luminance(brand) > 0.3 ? brand : ensureContrast(brand, '#FFFFFF', 4.5);

  // Karta: nejraději značková barva; u pestrého loga podklad, na kterém jsou vidět všechny jeho barvy.
  const options = [deep, dark, paper ?? mix(brand, '#FFFFFF', 0.92), '#FFFFFF', '#17191C'];
  const card = l.opaque ? l.bg ?? '#FFFFFF' : oneColor(l) ? deep : options.find((c) => fits(l, c)) ?? '#FFFFFF';
  const light = luminance(card) > 0.4;
  const text = light ? ensureContrast(mix(brand, '#101114', 0.8), card, 7) : paper && contrast(paper, card) >= 4.5 ? paper : ensureContrast('#FFFFFF', card, 4.5);
  // Razítka: jiná barva loga, když je na kartě dobře vidět, jinak barva textu nebo značky.
  const second = l.colors.find((x) => gap(toRgb(x.c), toRgb(brand)) > 70 && sat(toRgb(x.c)) > 0.25 && contrast(x.c, card) >= 3)?.c;
  const accent = second ?? (contrast(brand, card) >= 3 ? brand : text);

  const background = paper && gap(toRgb(paper), [255, 255, 255]) > 8 ? mix(paper, '#FFFFFF', 0.66) : mix(brand, '#FFFFFF', 0.96);
  const primary = contrast(brand, background) >= 3 ? ensureContrast(brand, readableOn(brand), 4.5) : ensureContrast(mix(brand, '#101114', 0.8), background, 7);
  return designSchema.parse(
    mergeConfig(design, {
      template: 'vlastni',
      font: 'hanken',
      colors: { primary, background, text: ensureContrast(mix(brand, '#101114', 0.84), background, 9), surface: '#FFFFFF' },
      card: { bg: { type: 'color', color: card, color2: mix(card, light ? '#FFFFFF' : '#000000', 0.18), angle: 135 }, text, accent, pattern: 'none' },
      gallery: { text, bg: null },
      wallet: { background: card, foreground: text, label: ensureContrast(accent, card, 3) },
    })
  );
}

/** Bez rozboru (starší obrázky) odhadneme podíly z pořadí barev. */
export const infoFromPalette = (palette: string[]): LogoInfo => {
  const list = palette.filter((c) => /^#[0-9A-F]{6}$/i.test(c));
  const sum = list.reduce((s, _, i) => s + 1 / (i + 1), 0) || 1;
  return { colors: list.map((c, i) => ({ c, n: 1 / (i + 1) / sum })), opaque: false, bg: null, w: 0, h: 0 };
};
