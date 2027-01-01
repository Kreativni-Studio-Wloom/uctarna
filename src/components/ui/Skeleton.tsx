'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, Store as StoreIcon, UtensilsCrossed, ChefHat } from 'lucide-react';
import { applyStoreBrandColor } from '@/lib/colorScheme';
import { STORE_TYPE_LABELS, normalizeStoreType } from '@/lib/employees/permissions';
import { getStorePreview } from '@/lib/storePreview';

/**
 * Skeletony pro načítání stránek a pohledů.
 * Napodobují skutečné rozvržení, aby po načtení obsah „neposkočil“.
 */

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse motion-reduce:animate-none rounded-md bg-gray-200/80 dark:bg-gray-700/60 ${className}`}
    />
  );
}

/** Obal s aria stavem – čtečky oznámí načítání jen jednou. */
function Loading({ label, className = '', children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

const noopSubscribe = () => () => {};

const card = 'bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700';

/** Nadpis pohledu + akční tlačítko vpravo. */
function HeaderSkeleton({ action = true }: { action?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <Skeleton className="h-7 w-40" />
      {action && <Skeleton className="h-10 w-10 md:w-24 rounded-lg" />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Celé stránky                                                        */
/* ------------------------------------------------------------------ */

export function DashboardSkeleton() {
  return (
    <Loading label="Načítám prodejny" className="min-h-screen bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800">
      <div className="sticky top-0 z-50 bg-white dark:bg-gray-800 shadow-sm border-b border-gray-200 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Skeleton className="h-7 w-7 sm:h-8 sm:w-8 rounded-lg" />
            <Skeleton className="h-6 w-28" />
          </div>
          <Skeleton className="h-10 w-10 rounded-lg" />
        </div>
      </div>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8">
        <div className="flex justify-between items-end mb-6 gap-3">
          <div className="space-y-2">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-4 w-20" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-10 w-20 sm:w-36 rounded-lg" />
            <Skeleton className="h-10 w-10 rounded-lg" />
          </div>
        </div>
        <StoreGridSkeleton />
      </div>
    </Loading>
  );
}

export function StoreGridSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={`${card} shadow-sm p-5 flex items-center gap-4`}>
          <Skeleton className="w-12 h-12 rounded-lg shrink-0" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-3 w-40 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Kostra stránky prodejny (hlavička + navigace + obsah).
 * Pokud dashboard uložil náhled prodejny, ukáže rovnou její název a barvu.
 */
export function StoreShellSkeleton({ storeId, children }: { storeId?: string; children?: React.ReactNode }) {
  const params = useParams();
  const id = storeId ?? (typeof params?.id === 'string' ? params.id : undefined);
  // Na serveru náhled není (sessionStorage) – useSyncExternalStore zabrání hydration chybě
  // a při navigaci v prohlížeči ukáže název hned v prvním vykreslení.
  const preview = useSyncExternalStore(
    noopSubscribe,
    () => (id ? getStorePreview(id) : null),
    () => null
  );

  useEffect(() => {
    if (preview) applyStoreBrandColor(preview);
  }, [preview]);

  const previewType = normalizeStoreType(preview?.type);
  const Icon = previewType === 'restaurant' ? ChefHat : previewType === 'bistro' ? UtensilsCrossed : StoreIcon;
  const tabs = preview?.type === 'bistro' ? 7 : 6;

  return (
    <Loading label="Načítám prodejnu" className="min-h-screen bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800">
      <div className="sticky top-0 z-50 bg-white dark:bg-gray-800 shadow-sm border-b border-gray-200 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center">
          <div className="mr-4 w-10 h-10 flex items-center justify-center">
            <ArrowLeft className="h-5 w-5 text-gray-400 dark:text-gray-500" />
          </div>
          {preview ? (
            <>
              <Icon className="h-8 w-8 text-brand-600 mr-3" />
              <div className="min-w-0">
                <div className="text-xl font-bold text-gray-900 dark:text-white truncate">{preview.name}</div>
                <div className="text-sm text-gray-500 dark:text-gray-400">{STORE_TYPE_LABELS[previewType]}</div>
              </div>
            </>
          ) : (
            <>
              <Skeleton className="h-8 w-8 rounded-lg mr-3" />
              <div className="space-y-2">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-3 w-24" />
              </div>
            </>
          )}
        </div>
      </div>
      <div className="sticky top-16 z-40 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex">
          {Array.from({ length: tabs }).map((_, i) => (
            <div key={i} className="flex-1 min-h-[56px] flex items-center justify-center gap-2 border-b-2 border-transparent">
              <Skeleton className="h-5 w-5 rounded" />
              <Skeleton className="hidden md:block h-4 w-14" />
            </div>
          ))}
        </div>
      </div>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">{children ?? <PosSkeleton />}</div>
    </Loading>
  );
}

/* ------------------------------------------------------------------ */
/* Pohledy uvnitř prodejny                                             */
/* ------------------------------------------------------------------ */

/** Prodej: mřížka produktů vlevo, košík vpravo (na mobilu nahoře). */
export function PosSkeleton() {
  return (
    <Loading label="Načítám produkty" className="w-full">
      <div className="mb-4 md:mb-6">
        <HeaderSkeleton />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 md:gap-4 lg:gap-6">
        <div className="lg:order-2 space-y-3 md:space-y-4">
          <Skeleton className="h-5 w-24" />
          <div className={`${card} p-4 flex flex-col items-center justify-center gap-3 h-36 md:h-44`}>
            <Skeleton className="h-10 w-10 rounded-full" />
            <Skeleton className="h-4 w-28" />
          </div>
          <Skeleton className="h-12 w-full rounded-lg" />
        </div>
        <div className="lg:col-span-2 lg:order-1 space-y-4">
          <Skeleton className="h-11 w-full rounded-lg" />
          <Skeleton className="h-6 w-36" />
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className={`${card} p-4 space-y-3`}>
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-6 w-16" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </Loading>
  );
}

/** Seznam karet (doklady, objednávky ve výdeji). */
export function ListSkeleton({ rows = 6, withHeader = true, label = 'Načítám' }: { rows?: number; withHeader?: boolean; label?: string }) {
  return (
    <Loading label={label} className="space-y-6">
      {withHeader && <HeaderSkeleton />}
      <ListRowsSkeleton rows={rows} />
    </Loading>
  );
}

export function ListRowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className={`${card} p-4 flex items-center gap-4`}>
          <Skeleton className="h-10 w-10 rounded-lg shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <Skeleton className="h-4 w-40 max-w-full" />
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-5 w-20 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/** Tabulka (katalog produktů / extras). */
export function TableSkeleton({ rows = 8, columns = 4 }: { rows?: number; columns?: number }) {
  return (
    <Loading label="Načítám katalog" className={`${card} overflow-hidden`}>
      <div className="flex gap-4 px-4 py-3 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60">
        {Array.from({ length: columns }).map((_, c) => (
          <Skeleton key={c} className={`h-3 ${c === 0 ? 'flex-[2]' : 'flex-1'}`} />
        ))}
      </div>
      <div className="divide-y divide-gray-100 dark:divide-gray-700">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 px-4 py-3.5">
            {Array.from({ length: columns }).map((_, c) => (
              <div key={c} className={c === 0 ? 'flex-[2]' : 'flex-1'}>
                <Skeleton className={`h-4 ${c === 0 ? 'w-3/4' : 'w-1/2'}`} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </Loading>
  );
}

/** Uzávěrky: souhrnné dlaždice + graf/tabulka. */
export function ReportsBodySkeleton() {
  return (
    <Loading label="Načítám tržby" className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className={`${card} p-5 space-y-3`}>
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-28" />
          </div>
        ))}
      </div>
      <div className={`${card} p-6 space-y-4`}>
        <Skeleton className="h-5 w-40" />
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center justify-between gap-4">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </div>
    </Loading>
  );
}

/** Nastavení: záložky + karty s poli. */
export function SettingsSkeleton() {
  return (
    <Loading label="Načítám nastavení" className="space-y-6">
      <HeaderSkeleton action={false} />
      <Skeleton className="h-11 w-full rounded-xl" />
      {Array.from({ length: 2 }).map((_, i) => (
        <div key={i} className={`${card} p-6 space-y-4`}>
          <div className="flex items-center gap-4">
            <Skeleton className="h-10 w-10 rounded-lg" />
            <div className="space-y-2 flex-1">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-3 w-64 max-w-full" />
            </div>
          </div>
          <Skeleton className="h-12 w-full rounded-lg" />
          <Skeleton className="h-12 w-full rounded-lg" />
        </div>
      ))}
    </Loading>
  );
}

/** Rozhovor s AI – bubliny střídavě vlevo/vpravo. */
export function ChatSkeleton({ className = '' }: { className?: string }) {
  return (
    <Loading label="Načítám chat" className={`card-elevated p-4 md:p-6 flex flex-col gap-4 ${className}`}>
      {[
        ['ml-auto', 'w-1/2'],
        ['', 'w-3/4'],
        ['ml-auto', 'w-1/3'],
        ['', 'w-2/3'],
      ].map(([align, width], i) => (
        <Skeleton key={i} className={`h-14 rounded-2xl ${align} ${width}`} />
      ))}
      <div className="mt-auto">
        <Skeleton className="h-12 w-full rounded-xl" />
      </div>
    </Loading>
  );
}

/** Pár řádků pro postranní seznamy (historie chatů apod.). */
export function LinesSkeleton({ rows = 5, label = 'Načítám' }: { rows?: number; label?: string }) {
  return (
    <Loading label={label} className="space-y-2 px-2 py-2">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className={`h-9 rounded-lg ${i % 2 ? 'w-4/5' : 'w-full'}`} />
      ))}
    </Loading>
  );
}

/** Kostra uvnitř karty nastavení (např. EET před načtením stavu). */
export function CardBodySkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <Loading label="Načítám" className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-12 w-full rounded-lg" />
      ))}
    </Loading>
  );
}
