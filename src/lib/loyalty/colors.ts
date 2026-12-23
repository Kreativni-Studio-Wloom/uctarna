import type { Design, Tier } from './config';

/* Kontrast barev podle WCAG 2.1 a kontrola vzhledu. Čistý modul pro editor, API i MCP. */

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c: number[]) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();

export function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
/** Bílá nebo tmavá, podle toho, co je na barvě čitelnější. */
export const readableOn = (bg: string, dark = '#141816', light = '#FFFFFF') => (contrast(bg, light) >= contrast(bg, dark) ? light : dark);
export const mix = (a: string, b: string, t: number) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t));

/** Posune barvu ke světlé/tmavé, dokud nemá proti pozadí požadovaný kontrast. */
export function ensureContrast(fg: string, bg: string, min = 4.5): string {
  if (contrast(fg, bg) >= min) return fg;
  const target = luminance(bg) > 0.4 ? '#000000' : '#FFFFFF';
  for (let t = 0.1; t <= 1; t += 0.1) if (contrast(mix(fg, target, t), bg) >= min) return mix(fg, target, t);
  return target;
}

export interface DesignIssue {
  level: 'error' | 'warning';
  field: string;
  message: string;
  /** Navržená hodnota pro opravu jedním klepnutím */
  fix?: string;
}

const isWhite = (c: string) => luminance(c) > 0.93;

export function checkDesign(d: Design, tiers: Pick<Tier, 'id' | 'name' | 'cardColor' | 'cardColor2'>[] = [], logo?: { width: number; height: number } | null): DesignIssue[] {
  const out: DesignIssue[] = [];
  const check = (fg: string, bg: string, field: string, what: string, min = 4.5) => {
    const c = contrast(fg, bg);
    if (c < min) out.push({ level: c < 3 ? 'error' : 'warning', field, message: `${what}: slabý kontrast ${c.toFixed(1)} : 1, potřeba je aspoň ${min} : 1.`, fix: ensureContrast(fg, bg, min) });
  };
  check(d.colors.text, d.colors.background, 'colors.text', 'Text na pozadí stránky');
  check(d.colors.text, d.colors.surface, 'colors.text', 'Text na panelech');
  check(readableOn(d.colors.primary), d.colors.primary, 'colors.primary', 'Text na hlavním tlačítku');
  if (contrast(d.colors.primary, d.colors.background) < 1.5) out.push({ level: 'warning', field: 'colors.primary', message: 'Tlačítka splývají s pozadím stránky.' });
  const cardBgs = d.card.bg.type === 'gradient' ? [d.card.bg.color, d.card.bg.color2] : [d.card.bg.color];
  const worst = cardBgs.reduce((a, b) => (contrast(d.card.text, a) < contrast(d.card.text, b) ? a : b));
  check(d.card.text, worst, 'card.text', 'Text na kartě');
  for (const t of tiers) for (const c of [t.cardColor, t.cardColor2]) if (c && contrast(d.card.text, c) < 4.5) out.push({ level: 'warning', field: `tiers.${t.id}`, message: `Karta úrovně ${t.name}: text je na barvě ${c} špatně čitelný.` });
  const g = d.gallery.bg ?? d.card.bg;
  const gBgs = g.type === 'gradient' ? [g.color, g.color2] : [g.color];
  check(d.gallery.text, gBgs.reduce((a, b) => (contrast(d.gallery.text, a) < contrast(d.gallery.text, b) ? a : b)), 'gallery.text', 'Text na obrázku do galerie');
  if ((d.card.bg.type === 'image' && d.card.bg.image) || (g.type === 'image' && g.image)) out.push({ level: 'warning', field: 'card.bg.image', message: 'Na kartě je fotka. Zkontrolujte v náhledu, že jde text přečíst; pod textem je proto ztmavení.' });
  if (d.gallery.title.length > 28) out.push({ level: 'warning', field: 'gallery.title', message: 'Nadpis obrázku do galerie je dlouhý, zkrátí se na jeden řádek.' });
  if (d.gallery.statusText.length > 60) out.push({ level: 'warning', field: 'gallery.statusText', message: 'Text u stavu bodů je dlouhý, na kartě se zalomí do více řádků.' });
  if (logo && Math.max(logo.width, logo.height) < 160) out.push({ level: 'warning', field: 'logo', message: `Logo je malé (${logo.width} × ${logo.height} px), při tisku bude rozmazané. Nahrajte aspoň 400 px.` });
  if (!d.logo) out.push({ level: 'warning', field: 'logo', message: 'Chybí logo. Použije se název programu.' });
  if (d.gallery.logoSize < 0.7) out.push({ level: 'warning', field: 'gallery.logoSize', message: 'Logo na obrázku do galerie je velmi malé.' });
  check(d.wallet.foreground, d.wallet.background, 'wallet.foreground', 'Text ve Walletu');
  check(d.wallet.label, d.wallet.background, 'wallet.label', 'Popisky ve Walletu', 3);
  if (isWhite(d.card.text) && isWhite(worst)) out.push({ level: 'error', field: 'card.text', message: 'Bílý text na bílé kartě není vidět.' });
  return out;
}
