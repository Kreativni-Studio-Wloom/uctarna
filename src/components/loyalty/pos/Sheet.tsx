'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'react-qr-code';
import { ArrowLeft, ChevronRight, Loader2, ScanBarcode, UserPlus, X } from 'lucide-react';
import type { PosCard } from '@/lib/loyalty/server/cards';
import { formatBalance } from '@/lib/loyalty/units';
import { posCall, posSession, type LoyaltyApiError } from './api';
import { fieldCls, PinField, primaryCls, quietCls } from './Pin';

type Hit = { cardId: string; name: string; contact: string; number: string; status: string; balance: number; unit: 'points' | 'stamps' };

/**
 * Najít zákazníka, nebo mu založit kartu. Používá ho košík i detail dokladu (dodatečné přiřazení);
 * co se s vybranou kartou stane, rozhoduje `onPick`.
 */
export function CustomerSheet(p: {
  storeId: string;
  view?: 'search' | 'create';
  number?: string;
  title?: string;
  /** Slib může skončit chybou; `pin_required` si okno samo vyžádá */
  onPick: (cardId: string, pin?: string) => Promise<unknown>;
  /** Založená karta je rovnou rezervovaná pro tuto pokladnu */
  onCreated?: (card: PosCard) => void;
  onScan?: () => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<'search' | 'create' | 'invite'>(p.view ?? 'search');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Hit | null>(null);
  const [pin, setPin] = useState('');
  const [askPin, setAskPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', email: '', balance: '' });
  const [transfer, setTransfer] = useState(false);
  const [invite, setInvite] = useState<{ url: string; sent: boolean; name: string; email: string } | null>(null);
  const made = useRef<{ card: PosCard; inviteUrl: string; sent: boolean } | null>(null);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(p.onClose);
  close.current = p.onClose;

  useEffect(() => {
    const term = q.trim();
    const n = ++seq.current;
    if (term.length < 3) { setHits(null); setLoading(false); setError(''); return; }
    setLoading(true);
    const t = window.setTimeout(() => {
      posCall<{ results: Hit[] }>(p.storeId, 'search', { q: term })
        .then((r) => { if (n === seq.current) { setHits(r.results); setError(''); } })
        .catch((e) => { if (n === seq.current) { setHits(null); setError((e as Error).message); } })
        .finally(() => { if (n === seq.current) setLoading(false); });
    }, 250);
    return () => window.clearTimeout(t);
  }, [q, p.storeId]);

  // Escape zavírá, Tab zůstává v okně.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); }
      if (e.key !== 'Tab' || !box.current) return;
      const f = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),a[href]')];
      const [first, last] = [f[0], f[f.length - 1]];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); back?.focus?.(); };
  }, []);

  const guard = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) {
      const code = (e as LoyaltyApiError).code;
      if (code === 'pin_required') setAskPin(true);
      else { setError((e as Error).message); if (code === 'bad_pin') setPin(''); }
    } finally { setBusy(false); }
  };
  const pick = (h: Hit, withPin?: string) => {
    setPicked(h);
    void guard(async () => {
      // Naskenovaná prázdná karta se rovnou spáruje s nalezeným zákazníkem.
      if (p.number) await posCall(p.storeId, 'pair', { cardId: h.cardId, number: p.number });
      await p.onPick(h.cardId, withPin);
      p.onClose();
    });
  };
  const create = () => guard(async () => {
    // Když si PIN vyžádá až přiřazení, karta už existuje a podruhé se nezakládá.
    const r = made.current ??= await posCall<{ card: PosCard; inviteUrl: string; sent: boolean }>(p.storeId, 'create', {
      name: form.name, phone: form.phone, email: form.email.trim(), initialBalance: transfer ? Number(form.balance) || 0 : 0, session: posSession(),
      ...(p.number ? { number: p.number } : {}), ...(pin ? { pin } : {}),
    });
    if (p.onCreated) p.onCreated(r.card); else await p.onPick(r.card.cardId, pin || undefined);
    setInvite({ url: r.inviteUrl, sent: r.sent, name: r.card.name, email: form.email.trim() });
    setView('invite');
  });
  const startCreate = () => {
    const s = q.trim();
    // Co už pokladní napsala do hledání, nemusí psát znovu.
    setForm((f) => ({ ...f, ...(s.includes('@') ? { email: s } : /^[+\d\s]{6,}$/.test(s) ? { phone: s } : s ? { name: s } : {}) }));
    setError('');
    setAskPin(false);
    setView('create');
  };
  const title = view === 'invite' ? 'Karta je založená' : view === 'create' ? (p.number ? 'Nová fyzická karta' : 'Nový zákazník') : p.title ?? (p.number ? 'Komu karta patří?' : 'Zákazník');

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={p.onClose}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white dark:bg-gray-800 sm:rounded-2xl">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
          {view === 'create' && <button type="button" onClick={() => { setView('search'); setError(''); setAskPin(false); }} aria-label="Zpět na hledání" className="-ml-2 flex h-10 w-10 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"><ArrowLeft className="h-5 w-5" /></button>}
          <h3 className="flex-1 text-lg font-semibold text-gray-900 dark:text-white">{title}</h3>
          <button type="button" onClick={p.onClose} aria-label="Zavřít" className="-mr-2 flex h-10 w-10 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"><X className="h-5 w-5" /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {view === 'search' && (
            <div className="space-y-3">
              <input value={q} onChange={(e) => { setQ(e.target.value); setPicked(null); setAskPin(false); }} autoFocus autoComplete="off" enterKeyHint="search" placeholder="Telefon, e-mail, jméno nebo číslo karty" aria-label="Hledat zákazníka" className={fieldCls} />
              {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
              {askPin && picked && (
                <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); pick(picked, pin); }}>
                  <PinField value={pin} onChange={setPin} />
                  <button type="submit" disabled={busy || pin.length < 4} className={`${primaryCls} w-full`}>Přiřadit: {picked.name}</button>
                </form>
              )}
              {!askPin && (loading && !hits ? (
                <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
              ) : hits?.length ? (
                <ul className="divide-y divide-gray-200 overflow-hidden rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                  {hits.map((h) => (
                    <li key={h.cardId}>
                      <button type="button" disabled={busy || h.status === 'blocked'} onClick={() => pick(h)} className="flex min-h-[56px] w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-50 disabled:opacity-60 dark:hover:bg-gray-700">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-gray-900 dark:text-white">{h.name}</span>
                          <span className="block truncate text-xs text-gray-600 dark:text-gray-300">{h.status === 'blocked' ? 'Karta je zablokovaná' : [h.contact, `karta …${h.number.slice(-4)}`].filter(Boolean).join(' · ')}</span>
                        </span>
                        <span className="flex-shrink-0 text-xs font-medium tabular-nums text-gray-700 dark:text-gray-200">{formatBalance(h.balance, h.unit)}</span>
                        {busy && picked?.cardId === h.cardId ? <Loader2 className="h-4 w-4 animate-spin text-gray-400" /> : <ChevronRight className="h-4 w-4 text-gray-400" />}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : hits ? (
                <p className="py-3 text-center text-sm text-gray-600 dark:text-gray-300">Nikoho takového tu nemáme.</p>
              ) : null)}
              <div className="grid gap-2 pt-1 sm:grid-cols-2">
                {p.onScan && <button type="button" onClick={p.onScan} className={quietCls}><ScanBarcode className="h-4 w-4" />Skenovat kartu</button>}
                <button type="button" onClick={startCreate} className={`${hits && !hits.length ? primaryCls : quietCls} ${p.onScan ? '' : 'sm:col-span-2'}`}><UserPlus className="h-4 w-4" />Nový zákazník</button>
              </div>
            </div>
          )}

          {view === 'create' && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void create(); }}>
              {p.number && <p className="text-sm text-gray-600 dark:text-gray-300">Karta <span className="font-mono">{p.number}</span> ještě nikomu nepatří. Vyplňte, čí bude, nebo <button type="button" onClick={() => setView('search')} className="font-medium text-brand-700 underline dark:text-brand-300">najděte zákazníka</button>, který už u vás je.</p>}
              <Field label="Jméno"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus maxLength={80} autoComplete="off" className={fieldCls} /></Field>
              <Field label="Telefon"><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputMode="tel" maxLength={30} autoComplete="off" className={fieldCls} /></Field>
              <Field label="E-mail" hint="Pošleme na něj kartu a kód. Sleva pro nové zákazníky platí po potvrzení."><input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} type="email" maxLength={120} autoComplete="off" autoCapitalize="none" className={fieldCls} /></Field>
              {transfer ? (
                <Field label="Stav z papírové kartičky" hint="Kolik razítek nebo bodů už zákazník má."><input value={form.balance} onChange={(e) => setForm({ ...form, balance: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" className={fieldCls} /></Field>
              ) : (
                <button type="button" onClick={() => setTransfer(true)} className="min-h-[40px] text-sm font-medium text-brand-700 underline dark:text-brand-300">Převést stav z papírové kartičky</button>
              )}
              {askPin && <PinField value={pin} onChange={setPin} />}
              {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
              <button type="submit" disabled={busy || !form.name.trim() || (!form.phone.trim() && !form.email.trim() && !p.number) || (askPin && pin.length < 4)} className={`${primaryCls} w-full`}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Založit kartu</button>
              <p className="text-xs text-gray-600 dark:text-gray-300">Stačí telefon, nebo e-mail. Podmínky a případný souhlas s nabídkami si zákazník potvrdí sám v telefonu.</p>
            </form>
          )}

          {view === 'invite' && invite && (
            <div className="space-y-4 text-center">
              <p className="text-sm text-gray-700 dark:text-gray-200">{invite.sent ? <>Kartu a ověřovací kód jsme poslali na <strong>{invite.email}</strong>. </> : null}Kartu si může zákazník otevřít i hned: ať namíří foťák na tento kód.</p>
              <div className="mx-auto w-48 rounded-lg bg-white p-3 ring-1 ring-gray-200"><QRCode value={invite.url} size={168} style={{ width: '100%', height: 'auto' }} /></div>
              <p className="text-xs text-gray-600 dark:text-gray-300">Nákup se {invite.name} započítá i bez toho.</p>
              <button type="button" onClick={p.onClose} className={`${primaryCls} w-full`}>Pokračovat v nákupu</button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">{label}<span className="mt-1 block font-normal">{children}</span>{hint && <span className="mt-1 block text-xs font-normal text-gray-600 dark:text-gray-400">{hint}</span>}</label>;
}
