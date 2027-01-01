'use client';
import { useState, useRef, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  Minus,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShoppingBag,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { allergenText } from '@/lib/restaurant/menu';
import DishOptions from '@/components/restaurant/DishOptions';
import type { Draft } from '@/lib/restaurant/model';
import {
  formatCentsCzk as money,
  formatCzk,
  lineStatusLabelCs,
  tipFor,
  type GuestMenuItem,
  type GuestMenuResponse,
  type GuestOrderPublicView,
} from '@/lib/restaurant/guestTypes';
import {
  Payment,
  BillPayment,
  Dock,
  brand,
  subtle,
  card,
  primary,
  tab,
  tabs,
  type Pay,
} from './GuestPayment';

type Screen = 'menu' | 'bill' | 'cart' | 'result';
type Attempt = { orderId: string; orderSecret?: string };
type Quote = Attempt & { order: GuestOrderPublicView };
const message = (e: unknown) => (e instanceof Error ? e.message : 'Zkontrolujte připojení.');
async function api<T>(path: string, body?: object, secret?: string): Promise<T> {
  const response = await fetch('/api/restaurant/guest/' + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(secret ? { 'x-guest-order-secret': secret } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => {
    throw new Error('Spojení se přerušilo. Zkuste to znovu.');
  });
  if (!response.ok) throw new Error(result.error || 'Zkuste to prosím znovu.');
  return result;
}
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
function save(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Cookies still allow Stripe returns. */
  }
}
function read<T>(key: string): T | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

export default function GuestMenuClient({ token }: { token: string }) {
  const [menu, setMenu] = useState<GuestMenuResponse>();
  const [screen, setScreen] = useState<Screen>('menu');
  const [search, query] = useState('');
  const [category, filter] = useState('');
  const [edit, customize] = useState<{ item: GuestMenuItem; index?: number }>();
  const [cart, update] = useState<Draft[]>([]);
  const [busy, working] = useState(false);
  const [error, warn] = useState('');
  const [billId, selectBill] = useState('');
  const [order, show] = useState<GuestOrderPublicView>();
  const [attempt, setAttempt] = useState<Attempt>();
  const cartKey = 'qr-cart-' + token;
  const attemptKey = 'qr-checkout-' + token;
  const checking = useRef(false);
  const completed = useRef<string>();
  const [lastOrder, remember] = useState<Attempt>();
  const lastKey = 'qr-recent-' + token;
  const initialized = useRef(false);
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++seq.current;
    try {
      const data = await api<GuestMenuResponse>('menu?token=' + encodeURIComponent(token));
      if (request === seq.current) setMenu(data);
    } catch (e) {
      if (request === seq.current) warn(message(e));
    }
  }, [token]);
  function change(items: Draft[]) {
    update(items);
    save(cartKey, items);
  }
  function go(page: Screen) {
    warn('');
    setScreen(page);
    window.scrollTo(0, 0);
  }
  const verify = useCallback(
    async (ref: Attempt, cancel = false) => {
      if (checking.current) return;
      checking.current = true;
      try {
        if (cancel) {
          try {
            await api('checkout/cancel', ref);
          } catch (e) {
            // The webhook may have won the race with cancellation. Always read the result.
            warn(message(e));
          }
        }
        const { order: result } = await api<{ order: GuestOrderPublicView }>(
          'order/' + encodeURIComponent(ref.orderId) + '?sync=1',
          undefined,
          ref.orderSecret,
        );
        show(result);
        if (result.status === 'paid' || result.status === 'cancelled' || result.status === 'rejected') {
          if (completed.current !== result.orderId) {
            completed.current = result.orderId;
            save(attemptKey, null);
            if (result.status === 'paid') {
              warn('');
              if (result.kind === 'prepay') {
                update([]);
                save(cartKey, []);
                remember(ref);
                save(lastKey, ref);
              }
            }
            void refresh();
          }
        }
      } catch (e) {
        warn(message(e));
      } finally {
        checking.current = false;
      }
    },
    [attemptKey, cartKey, lastKey, refresh],
  );
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    update(read<Draft[]>(cartKey) ?? []);
    const recent = read<Attempt>(lastKey);
    if (recent) {
      remember(recent);
      completed.current = recent.orderId;
    }
    void refresh();
    const url = new URL(location.href);
    const id = url.searchParams.get('order');
    const saved = read<Attempt>(attemptKey);
    const ref = id && /^gord_[a-zA-Z0-9_-]+$/.test(id) && id !== saved?.orderId ? { orderId: id } : saved;
    if (ref) {
      setAttempt(ref);
      setScreen('result');
      void verify(ref, url.searchParams.get('payment') === 'cancelled');
      history.replaceState(null, '', url.pathname);
    }
  }, [attemptKey, cartKey, lastKey, refresh, verify]);
  const page = menu?.paymentOnly && screen !== 'result' ? 'bill' : screen;
  useEffect(() => {
    function back(event: PageTransitionEvent) {
      if (event.persisted) location.reload();
    }
    window.addEventListener('pageshow', back);
    const timer = setInterval(() => {
      if (document.hidden || busy) return;
      if (page === 'bill') {
        const request = seq.current;
        void api<Pick<GuestMenuResponse, 'bills'>>('menu?bills=1&token=' + encodeURIComponent(token))
          .then(({ bills }) => {
            if (request === seq.current) setMenu((current) => (current ? { ...current, bills } : current));
          })
          .catch(() => warn('Účet se nepodařilo aktualizovat.'));
      }
      if (
        page === 'result' &&
        attempt &&
        (order?.status === 'checkout_pending' ||
          (order?.status === 'paid' &&
            order.kind === 'prepay' &&
            order.lines.some((l) => l.status !== 'served')))
      )
        void verify(attempt);
    }, 8000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pageshow', back);
    };
  }, [attempt, busy, order, page, token, verify]);

  async function checkout(ref: Attempt) {
    const result = await api<{ url?: string }>('checkout', { ...ref, token });
    if (result.url) location.assign(result.url);
    else await verify(ref);
  }
  const pay: Pay = async (base, percent, share) => {
    if (busy) return;
    working(true);
    warn('');
    let ref: Attempt | undefined;
    try {
      const quote = await api<Quote>('order', {
        token,
        requestId: crypto.randomUUID(),
        share,
        tipPercent: percent,
        expectedBaseCents: base,
        items: share
          ? []
          : cart.map((d) => ({
              productId: d.product,
              note: d.note,
              quantity: 1,
              extras: d.extras.map((productId) => ({ productId })),
            })),
      });
      if (quote.order.amountCents !== base + tipFor(base, percent))
        throw new Error('Zkontrolujte novou cenu.');
      ref = { orderId: quote.orderId, orderSecret: quote.orderSecret };
      save(attemptKey, ref);
      setAttempt(ref);
      show(quote.order);
      go('result');
      await checkout(ref);
    } catch (e) {
      window.scrollTo(0, 0);
      warn(message(e));
      if (ref) await verify(ref);
      else void refresh();
    } finally {
      working(false);
    }
  };
  const notice = error && (
    <div
      role="alert"
      className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-800 dark:bg-red-950 dark:text-red-200"
    >
      {error}{' '}
      <button
        className="font-bold underline"
        onClick={() => {
          warn('');
          void refresh();
          if (page === 'result' && attempt) void verify(attempt);
        }}
      >
        Obnovit
      </button>
    </div>
  );
  if (!menu && page !== 'result')
    return (
      <main className="mx-auto grid min-h-[85dvh] max-w-sm place-content-center p-6 text-center">
        <UtensilsCrossed className={'mx-auto mb-4 ' + brand} />
        {notice || 'Načítám nabídku…'}
        {error && <p>Obraťte se prosím na obsluhu.</p>}
      </main>
    );
  const bill = billId ? menu?.bills.find((b) => b.id === billId) : menu?.bills[0];
  const itemFor = (id: string) => menu?.items.find((i) => i.id === id);
  const extraFor = (id: string) => menu?.extras.find((i) => i.id === id);
  const unit = (d: Draft) =>
    [itemFor(d.product), ...d.extras.map(extraFor)].reduce(
      (s, p) => s + Math.round((p?.price ?? 0) * 100),
      0,
    );
  const total = cart.reduce((s, d) => s + unit(d), 0);
  const invalid = cart.some(
    (d) => !itemFor(d.product)?.available || d.extras.some((id) => !extraFor(id)?.available),
  );
  const categories = [...new Set(menu?.items.map((i) => i.category))];
  const available = !!menu?.onlinePaymentAvailable;
  const add = (entry: Draft, qty = 1, index?: number) => {
    const next = [...cart];
    next.splice(index ?? cart.length, index === undefined ? 0 : 1, ...Array<Draft>(qty).fill(entry));
    change(next);
    customize(undefined);
  };
  const paid = order?.status === 'paid';
  const pending = order?.status === 'checkout_pending';
  const cancelled = order?.status === 'cancelled' || order?.status === 'rejected';
  const done = () => {
    save(attemptKey, null);
    setAttempt(undefined);
    show(undefined);
    selectBill('');
    go(order?.kind === 'table' ? 'bill' : !paid && cart.length ? 'cart' : 'menu');
    void refresh();
  };
  return (
    <main className="mx-auto min-h-dvh max-w-xl break-words px-4 pb-[calc(10rem+env(safe-area-inset-bottom))] pt-6">
      <header className="mb-5">
        <div className="flex items-center justify-between gap-2">
          <span
            className={
              'inline-flex items-center gap-2 rounded-full bg-brand-100 px-3 py-1.5 text-sm font-bold dark:bg-brand-900/50 ' +
              brand
            }
          >
            <UtensilsCrossed size={15} />
            {menu?.tableName ?? order?.tableName ?? 'Stůl'}
          </span>
          <span className={subtle}>{menu?.roomName ?? order?.roomName}</span>
        </div>
        <h1 className="mt-3 text-2xl font-extrabold tracking-tight">{menu?.storeName ?? order?.storeName}</h1>
        {page === 'menu' && menu?.welcomeMessage && <p className={'mt-1 ' + subtle}>{menu.welcomeMessage}</p>}
        {menu?.seller && <details className="mt-2 text-sm leading-relaxed">
          <summary className={'cursor-pointer font-semibold ' + brand}>Provozovatel, platby a soukromí</summary>
          <div className="mt-2 space-y-2 rounded-xl bg-white p-3 dark:bg-gray-900">
            <p><strong>{menu.seller.name}</strong> · IČO {menu.seller.ico}<br/>{menu.seller.address}<br/>{menu.seller.register}</p>
            <p>Dotazy a reklamace řeší obsluha nebo restaurace na <a className="underline" href={'mailto:' + menu.seller.email}>{menu.seller.email}</a> a <a className="underline" href={'tel:' + menu.seller.phone.replaceAll(' ','')}>{menu.seller.phone}</a>.</p>
            <p>Kdokoli s tímto odkazem vidí otevřené položky a ceny stolu. Odkaz nesdílejte.</p>
            <a className="font-semibold underline" target="_blank" rel="noopener noreferrer" href="/restaurace-host">Podmínky objednávky, reklamace a ochrana údajů</a>
          </div>
        </details>}
      </header>
      {notice}
      {page === 'result' && (
        <section className={card + ' space-y-4 p-5 text-center'} aria-live="polite">
          {paid ? (
            <CheckCircle2 className="mx-auto text-emerald-600 dark:text-emerald-400" size={44} />
          ) : (
            <Clock className={'mx-auto ' + brand} size={36} />
          )}
          <h2 className="text-xl font-bold">
            {paid
              ? 'Děkujeme za platbu'
              : cancelled
                ? 'Platba byla zrušena'
                : busy
                  ? 'Připravuji platbu…'
                  : pending
                    ? 'Čekáme na platbu'
                    : order
                      ? 'Platba není dokončená'
                      : 'Ověřuji platbu…'}
          </h2>
          {order && (
            <>
              <strong className="block text-3xl">{money(order.amountCents)}</strong>
              {!!order.tipCents && <p className={subtle}>Včetně spropitného {money(order.tipCents)}</p>}
              {paid && <div className={subtle}>
                <p>{order.tableName} · {new Date(order.paidAt ?? order.createdAt).toLocaleString('cs-CZ')}</p>
                <a className={'mt-2 inline-block font-semibold underline '+brand} download={'potvrzeni-'+order.orderId+'.txt'} href={'data:text/plain;charset=utf-8,' + encodeURIComponent([
                  'Potvrzení platby u stolu',order.storeName,order.tableName,order.orderId,
                  ...(menu?.seller ? [menu.seller.name,'IČO '+menu.seller.ico,menu.seller.address,menu.seller.register, menu.seller.email,menu.seller.phone]:[]),
                  new Date(order.paidAt ?? order.createdAt).toLocaleString('cs-CZ'), ...order.lines.map(l=>l.quantity+' × '+l.productName),
                  'Spropitné '+money(order.tipCents??0),'Zaplaceno kartou '+money(order.amountCents),
                  'O účtenku požádejte obsluhu.', 'Podmínky a reklamace · https://app.uctarna.eu/restaurace-host'
                ].join('\n'))}>Stáhnout potvrzení o platbě</a>
                <p>O účtenku požádejte obsluhu.</p>
              </div>}
              {paid && order.kind === 'prepay' && (
                <div className="space-y-2 text-left">
                  <p className="font-semibold">Objednávka přijata</p>
                  {order.lines.map((l) => (
                    <div key={l.itemId} className="flex justify-between gap-2 text-sm">
                      <span>
                        {l.parentItemId ? '＋ ' : ''}
                        {l.productName}
                      </span>
                      <span className={brand}>{lineStatusLabelCs(l.status)}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {paid || cancelled ? (
            <button className={primary} onClick={done}>
              {order?.kind === 'table' ? 'Zpět na účet' : paid ? 'Zpět na nabídku' : 'Zpět do košíku'}
            </button>
          ) : (
            attempt &&
            !busy &&
            (order || error) && (
              <>
                {order && (
                  <button
                    className={primary}
                    onClick={async () => {
                      working(true);
                      warn('');
                      try {
                        await checkout(attempt);
                      } catch (e) {
                        warn(message(e));
                        await verify(attempt);
                      } finally {
                        working(false);
                      }
                    }}
                  >
                    Pokračovat v platbě
                  </button>
                )}
                <button className={'font-semibold ' + brand} onClick={() => void verify(attempt)}>
                  Ověřit platbu
                </button>
                {pending ? (
                  <button className="block w-full text-sm" onClick={() => void verify(attempt, true)}>
                    Zrušit platbu
                  </button>
                ) : (
                  <button className="block w-full text-sm" onClick={done}>
                    Zpět
                  </button>
                )}
              </>
            )
          )}
        </section>
      )}
      {menu && page !== 'result' && (
        <fieldset disabled={busy} className="min-w-0">
          {page === 'cart' ? (
            <button
              className={'mb-2 flex items-center gap-2 text-sm font-semibold ' + brand}
              onClick={() => go('menu')}
            >
              <ArrowLeft size={17} /> Zpět na nabídku
            </button>
          ) : (
            !menu.paymentOnly && (
              <nav className={tabs + ' mb-4'}>
                <button className={tab} aria-pressed={page === 'menu'} onClick={() => go('menu')}>
                  <UtensilsCrossed size={17} />
                  Nabídka
                </button>
                <button
                  className={tab}
                  aria-pressed={page === 'bill'}
                  onClick={() => {
                    go('bill');
                    void refresh();
                  }}
                >
                  <Receipt size={17} />
                  Zaplatit účet
                </button>
              </nav>
            )
          )}
          {!available && (
            <p className="mb-4 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              Online platby teď nejsou dostupné. Objednejte a zaplaťte prosím u obsluhy.
            </p>
          )}
          {page === 'bill' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">Účet stolu</h2>
                <button
                  aria-label="Obnovit účet"
                  className={'grid place-items-center ' + brand}
                  onClick={() => {
                    warn('');
                    void refresh();
                  }}
                >
                  <RefreshCw size={18} />
                </button>
              </div>
              {(menu.bills.length > 1 || (!bill && menu.bills.length > 0)) && (
                <div className="flex gap-2 overflow-x-auto">
                  {menu.bills.map((b, i) => (
                    <button
                      key={b.id}
                      className="shrink-0 rounded-xl bg-white px-3 text-sm font-medium aria-pressed:bg-brand-700 aria-pressed:text-white dark:bg-gray-800"
                      aria-pressed={b === bill}
                      onClick={() => selectBill(b.id)}
                    >
                      Účet {i + 1} · {money(b.amountCents)}
                    </button>
                  ))}
                </div>
              )}
              {bill ? (
                <BillPayment
                  sandbox={menu.stripeSandboxMode}
                  key={bill.id + '-' + bill.revision}
                  bill={bill}
                  pay={pay}
                  busy={busy}
                  available={available}
                />
              ) : menu.bills.length ? (
                <p className={subtle}>Původní účet je uzavřený. Vyberte jiný účet.</p>
              ) : (
                <div className={card + ' p-7 text-center'}>
                  <Receipt className={'mx-auto mb-3 ' + brand} size={32} />
                  <h3 className="font-bold">Vše je vyrovnané</h3>
                  <p className={'mt-2 ' + subtle}>
                    Až obsluha zadá objednávku, tady ji můžete zaplatit i rozdělit.
                  </p>
                </div>
              )}
            </div>
          )}
          {page === 'menu' && (
            <>
              {lastOrder && (
                <button
                  className={'mb-3 flex w-full items-center gap-2 text-sm font-semibold ' + brand}
                  onClick={() => {
                    setAttempt(lastOrder);
                    go('result');
                    void verify(lastOrder);
                  }}
                >
                  <CheckCircle2 size={17} />
                  Moje poslední objednávka
                  <ChevronRight className="ml-auto" size={16} />
                </button>
              )}
              {!!menu.bills.length && (
                <button
                  className={'mb-5 flex w-full items-center gap-3 p-4 text-left ' + card}
                  onClick={() => {
                    go('bill');
                    void refresh();
                  }}
                >
                  <Receipt className={brand} size={23} />
                  <span className="flex-1">
                    <b className="block text-sm">Účet od obsluhy</b>
                    <span className={subtle}>Zaplatit vše nebo část</span>
                  </span>
                  <b>{money(menu.bills.reduce((n, b) => n + b.amountCents, 0))}</b>
                  <ChevronRight size={18} />
                </button>
              )}
              {available && <p className={'mb-3 ' + subtle}>Objednávky z nabídky se platí předem.</p>}
              <div className="sticky top-0 z-10 -mx-4 space-y-2 bg-gray-50/95 px-4 py-2 backdrop-blur-md dark:bg-gray-950/95">
                <div
                  className={'flex items-center px-3 focus-within:ring-2 focus-within:ring-brand-600 ' + card}
                >
                  <Search className="text-gray-500" size={19} />
                  <input
                    aria-label="Hledat v nabídce"
                    className="h-12 min-w-0 flex-1 bg-transparent px-3 outline-none"
                    placeholder="Hledat v nabídce"
                    value={search}
                    onChange={(e) => {
                      query(e.target.value);
                      filter('');
                    }}
                  />
                  {search && (
                    <button aria-label="Smazat hledání" onClick={() => query('')}>
                      <X size={18} />
                    </button>
                  )}
                </div>
                {categories.length > 1 && (
                  <div className="scrollbar-hide flex gap-2 overflow-x-auto">
                    {['', ...categories].map((c) => (
                      <button
                        key={c}
                        aria-pressed={category === c}
                        className="shrink-0 rounded-full bg-gray-200/70 px-4 text-sm font-medium aria-pressed:bg-brand-700 aria-pressed:text-white dark:bg-gray-800 dark:aria-pressed:bg-brand-700"
                        onClick={() => {
                          filter(c);
                          query('');
                          window.scrollTo(0, 0);
                        }}
                      >
                        {c || 'Vše'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {categories
                .filter((c) => !category || category === c)
                .map((c) => {
                  const rows = menu.items.filter(
                    (i) =>
                      i.category === c &&
                      normalize(i.name + ' ' + (i.info ?? '')).includes(normalize(search.trim())),
                  );
                  if (!rows.length) return null;
                  return (
                    <section key={c} className="mt-5">
                      <h2 className="mb-2 text-lg font-bold tracking-tight">{c}</h2>
                      <div className={card + ' divide-y divide-gray-100 px-4 dark:divide-gray-800'}>
                        {rows.map((item) => {
                          const count = cart.filter((d) => d.product === item.id).length;
                          const canAdd = available && item.available && cart.length < menu.maxOrderItems;
                          return (
                            <button
                              key={item.id}
                              className="flex w-full items-center gap-3 py-4 text-left"
                              disabled={!canAdd}
                              onClick={() => customize({ item })}
                            >
                              <span className="min-w-0 flex-1">
                                <span className="block font-semibold">{item.name}</span>
                                {item.info && <span className={'mt-1 block ' + subtle}>{item.info}</span>}
                                {!!item.allergens?.length && (
                                  <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
                                    Alergeny · {allergenText(item.allergens)}
                                  </span>
                                )}
                                <span className={'mt-1.5 block text-sm font-bold ' + brand}>
                                  {formatCzk(item.price)}
                                  {!item.available && ' · Vyprodáno'}
                                </span>
                              </span>
                              {canAdd && (
                                <span
                                  className={
                                    'flex h-11 min-w-11 items-center justify-center gap-1 rounded-xl px-2 font-semibold ' +
                                    (count
                                      ? 'bg-brand-700 text-white'
                                      : 'bg-brand-50 dark:bg-brand-900/50 ' + brand)
                                  }
                                >
                                  {count || null}
                                  <Plus size={19} />
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              {!menu.items.some((i) =>
                normalize(i.name + ' ' + (i.info ?? '')).includes(normalize(search.trim())),
              ) && (
                <p className={'mt-6 text-center ' + subtle}>
                  {search
                    ? 'Nic jsme nenašli. Zkuste jiný název.'
                    : 'Nabídka je prázdná. Objednejte prosím u obsluhy.'}
                </p>
              )}
              {!!cart.length && (
                <Dock>
                  <button className={primary} onClick={() => go('cart')}>
                    <ShoppingBag size={19} />
                    Košík ({cart.length})<span className="ml-auto">{money(total)}</span>
                    <ChevronRight size={18} />
                  </button>
                </Dock>
              )}
            </>
          )}
          {page === 'cart' && (
            <div className="space-y-4">
              <h2 className="text-xl font-bold">Vaše objednávka</h2>
              <section className={card + ' divide-y divide-gray-100 px-4 dark:divide-gray-800'}>
                {cart.map((d, i) => {
                  const item = itemFor(d.product);
                  return (
                    <div key={i} className="flex items-center gap-2 py-3">
                      <button
                        className="min-w-0 flex-1 text-left"
                        disabled={!item?.available}
                        onClick={() => item && customize({ item, index: i })}
                      >
                        <b>{item?.name ?? 'Nedostupná položka'}</b>
                        <span className={'block ' + subtle}>
                          {[...d.extras.map((id) => extraFor(id)?.name ?? 'Nedostupný doplněk'), d.note]
                            .filter(Boolean)
                            .join(', ')}
                        </span>
                        <span className={'text-sm font-semibold ' + brand}>{money(unit(d))} · Upravit</span>
                      </button>
                      <button
                        aria-label={'Odebrat ' + item?.name}
                        className="grid place-items-center rounded-xl bg-gray-100 dark:bg-gray-800"
                        onClick={() => {
                          change(cart.filter((_, j) => j !== i));
                          if (cart.length === 1) go('menu');
                        }}
                      >
                        <Minus size={18} />
                      </button>
                      <button
                        aria-label={'Přidat ' + item?.name}
                        disabled={cart.length >= menu.maxOrderItems}
                        className={
                          'grid place-items-center rounded-xl bg-brand-50 disabled:opacity-40 dark:bg-brand-900/50 ' +
                          brand
                        }
                        onClick={() => add(d)}
                      >
                        <Plus size={18} />
                      </button>
                    </div>
                  );
                })}
              </section>
              <p className={subtle}>Zkontrolujte výběr a alergeny včetně doplňků. Pokud si nejste jistí, zeptejte se před objednáním obsluhy. Ceny jsou konečné. Po zaplacení začne příprava pro váš stůl.</p>
              {available && (
                <Payment
                  sandbox={menu.stripeSandboxMode}
                  base={total}
                  pay={pay}
                  busy={busy}
                  problem={
                    invalid
                      ? 'Odeberte nedostupné položky.'
                      : total > menu.maxOrderAmountCzk * 100
                        ? 'Limit objednávky je ' + formatCzk(menu.maxOrderAmountCzk) + '.'
                        : ''
                  }
                />
              )}
            </div>
          )}
          {edit && (
            <DishOptions
              guest
              item={edit.item}
              extras={menu.extras.filter((e) => e.available)}
              groups={edit.item.groups}
              initial={edit.index === undefined ? undefined : cart[edit.index]}
              maxQty={edit.index === undefined ? Math.min(20, menu.maxOrderItems - cart.length) : 1}
              confirm={(d, n) => add(d, n, edit.index)}
              close={() => customize(undefined)}
            />
          )}
        </fieldset>
      )}
    </main>
  );
}
