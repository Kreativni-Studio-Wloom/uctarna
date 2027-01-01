import { redirect } from 'next/navigation';
import { Frame, Top } from '@/components/loyalty/web/Frame';
import { DICT } from '@/components/loyalty/web/i18n';
import { History, LoginGate, Tabs } from '@/components/loyalty/web/screens';
import { cardHistory } from '@/lib/loyalty/server/cards';
import { ctx, me, shop, shopMeta } from '@/lib/loyalty/server/page';
import { customerTx } from '@/lib/loyalty/server/view';

type P = { params: Promise<{ obchod: string }> };
export const generateMetadata = async ({ params }: P) => shopMeta((await params).obchod, 'Historie');

export default async function HistoryPage({ params }: P) {
  const { obchod } = await params;
  const [{ base, lang }, user, { program, view }] = await Promise.all([ctx(), me(), shop(obchod, '/historie')]);
  const next = `/${view.slug}/historie`;
  if (!user) return <Frame p={view}><Top p={view} base={base} lang={lang} signedIn={false} next={next} /><LoginGate next={next} slug={view.slug} accepts={view.accepts} /></Frame>;
  const cardId = user.cards[program.id];
  if (!cardId) redirect(`${base}/${view.slug}`);
  const list = await cardHistory(program.id, cardId, 30);
  return (
    <Frame p={view}><Top p={view} base={base} lang={lang} signedIn />
      <main className="cardpage"><div className="wrap narrow stack"><h1>{DICT[lang].history}</h1><History slug={view.slug} first={list.map(x => customerTx(x, program))} next={list.length === 30 ? list[29].at : null} /></div></main>
      <Tabs p={view} current="history" />
    </Frame>
  );
}
