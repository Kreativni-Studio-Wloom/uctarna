import { readAsset } from '@/lib/loyalty/server/assets';

export const runtime = 'nodejs';

/** Obrázek podniku. ID se nikdy nepřepisuje, proto má trvalou cache v CDN i v telefonu. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const w = new URL(request.url).searchParams.get('v');
  const a = await readAsset((await params).id, w === 's' ? 'small' : w === 'w' ? 'webp' : 'main');
  if (!a) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(a.data), { headers: { 'Content-Type': a.mime, 'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" } });
}
