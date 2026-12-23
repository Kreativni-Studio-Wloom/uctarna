import 'server-only';
import { cache } from 'react';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { LOYALTY_URL } from '../config';
import { account as accountView } from './account';
import { programBySlug } from './programs';
import { linkBase, currentCustomer } from './http';
import { publicProgram } from './view';
import type { CustomerDoc } from './customers';

/* Data pro veřejné stránky. `cache` = jednou za požadavek, i když si je vezme rozvržení i stránka. */

export const me = cache(async (): Promise<CustomerDoc | null> => (await currentCustomer())?.customer ?? null);

export const ctx = cache(async (): Promise<{ base: string; lang: 'cs' | 'en' }> => {
  const [base, c, h] = await Promise.all([linkBase(), cookies(), headers()]);
  const saved = c.get('uct_jazyk')?.value;
  const first = (h.get('accept-language') ?? 'cs').slice(0, 2).toLowerCase();
  return { base, lang: saved === 'en' || saved === 'cs' ? saved : ['cs', 'sk'].includes(first) || !h.get('accept-language') ? 'cs' : 'en' };
});

/** Obchod podle adresy. Starý název trvale přesměruje na nový. */
export const shop = cache(async (slug: string, rest = '') => {
  const r = await programBySlug(slug);
  if (!r || !r.program.published) notFound();
  const { base, lang } = await ctx();
  if (r.redirect) permanentRedirect(`${base}/${r.redirect}${rest}`);
  return { program: r.program, view: publicProgram(r.program, undefined, lang) };
});

export const account = async (c: CustomerDoc) => accountView(c, (await ctx()).lang);

/** Interní adresa pro návrat po přihlášení; nic cizího neprojde. */
export const safeNext = (v: string | string[] | undefined, fallback = '/moje-karty') => (typeof v === 'string' && /^\/[a-z0-9][a-z0-9/-]*$/i.test(v) ? v : fallback);

export const PRIVATE: Metadata = { robots: { index: false, follow: false } };

export async function shopMeta(slug: string, title?: string, index = false): Promise<Metadata> {
  const r = await programBySlug(slug);
  const { base, lang } = await ctx();
  if (!r?.program.published) return { title: title ?? 'Věrnostní karty', ...PRIVATE };
  const v = publicProgram(r.program, undefined, lang);
  const url = `${LOYALTY_URL}/${v.slug}`;
  const image = `/api/loyalty/image/og?slug=${v.slug}&v=${v.version}`;
  return {
    title: title ? `${title} | ${v.name}` : `${v.name}: ${v.texts.headline}`,
    description: v.texts.welcome.slice(0, 160),
    manifest: `${base}/${v.slug}/manifest.webmanifest`,
    icons: { icon: `/api/loyalty/image/icon?slug=${v.slug}&size=192&v=${v.version}`, apple: `/api/loyalty/image/icon?slug=${v.slug}&size=180&v=${v.version}` },
    appleWebApp: { capable: true, title: v.name, statusBarStyle: 'default' },
    openGraph: { type: 'website', title: v.name, description: v.texts.headline, url, images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: 'summary_large_image' },
    ...(index && v.running ? { alternates: { canonical: url } } : PRIVATE),
  };
}
