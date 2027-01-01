'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { collection, getDocs } from 'firebase/firestore';
import { AlertCircle, ChevronRight, Loader2, Percent, RefreshCw, UserRound, X } from 'lucide-react';
import type { CartItem, Product, Sale } from '@/types';
import { sumUpService } from '@/lib/sumup';
import { db } from '@/lib/firebase';
import { useStore, useStorePermission } from '@/contexts/StoreContext';
import { CheckoutModal, type CheckoutCustomSaveContext } from '@/components/pos/CheckoutModal';
import { DiscountModal } from '@/components/pos/DiscountModal';
import { formatPosCzk, roundCzk } from '@/components/pos/quickSale';
import { EetResultHost, type EetResultSource } from '@/components/eet/EetResultHost';
import { getIdTokenOrNull, type FinalizeResponse } from '@/lib/eetClient';
import { autoPrintReceipt } from '@/lib/receiptPrinter';
import { isValidVatRate, isVatPayer, type VatRate } from '@/lib/vat';
import { fetchRedactedProducts, notifyStoreSalesChanged } from '@/lib/employees/storeDataClient';
import { looksLikeLoyaltyCode } from '@/lib/loyalty/detect';
import { formatBalance } from '@/lib/loyalty/units';
import type { EvaluateResult } from '@/lib/loyalty/engine';
import type { PosCard } from '@/lib/loyalty/server/cards';
import { LoyaltyApiError, posCall, posSession } from '@/components/loyalty/pos/api';
import type { Conflict, Customer, PosLoyalty, Removed, ScanMessage, Sheet } from '@/components/loyalty/pos/usePosLoyalty';
import type { SaleDraftObject } from '@/lib/checkoutSale';

export const RESTAURANT_PAY_ENDPOINT = '/api/restaurant/pay';
export const RESTAURANT_LOCK_RE = /^[A-Za-z0-9]{10}$/;

export interface RestaurantPaymentProps {
  initialAction?: 'discount' | 'loyalty';
  terminalEnabled?: boolean;
  onTerminal?:()=>void;
  storeId: string;
  ownerUid: string;
  storeName: string;
  cart: CartItem[];
  lock: string;
  onClose: () => void;
  onSuccess: () => void;
}

export type RestaurantDiscount = { type: 'percentage' | 'amount'; value: number } | null;

export interface RestaurantSaleDraft {
  items: CartItem[];
  totalAmount: number;
  paymentMethod: 'cash' | 'card' | 'qr';
  currency: 'CZK';
  eurRate: null;
  originalAmountCZK: number;
  variableSymbol?: string;
  customerName: string | null;
  isRefund: boolean;
  refundAmount: number | null;
  paidAmount: number | null;
  paidCurrency: 'CZK' | null;
  changeAmount: number | null;
  changeAmountEUR: null;
  discount: RestaurantDiscount;
  discountAmount: number;
  finalAmount: number;
  tipAmount: number | null;
  sumUpData?: {
    foreignTxId: string;
    sumUpTxCode: string;
    status: 'success';
    callbackReceived: boolean;
  } | null;
  served: boolean;
  loyalty?: Sale['loyalty'];
}

export interface RestaurantPayPayload {
  storeId: string;
  ownerUid: string;
  documentId: string;
  sale: RestaurantSaleDraft;
  eetSend?: false;
  nonEvidenceReason?: string;
}

export type RestaurantPayOutcome =
  | { ok: true; response: FinalizeResponse }
  | { ok: false; uncertain: boolean; fromServer: boolean; message: string; status?: number; code?: string };

export function calculateRestaurantTotals(input: {
  cart: CartItem[];
  discount: RestaurantDiscount;
  canDiscount: boolean;
  loyaltyResult?: Pick<EvaluateResult, 'discountTotal' | 'manualAmount'> | null;
}) {
  const totalAmount = roundCzk(input.cart.reduce((sum, item) => sum + item.price * item.quantity, 0));
  const rawDiscount = input.canDiscount ? input.discount : null;

  let effectiveDiscount: RestaurantDiscount = null;
  if (rawDiscount && Number.isFinite(rawDiscount.value) && rawDiscount.value > 0) {
    if (rawDiscount.type === 'percentage') {
      effectiveDiscount = { type: 'percentage', value: Math.min(100, Math.max(0, rawDiscount.value)) };
    } else {
      effectiveDiscount = { type: 'amount', value: Math.max(0, rawDiscount.value) };
    }
  }

  const loyaltyDiscountTotal =
    totalAmount >= 0 && input.loyaltyResult ? roundCzk(Math.max(0, input.loyaltyResult.discountTotal)) : 0;
  const remainingAfterLoyalty = Math.max(0, roundCzk(totalAmount - loyaltyDiscountTotal));

  const rawManual =
    totalAmount >= 0 && input.loyaltyResult
      ? Math.max(0, input.loyaltyResult.manualAmount)
      : effectiveDiscount
        ? effectiveDiscount.type === 'percentage'
          ? (remainingAfterLoyalty * effectiveDiscount.value) / 100
          : effectiveDiscount.value
        : 0;

  const manualDiscountAmount = roundCzk(Math.min(remainingAfterLoyalty, Math.max(0, rawManual)));
  const discountAmount = roundCzk(Math.min(Math.max(0, totalAmount), loyaltyDiscountTotal + manualDiscountAmount));
  const finalAmount = roundCzk(totalAmount - discountAmount);

  return {
    totalAmount,
    effectiveDiscount,
    manualDiscountAmount,
    discountAmount,
    finalAmount,
  };
}

