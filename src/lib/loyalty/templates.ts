import { designSchema, mergeConfig, type Design, type FontId } from './config';
import type { Pattern } from './pattern';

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
  { id: 'kavarna', name: 'Kavárna', hint: 'Espresso a smetana', font: 'hanken', colors: { primary: '#3B2418', background: '#FAF7F2', text: '#241710', surface: '#FFFFFF' }, card: { type: 'color', color: '#3B2418', color2: '#2B1910', angle: 135, text: '#FFF6E9', accent: '#F2C894', pattern: 'none' } },
  { id: 'pekarna', name: 'Pekárna', hint: 'Máslová a tmavá kůrka', font: 'hanken', colors: { primary: '#5A2E12', background: '#FFFBF2', text: '#2E1809', surface: '#FFFFFF' }, card: { type: 'color', color: '#FFD98A', color2: '#FBC765', angle: 135, text: '#41200B', accent: '#8A3D10', pattern: 'none' } },
  { id: 'bistro', name: 'Bistro', hint: 'Rajčatová červená', font: 'familjen', colors: { primary: '#C5301D', background: '#FBF8F6', text: '#211312', surface: '#FFFFFF' }, card: { type: 'color', color: '#C5301D', color2: '#A32313', angle: 135, text: '#FFFFFF', accent: '#FFE3B8', pattern: 'none' } },
  { id: 'papirnictvi', name: 'Papírnictví', hint: 'Bílá karta, zelená razítka', font: 'hanken', colors: { primary: '#1D5C45', background: '#F3F4F1', text: '#1A1C1B', surface: '#FFFFFF' }, card: { type: 'color', color: '#FFFFFF', color2: '#F1F2EC', angle: 135, text: '#1A1C1B', accent: '#1D5C45', pattern: 'none' } },
  { id: 'butik', name: 'Butik', hint: 'Tmavá švestka a pudrová', font: 'gloock', colors: { primary: '#43203B', background: '#FBF7F9', text: '#2A1425', surface: '#FFFFFF' }, card: { type: 'color', color: '#43203B', color2: '#2F1429', angle: 135, text: '#FCEBF3', accent: '#F0B7CF', pattern: 'none' } },
  { id: 'ryby', name: 'Rybárna a moře', hint: 'Hluboká mořská a lososová', font: 'familjen', colors: { primary: '#0B4F57', background: '#F3F9F9', text: '#0A2B2F', surface: '#FFFFFF' }, card: { type: 'color', color: '#0B4F57', color2: '#073A41', angle: 135, text: '#FFFFFF', accent: '#FFB79F', pattern: 'none' } },
  { id: 'kvetiny', name: 'Květiny', hint: 'Růžová a listová zelená', font: 'gloock', colors: { primary: '#24492F', background: '#FDF8F9', text: '#1A3021', surface: '#FFFFFF' }, card: { type: 'color', color: '#F7CAD6', color2: '#F2B4C5', angle: 135, text: '#1D3B26', accent: '#24492F', pattern: 'none' } },
  { id: 'farma', name: 'Farmářský obchod', hint: 'Olivová a krémová', font: 'hanken', colors: { primary: '#3D5224', background: '#F8F9F2', text: '#1F2912', surface: '#FFFFFF' }, card: { type: 'color', color: '#3D5224', color2: '#2C3C18', angle: 135, text: '#FBFAE9', accent: '#E5D98B', pattern: 'none' } },
  { id: 'noc', name: 'Bar a noc', hint: 'Černá s korálovou', font: 'familjen', colors: { primary: '#FF9B7A', background: '#111215', text: '#F3F3F5', surface: '#1C1E23' }, card: { type: 'color', color: '#24262D', color2: '#17191E', angle: 135, text: '#FFFFFF', accent: '#FF9B7A', pattern: 'none' } },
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
