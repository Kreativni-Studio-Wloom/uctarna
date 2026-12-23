import { cardsCol, type CardDoc } from '@/lib/loyalty/server/core';
import { currentCustomer } from '@/lib/loyalty/server/http';
import { getProgram, programBySlug } from '@/lib/loyalty/server/programs';
import { customerCard } from '@/lib/loyalty/server/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** GET /api/loyalty/stream?slug= – živý stav karty (SSE). Spojení trvá 55 s, prohlížeč naváže další. */
export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get('slug') ?? '';
  const [s, found] = await Promise.all([currentCustomer(), programBySlug(slug)]);
  const cardId = s && found ? s.customer.cards[found.program.id] : null;
  // 204 zastaví automatické obnovování spojení.
  if (!cardId || !found) return new Response(null, { status: 204 });
  const pid = found.program.id;
  const enc = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream({
    start(ctrl) {
      let closed = false;
      const send = (t: string) => { if (!closed) try { ctrl.enqueue(enc.encode(t)); } catch { stop(); } };
      send('retry: 1000\n\n');
      const off = cardsCol(pid).doc(cardId).onSnapshot(async (snap) => {
        const c = snap.data() as CardDoc | undefined;
        if (!c || c.status === 'deleted') return send('event: gone\ndata: {}\n\n');
        const p = await getProgram(pid);
        if (p) send(`data: ${JSON.stringify(customerCard(p, c))}\n\n`);
      }, () => stop());
      const beat = setInterval(() => send(': ok\n\n'), 20_000);
      const end = setTimeout(() => stop(), 55_000);
      stop = () => { if (closed) return; closed = true; off(); clearInterval(beat); clearTimeout(end); try { ctrl.close(); } catch { /* už zavřeno */ } };
      request.signal.addEventListener('abort', () => stop());
    },
    cancel() { stop(); },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
}
