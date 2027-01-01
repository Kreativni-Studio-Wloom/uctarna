'use client';
import React, { useEffect, useState, useRef, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { doc, onSnapshot } from 'firebase/firestore';
import { autoPrintReceipt } from '@/lib/receiptPrinter';
import { auth, db } from '@/lib/firebase';
import { useStore, useStoreAccess } from '@/contexts/StoreContext';
import { useAuth } from '@/contexts/AuthContext';
import { readyOrderCounts } from '@/lib/restaurant/attention';
import {
  cents,
  discountCents,
  isTable,
  type OrderDiscount,
  type Live,
  type Draft,
  type MenuItem,
  type Bill,
} from '@/lib/restaurant/model';
import { notifyStoreSalesChanged } from '@/lib/employees/storeDataClient';
import {
  ArrowLeft,
  ChefHat,
  ClipboardEdit,
  CreditCard,
  LayoutGrid,
  Map as MapIcon,
  PanelTopClose,
  PanelTopOpen,
  QrCode,
  Store,
  Wine,
  X,
  Check,
  Minus,
  Pencil,
  Plus,
  Search,
  Send,
  ShoppingCart,
  Trash2,
  Users,
} from 'lucide-react';
import Floor from './Floor';
import { OrderTools, type OrderDialog } from './OrderTools';
import type { CounterSale } from '@/components/pos/POSSystem';
import { QuickSaleKeypad } from '@/components/pos/QuickSaleKeypad';
import { addQuickSaleItemToCart, buildQuickSaleCartItem } from '@/components/pos/quickSale';
import { DiscountModal } from '@/components/pos/DiscountModal';
import { loadBarcodeScanner } from '@/components/pos/scanner/lazy';
import { scanFeedback } from '@/components/pos/scanner/feedback';
import type { ScanOutcome } from '@/components/pos/scanner/BarcodeScanner';
import { useHardwareScanner } from '@/hooks/useHardwareScanner';
import { barcodeKey, buildBarcodeIndex, cleanBarcode } from '@/lib/ean';
import { addCounterDish, changeCounterQuantity, counterRows, tableRows } from '@/lib/restaurant/order';

const BarcodeScanner = dynamic(loadBarcodeScanner, { ssr: false });
const ReceiptReturn = dynamic(() => import('@/components/pos/ReceiptActions').then((m) => m.ReceiptReturn), {
  ssr: false,
});

import { menuOrder, defaultMenu, optionsFor, choiceError, type MenuRules } from '@/lib/restaurant/menu';
import DishOptions from './DishOptions';
import { useRestaurantRequest } from './useRestaurantRequest';
const MenuSettings = dynamic(() => import('./MenuSettings'), { ssr: false });
const Counter = dynamic(() => import('@/components/pos/POSSystem').then((m) => m.POSSystem), { ssr: false });
import Station from './Station';
import { RestaurantEetQueue } from './RestaurantEetQueue';
const Editor = dynamic(() => import('./Editor'), { ssr: false });
const GuestSettings = dynamic(() => import('./GuestSettings'), { ssr: false });
const Payment = dynamic(() => import('./Payment'), { ssr: false });
const button =
  'rounded-xl px-3 py-2 min-h-11 text-sm font-medium border border-gray-200 dark:border-gray-700 hover:bg-brand-50 dark:hover:bg-gray-800 disabled:opacity-40';
const main =
  'rounded-xl bg-brand-600 text-white px-4 py-3 text-sm font-semibold hover:bg-brand-700 disabled:opacity-40';
const field = 'rounded-xl border border-gray-300 p-2 min-w-0 bg-white dark:bg-gray-900 dark:border-gray-700';
const panel =
  'rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 p-4 space-y-3';
const money = (value: number) => (value / 100).toLocaleString('cs-CZ') + ' Kč';
const time = (at: number) => new Date(at).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
const labels = {
  pending: 'Čeká na potvrzení',
  sent: 'Čeká na přípravu',
  preparing: 'V přípravě',
  ready: 'K výdeji',
  served: 'Vydáno',
};
const statusDots = {
  pending: 'bg-violet-500',
  sent: 'bg-blue-500',
  preparing: 'bg-amber-500',
  ready: 'bg-emerald-500',
  served: 'bg-gray-400',
};
type Basket = {
  key: string;
  table: string;
  bill?: string;
  revision?: number;
  guests: number;
  draft: Draft[];
  discount?: OrderDiscount;
};
function readOrders(storage: string): Basket[] {
  const saved = localStorage.getItem(storage);
  if (!saved) return [];
  const parsed = JSON.parse(saved);
  // Older versions saved a single basket.
  return Array.isArray(parsed) ? parsed : [parsed];
}
export default function Restaurant({
  active = true,
  settingsOnly = false,
  openMenu,
  compact,
  toggleHeader,
}: {
  active?: boolean;
  settingsOnly?: boolean;
  openMenu?: () => void;
  compact?: boolean;
  toggleHeader?: () => void;
}) {
  const store = useStore()!,
    storeId = store.id,
    { ownerUid, permissions: p, isOwner } = useStoreAccess()!,
    uid = useAuth().user!.uid;
  const storage = JSON.stringify(['restaurant', ownerUid, storeId, uid]);
  const [state, set] = useState<Live>(),
    [error, fail] = useState(''),
    [busy, working] = useState(false);
  const [table, select] = useState(''),
    [view, show] = useState(
      settingsOnly
        ? 'config'
        : p.restaurantMap || p.restaurantServe
          ? 'map'
          : p.restaurantKitchen
            ? 'kitchen'
            : p.restaurantBar
              ? 'bar'
              : 'pos',
    );

  const [returnMode, setReturnMode] = useState(false);
  const [counterGuests, setCounterGuests] = useState(1);
  const [counterOpened, setCounterOpened] = useState(view === 'pos');
  const [editing, edit] = useState<Live>(),
    [basket, draft] = useState<Basket>(),
    [savedOrders, setOrders] = useState<Basket[]>([]),
    [menu, catalog] = useState<MenuItem[]>([]),
    [query, search] = useState('');
  const [initialAction, setInitialAction] = useState<'discount' | 'loyalty'>();
  const [lock, checkout] = useState(''),
    [notice, announce] = useState('');
  const guard = useRef(false),
    last = useRef<Live>();
  const request = useRestaurantRequest();
  const refresh = useCallback(async () => {
    const s: Live = await request('read');
    if (last.current && s.version < last.current.version) return;
    last.current = s;
    set(s);
  }, [request]);
  useEffect(() => {
    const restore = () => {
      if (!p.restaurantServe) return;
      try {
        setOrders(readOrders(storage));
      } catch {
        fail('Rozpracovanou objednávku se nepodařilo obnovit.');
      }
    };
    restore();
    const onStorage = (event: StorageEvent) => {
      if (event.key === storage) restore();
    };
    window.addEventListener('storage', onStorage);
    const sync = () => {
      if (!document.hidden)
        void refresh().catch((e) =>
          fail(navigator.onLine ? e.message : 'Bez připojení · Zobrazená data mohou být zastaralá.'),
        );
    };
    sync();
    const unsub = onSnapshot(
      doc(db, 'users', ownerUid, 'stores', storeId, 'restaurantSignal', 'live'),
      sync,
      () => {},
    );
    const timer = setInterval(sync, 12000);
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      unsub();
      window.removeEventListener('storage', onStorage);
      clearInterval(timer);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [storage, refresh, ownerUid, storeId, p.restaurantServe]);
  useEffect(() => {
    let active = true;
    if ((settingsOnly && p.restaurantSettings) || (p.posSell && view === 'pos')) {
      void request('catalog')
        .then((data) => {
          if (active) catalog(data.menu);
        })
        .catch((e) => {
          if (active) fail(e.message);
        });
    }
    return () => {
      active = false;
    };
  }, [settingsOnly, p.restaurantSettings, p.posSell, view, request]);
  function save(next?: Basket) {
    let existing = savedOrders;
    try {
      existing = readOrders(storage);
    } catch {
      fail('Prohlížeč nemůže načíst rozpracované objednávky.');
    }
    const remaining = existing.filter((order) => order.key !== basket?.key && order.key !== next?.key);
    const orders = next ? [...remaining, next] : remaining;
    setOrders(orders);
    draft(next);
    try {
      if (orders.length) localStorage.setItem(storage, JSON.stringify(orders));
      else localStorage.removeItem(storage);
    } catch {
      fail('Prohlížeč nemůže uložit rozpracovanou objednávku.');
    }
  }
  async function run(fn: () => Promise<void>) {
    if (guard.current) return;
    guard.current = true;
    working(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Operace selhala.');
    } finally {
      working(false);
      guard.current = false;
    }
  }
  function change(action: string, data: object = {}, done?: () => void) {
    return run(async () => {
      if (action === 'send' && !navigator.onLine)
        throw Error('Jste offline. Objednávka zůstala uložená v zařízení.');
      await request(action, data);
      // A confirmed order must not remain editable if the subsequent read fails.
      if (action === 'send') done?.();
      await refresh();
      if (action === 'lock') {
        const id = last.current?.bills.find((b) => b.id === (data as { bill: string }).bill)?.lock;
        if (id) checkout(id);
      }
      if (action !== 'send') done?.();
    });
  }
  function open(next: string, b?: Bill, resume?: Basket) {
    void run(async () => {
      if (next === 'order' || next === 'config') {
        if (navigator.onLine) catalog((await request('catalog')).menu);
        else if (!menu.length || next === 'config') throw Error('Bez připojení nelze načíst nabídku.');
        search('');
        if (next === 'order') {
          const order = resume ?? savedOrders.find((x) => x.table === table && x.bill === b?.id);
          draft(
            order ?? {
              key: crypto.randomUUID(),
              table,
              bill: b?.id,
              revision: b?.revision,
              guests: b?.guests ?? 1,
              draft: [],
            },
          );
          select(order?.table ?? table);
          if (!navigator.onLine) fail('Objednávku můžete odeslat po připojení k internetu.');
        }
      }
      if (next === 'pos') {
        setCounterOpened(true);
        search('');
      }
      setReturnMode(false);
      show(next);
    });
  }
  async function verify(id: string) {
    await run(async () => {
      const res = await fetch('/api/restaurant/terminal', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + (await auth.currentUser?.getIdToken()),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ storeId, ownerUid, documentId: id }),
      });
      const v = await res.json();
      if (!res.ok) throw Error(v.error || 'Ověření se nezdařilo.');
      if (v.sale) {
        autoPrintReceipt(
          {
            ...v.sale,
            id,
            documentId: id,
            storeId,
            userId: ownerUid,
            createdAt: new Date(),
            receiptNo: v.receiptNo,
            eet: v.eet,
          },
          store,
        );
        notifyStoreSalesChanged(storeId);
      }
      checkout('');
      if (v.failed) fail('Terminál platbu zamítl.');
      else announce('Zaplaceno přes SumUp');
      await refresh();
    });
  }
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (settingsOnly && p.restaurantQr && params.get('storeId') === storeId && params.has('guestStripe'))
      show('qr');
  }, [settingsOnly, storeId, p.restaurantQr]);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => announce(''), 6000);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  const callbackChecked = useRef(false);
  useEffect(() => {
    if (settingsOnly || !state || callbackChecked.current) return;
    const url = new URL(location.href),
      id = url.searchParams.get('terminal');
    if (!id || !state.payments?.[id]?.terminal) return;
    callbackChecked.current = true;
    url.searchParams.delete('terminal');
    history.replaceState(history.state, '', url);
    void verify(id);
  });
  const alert = error && (
    <button
      role="alert"
      className="block rounded-xl bg-red-50 text-red-800 p-3 w-full"
      onClick={() => {
        fail('');
        void run(refresh);
      }}
    >
      {error} · Obnovit
    </button>
  );
  if (!state) return alert || <p>Načítám provoz…</p>;
  const tables = state.rooms.flatMap((r) => r.objects.filter(isTable));
  const title = (id: string) => tables.find((t) => t.id === id)?.name ?? 'Stůl';
  const back = () =>
    show(
      settingsOnly
        ? 'config'
        : p.restaurantMap || p.restaurantServe
          ? 'map'
          : p.restaurantKitchen
            ? 'kitchen'
            : p.restaurantBar
              ? 'bar'
              : 'home',
    );
  const manualReturn = () => {
    setCounterOpened(true);
    setReturnMode(true);
    search('');
    show('pos');
  };
  const payment = state.payments?.[lock];
  const activeBill = state.bills.find((b) => b.id === basket?.bill);
  const prepaid = state.prepaidTickets?.filter((t) => t.table === table) ?? [];
  const bills = state.bills.filter((b) => b.table === table);
  const ready = readyOrderCounts(state.tickets);
  const sections = [
    { allowed: p.restaurantMap || p.restaurantServe, id: 'map', name: 'Stoly', icon: LayoutGrid },
    { allowed: p.restaurantKitchen, id: 'kitchen', name: 'Kuchyně', icon: ChefHat, count: ready.kitchen },
    { allowed: p.restaurantBar, id: 'bar', name: 'Bar', icon: Wine, count: ready.bar },
    { allowed: p.posSell, id: 'pos', name: 'Prodej bez stolu', icon: Store },
  ].filter((section) => section.allowed);
  const toolbar = (
    <div className="space-y-3">
      <nav
        aria-label="Restaurace"
        className="flex items-center gap-1 border-b border-gray-200 pb-2 dark:border-gray-700"
      >
        {sections.map(({ id, name, icon: Icon, count = 0 }) => {
          const active = view === id;
          const status = count > 0 ? count + ' k výdeji' : '';
          return (
            <button
              key={id}
              aria-label={status ? name + ' · ' + status : name}
              disabled={busy}
              aria-current={active ? 'page' : undefined}
              onClick={() => open(id)}
              className={
                'flex min-h-11 min-w-0 flex-1 items-center justify-center flex-col rounded-xl px-1 text-xs font-medium leading-tight transition-colors disabled:opacity-50 sm:flex-auto sm:flex-row sm:gap-1.5 sm:px-2 sm:py-1 sm:text-sm md:px-3 lg:flex-none ' +
                (status ? 'gap-1 py-1 ' : 'gap-1.5 py-2 ') +
                (active
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-gray-600 hover:bg-gray-200/70 dark:text-gray-300 dark:hover:bg-gray-700')
              }
            >
              {status ? (
                <>
                  <span
                    aria-hidden="true"
                    className={
                      'grid h-6 w-6 shrink-0 place-items-center rounded-lg sm:h-8 sm:w-8 sm:rounded-[10px] ' +
                      (active
                        ? 'bg-white/20'
                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300')
                    }
                  >
                    <Icon size={18} />
                  </span>
                  <span className="flex flex-col items-center gap-0.5 font-semibold leading-tight sm:items-start">
                    {name}
                    <span
                      className={
                        'flex items-center gap-1 whitespace-nowrap text-[10px] leading-none tabular-nums sm:text-[11px] ' +
                        (active ? 'text-white' : 'text-emerald-700 dark:text-emerald-300')
                      }
                    >
                      <span className="hidden h-1.5 w-1.5 rounded-full bg-current [@media(min-width:380px)]:block" />
                      {status}
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <Icon size={18} />
                  {id === 'pos' ? (
                    <>
                      <span className="md:hidden">Prodej</span>
                      <span className="hidden md:inline">{name}</span>
                    </>
                  ) : (
                    name
                  )}
                </>
              )}
            </button>
          );
        })}
        {toggleHeader && (
          <button
            className={button + ' ml-auto flex shrink-0 items-center gap-2'}
            aria-expanded={!compact}
            title={compact ? 'Zobrazit hlavní menu' : 'Skrýt hlavní menu'}
            aria-label={compact ? 'Zobrazit hlavní menu' : 'Skrýt hlavní menu'}
            onClick={toggleHeader}
          >
            {compact ? <PanelTopOpen size={18} /> : <PanelTopClose size={18} />}
            <span className="hidden sm:inline">{compact ? 'Zobrazit menu' : 'Skrýt menu'}</span>
          </button>
        )}
      </nav>
      {!!savedOrders.length && (
        <div className="flex gap-2 overflow-x-auto">
          {savedOrders.map((order) => (
            <button
              disabled={busy}
              key={order.key}
              className="flex shrink-0 items-center gap-2 rounded-xl bg-amber-100 px-3 text-sm font-medium text-amber-900 dark:bg-amber-400/10 dark:text-amber-200"
              onClick={() => open('order', undefined, order)}
            >
              <ClipboardEdit size={16} />
              {title(order.table)} · {order.bill ? 'Rozpracované doplnění' : 'Rozpracovaná objednávka'} (
              {order.draft.length})
            </button>
          ))}
        </div>
      )}
    </div>
  );
  return (
    <section
      className="restaurant-flow flex flex-col gap-3 text-gray-900 dark:text-gray-100"
      data-compact={!!compact}
      data-view={view}
    >
      <style>{`
        main:has(> :not([aria-hidden="true"]) > .restaurant-flow) {max-width:none;padding-bottom:0}
        .restaurant-flow :is(button,input,select,summary):focus-visible {outline:2px solid rgb(var(--brand-500));outline-offset:2px}
        .restaurant-flow > [hidden] {display:none}
        .restaurant-flow details > summary {display:flex;align-items:center;justify-content:space-between;min-height:44px;list-style:none;font-size:14px;font-weight:500;cursor:pointer}
        .restaurant-flow summary::-webkit-details-marker {display:none}
        .restaurant-flow summary::after {content:"+";font-size:20px}
        .restaurant-flow details[open] > summary::after {content:"−"}
        .restaurant-flow details > :not(summary) {margin-bottom:8px}
        .restaurant-flow fieldset {min-width:0}
        .restaurant-flow .pos-system {min-height:0}
        @media(min-width:768px){.restaurant-flow[data-compact=true] .restaurant-basket {top:1rem;max-height:calc(100dvh - 2rem)}}
      `}</style>
      {!settingsOnly && active && store.eet?.enabled && view !== 'pos' && (isOwner || p.receiptsView || p.posSell || p.settingsManage) && (
        <RestaurantEetQueue
          ownerUid={ownerUid}
          storeId={storeId}
          showQueue={isOwner || p.receiptsView}
          autoRetry={!counterOpened}
        />
      )}
      {!settingsOnly && !editing && view !== 'order' && view !== 'pos' && toolbar}
      {view === 'pos' &&
        !p.restaurantMap &&
        !p.restaurantServe &&
        !p.restaurantKitchen &&
        !p.restaurantBar &&
        toggleHeader && (
          <button className={button + ' self-end'} onClick={toggleHeader}>
            {compact ? 'Zobrazit menu' : 'Skrýt menu'}
          </button>
        )}
      {!(view === 'map' && table && tables.length) && alert}
      {!settingsOnly && last.current?.bills.some((b) => b.guest && !b.waiter) && p.restaurantServe && (
        <button
          className={main}
          onClick={() => {
            show('map');
            select(state.bills.find((b) => b.guest && !b.waiter)!.table);
          }}
        >
          Objednávky přes QR kód k potvrzení ({state.bills.filter((b) => b.guest && !b.waiter).length})
        </button>
      )}
      {notice && (
        <button
          role="status"
          className="flex items-center justify-between gap-3 w-full bg-emerald-100 text-emerald-900 px-4 py-2 text-sm rounded-xl"
          onClick={() => announce('')}
        >
          {notice}
          <X size={18} />
        </button>
      )}
      <div hidden={view !== 'pos' || !!editing}>
        {counterOpened && p.posSell && (
          <Counter
            storeId={storeId}
            storeName={store.name}
            restaurantCounter={(counter) =>
              view === 'pos' &&
              !editing && (
                <Order
                  {...{ counter, menu, query, search, busy, active, manualReturn, returnMode, setReturnMode }}
                  basket={{ key: 'counter', table: '', guests: counterGuests, draft: [] }}
                  rules={state.menuRules}
                  save={(next) => setCounterGuests(next?.guests ?? 1)}
                  title="Bez stolu"
                  back={back}
                  send={counter.checkout}
                />
              )
            }
          />
        )}
      </div>
      {settingsOnly && !editing && view === 'config' && (
        <div className="mx-auto flex w-full max-w-4xl gap-2 flex-wrap">
          {p.restaurantSettings && (
            <button className={button + ' inline-flex items-center gap-2'} onClick={() => edit(state)}>
              <MapIcon size={18} />
              Upravit plán
            </button>
          )}
          {p.restaurantQr && (
            <button className={button + ' inline-flex items-center gap-2'} onClick={() => open('qr')}>
              <QrCode size={18} />
              QR pro hosty
            </button>
          )}
        </div>
      )}
      {settingsOnly && p.restaurantSettings && (
        <div hidden={!!editing || view === 'qr'}>
          {!openMenu && (
            <div className="mx-auto mb-4 max-w-4xl">
              <MenuSettings />
            </div>
          )}
          <Config
            {...{ menu, state, change, busy }}
            openMenu={openMenu}
            onSaved={() => {
              announce('Nastavení provozu je uložené.');
              void request('catalog')
                .then((r) => catalog(r.menu))
                .catch((e) => fail(e.message));
            }}
          />
        </div>
      )}
      {editing ? (
        <Editor
          storeId={storeId}
          rooms={editing.rooms}
          onClose={() => edit(undefined)}
          onPublish={async (rooms) => {
            await request('publish', { rooms, version: editing.layoutVersion ?? 0 });
            await refresh();
            edit(undefined);
            announce('Plán restaurace je uložený.');
            back();
          }}
        />
      ) : view === 'qr' && p.restaurantQr ? (
        <GuestSettings
          storeId={storeId}
          ownerUid={ownerUid}
          rooms={state.rooms}
          isOwner={isOwner}
          onClose={back}
        />
      ) : view === 'map' ? (
        !tables.length ? (
          <div className="flex min-h-[50dvh] flex-col items-center justify-center gap-4 text-center">
            <LayoutGrid className="text-brand-600" size={36} />
            <h2 className="text-xl font-semibold">Zatím tu nejsou žádné stoly</h2>
            {p.restaurantSettings && (
              <button className={main} onClick={() => edit(state)}>
                Vytvořit první místnost
              </button>
            )}
          </div>
        ) : (
          <Floor state={state} selected={table} onSelect={select}>
            {table && (
              <div className="space-y-3">
                {alert}
                {prepaid.length > 0 && (
                  <section className={panel}>
                    <h3 className="font-semibold text-emerald-700 dark:text-emerald-300">
                      Zaplaceno přes QR
                    </h3>
                    {prepaid.map(({ line }) => (
                      <div key={line.itemId} className="flex justify-between gap-2 text-sm">
                        <span>
                          {line.parentItemId ? '＋ ' : ''}
                          {line.productName}
                          {line.note && <small className="block">{line.note}</small>}
                        </span>
                        <span className="shrink-0">{labels[line.status]}</span>
                      </div>
                    ))}
                  </section>
                )}
                {bills.map((b, i) => (
                  <Detail
                    key={b.id + '-' + b.revision}
                    {...{ b, i, state, uid, change, checkout, open, busy, setInitialAction }}
                    hasDraft={savedOrders.some((o) => o.bill === b.id)}
                  />
                ))}
                {p.restaurantServe && (
                  <button
                    className={
                      (bills.length ? button : main) + ' flex w-full items-center justify-center gap-2'
                    }
                    disabled={busy}
                    onClick={() => open('order')}
                  >
                    <Plus size={17} />
                    {busy
                      ? 'Načítám…'
                      : savedOrders.some((o) => o.table === table && !o.bill)
                        ? 'Pokračovat v objednávce'
                        : bills.length
                          ? 'Nová samostatná objednávka'
                          : 'Nová objednávka'}
                  </button>
                )}
              </div>
            )}
          </Floor>
        )
      ) : view === 'order' && basket ? (
        <Order
          {...{ basket, menu, query, search, busy, active, manualReturn }}
          rules={state.menuRules}
          save={(next) => {
            if (next) select(next.table);
            save(next);
          }}
          bill={activeBill}
          billTitle={activeBill ? title(activeBill.table) : undefined}
          title={title(basket.table)}
          back={back}
          send={() =>
            change('send', basket, () => {
              save();
              select(basket.table);
              back();
            })
          }
        />
      ) : view === 'bar' || view === 'kitchen' ? (
        <Station key={view} station={view} {...{ state, busy, change }} />
      ) : null}
      {!settingsOnly &&
        Object.entries(state.payments ?? {})
          .filter(([, v]) => v.terminal)
          .map(([id, v]) => (
            <button key={id} disabled={busy} className={main} onClick={() => verify(id)}>
              Ověřit SumUp · {title(state.bills.find((b) => b.id === v.bill)?.table ?? '')} · {id}
            </button>
          ))}
      {payment && !payment.terminal && (
        <div className="relative z-[60]">
          <Payment
            terminalEnabled={state.terminalEnabled}
            onTerminal={() => void refresh().catch(() => fail('Zkontrolujte připojení.'))}
            storeId={storeId}
            ownerUid={ownerUid}
            storeName={store.name}
            cart={payment.items}
            key={lock}
            initialAction={initialAction}
            lock={lock}
            onClose={() => {
              const b = state.bills.find((b) => b.lock === lock);
              if (b) void change('unlock', { bill: b.id, revision: b.revision }, () => checkout(''));
            }}
            onSuccess={() => {
              checkout('');
              notifyStoreSalesChanged(storeId);
              void run(refresh);
            }}
          />
        </div>
      )}
    </section>
  );
}
type Change = (action: string, data: object, done?: () => void) => Promise<void>;
function Guests({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
      <span className="flex items-center gap-2 pl-1">
        <Users size={16} />
        <span className="sr-only">Hosté</span>
      </span>
      <div className="flex items-center gap-2">
        <button
          aria-label="Ubrat hosta"
          disabled={disabled || value <= 1}
          className={button}
          onClick={() => onChange(value - 1)}
        >
          <Minus size={16} />
        </button>
        <output aria-label="Počet hostů" className="min-w-4 text-center font-semibold tabular-nums">
          {value}
        </output>
        <button
          aria-label="Přidat hosta"
          disabled={disabled || value >= 200}
          className={button}
          onClick={() => onChange(value + 1)}
        >
          <Plus size={16} />
        </button>
      </div>
    </div>
  );
}
function Detail({
  setInitialAction,
  b,
  i,
  state,
  uid,
  change,
  checkout,
  open,
  busy,
  hasDraft,
}: {
  b: Bill;
  i: number;
  state: Live;
  uid: string;
  setInitialAction: (action?: 'discount' | 'loyalty') => void;
  change: Change;
  checkout: (id: string) => void;
  open: (view: string, b: Bill) => void;
  busy: boolean;
  hasDraft: boolean;
}) {
  const p = useStoreAccess()!.permissions;
  const loyaltyEnabled = useStore()?.loyalty?.enabled;
  const [people, divide] = useState(b.guests);
  const [ids, pick] = useState<string[]>([]),
    [target, to] = useState(b.table),
    [merge, join] = useState(''),
    [amount, price] = useState(''),
    [reason, why] = useState('');
  const cmd = (action: string, data: object = {}) =>
    change(action, { bill: b.id, revision: b.revision, ...data });
  const access = b.waiter === uid || p.restaurantOthers;
  const pending = !b.waiter && b.guest;
  const total = cents(b.lines),
    part = cents(b.lines.filter((l) => !ids.length || ids.includes(l.parentItemId || l.itemId)));
  const paymentDisabled = busy || (!!amount && (+amount <= 0 || +amount * 100 > part + 0.001));
  const startPayment = (action?: 'discount' | 'loyalty') =>
    change(
      'lock',
      {
        bill: b.id,
        revision: b.revision,
        selected: ids,
        amount: amount ? Math.round(+amount * 100) : undefined,
      },
      () => setInitialAction(action),
    );
  return (
    <article className={panel}>
      <div className="flex items-start justify-between gap-2 font-semibold">
        <span>
          Objednávka {i + 1}
          {b.guest && ' · QR kód'}
          {b.waiter && b.waiter !== uid && ' · Jiná obsluha'}
          <span className="block text-xs font-normal text-gray-500 dark:text-gray-400">
            {time(b.created)} · {b.guests} {b.guests === 1 ? 'host' : b.guests < 5 ? 'hosté' : 'hostů'}
          </span>
        </span>
        <strong className="whitespace-nowrap text-lg tabular-nums">{money(total)}</strong>
      </div>
      {access && !pending && !b.lock && (
        <div className="sticky top-0 z-[1] flex flex-wrap gap-2 bg-white py-1 dark:bg-gray-900">
          {p.restaurantServe && !b.guest && (
            <button
              disabled={busy}
              className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-xl bg-brand-50 px-2 text-sm font-semibold text-brand-800 hover:bg-brand-100 dark:bg-brand-400/15 dark:hover:bg-brand-400/25 dark:text-brand-200"
              onClick={() => open('order', b)}
            >
              <Plus className="shrink-0" size={16} />
              {hasDraft ? 'Pokračovat' : 'Přidat položky'}
            </button>
          )}
          {p.restaurantPay && (
            <button
              className={main + ' flex-1 tabular-nums'}
              disabled={paymentDisabled}
              onClick={() => startPayment()}
            >
              Zaplatit{(ids.length > 0 || amount) && ' · ' + money(amount ? Math.round(+amount * 100) : part)}
            </button>
          )}
          {p.restaurantPay && (p.posDiscount || loyaltyEnabled) && (
            <div className="flex w-full flex-wrap gap-2">
              {p.posDiscount && (
                <button
                  className={button}
                  disabled={paymentDisabled}
                  onClick={() => startPayment('discount')}
                >
                  Přidat slevu
                </button>
              )}
              {loyaltyEnabled && (
                <button className={button} disabled={paymentDisabled} onClick={() => startPayment('loyalty')}>
                  Věrnostní karta
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {!!ids.length && (
        <button
          className="w-full rounded-lg bg-brand-50 text-sm font-medium text-brand-700 dark:bg-brand-400/10 dark:text-brand-200"
          onClick={() => {
            pick([]);
            price('');
          }}
        >
          Zrušit výběr · {money(part)}
        </button>
      )}
      <div className="divide-y divide-gray-100 dark:divide-gray-800">
        {(access || (pending && p.restaurantServe)) &&
          b.lines.map((l, j) => (
            <div key={l.itemId}>
              {j > 0 && b.lines[j - 1]?.round !== l.round && (
                <p className="py-2 text-xs font-medium text-gray-500 dark:text-gray-400">
                  Přidáno v {time(l.at)}
                </p>
              )}
              <button
                type="button"
                disabled={busy || !!pending || !!b.lock}
                aria-pressed={ids.includes(l.parentItemId || l.itemId)}
                className={
                  'flex min-h-12 w-full items-center gap-2 rounded-lg border px-1 py-2.5 text-left text-sm tabular-nums ' +
                  (ids.includes(l.parentItemId || l.itemId)
                    ? 'border-transparent bg-brand-50 dark:bg-brand-400/10 dark:text-white'
                    : 'border-transparent enabled:hover:bg-gray-100 dark:enabled:hover:bg-gray-700')
                }
                onClick={() => {
                  const id = l.parentItemId || l.itemId;
                  pick(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
                  price('');
                }}
              >
                {!pending && !b.lock && (
                  <span
                    className={
                      'grid h-5 w-5 shrink-0 place-items-center rounded-md border ' +
                      (ids.includes(l.parentItemId || l.itemId)
                        ? 'border-brand-600 bg-brand-600 text-white'
                        : 'border-slate-400')
                    }
                  >
                    {ids.includes(l.parentItemId || l.itemId) && <Check size={14} />}
                  </span>
                )}
                <span className="min-w-0 flex-1 break-words">
                  {l.parentItemId ? '+ ' : ''}
                  {l.quantity !== 1 && l.quantity.toLocaleString('cs-CZ') + '× '}
                  {l.productName}
                  {l.note && (
                    <span className="block text-xs font-medium text-amber-800 dark:text-amber-300">
                      {l.note}
                    </span>
                  )}
                  <small className="mt-0.5 flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                    <span className={'h-1.5 w-1.5 rounded-full ' + statusDots[l.status]} />
                    {labels[l.status]} · {time(l.changed)}
                  </small>
                </span>
                <span className="text-right">
                  {l.originalPrice != null && l.originalPrice !== l.price && (
                    <small className="block text-gray-500 line-through">
                      {money(cents([{ ...l, price: l.originalPrice }]))}
                    </small>
                  )}
                  {money(cents([l]))}
                </span>
              </button>
            </div>
          ))}
      </div>
      {pending ? (
        p.restaurantServe && (
          <>
            <button className={main} disabled={busy} onClick={() => cmd('approve')}>
              Přijmout
            </button>{' '}
            <button className={button} disabled={busy} onClick={() => cmd('reject')}>
              Odmítnout
            </button>
          </>
        )
      ) : !access ? null : b.lock ? (
        state.payments?.[b.lock]?.terminal ? (
          <p>Čeká na ověření SumUp</p>
        ) : state.payments?.[b.lock] ? (
          <button
            className={main}
            onClick={() => {
              setInitialAction(undefined);
              checkout(b.lock!);
            }}
          >
            Pokračovat v platbě
          </button>
        ) : (
          <p>Probíhá platba</p>
        )
      ) : (
        <fieldset
          disabled={busy}
          className="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-800 dark:border-gray-800"
        >
          {p.restaurantServe && (
            <div className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Guests value={b.guests} disabled={busy} onChange={(guests) => cmd('guests', { guests })} />
              <button className={button + ' flex-1'} onClick={() => cmd('paying')}>
                {b.paying ? 'Zrušit žádost o platbu' : 'Host chce platit'}
              </button>
            </div>
          )}
          {p.restaurantPay && (
            <>
              <details>
                <summary>Rozdělit platbu{amount && ' · ' + money(Math.round(+amount * 100))}</summary>
                <label className="block text-sm">
                  Počet osob{' '}
                  <input
                    className={field + ' w-16'}
                    type="number"
                    min={1}
                    max={200}
                    value={people}
                    onChange={(e) => divide(Math.min(200, Math.max(1, Math.floor(+e.target.value))))}
                  />
                </label>
                <div className="flex gap-1">
                  <input
                    className={field + ' w-full'}
                    aria-label="Částka v Kč"
                    placeholder={money(part)}
                    type="number"
                    step=".01"
                    value={amount}
                    onChange={(e) => price(e.target.value)}
                  />
                  <button
                    className={button + ' whitespace-nowrap'}
                    onClick={() => price(String(Math.round(part / people) / 100))}
                  >
                    1 / {people}
                  </button>
                </div>
                {amount && (
                  <button className={button} onClick={() => price('')}>
                    Zrušit částku
                  </button>
                )}
              </details>
            </>
          )}
          {p.restaurantMove && (
            <details>
              <summary className="cursor-pointer">Přesunout nebo sloučit objednávky</summary>
              <select
                aria-label="Cílový stůl"
                className={field + ' w-full'}
                value={target}
                onChange={(e) => {
                  to(e.target.value);
                  join('');
                }}
              >
                {state.rooms.map((r) => (
                  <optgroup key={r.id} label={r.name}>
                    {r.objects.filter(isTable).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <select
                aria-label="Cílová objednávka"
                className={field + ' w-full'}
                value={merge}
                onChange={(e) => join(e.target.value)}
              >
                <option value="">Nová samostatná objednávka</option>
                {state.bills
                  .filter(
                    (x) =>
                      x.table === target &&
                      x.id !== b.id &&
                      !x.guest &&
                      !x.lock &&
                      (x.waiter === uid || p.restaurantOthers),
                  )
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {time(x.created)} · {money(cents(x.lines))}
                    </option>
                  ))}
              </select>
              <button
                className={button}
                onClick={() =>
                  cmd('move', {
                    selected: ids,
                    table: target,
                    target: merge || undefined,
                    targetRevision: state.bills.find((x) => x.id === merge)?.revision,
                  })
                }
              >
                Přesunout {ids.length ? 'výběr' : 'vše'}
              </button>
            </details>
          )}
          {p.restaurantVoid && (
            <details>
              <summary className="cursor-pointer text-red-600">Storno</summary>
              <input
                className={field + ' w-full'}
                placeholder="Důvod storna"
                value={reason}
                onChange={(e) => why(e.target.value)}
              />
              <button
                className={button}
                disabled={reason.trim().length < 2}
                onClick={() => cmd('void', { reason, selected: ids })}
              >
                Stornovat {money(part)}
              </button>
            </details>
          )}
        </fieldset>
      )}
    </article>
  );
}
function Order({
  active,
  counter,
  manualReturn,
  returnMode = false,
  setReturnMode,
  rules,
  bill,
  billTitle,
  basket,
  menu,
  save,
  query,
  search,
  busy,
  title,
  back,
  send,
}: {
  active: boolean;
  counter?: CounterSale;
  manualReturn: () => void;
  returnMode?: boolean;
  setReturnMode?: (active: boolean) => void;
  rules?: MenuRules;
  bill?: Bill;
  billTitle?: string;
  basket: Basket;
  menu: MenuItem[];
  save: (b?: Basket) => void;
  query: string;
  search: (s: string) => void;
  busy: boolean;
  title: string;
  back: () => void;
  send: () => void;
}) {
  const store = useStore()!;
  const { ownerUid, permissions: p } = useStoreAccess()!;
  const [dialog, openDialog] = useState<OrderDialog>();
  const [keypad, setKeypad] = useState(false);
  const [feedback, notify] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => notify(''), 2600);
    return () => clearTimeout(timer);
  }, [feedback]);
  const [category, setCategory] = useState('');
  const [editing, edit] = useState<{ id: string; index?: number }>();
  const current = menu.find((m) => m.id === editing?.id);
  const [review, setReview] = useState(false);
  const switchMode = (useKeypad: boolean) => {
    setKeypad(useKeypad);
    setReview(false);
  };
  const items = menu.filter((m) => !m.isExtra).sort(menuOrder(rules));
  const names = new Set(items.map((m) => m.category || 'Ostatní'));
  const categories = [...new Set([...(rules ?? defaultMenu).sections.filter((s) => names.has(s)), ...names])];
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  const visible = items.filter(
    (m) =>
      (!category || (m.category || 'Ostatní') === category) &&
      normalize(m.name + ' ' + m.category + ' ' + (m.ean ?? '')).includes(normalize(query.trim())),
  );
  const products = new Map(menu.map((m) => [m.id, m]));
  const extras = menu.filter((m) => m.isExtra).map((m) => ({ ...m, ...rules?.dishes[m.id] }));
  const pinned = (store.pinnedProductIds ?? []).flatMap((id) => visible.filter((m) => m.id === id));
  const { draft } = basket;
  const rows = counter ? counterRows(counter.cart) : tableRows(draft, products);
  const count = rows.reduce((sum, row) => sum + Math.abs(row.quantity), 0);
  const previousCount = useRef(count);
  useEffect(() => {
    if (counter && previousCount.current && !count) {
      setReview(false);
      save();
    }
    previousCount.current = count;
  }, [count, counter, save]);
  const full = !counter && count >= 100;
  const gross = rows.reduce((sum, row) => sum + row.amount, 0);
  const discount = counter ? counter.discount : basket.discount;
  const reduction = counter ? Math.round(counter.discountAmount * 100) : discountCents(gross, discount);
  const total = counter ? Math.round(counter.finalAmount * 100) : gross - reduction;
  const invalidDiscount =
    !!discount &&
    (gross < 0 ||
      total < 0 ||
      (discount.type === 'percentage' ? discount.value > 100 : Math.round(discount.value * 100) > gross));
  const setDiscount = (discount?: OrderDiscount) => {
    if (counter) counter.setDiscount(discount ?? null);
    else save({ ...basket, discount, key: crypto.randomUUID() });
  };
  const missing = draft.some(
    (d) =>
      !d.quick &&
      (!!choiceError(optionsFor(rules, d.product), d.extras) ||
        [d.product, ...d.extras].some((id) => !products.has(id))),
  );
  const update = (next: Draft[]) => save({ ...basket, draft: next, key: crypto.randomUUID() });
  const add = (value: Draft, qty = 1, index?: number) => {
    const row = index === undefined ? undefined : rows[index];
    if (counter) {
      const cart = row
        ? changeCounterQuantity(counter.cart, row.indexes[0], row.quantity - Math.sign(row.quantity))
        : counter.cart;
      const negative = row ? row.quantity < 0 : returnMode;
      counter.replaceCart(addCounterDish(cart, value, negative ? -qty : qty, products, store));
      setReturnMode?.(false);
    } else {
      update(
        row ? draft.map((d, i) => (i === row.indexes[0] ? value : d)) : [...draft, ...Array(qty).fill(value)],
      );
    }
  };
  const choose = (m: MenuItem) => {
    if (
      optionsFor(rules, m.id)?.length ||
      rules?.dishes[m.id]?.info ||
      rules?.dishes[m.id]?.allergens.length
    ) {
      edit({ id: m.id });
      return false;
    }
    add({ product: m.id, extras: [], note: '' });
    return true;
  };
  const changeQuantity = (index: number, quantity: number) => {
    const row = rows[index];
    if (!row) return;
    if (counter) counter.replaceCart(changeCounterQuantity(counter.cart, row.indexes[0], quantity));
    else if (quantity < row.quantity) update(draft.filter((_, i) => i !== row.indexes.at(-1)));
    else if (!full) update([...draft, row.draft]);
  };
  const quick = (payload: Parameters<React.ComponentProps<typeof QuickSaleKeypad>['onAdd']>[0]) => {
    const item = buildQuickSaleCartItem({ ...payload, store, isReturn: returnMode });
    if (counter) {
      counter.replaceCart(addQuickSaleItemToCart(counter.cart, item));
      setReturnMode?.(false);
    } else if (!full) {
      update([
        ...draft,
        {
          product: item.productId,
          extras: [],
          note: '',
          quick: { name: item.productName, price: item.price, vatRate: payload.vatRate },
        },
      ]);
    }
  };
  const loyalty = counter?.loyalty;
  const barcodeIndex = buildBarcodeIndex(items);
  const scan = (code: string): ScanOutcome => {
    const item = barcodeIndex.get(barcodeKey(code));
    if (!item) {
      const message = loyalty?.scan(code);
      return message ? { status: 'card', message } : { status: 'unknown', code: cleanBarcode(code) };
    }
    if (full) {
      notify('Najednou můžete odeslat až 100 položek.');
      return { status: 'done' };
    }
    if (!choose(item)) return { status: 'done' };
    return { status: 'added', productId: item.id, name: item.name, price: item.price };
  };
  const inputActive = active && !busy && !dialog && !editing && !counter?.modalOpen;
  useHardwareScanner((code) => {
    search('');
    const result = scan(code);
    if (result.status === 'card') void result.message.then((m) => notify(m.title));
    else if (result.status !== 'done') {
      scanFeedback(result.status === 'added' ? 'ok' : 'unknown');
      notify(result.status === 'added' ? '+1 ' + result.name : 'Neznámý kód ' + result.code);
    }
  }, inputActive && !keypad);
  const changed =
    !!basket.bill && (!bill || bill.revision !== basket.revision || bill.table !== basket.table);
  const latest = bill?.lines.at(-1)?.round;
  const locked = !!bill?.lock;
  const surface = 'rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800';
  const step =
    'grid h-9 w-9 place-items-center rounded-lg bg-gray-100 dark:bg-gray-700 hover:bg-brand-100 dark:hover:bg-gray-600 disabled:opacity-40';
  const discard = () => {
    if (!count || confirm('Zahodit rozpracovanou objednávku?')) {
      save();
      if (counter) {
        counter.clear();
        setReview(false);
        setReturnMode?.(false);
      } else back();
    }
  };
  return (
    <fieldset disabled={busy} className="space-y-4 pb-20 md:pb-0">
      <div className="flex flex-wrap items-center gap-3 border-b border-gray-200 pb-3 dark:border-gray-700">
        {(p.restaurantMap || p.restaurantServe || p.restaurantKitchen || p.restaurantBar) && (
          <button onClick={back} className={button + ' inline-flex items-center gap-2'}>
            <ArrowLeft size={17} />
            {p.restaurantMap || p.restaurantServe ? 'Stoly' : p.restaurantKitchen ? 'Kuchyně' : 'Bar'}
          </button>
        )}
        <h2 className="rounded-xl bg-brand-50 px-4 py-2 text-xl font-bold text-brand-800 dark:bg-brand-400/15 dark:text-brand-200 sm:text-2xl">
          {title}
        </h2>
        <span className="text-sm text-gray-600 dark:text-gray-300">
          {basket.bill ? 'Doplnění objednávky' : 'Nová objednávka'}
        </span>
        <OrderTools
          {...{ items, keypad, switchMode, dialog }}
          open={openDialog}
          discounted={!!discount}
          returning={returnMode}
          postpone={count ? (counter?.postpone ?? back) : undefined}
        />
      </div>
      {returnMode && (
        <button
          className="flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700"
          onClick={() => setReturnMode?.(false)}
        >
          Režim vratky <X size={16} />
        </button>
      )}
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(320px,34%)]">
        <div className={(review ? 'hidden md:block ' : '') + 'min-w-0 space-y-4'}>
          {keypad && p.posSell ? (
            <fieldset disabled={full}>
              <QuickSaleKeypad
                store={store}
                isReturnMode={returnMode}
                cartItemCount={count}
                keyboardEnabled={
                  inputActive && !full && (!review || window.matchMedia('(min-width:768px)').matches)
                }
                onAdd={quick}
                onAddAndCheckout={
                  counter && !invalidDiscount && !(returnMode && discount)
                    ? (payload) => {
                        quick(payload);
                        counter.checkout();
                      }
                    : undefined
                }
              />
              {full && <p>Najednou můžete odeslat až 100 položek.</p>}
            </fieldset>
          ) : (
            <>
              <label className="block relative">
                <Search size={18} className="absolute left-3 top-3.5 text-gray-400" />
                <input
                  type="search"
                  data-scanner-input
                  data-tour="pos-hledani"
                  aria-label="Hledat v nabídce"
                  className={surface + ' w-full h-12 pl-10 pr-3 focus:ring-2 focus:ring-brand-500'}
                  placeholder="Hledat v nabídce"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  onKeyDown={(event) => {
                    if (event.defaultPrevented || event.key !== 'Enter' || !query.trim() || full) return;
                    const product = barcodeIndex.get(barcodeKey(query));
                    if (product) {
                      event.preventDefault();
                      search('');
                      choose(product);
                    }
                  }}
                />
              </label>
              {categories.length > 1 && (
                <div className="flex gap-2 overflow-auto">
                  {['', ...categories].map((c) => (
                    <button
                      key={c}
                      aria-pressed={category === c}
                      onClick={() => setCategory(c)}
                      className={
                        'rounded-lg px-4 py-2.5 text-sm font-medium whitespace-nowrap ' +
                        (category === c
                          ? 'bg-brand-50 text-brand-800 dark:bg-brand-400/10 dark:text-brand-200'
                          : surface)
                      }
                    >
                      {c || 'Vše'}
                    </button>
                  ))}
                </div>
              )}
              {[...(!category && pinned.length ? [null] : []), ...categories].map((c) => {
                const matches = c === null ? pinned : visible.filter((m) => (m.category || 'Ostatní') === c);
                if (!matches.length) return null;
                return (
                  <section key={c ?? ''}>
                    {!category && <h3 className="mb-2 text-base font-semibold">{c ?? 'Připnuté položky'}</h3>}
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                      {matches.map((m) => {
                        const count = rows.reduce(
                          (n, r) => n + (r.draft.product === m.id ? r.quantity : 0),
                          0,
                        );
                        return (
                          <button
                            key={m.id}
                            disabled={full}
                            className={
                              'flex flex-col justify-between gap-3 p-3 sm:p-4 text-left hover:brightness-95 transition-colors ' +
                              (count
                                ? 'rounded-xl border border-brand-300 dark:border-brand-500 bg-brand-50 dark:bg-brand-400/10'
                                : surface)
                            }
                            onClick={() => choose(m)}
                          >
                            <span className="text-sm font-medium break-words">
                              {m.name}
                              {!!rules?.dishes[m.id]?.allergens.length && (
                                <span className="block text-xs font-normal text-gray-500 dark:text-gray-400">
                                  Alergeny {rules.dishes[m.id].allergens.join(', ')}
                                </span>
                              )}
                              {!!optionsFor(rules, m.id)?.length && (
                                <span className="block text-xs text-brand-700 dark:text-brand-300">
                                  {optionsFor(rules, m.id)
                                    ?.map((g) => g.name)
                                    .join(' · ')}
                                </span>
                              )}
                            </span>
                            <span className="flex w-full items-center justify-between gap-1">
                              <span className="text-base font-semibold text-gray-800 dark:text-gray-200">
                                {money(Math.round(m.price * 100))}
                              </span>
                              {count ? (
                                <span className="rounded-lg bg-brand-600 px-2 py-1 text-xs font-semibold text-white">
                                  {count}×
                                </span>
                              ) : (
                                <Plus size={18} className="text-gray-500 dark:text-gray-400" />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
              {!visible.length && (
                <p className="text-sm text-gray-500 dark:text-gray-300">
                  {items.length
                    ? 'Žádná položka neodpovídá hledání.'
                    : 'V katalogu zatím nejsou žádné produkty.'}
                </p>
              )}
            </>
          )}
        </div>
        <div
          className={
            (!review ? 'hidden md:flex ' : 'flex ') +
            'restaurant-basket min-w-0 flex-col gap-3 rounded-2xl bg-gray-100 p-3 dark:bg-gray-950/40 md:sticky md:top-[8.5rem] md:max-h-[max(420px,calc(100dvh-165px))] md:overflow-y-auto'
          }
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-lg font-semibold">
              {basket.bill ? 'Přidané položky' : 'Objednávka'} ({count})
            </h3>
            <button
              onClick={discard}
              className="flex items-center gap-1.5 px-2 py-2 text-sm text-red-600 dark:text-red-400"
            >
              <Trash2 size={16} />
              Zahodit
            </button>
          </div>
          <button className={button + ' md:hidden'} onClick={() => setReview(false)}>
            Přidat další položky
          </button>
          {bill && (
            <details className="rounded-xl border border-dashed border-gray-300 px-3 text-gray-600 dark:border-gray-700 dark:text-gray-300">
              <summary>
                <span>
                  Dříve objednáno · mimo součet
                  <span className="block line-clamp-2 text-xs font-normal text-gray-500 dark:text-gray-400">
                    {bill.lines
                      .filter((l) => !l.parentItemId)
                      .map((l) => l.productName)
                      .join(' · ')}
                  </span>
                </span>
              </summary>
              <div className="max-h-32 overflow-y-auto text-sm">
                {bill.lines.map((l) => (
                  <div key={l.itemId} className={l.parentItemId ? 'pl-4 text-xs' : ''}>
                    {l.quantity}× {l.productName} · {labels[l.status]}
                  </div>
                ))}
              </div>
            </details>
          )}
          {!basket.bill && (
            <div className="flex items-center justify-between gap-2 text-sm font-medium">
              Počet hostů
              <Guests value={basket.guests} onChange={(guests) => save({ ...basket, guests })} />
            </div>
          )}
          <div
            className={surface + ' min-h-28 overflow-y-auto divide-y divide-gray-200 dark:divide-gray-700'}
          >
            {!count && (
              <div className="px-4 py-7 text-center text-gray-500 dark:text-gray-400 text-sm">
                <ShoppingCart className="mx-auto mb-2" size={30} />
                Vyberte položky z nabídky
              </div>
            )}
            {rows.map(({ draft: d, name, extras, amount, quantity }, i) => {
              return (
                <div key={i} className="p-3 space-y-2">
                  <div className="flex justify-between gap-2 text-sm font-semibold">
                    <span>{name}</span>
                    <span className="whitespace-nowrap">{money(amount)}</span>
                  </div>
                  {(d.note || d.extras.length > 0) && (
                    <p className="text-xs break-words text-gray-600 dark:text-gray-300">
                      {[...extras, d.note].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <button
                        className={step}
                        aria-label={'Ubrat ' + name}
                        onClick={() => changeQuantity(i, quantity - 1)}
                      >
                        <Minus size={16} />
                      </button>
                      <span className="text-sm font-semibold min-w-5 text-center">{quantity}</span>
                      <button
                        className={step}
                        disabled={full}
                        aria-label={'Přidat ' + name}
                        onClick={() => changeQuantity(i, quantity + 1)}
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                    {products.has(d.product) && (
                      <button
                        className="flex items-center gap-1.5 py-2 px-1 text-sm font-medium text-brand-700 dark:text-brand-300"
                        onClick={() => edit({ id: d.product, index: i })}
                      >
                        <Pencil size={14} /> Upravit
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {loyalty?.on && !loyalty.customer && !loyalty.conflict && (
            <button
              className={button}
              disabled={loyalty.busy}
              onClick={() => loyalty.open({ view: 'search' })}
            >
              Věrnostní karta
            </button>
          )}
          {loyalty?.mod && (loyalty.customer || loyalty.conflict) && (
            <loyalty.mod.CustomerPanel
              l={loyalty}
              addProduct={(id, name) => {
                const gift =
                  items.find((m) => m.id === id) ??
                  items.find((m) => m.name.trim().toLowerCase() === name.trim().toLowerCase());
                if (gift) choose(gift);
                return !!gift;
              }}
            />
          )}
          {loyalty?.mod && loyalty.result && <loyalty.mod.DiscountRows l={loyalty} />}
          <div className={surface + ' shrink-0 p-3 space-y-3 sticky bottom-0 md:static'}>
            {(changed || locked) && (
              <div role="status" className="text-sm space-y-2">
                {locked ? (
                  'Probíhá platba. Objednávka zůstává uložená.'
                ) : bill ? (
                  <>
                    <p className="max-h-20 overflow-y-auto">
                      Objednávka se změnila. Naposledy přidáno
                      {latest
                        ? ' · ' +
                          bill.lines
                            .filter((l) => l.round === latest && !l.parentItemId)
                            .map((l) => l.productName)
                            .join(', ')
                        : ''}
                    </p>
                    <button
                      className={button + ' w-full'}
                      onClick={() =>
                        save({ ...basket, table: bill.table, revision: bill.revision, guests: bill.guests })
                      }
                    >
                      {bill.table === basket.table
                        ? 'Přidat k aktuální objednávce'
                        : 'Pokračovat u stolu · ' + billTitle}
                    </button>
                  </>
                ) : (
                  <>
                    <p>Původní objednávka je uzavřená. Rozpracované položky zůstaly uložené.</p>
                    <button
                      className={button + ' w-full'}
                      onClick={() => save({ ...basket, bill: undefined, revision: undefined })}
                    >
                      Vytvořit novou objednávku
                    </button>
                  </>
                )}
              </div>
            )}
            {missing && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                Zkontrolujte dostupnost položek a povinné doplňky.
              </p>
            )}
            {discount && (
              <div className="flex items-center justify-between gap-2 text-sm text-green-700 dark:text-green-300">
                <button onClick={() => openDialog('discount')} disabled={!p.posDiscount}>
                  Sleva {discount.value}
                  {discount.type === 'percentage' ? ' %' : ' Kč'}
                </button>
                <span className="ml-auto">
                  −
                  {money(
                    counter && loyalty?.result ? Math.round(loyalty.result.manualAmount * 100) : reduction,
                  )}
                </span>
                <button aria-label="Odstranit slevu" className="p-2" onClick={() => setDiscount()}>
                  <X size={16} />
                </button>
              </div>
            )}
            {invalidDiscount && (
              <p role="alert" className="text-sm text-red-600">
                Sleva je vyšší než cena položek.
              </p>
            )}
            {full && <p className="text-sm">Najednou můžete odeslat až 100 položek.</p>}
            <div className="flex justify-between font-bold text-lg">
              <span>{basket.bill ? 'Nové položky' : 'Celkem'}</span>
              <span>{money(total)}</span>
            </div>
            <button
              className={main + ' w-full flex justify-center items-center gap-2'}
              data-tour="pos-zaplatit"
              disabled={changed || locked || missing || !count || invalidDiscount || basket.guests < 1}
              onClick={send}
            >
              {counter ? <CreditCard size={17} /> : <Send size={17} />}
              {counter
                ? total < 0
                  ? 'Vrátit zákazníkovi'
                  : 'Zaplatit'
                : busy
                  ? 'Odesílám…'
                  : basket.bill
                    ? 'Odeslat nové položky'
                    : 'Odeslat objednávku'}
            </button>
          </div>
        </div>
      </div>
      {dialog === 'discount' && p.posDiscount && (
        <DiscountModal
          initialDiscount={discount}
          onApply={setDiscount}
          onClose={() => openDialog(undefined)}
        />
      )}
      {active && dialog === 'return' && p.posRefund && (
        <ReceiptReturn
          storeId={store.id}
          ownerUid={ownerUid}
          close={() => openDialog(undefined)}
          manual={() => {
            openDialog(undefined);
            manualReturn();
          }}
        />
      )}
      {active && (dialog === 'scanner' || counter?.closeScanner) && (
        <BarcodeScanner
          mode="cart"
          title="Skenování do objednávky"
          onClose={counter?.closeScanner ?? (() => openDialog(undefined))}
          cards={loyalty?.on}
          customer={loyalty?.customer?.card?.name}
          onCode={scan}
          total={total / 100}
          lines={rows.map((row, i) => ({
            itemId: String(i),
            productId: row.draft.product,
            name: row.name,
            price: row.amount / row.quantity / 100,
            quantity: row.quantity,
          }))}
          onChangeQuantity={(id, qty) => changeQuantity(Number(id), qty)}
        />
      )}
      {feedback && (
        <div
          role="status"
          className="pointer-events-none fixed inset-x-0 bottom-24 z-[75] mx-auto w-fit rounded-xl bg-gray-900 px-4 py-2 text-sm text-white shadow-lg"
        >
          {feedback}
        </div>
      )}
      {editing && current && (
        <DishOptions
          item={{ ...current, ...rules?.dishes[current.id] }}
          extras={extras}
          groups={optionsFor(rules, current.id)}
          initial={editing.index === undefined ? undefined : rows[editing.index]?.draft}
          maxQty={editing.index === undefined ? (counter ? 20 : Math.min(20, 100 - draft.length)) : 1}
          close={() => edit(undefined)}
          confirm={(value, qty) => {
            add(value, qty, editing.index);
            edit(undefined);
          }}
        />
      )}
      {!review && (
        <div className="fixed inset-x-0 bottom-0 z-30 bg-white dark:bg-gray-800 p-3 pb-[max(12px,env(safe-area-inset-bottom))] border-t dark:border-gray-700 md:hidden">
          <button
            className={main + ' flex w-full justify-between'}
            onClick={() => {
              setReview(true);
              window.scrollTo(0, 0);
            }}
          >
            <span>
              {basket.bill ? 'Přidané položky' : 'Objednávka'} ({count})
            </span>
            <span>{money(total)}</span>
          </button>
        </div>
      )}
    </fieldset>
  );
}
function Config({
  openMenu,
  menu,
  state,
  change,
  busy,
  onSaved,
}: {
  menu: MenuItem[];
  state: Live;
  change: Change;
  busy: boolean;
  openMenu?: () => void;
  onSaved: () => void;
}) {
  const [bar, setBar] = useState(state.bar);
  const [wait, setWait] = useState(String(state.wait));
  const [query, setQuery] = useState('');
  const items = menu.filter((m) => !m.isExtra);
  const matches = items.filter((m) =>
    (m.name + ' ' + m.category).toLocaleLowerCase('cs').includes(query.trim().toLocaleLowerCase('cs')),
  );
  const dirty =
    Number(wait) !== state.wait ||
    bar.length !== state.bar.length ||
    bar.some((id) => !state.bar.includes(id));
  return (
    <form
      className="mx-auto w-full max-w-4xl space-y-5 pb-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty) void change('config', { wait: Number(wait), bar, version: state.version }, onSaved);
      }}
    >
      <div className="sticky top-[122px] z-10 flex flex-wrap items-center justify-between gap-3 bg-gray-50 py-2 dark:bg-gray-800">
        <h2 className="text-xl font-bold">Nastavení provozu</h2>
        <button className={main} disabled={!dirty || busy}>
          {busy ? 'Ukládám…' : 'Uložit změny'}
        </button>
      </div>
      {openMenu && (
        <button
          type="button"
          className={panel + ' flex w-full flex-wrap items-center justify-between gap-3 !space-y-0 text-left'}
          disabled={busy}
          onClick={() => {
            if (!dirty || confirm('Přejít do katalogu a zahodit neuložené změny provozu?')) openMenu();
          }}
        >
          <span>
            <strong className="block font-semibold">Jídelní lístek</strong>
            <span className="text-sm text-gray-500 dark:text-gray-400">
              Sekce, ceny, popisy, alergeny a doplňky
            </span>
          </span>
          <span className="text-sm font-semibold text-brand-600 dark:text-brand-300">
            Otevřít v katalogu →
          </span>
        </button>
      )}
      <label className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900">
        <span>
          <strong className="block font-semibold">Doba čekání</strong>
          <span className="text-sm text-gray-600 dark:text-gray-400">
            Po této době se rozpracovaná objednávka zvýrazní. Hotové položky se zobrazí hned.
          </span>
        </span>
        <span className="flex items-center gap-2 text-sm">
          <input
            required
            className={field + ' w-24'}
            type="number"
            min={1}
            max={600}
            value={wait}
            onChange={(e) => setWait(e.target.value)}
          />{' '}
          min
        </span>
      </label>
      <div className="space-y-4 rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900">
        <div>
          <h3 className="flex items-center gap-2 font-semibold">
            <Wine size={18} />
            Položky pro bar ({items.filter((m) => bar.includes(m.id)).length})
          </h3>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            Vybrané položky se posílají na bar, ostatní do kuchyně. Doplňky vždy patří k hlavní položce.
          </p>
        </div>
        <input
          type="search"
          className={field + ' w-full text-sm'}
          placeholder="Hledat položku nebo kategorii"
          aria-label="Hledat položku nebo kategorii"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="grid gap-x-5 sm:grid-cols-2">
          {matches.map((m) => (
            <label
              key={m.id}
              className="flex min-w-0 cursor-pointer items-center gap-3 border-b border-gray-100 py-3 text-sm dark:border-gray-800"
            >
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-brand-600"
                checked={bar.includes(m.id)}
                disabled={busy}
                onChange={(e) => setBar(e.target.checked ? [...bar, m.id] : bar.filter((id) => id !== m.id))}
              />
              <span className="min-w-0 break-words font-medium">
                {m.name}
                {m.category && (
                  <span className="block text-xs font-normal text-gray-500 dark:text-gray-400">
                    {m.category}
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
        {!matches.length && (
          <p className="text-sm">
            {items.length ? 'Žádná položka neodpovídá hledání.' : 'V nabídce zatím nejsou žádné položky.'}
          </p>
        )}
      </div>
    </form>
  );
}
