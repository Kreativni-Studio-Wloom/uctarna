'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  SlidersHorizontal,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  UtensilsCrossed,
  Wine,
  X,
} from 'lucide-react';
import { cardRates, fixedFeeCents } from '@/lib/restaurant/guestFees';
import { GuestAgreement } from './GuestAgreement';
import { GuestFees } from './GuestFees';
import { authHeaders } from '@/lib/authHeaders';
import { tableMenuUrl, tableQrSvg } from '@/lib/restaurant/tableQr';
import { svgUri } from '@/lib/loyalty/qr';
import { isTable, type Room } from '@/lib/restaurant/model';
import {
  DEFAULT_TOKEN_EXPIRY_DAYS,
  formatCzk,
  formatCentsCzk,
  stripeReady,
  type GuestSettingsAdminResponse,
  type GuestTokenSummary,
} from '@/lib/restaurant/guestTypes';

export interface GuestSettingsProps {
  storeId: string;
  ownerUid: string;
  rooms: Room[];
  isOwner: boolean;
  onClose: () => void;
}

type TabId = 'overview' | 'tokens' | 'menu' | 'stripe';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateCs(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('cs-CZ', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}

function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="relative inline-flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span className="relative h-6 w-11 rounded-full bg-gray-200 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:shadow-sm after:transition-transform peer-checked:bg-brand-600 peer-checked:after:translate-x-full peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500 peer-focus-visible:ring-offset-2 peer-disabled:opacity-50 dark:bg-gray-600 dark:ring-offset-gray-800" />
    </label>
  );
}

