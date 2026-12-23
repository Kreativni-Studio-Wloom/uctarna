/* Název obchodu v adrese vernostni.uctarna.eu/{obchod}. Jediné místo s rezervovanými slovy. */

export const RESERVED_SLUGS = new Set(
  (
    'prihlaseni odhlaseni registrace moje-karty ucet api admin wallet app static assets podminky ochrana-udaju napoveda www vernostni uctarna uctarna-eu ' +
    'karta karty odmeny historie obchod obchody hledat vyhledavani kontakt kontakty o-nas pomoc podpora support help login logout signup register auth oauth ' +
    'account ucty cookies gdpr vop pravni mcp sitemap robots manifest sw favicon index home uvod test demo nahled preview odhlasit odhlaseni-odberu nahlasit ' +
    'mail email smtp ftp ns1 ns2 cdn img images media public private root system sysadmin webmaster postmaster security null undefined true false next _next ' +
    'platba platby checkout payment terms privacy offline potvrzeni overeni fyzicka-karta pozvanka'
  ).split(' ')
);
/** Podstránky obchodu; stejný název nesmí dostat ani prodejna. */
export const STORE_PAGE_SLUGS = new Set(['registrace', 'karta', 'odmeny', 'historie', 'podminky', 'ochrana-udaju', 'manifest', 'ikona', 'nahlasit', 'offline']);

const VULGAR = ['kurv', 'pica', 'picus', 'picovin', 'kokot', 'curak', 'mrd', 'jeba', 'zmrd', 'hovn', 'prdel', 'sracka', 'debil', 'negr', 'nigger', 'fuck', 'shit', 'cunt', 'bitch', 'porn', 'nazi', 'hitler', 'buzerant', 'kunda', 'cocot', 'dick', 'penis', 'vagina', 'whore', 'heil'];
const BRANDS = [
  'starbucks', 'costa-coffee', 'mcdonalds', 'mcdonald', 'kfc', 'burger-king', 'subway', 'ikea', 'lidl', 'kaufland', 'albert', 'tesco', 'billa', 'penny-market', 'globus', 'makro', 'rohlik', 'kosik', 'alza', 'datart',
  'czc', 'mall-cz', 'allegro', 'amazon', 'ebay', 'google', 'apple', 'facebook', 'instagram', 'whatsapp', 'microsoft', 'netflix', 'spotify', 'paypal', 'visa', 'mastercard', 'sumup', 'shopify', 'dm-drogerie', 'rossmann',
  'teta-drogerie', 'notino', 'sephora', 'decathlon', 'sportisimo', 'hm', 'zara', 'nike', 'adidas', 'ceska-posta', 'csob', 'komercni-banka', 'ceska-sporitelna', 'moneta', 'air-bank', 'fio-banka', 'raiffeisenbank',
  'shell', 'omv', 'benzina', 'orlen', 'mol', 'vodafone', 'o2', 't-mobile', 'ceske-drahy', 'regiojet', 'policie', 'financni-sprava', 'ministerstvo', 'mestsky-urad', 'cukrarna-myska',
];

export const slugify = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' a ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');

/** Důvod, proč název nejde použít, nebo null. `ownName` = název podniku (vlastní značka je v pořádku). */
export function slugProblem(slug: string, ownName = ''): string | null {
  if (slug.length < 3 || slug.length > 40) return 'Název v adrese musí mít 3–40 znaků.';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return 'Použijte jen malá písmena bez diakritiky, číslice a pomlčky.';
  if (RESERVED_SLUGS.has(slug) || STORE_PAGE_SLUGS.has(slug)) return `Název „${slug}“ je rezervovaný pro Účtárnu.`;
  const flat = slug.replace(/-/g, '');
  const parts = slug.split('-');
  if (VULGAR.some((v) => parts.some((p) => p.startsWith(v)) || (v.length >= 5 && flat.includes(v)))) return 'Tento název není povolený.';
  if (slug.includes('uctarna')) return 'Název nesmí obsahovat „uctarna“, aby zákazníci stránku nepovažovali za oficiální stránku Účtárny.';
  const own = slugify(ownName);
  const brand = BRANDS.find((b) => slug === b || slug.startsWith(`${b}-`) || slug.endsWith(`-${b}`));
  if (brand && !(own === brand || own.startsWith(`${brand}-`))) return `Název obsahuje cizí značku („${brand}“). Pokud vám patří, napište nám.`;
  return null;
}

/** Návrhy, když je název obsazený: město z adresy, číslo. */
export function slugAlternatives(base: string, hints: string[] = []): string[] {
  const root = slugify(base) || 'obchod';
  const out = [...hints.map((h) => slugify(h)).filter(Boolean).map((h) => `${root}-${h}`), `${root}-karta`, `${root}-klub`, `${root}-cz`, `${root}-2`, `${root}-3`];
  return [...new Set(out.map((s) => s.slice(0, 40).replace(/-+$/, '')))];
}

/** Město z české adresy „Ulice 1, 602 00 Brno“. */
export const cityFromAddress = (address = '') => /\d{3}\s?\d{2}\s+([^\d,]+)/.exec(address)?.[1]?.trim() ?? address.split(',').pop()?.replace(/\d/g, '').trim() ?? '';
