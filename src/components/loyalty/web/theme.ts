import type { CSSProperties } from 'react';
import { contrast, ensureContrast, luminance, readableOn } from '@/lib/loyalty/colors';
import type { PublicProgram } from '@/lib/loyalty/present';

export type WebDesign = PublicProgram['design'];

/** Neutrální vzhled společných stránek (úvod, přihlášení, účet). */
export const HOUSE = { p: '#2242B8', bg: '#E9EDF8', tx: '#121A3A', sf: '#FFFFFF', c: '#2242B8', ct: '#FFFFFF', ca: '#FFD34E', font: 'corben' };

export function themeVars(d?: WebDesign | null): CSSProperties {
  const h = d ? { p: d.colors.primary, bg: d.colors.background, tx: d.colors.text, sf: d.colors.surface, c: d.card.bg.color, ct: d.card.text, ca: d.card.accent, font: d.font } : HOUSE;
  const sftx = contrast(h.tx, h.sf) >= 4.5 ? h.tx : readableOn(h.sf);
  return {
    '--p': h.p, '--onp': readableOn(h.p), '--bg': h.bg, '--tx': h.tx, '--sf': h.sf, '--sftx': sftx, '--link': ensureContrast(h.p, h.bg), '--linksf': ensureContrast(h.p, h.sf, 3),
    '--c': h.c, '--ct': h.ct, '--ca': h.ca, '--onca': readableOn(h.ca), '--hf': `vk-${h.font},vk-hanken,system-ui,sans-serif`,
  } as CSSProperties;
}
export const isDark = (d?: WebDesign | null) => (d ? luminance(d.colors.background) < 0.3 : false);
export const animOf = (d?: WebDesign | null) => (d ? (d.animations.enabled ? d.animations.intensity : 'off') : 'normal');
export const asset = (id: string, small = false) => `/api/loyalty/asset/${id}${small ? '?v=s' : '?v=w'}`;
