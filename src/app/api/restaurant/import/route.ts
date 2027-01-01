import { APICallError, NoObjectGeneratedError, RetryError } from 'ai';
import { NextResponse } from 'next/server';
import { prepareInput, recognize, type Input } from './recognize';
import { adminAuth } from '@/lib/firebase-admin';
import { assertEmailVerified, requireUser } from '@/lib/eet/http';
import { resolveStoreAccess } from '@/lib/employees/server';
import { HttpError, rateLimit } from '@/lib/loyalty/server/core';

export const runtime = 'nodejs';
export const maxDuration = 120;

const MAX_UPLOAD_BYTES = 6 * 1024 * 1024; // 6 MB
const ALLOWED_MEDIA_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
type AllowedMediaType = (typeof ALLOWED_MEDIA_TYPES)[number];

function jsonReply(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function isAllowedMediaType(value: string): value is AllowedMediaType {
  return (ALLOWED_MEDIA_TYPES as readonly string[]).includes(value);
}

function matchesMagicBytes(buf: Buffer, mediaType: AllowedMediaType): boolean {
  if (mediaType === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mediaType === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mediaType === 'application/pdf') {
    return (
      buf.length >= 5 &&
      buf[0] === 0x25 &&
      buf[1] === 0x50 &&
      buf[2] === 0x44 &&
      buf[3] === 0x46 &&
      buf[4] === 0x2d
    );
  }
  return false;
}

export async function POST(request: Request) {
  try {
    // 1. Ověření přihlášeného uživatele a výhradně vlastníka prodejny.
    const uid = await requireUser(request);
    const storeId = request.headers.get('x-store-id')?.trim();
    if (!storeId) {
      return jsonReply({ error: 'Chybí ID prodejny.' }, 400);
    }
    const requestedOwnerUid = request.headers.get('x-store-owner')?.trim() || undefined;
    const access = await resolveStoreAccess(uid, storeId, requestedOwnerUid, { ownerOnly: true });
    if (access.store.type !== 'restaurant') return jsonReply({ error: 'Pouze pro restaurace.' }, 403);
    assertEmailVerified(await adminAuth.getUser(uid));

    // 2. Kontrola typu a velikosti souboru (jen JPG, PNG, PDF do 6 MB).
    const mediaType = (request.headers.get('content-type')?.split(';')[0] ?? '').trim().toLowerCase();
    if (!isAllowedMediaType(mediaType)) {
      return jsonReply({ error: 'Podporované jsou jen soubory JPG, PNG nebo PDF.' }, 415);
    }

    const declaredLen = Number(request.headers.get('content-length') ?? 0);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_UPLOAD_BYTES) {
      return jsonReply({ error: 'Soubor je příliš velký. Maximální velikost je 6 MB.' }, 413);
    }

    const rawBuffer = Buffer.from(await request.arrayBuffer());
    if (!rawBuffer.length) {
      return jsonReply({ error: 'Nahraný soubor je prázdný.' }, 400);
    }
    if (rawBuffer.length > MAX_UPLOAD_BYTES) {
      return jsonReply({ error: 'Soubor je příliš velký. Maximální velikost je 6 MB.' }, 413);
    }
    if (!matchesMagicBytes(rawBuffer, mediaType)) {
      return jsonReply({ error: 'Obsah souboru neodpovídá zvolenému formátu (JPG, PNG nebo PDF).' }, 400);
    }

    // 3. Sanitizace obrázku v paměti (bez ukládání na disk ani do databáze; odstranění EXIF/GPS).
    let input: Input;
    try {
      input = await prepareInput({ mediaType, data: rawBuffer });
    } catch {
      return jsonReply({ error: 'Obrázek nelze otevřít. Zkuste JPG nebo PNG do 25 megapixelů.' }, 400);
    }
    if (!process.env.ANTHROPIC_API_KEY?.trim()) {
      return jsonReply({ error: 'AI import není na serveru nastaven. Chybí klíč k AI službě.' }, 503);
    }
    await rateLimit('restaurant-import:' + uid, 20, 86400);

    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(110_000)]);
    const proposal = await recognize(input, signal);
    if (!proposal.rooms.length) {
      return jsonReply(
        {
          error:
            'Ani při druhém pokusu nebyly vidět stoly ani prvky plánku. Zkuste vyfotit sál zpoza baru tak, aby byly vidět desky stolů a židle, nebo nahrajte náčrt.',
        },
        422,
      );
    }
    return jsonReply(proposal);
  } catch (e) {
    if (e instanceof HttpError) {
      return jsonReply({ error: e.message, code: e.code }, e.status);
    }
    const error = RetryError.isInstance(e) ? e.lastError : e;
    if (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)) {
      return jsonReply({ error: 'Zpracování trvalo příliš dlouho. Zkuste nahrát jednu místnost.' }, 504);
    }
    // Chyby SDK mohou obsahovat celý podklad. Logujeme pouze typ a stav.
    const status = APICallError.isInstance(error) ? error.statusCode : undefined;
    console.error('restaurant/import', { status, type: error instanceof Error ? error.name : 'unknown' });
    if (status === 401 || status === 403 || status === 404) {
      return jsonReply(
        { error: 'AI služba není dostupná. Zkontrolujte na serveru přístupový klíč a nastavení modelu.' },
        503,
      );
    }
    if (status === 429 || status === 529) {
      return jsonReply({ error: 'AI služba je vytížená. Zkuste to za chvíli znovu.' }, 503);
    }
    if (NoObjectGeneratedError.isInstance(error)) {
      return jsonReply({ error: 'AI nedokončila návrh plánku. Zkuste nahrát jednu místnost po druhé.' }, 502);
    }
    return jsonReply({ error: 'Při zpracování na serveru došlo k chybě. Zkuste import zopakovat.' }, 502);
  }
}
