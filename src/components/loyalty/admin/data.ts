'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useStoreOwnerUid } from '@/contexts/StoreContext';
import { configSchema, type ProgramConfig } from '@/lib/loyalty/config';
import type { ProgramView } from '@/lib/loyalty/server/actions';
import type { PublishCheck } from '@/lib/loyalty/server/programs';
import type { AssetMeta } from '@/lib/loyalty/server/assets';
import { getIdTokenOrNull } from '@/lib/eetClient';

/* Data administrace: jeden koncept v paměti, průběžné ukládání, stejné akce jako MCP. */

export class AdminError extends Error {
  constructor(message: string, public code: string, public issues: { path: string; message: string }[] = []) { super(message); }
}
export async function adminFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const go = async (fresh: boolean) => fetch(url, { ...init, cache: 'no-store', headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${await getIdTokenOrNull(5000, fresh)}` } });
  const r = await go(false);
  return r.status === 401 ? go(true) : r;
}
export async function callAdmin<T>(storeId: string, action: string, args: unknown = {}, pin?: string, ownerUid?: string): Promise<T> {
  let r: Response;
  try {
    r = await adminFetch('/api/loyalty/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, storeId, ...(ownerUid ? { ownerUid } : {}), args, ...(pin ? { pin } : {}) }) });
  } catch {
    throw new AdminError('Nejde se připojit. Zkontrolujte internet.', 'offline');
  }
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new AdminError(b.error ?? 'Něco se pokazilo. Zkuste to znovu.', b.code ?? 'http', b.issues ?? []);
  return b as T;
}

export interface StoreInfo { id: string; name: string; companyName: string; ico: string; address: string; programId: string | null }
interface Loaded { program: ProgramView | null; stores: StoreInfo[]; logo?: AssetMeta | null; check?: PublishCheck }
export interface Catalog { products: { id: string; name: string; price: number; category: string; storeId: string; storeName: string }[]; categories: string[] }
export type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

const issueMap = (l: { path: string; message: string }[]) => Object.fromEntries(l.map((i) => [i.path, i.message]));

export function useProgram(storeId: string) {
  const ownerUid = useStoreOwnerUid();
  const [data, setData] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<ProgramConfig | null>(null);
  const [save, setSave] = useState<SaveState>('saved');
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const draftRef = useRef<ProgramConfig | null>(null);
  const sent = useRef<ProgramConfig | null>(null);
  const rev = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  /** Server si u citlivých akcí řekne o PIN vedoucího; okno se otevře samo a akce se zopakuje. */
  const [pinAsk, setPinAsk] = useState<{ error: string; answer: (pin: string | null) => void } | null>(null);
  const run = useCallback(async <T,>(action: string, args: unknown = {}): Promise<T> => {
    let pin: string | undefined;
    for (;;) {
      try { return await callAdmin<T>(storeId, action, args, pin, ownerUid); } catch (e) {
        const x = e as AdminError;
        if (x.code !== 'pin_required' && x.code !== 'bad_pin') throw e;
        const got = await new Promise<string | null>((answer) => setPinAsk({ error: x.code === 'bad_pin' ? x.message : '', answer }));
        setPinAsk(null);
        if (!got) throw new AdminError('Bez PINu se nic nezměnilo.', 'cancelled');
        pin = got;
      }
    }
  }, [storeId, ownerUid]);
  /** Převezme program ze serveru jako nový výchozí stav. */
  const adopt = useCallback((p: ProgramView) => {
    rev.current = p.draftRev;
    sent.current = p.draft;
    draftRef.current = p.draft;
    setDraft(p.draft);
    setData((d) => (d ? { ...d, program: p } : d));
    setErrors({});
    setSave('saved');
  }, []);
  const reload = useCallback(async () => {
    setError('');
    try {
      const d = await run<Loaded>('program.get');
      setData(d);
      if (d.program) adopt(d.program);
      else { draftRef.current = null; setDraft(null); }
    } catch (e) { setError((e as Error).message); }
  }, [run, adopt]);
  useEffect(() => { void reload(); }, [reload]);

  const persist = useCallback(async (): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const job = chain.current.then(async () => {
      const now = draftRef.current, last = sent.current;
      if (!now || !last || now === last) return true;
      const check = configSchema.safeParse(now);
      if (!check.success) {
        setErrors(issueMap(check.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))));
        setSave('error');
        return false;
      }
      setErrors({});
      const keys = (Object.keys(now) as (keyof ProgramConfig)[]).filter((k) => now[k] !== last[k]);
      if (!keys.length) { setSave('saved'); return true; }
      setSave('saving');
      try {
        const r = await run<{ program: ProgramView }>('program.update', { patch: Object.fromEntries(keys.map((k) => [k, now[k]])), rev: rev.current });
        rev.current = r.program.draftRev;
        sent.current = now;
        setError('');
        // Rozepsaný text se odpovědí nepřepisuje; server jen ořízl mezery.
        setData((d) => (d ? { ...d, program: r.program } : d));
        setSave(draftRef.current === now ? 'saved' : 'dirty');
        return true;
      } catch (e) {
        const x = e as AdminError;
        setErrors(issueMap(x.issues ?? []));
        setError(x.message);
        setSave('error');
        return false;
      }
    });
    chain.current = job.catch(() => undefined);
    return job;
  }, [run]);

  const change = useCallback((fn: (d: ProgramConfig) => ProgramConfig) => {
    if (!draftRef.current) return;
    draftRef.current = fn(draftRef.current);
    setDraft(draftRef.current);
    setSave('dirty');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void persist(), 700);
  }, [persist]);
  useEffect(() => () => { if (timer.current) void persist(); }, [persist]);
  useEffect(() => {
    if (save === 'saved') return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [save]);

  /** Akce, která mění program: nejdřív doukládá koncept, pak převezme výsledek. */
  const act = useCallback(async <T extends object = { program?: ProgramView }>(action: string, args: unknown = {}): Promise<T> => {
    if (!(await persist())) throw new AdminError('Nejdřív opravte označená pole.', 'invalid_draft');
    const r = await run<T>(action, args);
    const next = (r as { program?: ProgramView }).program;
    if (next) adopt(next);
    return r;
  }, [persist, run, adopt]);

  const loadCatalog = useCallback(() => { if (!catalog) run<Catalog>('program.catalog').then(setCatalog, () => setCatalog({ products: [], categories: [] })); }, [catalog, run]);
  const setLogo = useCallback((logo: AssetMeta | null) => setData((d) => (d ? { ...d, logo } : d)), []);

  return useMemo(() => ({ storeId, data, draft, save, error, errors, change, persist, act, run, reload, catalog, loadCatalog, setLogo, pinAsk }), [storeId, data, draft, save, error, errors, change, persist, act, run, reload, catalog, loadCatalog, setLogo, pinAsk]);
}
export type ProgramData = ReturnType<typeof useProgram>;

const Ctx = createContext<ProgramData | null>(null);
export const ProgramCtx = Ctx.Provider;
/** Uvnitř administrace je program vždy načtený. */
export function useAdmin() {
  const c = useContext(Ctx);
  if (!c?.data?.program || !c.draft) throw new Error('useAdmin mimo administraci');
  return { ...c, program: c.data.program, draft: c.draft, stores: c.data.stores, logo: c.data.logo ?? null };
}

export function download(name: string, content: string | Blob, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type }) : content);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const kc = (n: number) => `${n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} Kč`;
export const when = (iso: string | null | undefined, time = false) => (iso ? new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}), timeZone: 'Europe/Prague' }) : '–');
export const localId = (p: string) => p + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('') + Date.now().toString(36).slice(-3);
