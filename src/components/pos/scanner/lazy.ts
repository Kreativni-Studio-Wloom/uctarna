/**
 * Čtečka se načítá líně: kód (a na iPhonu i WASM dekodér) se stáhne, až když
 * je zbytek pokladny hotový – v nečinnosti prohlížeče, nebo při prvním otevření.
 */
export const loadBarcodeScanner = () => import('./BarcodeScanner');

let prefetched = false;

export function prefetchBarcodeScanner(): () => void {
  if (prefetched || typeof window === 'undefined') return () => undefined;
  const run = () => {
    prefetched = true;
    void loadBarcodeScanner().catch(() => {
      prefetched = false;
    });
  };
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(run, { timeout: 8000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(run, 3000);
  return () => window.clearTimeout(id);
}
