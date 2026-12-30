'use client';

import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { CreditCard, Delete, Plus, X } from 'lucide-react';
import {
  VAT_RATES,
  formatVatAmount,
  isVatPayer,
  storeDefaultVatRate,
  type VatRate,
} from '@/lib/vat';
import {
  QUICK_SALE_DEFAULT_NAME,
  QUICK_SALE_MAX_LABEL_LENGTH,
  applyKeypadKey,
  computeQuickSaleVatPreview,
  formatKeypadDisplay,
  formatPosCzk,
  parseQuickSaleAmount,
  type KeypadKey,
  type QuickSaleVatStore,
} from './quickSale';

interface QuickSaleKeypadProps {
  store: QuickSaleVatStore;
  isReturnMode: boolean;
  /** Počet položek už přidaných v košíku (zpřesní popisek přímého tlačítka platby). */
  cartItemCount?: number;
  /** Aktivní stav klávesnice pro odchyt fyzické klávesnice (vypne se, když je otevřený modál). */
  keyboardEnabled: boolean;
  onAdd: (payload: { amount: number; label: string; vatRate?: VatRate }) => void;
  onAddAndCheckout: (payload: { amount: number; label: string; vatRate?: VatRate }) => void;
}

const VAT_SHORT_LABELS: Record<VatRate, string> = {
  21: '21 %',
  12: '12 %',
  0: '0 %',
};

const VAT_HINTS: Record<VatRate, string> = {
  21: 'Základní',
  12: 'Snížená',
  0: 'Osvobozeno',
};

