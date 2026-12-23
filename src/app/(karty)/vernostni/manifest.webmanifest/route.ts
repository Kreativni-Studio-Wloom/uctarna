import { linkBase } from '@/lib/loyalty/server/http';

export async function GET() {
  const base = await linkBase();
  const icon = (s: number) => `/api/loyalty/image/icon?size=${s}`;
  return Response.json(
    { id: `${base}/moje-karty`, name: 'Věrnostní karty Účtárna', short_name: 'Moje karty', lang: 'cs', start_url: `${base}/moje-karty`, scope: `${base}/`, display: 'standalone', background_color: '#E9EDF8', theme_color: '#E9EDF8', icons: [{ src: icon(192), sizes: '192x192', type: 'image/png' }, { src: icon(512), sizes: '512x512', type: 'image/png' }] },
    { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' } }
  );
}