export function GuestSettings({ storeId, ownerUid, rooms, isOwner, onClose }: GuestSettingsProps) {
  const [tab, setTab] = useState<TabId>('overview');
  const [data, setData] = useState<GuestSettingsAdminResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const dialog = React.useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 5500);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  // Formulářové stavy
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [maxOrderItems, setMaxOrderItems] = useState(30);
  const [maxOrderAmountCzk, setMaxOrderAmountCzk] = useState(15000);
  const [allowedProductIds, setAllowedProductIds] = useState<Set<string>>(new Set());
  const [allowedExtraIds, setAllowedExtraIds] = useState<Set<string>>(new Set());
  const [unavailableProductIds, setUnavailableProductIds] = useState<Set<string>>(new Set());
  const [menuDirty, setMenuDirty] = useState(false);
  const [menuSearch, setMenuSearch] = useState('');

  // QR tokeny
  const [expiryDays, setExpiryDays] = useState<number>(DEFAULT_TOKEN_EXPIRY_DAYS);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [previewToken, setPreviewToken] = useState<GuestTokenSummary | null>(null);

  const hydrateFromData = useCallback((res: GuestSettingsAdminResponse) => {
    setData(res);
    setWelcomeMessage(res.settings.welcomeMessage ?? '');
    setMaxOrderItems(res.settings.maxOrderItems);
    setMaxOrderAmountCzk(res.settings.maxOrderAmountCzk);
    setAllowedProductIds(new Set(res.settings.allowedProductIds));
    setAllowedExtraIds(new Set(res.settings.allowedExtraIds));
    setUnavailableProductIds(new Set(res.settings.unavailableProductIds));
    setMenuDirty(false);
  }, []);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const qs = new URLSearchParams({ storeId, ownerUid });
      const resp = await fetch(`/api/restaurant/guest/settings?${qs.toString()}`, {
        headers,
        cache: 'no-store',
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Nepodařilo se načíst nastavení objednávek přes QR kód.');
      hydrateFromData(json as GuestSettingsAdminResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nepodařilo se načíst nastavení.');
    } finally {
      setLoading(false);
    }
  }, [storeId, ownerUid, hydrateFromData]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const effectiveIsOwner = isOwner && (data ? data.isOwner : true);

  const stripe = data?.settings.stripe;
  const ready = !!stripe && stripeReady(stripe);
  const needsAgreement = !!data && !data.stripeSandboxMode && !data.settings.agreement;
  const connectBlocked = needsAgreement
    ? 'Nejdřív potvrďte údaje pro hosty a podmínky v záložce Režim QR.'
    : !data?.stripeConfigured || !data.stripeWebhookConfigured
      ? 'Účtárna zatím nemá připravené propojení se Stripe. Kontaktujte podporu Účtárny.'
      : null;
  const blocked = connectBlocked || data?.eetProblem;
  const active = !blocked && ready && data?.settings.enabled && data.settings.onlinePaymentEnabled;

  const liveRooms = useMemo(() => {
    if (data?.rooms && data.rooms.length > 0) return data.rooms;
    return rooms;
  }, [data?.rooms, rooms]);

  const liveTableList = useMemo(() => {
    const out: Array<{
      roomId: string;
      roomName: string;
      tableId: string;
      tableName: string;
      seats: number;
    }> = [];
    for (const room of liveRooms) {
      for (const obj of room.objects ?? []) {
        if (isTable(obj)) {
          out.push({
            roomId: room.id,
            roomName: room.name || 'Místnost',
            tableId: obj.id,
            tableName: obj.name || obj.id,
            seats: obj.seats ?? 0,
          });
        }
      }
    }
    return out;
  }, [liveRooms]);

  const activeTokenByTable = useMemo(() => {
    const map = new Map<string, GuestTokenSummary>();
    for (const t of data?.tokens ?? []) {
      if (t.active && !map.has(t.tableId)) {
        map.set(t.tableId, t);
      }
    }
    return map;
  }, [data?.tokens]);

  const menuUrlFor = useCallback(
    (token: string) => {
      if (typeof window === 'undefined') return `/menu/${token}`;
      return tableMenuUrl(data?.menuOrigin || window.location.origin, token);
    },
    [data?.menuOrigin],
  );

  const saveSettingsPatch = async (patch: Record<string, unknown>, successMsg: string, busyKey = 'save') => {
    setBusy(busyKey);
    setError(null);
    setNotice(null);
    try {
      const headers = { ...(await authHeaders()), 'Content-Type': 'application/json' };
      const resp = await fetch('/api/restaurant/guest/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ storeId, ownerUid, ...patch }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Uložení se nepodařilo.');
      setData((prev) => (prev ? { ...prev, settings: json.settings } : prev));
      if (busyKey === 'save-menu') setMenuDirty(false);
      setNotice(successMsg);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Uložení se nepodařilo.');
    } finally {
      setBusy(null);
    }
  };

  const handleIssueTokens = async (payload: { tableId?: string; allTables?: boolean }) => {
    setBusy(payload.allTables ? 'issue-all' : `issue-${payload.tableId}`);
    setError(null);
    setNotice(null);
    try {
      const headers = { ...(await authHeaders()), 'Content-Type': 'application/json' };
      const resp = await fetch('/api/restaurant/guest/tokens', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          storeId,
          ownerUid,
          ...payload,
          expiresInDays: expiryDays,
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'QR kód se nepodařilo vygenerovat.');
      setData((prev) => (prev ? { ...prev, tokens: json.tokens } : prev));
      setNotice(
        payload.allTables
          ? `Vygenerováno ${json.created?.length ?? 0} QR kódů ${expiryDays ? 's platností ' + expiryDays + ' dní' : 'bez omezení platnosti'}.`
          : `QR kód stolu byl vygenerován (${expiryDays ? 'platnost ' + expiryDays + ' dní' : 'bez omezení platnosti'}).`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'QR kód se nepodařilo vygenerovat.');
    } finally {
      setBusy(null);
    }
  };

  const handleRevokeTokens = async (payload: { tokenHash?: string; revokeAll?: boolean }) => {
    setBusy(payload.revokeAll ? 'revoke-all' : `revoke-${payload.tokenHash}`);
    setError(null);
    setNotice(null);
    try {
      const headers = { ...(await authHeaders()), 'Content-Type': 'application/json' };
      const resp = await fetch('/api/restaurant/guest/tokens', {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ storeId, ownerUid, ...payload }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'QR kód se nepodařilo zneplatnit.');
      setData((prev) => (prev ? { ...prev, tokens: json.tokens } : prev));
      setNotice(
        payload.revokeAll
          ? `Zneplatněno ${json.revokedCount ?? 0} QR kódů.`
          : 'QR kód byl okamžitě zneplatněn.',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Zneplatnění se nepodařilo.');
    } finally {
      setBusy(null);
    }
  };

  const handlePrintQrCards = (tokensToPrint: GuestTokenSummary[]) => {
    const activeTokens = tokensToPrint.filter((t) => t.active);
    if (!activeTokens.length) {
      setError('Nejsou žádné aktivní QR kódy k tisku.');
      return;
    }
    const storeName = data?.storeName || 'Restaurace';
    const cardsHtml = activeTokens
      .map((t) => {
        const url = menuUrlFor(t.token);
        const svg = tableQrSvg(url);
        return `
          <div class="card">
            <div class="store">${escapeHtml(storeName)}</div>
            <div class="table">${escapeHtml(t.tableName)}</div>
            ${t.roomName ? `<div class="room">${escapeHtml(t.roomName)}</div>` : ''}
            <div class="qr">${svg}</div>
            <div class="cta">Naskenujte QR kód telefonem</div>
            <div class="sub">Zaplaťte celý účet nebo jen svou část.</div>
            <div class="exp">${t.expiresAt ? 'QR kód platí do ' + escapeHtml(formatDateCs(t.expiresAt)) : 'Platnost bez omezení'}</div>
          </div>
        `;
      })
      .join('');

    const win = window.open('', '_blank', 'width=900,height=720');
    if (!win) {
      setError('Prohlížeč zablokoval vyskakovací okno pro tisk. Povolte vyskakovací okna.');
      return;
    }
    win.document.open();
    win.document.write(`<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8" />
  <title>QR karty stolů – ${escapeHtml(storeName)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 20px; background: #f5f5f4; color: #1c1917; }
    .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
    .toolbar button { padding: 10px 18px; border-radius: 8px; border: none; background: #1c1917; color: #fff; font-weight: 600; cursor: pointer; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
    .card { background: #fff; border: 1.5px solid #d6d3d1; border-radius: 16px; padding: 20px; text-align: center; page-break-inside: avoid; break-inside: avoid; }
    .store { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: #78716c; font-weight: 600; }
    .table { font-size: 26px; font-weight: 800; margin-top: 4px; color: #1c1917; }
    .room { font-size: 13px; color: #57534e; margin-top: 2px; }
    .qr { margin: 14px auto; display: flex; justify-content: center; }
    .qr svg { width: 196px; height: 196px; display: block; }
    .cta { font-size: 15px; font-weight: 700; margin-top: 8px; }
    .sub { font-size: 12px; color: #57534e; margin-top: 4px; }
    .exp { font-size: 10px; color: #a8a29e; margin-top: 10px; }
    @media print {
      body { background: #fff; padding: 0; }
      .toolbar { display: none; }
      .grid { gap: 12px; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><strong>${escapeHtml(storeName)}</strong> · ${activeTokens.length} aktivních QR karet</div>
    <button onclick="window.print()">Vytisknout</button>
  </div>
  <div class="grid">${cardsHtml}</div>
</body>
</html>`);
    win.document.close();
  };

  const handleStripeOnboard = async () => {
    setBusy('stripe-onboard');
    setError(null);
    setNotice(null);
    try {
      const headers = { ...(await authHeaders()), 'Content-Type': 'application/json' };
      const returnPath =
        typeof window !== 'undefined' ? window.location.pathname + '?view=settings&tab=restaurace' : '/';
      const resp = await fetch('/api/restaurant/guest/stripe/onboard', {
        method: 'POST',
        headers,
        body: JSON.stringify({ storeId, ownerUid, returnPath }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Nepodařilo se otevřít ověření ve Stripe.');
      if (json.url) {
        window.location.href = json.url;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Propojení se Stripe se nezdařilo.');
    } finally {
      setBusy(null);
    }
  };

  const handleStripeSync = useCallback(async () => {
    setBusy('stripe-sync');
    setError(null);
    setNotice(null);
    try {
      const headers = { ...(await authHeaders()), 'Content-Type': 'application/json' };
      const resp = await fetch('/api/restaurant/guest/stripe/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({ storeId, ownerUid }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Synchronizace Stripe selhala.');
      setData((prev) =>
        prev
          ? {
              ...prev,
              settings: {
                ...prev.settings,
                stripe: json.stripe,
                ...(!stripeReady(json.stripe) ? { onlinePaymentEnabled: false } : {}),
              },
            }
          : prev,
      );
      setNotice(
        stripeReady(json.stripe) ? 'Stripe povolil platby i výplaty.' : 'Stav účtu Stripe je aktuální.',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Synchronizace Stripe selhala.');
    } finally {
      setBusy(null);
    }
  }, [storeId, ownerUid]);

  useEffect(() => {
    if (!data || !effectiveIsOwner) return;
    const url = new URL(location.href);
    const result = url.searchParams.get('guestStripe');
    if (!result || url.searchParams.get('storeId') !== storeId) return;
    url.searchParams.delete('guestStripe');
    url.searchParams.delete('storeId');
    history.replaceState(history.state, '', url);
    setTab('stripe');
    if (result === 'return') void handleStripeSync();
    else setNotice('Odkaz vypršel. Pokračujte tlačítkem pro ověření účtu.');
  }, [data, effectiveIsOwner, storeId, handleStripeSync]);

  const copyLink = async (tokenSummary: GuestTokenSummary) => {
    try {
      await navigator.clipboard.writeText(menuUrlFor(tokenSummary.token));
      setCopiedHash(tokenSummary.tokenHash);
      setTimeout(() => setCopiedHash(null), 2000);
    } catch {
      setError('Odkaz se nepodařilo zkopírovat.');
    }
  };

  const mainProducts = useMemo(() => (data?.products ?? []).filter((p) => !p.isExtra), [data?.products]);
  const extraProducts = useMemo(() => (data?.products ?? []).filter((p) => p.isExtra), [data?.products]);

  const filteredMainProducts = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    if (!q) return mainProducts;
    return mainProducts.filter(
      (p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q),
    );
  }, [mainProducts, menuSearch]);

  const filteredExtraProducts = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    if (!q) return extraProducts;
    return extraProducts.filter((p) => p.name.toLowerCase().includes(q));
  }, [extraProducts, menuSearch]);

  const toggleInSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setMenuDirty(true);
  };

  const activeTokensCount = useMemo(
    () => (data?.tokens ?? []).filter((t) => t.active).length,
    [data?.tokens],
  );

  return (
    <dialog
      ref={dialog}
      aria-label="QR pro hosty"
      onCancel={(event) => {
        event.preventDefault();
        if (previewToken) setPreviewToken(null);
        else onClose();
      }}
      className="!m-auto h-dvh max-h-[100dvh] w-full max-w-5xl overflow-hidden bg-white p-0 text-gray-900 shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm sm:h-[min(90dvh,740px)] sm:w-[94vw] sm:rounded-2xl dark:bg-gray-900 dark:text-gray-100"
    >
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center gap-3 border-b border-gray-200 px-4 py-2 sm:px-6 sm:py-4 dark:border-gray-700">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-400/15 dark:text-brand-300">
            <QrCode size={21} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold sm:text-xl">QR pro hosty</h2>
            <p className="truncate text-sm text-gray-500 dark:text-gray-400">
              {data?.storeName || 'Restaurace'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavřít nastavení QR kódů"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-xl text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <X size={20} />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            aria-label="Nastavení pro hosty"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-gray-200 bg-gray-50 p-2 md:w-56 md:flex-col md:border-b-0 md:border-r md:p-4 dark:border-gray-700 dark:bg-gray-800/60"
          >
            {(
              [
                { id: 'overview', label: 'Režim QR', icon: SlidersHorizontal },
                { id: 'tokens', label: 'QR kódy', icon: QrCode },
                { id: 'menu', label: 'Nabídka', icon: UtensilsCrossed },
                { id: 'stripe', label: 'Online platby', icon: CreditCard },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={tab === id}
                onClick={() => {
                  setTab(id);
                  setNotice(null);
                  setError(null);
                }}
                className="flex flex-1 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1 py-2 text-[11px] font-medium text-gray-600 transition-colors hover:bg-gray-100 aria-pressed:bg-brand-100 aria-pressed:text-brand-800 sm:text-sm md:flex-none md:flex-row md:justify-start md:gap-3 md:px-3 dark:text-gray-300 dark:hover:bg-gray-700 dark:aria-pressed:bg-brand-400/15 dark:aria-pressed:text-brand-200"
              >
                <Icon size={17} />
                {label}
              </button>
            ))}
          </nav>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div key={tab} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 sm:p-6">
              {loading ? (
                <div className="py-16 text-center text-sm text-gray-500 dark:text-gray-400">
                  Načítám nastavení objednávek přes QR kód…
                </div>
              ) : !data ? (
                <div className="py-12 text-center space-y-3">
                  <p className="text-sm text-gray-600 dark:text-gray-400">Nastavení se nepodařilo načíst.</p>
                  <button
                    type="button"
                    onClick={() => void loadSettings()}
                    className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium"
                  >
                    Zkusit znovu
                  </button>
                </div>
              ) : (
                <>
                  {/* TAB 1: PŘEHLED */}
                  {tab === 'overview' && (
                    <div className="space-y-5">
                      <div className="space-y-3">
                        <h3 className="text-lg font-semibold">QR kódy u stolu</h3>
                        {!data.stripeSandboxMode && effectiveIsOwner && (
                          <GuestAgreement
                            key={data.settings.agreement?.at ?? 'new'}
                            data={data}
                            busy={busy !== null}
                            save={(patch, message) => saveSettingsPatch(patch, message, 'agreement')}
                          />
                        )}
                        {needsAgreement && !effectiveIsOwner && (
                          <p>
                            Nejdřív musí majitel restaurace doplnit údaje pro hosty a potvrdit podmínky QR.
                          </p>
                        )}
                        <div className="divide-y divide-gray-200 rounded-xl bg-gray-50 px-4 dark:divide-gray-700 dark:bg-gray-800">
                          <div className="flex items-center justify-between gap-4 py-4">
                            <div>
                              <p className="font-semibold">QR pro hosty</p>
                              <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                                {data.settings.enabled
                                  ? data.settings.paymentOnly
                                    ? 'Hostům se zobrazí pouze platba.'
                                    : 'Hosté si mohou objednat z nabídky. Příprava začne po zaplacení přes Stripe.'
                                  : 'Před zapnutím vyberte nabídku a vytvořte QR kódy pro stoly.'}
                              </p>
                            </div>
                            <Switch
                              label="QR pro hosty"
                              checked={data.settings.enabled}
                              disabled={busy !== null || (needsAgreement && !data.settings.enabled)}
                              onChange={(enabled) =>
                                void saveSettingsPatch(
                                  { enabled },
                                  enabled ? 'QR kódy jsou aktivní.' : 'QR kódy jsou vypnuté.',
                                  'toggle-enabled',
                                )
                              }
                            />
                          </div>
                          <div className="space-y-2 py-4">
                            <p className="font-semibold">Co hosté uvidí po načtení kódu?</p>
                            <div className="grid gap-1 rounded-xl bg-gray-200 p-1 dark:bg-gray-950 sm:grid-cols-2">
                              {[true, false].map((paymentOnly) => (
                                <button
                                  type="button"
                                  disabled={!!busy}
                                  key={String(paymentOnly)}
                                  aria-pressed={data.settings.paymentOnly === paymentOnly}
                                  className="rounded-lg p-2.5 text-sm font-medium aria-pressed:bg-white aria-pressed:shadow-sm dark:aria-pressed:bg-gray-700"
                                  onClick={() =>
                                    void saveSettingsPatch({ paymentOnly }, 'Režim QR kódů je uložený.')
                                  }
                                >
                                  {paymentOnly ? 'Jen platba' : 'Objednání a platba'}
                                </button>
                              ))}
                            </div>
                            {!active ? (
                              <p className="text-sm text-amber-800 dark:text-amber-300">
                                Online platby nejsou aktivní.{' '}
                                {data.settings.paymentOnly
                                  ? 'Hosté nebudou moci zaplatit ani objednat.'
                                  : 'Hosté mohou objednávat a platit u obsluhy.'}{' '}
                                <button
                                  type="button"
                                  className="font-semibold underline"
                                  onClick={() => setTab('stripe')}
                                >
                                  Nastavit online platby
                                </button>
                              </p>
                            ) : (
                              <p className="text-sm">
                                Každý s QR kódem vidí položky otevřených účtů stolu a může zaplatit celý účet
                                nebo svou část.
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                      <h3 className="font-semibold">Pravidla pro objednávky</h3>
                      {/* Další parametry */}
                      <div className="grid grid-cols-1 sm:grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-4">
                        <label className="block">
                          <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
                            Max. počet položek
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={60}
                            value={maxOrderItems}
                            onChange={(e) => setMaxOrderItems(Number(e.target.value))}
                            className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-white"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
                            Limit objednávky (Kč)
                          </span>
                          <input
                            type="number"
                            min={50}
                            max={100000}
                            step={50}
                            value={maxOrderAmountCzk}
                            onChange={(e) => setMaxOrderAmountCzk(Number(e.target.value))}
                            className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-white"
                          />
                        </label>
                      </div>

                      <label className="block">
                        <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
                          Uvítání pro hosty (nepovinné, až 200 znaků)
                        </span>
                        <input
                          type="text"
                          maxLength={200}
                          placeholder="Objednávku vám přineseme ke stolu."
                          value={welcomeMessage}
                          onChange={(e) => setWelcomeMessage(e.target.value)}
                          className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-white"
                        />
                      </label>
                    </div>
                  )}

                  {/* TAB 2: QR KÓDY STOLŮ */}
                  {tab === 'tokens' && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 p-4">
                        <div className="flex items-center gap-2.5">
                          <label className="text-xs font-medium text-gray-700 dark:text-gray-300">
                            Platnost QR kódů
                          </label>
                          <select
                            value={expiryDays}
                            onChange={(e) => setExpiryDays(Number(e.target.value))}
                            className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2.5 py-1.5 text-sm text-gray-900 dark:text-white"
                          >
                            <option value={1}>1 den</option>
                            <option value={7}>7 dní</option>
                            <option value={30}>30 dní</option>
                            <option value={90}>90 dní</option>
                            <option value={180}>180 dní</option>
                            <option value={365}>365 dní</option>
                            <option value={0}>Bez omezení</option>
                          </select>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busy !== null || liveTableList.length === 0}
                            onClick={() => void handleIssueTokens({ allTables: true })}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-medium disabled:opacity-50"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            Vytvořit kódy pro všechny stoly
                          </button>
                          <button
                            type="button"
                            disabled={activeTokensCount === 0}
                            onClick={() => handlePrintQrCards(data.tokens)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-medium disabled:opacity-50"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Vytisknout aktivní kódy ({activeTokensCount})
                          </button>
                          {activeTokensCount > 0 && (
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => void handleRevokeTokens({ revokeAll: true })}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Zneplatnit vše
                            </button>
                          )}
                        </div>
                      </div>

                      {liveTableList.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-gray-300 dark:border-gray-700 p-8 text-center text-sm text-gray-500 dark:text-gray-400">
                          Nejdřív přidejte stoly do plánu restaurace a zveřejněte ho.
                        </div>
                      ) : (
                        <div className="divide-y divide-gray-200 dark:divide-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                          {liveTableList.map((t) => {
                            const activeToken = activeTokenByTable.get(t.tableId);
                            return (
                              <div
                                key={t.tableId}
                                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-white dark:bg-gray-900"
                              >
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium text-sm text-gray-900 dark:text-white">
                                      {t.tableName}
                                    </span>
                                    <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400">
                                      {t.roomName}
                                    </span>
                                    {activeToken ? (
                                      <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300">
                                        {activeToken.expiresAt
                                          ? 'Aktivní do ' + formatDateCs(activeToken.expiresAt)
                                          : 'Bez omezení'}
                                      </span>
                                    ) : (
                                      <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-500">
                                        Bez QR
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {activeToken && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => setPreviewToken(activeToken)}
                                        className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"
                                      >
                                        Náhled QR
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void copyLink(activeToken)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"
                                      >
                                        {copiedHash === activeToken.tokenHash ? (
                                          <>
                                            <Check className="w-3.5 h-3.5 text-emerald-600" /> Zkopírováno
                                          </>
                                        ) : (
                                          <>
                                            <Copy className="w-3.5 h-3.5" /> Odkaz
                                          </>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy !== null}
                                        onClick={() =>
                                          void handleRevokeTokens({ tokenHash: activeToken.tokenHash })
                                        }
                                        className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                                      >
                                        Zneplatnit
                                      </button>
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busy !== null}
                                    onClick={() => void handleIssueTokens({ tableId: t.tableId })}
                                    className="px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-medium disabled:opacity-50"
                                  >
                                    {activeToken ? 'Obnovit QR' : 'Vytvořit QR'}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 3: NABÍDKA & DOSTUPNOST */}
                  {tab === 'menu' && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="relative flex-1 min-w-[200px]">
                          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            placeholder="Hledat položku nebo kategorii…"
                            value={menuSearch}
                            onChange={(e) => setMenuSearch(e.target.value)}
                            className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setAllowedProductIds(new Set(mainProducts.map((p) => p.id)));
                              setAllowedExtraIds(new Set(extraProducts.map((p) => p.id)));
                              setMenuDirty(true);
                            }}
                            className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 text-xs font-medium text-gray-700 dark:text-gray-300"
                          >
                            Povolit vše
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAllowedProductIds(new Set());
                              setAllowedExtraIds(new Set());
                              setMenuDirty(true);
                            }}
                            className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 text-xs font-medium text-gray-700 dark:text-gray-300"
                          >
                            Zrušit výběr
                          </button>
                          <button
                            type="button"
                            disabled={busy !== null || !menuDirty}
                            onClick={() =>
                              void saveSettingsPatch(
                                {
                                  allowedProductIds: Array.from(allowedProductIds),
                                  allowedExtraIds: Array.from(allowedExtraIds),
                                  unavailableProductIds: Array.from(unavailableProductIds),
                                },
                                'Nabídka pro hosty je uložená.',
                                'save-menu',
                              )
                            }
                            className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold disabled:opacity-40"
                          >
                            {busy === 'save-menu' ? 'Ukládám…' : 'Uložit nabídku'}
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Hosté uvidí jen vybrané položky. Pokud něco dojde, označte položku jako vyprodanou.
                      </p>

                      {/* Hlavní položky */}
                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                          Hlavní položky ({allowedProductIds.size} / {mainProducts.length} povoleno)
                        </h3>
                        <div className="divide-y divide-gray-200 dark:divide-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 max-h-72 overflow-y-auto">
                          {filteredMainProducts.map((p) => {
                            const allowed = allowedProductIds.has(p.id);
                            const soldOut = unavailableProductIds.has(p.id);
                            return (
                              <div
                                key={p.id}
                                className="flex items-center justify-between gap-2 px-3 py-2.5 bg-white dark:bg-gray-900"
                              >
                                <label className="flex items-center gap-3 min-w-0 cursor-pointer flex-1">
                                  <input
                                    type="checkbox"
                                    checked={allowed}
                                    onChange={() => toggleInSet(setAllowedProductIds, p.id)}
                                    className="rounded border-gray-300 h-5 w-5 shrink-0 accent-brand-600 focus:ring-brand-500"
                                  />
                                  <div className="min-w-0">
                                    <div className="break-words text-sm font-medium text-gray-900 dark:text-white">
                                      {p.name}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                                      {p.category && <span className="break-words">{p.category} ·</span>}
                                      <span className="inline-flex items-center gap-1">
                                        {p.station === 'bar' ? (
                                          <>
                                            <Wine className="w-3 h-3 text-purple-500" /> Bar
                                          </>
                                        ) : (
                                          <>
                                            <UtensilsCrossed className="w-3 h-3 text-orange-500" /> Kuchyně
                                          </>
                                        )}
                                      </span>
                                    </div>
                                  </div>
                                </label>
                                <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2.5">
                                  <span className="text-sm font-semibold text-gray-900 dark:text-white">
                                    {formatCzk(p.price)}
                                  </span>
                                  {allowed && (
                                    <button
                                      type="button"
                                      aria-pressed={soldOut}
                                      aria-label={'Vyprodáno · ' + p.name}
                                      onClick={() => toggleInSet(setUnavailableProductIds, p.id)}
                                      className={`px-2.5 py-1 rounded-xl text-xs font-medium transition-colors ${
                                        soldOut
                                          ? 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                                          : 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                                      }`}
                                    >
                                      {soldOut ? 'Vyprodáno' : 'Dostupné'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                          {filteredMainProducts.length === 0 && (
                            <div className="p-6 text-center text-sm text-gray-500">
                              Žádné odpovídající produkty.
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Doplňky (Extras) */}
                      {extraProducts.length > 0 && (
                        <div>
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                            Doplňky ({allowedExtraIds.size} / {extraProducts.length} povoleno)
                          </h3>
                          <div className="divide-y divide-gray-200 dark:divide-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 max-h-52 overflow-y-auto">
                            {filteredExtraProducts.map((p) => {
                              const allowed = allowedExtraIds.has(p.id);
                              const soldOut = unavailableProductIds.has(p.id);
                              return (
                                <div
                                  key={p.id}
                                  className="flex items-center justify-between gap-2 px-3 py-2 bg-white dark:bg-gray-900"
                                >
                                  <label className="flex items-center gap-3 min-w-0 cursor-pointer flex-1">
                                    <input
                                      type="checkbox"
                                      checked={allowed}
                                      onChange={() => toggleInSet(setAllowedExtraIds, p.id)}
                                      className="rounded border-gray-300 h-5 w-5 shrink-0 accent-brand-600 focus:ring-brand-500"
                                    />
                                    <span className="min-w-0 break-words text-sm text-gray-900 dark:text-white">
                                      {p.name}
                                    </span>
                                  </label>
                                  <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2.5">
                                    <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                                      +{formatCzk(p.price)}
                                    </span>
                                    {allowed && (
                                      <button
                                        type="button"
                                        aria-pressed={soldOut}
                                        aria-label={'Vyprodáno · ' + p.name}
                                        onClick={() => toggleInSet(setUnavailableProductIds, p.id)}
                                        className={`px-2.5 py-1 rounded-xl text-xs font-medium ${
                                          soldOut
                                            ? 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                                            : 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                                        }`}
                                      >
                                        {soldOut ? 'Vyprodáno' : 'Dostupné'}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {tab === 'stripe' && (
                    <div className="space-y-4 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-lg font-bold">Platby kartou přes QR kód</h3>
                        <span
                          className={
                            'rounded-full px-3 py-1 text-xs font-semibold ' +
                            (active
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200')
                          }
                        >
                          {!data.stripeConfigured
                            ? 'Nedostupné'
                            : data.stripeSandboxMode
                              ? 'Testovací režim'
                              : active
                                ? 'Platby aktivní'
                                : 'Platby neaktivní'}
                        </span>
                      </div>
                      <p>
                        Host zaplatí kartou na stránce Stripe. Peníze jdou přímo na účet provozovny{' '}
                        <strong>{data.storeName}</strong> u Stripe. Po odečtení poplatků je Stripe pošle na
                        váš bankovní účet.
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-50 px-4 py-3 text-brand-900 dark:bg-brand-400/10 dark:text-brand-200">
                        <span>
                          Standardní karta z EHP ·{' '}
                          <strong>
                            {(cardRates[0].bps / 100).toLocaleString('cs-CZ')} % +{' '}
                            {formatCentsCzk(fixedFeeCents)}
                          </strong>
                        </span>
                        <button
                          type="button"
                          className="font-semibold underline underline-offset-2"
                          onClick={() =>
                            dialog.current?.querySelector<HTMLInputElement>('#qr-fee-amount')?.focus()
                          }
                        >
                          Spočítat poplatek
                        </button>
                      </div>
                      {data.stripeConfigured && data.stripeSandboxMode && (
                        <p className="rounded-xl bg-amber-50 p-3 text-amber-900">
                          Tady si platby jen vyzkoušíte. Žádné peníze se nestrhnou ani nevyplatí.
                        </p>
                      )}
                      {!data.eetEnabled && !data.stripeSandboxMode && (
                        <p className="rounded-xl bg-gray-50 p-4 text-sm dark:bg-gray-800">
                          <strong>EET je vypnutá.</strong> Platba přes Stripe přímo u stolu je kontaktní
                          platba. Pokud máte povinnost evidovat tržby, před spuštěním plateb zapněte produkční
                          evidenci v Nastavení → EET.
                        </p>
                      )}
                      {data.eetEnabled && !data.eetProblem && (
                        <section className="space-y-1 rounded-xl bg-gray-50 p-4 text-sm dark:bg-gray-800">
                          <h4 className="font-semibold">
                            {data.stripeSandboxMode ? 'EET · Playground' : 'EET · Produkce'}
                          </h4>
                          <p>
                            Po potvrzení platby u stolu pokladna vystaví doklad a odešle tržbu do EET před
                            odečtením poplatku Stripe. Každá část účtu má vlastní doklad.
                          </p>
                          <p>
                            {data.tipsAreBusinessIncome
                              ? 'Spropitné se eviduje jako příjem podniku.'
                              : 'Spropitné pro zaměstnance se do EET nezapočítává.'}{' '}
                            Volbu upravíte v Nastavení → EET.
                          </p>
                          <p>
                            Stav odeslání najdete u dokladu. Při výpadku EET už zaplacenou částku znovu
                            nevybírejte.
                          </p>
                        </section>
                      )}
                      {blocked && (
                        <p role="status" className="rounded-xl bg-amber-50 p-3 text-amber-900">
                          {blocked}{' '}
                          {needsAgreement && (
                            <button className="font-semibold underline" onClick={() => setTab('overview')}>
                              Přejít na Režim QR
                            </button>
                          )}
                        </p>
                      )}
                      {!effectiveIsOwner && (
                        <p>Účet může propojit a platby zapnout jen majitel provozovny.</p>
                      )}
                      <div className="divide-y divide-gray-200 rounded-2xl border border-gray-200 px-4 dark:divide-gray-700 dark:border-gray-700">
                        <section className="space-y-2 py-4">
                          <h4 className="font-semibold">
                            {ready
                              ? '1. Účet Stripe je ověřený'
                              : stripe?.accountId
                                ? '1. Ověření účtu Stripe'
                                : '1. Propojte provozovnu se Stripe'}
                          </h4>
                          <p className="text-gray-600 dark:text-gray-300">
                            {ready
                              ? 'Příjem plateb i výplaty na bankovní účet jsou povolené.'
                              : !stripe?.accountId
                                ? 'Stripe vás provede ověřením provozovny. Připravte si údaje o firmě, doklad totožnosti a číslo bankovního účtu. Po návratu sem ověříme stav propojení.'
                                : stripe.requirementsCurrentlyDue.length || !stripe.detailsSubmitted
                                  ? 'Stripe potřebuje doplnit údaje. Pokračujte v ověření, rozpracované údaje zůstanou uložené.'
                                  : 'Stripe zatím nepovolil všechny služby. Zkontrolujte zprávy ve Stripe a potom obnovte stav.'}
                          </p>
                          {stripe?.accountId && (
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
                              {effectiveIsOwner && (
                                <span className="break-all">{stripe.email || stripe.accountId}</span>
                              )}
                              <span>Platby · {stripe.chargesEnabled ? 'povoleny' : 'čekají na ověření'}</span>
                              <span>
                                Výplaty · {stripe.payoutsEnabled ? 'povoleny' : 'čekají na ověření'}
                              </span>
                            </div>
                          )}
                          {effectiveIsOwner && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {!ready && (
                                <button
                                  type="button"
                                  disabled={!!busy || !!connectBlocked}
                                  onClick={() => void handleStripeOnboard()}
                                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-700 px-4 font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
                                >
                                  {busy === 'stripe-onboard'
                                    ? 'Otevírám Stripe…'
                                    : stripe?.accountId
                                      ? 'Pokračovat v ověření'
                                      : data.stripeConfigured && data.stripeSandboxMode
                                        ? 'Připojit testovací účet'
                                        : 'Propojit se Stripe'}
                                  <ExternalLink size={16} />
                                </button>
                              )}
                              {stripe?.accountId && (
                                <>
                                  {ready && (
                                    <a
                                      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-gray-300 px-3 font-medium dark:border-gray-600"
                                      href={
                                        'https://dashboard.stripe.com/' +
                                        encodeURIComponent(stripe.accountId) +
                                        (data.stripeSandboxMode ? '/test' : '') +
                                        '/payments'
                                      }
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      Otevřít Stripe <ExternalLink size={15} />
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    disabled={!!busy || !data.stripeConfigured}
                                    onClick={() => void handleStripeSync()}
                                    className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 font-medium hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-800"
                                  >
                                    <RefreshCw
                                      size={15}
                                      className={busy === 'stripe-sync' ? 'animate-spin' : ''}
                                    />{' '}
                                    Obnovit stav
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </section>
                        <section className="flex items-center justify-between gap-3 py-4">
                          <div>
                            <h4 className="font-semibold">2. Povolit platby hostům</h4>
                            <p className="mt-1 text-gray-600 dark:text-gray-300">
                              {blocked ? (
                                'Platby jsou momentálně nedostupné.'
                              ) : !ready ? (
                                'Platby lze zapnout po ověření účtu a povolení výplat.'
                              ) : !data.settings.enabled ? (
                                <>
                                  Pro platby u stolu ještě{' '}
                                  <button
                                    type="button"
                                    onClick={() => setTab('overview')}
                                    className="font-semibold underline"
                                  >
                                    zapněte QR kódy
                                  </button>
                                  .
                                </>
                              ) : active ? (
                                'Hosté mohou zaplatit celý účet nebo svou část. Nové objednávky přes QR se platí předem.'
                              ) : data.stripeSandboxMode ? (
                                'Zapnutím zpřístupníte testovací platby.'
                              ) : (
                                'Po zapnutí budou hosté moci skutečně platit kartou.'
                              )}
                            </p>
                          </div>
                          <Switch
                            label="Povolit online platby kartou"
                            checked={data.settings.onlinePaymentEnabled}
                            disabled={
                              !!busy ||
                              !effectiveIsOwner ||
                              (!data.settings.onlinePaymentEnabled &&
                                (!!blocked || !ready || !data.settings.enabled))
                            }
                            onChange={(onlinePaymentEnabled) =>
                              void saveSettingsPatch(
                                { onlinePaymentEnabled },
                                onlinePaymentEnabled
                                  ? data.stripeSandboxMode
                                    ? 'Testovací platby jsou zapnuté.'
                                    : 'Hosté mohou platit kartou.'
                                  : 'Online platby jsou vypnuté.',
                                'toggle-online-pay',
                              )
                            }
                          />
                        </section>
                      </div>
                      {active && !activeTokenByTable.size && (
                        <button
                          type="button"
                          className="font-medium underline"
                          onClick={() => setTab('tokens')}
                        >
                          Vytvořit QR kódy pro stoly
                        </button>
                      )}
                      <GuestFees />
                    </div>
                  )}
                </>
              )}
            </div>
            {((data && tab === 'overview') || error || notice) && (
              <footer className="flex max-h-[38dvh] shrink-0 flex-wrap items-center justify-end gap-2 overflow-y-auto border-t border-gray-200 px-3 py-2 dark:border-gray-700 sm:px-6 sm:py-3">
                {(error || notice) && (
                  <div
                    role={error ? 'alert' : 'status'}
                    className={
                      'flex min-w-[140px] flex-1 items-center gap-2 text-sm ' +
                      (error ? 'text-red-700 dark:text-red-200' : 'text-emerald-800 dark:text-emerald-200')
                    }
                  >
                    {error ? (
                      <AlertCircle size={18} className="shrink-0" />
                    ) : (
                      <CheckCircle2 size={18} className="shrink-0" />
                    )}
                    <span className="min-w-0 flex-1 py-2 [overflow-wrap:anywhere]">{error || notice}</span>
                    <button
                      aria-label="Skrýt zprávu"
                      className={
                        (error ? 'grid' : 'hidden sm:grid') +
                        ' h-12 w-12 shrink-0 place-items-center rounded-lg hover:bg-black/5'
                      }
                      onClick={() => {
                        setError(null);
                        setNotice(null);
                      }}
                    >
                      <X size={16} />
                    </button>
                  </div>
                )}
                {data && tab === 'overview' && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      void saveSettingsPatch(
                        {
                          maxOrderItems,
                          maxOrderAmountCzk,
                          welcomeMessage,
                        },
                        'Uloženo.',
                      )
                    }
                    className="shrink-0 px-3 py-2 rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700 disabled:opacity-50"
                  >
                    {busy === 'save' ? 'Ukládám…' : 'Uložit nastavení'}
                  </button>
                )}
              </footer>
            )}
          </div>
        </div>
      </div>

      {/* Modál náhledu jednoho QR kódu */}
      {previewToken && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"
          onClick={() => setPreviewToken(null)}
        >
          <div
            className="bg-white dark:bg-gray-900 rounded-2xl p-6 max-h-[90dvh] overflow-y-auto max-w-sm w-full text-center space-y-4 shadow-2xl border border-gray-200 dark:border-gray-700"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="text-xs uppercase tracking-wider text-gray-500">
                {data?.storeName} · {previewToken.roomName}
              </div>
              <div className="text-xl font-bold text-gray-900 dark:text-white mt-0.5">
                {previewToken.tableName}
              </div>
            </div>
            <div className="bg-white p-3 rounded-xl inline-block border border-gray-200">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={svgUri(tableQrSvg(menuUrlFor(previewToken.token)))}
                alt={`QR kód pro ${previewToken.tableName}`}
                className="w-52 h-52"
              />
            </div>
            <div className="text-xs text-gray-500 break-all font-mono">{menuUrlFor(previewToken.token)}</div>
            <div className="text-xs text-gray-500">
              {previewToken.expiresAt
                ? 'Platí do ' + formatDateCs(previewToken.expiresAt)
                : 'Platnost bez omezení'}
            </div>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={() => handlePrintQrCards([previewToken])}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-medium"
              >
                <Printer className="w-3.5 h-3.5" /> Tisknout
              </button>
              <button
                type="button"
                onClick={() => setPreviewToken(null)}
                className="px-4 py-2 rounded-xl border border-gray-300 dark:border-gray-700 text-xs font-medium text-gray-700 dark:text-gray-300"
              >
                Zavřít
              </button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}

export default GuestSettings;
