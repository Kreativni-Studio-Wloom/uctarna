'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Switch } from '@/components/eet/Switch';
import { useAdmin } from './data';

/* Stavebnice administrace věrnostních karet ve stylu Nastavení. */

export const inputClass = 'w-full min-h-[44px] px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white';
export const mutedClass = 'text-sm text-gray-600 dark:text-gray-400';

export function Section({ title, hint, action, children }: { title: string; hint?: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div className="min-w-0"><h3 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>{hint ? <p className={`${mutedClass} mt-0.5 max-w-prose`}>{hint}</p> : null}</div>
        {action}
      </div>
      {children}
    </section>
  );
}

type Tone = 'main' | 'line' | 'text' | 'danger';
const TONES: Record<Tone, string> = {
  main: 'bg-brand-600 text-white hover:bg-brand-700 px-4',
  line: 'border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white hover:bg-gray-50 dark:hover:bg-gray-700 px-4',
  text: 'text-brand-700 dark:text-brand-300 underline underline-offset-4 decoration-1 hover:decoration-2 px-1',
  danger: 'text-red-700 dark:text-red-400 underline underline-offset-4 decoration-1 hover:decoration-2 px-1',
};
export function Btn({ tone = 'line', busy, className = '', children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; busy?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy || undefined} className={`inline-flex items-center justify-center gap-2 min-h-[44px] rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${TONES[tone]} ${className}`}>{children}{busy ? '…' : ''}</button>;
}

