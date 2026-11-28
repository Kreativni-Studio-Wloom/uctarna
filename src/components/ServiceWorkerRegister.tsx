'use client';

import { useEffect } from 'react';

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    // Ve vývoji nemají soubory v /_next/static/ hash v názvu – service worker (cache-first)
    // by servíroval starý kód i po úpravě. Ve vývoji ho proto odregistrujeme a smažeme cache.
    if (process.env.NODE_ENV !== 'production') {
      void navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => void r.unregister()));
      if ('caches' in window) void caches.keys().then((keys) => keys.forEach((k) => void caches.delete(k)));
      return;
    }

    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch((error) => {
        console.warn('Service worker registration failed:', error);
      });
  }, []);

  return null;
}