export function sanitizeRestaurantCartItem(item: CartItem, allowCost: boolean): CartItem {
  const clean: CartItem = {
    productId: String(item.productId ?? '').slice(0, 200),
    productName: String(item.productName ?? '').slice(0, 500),
    price: Number(item.price),
    quantity: Number(item.quantity),
  };
  if (typeof item.itemId === 'string' && item.itemId.length > 0) {
    clean.itemId = item.itemId.slice(0, 200);
  }
  if (item.parentItemId === null || typeof item.parentItemId === 'string') {
    clean.parentItemId = item.parentItemId === null ? null : item.parentItemId.slice(0, 200);
  }
  if (allowCost && (item.cost === null || (typeof item.cost === 'number' && Number.isFinite(item.cost)))) {
    clean.cost = item.cost;
  }
  if (isValidVatRate(item.vatRate)) {
    clean.vatRate = item.vatRate;
  }
  return clean;
}

export function buildRestaurantPayPayload(input: {
  storeId: string;
  ownerUid: string;
  lock: string;
  draft: SaleDraftObject;
  nonEvidenceReason?: string;
  allowCost: boolean;
}): RestaurantPayPayload {
  const lock = input.lock.trim();
  if (!RESTAURANT_LOCK_RE.test(lock)) {
    throw new Error('Neplatný zámek platby. Otevřete platbu znovu.');
  }
  if (!input.storeId || !input.ownerUid) {
    throw new Error('Chybí identifikace provozovny nebo vlastníka.');
  }
  if (!Array.isArray(input.draft.items) || input.draft.items.length === 0) {
    throw new Error('V objednávce nejsou žádné položky k zaplacení.');
  }
  if (input.draft.currency !== 'CZK') {
    throw new Error('Platba v restauraci podporuje pouze CZK.');
  }

  const isCash = input.draft.paymentMethod === 'cash';
  const isQr = input.draft.paymentMethod === 'qr';
  const isCard = input.draft.paymentMethod === 'card';
  const items = input.draft.items.map((item) => sanitizeRestaurantCartItem(item, input.allowCost));
  const customerName =
    typeof input.draft.customerName === 'string' && input.draft.customerName.trim().length > 0
      ? input.draft.customerName.trim().slice(0, 200)
      : null;

  const rawSumUp = 'sumUpData' in input.draft ? input.draft.sumUpData : undefined;
  const sumUpData =
    isCard && rawSumUp && typeof rawSumUp.sumUpTxCode === 'string' && rawSumUp.sumUpTxCode.trim().length > 0
      ? {
          foreignTxId: lock,
          sumUpTxCode: rawSumUp.sumUpTxCode.trim().slice(0, 100),
          status: 'success' as const,
          callbackReceived: false,
        }
      : isQr
        ? undefined
        : null;

  const sale: RestaurantSaleDraft = {
    items,
    totalAmount: roundCzk(input.draft.finalAmount),
    paymentMethod: input.draft.paymentMethod,
    currency: 'CZK',
    eurRate: null,
    originalAmountCZK: roundCzk(input.draft.originalAmountCZK),
    ...(isQr && 'variableSymbol' in input.draft && typeof input.draft.variableSymbol === 'string' && /^\d{1,10}$/.test(input.draft.variableSymbol)
      ? { variableSymbol: input.draft.variableSymbol }
      : {}),
    customerName,
    isRefund: Boolean(input.draft.isRefund),
    refundAmount: input.draft.isRefund && typeof input.draft.refundAmount === 'number' ? roundCzk(input.draft.refundAmount) : null,
    paidAmount: isCash && typeof input.draft.paidAmount === 'number' ? input.draft.paidAmount : null,
    paidCurrency: isCash ? 'CZK' : null,
    changeAmount: isCash && typeof input.draft.changeAmount === 'number' ? roundCzk(input.draft.changeAmount) : null,
    changeAmountEUR: null,
    discount: input.draft.discount ? { ...input.draft.discount } : null,
    discountAmount: roundCzk(input.draft.discountAmount || 0),
    finalAmount: roundCzk(input.draft.finalAmount),
    tipAmount: typeof input.draft.tipAmount === 'number' && input.draft.tipAmount > 0 ? roundCzk(input.draft.tipAmount) : null,
    ...(sumUpData !== undefined ? { sumUpData } : {}),
    served: Boolean(input.draft.served),
    ...(input.draft.loyalty ? { loyalty: input.draft.loyalty } : {}),
  };

  const exemptReason = input.nonEvidenceReason?.trim();
  if (exemptReason && exemptReason.length >= 3) {
    return {
      storeId: input.storeId,
      ownerUid: input.ownerUid,
      documentId: lock,
      sale,
      eetSend: false,
      nonEvidenceReason: exemptReason.slice(0, 200),
    };
  }

  return {
    storeId: input.storeId,
    ownerUid: input.ownerUid,
    documentId: lock,
    sale,
  };
}

