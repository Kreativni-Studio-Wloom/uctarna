'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CartItem, Product, Sale, Store } from '@/types';
import type { PosCard } from '@/lib/loyalty/server/cards';
import type { EvaluateResult } from '@/lib/loyalty/engine';
import { looksLikeLoyaltyCode } from '@/lib/loyalty/detect';
import { LoyaltyApiError, posCall, posSession } from './api';

/*
 * Zákazník u košíku. V základním balíku pokladny je jen tento hook; výpočet slev i vzhled jsou
 * v modulu `./module`, který se stáhne v nečinnosti a jen u prodejny se zapnutým programem.
 */

type Module = typeof import('./module');
export type Customer = { card: PosCard; offline?: undefined } | { card: null; offline: { code: string; number?: string } };
export interface Removed { ruleId: string; name: string; reason: string }
export interface ScanMessage { ok: boolean; title: string; detail?: string }
/** Co si pamatuje odložený nákup a obnovení stránky */
export type LoyaltyRef = { cardId: string; name: string; rewardIds: string[]; removed: Removed[] };
export interface Conflict { cardId: string; name: string; store: string }
/** Otevřené okno: hledání, nebo nová karta (případně s číslem naskenované prázdné karty) */
export type Sheet = null | { view: 'search' | 'create'; number?: string };

const storeKey = (storeId: string) => `uctarna_vernost_${storeId}`;
const EMPTY_CART_MS = 5 * 60_000;
const AFTER_EMPTIED_MS = 45_000;

