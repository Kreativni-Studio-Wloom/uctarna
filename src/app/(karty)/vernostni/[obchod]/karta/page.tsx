import { redirect } from 'next/navigation';
import { CardScreen } from '@/components/loyalty/web/CardScreen';
import { Frame, Top } from '@/components/loyalty/web/Frame';
import { LoginGate, Tabs } from '@/components/loyalty/web/screens';
import { account, ctx, me, shop, shopMeta } from '@/lib/loyalty/server/page';

type P = { params: Promise<{ obchod: string }>; searchParams: Promise<{ nova?: string }> };
export const generateMetadata = async ({ params }: P) => shopMeta((await params).obchod, 'Karta');

export default async function CardPage({ params, searchParams }: P) {
  const [{ obchod }, q, { base, lang }, user] = await Promise.all([params, searchParams, ctx(), me()]);
  const { view } = await shop(obchod, '/karta');
  if (!user) return <Frame p={view}><Top p={view} base={base} lang={lang} signedIn={false} next={`/${view.slug}/karta`} /><LoginGate next={`/${view.slug}/karta`} slug={view.slug} accepts={view.accepts} /></Frame>;
  const acc = await account(user);
  const mine = acc.cards.find((c) => c.program.slug === view.slug);
  if (!mine) redirect(`${base}/${view.slug}${view.accepts ? '/registrace' : ''}`);
  return <Frame p={view}><Top p={view} base={base} lang={lang} signedIn /><CardScreen key={mine.card.id} card={mine.card} program={view} me={acc} isNew={q.nova === '1'} /><Tabs p={view} current="card" /></Frame>;
}
