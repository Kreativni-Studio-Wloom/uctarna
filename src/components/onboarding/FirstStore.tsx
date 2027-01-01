'use client';

import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { STORE_TYPES } from '@/components/dashboard/AddStoreModal';
import type { StoreType } from '@/types';
import { ShopSign } from './scenes';
import css from './onboarding.module.css';

interface FirstStoreProps {
  busy: boolean;
  onCreate: (name: string, type: StoreType, withTour: boolean) => void;
}

/** Uvítání nového účtu: jméno první prodejny se rovnou píše na ceduli. */
export function FirstStore({ busy, onCreate }: FirstStoreProps) {
  const [name, setName] = useState('');
  const [type, setType] = useState<StoreType>('prodejna');
  const trimmed = name.trim();

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: 'easeOut' }}
      aria-labelledby="prvni-prodejna"
      className="mx-auto grid max-w-4xl overflow-hidden rounded-3xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-800 md:grid-cols-[1fr_1.15fr]"
    >
      <div className={`${css.plum} flex flex-col justify-center px-6 pb-8 pt-0 md:px-8 md:py-10`}>
        <ShopSign name={trimmed || 'Vaše prodejna'} storeType={type} />
      </div>

      <form
        className="p-6 sm:p-8"
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed && !busy) onCreate(trimmed, type, true);
        }}
      >
        <h2 id="prvni-prodejna" className={`${css.title} text-[28px] text-gray-900 dark:text-white sm:text-[32px]`}>
          Pojďme otevřít první prodejnu
        </h2>
        <p className="mt-3 text-[15px] leading-relaxed text-gray-600 dark:text-gray-300">
          Pojmenujte ji a pokladna je hned připravená. Pak vám ukážeme, jak funguje.
        </p>

        <label htmlFor="prvni-prodejna-nazev" className="mb-1.5 mt-6 block text-sm font-medium text-gray-700 dark:text-gray-300">
          Název prodejny
        </label>
        <input
          id="prvni-prodejna-nazev"
          type="text"
          value={name}
          maxLength={60}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
          placeholder="Např. Na Rohu"
          className="w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-gray-900 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
        />

        <div role="radiogroup" aria-label="Typ prodejny" className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {STORE_TYPES.map(({ id, label, hint, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={type === id}
              onClick={() => setType(id)}
              className={`flex flex-col items-start justify-start rounded-xl border-2 p-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                type === id
                  ? 'border-brand-600 bg-brand-50 dark:bg-brand-900/20'
                  : 'border-gray-200 hover:border-gray-300 dark:border-gray-600 dark:hover:border-gray-500'
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> {label}
              </span>
              <span className="mt-1 text-xs leading-snug text-gray-600 dark:text-gray-400">{hint}</span>
            </button>
          ))}
        </div>

        <button type="submit" disabled={!trimmed || busy} className={`${css.primary} mt-6 flex w-full items-center justify-center gap-2 px-5 py-3`}>
          {busy ? 'Otevírám…' : <>Otevřít a ukázat pokladnu <ArrowRight className="h-4 w-4" aria-hidden="true" /></>}
        </button>
        <button
          type="button"
          disabled={!trimmed || busy}
          onClick={() => onCreate(trimmed, type, false)}
          className="mt-1 w-full rounded-xl px-4 text-sm font-medium text-gray-500 hover:text-gray-800 disabled:opacity-50 dark:text-gray-400 dark:hover:text-gray-100"
        >
          Otevřít bez průvodce
        </button>
      </form>
    </motion.section>
  );
}
