import 'server-only';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

/*
 * Načítání právních dokumentů z pravni/dokumenty/*.md (zdroj pravdy).
 * Volá se jen při buildu (stránky jsou force-static).
 */

export const LEGAL_DOC_SLUGS = [
  'podminky',
  'restaurace-podminky',
  'restaurace-host',
  'ochrana-osobnich-udaju',
  'zpracovatelska-smlouva',
  'subzpracovatele',
  'provozovatel',
  'vernostni-karty-podminky',
  'vernostni-karty-ucet',
] as const;

export type LegalDocSlug = (typeof LEGAL_DOC_SLUGS)[number];

export interface LegalDoc {
  slug: string;
  title: string;
  version: string | null;
  /** Markdown bez nadpisu H1. */
  body: string;
  headings: { id: string; text: string }[];
}

export interface ArchivedDoc {
  /** Název souboru bez přípony, např. `podminky-1.0`. */
  file: string;
  slug: string;
  version: string;
  title: string;
}

const DOCS_DIR = path.join(process.cwd(), 'pravni', 'dokumenty');
const ARCHIVE_DIR = path.join(DOCS_DIR, 'archiv');

/** Kotva z textu nadpisu: bez diakritiky, malá písmena, pomlčky. */
export function slugifyHeading(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Text nadpisu bez Markdown značek (odkazy, tučné, kód). */
export function plainHeadingText(md: string): string {
  return md
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .trim();
}

export function parseLegalMarkdown(slug: string, raw: string): LegalDoc {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const h1Index = lines.findIndex((l) => /^#\s+/.test(l));
  const title = h1Index >= 0 ? plainHeadingText(lines[h1Index].replace(/^#\s+/, '')) : slug;
  const bodyLines = h1Index >= 0 ? lines.filter((_, i) => i !== h1Index) : lines;
  const body = bodyLines.join('\n').trim();
  const version = /\*\*Verze:\*\*\s*([0-9][0-9A-Za-z.\-]*)/.exec(raw)?.[1] ?? null;
  const headings = bodyLines
    .filter((l) => /^##\s+/.test(l))
    .map((l) => {
      const text = plainHeadingText(l.replace(/^##\s+/, ''));
      return { id: slugifyHeading(text), text };
    });
  return { slug, title, version, body, headings };
}

export function getLegalDoc(slug: LegalDocSlug): LegalDoc {
  return parseLegalMarkdown(slug, readFileSync(path.join(DOCS_DIR, `${slug}.md`), 'utf8'));
}

const ARCHIVE_FILE_RE = new RegExp(`^(${LEGAL_DOC_SLUGS.join('|')})-([0-9][0-9A-Za-z.\\-]*)\\.md$`);

export function listArchivedDocs(): ArchivedDoc[] {
  if (!existsSync(ARCHIVE_DIR)) return [];
  return readdirSync(ARCHIVE_DIR)
    .map((name) => {
      const m = ARCHIVE_FILE_RE.exec(name);
      if (!m) return null;
      const doc = parseLegalMarkdown(m[1], readFileSync(path.join(ARCHIVE_DIR, name), 'utf8'));
      return { file: name.replace(/\.md$/, ''), slug: m[1], version: m[2], title: doc.title };
    })
    .filter((d): d is ArchivedDoc => d !== null)
    .sort((a, b) => a.slug.localeCompare(b.slug) || b.version.localeCompare(a.version, 'cs', { numeric: true }));
}

export function getArchivedDoc(file: string): LegalDoc | null {
  const m = ARCHIVE_FILE_RE.exec(`${file}.md`);
  if (!m) return null;
  const p = path.join(ARCHIVE_DIR, `${file}.md`);
  if (!existsSync(p)) return null;
  return parseLegalMarkdown(m[1], readFileSync(p, 'utf8'));
}
