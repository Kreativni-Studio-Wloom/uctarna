'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Package, ScanBarcode } from 'lucide-react';
import { VAT_RATES, VAT_RATE_LABELS, type VatRate } from '@/lib/vat';
import { cleanBarcode, validateProductBarcode } from '@/lib/ean';
import { loadBarcodeScanner } from './scanner/lazy';
import { unlockScanAudio } from './scanner/feedback';

const BarcodeScanner = dynamic(loadBarcodeScanner, { ssr: false });

interface AddProductModalProps {
  onClose: () => void;
  onAdd: (name: string, price: number, cost?: number, vatRate?: VatRate, ean?: string) => void;
  title?: string;
  submitLabel?: string;
  costRequired?: boolean;
  restaurant?: boolean;
  allowZero?: boolean;
  /** Zobrazí pole nákupních cen (skryto pro zaměstnance bez `reportsProfit`). */
  showCost?: boolean;
  /** Prodejna je plátce DPH: zobrazí výběr sazby (předvyplněná výchozí sazba prodejny). */
  defaultVatRate?: VatRate | null;
  /** Zobrazí volitelné pole EAN (s načtením kamerou). */
  showEan?: boolean;
  /** Vrátí název produktu, který už kód používá, jinak null. */
  eanOwner?: (ean: string) => string | null;
}

