import { requireUser } from '@/lib/eet/http';
import { getCard, qrContent } from '@/lib/loyalty/server/cards';
import { staticQr } from '@/lib/loyalty/codes';
import { cardsCol, clientIp, HttpError, rateLimitLocal, verifySign } from '@/lib/loyalty/server/core';
import { currentCustomer, loyaltyError } from '@/lib/loyalty/server/http';
import { cachedImage, cardImage, faceOf, galleryImage, iconImage, ogImage, pageImage, sampleFor, walletImage, type GalleryFormat } from '@/lib/loyalty/server/images';
import { getProgram, programBySlug, requireProgram } from '@/lib/loyalty/server/programs';
import { eanSvg, qrSvg } from '@/lib/loyalty/qr';

export const runtime = 'nodejs';
export const maxDuration = 60;

const png = (data: Buffer, etag: string, cache: string, name?: string) => new Response(new Uint8Array(data), { headers: { 'Content-Type': 'image/png', ETag: `"${etag}"`, 'Cache-Control': cache, ...(name ? { 'Content-Disposition': `inline; filename="${name}"` } : {}) } });

/**
 * GET /api/loyalty/image/{kind}
 *  og, icon – veřejné;  gallery, code – karta přihlášeného zákazníka;
 *  preview – koncept pro majitele (Bearer) nebo přes dočasný podepsaný odkaz (?t=).
 */
export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const { kind } = await params;
    const q = new URL(request.url).searchParams;
    rateLimitLocal(`img:${clientIp(request)}`, 90, 60);
    if (kind === 'og' || kind === 'icon') {
      const f = q.get('slug') ? await programBySlug(q.get('slug')!) : null;
      const c = f?.program.published ?? null;
      const size = Number(q.get('size')) === 180 ? 180 : Number(q.get('size')) === 192 ? 192 : 512;
      const r = await cachedImage([kind, f?.program.id ?? '', f?.program.version ?? 0, size], () => (kind === 'og' ? ogImage(c) : iconImage(c, size)));
      return png(r.data, r.etag, 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
    }
    if (kind === 'gallery' || kind === 'code') {
      const [s, f] = await Promise.all([currentCustomer(), programBySlug(q.get('slug') ?? '')]);
      const cardId = s && f ? s.customer.cards[f.program.id] : null;
      const card = cardId ? await getCard(f!.program.id, cardId) : null;
      if (!card || !f || card.status !== 'active') throw new HttpError(404, 'no_card', 'Karta nenalezena');
      const c = f.program.published ?? f.program.draft;
      if (kind === 'code') {
        const sharp = (await import('sharp')).default;
        const isQr = q.get('type') === 'qr';
        // Obrázek se nemění, proto do něj proměnlivý QR nejde – u takového programu zbývá čárový kód.
        const svg = isQr && !c.dynamicQr ? qrSvg(qrContent(card, c), { size: 1000 }) : eanSvg(card.number, { module: 10, height: 420 });
        const data = await sharp(Buffer.from(svg)).extend({ top: 40, bottom: 40, left: 40, right: 40, background: '#ffffff' }).png().toBuffer();
        return png(data, 'x', 'private, no-store', `karta-${f.program.slug}.png`);
      }
      const format: GalleryFormat = q.get('format') === 'phone' ? 'phone' : 'card';
      const hideName = q.get('name') === '0';
      const cfg = c.dynamicQr ? { ...c, design: { ...c.design, gallery: { ...c.design.gallery, code: 'ean' as const } } } : c;
      const face = faceOf(card, staticQr(card.token));
      const r = await cachedImage(['gallery', f.program.id, f.program.version, format, hideName, card.number, card.token, card.name, c.design.gallery.showDate ? [face.balance, new Date().toDateString()] : 0], () => galleryImage(f.program, cfg, face, format, { hideName }));
      if (card.galleryVersion !== f.program.version) await cardsCol(f.program.id).doc(card.id).update({ galleryVersion: f.program.version });
      return png(r.data, r.etag, 'private, no-store', `vernostni-karta-${f.program.slug}.png`);
    }
    if (kind === 'preview') {
      const pid = q.get('p') ?? '';
      const t = q.get('t');
      let p;
      if (t) {
        const [exp, sig] = t.split('.');
        if (Number(exp) < Date.now() || !verifySign('preview', `${pid}:${exp}`, sig)) throw new HttpError(403, 'expired', 'Platnost náhledu vypršela.');
        p = await getProgram(pid, true);
      } else p = await requireProgram(await requireUser(request), pid);
      if (!p) throw new HttpError(404, 'not_found', 'Program nenalezen');
      const prog = p;
      const what = q.get('what') ?? 'card';
      const c = p.draft;
      const r = await cachedImage(['preview', p.id, p.draftRev, what], () => preview(prog, c, what));
      return png(r.data, r.etag, 'private, no-store');
    }
    throw new HttpError(404, 'not_found', 'Obrázek nenalezen');
  } catch (e) {
    return loyaltyError(e, 'image');
  }
}
function preview(p: Parameters<typeof galleryImage>[0], c: Parameters<typeof cardImage>[0], what: string) {
  switch (what) {
    case 'page-mobile': return pageImage(p, c, 'mobile');
    case 'page-desktop': return pageImage(p, c, 'desktop');
    case 'gallery-card': return galleryImage(p, c, sampleFor(c), 'card');
    case 'gallery-phone': return galleryImage(p, c, sampleFor(c), 'phone');
    case 'wallet': return walletImage(p, c);
    default: return cardImage(c);
  }
}
