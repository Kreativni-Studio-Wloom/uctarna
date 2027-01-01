import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANNEX_VERSION,
  OPERATOR_VERSION,
  PRIVACY_VERSION,
  SUBPROCESSORS_VERSION,
  isValidIco,
  LEGAL_FOOTER_LINKS,
  LOYALTY_ACCOUNT_VERSION,
  LOYALTY_AGREEMENT_VERSION,
  TERMS_VERSION,
  withLegalEmailFooter,
} from '@/lib/legal';
import { getLegalDoc, LEGAL_DOC_SLUGS, parseLegalMarkdown, slugifyHeading } from '@/lib/legalDocs';
import { QR_TERMS, readAgreement } from '@/lib/restaurant/guestLegal';
import { decideRetention, lastActivity } from '@/lib/retention';
import { mustVerifyEmail } from '@/lib/emailVerification';
import { verificationEmail, welcomeEmail, inactivityWarningEmail } from '@/lib/legalEmails';

describe('IČO', () => {
  it('kontrolní součet mod 11', () => {
    expect(isValidIco('23007966')).toBe(true);
    expect(isValidIco('27082440')).toBe(true); // Alza.cz a.s.
    expect(isValidIco('25596641')).toBe(true);
    expect(isValidIco('23007967')).toBe(false);
    expect(isValidIco('2300796')).toBe(false);
    expect(isValidIco('2300796a')).toBe(false);
    expect(isValidIco('230 07 966')).toBe(true);
  });
});

describe('patička e-mailů', () => {
  it('vloží identifikaci a odkaz na zásady před </body>, jen jednou', () => {
    const once = withLegalEmailFooter({ html: '<html><body><p>Ahoj</p></body></html>', text: 'Ahoj' });
    expect(once.html).toMatch(/IČO 23007966[\s\S]*ochrana-osobnich-udaju[\s\S]*<\/div><\/body><\/html>$/);
    expect(once.text).toContain('Zásady ochrany osobních údajů: https://uctarna.eu/ochrana-osobnich-udaju');
    const twice = withLegalEmailFooter(once);
    expect(twice).toEqual(once);
  });
  it('bez html nevrací html', () => {
    expect(withLegalEmailFooter({ text: 'x' }).html).toBeUndefined();
  });
  it('servisní e-maily obsahují verzi a odkazy', () => {
    const w = welcomeEmail({ ico: '23007966', companyName: 'Firma <s.r.o.>', acceptedAt: new Date('2026-11-20T10:00:00Z') });
    expect(w.html).toContain('Firma &lt;s.r.o.&gt;');
    expect(w.text).toContain(`verzi ${TERMS_VERSION}`);
    expect(w.text).toContain('https://uctarna.eu/zpracovatelska-smlouva');
    expect(w.text).toContain('Nastavení účtu');
    const warn = inactivityWarningEmail({ deleteOn: new Date('2031-01-01T12:00:00Z') });
    expect(warn.text).toContain('1. 1. 2031');
    expect(warn.text).toContain('Nastavení účtu → Data → Stáhnout moje data');
  });
});

