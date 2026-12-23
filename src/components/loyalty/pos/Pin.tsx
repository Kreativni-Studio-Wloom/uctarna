'use client';

import React from 'react';

export const fieldCls = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-base text-gray-900 placeholder:text-gray-400 focus:border-transparent focus:ring-2 focus:ring-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white sm:text-sm';
export const primaryCls = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50';
export const quietCls = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700';

/** PIN vedoucího. Zobrazí se, jen když ho prodejna má nastavený a server si o něj řekne. */
export function PinField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-sm text-gray-700 dark:text-gray-300">
      PIN vedoucího
      <input value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))} type="password" inputMode="numeric" autoComplete="off" autoFocus className={`${fieldCls} mt-1 tracking-[0.5em]`} />
    </label>
  );
}