export function usePosLoyalty(p: { storeId: string; ownerUid?: string; link: Store['loyalty']; cart: CartItem[]; products: Product[]; discount: { type: 'percentage' | 'amount'; value: number } | null; ready: boolean }) {
  const { storeId, ownerUid, link, cart, products, discount, ready } = p;
  const on = !!link?.enabled;
  const [mod, setMod] = useState<Module | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [rewardIds, setRewardIds] = useState<string[]>([]);
  const [removed, setRemoved] = useState<Removed[]>([]);
  /** Obsluha u tohoto nákupu povolila slevu i bez potvrzeného e-mailu */
  const [accepted, setAccepted] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const session = useRef('');
  const current = useRef<Customer | null>(null);
  current.current = customer;

  const load = useCallback(() => import('./module').then((m) => { setMod(m); return m; }), []);
  const call = useCallback(<T,>(action: string, args: Record<string, unknown> = {}) => {
    session.current ||= posSession();
    return posCall<T>(storeId, action, { session: session.current, ...args }, ownerUid);
  }, [storeId, ownerUid]);

  // Modul i fronta se řeší až v nečinnosti, start pokladny nezdrží.
  useEffect(() => {
    if (!on || !ready) return;
    const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 1500));
    let live = true;
    const run = () => { if (live) void load().then((m) => m.flushQueue(storeId, ownerUid)).catch(() => undefined); };
    idle(run);
    window.addEventListener('online', run);
    return () => { live = false; window.removeEventListener('online', run); };
  }, [on, ready, storeId, ownerUid, load]);

  const put = useCallback((c: Customer | null, keep?: { rewardIds: string[]; removed: Removed[] }) => {
    const old = current.current?.card;
    if (old && old.cardId !== c?.card?.cardId) void call('release', { cardId: old.cardId }).catch(() => undefined);
    current.current = c;
    setCustomer(c);
    setAccepted(false);
    setRewardIds(keep?.rewardIds ?? []);
    setRemoved(keep?.removed ?? []);
    setConflict(null);
    setNow(new Date());
  }, [call]);

  /** Po zaplacení nebo zrušení. Rezervaci po zaplacení ruší server, navíc zavolané uvolnění nevadí. */
  const clear = useCallback(() => { if (current.current) put(null); setConflict(null); setSheet(null); }, [put]);

  const accept = useCallback((card: PosCard, keep?: { rewardIds: string[]; removed: Removed[] }): boolean => {
    if (card.heldBy) { setConflict({ cardId: card.cardId, name: card.name, store: card.heldBy }); return false; }
    // Bez aktuálního QR (nebo PINu) se odložené odměny znovu neuplatní, zákazník ho ukáže podruhé.
    put({ card }, keep && card.needsPin ? { ...keep, rewardIds: [] } : keep);
    return true;
  }, [put]);

  const attach = useCallback(async (cardId: string, o: { force?: boolean; keep?: { rewardIds: string[]; removed: Removed[] } } = {}) => {
    setBusy(true);
    try {
      const [{ card }] = await Promise.all([call<{ card: PosCard }>('attach', { cardId, force: !!o.force }), load()]);
      return accept(card, o.keep);
    } finally { setBusy(false); }
  }, [accept, call, load]);

  /** Načtený kód: null = není to karta, jinak zpráva pro obsluhu. */
  const scan = useCallback((raw: string): Promise<ScanMessage> | null => {
    if (!on || !looksLikeLoyaltyCode(raw)) return null;
    return (async (): Promise<ScanMessage> => {
      setBusy(true);
      try {
        const m = await load();
        const code = m.readCode(raw);
        if (!code) return { ok: false, title: 'Kód karty se nepřečetl', detail: 'Zkuste to znovu, nebo zákazníka najděte ručně.' };
        if (code.kind === 'link') return { ok: false, title: 'Tohle není kód karty', detail: 'Malý QR vede na stav bodů. Naskenujte velký kód na kartě.' };
        const have = current.current;
        if (have?.card && 'number' in code && code.number === have.card.number) return { ok: true, title: have.card.name, detail: 'Karta už je u nákupu' };
        try {
          const r = await call<{ card?: PosCard; unassigned?: string }>('scan', { code: raw.trim() });
          if (r.unassigned) { setSheet({ view: 'create', number: r.unassigned }); return { ok: true, title: 'Nová karta bez majitele', detail: 'Doplňte jméno zákazníka' }; }
          const card = r.card!;
          return accept(card) ? { ok: true, title: card.name, detail: m.balanceText(card) } : { ok: false, title: 'Karta je otevřená jinde', detail: `${card.heldBy}. V košíku ji můžete převzít.` };
        } catch (e) {
          if (!(e instanceof LoyaltyApiError) || e.code !== 'offline') return { ok: false, title: (e as Error).message };
          put({ card: null, offline: { code: m.storedCode(raw), number: 'number' in code ? code.number : undefined } });
          return { ok: true, title: 'Karta načtená bez internetu', detail: 'Body se připíšou po připojení' };
        }
      } catch {
        return { ok: false, title: 'Kartu se nepodařilo načíst', detail: 'Zkontrolujte internet a zkuste to znovu.' };
      } finally { setBusy(false); }
    })();
  }, [on, load, call, accept, put]);

  /* ——— Obnovení po načtení stránky (jen když v košíku něco zůstalo) ——— */
  const restored = useRef(false);
  const cartCount = cart.length;
  useEffect(() => {
    if (!on || !ready || restored.current || !cartCount) return;
    restored.current = true;
    if (current.current) return;
    try {
      const s = JSON.parse(localStorage.getItem(storeKey(storeId)) ?? 'null') as (LoyaltyRef & { at: number }) | null;
      if (s?.cardId && Date.now() - s.at < 12 * 3_600_000) void attach(s.cardId, { keep: { rewardIds: s.rewardIds ?? [], removed: s.removed ?? [] } }).catch(() => undefined);
    } catch { /* poškozený záznam se ignoruje */ }
  }, [on, ready, cartCount, storeId, attach]);
  const ref = useMemo<LoyaltyRef | null>(() => (customer?.card ? { cardId: customer.card.cardId, name: customer.card.name, rewardIds, removed } : null), [customer, rewardIds, removed]);
  const wrote = useRef(false);
  useEffect(() => {
    if (!ref && !wrote.current) return;
    wrote.current = true;
    try {
      if (ref) localStorage.setItem(storeKey(storeId), JSON.stringify({ ...ref, name: '', at: Date.now() }));
      else localStorage.removeItem(storeKey(storeId));
    } catch { /* bez úložiště jen nepřežije obnovení stránky */ }
  }, [ref, storeId]);

  // Prázdný košík zákazníka po chvíli pustí, aby jeho karta nezůstala u dalšího člověka ve frontě.
  const hadItems = useRef(false);
  useEffect(() => {
    if (cartCount) { hadItems.current = true; return; }
    if (!customer) { hadItems.current = false; return; }
    const t = window.setTimeout(clear, hadItems.current ? AFTER_EMPTIED_MS : EMPTY_CART_MS);
    return () => window.clearTimeout(t);
  }, [cartCount, customer, clear]);

  // Pravidla mohou platit jen v určité hodiny.
  useEffect(() => {
    if (!customer) return;
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, [customer]);

  const result: EvaluateResult | null = useMemo(
    () => (mod && customer?.card ? mod.compute({ card: customer.card, cart, products, storeId, now, rewardIds, removed, accepted, discount }) : null),
    [mod, customer, cart, products, storeId, now, rewardIds, removed, accepted, discount]
  );
  const sale: Sale['loyalty'] = useMemo(
    () => (customer && link ? (customer.card ? (mod && result ? mod.buildSale(customer.card, result, removed, accepted) : undefined) : mod?.buildOfflineSale(link.programId, customer.offline)) : undefined),
    [customer, link, mod, result, removed, accepted]
  );

  const toggleReward = useCallback((id: string) => setRewardIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])), []);
  /** Vedoucí PINem povolí odměnu zákazníkovi, který neukázal aktuální QR. */
  const allowReward = useCallback(async (id: string, pin?: string) => {
    const have = current.current?.card;
    if (!have) return;
    const { card } = await call<{ card: PosCard }>('redeem', { cardId: have.cardId, ...(pin ? { pin } : {}) });
    if (card.heldBy) { accept(card); return; }
    current.current = { card };
    setCustomer({ card });
    setRewardIds((l) => (l.includes(id) ? l : [...l, id]));
  }, [call, accept]);
  /* ——— Sleva čeká na potvrzený e-mail ——— */
  /** Potvrzená karta; výběr odměn zůstává, sloučená karta má jiné ID. */
  const confirmed = useCallback((card: PosCard) => {
    if (card.heldBy) { accept(card); return; }
    current.current = { card };
    setCustomer({ card });
  }, [accept]);
  const verifyCode = useCallback(async (code: string) => {
    const have = current.current?.card;
    if (!have) return;
    const { card } = await call<{ card: PosCard }>('verifyCode', { cardId: have.cardId, code });
    if (current.current?.card?.cardId === have.cardId) confirmed(card);
  }, [call, confirmed]);
  const verifySend = useCallback(async (email = '') => {
    const have = current.current?.card;
    if (!have) return '';
    const { to } = await call<{ to: string }>('verifySend', { cardId: have.cardId, email });
    if (current.current?.card?.cardId === have.cardId) { const card = { ...have, emailHint: to }; current.current = { card }; setCustomer({ card }); }
    return to;
  }, [call]);
  // Zákazník může potvrdit i v telefonu; pokladna to pozná sama.
  const waitingFor = result?.held.length && (customer?.card?.emailHint || customer?.card?.hasAccount) ? customer.card.cardId : null;
  useEffect(() => {
    if (!waitingFor) return;
    const until = Date.now() + 10 * 60_000;
    let busyCheck = false;
    const t = window.setInterval(async () => {
      if (Date.now() > until) { window.clearInterval(t); return; }
      if (busyCheck || document.hidden) return;
      busyCheck = true;
      try {
        const { card } = await call<{ card: PosCard | null }>('verifyCheck', { cardId: waitingFor });
        if (card && current.current?.card?.cardId === waitingFor) confirmed(card);
      } catch { /* výpadek sítě: zkusí se znovu */ } finally { busyCheck = false; }
    }, 4000);
    return () => window.clearInterval(t);
  }, [waitingFor, call, confirmed]);

  const removeRule = useCallback((r: Removed) => setRemoved((l) => [...l.filter((x) => x.ruleId !== r.ruleId), r]), []);
  const restoreRule = useCallback((id: string) => setRemoved((l) => l.filter((x) => x.ruleId !== id)), []);
  const open = useCallback((s: Sheet) => { if (s) void load(); setSheet(s); }, [load]);

  return { on, mod, customer, conflict, busy, sheet, result, sale, ref, removed, rewardIds, storeId, scan, attach, accept, clear, open, call, toggleReward, allowReward, acceptUnverified: () => setAccepted(true), verifyCode, verifySend, removeRule, restoreRule, dismissConflict: () => setConflict(null) };
}
export type PosLoyalty = ReturnType<typeof usePosLoyalty>;
