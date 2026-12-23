'use client';

import { useEffect, useRef, useState } from 'react';
import type { CustomerCard } from '@/lib/loyalty/server/view';
import { ApiError, call } from './ctx';

/** Živý stav karty: SSE, a když nejde, dotaz každých 8 s. Na pozadí se odpojí. */
export function useLiveCard(initial: CustomerCard, onChange?: (now: CustomerCard, before: CustomerCard) => void) {
  const [card, setCard] = useState(initial);
  const [offline, setOffline] = useState(false);
  const last = useRef(initial);
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    let es: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | undefined;
    const take = (c: CustomerCard) => {
      setOffline(false);
      if (c.updatedAt < last.current.updatedAt) return;
      const before = last.current;
      last.current = c;
      setCard(c);
      if (c.updatedAt !== before.updatedAt) cb.current?.(c, before);
    };
    const ask = () => call<{ card: CustomerCard }>('card', { slug: initial.slug }).then((r) => take(r.card)).catch((e) => { if (e instanceof ApiError && e.status === 0) setOffline(true); if (e instanceof ApiError && e.status === 401) location.reload(); });
    const stop = () => { es?.close(); es = null; clearInterval(poll); };
    const start = () => {
      stop();
      if (document.visibilityState !== 'visible') return;
      ask();
      es = new EventSource(`/api/loyalty/stream?slug=${encodeURIComponent(initial.slug)}`);
      es.onmessage = (e) => { clearInterval(poll); poll = undefined; take(JSON.parse(e.data) as CustomerCard); };
      es.addEventListener('gone', () => location.reload());
      es.onerror = () => { if (es?.readyState === EventSource.CLOSED && !poll) poll = setInterval(ask, 8000); };
    };
    const off = () => setOffline(true);
    start();
    setOffline(!navigator.onLine);
    document.addEventListener('visibilitychange', start);
    addEventListener('online', start);
    addEventListener('offline', off);
    return () => { stop(); document.removeEventListener('visibilitychange', start); removeEventListener('online', start); removeEventListener('offline', off); };
  }, [initial.slug]);
  return { card, offline };
}
