'use client';

import { useEffect } from 'react';

export function CardWorker({ base }: { base: string }) {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
    navigator.serviceWorker.register('/karta-sw.js', { scope: `${base}/`, updateViaCache: 'none' }).catch(() => undefined);
  }, [base]);
  return null;
}
const tell = (m: object) => { if ('serviceWorker' in navigator) navigator.serviceWorker.ready.then((r) => r.active?.postMessage(m)).catch(() => undefined); };
export const savePageOffline = () => tell({ type: 'save', url: location.href.split(/[?#]/)[0] });
export const forgetOffline = () => tell({ type: 'forget' });
