import { designSchema, mergeConfig, type Design, type FontId } from './config';
import type { Pattern } from './pattern';
import { ensureContrast, luminance, mix, readableOn } from './colors';

/* Hotové vzhledy, ze kterých podnik vyjde. Loga, texty a kontakty šablona nemění. */

interface TemplateDef {
  id: string;
  name: string;
  hint: string;
  font: FontId;
  colors: Design['colors'];
  card: { type: 'color' | 'gradient'; color: string; color2: string; angle: number; text: string; accent: string; pattern: Pattern };
}

export const TEMPLATES: TemplateDef[] = [
  { id: 'kavarna', name: 'Kavárna', hint: 'Smaltovaný hrnek: modrá a žlutá', font: 'corben', colors: { primary: '#2242B8', background: '#E9EDF8', text: '#121A3A', surface: '#FFFFFF' }, card: { type: 'color', color: '#2242B8', color2: '#17308F', angle: 135, text: '#FFFFFF', accent: '#FFD34E', pattern: 'check' } },
  { id: 'pekarna', name: 'Pekárna', hint: 'Markýza nad výlohou: máslová a červená', font: 'corben', colors: { primary: '#B4261A', background: '#FFFFFF', text: '#2C130C', surface: '#FFF3C9' }, card: { type: 'color', color: '#F7C948', color2: '#E9B52B', angle: 135, text: '#3A1609', accent: '#B4261A', pattern: 'stripes' } },
  { id: 'bistro', name: 'Bistro', hint: 'Ubrus a rajčata', font: 'barlow', colors: { primary: '#C22B1B', background: '#F4F2F1', text: '#211312', surface: '#FFFFFF' }, card: { type: 'color', color: '#C22B1B', color2: '#9E1F12', angle: 135, text: '#FFFFFF', accent: '#FFE9A8', pattern: 'check' } },
  { id: 'papirnictvi', name: 'Papírnictví', hint: 'Papírová kartička a razítko', font: 'zilla', colors: { primary: '#1D5C45', background: '#EDEEEA', text: '#1A1C1B', surface: '#FFFFFF' }, card: { type: 'color', color: '#FBFBF7', color2: '#E9E9E1', angle: 135, text: '#1A1C1B', accent: '#1D5C45', pattern: 'guilloche' } },
  { id: 'butik', name: 'Butik', hint: 'Lilková a růžová, členský průkaz', font: 'gloock', colors: { primary: '#4A1740', background: '#F5EEF4', text: '#2A0D25', surface: '#FFFFFF' }, card: { type: 'color', color: '#4A1740', color2: '#350F2E', angle: 135, text: '#FFE3F1', accent: '#F39AC2', pattern: 'guilloche' } },
  { id: 'ryby', name: 'Rybárna a moře', hint: 'Zelenomodrá se šupinami', font: 'familjen', colors: { primary: '#0A5F63', background: '#E3F1F0', text: '#0A2B2D', surface: '#FFFFFF' }, card: { type: 'color', color: '#0A5F63', color2: '#08494D', angle: 135, text: '#FFFFFF', accent: '#FFB199', pattern: 'scales' } },
  { id: 'kvetiny', name: 'Květiny', hint: 'Růžová a tmavě zelená', font: 'gloock', colors: { primary: '#1F4A2C', background: '#FBEAF0', text: '#17301E', surface: '#FFFFFF' }, card: { type: 'color', color: '#F3B6CB', color2: '#EBA1BB', angle: 135, text: '#1B3A24', accent: '#1F4A2C', pattern: 'dots' } },
  { id: 'farma', name: 'Farmářský obchod', hint: 'Ošatka a jablka', font: 'baloo', colors: { primary: '#2F6B1F', background: '#EFF4E4', text: '#1B2A12', surface: '#FFFFFF' }, card: { type: 'color', color: '#2F6B1F', color2: '#245517', angle: 135, text: '#FFFFFF', accent: '#FFC53D', pattern: 'weave' } },
  { id: 'noc', name: 'Bar a noc', hint: 'Tmavě modrá s korálovou', font: 'barlow', colors: { primary: '#FF9B7A', background: '#12152B', text: '#F0F1FA', surface: '#1D2142' }, card: { type: 'color', color: '#2B3070', color2: '#1F2356', angle: 135, text: '#FFFFFF', accent: '#FF9B7A', pattern: 'rays' } },
];

export function applyTemplate(design: Design, templateId: string): Design {
  const t = TEMPLATES.find((x) => x.id === templateId);
  if (!t) throw new Error(`Šablona „${templateId}“ neexistuje. Možnosti: ${TEMPLATES.map((x) => x.id).join(', ')}`);
  const bg = { type: t.card.type, color: t.card.color, color2: t.card.color2, angle: t.card.angle };
  return designSchema.parse(
    mergeConfig(design, {
      template: t.id,
      font: t.font,
      colors: t.colors,
      card: { bg, text: t.card.text, accent: t.card.accent, pattern: t.card.pattern },
      gallery: { text: t.card.text, bg: null },
      wallet: { background: t.card.color, foreground: t.card.text, label: t.card.accent },
    })
  );
}

/** Vzhled z barev loga: nejvýraznější barva na kartu a tlačítka, světlý podklad stránky. */
export function designFromPalette(design: Design, palette: string[]): Design {
  const usable = palette.filter((c) => /^#[0-9A-F]{6}$/i.test(c));
  if (!usable.length) return design;
  const main = usable.find((c) => { const l = luminance(c); return l > 0.01 && l < 0.6; }) ?? usable[0];
  const primary = luminance(main) > 0.25 ? mix(main, '#000000', 0.35) : main;
  const second = usable.find((c) => c !== main && luminance(c) < 0.35) ?? mix(primary, '#000000', 0.3);
  const text = readableOn(primary);
  const accent = ensureContrast(usable.find((c) => c !== main && c !== second) ?? mix(primary, '#FFFFFF', 0.7), primary, 3);
  return designSchema.parse(
    mergeConfig(design, {
      template: 'vlastni',
      colors: { primary, background: mix(main, '#FFFFFF', 0.94), text: ensureContrast(mix(primary, '#000000', 0.6), '#FFFFFF', 7), surface: '#FFFFFF' },
      card: { bg: { type: 'color', color: primary, color2: ensureContrast(second, text, 4.5), angle: 135 }, text, accent },
      gallery: { text, bg: null },
      wallet: { background: primary, foreground: text, label: accent },
    })
  );
}
