import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { code128Modules, dynamicQr, ean13Modules, generateCardNumber, generateToken, isCardNumber, parseLoyaltyCode, signToLetters, staticQr } from '@/lib/loyalty/codes';
import { slugAlternatives, slugify, slugProblem, cityFromAddress } from '@/lib/loyalty/slug';
import { checkDesign, contrast, ensureContrast } from '@/lib/loyalty/colors';
import { applyTemplate, TEMPLATES } from '@/lib/loyalty/templates';
import { cutBackground, designFromLogo, infoFromPalette, logoColors, logoOn, plainBackground } from '@/lib/loyalty/logo';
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
      expect(checkDesign(designFromLogo(designSchema.parse({}), infoFromPalette(p))).filter((i) => i.level === 'error')).toEqual([]);
    }
  });
  it('pozadí zmizí i uvnitř písmene a logo na kartě ve stejné barvě zůstane vidět', () => {
    // Zelené „o“ na krémové: kruh s dírou uprostřed.
    const n = 60, d = new Uint8ClampedArray(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x - 29.5, y - 29.5); d.set(r < 25 && r > 11 ? [35, 101, 51, 255] : [254, 251, 221, 255], (y * n + x) * 4); }
    const bg = plainBackground(d, n, n)!;
    expect(bg).toEqual([254, 251, 221]);
    cutBackground(d, n, n, bg);
    const alpha = (x: number, y: number) => d[(y * n + x) * 4 + 3];
    expect([alpha(0, 0), alpha(30, 30), alpha(30, 12)]).toEqual([0, 0, 255]);
    const info = { colors: logoColors(d), opaque: false, bg: '#FEFBDD', w: n, h: n };
    expect(info.colors).toEqual([{ c: '#236533', n: 1 }]);
    const design = designFromLogo(designSchema.parse({}), info);
    expect(design.card.bg.color).toBe('#236533');
    expect(logoOn(info, design.card.bg.color, design.card.text)).toEqual({ as: 'mono', ink: '#FEFBDD' });
    expect(logoOn(info, '#FFFFFF', '#000000')).toEqual({ as: 'original' });
  });
  it('pestré logo na nevhodné barvě dostane destičku, vlastní návrh ho ukáže v původních barvách', () => {
    const info = { colors: [{ c: '#D62828', n: 0.5 }, { c: '#1D3557', n: 0.5 }], opaque: false, bg: null, w: 100, h: 40 };
    expect(logoOn(info, '#D62828', '#FFFFFF').as).toBe('plate');
    expect(logoOn(info, designFromLogo(designSchema.parse({}), info).card.bg.color, '#000000').as).toBe('original');
  });
});