export const AddProductModal: React.FC<AddProductModalProps> = ({
  onClose,
  onAdd,
  title = 'Nový produkt',
  submitLabel = 'Vytvořit produkt',
  costRequired = false,
  restaurant = false,
  allowZero = false,
  showCost = true,
  defaultVatRate = null,
  showEan = false,
  eanOwner,
}) => {
  const showVat = defaultVatRate !== null;
  const effectiveCostRequired = showCost && costRequired;
  const [vatRate, setVatRate] = useState<VatRate>(defaultVatRate ?? 21);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('');
  const [loading, setLoading] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [ean, setEan] = useState('');
  const [eanError, setEanError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !price.trim()) return;

    const priceNumber = parseFloat(price);
    if (!Number.isFinite(priceNumber) || priceNumber < 0 || (!allowZero && priceNumber === 0)) return;

    if (effectiveCostRequired && !cost.trim()) return;

    const costNumber = showCost ? (cost.trim() ? parseFloat(cost) : 0) : undefined;
    if (showCost && (costNumber === undefined || isNaN(costNumber) || costNumber < 0)) return;

    let eanValue = '';
    if (showEan) {
      const check = validateProductBarcode(ean);
      if (!check.ok) {
        setEanError(check.error);
        return;
      }
      const owner = check.value ? eanOwner?.(check.value) : null;
      if (owner) {
        setEanError(`Tento kód už má produkt „${owner}“.`);
        return;
      }
      eanValue = check.value;
    }

    setSaveError(false);
    setLoading(true);
    try {
      await onAdd(name.trim(), priceNumber, costNumber, showVat ? vatRate : undefined, eanValue || undefined);
    } catch (error) {
      if (!restaurant) throw error;
      setSaveError(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        key="add-product"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.9, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.9, y: 20 }}
          transition={{ type: 'spring', damping: 25, stiffness: 300 }}
          className={`bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-md ${restaurant ? 'max-h-[94dvh] overflow-y-auto' : 'overflow-hidden'}`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="bg-gradient-to-r from-brand-500 to-brand-700 px-6 py-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center">
                <Package className="h-6 w-6 text-white mr-3" />
                <h2 className="text-xl font-semibold text-white">
                  {title}
                </h2>
              </div>
              <button
                onClick={onClose}
                className="w-8 h-8 flex items-center justify-center text-white hover:text-gray-200 transition-colors rounded-lg hover:bg-white hover:bg-opacity-20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Content */}
          <div className="p-6">
            <form onSubmit={handleSubmit} className="space-y-6">
              <div>
                <label htmlFor="productName" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Název produktu
                </label>
                <input
                  id="productName"
                  maxLength={restaurant ? 200 : undefined}
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white transition-all duration-200"
                  placeholder="Zadejte název produktu"
                  autoFocus
                />
              </div>

              <div>
                <label htmlFor="productPrice" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {showVat ? 'Cena vč. DPH (Kč)' : 'Cena (Kč)'}
                </label>
                <input
                  id="productPrice"
                  type="number"
                  step="0.01"
                  min={restaurant && !allowZero ? 0.01 : 0}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  required
                  className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white transition-all duration-200"
                  placeholder="0.00"
                />
                {allowZero && <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Pro doplněk v ceně zadejte 0 Kč.</p>}
              </div>

              {showVat && (
                <div>
                  <label htmlFor="productVatRate" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Sazba DPH
                  </label>
                  <select
                    id="productVatRate"
                    value={vatRate}
                    onChange={(e) => setVatRate(Number(e.target.value) as VatRate)}
                    className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                  >
                    {VAT_RATES.map((rate) => (
                      <option key={rate} value={rate}>
                        {VAT_RATE_LABELS[rate]}
                      </option>
                    ))}
                  </select>
                  {(() => {
                    const p = parseFloat(price);
                    if (!Number.isFinite(p) || p <= 0 || vatRate === 0) return null;
                    const vat = Math.round((p * 100 * vatRate) / (100 + vatRate)) / 100;
                    return (
                      <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
                        Bez DPH {(p - vat).toFixed(2).replace('.', ',')} Kč · DPH {vat.toFixed(2).replace('.', ',')} Kč
                      </p>
                    );
                  })()}
                </div>
              )}

              {showCost && (
                <div>
                  <label htmlFor="productCost" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {showVat ? 'Náklady bez DPH (Kč)' : 'Náklady (Kč)'}{!effectiveCostRequired && <span className="text-gray-500 text-sm"> (nepovinné)</span>}
                  </label>
                  <input
                    id="productCost"
                    type="number"
                    step="0.01"
                    min="0"
                    value={cost}
                    onChange={(e) => setCost(e.target.value)}
                    required={effectiveCostRequired}
                    className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white transition-all duration-200"
                    placeholder="0.00"
                  />
                </div>
              )}

              {showEan && (
                <div>
                  <label htmlFor="productEan" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    EAN / čárový kód <span className="text-gray-500 text-sm">(nepovinné)</span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="productEan"
                      type="text"
                      inputMode="numeric"
                      value={ean}
                      onChange={(e) => {
                        setEan(e.target.value);
                        setEanError(null);
                      }}
                      className={`min-w-0 flex-1 px-4 py-3 border rounded-lg font-mono focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white transition-all duration-200 ${
                        eanError ? 'border-red-400 dark:border-red-500' : 'border-gray-300 dark:border-gray-600'
                      }`}
                      placeholder="např. 8594001021499"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        unlockScanAudio();
                        setScanning(true);
                      }}
                      onPointerEnter={() => void loadBarcodeScanner()}
                      className="px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-brand-600 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-900/20 transition-colors flex items-center gap-1.5 text-sm font-medium"
                      title="Načíst kamerou"
                    >
                      <ScanBarcode className="h-5 w-5" />
                      <span className="hidden sm:inline">Načíst</span>
                    </button>
                  </div>
                  {eanError && <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">{eanError}</p>}
                </div>
              )}

              {saveError && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  Položku se nepodařilo vytvořit. Zkontrolujte připojení a zkuste to znovu.
                </p>
              )}
              <div className="flex space-x-3 pt-4">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  onClick={onClose}
                  className="flex-1 px-4 py-3 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-500 focus:ring-offset-2 transition-all duration-200"
                >
                  Zrušit
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  type="submit"
                  disabled={loading || !name.trim() || !price.trim() || (effectiveCostRequired && !cost.trim())}
                  className="flex-1 bg-gradient-to-r from-brand-500 to-brand-700 text-white px-4 py-3 rounded-lg font-medium hover:from-brand-600 hover:to-brand-800 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200"
                >
                  {loading ? (
                    <div className="flex items-center justify-center">
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                      Vytvářím…
                    </div>
                  ) : (
                    submitLabel
                  )}
                </motion.button>
              </div>
            </form>
          </div>
        </motion.div>
      </motion.div>
      {scanning && (
        <BarcodeScanner
          key="ean-scanner"
          mode="single"
          title="Načíst EAN produktu"
          onClose={() => setScanning(false)}
          onCode={(code) => {
            setEan(cleanBarcode(code));
            setEanError(null);
            return { status: 'done' };
          }}
        />
      )}
    </AnimatePresence>
  );
};