export interface SubmitRestaurantPaymentDeps {
  fetchImpl?: typeof fetch;
  getToken?: (forceRefresh: boolean) => Promise<string | null>;
  isOnline?: () => boolean;
}

export async function submitRestaurantPayment(
  payload: RestaurantPayPayload,
  deps: SubmitRestaurantPaymentDeps = {}
): Promise<RestaurantPayOutcome> {
  const checkOnline =
    deps.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  if (!checkOnline()) {
    return {
      ok: false,
      uncertain: false,
      fromServer: false,
      message: 'Platba vyžaduje připojení k internetu. Připojte se a zkuste to znovu.',
    };
  }

  const getToken = deps.getToken ?? ((forceRefresh: boolean) => getIdTokenOrNull(5000, forceRefresh));
  const fetchImpl = deps.fetchImpl ?? fetch;

  const doPost = async (forceRefresh: boolean) => {
    const token = await getToken(forceRefresh);
    if (!token) {
      return { missingToken: true as const };
    }
    const res = await fetchImpl(RESTAURANT_PAY_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
    return { missingToken: false as const, res };
  };

  let res: Response;
  try {
    const first = await doPost(false);
    if (first.missingToken) {
      return {
        ok: false,
        uncertain: false,
        fromServer: false,
        status: 401,
        message: 'Přihlášení vypršelo. Přihlaste se prosím znovu.',
      };
    }
    res = first.res;
    if (res.status === 401) {
      const refreshed = await doPost(true);
      if (refreshed.missingToken) {
        return {
          ok: false,
          uncertain: false,
          fromServer: false,
          status: 401,
          message: 'Přihlášení vypršelo. Přihlaste se prosím znovu.',
        };
      }
      res = refreshed.res;
    }
  } catch {
    return {
      ok: false,
      uncertain: true,
      fromServer: false,
      message:
        'Nepodařilo se ověřit uložení platby. Objednávka zůstává uzamčená. Ověřte platbu znovu.',
    };
  }

  const body = (await res.json().catch(() => null)) as
    | (Partial<FinalizeResponse> & { error?: string; code?: string })
    | null;

  if (res.ok) {
    if (!body || typeof body.saleId !== 'string' || body.saleId.length === 0) {
      return {
        ok: false,
        uncertain: true,
        fromServer: true,
        status: res.status,
        message:
          'Server vrátil neúplnou odpověď. Objednávka zůstává uzamčená. Ověřte platbu znovu.',
      };
    }
    return {
      ok: true,
      response: {
        saleId: body.saleId,
        receiptNo: body.receiptNo,
        duplicate: Boolean(body.duplicate),
        eet: body.eet,
      },
    };
  }

  const uncertainStatus = res.status === 408 || res.status === 429 || res.status >= 500;
  if (uncertainStatus) {
    return {
      ok: false,
      uncertain: true,
      fromServer: true,
      status: res.status,
      code: body?.code,
      message:
        body?.error ||
        'Server nepotvrdil uložení platby včas. Objednávka zůstává uzamčená. Ověřte platbu znovu.',
    };
  }

  return {
    ok: false,
    uncertain: false,
    fromServer: true,
    status: res.status,
    code: body?.code,
    message: body?.error || `Platbu se nepodařilo uložit (HTTP ${res.status}).`,
  };
}

type LoyaltyModule = typeof import('@/components/loyalty/pos/module');
type LoyaltyHit = {
  cardId: string;
  name: string;
  contact: string;
  number: string;
  status: string;
  balance: number;
  unit: 'points' | 'stamps';
};

function useRestaurantLoyalty(p: {
  storeId: string;
  ownerUid: string;
  enabled: boolean;
  cart: CartItem[];
  products: Product[];
  discount: RestaurantDiscount;
}) {
  const { storeId, ownerUid, enabled, cart, products, discount } = p;
  const [mod, setMod] = useState<LoyaltyModule | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [rewardIds, setRewardIds] = useState<string[]>([]);
  const [removed, setRemoved] = useState<Removed[]>([]);
  const [accepted, setAccepted] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const sessionRef = useRef('');
  const currentRef = useRef<Customer | null>(null);
  const skipReleaseOnUnmountRef = useRef(false);
  currentRef.current = customer;

  const load = useCallback(
    () =>
      import('@/components/loyalty/pos/module').then((m) => {
        setMod(m);
        return m;
      }),
    []
  );

  useEffect(() => {
    if (!enabled) return;
    void load().catch(() => undefined);
  }, [enabled, load]);

  const call = useCallback(
    <T,>(action: string, args: Record<string, unknown> = {}) => {
      sessionRef.current ||= posSession();
      return posCall<T>(storeId, action, { session: sessionRef.current, ...args }, ownerUid);
    },
    [storeId, ownerUid]
  );

  const put = useCallback(
    (next: Customer | null, keep?: { rewardIds: string[]; removed: Removed[] }, skipRelease = false) => {
      const old = currentRef.current?.card;
      if (!skipRelease && old && old.cardId !== next?.card?.cardId) {
        void call('release', { cardId: old.cardId }).catch(() => undefined);
      }
      currentRef.current = next;
      setCustomer(next);
      setAccepted(false);
      setRewardIds(keep?.rewardIds ?? []);
      setRemoved(keep?.removed ?? []);
      setConflict(null);
      setNow(new Date());
    },
    [call]
  );

  const clear = useCallback(() => {
    if (currentRef.current) put(null);
    setConflict(null);
    setSheet(null);
  }, [put]);

  const markSettled = useCallback(() => {
    skipReleaseOnUnmountRef.current = true;
    put(null, undefined, true);
    setConflict(null);
    setSheet(null);
  }, [put]);

  useEffect(() => {
    return () => {
      if (skipReleaseOnUnmountRef.current) return;
      const cardId = currentRef.current?.card?.cardId;
      if (cardId) {
        void call('release', { cardId }).catch(() => undefined);
      }
    };
  }, [call]);

  const accept = useCallback(
    (card: PosCard, keep?: { rewardIds: string[]; removed: Removed[] }): boolean => {
      if (card.heldBy) {
        setConflict({ cardId: card.cardId, name: card.name, store: card.heldBy });
        return false;
      }
      put({ card }, keep && card.needsPin ? { ...keep, rewardIds: [] } : keep);
      return true;
    },
    [put]
  );

  const attach = useCallback(
    async (cardId: string, o: { force?: boolean; keep?: { rewardIds: string[]; removed: Removed[] } } = {}) => {
      setBusy(true);
      try {
        const [{ card }] = await Promise.all([
          call<{ card: PosCard }>('attach', { cardId, force: !!o.force }),
          load(),
        ]);
        return accept(card, o.keep);
      } finally {
        setBusy(false);
      }
    },
    [accept, call, load]
  );

  const scan = useCallback(
    (raw: string): Promise<ScanMessage> | null => {
      if (!enabled || !looksLikeLoyaltyCode(raw)) return null;
      return (async (): Promise<ScanMessage> => {
        setBusy(true);
        try {
          const m = await load();
          const code = m.readCode(raw);
          if (!code) {
            return {
              ok: false,
              title: 'Kód karty se nepřečetl',
              detail: 'Zkuste to znovu, nebo zákazníka najděte ručně.',
            };
          }
          if (code.kind === 'link') {
            return {
              ok: false,
              title: 'Tohle není kód karty',
              detail: 'Malý QR vede na stav bodů. Naskenujte velký kód na kartě.',
            };
          }
          const r = await call<{ card?: PosCard; unassigned?: string }>('scan', { code: raw.trim() });
          if (r.unassigned || !r.card) {
            return {
              ok: false,
              title: 'Karta nemá přiřazeného majitele',
              detail: 'Přiřaďte kartu v pokladně nebo najděte zákazníka jménem.',
            };
          }
          return accept(r.card)
            ? { ok: true, title: r.card.name, detail: m.balanceText(r.card) }
            : { ok: false, title: 'Karta je otevřená jinde', detail: `${r.card.heldBy}. Můžete ji převzít.` };
        } catch (e) {
          return {
            ok: false,
            title: e instanceof LoyaltyApiError ? e.message : 'Kartu se nepodařilo načíst',
          };
        } finally {
          setBusy(false);
        }
      })();
    },
    [enabled, load, call, accept]
  );

  const toggleReward = useCallback(
    (id: string) => setRewardIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])),
    []
  );

  const allowReward = useCallback(
    async (id: string, pin?: string) => {
      const have = currentRef.current?.card;
      if (!have) return;
      const { card } = await call<{ card: PosCard }>('redeem', {
        cardId: have.cardId,
        ...(pin ? { pin } : {}),
      });
      if (card.heldBy) {
        accept(card);
        return;
      }
      currentRef.current = { card };
      setCustomer({ card });
      setRewardIds((l) => (l.includes(id) ? l : [...l, id]));
    },
    [call, accept]
  );

  const confirmed = useCallback(
    (card: PosCard) => {
      if (card.heldBy) {
        accept(card);
        return;
      }
      currentRef.current = { card };
      setCustomer({ card });
    },
    [accept]
  );

  const verifyCode = useCallback(
    async (code: string) => {
      const have = currentRef.current?.card;
      if (!have) return;
      const { card } = await call<{ card: PosCard }>('verifyCode', { cardId: have.cardId, code });
      if (currentRef.current?.card?.cardId === have.cardId) confirmed(card);
    },
    [call, confirmed]
  );

  const verifySend = useCallback(
    async (email = '') => {
      const have = currentRef.current?.card;
      if (!have) return '';
      const { to } = await call<{ to: string }>('verifySend', { cardId: have.cardId, email });
      if (currentRef.current?.card?.cardId === have.cardId) {
        const card = { ...have, emailHint: to };
        currentRef.current = { card };
        setCustomer({ card });
      }
      return to;
    },
    [call]
  );

  const result: EvaluateResult | null = useMemo(
    () =>
      mod && customer?.card
        ? mod.compute({
            card: customer.card,
            cart,
            products,
            storeId,
            now,
            rewardIds,
            removed,
            accepted,
            discount,
          })
        : null,
    [mod, customer, cart, products, storeId, now, rewardIds, removed, accepted, discount]
  );

  const waitingFor =
    result?.held.length && (customer?.card?.emailHint || customer?.card?.hasAccount)
      ? customer.card.cardId
      : null;

  useEffect(() => {
    if (!waitingFor) return;
    const until = Date.now() + 10 * 60_000;
    let checking = false;
    const t = window.setInterval(async () => {
      if (Date.now() > until) {
        window.clearInterval(t);
        return;
      }
      if (checking || document.hidden) return;
      checking = true;
      try {
        const { card } = await call<{ card: PosCard | null }>('verifyCheck', { cardId: waitingFor });
        if (card && currentRef.current?.card?.cardId === waitingFor) confirmed(card);
      } catch {
        // Síťový výpadek – zkusí se znovu.
      } finally {
        checking = false;
      }
    }, 4000);
    return () => window.clearInterval(t);
  }, [waitingFor, call, confirmed]);

  const sale: Sale['loyalty'] = useMemo(
    () => (customer?.card && mod && result ? mod.buildSale(customer.card, result, removed, accepted) : undefined),
    [customer, mod, result, removed, accepted]
  );

  const removeRule = useCallback(
    (r: Removed) => setRemoved((l) => [...l.filter((x) => x.ruleId !== r.ruleId), r]),
    []
  );
  const restoreRule = useCallback(
    (id: string) => setRemoved((l) => l.filter((x) => x.ruleId !== id)),
    []
  );
  const open = useCallback(
    (s: Sheet) => {
      if (s) void load();
      setSheet(s);
    },
    [load]
  );

  const posLike: PosLoyalty = {
    on: enabled,
    mod,
    customer,
    conflict,
    busy,
    sheet,
    result,
    sale,
    ref: customer?.card ? { cardId: customer.card.cardId, name: customer.card.name, rewardIds, removed } : null,
    removed,
    rewardIds,
    storeId,
    scan,
    attach,
    accept,
    clear,
    open,
    call,
    toggleReward,
    allowReward,
    acceptUnverified: () => setAccepted(true),
    verifyCode,
    verifySend,
    removeRule,
    restoreRule,
    dismissConflict: () => setConflict(null),
  };

  return { ...posLike, markSettled };
}

