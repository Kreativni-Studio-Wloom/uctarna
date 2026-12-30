import { CANONICAL_SITE_URL } from './site';

/*
 * Právní konstanty Účtárny. Zdrojem pravdy pro texty jsou pravni/dokumenty/*.md;
 * tady jsou jen údaje, které potřebuje kód (UI, e-maily, záznam souhlasu).
 * Při nové verzi podmínek: zvýšit TERMS_VERSION, starou verzi uložit do
 * pravni/dokumenty/archiv/<slug>-<verze>.md (postup v pravni/ZPRAVA.md).
 */

export const OPERATOR = {
  name: 'Adam Grigar',
  ico: '23007966',
  address: 'Tyršova 843, 357 35 Chodov',
  register: 'fyzická osoba podnikající zapsaná v živnostenském rejstříku',
  vat: 'není plátcem DPH',
  email: 'info@uctarna.eu',
  web: CANONICAL_SITE_URL,
} as const;

/** Verze podmínek (a příloh), kterou musí mít uživatel odsouhlasenou. */
export const TERMS_VERSION = '1.2';
export const ANNEX_VERSION = '1.0';
export const SUBPROCESSORS_VERSION = '1.1';
export const OPERATOR_VERSION = '1.1';
export const PRIVACY_VERSION = '1.2';
/** Verze podmínek věrnostních karet pro podniky; mění se samostatně, podnik je potvrzuje při publikování. */
export const LOYALTY_AGREEMENT_VERSION = '1.2';
/** Verze podmínek účtu držitele karty (vernostni.uctarna.eu); mění se samostatně. */
export const LOYALTY_ACCOUNT_VERSION = '1.1';
export const TERMS_EFFECTIVE_FROM = '2026-12-30';

/** Doba uchování neaktivních účtů, AI chatů a záznamů souhlasu (FAKTA, zásady OÚ čl. 2). */
export const RETENTION_YEARS = 5;
export const INACTIVITY_WARNING_DAYS = 30;

export const LEGAL_LINKS = {
  terms: '/podminky',
  privacy: '/ochrana-osobnich-udaju',
  dpa: '/zpracovatelska-smlouva',
  subprocessors: '/subzpracovatele',
  operator: '/provozovatel',
  archive: '/pravni/archiv',
  loyalty: '/vernostni-karty-podminky',
  loyaltyAccount: '/vernostni-karty-ucet',
} as const;

/** Odkazy do patiček (pořadí = pořadí zobrazení). */
export const LEGAL_FOOTER_LINKS: { href: string; label: string }[] = [
  { href: LEGAL_LINKS.terms, label: 'Podmínky užívání' },
  { href: LEGAL_LINKS.privacy, label: 'Ochrana osobních údajů' },
  { href: LEGAL_LINKS.dpa, label: 'Zpracovatelská smlouva' },
  { href: LEGAL_LINKS.subprocessors, label: 'Subzpracovatelé' },
  { href: LEGAL_LINKS.loyalty, label: 'Věrnostní karty' },
  { href: LEGAL_LINKS.operator, label: 'Provozovatel' },
];

export const absoluteLegalUrl = (path: string) => `${CANONICAL_SITE_URL}${path}`;

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const FOOTER_MARK = 'data-uctarna-legal-footer';

export function legalEmailFooterText(): string {
  return [
    '--',
    `Odesláno ze služby Účtárna (${OPERATOR.web}). Provozovatel: ${OPERATOR.name}, IČO ${OPERATOR.ico}, ${OPERATOR.address}, ${OPERATOR.email}.`,
    `Zásady ochrany osobních údajů: ${absoluteLegalUrl(LEGAL_LINKS.privacy)}`,
  ].join('\n');
}

export function legalEmailFooterHtml(): string {
  const privacy = absoluteLegalUrl(LEGAL_LINKS.privacy);
  return (
    `<div ${FOOTER_MARK} style="margin-top:24px;padding-top:12px;border-top:1px solid #e5e7eb;font-family:Arial,sans-serif;font-size:12px;line-height:1.5;color:#6b7280">` +
    `Odesláno ze služby <a href="${escapeHtml(OPERATOR.web)}" style="color:#6b7280">Účtárna</a>. ` +
    `Provozovatel: ${escapeHtml(OPERATOR.name)}, IČO ${OPERATOR.ico}, ${escapeHtml(OPERATOR.address)}, ` +
    `<a href="mailto:${OPERATOR.email}" style="color:#6b7280">${OPERATOR.email}</a>. ` +
    `<a href="${privacy}" style="color:#6b7280">Zásady ochrany osobních údajů</a>` +
    `</div>`
  );
}

/**
 * Připojí k e-mailu identifikaci provozovatele a odkaz na zásady OÚ.
 * HTML vloží před `</body>`, pokud existuje; patičku nepřidá dvakrát.
 */
export function withLegalEmailFooter<T extends { html?: string | null; text?: string | null }>(
  content: T
): { html?: string; text?: string } {
  const out: { html?: string; text?: string } = {};
  if (content.html) {
    const html = String(content.html);
    if (html.includes(FOOTER_MARK)) out.html = html;
    else {
      const footer = legalEmailFooterHtml();
      const idx = html.toLowerCase().lastIndexOf('</body>');
      out.html = idx >= 0 ? html.slice(0, idx) + footer + html.slice(idx) : html + footer;
    }
  }
  if (content.text) {
    const text = String(content.text);
    out.text = text.includes(legalEmailFooterText().split('\n')[1]) ? text : `${text}\n\n${legalEmailFooterText()}`;
  }
  return out;
}

/** Kontrola IČO: 8 číslic, vážený součet mod 11. */
export function isValidIco(value: string): boolean {
  const ico = value.replace(/\s/g, '');
  if (!/^\d{8}$/.test(ico)) return false;
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(ico[i]) * (8 - i);
  const mod = sum % 11;
  const check = mod === 0 ? 1 : mod === 1 ? 0 : 11 - mod;
  return check === Number(ico[7]);
}
