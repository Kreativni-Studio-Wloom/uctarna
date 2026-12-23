import { notFound } from 'next/navigation';
import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { Unsubscribe } from '@/components/loyalty/web/screens';
import { ctx, PRIVATE } from '@/lib/loyalty/server/page';

export const metadata = { title: 'Odhlášení nabídek', ...PRIVATE };

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ p?: string; c?: string; s?: string }> }) {
  const [{ base, lang }, q] = await Promise.all([ctx(), searchParams]);
  if (!q.p || !q.c || !q.s) notFound();
  return <Frame><Top base={base} lang={lang} signedIn={false} /><Unsubscribe p={q.p} c={q.c} s={q.s} /><Foot base={base} lang={lang} /></Frame>;
}
