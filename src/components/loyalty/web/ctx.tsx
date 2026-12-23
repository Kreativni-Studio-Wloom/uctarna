'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { DICT, ERRORS_EN, type Dict } from './i18n';

/* Společné věci veřejných stránek: jazyk, předpona adres a volání API. */

interface Web { base: string; lang: 'cs' | 'en'; t: Dict; href: (path: string) => string }
const Ctx = createContext<Web>({ base: '', lang: 'cs', t: DICT.cs, href: (p) => p });

export function WebProvider({ base, lang, children }: { base: string; lang: 'cs' | 'en'; children: ReactNode }) {
  return <Ctx.Provider value={{ base, lang, t: DICT[lang], href: (p) => `${base}${p}` || '/' }}>{children}</Ctx.Provider>;
}
export const useWeb = () => useContext(Ctx);

export class ApiError extends Error {
  constructor(message: string, public code: string, public status: number) { super(message); }
}
export async function call<T = Record<string, unknown>>(action: string, body: object = {}, lang: 'cs' | 'en' = 'cs'): Promise<T> {
  let r: Response;
  try {
    r = await fetch('/api/loyalty/web', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
  } catch {
    throw new ApiError(lang === 'en' ? 'You are offline. Please try again.' : 'Nejste připojení k internetu. Zkuste to znovu.', 'offline', 0);
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError((lang === 'en' ? ERRORS_EN[d.code] ?? DICT.en.failed : d.error) || DICT[lang].failed, d.code ?? 'error', r.status);
  return d as T;
}

/** Stav tlačítka, které volá server: zaneprázdnění a chyba. */
export function useAction() {
  const { lang, t } = useWeb();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error && e.name !== 'NotAllowedError' && e.name !== 'AbortError' ? e.message : e instanceof ApiError ? e.message : ''); if (!(e instanceof Error)) setError(t.failed); }
    setBusy(false);
  };
  return { busy, error, setError, run, api: <T,>(a: string, b: object = {}) => call<T>(a, b, lang) };
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useWeb();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet" aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open ? (
        <div className="sheet-in stack">
          <div className="row between"><h2>{title}</h2><button type="button" className="x" onClick={onClose} aria-label={t.close}>×</button></div>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}
export const isIos = () => typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
export const isStandalone = () => typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);
/** Passkey je vázaný na vlastní doménu karet. */
export const passkeysHere = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && ['vernostni.uctarna.eu', 'localhost'].includes(location.hostname);
export const setLangCookie = (l: 'cs' | 'en') => { document.cookie = `uct_jazyk=${l};path=/;max-age=31536000;samesite=lax`; };
