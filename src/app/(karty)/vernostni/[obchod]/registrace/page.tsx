import { redirect } from 'next/navigation';
import Link from 'next/link';
import { CardView } from '@/components/loyalty/web/CardView';
import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { DICT, unit } from '@/components/loyalty/web/i18n';
import { RegisterForm } from '@/components/loyalty/web/RegisterForm';
import { claimInfo } from '@/lib/loyalty/server/customers';
import { ctx, me, shop, shopMeta } from '@/lib/loyalty/server/page';

type P = { params: Promise<{ obchod: string }>; searchParams: Promise<{ pozvanka?: string; doporuceni?: string; prodejna?: string }> };
export const generateMetadata = async ({ params }: P) => ({ ...(await shopMeta((await params).obchod, 'Registrace')), referrer: 'no-referrer' as const });

export default async function RegisterPage({ params, searchParams }: P) {
  const [{ obchod }, q, { base, lang }, user] = await Promise.all([params, searchParams, ctx(), me()]);
  const { program, view } = await shop(obchod, '/registrace');
  const t = DICT[lang];
  const invite = q.pozvanka ? await claimInfo(program, q.pozvanka) : null;
  const claim = invite?.card;
  if (user?.cards[program.id] && !claim) redirect(`${base}/${view.slug}/karta`);
  const start = claim?.state.balance ?? 0;
  return (
    <Frame p={view}>
      <Top p={view} base={base} lang={lang} signedIn={!!user} next={`/${view.slug}/karta`} />
      <main className="cardpage"><div className="wrap two">
        <div className="stick in" aria-hidden="true"><CardView p={view} face={{ name: claim?.name || user?.name || '', balance: start, unitLabel: unit(start, view.mode, lang) }} /></div>
        <div className="stack in narrow" style={{ ['--n' as string]: 1 }}>
          <h1>{user ? t.addCard : t.register}</h1>
          {view.accepts || claim ? (
            <>
              <p>{claim ? t.claim : q.doporuceni && view.referral ? t.referredBy : user ? '' : t.registerLead}</p>
              <RegisterForm p={view} me={user ? { name: user.name } : null} store={q.prodejna} referral={q.doporuceni && /^[A-Za-z0-9]{10,40}$/.test(q.doporuceni) ? q.doporuceni : undefined} claim={claim ? q.pozvanka : undefined} claimName={claim?.name} claimEmail={invite?.email} />
            </>
          ) : <p><b>{t.programOff}.</b> {t.programOffText}</p>}
          {user ? null : <p>{t.haveCard} <Link href={`${base}/prihlaseni?next=/${view.slug}/karta`}><b>{t.signIn}</b></Link></p>}
        </div>
      </div></main>
      <Foot p={view} base={base} lang={lang} />
    </Frame>
  );
}
