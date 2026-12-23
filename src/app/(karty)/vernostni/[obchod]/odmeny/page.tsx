import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { DICT, amount } from '@/components/loyalty/web/i18n';
import { Tabs } from '@/components/loyalty/web/screens';
import { Bonuses, Coupons, Levels } from '@/components/loyalty/web/ShopPage';
import { getCard } from '@/lib/loyalty/server/cards';
import { ctx, me, shop, shopMeta } from '@/lib/loyalty/server/page';
import { customerCard } from '@/lib/loyalty/server/view';

type P = { params: Promise<{ obchod: string }> };
export const generateMetadata = async ({ params }: P) => shopMeta((await params).obchod, 'Odměny');

export default async function RewardsPage({ params }: P) {
  const { obchod } = await params;
  const [{ base, lang }, user, { program, view }] = await Promise.all([ctx(), me(), shop(obchod, '/odmeny')]);
  const t = DICT[lang];
  const doc = user?.cards[program.id] ? await getCard(program.id, user.cards[program.id]) : null;
  const card = doc && doc.status !== 'deleted' ? customerCard(program, doc) : null;
  return (
    <Frame p={view}>
      <Top p={view} base={base} lang={lang} signedIn={!!user} next={`/${view.slug}/karta`} />
      <main className="cardpage"><div className="wrap" style={{ display: 'grid', gap: 28 }}>
        <div className="row between" style={{ flexWrap: 'wrap', alignItems: 'baseline' }}><h1>{t.tabs.rewards}</h1>{card ? <p className="hf num" style={{ fontSize: '1.4rem' }}>{amount(card.balance, card.unit, lang)}</p> : null}</div>
        <div className="stack"><Coupons p={view} lang={lang} ready={card?.available} /></div>
        <Levels p={view} lang={lang} current={card?.tier?.id} />
        <Bonuses p={view} lang={lang} />
      </div></main>
      {card ? <Tabs p={view} current="rewards" /> : <Foot p={view} base={base} lang={lang} />}
    </Frame>
  );
}
