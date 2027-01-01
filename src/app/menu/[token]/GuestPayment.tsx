'use client';
import { useState, type ReactNode } from 'react';
import { Heart, Lock, CreditCard, Check, ChevronDown } from 'lucide-react';
import {
  formatCentsCzk as money,
  STRIPE_MIN_CZK_CENTS as minimum,
  tipFor,
  tipOptions,
  type PaymentShare,
  type TableBill,
} from '@/lib/restaurant/guestTypes';

export const card =
  'rounded-2xl bg-white dark:bg-gray-900 shadow-sm ring-1 ring-gray-200/80 dark:ring-gray-800';
export const subtle = 'text-sm text-gray-600 dark:text-gray-400';
export const brand = 'text-brand-700 dark:text-brand-300';
export const primary =
  'flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-700 px-4 py-4 font-semibold text-white shadow-lg shadow-brand-900/10 transition active:scale-[.99] disabled:bg-gray-500 disabled:shadow-none';
export const tabs = 'flex rounded-2xl bg-gray-200/70 p-1 dark:bg-gray-800';
export const tab =
  'flex flex-1 items-center justify-center gap-2 rounded-xl text-sm font-semibold text-gray-600 dark:text-gray-300 aria-pressed:bg-white aria-pressed:text-brand-700 aria-pressed:shadow-sm dark:aria-pressed:text-brand-200 dark:aria-pressed:bg-gray-700';
export function Dock({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-xl border-t border-gray-200 bg-white/95 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-md dark:border-gray-800 dark:bg-gray-900/95">
      {children}
    </div>
  );
}
export type Pay = (base: number, percent: number, share?: PaymentShare) => void;

export function Payment({
  base,
  share,
  sandbox,
  busy,
  pay,
  problem,
}: {
  base: number;
  share?: PaymentShare;
  sandbox: boolean;
  busy: boolean;
  pay: Pay;
  problem?: string;
}) {
  const [percent, choose] = useState(0);
  const tip = tipFor(base, percent);
  const error = problem || (base < minimum ? 'Minimální platba je 15 Kč.' : '');
  return (
    <>
      <section className={card + ' p-4'}>
        <div className="mb-1 flex items-center gap-2 font-bold">
          <Heart size={19} className={brand} fill={percent ? 'currentColor' : 'none'} /> Spropitné pro obsluhu
        </div>
        <p className={subtle} aria-live="polite">
          {percent ? 'Děkujeme za podporu našeho týmu!' : 'Potěšila vás obsluha? Poděkujte jí.'}
        </p>
        <div role="group" aria-label="Spropitné" className="mt-4 grid grid-cols-4 gap-1.5">
          {tipOptions.map((p) => (
            <button
              key={p}
              aria-pressed={p === percent}
              onClick={() => choose(p)}
              disabled={busy}
              className="relative flex flex-col items-center justify-center rounded-xl border border-gray-200 py-3 text-sm font-bold aria-pressed:border-brand-600 aria-pressed:bg-brand-50 aria-pressed:text-brand-800 dark:border-gray-700 dark:aria-pressed:border-brand-400 dark:aria-pressed:bg-brand-900/50 dark:aria-pressed:text-brand-200"
            >
              {p === 15 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-2 rounded-full bg-brand-700 px-1.5 py-0.5 text-white"
                >
                  <Heart size={12} fill="currentColor" />
                </span>
              )}
              {p ? p + ' %' : 'Bez'}
              <span className="mt-1 max-w-full text-[11px] font-medium tabular-nums">
                {money(tipFor(base, p))}
              </span>
            </button>
          ))}
        </div>
        <div className="mt-4 flex justify-between border-t border-dashed border-gray-200 pt-4 text-sm dark:border-gray-700">
          <span>{share ? 'Moje část' : 'Objednávka'}</span>
          <b>{money(base)}</b>
        </div>
        <div className="mt-2 flex justify-between text-sm">
          <span>Spropitné</span>
          <b>{money(tip)}</b>
        </div>
      </section>
      <p className={subtle}>Platbu zpracuje Stripe. <a className="font-semibold underline" target="_blank" rel="noopener noreferrer" href="/restaurace-host">Podmínky, reklamace a osobní údaje</a></p>
      <Dock>
        <p
          role="status"
          className={
            'mb-2 flex items-center justify-center gap-1 text-center text-xs ' +
            (error ? 'text-amber-800 dark:text-amber-300' : 'text-gray-600 dark:text-gray-300')
          }
        >
          {!error && <Lock size={13} />}
          {error || (sandbox ? 'Testovací platba přes Stripe' : 'Bezpečná platba kartou přes Stripe')}
        </p>
        <button className={primary} disabled={busy || !!error} onClick={() => pay(base, percent, share)}>
          <CreditCard size={20} />
          {busy ? 'Připravuji platbu…' : (share ? 'Zaplatit ' : 'Objednat a zaplatit ') + money(base + tip)}
        </button>
      </Dock>
    </>
  );
}

