import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { DICT } from '@/components/loyalty/web/i18n';
import { ShopSearch } from '@/components/loyalty/web/screens';
import { ctx } from '@/lib/loyalty/server/page';

export default async function ShopNotFound() {
  const { base, lang } = await ctx();
  const t = DICT[lang];
  return <Frame><Top base={base} lang={lang} signedIn={false} /><main className="cardpage"><div className="wrap narrow stack"><h1>{t.shopNotFound}</h1><p>{t.shopNotFoundText}</p><ShopSearch /></div></main><Foot base={base} lang={lang} /></Frame>;
}