export const QuickSaleKeypad: React.FC<QuickSaleKeypadProps> = ({
  store,
  isReturnMode,
  cartItemCount = 0,
  keyboardEnabled,
  onAdd,
  onAddAndCheckout,
}) => {
  const vatPayer = isVatPayer(store);
  const storeDefaultVat = storeDefaultVatRate(store);

  const [rawInput, setRawInput] = useState('');
  const [label, setLabel] = useState('');
  const [selectedVatRate, setSelectedVatRate] = useState<VatRate>(storeDefaultVat);
  const [vatManuallyPicked, setVatManuallyPicked] = useState(false);

  // Pokud se nastavení prodejny doteprve načetlo a uživatel sazbu ještě ručně nezměnil, převezmi výchozí.
  useEffect(() => {
    if (!vatManuallyPicked) {
      setSelectedVatRate(storeDefaultVat);
    }
  }, [storeDefaultVat, vatManuallyPicked]);

  const parsedAmount = parseQuickSaleAmount(rawInput);
  const canSubmit = parsedAmount !== null;
  const displayValue = formatKeypadDisplay(rawInput);
  const vatPreview =
    vatPayer && parsedAmount !== null
      ? computeQuickSaleVatPreview(parsedAmount, selectedVatRate)
      : null;

  const resetEntry = () => {
    setRawInput('');
    setLabel('');
  };

  const handleKeyPress = (key: KeypadKey) => {
    setRawInput((prev) => applyKeypadKey(prev, key));
  };

  const handleAdd = () => {
    if (parsedAmount === null) return;
    onAdd({
      amount: parsedAmount,
      label: label.trim(),
      vatRate: vatPayer ? selectedVatRate : undefined,
    });
    resetEntry();
  };

  const handleAddAndCheckout = () => {
    if (parsedAmount === null) return;
    onAddAndCheckout({
      amount: parsedAmount,
      label: label.trim(),
      vatRate: vatPayer ? selectedVatRate : undefined,
    });
    resetEntry();
  };

  // Fyzická klávesnice / numerický blok (mimo textová pole).
  useEffect(() => {
    if (!keyboardEnabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        setRawInput((prev) => applyKeypadKey(prev, e.key as KeypadKey));
      } else if (e.key === ',' || e.key === '.') {
        e.preventDefault();
        setRawInput((prev) => applyKeypadKey(prev, ','));
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setRawInput((prev) => applyKeypadKey(prev, 'backspace'));
      } else if (e.key === 'Escape' || e.key === 'Delete') {
        e.preventDefault();
        setRawInput('');
      } else if (e.key === 'Enter') {
        const amount = parseQuickSaleAmount(rawInput);
        if (amount === null) return;
        e.preventDefault();
        onAdd({
          amount,
          label: label.trim(),
          vatRate: vatPayer ? selectedVatRate : undefined,
        });
        setRawInput('');
        setLabel('');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [keyboardEnabled, rawInput, label, vatPayer, selectedVatRate, onAdd]);

  const digitButtonClass =
    'h-14 sm:h-16 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xl sm:text-2xl font-semibold tabular-nums text-gray-900 dark:text-white shadow-sm hover:bg-gray-50 dark:hover:bg-gray-700/80 active:scale-[0.97] active:bg-gray-100 dark:active:bg-gray-700 transition-all select-none flex items-center justify-center touch-target';

  const utilButtonClass =
    'h-14 sm:h-16 rounded-xl bg-gray-100 dark:bg-gray-700/80 border border-gray-200 dark:border-gray-600 text-base sm:text-lg font-semibold text-gray-700 dark:text-gray-200 shadow-sm hover:bg-gray-200/80 dark:hover:bg-gray-600 active:scale-[0.97] transition-all select-none flex items-center justify-center touch-target';

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3 sm:p-4 lg:p-5 shadow-sm space-y-3 sm:space-y-4">
      {/* Displej částky */}
      <div
        className={`rounded-xl border px-4 py-3 sm:px-5 sm:py-4 transition-colors ${
          isReturnMode
            ? 'bg-red-50/70 dark:bg-red-900/15 border-red-200 dark:border-red-800'
            : 'bg-gray-50 dark:bg-gray-900/50 border-gray-200 dark:border-gray-700'
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-1">
          <span
            className={`text-xs font-semibold uppercase tracking-wide ${
              isReturnMode
                ? 'text-red-600 dark:text-red-400'
                : 'text-gray-500 dark:text-gray-400'
            }`}
          >
            {isReturnMode ? 'Rychlá vratka · volná částka' : 'Rychlý prodej · volná částka'}
          </span>
          {vatPayer && (
            <span className="text-xs font-medium text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-900/30 px-2 py-0.5 rounded-md">
              Cena vč. DPH {selectedVatRate} %
            </span>
          )}
        </div>

        <div
          className="flex items-baseline justify-end gap-2 min-h-[2.75rem] sm:min-h-[3.25rem]"
          aria-live="polite"
          aria-atomic="true"
        >
          <span
            className={`text-3xl sm:text-4xl font-bold tracking-tight tabular-nums break-all text-right ${
              rawInput === ''
                ? 'text-gray-400 dark:text-gray-500'
                : isReturnMode
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-gray-900 dark:text-white'
            }`}
          >
            {isReturnMode && parsedAmount !== null ? '−' : ''}
            {displayValue}
          </span>
          <span className="text-xl sm:text-2xl font-semibold text-gray-500 dark:text-gray-400 shrink-0">
            Kč
          </span>
        </div>

        {/* Živý rozpis DPH u plátce */}
        {vatPayer && (
          <div className="mt-1.5 min-h-[1.125rem] text-right text-xs text-gray-500 dark:text-gray-400 tabular-nums">
            {vatPreview ? (
              selectedVatRate === 0 ? (
                <span>Osvobozeno od DPH (0 %)</span>
              ) : (
                <span>
                  Základ {formatVatAmount(vatPreview.base)} Kč · DPH {selectedVatRate} % ={' '}
                  {formatVatAmount(vatPreview.vat)} Kč
                </span>
              )
            ) : (
              <span>Zadejte částku vč. DPH</span>
            )}
          </div>
        )}
      </div>

      {/* Výběr sazby DPH (jen pro plátce DPH) */}
      {vatPayer && (
        <div>
          <div
            role="radiogroup"
            aria-label="Sazba DPH pro rychlý prodej"
            className="grid grid-cols-3 gap-2"
          >
            {VAT_RATES.map((rate) => {
              const active = selectedVatRate === rate;
              return (
                <button
                  key={rate}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setSelectedVatRate(rate);
                    setVatManuallyPicked(true);
                  }}
                  className={`py-2 px-2.5 rounded-lg border text-center transition-all ${
                    active
                      ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-200 ring-1 ring-inset ring-brand-500/30'
                      : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600'
                  }`}
                >
                  <span className="block text-sm font-bold leading-tight">
                    {VAT_SHORT_LABELS[rate]}
                  </span>
                  <span className="block text-[11px] opacity-75 leading-tight mt-0.5">
                    {VAT_HINTS[rate]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Nepovinný popis položky */}
      <div className="relative">
        <input
          type="text"
          value={label}
          maxLength={QUICK_SALE_MAX_LABEL_LENGTH}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit) {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder={`Popis položky (výchozí: ${QUICK_SALE_DEFAULT_NAME})`}
          aria-label="Popis položky rychlého prodeje"
          className="w-full pl-3.5 pr-9 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-gray-500"
        />
        {label && (
          <button
            type="button"
            onClick={() => setLabel('')}
            aria-label="Vymazat popis"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-600 flex items-center justify-center"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Číselná klávesnice 4×4 */}
      <div className="grid grid-cols-4 gap-2 sm:gap-2.5">
        {/* Řádek 1 */}
        <button type="button" onClick={() => handleKeyPress('7')} className={digitButtonClass}>
          7
        </button>
        <button type="button" onClick={() => handleKeyPress('8')} className={digitButtonClass}>
          8
        </button>
        <button type="button" onClick={() => handleKeyPress('9')} className={digitButtonClass}>
          9
        </button>
        <button
          type="button"
          onClick={() => handleKeyPress('backspace')}
          aria-label="Smazat poslední znak"
          title="Smazat poslední znak"
          className={utilButtonClass}
        >
          <Delete className="h-5 w-5 sm:h-6 sm:w-6" />
        </button>

        {/* Řádek 2 */}
        <button type="button" onClick={() => handleKeyPress('4')} className={digitButtonClass}>
          4
        </button>
        <button type="button" onClick={() => handleKeyPress('5')} className={digitButtonClass}>
          5
        </button>
        <button type="button" onClick={() => handleKeyPress('6')} className={digitButtonClass}>
          6
        </button>
        <button
          type="button"
          onClick={() => handleKeyPress('clear')}
          aria-label="Vymazat částku"
          title="Vymazat částku"
          className={`${utilButtonClass} text-rose-600 dark:text-rose-400`}
        >
          C
        </button>

        {/* Řádek 3 */}
        <button type="button" onClick={() => handleKeyPress('1')} className={digitButtonClass}>
          1
        </button>
        <button type="button" onClick={() => handleKeyPress('2')} className={digitButtonClass}>
          2
        </button>
        <button type="button" onClick={() => handleKeyPress('3')} className={digitButtonClass}>
          3
        </button>
        <button
          type="button"
          onClick={handleAdd}
          disabled={!canSubmit}
          aria-label={isReturnMode ? 'Přidat vratku do košíku' : 'Přidat částku do košíku'}
          className={`row-span-2 rounded-xl border font-semibold shadow-sm transition-all select-none flex flex-col items-center justify-center gap-1 px-1 active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100 ${
            isReturnMode
              ? 'bg-red-600 hover:bg-red-700 border-red-600 text-white'
              : 'bg-brand-50 dark:bg-brand-900/30 hover:bg-brand-100 dark:hover:bg-brand-900/50 border-brand-300 dark:border-brand-700 text-brand-700 dark:text-brand-200'
          }`}
        >
          <Plus className="h-6 w-6 sm:h-7 sm:w-7" />
          <span className="text-xs sm:text-sm leading-none">
            {isReturnMode ? 'Vratka' : 'Přidat'}
          </span>
        </button>

        {/* Řádek 4 */}
        <button type="button" onClick={() => handleKeyPress('0')} className={digitButtonClass}>
          0
        </button>
        <button
          type="button"
          onClick={() => handleKeyPress('00')}
          className={`${digitButtonClass} text-lg sm:text-xl`}
        >
          00
        </button>
        <button
          type="button"
          onClick={() => handleKeyPress(',')}
          aria-label="Desetinná čárka"
          className={digitButtonClass}
        >
          ,
        </button>
      </div>

      {/* Přímé zaplacení jedním klepnutím */}
      <motion.button
        whileHover={canSubmit ? { scale: 1.01 } : undefined}
        whileTap={canSubmit ? { scale: 0.99 } : undefined}
        type="button"
        onClick={handleAddAndCheckout}
        disabled={!canSubmit}
        className={`w-full py-3 px-4 rounded-xl font-medium text-sm sm:text-base transition-all duration-200 flex items-center justify-center gap-2 shadow-sm disabled:opacity-45 disabled:cursor-not-allowed ${
          isReturnMode
            ? 'bg-red-600 hover:bg-red-700 text-white'
            : 'bg-gradient-to-r from-brand-500 to-brand-700 hover:from-brand-600 hover:to-brand-800 text-white shadow-brand-lg'
        }`}
      >
        <CreditCard className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
        <span className="truncate">
          {parsedAmount !== null
            ? isReturnMode
              ? cartItemCount > 0
                ? `Přidat vratku ${formatPosCzk(parsedAmount)} a vyplatit`
                : `Přidat vratku a vyplatit ${formatPosCzk(parsedAmount)}`
              : cartItemCount > 0
                ? `Přidat ${formatPosCzk(parsedAmount)} a zaplatit košík`
                : `Přidat a zaplatit ${formatPosCzk(parsedAmount)}`
            : isReturnMode
              ? 'Přidat vratku a vyplatit'
              : cartItemCount > 0
                ? 'Přidat a zaplatit košík'
                : 'Přidat a zaplatit'}
        </span>
      </motion.button>
    </div>
  );
};