export function Field({ label, hint, error, path, children, className = '' }: { label: string; hint?: React.ReactNode; error?: string; /** Cesta v nastavení, podle které se ukáže chyba */ path?: string; children: (id: string, invalid: boolean) => React.ReactNode; className?: string }) {
  const id = useId();
  const { errors } = useAdmin();
  const err = error ?? (path ? errors[path] : undefined);
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1">{label}</label>
      {children(id, !!err)}
      {err ? <p className="mt-1 text-sm text-red-700 dark:text-red-400" role="alert">{err}</p> : hint ? <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{hint}</p> : null}
    </div>
  );
}
type TextProps = { label: string; value: string; onChange: (v: string) => void; hint?: React.ReactNode; path?: string; error?: string; rows?: number; className?: string } & Pick<React.InputHTMLAttributes<HTMLInputElement>, 'placeholder' | 'maxLength' | 'type' | 'inputMode' | 'autoComplete'>;
export function Text({ label, value, onChange, hint, path, error, rows, className, ...p }: TextProps) {
  return (
    <Field label={label} hint={hint} path={path} error={error} className={className}>
      {(id, bad) => rows
        ? <textarea id={id} rows={rows} value={value} maxLength={p.maxLength} placeholder={p.placeholder} aria-invalid={bad} onChange={(e) => onChange(e.target.value)} className={`${inputClass} resize-y ${bad ? 'border-red-500' : ''}`} />
        : <input id={id} value={value} aria-invalid={bad} {...p} onChange={(e) => onChange(e.target.value)} className={`${inputClass} ${bad ? 'border-red-500' : ''}`} />}
    </Field>
  );
}
/** Číslo s českou desetinnou čárkou. Prázdné pole = `empty`. */
export function Num({ value, onChange, label, unit, min = 0, max = 1_000_000, int = true, empty = 0, inline, path, hint, className }: { value: number | null; onChange: (v: number | null) => void; label: string; unit?: string; min?: number; max?: number; int?: boolean; empty?: number | null; inline?: boolean; path?: string; hint?: React.ReactNode; className?: string }) {
  const show = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
  const [text, setText] = useState(show(value));
  const own = useRef(value);
  useEffect(() => { if (value !== own.current) { own.current = value; setText(show(value)); } }, [value]);
  const set = (t: string) => {
    setText(t);
    const n = Number(t.replace(/\s/g, '').replace(',', '.'));
    if (!t.trim()) { own.current = empty; onChange(empty); }
    else if (Number.isFinite(n)) { const v = Math.max(min, Math.min(max, int ? Math.round(n) : n)); own.current = v; onChange(v); }
  };
  const input = (id: string | undefined, bad: boolean) => (
    <span className={`inline-flex items-center gap-2 ${inline ? '' : 'w-full'}`}>
      <input id={id} aria-label={id ? undefined : label} inputMode={int ? 'numeric' : 'decimal'} value={text} aria-invalid={bad} onChange={(e) => set(e.target.value)} onBlur={() => setText(show(own.current))} className={`${inputClass} tabular-nums ${inline ? '!w-20 text-center' : ''} ${bad ? 'border-red-500' : ''}`} />
      {unit ? <span className="text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">{unit}</span> : null}
    </span>
  );
  return inline ? input(undefined, false) : <Field label={label} path={path} hint={hint} className={className}>{input}</Field>;
}
export function Pick<T extends string>({ label, value, onChange, options, className, hint, inline }: { label: string; value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; className?: string; hint?: string; inline?: boolean }) {
  const sel = (id?: string) => <select id={id} aria-label={id ? undefined : label} value={value} onChange={(e) => onChange(e.target.value as T)} className={`${inputClass} ${inline ? '!w-auto' : ''}`}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>;
  return inline ? sel() : <Field label={label} className={className} hint={hint}>{(id) => sel(id)}</Field>;
}
export function Toggle({ label, hint, checked, onChange, children }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; children?: React.ReactNode }) {
  return (
    <div className="py-3 border-t border-gray-200 dark:border-gray-700 first:border-t-0">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0"><p className="text-sm font-medium text-gray-900 dark:text-white">{label}</p>{hint ? <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">{hint}</p> : null}</div>
        <Switch checked={checked} onChange={onChange} label={label} />
      </div>
      {checked && children ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}
/** Přepínač několika možností vedle sebe. */
export function Seg<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { id: T; label: string }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1 p-1 rounded-lg bg-gray-100 dark:bg-gray-900/60 w-fit max-w-full">
      {options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)} className={`px-3 min-h-[40px] rounded-md text-sm ${value === o.id ? 'bg-white dark:bg-gray-700 font-semibold text-gray-900 dark:text-white shadow-sm' : 'text-gray-700 dark:text-gray-300'}`}>{o.label}</button>)}
    </div>
  );
}
export function Color({ label, value, onChange, path }: { label: string; value: string; onChange: (v: string) => void; path?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Field label={label} path={path}>
      {(id) => (
        <span className="flex gap-2">
          <input type="color" aria-label={`${label}: výběr barvy`} value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} className="w-12 h-11 shrink-0 rounded-lg border border-gray-300 dark:border-gray-600 bg-transparent p-1 cursor-pointer" />
          <input id={id} value={text} spellCheck={false} maxLength={7} onChange={(e) => { const t = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`; setText(t); if (/^#[0-9a-f]{6}$/i.test(t)) onChange(t.toUpperCase()); }} onBlur={() => setText(value)} className={`${inputClass} font-mono uppercase`} />
        </span>
      )}
    </Field>
  );
}

/** Dialog přes <dialog>: fokus, Escape i návrat fokusu řeší prohlížeč. */
export function Dialog({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; footer?: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); document.documentElement.style.overflow = 'hidden'; return () => { document.documentElement.style.overflow = ''; }; }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); close.current(); }} onMouseDown={(e) => { if (e.target === ref.current) close.current(); }}
      className={`p-0 m-0 mt-auto sm:m-auto w-full max-w-none ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'} max-h-[94dvh] rounded-t-2xl sm:rounded-2xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white backdrop:bg-black/50`}>
      <div className="flex flex-col max-h-[94dvh]">
        <header className="flex items-center justify-between gap-4 pl-5 pr-2 py-2 border-b border-gray-200 dark:border-gray-700"><h2 className="text-lg font-semibold">{title}</h2><button type="button" aria-label="Zavřít" onClick={onClose} className="w-11 h-11 grid place-items-center rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700"><X className="h-5 w-5" /></button></header>
        <div className="p-5 overflow-y-auto overscroll-contain space-y-5">{children}</div>
        {footer ? <footer className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t border-gray-200 dark:border-gray-700">{footer}</footer> : null}
      </div>
    </dialog>
  );
}

/** Průběh akce tlačítka: čekání, chyba, hotovo. */
export function useTask() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const run = async (key: string, fn: () => Promise<string | void>) => {
    if (busy) return;
    setBusy(key); setError(''); setOk('');
    try { setOk((await fn()) ?? ''); } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const note = error ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p> : ok ? <p role="status" className="text-sm text-green-800 dark:text-green-400">{ok}</p> : null;
  return { busy, error, ok, run, note, setError };
}

/** Výběr produktů a kategorií. Stejný produkt ve více prodejnách se vybírá najednou. */
export function ScopePicker({ value, onChange, empty }: { value: { productIds: string[]; categories: string[] }; onChange: (v: { productIds: string[]; categories: string[] }) => void; empty: string }) {
  const { catalog, loadCatalog } = useAdmin();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => { if (open || value.productIds.length) loadCatalog(); }, [open, value.productIds.length, loadCatalog]);
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; ids: string[]; price: number }>();
    for (const p of catalog?.products ?? []) { const k = p.name.trim().toLowerCase(); const g = m.get(k); if (g) g.ids.push(p.id); else m.set(k, { name: p.name, ids: [p.id], price: p.price }); }
    return [...m.values()];
  }, [catalog]);
  const chosen = groups.filter((g) => g.ids.some((i) => value.productIds.includes(i)));
  const s = q.trim().toLowerCase();
  const list = groups.filter((g) => !s || g.name.toLowerCase().includes(s)).slice(0, 60);
  const toggle = (ids: string[], on: boolean) => onChange({ ...value, productIds: on ? [...new Set([...value.productIds, ...ids])] : value.productIds.filter((x) => !ids.includes(x)) });
  const names = [...value.categories.map((c) => `kategorie ${c}`), ...chosen.map((g) => g.name)];
  const label = names.length ? names.join(', ') : value.productIds.length ? `${value.productIds.length} produktů` : empty;
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`${inputClass} text-left flex justify-between gap-3`}><span className="truncate">{label}</span><span className="shrink-0 text-brand-700 dark:text-brand-300">{open ? 'Hotovo' : 'Vybrat'}</span></button>
      {open ? (
        <div className="mt-2 border border-gray-200 dark:border-gray-700 rounded-lg p-3 space-y-3">
          {!catalog ? <p className={mutedClass}>Načítám katalog…</p> : (
            <>
              {catalog.categories.length ? <fieldset><legend className="text-xs text-gray-600 dark:text-gray-400 mb-1">Kategorie</legend><div className="flex flex-wrap gap-x-4">{catalog.categories.map((c) => <Check key={c} label={c} checked={value.categories.includes(c)} onChange={(on) => onChange({ ...value, categories: on ? [...value.categories, c] : value.categories.filter((x) => x !== c) })} />)}</div></fieldset> : null}
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hledat produkt" aria-label="Hledat produkt" className={inputClass} />
              <div className="max-h-56 overflow-y-auto">{list.map((g) => <Check key={g.ids[0]} label={`${g.name}, ${g.price.toLocaleString('cs-CZ')} Kč`} checked={g.ids.some((i) => value.productIds.includes(i))} onChange={(on) => toggle(g.ids, on)} />)}{!list.length ? <p className={mutedClass}>Nic nenalezeno.</p> : null}</div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
export function Check({ label, checked, onChange }: { label: React.ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex items-center gap-3 min-h-[44px] text-sm cursor-pointer"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="w-5 h-5 shrink-0 accent-brand-600" /><span>{label}</span></label>;
}
export const Empty = ({ children }: { children: React.ReactNode }) => <p className={`${mutedClass} py-2`}>{children}</p>;
