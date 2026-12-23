import { LOYALTY_URL } from '@/lib/loyalty/config';

export const GET = () => new Response(`User-agent: *\nAllow: /\nDisallow: /moje-karty\nDisallow: /ucet\nDisallow: /prihlaseni\nDisallow: /*/karta\nDisallow: /*/historie\nSitemap: ${LOYALTY_URL}/sitemap.xml\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
