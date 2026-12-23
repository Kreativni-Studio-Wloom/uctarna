/* Lehký modul bez závislostí – smí do veřejných stránek i do pokladny. */

/** Tlačítka Apple / Google Wallet. Zapnou se, až kanál Wallet vznikne. */
export const WALLET_ENABLED = false;

/** Tvar českého podstatného jména: 1 bod, 2 body, 5 bodů. */
export function unitLabel(n: number, unit: 'points' | 'stamps', lang: 'cs' | 'en' = 'cs'): string {
  const a = Math.abs(n);
  if (lang === 'en') return unit === 'points' ? (a === 1 ? 'point' : 'points') : a === 1 ? 'stamp' : 'stamps';
  const forms = unit === 'points' ? ['bod', 'body', 'bodů'] : ['razítko', 'razítka', 'razítek'];
  return a === 1 ? forms[0] : a >= 2 && a <= 4 ? forms[1] : forms[2];
}
export const formatBalance = (n: number, unit: 'points' | 'stamps', lang: 'cs' | 'en' = 'cs') => `${n.toLocaleString(lang === 'cs' ? 'cs-CZ' : 'en-GB')} ${unitLabel(n, unit, lang)}`;