export function BillPayment({
  bill,
  pay,
  sandbox,
  busy,
  available,
}: {
  bill: TableBill;
  pay: Pay;
  sandbox: boolean;
  busy: boolean;
  available: boolean;
}) {
  const [mode, setMode] = useState(0);
  const [selected, pick] = useState<string[]>([]);
  const [amount, write] = useState('');
  const value = /^\d{1,7}([.,]\d{0,2})?$/.test(amount)
    ? Math.round(Number(amount.replace(',', '.')) * 100)
    : 0;
  const base =
    mode === 0
      ? bill.amountCents
      : mode === 1
        ? bill.items.reduce((n, item) => n + (selected.includes(item.id) ? item.amountCents : 0), 0)
        : value;
  const left = bill.amountCents - base;
  const share: PaymentShare = {
    billId: bill.id,
    revision: bill.revision,
    ...(mode === 1 ? { selected } : mode === 2 ? { amountCents: base } : {}),
  };
  const problem = !base
    ? mode === 1
      ? 'Vyberte položky, které chcete zaplatit.'
      : 'Zadejte částku v Kč.'
    : left < 0
      ? 'Částka je vyšší než zbývající účet.'
      : left > 0 && left < minimum
        ? 'Ponechte alespoň 15 Kč, nebo zaplaťte vše.'
        : '';
  const list = (
    <div className="divide-y divide-gray-100 dark:divide-gray-800">
      {bill.items.map((item) => {
        const checked = selected.includes(item.id);
        return (
          <label
            key={item.id}
            className={'flex items-center gap-3 py-3 text-sm ' + (mode === 1 ? 'cursor-pointer' : '')}
          >
            {mode === 1 && (
              <>
                <input
                  type="checkbox"
                  className="peer sr-only"
                  checked={checked}
                  onChange={() =>
                    pick(checked ? selected.filter((i) => i !== item.id) : [...selected, item.id])
                  }
                />
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg border border-gray-300 text-transparent peer-checked:border-brand-700 peer-checked:bg-brand-700 peer-checked:text-white peer-focus-visible:ring-2">
                  <Check size={16} />
                </span>
              </>
            )}
            <span className="min-w-0 flex-1 font-medium">
              {item.name}
              {item.extras.length > 0 && (
                <span className={'block font-normal ' + subtle}>{item.extras.join(', ')}</span>
              )}
            </span>
            <b>{money(item.amountCents)}</b>
          </label>
        );
      })}
    </div>
  );
  const canPay = available && !bill.busy && bill.amountCents >= minimum;
  return (
    <>
      <section className={card + ' p-4'}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-semibold">Zbývá zaplatit</h2>
          <strong className="text-xl tabular-nums">{money(bill.amountCents)}</strong>
        </div>
        {canPay && (
          <div className={tabs}>
            {['Celý účet', 'Položky', 'Částka'].map((title, i) => (
              <button className={tab} key={i} aria-pressed={mode === i} onClick={() => setMode(i)}>
                {title}
              </button>
            ))}
          </div>
        )}
        {mode === 2 && (
          <div className="mt-4">
            <label className="block text-sm font-semibold">
              Kolik zaplatíte v Kč?
              <input
                inputMode="decimal"
                value={amount}
                placeholder="0,00"
                className="mt-2 w-full rounded-xl border border-gray-300 bg-transparent p-3 text-xl dark:border-gray-700"
                onChange={(e) => write(e.target.value)}
              />
            </label>
            <div className="mt-3 text-sm">
              Rozdělit rovným dílem
              <div className="mt-2 grid grid-cols-4 gap-1.5">
                {[2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    className={'rounded-xl bg-brand-50 font-semibold dark:bg-brand-900/40 ' + brand}
                    aria-label={'Podíl pro 1 z ' + n}
                    onClick={() =>
                      write((Math.round(bill.amountCents / n) / 100).toString().replace('.', ','))
                    }
                  >
                    {n} os.
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        {mode === 1 ? (
          list
        ) : (
          <details className="group" open={mode === 0}>
            <summary
              className={
                'mt-3 flex min-h-11 cursor-pointer list-none items-center justify-between [&::-webkit-details-marker]:hidden ' +
                subtle
              }
            >
              Položky na účtu ({bill.items.length}){' '}
              <ChevronDown className="inline group-open:rotate-180" size={16} />
            </summary>
            {list}
          </details>
        )}
        {mode !== 0 && left >= 0 && <p className={'mt-2 ' + subtle}>Po vaší platbě zbude {money(left)}.</p>}
        {!canPay && (
          <p role="status" className={'mt-2 font-medium ' + brand}>
            {bill.busy
              ? 'Právě probíhá jiná platba. Po dokončení se účet obnoví.'
              : available
                ? 'Účet pod 15 Kč zaplaťte u obsluhy.'
                : 'Zaplaťte prosím u obsluhy.'}
          </p>
        )}
      </section>
      {canPay && (
        <Payment sandbox={sandbox} base={base} share={share} busy={busy} pay={pay} problem={problem} />
      )}
    </>
  );
}
