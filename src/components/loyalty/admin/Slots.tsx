'use client';

import React, { useState } from 'react';
import type { Effect, Slot } from '@/lib/loyalty/config';
import { describeSlot, slotLabel } from '@/lib/loyalty/engine';
import { Btn, mutedClass } from './ui';

export const effect = (p: Partial<Effect> = {}): Effect => ({ type: 'percent', value: 100, productId: null, productName: '', maxValue: null, ...p });
export const slot = (at: number, value: number): Slot => ({ at, name: '', effect: effect({ value }) });

/**
 * Kartička k naklikání: klepnutím na políčko se na něj dá sleva. Stejná kartička slouží razítkům
 * i pravidlům podle počtu nákupů. `keepLast` = poslední políčko slevu mít musí.
 */
export function SlotsEditor({ goal, slots, items, onChange, keepLast, children }: { goal: number; slots: Slot[]; items: boolean; onChange: (s: Slot[]) => void; keepLast?: boolean; /** Úprava slevy na vybraném políčku */ children: (value: Effect, set: (e: Effect) => void) => React.ReactNode }) {
  const [at, setAt] = useState<number | null>(null);
  const sel = slots.find((s) => s.at === at && s.at <= goal) ?? null;
  const put = (s: Slot) => onChange([...slots.filter((x) => x.at !== s.at), s].sort((a, b) => a.at - b.at));
  const pick = (n: number) => { if (at === n) return setAt(null); setAt(n); if (!slots.some((s) => s.at === n)) put(slot(n, n === goal ? 100 : 50)); };
  return (
    <div className="w-full">
      <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 max-w-[17rem] sm:max-w-[34rem]" role="group" aria-label="Políčka kartičky">
        {Array.from({ length: goal }, (_, i) => {
          const n = i + 1;
          const s = slots.find((x) => x.at === n);
          return (
            <button key={n} type="button" onClick={() => pick(n)} aria-pressed={at === n} aria-label={s ? describeSlot(s, items) : `${n}. políčko, bez slevy`}
              className={`aspect-square min-h-[44px] rounded-full grid place-items-center text-xs tabular-nums leading-none ${s ? 'bg-brand-600 text-white font-semibold' : 'border-2 border-dashed border-gray-400 dark:border-gray-500 text-gray-600 dark:text-gray-400 hover:border-brand-600'} ${at === n ? 'ring-2 ring-offset-2 ring-brand-600 dark:ring-offset-gray-800' : ''}`}>{s ? slotLabel(s.effect) : n}</button>
          );
        })}
      </div>
      {sel ? (
        <div className="mt-4 pl-4 border-l-2 border-brand-600 space-y-3">
          <p className="text-sm font-semibold">{describeSlot(sel, items)}</p>
          {children(sel.effect, (e) => put({ ...sel, effect: e }))}
          {keepLast && sel.at === goal ? null : <Btn tone="danger" onClick={() => { onChange(slots.filter((s) => s.at !== sel.at)); setAt(null); }}>Bez slevy</Btn>}
        </div>
      ) : <p className={`${mutedClass} mt-3`}>Klepněte na políčko a nastavte, co na něm zákazník dostane. Po {goal}. začne karta znovu.</p>}
    </div>
  );
}
