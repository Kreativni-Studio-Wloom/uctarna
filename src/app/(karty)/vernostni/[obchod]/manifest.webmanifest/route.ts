import { linkBase } from '@/lib/loyalty/server/http';
import { programBySlug } from '@/lib/loyalty/server/programs';

/** Aplikace na plochu pro konkrétní obchod: jeho ikona, jméno a barvy, otevře rovnou kartu. */
export async function GET(_: Request, { params }: { params: Promise<{ obchod: string }> }) {
  const r = await programBySlug((await params).obchod);
  const c = r?.program.published;
  if (!r || !c) return new Response('Not found', { status: 404 });
  const base = await linkBase();
  const root = `${base}/${r.program.slug}`;
  const icon = (size: number) => `/api/loyalty/image/icon?slug=${r.program.slug}&size=${size}&v=${r.program.version}`;
  return Response.json(
    { id: `${root}/karta`, name: c.name, short_name: c.name.slice(0, 14), lang: 'cs', start_url: `${root}/karta`, scope: `${root}/`, display: 'standalone', background_color: c.design.colors.background, theme_color: c.design.colors.background, icons: [{ src: icon(192), sizes: '192x192', type: 'image/png' }, { src: icon(512), sizes: '512x512', type: 'image/png' }, { src: icon(512), sizes: '512x512', type: 'image/png', purpose: 'maskable' }] },
    { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' } }
  );
}
