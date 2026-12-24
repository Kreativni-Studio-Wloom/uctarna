import { Legal } from '@/components/loyalty/web/Legal';
import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { DICT, day } from '@/components/loyalty/web/i18n';
import { ctx, me, shop, shopMeta } from '@/lib/loyalty/server/page';
import { programPrivacy } from '@/lib/loyalty/terms';
import { keepsFootprint } from '@/lib/loyalty/server/core';

type P = { params: Promise<{ obchod: string }> };
export const generateMetadata = async ({ params }: P) => shopMeta((await params).obchod, 'Ochrana údajů');

export default async function LegalPage({ params }: P) {
  const { obchod } = await params;
  const [{ base, lang }, user, { program, view }] = await Promise.all([ctx(), me(), shop(obchod, '/ochrana-udaju')]);
  const c = program.published!;
  return <Frame p={view}><Top p={view} base={base} lang={lang} signedIn={!!user} hasCard={!!user?.cards[program.id]} /><Legal title={DICT[lang].privacy} updated={program.publishedAt ? DICT[lang].updated(day(program.publishedAt, lang)) : ''} sections={programPrivacy(c, lang, keepsFootprint(program))} /><Foot p={view} base={base} lang={lang} /></Frame>;
}
