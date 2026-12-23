import { redirect } from 'next/navigation';
import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { ConfirmLink } from '@/components/loyalty/web/screens';
import { ctx, me, PRIVATE, safeNext } from '@/lib/loyalty/server/page';

export const metadata = { title: 'Potvrzení e-mailu', referrer: 'no-referrer' as const, ...PRIVATE };

export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ o?: string; t?: string; next?: string }> }) {
  const [{ base, lang }, user, q] = await Promise.all([ctx(), me(), searchParams]);
  if (!q.o || !q.t) redirect(`${base}/prihlaseni`);
  return <Frame><Top base={base} lang={lang} signedIn={!!user} /><ConfirmLink id={q.o} token={q.t} next={safeNext(q.next)} /><Foot base={base} lang={lang} /></Frame>;
}
