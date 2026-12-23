import { redirect } from 'next/navigation';
import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { LoginGate } from '@/components/loyalty/web/screens';
import { ctx, me, PRIVATE, safeNext } from '@/lib/loyalty/server/page';
import { programBySlug } from '@/lib/loyalty/server/programs';
import { publicProgram } from '@/lib/loyalty/server/view';

export const metadata = { title: 'Přihlášení', ...PRIVATE };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const [{ base, lang }, user, q] = await Promise.all([ctx(), me(), searchParams]);
  const next = safeNext(q.next);
  if (user) redirect(`${base}${next}`);
  // Z obchodu přichází v jeho barvách, ať je jasné, kam se člověk přihlašuje.
  const slug = /^\/([a-z0-9-]{3,40})\//.exec(next)?.[1];
  const found = slug ? await programBySlug(slug) : null;
  const p = found?.program.published ? publicProgram(found.program, undefined, lang) : null;
  return <Frame p={p}><Top p={p} base={base} lang={lang} signedIn={false} next={next} /><LoginGate next={next} slug={p?.slug} accepts={p?.accepts} /><Foot p={p} base={base} lang={lang} /></Frame>;
}
