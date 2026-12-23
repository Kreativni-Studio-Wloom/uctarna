'use client';

import { useEffect, useRef } from 'react';

/** Ruční čtečky (USB/Bluetooth) píšou jako klávesnice – znaky chodí rychleji než od člověka. */
const MAX_KEY_GAP_MS = 45;
const MIN_LENGTH = 6;

/**
 * Zachytí kód z ruční čtečky, která „píše“ znaky a končí Enterem.
 * Mimo textová pole se kód zachytí celý; v poli označeném data-scanner-input
 * (vyhledávání v pokladně) se předá také a pole si ho může vyčistit.
 * Jiná textová pole se ignorují, aby se nerozbilo psaní.
 */
export function useHardwareScanner(onScan: (code: string) => void, enabled = true): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    let buffer = '';
    let lastAt = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const inField =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (inField && !target!.hasAttribute('data-scanner-input')) {
        buffer = '';
        return;
      }

      const now = performance.now();
      if (now - lastAt > MAX_KEY_GAP_MS) buffer = '';
      lastAt = now;

      if (e.key === 'Enter') {
        if (buffer.length >= MIN_LENGTH) {
          const code = buffer;
          buffer = '';
          e.preventDefault();
          onScanRef.current(code);
        }
        buffer = '';
        return;
      }
      if (e.key.length === 1 && /[0-9A-Za-z]/.test(e.key)) buffer += e.key;
      // Na české klávesnici pošle čtečka místo číslic horní řady „+ěščřžýáí“; rozhoduje fyzická klávesa.
      else if (!e.shiftKey && /^Digit\d$/.test(e.code)) buffer += e.code.slice(5);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [enabled]);
}
