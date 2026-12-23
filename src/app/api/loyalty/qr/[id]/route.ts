import { clientIp, HttpError, rateLimitLocal } from '@/lib/loyalty/server/core';
import { loyaltyError } from '@/lib/loyalty/server/http';
import { POSTERS, cachedImage, type PosterFormat } from '@/lib/loyalty/server/images';
import { qrFile, qrTarget } from '@/lib/loyalty/server/print';
import { getProgram } from '@/lib/loyalty/server/programs';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** GET /api/loyalty/qr/{programId}?type=png|svg|pdf&format=a4…&store= – obsahuje jen veřejnou adresu stránky. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    rateLimitLocal(`qr:${clientIp(request)}`, 30, 60);
    const q = new URL(request.url).searchParams;
    const p = await getProgram((await params).id, true);
    if (!p?.slug) throw new HttpError(404, 'not_found', 'Program nenalezen');
    const type = (['png', 'svg', 'pdf'] as const).find((t) => t === q.get('type')) ?? 'png';
    const format = (q.get('format') ?? 'a4') in POSTERS ? ((q.get('format') ?? 'a4') as PosterFormat) : 'a4';
    const storeId = q.get('store') || null;
    const cfg = p.published ?? p.draft;
    let meta = { mime: '', filename: '' };
    const names = { png: 'image/png', svg: 'image/svg+xml', pdf: 'application/pdf' };
    const { data } = await cachedImage(['qr', p.id, p.updatedAt, type, format, storeId], async () => { const f = await qrFile(p, cfg, { type, format, storeId }); meta = f; return f.data; });
    const filename = meta.filename || `qr-${qrTarget(p, storeId).label}${type === 'pdf' ? `-${format}` : ''}.${type}`;
    return new Response(new Uint8Array(data), { headers: { 'Content-Type': meta.mime || names[type], 'Content-Disposition': `${q.get('inline') ? 'inline' : 'attachment'}; filename="${filename}"`, 'Cache-Control': 'public, max-age=60' } });
  } catch (e) {
    return loyaltyError(e, 'qr');
  }
}
