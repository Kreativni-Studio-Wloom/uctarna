'use client';

import React from 'react';
import Link from 'next/link';
import { Store } from '@/types';
import { Store as StoreIcon, UtensilsCrossed, ChefHat, ChevronRight, Copy } from 'lucide-react';
import { getBrandGradientStyle, resolveBrandColor } from '@/lib/colorScheme';
import { STORE_TYPE_LABELS, normalizeStoreType } from '@/lib/employees/permissions';
import { rememberStorePreview } from '@/lib/storePreview';

interface StoreCardProps {
  store: Store;
  onDuplicate?: (store: Store) => void;
}

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' }).format(date);

export const StoreCard: React.FC<StoreCardProps> = ({ store, onDuplicate }) => {
  const brand = resolveBrandColor(store);
  const storeType = normalizeStoreType(store.type);
  const Icon = storeType === 'restaurant' ? ChefHat : storeType === 'bistro' ? UtensilsCrossed : StoreIcon;

  // Náhled pro okamžitou hlavičku na stránce prodejny (viz loading.tsx)
  const remember = () => rememberStorePreview(store.id, store);

  return (
    <div className="group relative">
      <Link
        href={`/store/${store.id}`}
        prefetch
        onClick={remember}
        onPointerDown={remember}
        className="flex items-center gap-4 p-5 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm hover:shadow-md hover:border-gray-300 dark:hover:border-gray-600 active:scale-[0.99] transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900"
      >
        <div
          className="w-12 h-12 shrink-0 rounded-lg flex items-center justify-center"
          style={getBrandGradientStyle(brand.hue, brand.shade)}
        >
          <Icon className="h-6 w-6 text-white" aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white truncate">{store.name}</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {STORE_TYPE_LABELS[storeType]}
            <span aria-hidden="true"> · </span>
            založeno {formatDate(store.createdAt)}
          </p>
        </div>
        <ChevronRight
          className={`h-5 w-5 shrink-0 text-gray-300 dark:text-gray-600 group-hover:text-gray-500 dark:group-hover:text-gray-400 group-hover:translate-x-0.5 transition-all ${onDuplicate ? 'mr-10' : ''}`}
          aria-hidden="true"
        />
      </Link>

      {onDuplicate && (
        <button
          type="button"
          onClick={() => onDuplicate(store)}
          className="absolute top-1/2 -translate-y-1/2 right-3 w-9 h-9 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:text-gray-500 dark:hover:text-gray-200 dark:hover:bg-gray-700 transition-colors flex items-center justify-center [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          title="Duplikovat prodejnu"
          aria-label={`Duplikovat prodejnu ${store.name}`}
        >
          <Copy className="h-4 w-4" />
        </button>
      )}
    </div>
  );
};