describe('právní dokumenty', () => {
  it('každý dokument má správnou verzi a nadpis', () => {
    const expectedVersions: Record<(typeof LEGAL_DOC_SLUGS)[number], string> = {
      podminky: TERMS_VERSION,
      'restaurace-podminky': QR_TERMS,
      'restaurace-host': '1.1',
      'ochrana-osobnich-udaju': PRIVACY_VERSION,
      'zpracovatelska-smlouva': ANNEX_VERSION,
      subzpracovatele: SUBPROCESSORS_VERSION,
      provozovatel: OPERATOR_VERSION,
      'vernostni-karty-podminky': LOYALTY_AGREEMENT_VERSION,
      'vernostni-karty-ucet': LOYALTY_ACCOUNT_VERSION,
    };
    for (const slug of LEGAL_DOC_SLUGS) {
      const doc = getLegalDoc(slug);
      expect(doc.version, slug).toBe(expectedVersions[slug]);
      expect(doc.title.length).toBeGreaterThan(5);
      expect(doc.body).not.toMatch(/^#\s/m);
    }
  });
  it('obchodní a veřejné texty netvrdí, že je služba pro podnikatele bezplatná', () => {
    const forbidden = [
      /je v současnosti poskytována bezplatně/i,
      /je v současnosti bezplatná/i,
      /součástí bezplatné služby/i,
      /bezúplatnou,\s*nevýhradní/i,
      /Založit účet zdarma/i,
      /Teď nic\./i,
    ];
    for (const slug of ['podminky', 'provozovatel', 'vernostni-karty-podminky'] as const) {
      const body = getLegalDoc(slug).body;
      for (const re of forbidden) expect(body, `${slug} matched ${re}`).not.toMatch(re);
    }
    const landing = readFileSync(path.resolve(__dirname, '../public/predstaveni/index.html'), 'utf8');
    for (const re of forbidden) expect(landing, `landing matched ${re}`).not.toMatch(re);
    expect(landing).toContain('249');
    expect(landing).toContain('490');
    expect(landing).toContain('14');
  });
  it('interní odkazy v dokumentech vedou na existující stránky', () => {
    const routes = new Set(['/', ...LEGAL_DOC_SLUGS.map((s) => `/${s}`), '/pravni/archiv']);
    for (const slug of LEGAL_DOC_SLUGS) {
      const body = getLegalDoc(slug).body;
      for (const m of body.matchAll(/\]\((\/[^)#\s]*)/g)) expect(routes.has(m[1]), `${slug}: ${m[1]}`).toBe(true);
    }
    for (const l of LEGAL_FOOTER_LINKS) expect(routes.has(l.href)).toBe(true);
  });
  it('kotva čl. 7 podmínek odpovídá odkazu z AI asistenta', () => {
    expect(getLegalDoc('podminky').headings.map((h) => h.id)).toContain('7-ai-asistent');
  });
  it('archiv obsahuje jen soubory <slug>-<verze>.md (a README)', () => {
    const dir = path.resolve(__dirname, '../pravni/dokumenty/archiv');
    for (const f of readdirSync(dir)) {
      expect(f === 'README.md' || new RegExp(`^(${LEGAL_DOC_SLUGS.join('|')})-[0-9][0-9A-Za-z.\\-]*\\.md$`).test(f), f).toBe(true);
    }
  });
  it('parser: verze, nadpisy, kotvy bez diakritiky', () => {
    const d = parseLegalMarkdown('x', '# Titul\n\n**Verze:** 2.1\n\n## 1. Úvodní ustanovení\n\n## 2. [Odkaz](/a) **tučně**\n');
    expect(d.version).toBe('2.1');
    expect(d.headings).toEqual([
      { id: '1-uvodni-ustanoveni', text: '1. Úvodní ustanovení' },
      { id: '2-odkaz-tucne', text: '2. Odkaz tučně' },
    ]);
    expect(slugifyHeading('Čl. 10 – Žluťoučký kůň')).toBe('cl-10-zlutoucky-kun');
  });
});

describe('retence neaktivních účtů', () => {
  const now = new Date('2031-06-01T00:00:00Z');
  const daysAgo = (y: number, d = 0) => {
    const t = new Date(now);
    t.setUTCFullYear(t.getUTCFullYear() - y);
    return new Date(t.getTime() - d * 86400000);
  };

  it('aktivní účet: nic', () => {
    expect(decideRetention(now, daysAgo(4), null).kind).toBe('none');
    expect(decideRetention(now, new Date(daysAgo(5).getTime() + 31 * 86400000), null).kind).toBe('none');
  });
  it('30 dní před 5 lety: upozornění, smazání nejdřív za 30 dní', () => {
    const a = decideRetention(now, new Date(daysAgo(5).getTime() + 29 * 86400000), null);
    expect(a.kind).toBe('warn');
    if (a.kind === 'warn') expect(a.deleteAfter.getTime()).toBeGreaterThanOrEqual(now.getTime() + 30 * 86400000);
  });
  it('dávno neaktivní účet bez upozornění se nesmaže hned', () => {
    const a = decideRetention(now, daysAgo(7), null);
    expect(a.kind).toBe('warn');
  });
  it('po upozornění: čekání, pak smazání; přihlášení upozornění ruší', () => {
    const warnedAt = new Date(now.getTime() - 10 * 86400000);
    const deleteAfter = new Date(now.getTime() + 20 * 86400000);
    expect(decideRetention(now, daysAgo(5, 20), { warnedAt, deleteAfter }).kind).toBe('wait');
    expect(decideRetention(new Date(deleteAfter.getTime() + 1), daysAgo(5, 20), { warnedAt, deleteAfter }).kind).toBe('delete');
    expect(decideRetention(now, new Date(now.getTime() - 86400000), { warnedAt, deleteAfter }).kind).toBe('clear_warning');
  });
  it('poslední aktivita = nejnovější z metadat', () => {
    expect(lastActivity({ creationTime: 'Mon, 01 Jan 2024 00:00:00 GMT', lastSignInTime: null, lastRefreshTime: '2025-02-01T00:00:00Z' }).toISOString()).toBe('2025-02-01T00:00:00.000Z');
  });
});

describe('ověření e-mailu účtu', () => {
  it('nový účet bez potvrzení nepustí, dřívější a potvrzené ano', () => {
    expect(mustVerifyEmail(false, 'Fri, 01 Jan 2027 10:00:00 GMT')).toBe(true);
    expect(mustVerifyEmail(true, 'Fri, 01 Jan 2027 10:00:00 GMT')).toBe(false);
    expect(mustVerifyEmail(false, 'Tue, 01 Dec 2026 10:00:00 GMT')).toBe(false);
    expect(mustVerifyEmail(false, undefined)).toBe(false);
  });
  it('kód je v předmětu, HTML i textu', () => {
    const m = verificationEmail({ code: '012345' });
    for (const s of [m.subject, m.html, m.text]) expect(s).toContain('012345');
  });
});

it('QR vyžaduje aktuální dodatek a platné údaje prodejce', () => {
  const seller = { name: 'Test', ico: '27082440', address: 'Praha 1', register: 'test', phone: '+420 123 456 789', email: 'test@example.com' };
  const entry = { seller, version: QR_TERMS, at: '2026-12-31T12:00:00.000Z', by: 'owner' };
  expect(readAgreement(entry)).toEqual(entry);
  expect(readAgreement({ ...entry, version: '0' })).toBeUndefined();
  expect(readAgreement({ ...entry, seller: { ...seller, ico: '23007967' } })).toBeUndefined();
  expect(readAgreement({ ...entry, seller: { ...seller, phone: '' } })).toBeUndefined();
});
