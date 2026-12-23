import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { code128Modules, dynamicQr, ean13Modules, generateCardNumber, generateToken, isCardNumber, parseLoyaltyCode, signToLetters, staticQr } from '@/lib/loyalty/codes';
import { slugAlternatives, slugify, slugProblem, cityFromAddress } from '@/lib/loyalty/slug';
import { checkDesign, contrast, ensureContrast } from '@/lib/loyalty/colors';
import { applyTemplate, designFromPalette, TEMPLATES } from '@/lib/loyalty/templates';
import { designSchema } from '@/lib/loyalty/config';

describe('kód karty', () => {
  it('číslo je platný EAN-13 s prefixem 29 a neopakuje se', () => {
    const set = new Set(Array.from({ length: 500 }, () => generateCardNumber(randomBytes)));
    expect(set.size).toBe(500);
    for (const n of set) expect(isCardNumber(n)).toBe(true);
  });
  it('EAN-13, Code 128 i QR vedou na kartu; překlep a zboží ne', () => {
    const n = generateCardNumber(randomBytes);
    const t = generateToken(randomBytes);
    expect(parseLoyaltyCode(n)).toEqual({ kind: 'number', number: n });
    expect(parseLoyaltyCode(`${n.slice(0, 3)} ${n.slice(3)}`)).toEqual({ kind: 'number', number: n });
    expect(parseLoyaltyCode(staticQr(t))).toEqual({ kind: 'qr', token: t });
    expect(parseLoyaltyCode(staticQr(t).toLowerCase())).toEqual({ kind: 'qr', token: t });
    expect(parseLoyaltyCode(`UCT:${t}`)).toEqual({ kind: 'qr', token: t });
    const sign = signToLetters(randomBytes(32));
    expect(parseLoyaltyCode(dynamicQr(t, sign))).toEqual({ kind: 'dynamic', token: t, sign });
    expect(parseLoyaltyCode('8594001020300')).toBeNull();
    expect(parseLoyaltyCode(n.slice(0, 12) + ((Number(n[12]) + 1) % 10))).toBeNull();
  });
  it('malý QR „Stav bodů“ pokladna nepovažuje za kartu', () => {
    expect(parseLoyaltyCode('https://vernostni.uctarna.eu/kavarna/karta')).toEqual({ kind: 'link' });
    expect(parseLoyaltyCode('httpsvernostniuctarnaeukavarnakarta')).toEqual({ kind: 'link' });
  });
  it('EAN má 95 modulů, Code 128 pro 13 číslic správnou délku', () => {
    const n = generateCardNumber(randomBytes);
    expect(ean13Modules(n)).toHaveLength(95);
    // start + 6 dvojic + přepnutí + znak + kontrola = 10 × 11 + stop 13
    expect(code128Modules(n)).toHaveLength(10 * 11 + 13);
  });
});

describe('název v adrese', () => {
  it('návrh z názvu podniku', () => {
    expect(slugify('Kavárna U Mostu')).toBe('kavarna-u-mostu');
    expect(cityFromAddress('Hlavní 1, 602 00 Brno')).toBe('Brno');
    expect(slugAlternatives('Kavárna U Mostu', ['Brno'])[0]).toBe('kavarna-u-mostu-brno');
  });
  it('rezervovaná, vulgární a cizí jména', () => {
    for (const s of ['admin', 'wallet', 'ab', 'Kava', 'a--b', 'karta', 'kurvadrat', 'starbucks-brno', 'moje-uctarna']) expect(slugProblem(s), s).toBeTruthy();
    for (const s of ['kavarna-u-mostu', 'bistro-88', 'piskoviste']) expect(slugProblem(s), s).toBeNull();
    expect(slugProblem('starbucks-brno', 'Starbucks Brno')).toBeNull();
  });
});

describe('vzhled', () => {
  it('všechny šablony jsou čitelné', () => {
    for (const t of TEMPLATES) {
      const issues = checkDesign({ ...applyTemplate(designSchema.parse({}), t.id), logo: 'x' }).filter((i) => i.field !== 'logo');
      expect(issues, t.id).toEqual([]);
    }
  });
  it('kontrast a oprava', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21);
    expect(contrast(ensureContrast('#DDDDDD', '#FFFFFF'), '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });
  it('vzhled z palety loga nemá chyby', () => {
    for (const p of [['#FF6600', '#222222'], ['#F5D000'], ['#0A7D4B', '#F2E205', '#FFFFFF']]) {
      expect(checkDesign(designFromPalette(designSchema.parse({}), p)).filter((i) => i.level === 'error')).toEqual([]);
    }
  });
});
