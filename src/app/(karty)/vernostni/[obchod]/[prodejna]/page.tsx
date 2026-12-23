import { notFound } from 'next/navigation';
import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { ShopPage } from '@/components/loyalty/web/ShopPage';
import { ctx, me, shop, shopMeta } from '@/lib/loyalty/server/page';

type P = { params: Promise<{ obchod: string; prodejna: string }> };
export const generateMetadata = async ({ params }: P) => shopMeta((await params).obchod);

/** Stránka prodejny: registrace odsud se zapíše s jejím jménem. */
export default async function StorePage({ params }: P) {
  const { obchod, prodejna } = await params;
  const [{ base, lang }, user, { program, view }] = await Promise.all([ctx(), me(), shop(obchod, `/${prodejna}`)]);
  const store = view.stores.find((s) => s.slug === prodejna);
  if (!store) notFound();
  const hasCard = !!user?.cards[program.id];
  return <Frame p={view}><Top p={view} base={base} lang={lang} signedIn={!!user} hasCard={hasCard} next={`/${view.slug}/karta`} /><ShopPage p={view} base={base} lang={lang} hasCard={hasCard} store={store} /><Foot p={view} base={base} lang={lang} /></Frame>;
}
