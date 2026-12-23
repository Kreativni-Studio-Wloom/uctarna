import { LOYALTY_URL } from '@/lib/loyalty/config';
import { col, type ProgramDoc } from '@/lib/loyalty/server/core';

export const dynamic = 'force-dynamic';

/** Jen úvodní stránky běžících obchodů. */
export async function GET() {
  const s = await col.programs().where('status', '==', 'active').select('slug', 'updatedAt').limit(5000).get();
  const urls = s.docs.map((d) => d.data() as ProgramDoc).filter((p) => p.slug).map((p) => `<url><loc>${LOYALTY_URL}/${p.slug}</loc><lastmod>${p.updatedAt.slice(0, 10)}</lastmod></url>`);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${LOYALTY_URL}/</loc></url>${urls.join('')}</urlset>`, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, s-maxage=3600' } });
}
