import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PublicProgram } from '@/lib/loyalty/present';
import { DICT } from './i18n';
import { LangSwitch } from './LangSwitch';
import { Report } from './Report';
import { Logo } from './Logo';
import { animOf, isDark, themeVars } from './theme';

export interface PageProps { base: string; lang: 'cs' | 'en' }

/** Obal stránky v barvách obchodu; bez programu v neutrálních barvách karet. */
export function Frame({ p, children }: { p?: PublicProgram | null; children: ReactNode }) {
  return <div className="vk" style={themeVars(p?.design)} data-anim={animOf(p?.design)} {...(isDark(p?.design) ? { 'data-dark': '' } : {})}>{children}</div>;
}
export function Brand({ p, base, lang }: PageProps & { p?: PublicProgram | null }) {
  if (!p) return <Link className="brand" href={base || '/'}>{DICT[lang].home}</Link>;
  return <Link className="brand" href={`${base}/${p.slug}`}>{p.design.logo ? <Logo p={p} on={p.design.colors.background} ink={p.design.colors.text} unit="px" area={3400} maxW={150} maxH={48} /> : p.name}</Link>;
}
export function Top({ p, base, lang, signedIn, hasCard, next }: PageProps & { p?: PublicProgram | null; signedIn: boolean; hasCard?: boolean; next?: string }) {
  const t = DICT[lang];
  return (
    <header className="top"><div className="wrap">
      <Brand p={p} base={base} lang={lang} />
      <nav className="topnav" aria-label={t.account}>
        <LangSwitch lang={lang} />
        {p && hasCard ? <Link href={`${base}/${p.slug}/karta`}>{t.myCard}</Link> : signedIn ? <Link href={`${base}/moje-karty`}>{t.myCards}</Link> : <Link href={`${base}/prihlaseni${next ? `?next=${encodeURIComponent(next)}` : ''}`}>{t.signIn}</Link>}
      </nav>
    </div></header>
  );
}
export function Foot({ p, base, lang }: PageProps & { p?: PublicProgram | null }) {
  const t = DICT[lang];
  return (
    <footer className="foot"><div className="wrap">
      {p ? <><Link href={`${base}/${p.slug}/podminky`}>{t.terms}</Link><Link href={`${base}/${p.slug}/ochrana-udaju`}>{t.privacy}</Link><Report slug={p.slug} /></> : <a href="https://uctarna.eu/vernostni-karty-ucet">{t.privacy}</a>}
      <Link className="by" href={base || '/'}>{t.madeBy}</Link>
    </div></footer>
  );
}
