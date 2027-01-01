import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { MenuRules } from '@/lib/restaurant/menu';
import type { MenuItem } from '@/lib/restaurant/model';

export const card =
  'rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800';
export const input =
  'min-h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base focus:border-brand-500 focus:ring-1 focus:ring-brand-500 dark:border-gray-600 dark:bg-gray-700 sm:text-sm';
export const muted = 'text-sm font-normal text-gray-500 dark:text-gray-400';
export const action =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium disabled:opacity-40';
export const primary = action + ' bg-brand-600 text-white hover:bg-brand-700';
export const secondary =
  action +
  ' border border-gray-200 bg-white hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:hover:bg-gray-700';
export const link =
  action + ' text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-900/30';
export const check = 'h-5 w-5 shrink-0 accent-brand-600';
export const money = (price: number) => price.toLocaleString('cs-CZ') + ' Kč';
export const toggle = <T,>(values: T[], v: T) =>
  values.includes(v) ? values.filter((x) => x !== v) : [...values, v];
export const normalize = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

export type Changes = {
  rules: MenuRules;
  categories?: Record<string, string>;
  product?: MenuItem;
};
export type EditorProps = {
  rules: MenuRules;
  menu: MenuItem[];
  save: (changes: Changes) => Promise<void>;
  close: () => void;
};

export function Dialog({
  title,
  children,
  close,
  submit,
  label = 'Uložit změny',
  extra,
  invalid,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  submit: () => Promise<void>;
  label?: string;
  extra?: ReactNode;
  invalid?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="!m-auto max-h-[94dvh] w-[min(96vw,640px)] max-w-none rounded-2xl bg-white text-gray-900 shadow-xl backdrop:bg-gray-950/50 dark:bg-gray-800 dark:text-white"
    >
      <form
        className="flex max-h-[94dvh] flex-col"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || invalid) return;
          setBusy(true);
          setError('');
          try {
            await submit();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Změny se nepodařilo uložit.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <header className="flex items-center justify-between gap-2 border-b px-5 py-2 dark:border-gray-700">
          <h2 className="truncate text-lg font-semibold">{title}</h2>
          <button className={action} aria-label="Zavřít" type="button" disabled={busy} onClick={close}>
            <X size={20} />
          </button>
        </header>
        <div className="overflow-y-auto overscroll-contain p-4 sm:p-5" onChange={() => setError('')}>
          <fieldset className="min-w-0 space-y-5 text-sm" disabled={busy}>
            {children}
          </fieldset>
        </div>
        <footer className="shrink-0 border-t p-3 dark:border-gray-700">
          {(invalid || error) && (
            <p role="alert" className="mb-2 px-2 text-sm text-red-600 dark:text-red-300">
              {invalid || error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {extra && <div className="mr-auto">{extra}</div>}
            <button type="button" className={secondary} disabled={busy} onClick={close}>
              Zrušit
            </button>
            <button className={primary} disabled={busy || !!invalid}>
              {busy ? 'Ukládám…' : label}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}

export function Arrows<T>({
  list,
  index,
  name,
  update,
}: {
  list: T[];
  index: number;
  name: string;
  update: (list: T[]) => void;
}) {
  return (
    <div className="flex shrink-0">
      {[-1, 1].map((delta) => {
        const target = index + delta;
        const Icon = delta < 0 ? ArrowUp : ArrowDown;
        return (
          <button
            type="button"
            className={action + ' !px-2 hover:bg-gray-100 dark:hover:bg-gray-700'}
            key={delta}
            disabled={target < 0 || target >= list.length}
            aria-label={name + (delta < 0 ? ' výš' : ' níž')}
            onClick={() => {
              const next = list.slice();
              [next[index], next[target]] = [next[target], next[index]];
              update(next);
            }}
          >
            <Icon size={17} />
          </button>
        );
      })}
    </div>
  );
}
