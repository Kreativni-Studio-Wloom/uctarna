import type { CSSProperties } from 'react';
import { contrast, ensureContrast, luminance, mix, readableOn } from '@/lib/loyalty/colors';
import type { PublicProgram } from '@/lib/loyalty/present';

export type WebDesign = PublicProgram['design'];

/** Neutrální vzhled společných stránek (úvod, přihlášení, účet). */
export const HOUSE = { p: '#17191C', bg: '#FAFAF8', tx: '#17191C', sf: '#FFFFFF', c: '#17191C', ct: '#FFFFFF', ca: '#FFFFFF', font: 'hanken' };

export function themeVars(d?: WebDesign | null): CSSProperties {
  const h = d ? { p: d.colors.primary, bg: d.colors.background, tx: d.colors.text, sf: d.colors.surface, c: d.card.bg.color, ct: d.card.text, ca: d.card.accent, font: d.font } : HOUSE;
  const sftx = contrast(h.tx, h.sf) >= 4.5 ? h.tx : readableOn(h.sf);
  return {
    '--p': h.p, '--onp': readableOn(h.p), '--bg': h.bg, '--tx': h.tx, '--sf': h.sf, '--sftx': sftx, '--soft': !d ? '#EFEFEA' : luminance(h.c) > 0.75 ? mix(h.bg, h.p, 0.1) : mix(h.bg, h.c, 0.13), '--link': ensureContrast(h.p, h.bg), '--linksf': ensureContrast(h.p, h.sf, 3),
    '--c': h.c, '--ct': h.ct, '--ca': h.ca, '--onca': readableOn(h.ca), '--hf': `vk-${h.font},vk-hanken,system-ui,sans-serif`,
  } as CSSProperties;
}
export const isDark = (d?: WebDesign | null) => (d ? luminance(d.colors.background) < 0.3 : false);
export const animOf = (d?: WebDesign | null) => (d ? (d.animations.enabled ? d.animations.intensity : 'off') : 'normal');
export const asset = (id: string, small = false) => `/api/loyalty/asset/${id}${small ? '?v=s' : '?v=w'}`;
