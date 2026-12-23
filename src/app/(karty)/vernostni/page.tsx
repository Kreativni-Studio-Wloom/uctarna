import Link from 'next/link';
import { CardView } from '@/components/loyalty/web/CardView';
import { Foot, Frame, Top } from '@/components/loyalty/web/Frame';
import { DICT } from '@/components/loyalty/web/i18n';
import { ShopSearch } from '@/components/loyalty/web/screens';
import { sampleFace } from '@/components/loyalty/web/ShopPage';
import { configSchema, defaultConfig, mergeConfig } from '@/lib/loyalty/config';
import { presentProgram } from '@/lib/loyalty/present';
import { ctx, me } from '@/lib/loyalty/server/page';
import { applyTemplate } from '@/lib/loyalty/templates';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Věrnostní karty v telefonu', alternates: { canonical: '/' } };

/** Ukázkové kartičky do vějíře; smyšlené obchody, žádná data. */
const demo = (name: string, template: string, patch: object = {}) => {
  const c = configSchema.parse(mergeConfig(defaultConfig(name), patch));
  return presentProgram({ id: template, slug: '', running: true, accepts: true, endsAt: null, version: 1, stores: [] }, { ...c, design: applyTemplate(c.design, template) });
};

export default async function Home() {
  const [{ base, lang }, user] = await Promise.all([ctx(), me()]);
  const t = DICT[lang];
  const cards = [demo('Pekárna Zrno', 'pekarna', { mode: 'stamps' }), demo('Rybárna', 'ryby'), demo('Květiny Iva', 'kvetiny')];
  return (
    <Frame>
      <Top base={base} lang={lang} signedIn={!!user} />
      <main>
        <section className="hero"><div className="wrap">
          <div className="hero-txt in">
            <h1>{t.homeTitle}</h1>
            <p>{t.homeText}</p>
          </div>
          <div className="hero-cta in"><Link className="btn" href={`${base}/${user ? 'moje-karty' : 'prihlaseni'}`}>{user ? t.myCards : t.signIn}</Link></div>
          <div className="stage fan" aria-hidden="true">{cards.map((c) => <div key={c.id} style={{ ['--hf' as string]: `vk-${c.design.font},vk-hanken,sans-serif` }}><CardView p={c} face={{ ...sampleFace(c, lang), next: null }} /></div>)}</div>
        </div></section>
        <section className="sec"><div className="wrap"><h2>{t.findShop}</h2><ShopSearch /></div></section>
        <section className="sec"><div className="wrap"><h2>{t.homeShops}</h2><p>{t.homeShopsText} <a href="https://www.uctarna.eu/predstaveni"><b>{t.homeShopsCta}</b></a></p></div></section>
      </main>
      <Foot base={base} lang={lang} />
    </Frame>
  );
}