function RestaurantCustomerPicker(p: {
  storeId: string;
  ownerUid: string;
  onPickCard: (cardId: string) => Promise<boolean>;
  onScanCode: (code: string) => Promise<ScanMessage> | null;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<LoyaltyHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seqRef = useRef(0);

  useEffect(() => {
    const term = q.trim();
    const seq = ++seqRef.current;
    if (term.length < 3 || looksLikeLoyaltyCode(term)) {
      setHits(null);
      setLoading(false);
      setError('');
      return;
    }
    setLoading(true);
    const t = window.setTimeout(() => {
      posCall<{ results: LoyaltyHit[] }>(p.storeId, 'search', { q: term }, p.ownerUid)
        .then((r) => {
          if (seq === seqRef.current) {
            setHits(r.results);
            setError('');
          }
        })
        .catch((e) => {
          if (seq === seqRef.current) {
            setHits(null);
            setError((e as Error).message);
          }
        })
        .finally(() => {
          if (seq === seqRef.current) setLoading(false);
        });
    }, 250);
    return () => window.clearTimeout(t);
  }, [q, p.storeId, p.ownerUid]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    if (!term) return;
    const scanAttempt = p.onScanCode(term);
    if (!scanAttempt) return;
    setBusy(true);
    setError('');
    try {
      const outcome = await scanAttempt;
      if (outcome.ok) p.onClose();
      else setError(outcome.detail ? `${outcome.title} — ${outcome.detail}` : outcome.title);
    } finally {
      setBusy(false);
    }
  };

  const handlePick = async (hit: LoyaltyHit) => {
    setBusy(true);
    setError('');
    try {
      await p.onPickCard(hit.cardId);
      p.onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={p.onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Věrnostní karta zákazníka"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white dark:bg-gray-800 sm:rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3 dark:border-gray-700">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Věrnostní karta</h3>
          <button
            type="button"
            onClick={p.onClose}
            aria-label="Zavřít"
            className="-mr-2 flex h-10 w-10 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-3">
          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
              autoComplete="off"
              placeholder="Jméno, e-mail, číslo nebo kód karty"
              aria-label="Hledat zákazníka nebo zadat kód karty"
              className="flex-1 min-w-0 px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:border-transparent"
            />
            {looksLikeLoyaltyCode(q.trim()) && (
              <button
                type="submit"
                disabled={busy}
                className="px-3.5 py-2.5 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
              >
                Načíst
              </button>
            )}
          </form>
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          {loading && !hits ? (
            <div className="flex justify-center py-6">
              <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
            </div>
          ) : hits?.length ? (
            <ul className="divide-y divide-gray-200 overflow-hidden rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
              {hits.map((h) => (
                <li key={h.cardId}>
                  <button
                    type="button"
                    disabled={busy || h.status === 'blocked'}
                    onClick={() => void handlePick(h)}
                    className="flex min-h-[54px] w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-50 disabled:opacity-60 dark:hover:bg-gray-700"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-gray-900 dark:text-white">
                        {h.name}
                      </span>
                      <span className="block truncate text-xs text-gray-600 dark:text-gray-300">
                        {h.status === 'blocked'
                          ? 'Karta je zablokovaná'
                          : [h.contact, `karta …${h.number.slice(-4)}`].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="flex-shrink-0 text-xs font-medium tabular-nums text-gray-700 dark:text-gray-200">
                      {formatBalance(h.balance, h.unit)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-gray-400" />
                  </button>
                </li>
              ))}
            </ul>
          ) : hits ? (
            <p className="py-3 text-center text-sm text-gray-600 dark:text-gray-300">
              Zákazník nebyl nalezen.
            </p>
          ) : (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Zadejte alespoň 3 znaky pro vyhledání zákazníka, nebo vložte kód věrnostní karty.
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function Payment({
  initialAction,
  terminalEnabled,onTerminal,
  storeId,
  ownerUid,
  storeName,
  cart,
  lock,
  onClose,
  onSuccess,
}: RestaurantPaymentProps) {
  const storeDoc = useStore();
  const canDiscount = useStorePermission('posDiscount');
  const canSeeProfit = useStorePermission('reportsProfit');
  const loyaltyEnabled = Boolean(storeDoc?.loyalty?.enabled);

  const [discount, setDiscount] = useState<RestaurantDiscount>(null);
  const [showDiscountModal, setShowDiscountModal] = useState(canDiscount && initialAction === 'discount');
  const [products, setProducts] = useState<Product[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [eetResultSource, setEetResultSource] = useState<EetResultSource | null>(null);

  const submittingRef = useRef(false);
  const uncertainRef = useRef(false);
  const paidRef = useRef(false);
  const pendingPayloadRef = useRef<RestaurantPayPayload | null>(null);
  const pendingPrintDraftRef = useRef<SaleDraftObject | null>(null);

  submittingRef.current = submitting;
  uncertainRef.current = uncertain;

  const needsProductLookup = useMemo(() => {
    const missingVat = isVatPayer(storeDoc) && cart.some((item) => !isValidVatRate(item.vatRate));
    return missingVat || loyaltyEnabled;
  }, [storeDoc, cart, loyaltyEnabled]);

  useEffect(() => {
    if (!needsProductLookup || !storeId || !ownerUid) return;
    let active = true;
    const loadProducts = async () => {
      try {
        if (!canSeeProfit) {
          const data = await fetchRedactedProducts(storeId, ownerUid);
          if (active) setProducts(data);
          return;
        }
        const snap = await getDocs(collection(db, 'users', ownerUid, 'stores', storeId, 'products'));
        if (!active) return;
        const loaded: Product[] = [];
        snap.forEach((d) => {
          const data = d.data();
          loaded.push({
            id: d.id,
            name: data.name || 'Neznámý produkt',
            price: data.price || 0,
            category: data.category,
            isPopular: data.isPopular || false,
            soldCount: data.soldCount || 0,
            createdAt: data.createdAt ? data.createdAt.toDate() : new Date(),
            updatedAt: data.updatedAt ? data.updatedAt.toDate() : new Date(),
            ...(isValidVatRate(data.vatRate) ? { vatRate: data.vatRate } : {}),
          });
        });
        setProducts(loaded);
      } catch (err) {
        console.warn('Restaurace: nepodařilo se načíst katalog pro DPH/věrnost:', err);
      }
    };
    void loadProducts();
    return () => {
      active = false;
    };
  }, [needsProductLookup, storeId, ownerUid, canSeeProfit]);

  const productVatRates = useMemo(
    () => (products.length > 0 ? new Map(products.map((p) => [p.id, p.vatRate] as const)) : undefined),
    [products]
  );

  const effectiveDiscountInput = canDiscount ? discount : null;

  const loyalty = useRestaurantLoyalty({
    storeId,
    ownerUid,
    enabled: loyaltyEnabled,
    cart,
    products,
    discount: effectiveDiscountInput,
  });

  const openLoyalty = loyalty.open;
  useEffect(() => {
    if (initialAction === 'loyalty' && loyaltyEnabled) openLoyalty({ view: 'search' });
  }, [initialAction, loyaltyEnabled, openLoyalty]);

  const totals = useMemo(
    () =>
      calculateRestaurantTotals({
        cart,
        discount: effectiveDiscountInput,
        canDiscount,
        loyaltyResult: loyalty.result,
      }),
    [cart, effectiveDiscountInput, canDiscount, loyalty.result]
  );

  const finishSuccess = useCallback(() => {
    setEetResultSource(null);
    onSuccess();
  }, [onSuccess]);

  const handleSafeClose = useCallback(() => {
    if (submittingRef.current || uncertainRef.current || paidRef.current) return;
    loyalty.clear();
    onClose();
  }, [loyalty, onClose]);

  const handleRestaurantSave = useCallback(
    async ({ draft, nonEvidenceReason }: CheckoutCustomSaveContext) => {
      if (paidRef.current || submittingRef.current) return;

      setErrorMessage(null);
      let payload: RestaurantPayPayload;
      let printDraft: SaleDraftObject;

      if (uncertainRef.current && pendingPayloadRef.current && pendingPrintDraftRef.current) {
        // V nejistém stavu vždy opakujeme přesně tentýž idempotentní požadavek pod stejným zámkem.
        payload = pendingPayloadRef.current;
        printDraft = pendingPrintDraftRef.current;
      } else {
        try {
          payload = buildRestaurantPayPayload({
            storeId,
            ownerUid,
            lock,
            draft,
            nonEvidenceReason,
            allowCost: canSeeProfit,
          });
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : 'Neplatná data platby.');
          return;
        }
        printDraft = draft;
        pendingPayloadRef.current = payload;
        pendingPrintDraftRef.current = printDraft;
      }

      submittingRef.current = true;
      setSubmitting(true);
      try {
        const outcome = await submitRestaurantPayment(payload);
        if (outcome.ok) {
          paidRef.current = true;
          uncertainRef.current = false;
          setUncertain(false);
          setErrorMessage(null);
          pendingPayloadRef.current = null;
          pendingPrintDraftRef.current = null;
          loyalty.markSettled();

          const { response } = outcome;
          autoPrintReceipt(
            {
              ...printDraft,
              id: response.saleId,
              documentId: lock,
              storeId,
              userId: ownerUid,
              ...(response.receiptNo ? { receiptNo: response.receiptNo } : {}),
              ...(response.eet ? { eet: response.eet } : {}),
              createdAt: new Date(),
            } as unknown as Sale,
            storeDoc
          );
          notifyStoreSalesChanged(storeId);

          if (response.eet?.status) {
            setEetResultSource({
              kind: 'checkout',
              saleId: response.saleId,
              save: { kind: 'finalized', result: response },
              amountLabel: `${payload.sale.totalAmount.toFixed(2)} Kč`,
              isTest: false,
            });
            return;
          }

          finishSuccess();
          return;
        }

        if (outcome.uncertain) {
          uncertainRef.current = true;
          setUncertain(true);
          setErrorMessage(outcome.message);
          return;
        }

        if (outcome.fromServer) {
          // Jednoznačné odmítnutí serverem (4xx): platba neproběhla, stav není nejistý.
          uncertainRef.current = false;
          setUncertain(false);
          pendingPayloadRef.current = null;
          pendingPrintDraftRef.current = null;
          setErrorMessage(outcome.message);
          return;
        }

        // Lokální chyba před odesláním (např. offline): předchozí nejistý stav nikdy nerušíme.
        if (!uncertainRef.current) {
          pendingPayloadRef.current = null;
          pendingPrintDraftRef.current = null;
        }
        setErrorMessage(outcome.message);
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [storeId, ownerUid, lock, canSeeProfit, loyalty, storeDoc, finishSuccess]
  );

  const lockedControls = submitting || uncertain;
  const hasAdjustments = canDiscount || loyaltyEnabled;

  const adjustmentsSlot = hasAdjustments ? (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-2">
        {canDiscount && (
          <button
            type="button"
            disabled={lockedControls}
            onClick={() => setShowDiscountModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <Percent className="h-3.5 w-3.5 text-green-600" />
            {totals.effectiveDiscount ? 'Upravit slevu' : 'Přidat slevu'}
          </button>
        )}
        {loyaltyEnabled && !loyalty.customer && (
          <button
            type="button"
            disabled={lockedControls || loyalty.busy}
            onClick={() => loyalty.open({ view: 'search' })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <UserRound className="h-3.5 w-3.5 text-brand-600" />
            Věrnostní karta
          </button>
        )}
      </div>

      {loyalty.mod && (loyalty.customer || loyalty.conflict) && (
        <div className={lockedControls ? 'pointer-events-none opacity-60' : undefined}>
          <loyalty.mod.CustomerPanel l={loyalty} addProduct={() => false} />
        </div>
      )}

      {loyalty.mod && loyalty.result && loyalty.result.discounts.length > 0 && (
        <div className={`space-y-1.5 ${lockedControls ? 'pointer-events-none opacity-60' : ''}`}>
          <loyalty.mod.DiscountRows l={loyalty} />
        </div>
      )}

      {totals.effectiveDiscount && totals.manualDiscountAmount > 0 && (
        <div className="flex items-center justify-between px-3 py-2 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-700 text-xs">
          <span className="font-medium text-green-700 dark:text-green-300 truncate">
            Sleva{' '}
            {totals.effectiveDiscount.type === 'percentage'
              ? `${totals.effectiveDiscount.value} %`
              : formatPosCzk(totals.effectiveDiscount.value)}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-semibold text-green-700 dark:text-green-400">
              -{totals.manualDiscountAmount.toFixed(2)} Kč
            </span>
            <button
              type="button"
              disabled={lockedControls}
              onClick={() => setDiscount(null)}
              aria-label="Odstranit slevu"
              className="w-6 h-6 rounded bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 flex items-center justify-center disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  ) : undefined;

  const statusBanner = errorMessage ? (
    <div
      role="alert"
      className={`px-3.5 py-2.5 rounded-xl border text-xs space-y-1 ${
        uncertain
          ? 'bg-amber-50 dark:bg-amber-900/20 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
          : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-700 text-red-700 dark:text-red-300'
      }`}
    >
      <div className="flex items-start gap-2">
        {uncertain ? (
          <RefreshCw className="h-4 w-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : (
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-red-600 dark:text-red-400" />
        )}
        <p className="leading-relaxed">{errorMessage}</p>
      </div>
    </div>
  ) : undefined;

  if (eetResultSource) {
    return (
      <EetResultHost
        key={eetResultSource.saleId}
        uid={ownerUid}
        storeId={storeId}
        store={storeDoc}
        source={eetResultSource}
        onClose={finishSuccess}
      />
    );
  }

  return (
    <>
      <CheckoutModal
        onClose={handleSafeClose}
        onSuccess={finishSuccess}
        cart={cart}
        totalAmount={totals.totalAmount}
        storeId={storeId}
        ownerUid={ownerUid}
        storeName={storeName}
        discount={totals.effectiveDiscount}
        discountAmount={totals.discountAmount}
        finalAmount={totals.finalAmount}
        loyalty={loyalty.sale}
        productVatRates={productVatRates}
        fixedDocumentId={lock}
        czkOnly={true}
        disableTestSales={true}
        terminalStart={terminalEnabled && sumUpService.hasAffiliateKeyConfigured() ? async ctx=>{
          if(submittingRef.current)return;
          submittingRef.current=true;setSubmitting(true)
          try{
            const start=buildRestaurantPayPayload({storeId,ownerUid,lock,draft:ctx.draft,nonEvidenceReason:ctx.nonEvidenceReason,allowCost:false})
            const response=await fetch('/api/restaurant/terminal',{method:'POST',headers:{Authorization:'Bearer '+await getIdTokenOrNull(),'Content-Type':'application/json'},body:JSON.stringify({storeId,ownerUid,documentId:lock,start})})
            const data=await response.json()
            if(!response.ok||!data.started)throw Error(data.error||'Terminál nelze spustit.')
            onTerminal?.()
            sumUpService.openSumUpForCardPayment({storeId,foreignTxId:lock,amount:start.sale.totalAmount,currency:'CZK',title:storeName,tableReturn:true})
          }catch(e){setErrorMessage(e instanceof Error?e.message:'Platbu se nepodařilo zahájit.');onTerminal?.()}
          finally{submittingRef.current=false;setSubmitting(false)}
        }:undefined}
        manualCardOnly={true}
        manualCardNotice="V restauraci se platba kartou potvrzuje ručně po úhradě na terminálu SumUp (bez automatického přesměrování). Po zaplacení klikněte na tlačítko níže."
        preventClose={lockedControls}
        adjustmentsSlot={adjustmentsSlot}
        statusBanner={statusBanner}
        submitLabel={uncertain ? 'Zkusit znovu ověřit' : undefined}
        customSave={handleRestaurantSave}
      />

      {showDiscountModal && canDiscount && !lockedControls && (
        <DiscountModal
          onClose={() => setShowDiscountModal(false)}
          onApply={(next) => setDiscount(next)}
        />
      )}

      {loyalty.sheet && loyaltyEnabled && !lockedControls && (
        <RestaurantCustomerPicker
          storeId={storeId}
          ownerUid={ownerUid}
          onPickCard={(cardId) => loyalty.attach(cardId)}
          onScanCode={(code) => loyalty.scan(code)}
          onClose={() => loyalty.open(null)}
        />
      )}
    </>
  );
}
