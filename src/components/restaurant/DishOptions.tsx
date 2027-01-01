'use client';
import { useEffect, useRef, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { allergenText, choiceError, type OptionGroup } from '@/lib/restaurant/menu';
import type { Draft, MenuItem } from '@/lib/restaurant/model';
type ChoiceItem = MenuItem & { info?: string; allergens?: number[] };
const step = 'grid h-10 w-10 place-items-center rounded-xl bg-gray-100 dark:bg-gray-800 disabled:opacity-40';
function description(item: ChoiceItem) {
  return (
    <>
      {item.info && <p className="text-sm">{item.info}</p>}
      {!!item.allergens?.length && (
        <p className="text-xs text-amber-800 dark:text-amber-200">
          Alergeny · {allergenText(item.allergens)}
        </p>
      )}
    </>
  );
}
export default function DishOptions({
  item,
  extras,
  groups,
  initial,
  confirm,
  close,
  preview = false,
  guest = false,
  maxQty = 1,
}: {
  item: ChoiceItem;
  extras: ChoiceItem[];
  groups?: OptionGroup[];
  initial?: Draft;
  confirm: (value: Draft, qty: number) => void;
  close: () => void;
  preview?: boolean;
  guest?: boolean;
  maxQty?: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const [ids, set] = useState(initial?.extras ?? []);
  const [note, write] = useState(initial?.note ?? '');
  const [qty, quantity] = useState(1);
  const choices =
    groups ??
    (extras.length ? [{ id: 'all', name: 'Doplňky', ids: extras.map((e) => e.id), min: 0, max: 15 }] : []);
  const invalid = ids.filter(
    (id) => !extras.some((e) => e.id === id) || !choices.some((g) => g.ids.includes(id)),
  );
  const error = choiceError(groups, ids);
  const total =
    (ids.reduce(
      (sum, id) => sum + Math.round((extras.find((e) => e.id === id)?.price ?? 0) * 100),
      Math.round(item.price * 100),
    ) *
      qty) /
    100;
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      aria-label={item.name}
      className="!m-auto w-[min(94vw,540px)] max-h-[92dvh] rounded-2xl bg-white text-gray-900 shadow-xl backdrop:bg-gray-950/50 dark:bg-gray-900 dark:text-gray-100"
    >
      <div className="flex max-h-[92dvh] flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-gray-200 px-5 py-3 dark:border-gray-700">
          <div>
            <h2 className="font-bold text-lg">
              {preview && 'Náhled · '}
              {item.name}
            </h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {item.price} Kč {initial && ' · Úprava jednoho kusu'}
            </p>
          </div>
          <button className={step} onClick={close} aria-label="Zavřít">
            <X size={18} />
          </button>
        </header>
        <div className="space-y-4 overflow-auto p-5">
          {description(item)}
          {!!invalid.length && (
            <button className="text-red-600" onClick={() => set(ids.filter((id) => !invalid.includes(id)))}>
              Odebrat nedostupné doplňky
            </button>
          )}
          {choices.map((g) => {
            const count = ids.filter((id) => g.ids.includes(id)).length;
            const options = extras.filter((e) => g.ids.includes(e.id));
            return (
              <section key={g.id}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-semibold">{g.name}</h3>
                  <span className="text-xs text-gray-600 dark:text-gray-300">
                    {g.min ? 'Povinné · min. ' + g.min : 'Volitelné'} · {count}/{g.max}
                  </span>
                </div>
                {!options.length && <p className="text-sm">Žádná dostupná volba</p>}
                {options.map((e) => {
                  const n = ids.filter((id) => id === e.id).length;
                  const full =
                    (g.max !== 1 && count >= g.max) ||
                    (ids.length >= 15 && !(g.max === 1 && count)) ||
                    (guest && n >= 5);
                  const add = () =>
                    set(g.max === 1 ? [...ids.filter((id) => !g.ids.includes(id)), e.id] : [...ids, e.id]);
                  const remove = () => set(ids.filter((_, i) => i !== ids.indexOf(e.id)));
                  return (
                    <div
                      key={e.id}
                      className={
                        'mb-1.5 flex items-center gap-2 rounded-xl border p-2 ' +
                        (n
                          ? 'border-brand-500 bg-brand-50 dark:bg-brand-400/10'
                          : 'border-gray-200 dark:border-gray-700')
                      }
                    >
                      <button
                        className="min-h-10 flex-1 text-left text-sm"
                        disabled={!n && full}
                        onClick={n ? remove : add}
                      >
                        <span className="font-medium">{e.name}</span> ·{' '}
                        {e.price ? '+' + e.price + ' Kč' : 'v ceně'}
                        {description(e)}
                      </button>
                      {g.max === 1 ? (
                        <input
                          type="checkbox"
                          className="mr-3 h-5 w-5 accent-brand-600"
                          disabled={!n && full}
                          checked={!!n}
                          aria-label={e.name}
                          onChange={n ? remove : add}
                        />
                      ) : (
                        <>
                          <button
                            className={step}
                            disabled={!n}
                            onClick={remove}
                            aria-label={'Ubrat ' + e.name}
                          >
                            <Minus size={16} />
                          </button>
                          <span>{n}</span>
                          <button
                            className={step}
                            disabled={full}
                            onClick={add}
                            aria-label={'Přidat ' + e.name}
                          >
                            <Plus size={16} />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </section>
            );
          })}
          <div>
            <label className="block font-medium text-sm">
              Poznámka pro přípravu
              <textarea
                className="mt-2 w-full rounded-xl border border-gray-200 p-3 dark:border-gray-700 dark:bg-gray-800"
                maxLength={guest ? 160 : 200}
                placeholder="Např. bez cibule, omáčku zvlášť…"
                value={note}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            {guest && <p className="mt-1 text-xs">Neuvádějte osobní ani zdravotní údaje. Alergie předem proberte s obsluhou.</p>}
            {!guest && (
              <div className="flex flex-wrap gap-1">
                {['Bez cibule', 'Zvlášť', 'Bez ledu', 'Dobře propéct', 'Pozor, alergie – '].map((text) => (
                  <button
                    key={text}
                    className="rounded-lg bg-gray-100 p-2 text-xs dark:bg-gray-800"
                    onClick={() => write([note, text].filter(Boolean).join(', ').slice(0, 200))}
                  >
                    {text}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <footer className="space-y-2 border-t border-gray-200 p-4 dark:border-gray-700">
          {error && (
            <p role="status" className="text-sm text-amber-800 dark:text-amber-200">
              {error}
            </p>
          )}
          <div className="flex items-center gap-2">
            {maxQty > 1 && (
              <>
                <button
                  className={step}
                  disabled={qty <= 1}
                  onClick={() => quantity(qty - 1)}
                  aria-label="Ubrat porci"
                >
                  <Minus size={16} />
                </button>
                {qty}
                <button
                  className={step}
                  disabled={qty >= maxQty}
                  onClick={() => quantity(qty + 1)}
                  aria-label="Přidat porci"
                >
                  <Plus size={16} />
                </button>
              </>
            )}
            <button
              className="flex-1 rounded-xl bg-brand-600 py-3 text-sm font-semibold text-white disabled:opacity-40"
              disabled={!preview && (!!error || !!invalid.length)}
              onClick={() => confirm({ product: item.id, extras: ids, note: note.trim() }, qty)}
            >
              {preview ? 'Zavřít náhled' : initial ? 'Uložit' : 'Přidat'} · {total.toLocaleString('cs-CZ')} Kč
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
