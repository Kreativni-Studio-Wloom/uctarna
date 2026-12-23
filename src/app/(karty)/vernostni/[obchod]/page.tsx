import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { ShopPage } from '@/components/loyalty/web/ShopPage';
import { ctx, me, shop, shopMeta } from '@/lib/loyalty/server/page';

type P = { params: Promise<{ obchod: string }> };
export const generateMetadata = async ({ params }: P) => shopMeta((await params).obchod, undefined, true);

export default async function Shop({ params }: P) {
  const { obchod } = await params;
  const [{ base, lang }, user, { program, view }] = await Promise.all([ctx(), me(), shop(obchod)]);
  const hasCard = !!user?.cards[program.id];
  return <Frame p={view}><Top p={view} base={base} lang={lang} signedIn={!!user} hasCard={hasCard} next={`/${view.slug}/karta`} /><ShopPage p={view} base={base} lang={lang} hasCard={hasCard} /><Foot p={view} base={base} lang={lang} /></Frame>;
}
