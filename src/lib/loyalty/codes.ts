/*
 * Kód karty. Jedno číslo (13 číslic) se tiskne jako EAN-13 (web, galerie) i Code 128 (Wallet),
 * QR nese neuhodnutelný token. Čistý modul pro server i prohlížeč.
 *
 * Prefix 29: interní rozsah GS1 20–29. Účtárna dnes žádný z nich nevyužívá (vážené zboží ani cena
 * v kódu tu nejsou); kdyby si obchod dal kód 29… k produktu, má v košíku vždy přednost produkt.
 *
 * QR používá jen písmena, která jsou na české i anglické klávesnici na stejném místě (bez Y a Z)
 * a nepletou se (bez I, L, O, U). Číslice by 2D čtečka na české klávesnici poslala jako „ěščř“.
 */

export const CARD_PREFIX = '29';
export const TOKEN_ALPHABET = 'ABCDEFGHJKMNPQRSTVWX';
export const TOKEN_LENGTH = 22;
const SIGN_LENGTH = 10;
/** Dynamický QR se mění po 45 s, platí ještě předchozí a následující. */
export const DYNAMIC_STEP_MS = 45_000;

type RandomBytes = (n: number) => Uint8Array;

export function ean13CheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

/** Náhodná číslice bez vychýlení (bajty ≥ 250 se zahodí). */
function randomDigits(n: number, rnd: RandomBytes): string {
  let out = '';
  while (out.length < n) for (const b of rnd(n * 2)) if (b < 250 && out.length < n) out += String(b % 10);
  return out;
}

export function generateCardNumber(rnd: RandomBytes): string {
  const body = CARD_PREFIX + randomDigits(10, rnd);
  return body + ean13CheckDigit(body);
}

export const isCardNumber = (s: string) => /^29\d{11}$/.test(s) && ean13CheckDigit(s.slice(0, 12)) === Number(s[12]);

export function generateToken(rnd: RandomBytes, length = TOKEN_LENGTH): string {
  let out = '';
  // 240 = 12 × 20, takže zbytek po dělení je rovnoměrný.
  while (out.length < length) for (const b of rnd(length * 2)) if (b < 240 && out.length < length) out += TOKEN_ALPHABET[b % 20];
  return out;
}

const LETTERS = `[${TOKEN_ALPHABET}]`;
const RE_STATIC = new RegExp(`^UCT(${LETTERS}{${TOKEN_LENGTH}})$`);
const RE_DYNAMIC = new RegExp(`^UCD(${LETTERS}{${TOKEN_LENGTH}})(${LETTERS}{${SIGN_LENGTH}})$`);

export const staticQr = (token: string) => `UCT${token}`;
export const dynamicQr = (token: string, sign: string) => `UCD${token}${sign}`;

export type ParsedCode =
  | { kind: 'number'; number: string }
  | { kind: 'qr'; token: string }
  | { kind: 'dynamic'; token: string; sign: string }
  /** Malý QR „Stav bodů“ nebo adresa stránky – není to karta */
  | { kind: 'link' }
  | null;

/** Rozpozná načtený obsah. `null` = není to nic z věrnostních karet (dál se hledá produkt). */
export function parseLoyaltyCode(raw: string): ParsedCode {
  const s = (raw || '').trim();
  const digits = s.replace(/[\s-]/g, '');
  if (isCardNumber(digits)) return { kind: 'number', number: digits };
  // Klávesnicová čtečka může mít zapnutý Caps Lock a dvojtečku pošle podle rozložení různě.
  const compact = s.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  let m = RE_STATIC.exec(compact);
  if (m) return { kind: 'qr', token: m[1] };
  m = RE_DYNAMIC.exec(compact);
  if (m) return { kind: 'dynamic', token: m[1], sign: m[2] };
  if (/VERNOSTNI.?UCTARNA.?EU/.test(compact) || /VERNOSTNI\.UCTARNA\.EU/i.test(s) || /\/vernostni\//i.test(s)) return { kind: 'link' };
  return null;
}

/** Podpis dynamického QR z HMAC (bajty) → písmena. */
export function signToLetters(mac: Uint8Array): string {
  let out = '';
  for (let i = 0; i < SIGN_LENGTH; i++) out += TOKEN_ALPHABET[((mac[i * 2] << 8) | mac[i * 2 + 1]) % 20];
  return out;
}
export const dynamicSlot = (now: number) => Math.floor(now / DYNAMIC_STEP_MS);

/** 2912345678901 → „291 2345 6789 01“ pro čtení nahlas. */
export const formatCardNumber = (n: string) => `${n.slice(0, 1)} ${n.slice(1, 7)} ${n.slice(7)}`.trim();

/* ————— Kreslení čárových kódů ————— */

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** 95 modulů EAN-13 jako „1010…“. */
export function ean13Modules(code: string): string {
  if (!/^\d{13}$/.test(code) || ean13CheckDigit(code.slice(0, 12)) !== Number(code[12])) throw new Error('Neplatný EAN-13');
  const p = PARITY[Number(code[0])];
  let out = '101';
  for (let i = 1; i <= 6; i++) out += p[i - 1] === 'L' ? L[Number(code[i])] : G[Number(code[i])];
  out += '01010';
  for (let i = 7; i <= 12; i++) out += [...L[Number(code[i])]].map((b) => (b === '1' ? '0' : '1')).join('');
  return out + '101';
}

const C128 = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');

/** Code 128 pro číslice (sada C, lichá číslice na konci sadou B). */
export function code128Modules(digits: string): string {
  if (!/^\d{4,}$/.test(digits)) throw new Error('Code 128: jen číslice');
  const codes = [105];
  const even = digits.length - (digits.length % 2);
  for (let i = 0; i < even; i += 2) codes.push(Number(digits.slice(i, i + 2)));
  if (digits.length % 2) codes.push(100, digits.charCodeAt(even) - 32);
  const check = codes.reduce((s, c, i) => s + c * Math.max(1, i), 0) % 103;
  return [...codes, check, 106].map((c) => [...C128[c]].map((w, i) => (i % 2 ? '0' : '1').repeat(Number(w))).join('')).join('');
}

/** SVG cesta z modulů: sloučené pruhy, 1 modul = 1 jednotka šířky. */
export function modulesToPath(modules: string, height: number): string {
  let d = '';
  for (const m of modules.matchAll(/1+/g)) d += `M${m.index} 0h${m[0].length}v${height}h-${m[0].length}z`;
  return d;
}
