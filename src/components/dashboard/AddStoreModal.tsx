'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Store as StoreIcon, UtensilsCrossed, ChefHat } from 'lucide-react';
import type { StoreType } from '@/types';

export const STORE_TYPES = [
  { id: 'prodejna' as const, label: 'Prodejna', hint: 'Pokladna a doklady', icon: StoreIcon },
  { id: 'bistro' as const, label: 'Bistro', hint: 'Výdej objednávek a jméno zákazníka', icon: UtensilsCrossed },
  { id: 'restaurant' as const, label: 'Restaurace', hint: 'Stoly, obsluha, kuchyně, bar a QR menu', icon: ChefHat },
];

interface AddStoreModalProps {
  onClose: () => void;
  onAdd: (storeName: string, type: StoreType) => void;
}

export const AddStoreModal: React.FC<AddStoreModalProps> = ({ onClose, onAdd }) => {
  const [storeName, setStoreName] = useState('');
  const [type, setType] = useState<StoreType>('prodejna');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeName.trim()) return;

    setLoading(true);
    try {
      await onAdd(storeName.trim(), type);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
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
          className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-6 pt-5">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Nová prodejna</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Zavřít"
              className="w-9 h-9 -mr-2 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:text-gray-200 dark:hover:bg-gray-700 transition-colors flex items-center justify-center"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Content */}
          <div className="p-6">
            <form onSubmit={handleSubmit} className="space-y-6">
              <div>
                <label htmlFor="storeName" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Název prodejny
                </label>
                <input
                  id="storeName"
                  type="text"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  required
                  className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white transition-all duration-200"
                  placeholder="Např. Stánek na náměstí"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Typ
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {STORE_TYPES.map(({ id, label, hint, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setType(id)}
                      aria-pressed={type === id}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        type === id
                          ? 'border-brand-600 bg-brand-50 dark:bg-brand-900/20 ring-1 ring-brand-600'
                          : 'border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700'
                      }`}
                    >
                      <Icon className={`h-5 w-5 mb-2 ${type === id ? 'text-brand-600 dark:text-brand-400' : 'text-gray-400'}`} aria-hidden="true" />
                      <div className={`text-sm font-medium ${type === id ? 'text-brand-700 dark:text-brand-300' : 'text-gray-900 dark:text-white'}`}>{label}</div>
                      <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{hint}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 px-4 py-3 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-500 focus:ring-offset-2 transition-all duration-200"
                >
                  Zrušit
                </button>
                <button
                  type="submit"
                  disabled={loading || !storeName.trim()}
                  className="flex-1 bg-brand-600 text-white px-4 py-3 rounded-lg font-medium hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200"
                >
                  {loading ? (
                    <div className="flex items-center justify-center">
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                      Vytvářím…
                    </div>
                  ) : (
                    'Vytvořit prodejnu'
                  )}
                </button>
              </div>
            </form>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
