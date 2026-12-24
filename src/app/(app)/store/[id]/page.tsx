'use client';

import React, { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { VerifyEmail } from '@/components/auth/VerifyEmail';
import { LoginRequiredModal } from '@/components/auth/LoginRequiredModal';
import { StoreProvider } from '@/contexts/StoreContext';
import { TestModeBanner } from '@/components/pos/TestModeBanner';
import { BrandColorProvider } from '@/components/BrandColorProvider';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { backfillSaleCosts } from '@/lib/migrateSaleCosts';
import { Store } from '@/types';
import { motion, AnimatePresence } from 'framer-motion';
import Link from 'next/link';
import { ArrowLeft, Store as StoreIcon, ShoppingCart, Receipt, BarChart3, Settings, UtensilsCrossed, Sparkles, BookOpen, WalletCards } from 'lucide-react';
import {
  StoreShellSkeleton,
  PosSkeleton,
  ListSkeleton,
  ReportsBodySkeleton,
  SettingsSkeleton,
  ChatSkeleton,
  TableSkeleton,
  Skeleton,
} from '@/components/ui/Skeleton';
import { rememberStorePreview } from '@/lib/storePreview';
import { startTour } from '@/lib/onboarding';
import { TourHost } from '@/components/onboarding/TourHost';
import type { SettingsTabId } from '@/components/pos/SettingsView';

const ReportsLoading = () => (
  <div className="space-y-6">
    <Skeleton className="h-7 w-40" />
    <Skeleton className="h-24 w-full rounded-xl" />
    <ReportsBodySkeleton />
  </div>
);
const CatalogLoading = () => (
  <div className="space-y-6">
    <Skeleton className="h-7 w-32" />
    <Skeleton className="h-11 w-full rounded-lg" />
    <TableSkeleton />
  </div>
);

const POSSystem = dynamic(
  () => import('@/components/pos/POSSystem').then((m) => ({ default: m.POSSystem })),
  { loading: () => <PosSkeleton /> }
);
const ReceiptsView = dynamic(
  () => import('@/components/pos/ReceiptsView').then((m) => ({ default: m.ReceiptsView })),
  { loading: () => <ListSkeleton label="Načítám doklady" /> }
);
const ReportsView = dynamic(
  () => import('@/components/pos/ReportsView').then((m) => ({ default: m.ReportsView })),
  { loading: () => <ReportsLoading /> }
);
const SettingsView = dynamic(
  () => import('@/components/pos/SettingsView').then((m) => ({ default: m.SettingsView })),
  { loading: () => <SettingsSkeleton /> }
);
const DispatchView = dynamic(
  () => import('@/components/pos/DispatchView').then((m) => ({ default: m.DispatchView })),
  { loading: () => <ListSkeleton label="Načítám objednávky" /> }
);
const AICopilotView = dynamic(
  () => import('@/components/pos/AICopilotView').then((m) => ({ default: m.AICopilotView })),
  { loading: () => <ChatSkeleton className="h-[70vh] md:h-[calc(100vh-16rem)] min-h-[420px]" /> }
);
const CatalogView = dynamic(
  () => import('@/components/pos/CatalogView').then((m) => ({ default: m.CatalogView })),
  { loading: () => <CatalogLoading /> }
);

const LoyaltyAdmin = dynamic(
  () => import('@/components/loyalty/admin/LoyaltyAdmin').then((m) => ({ default: m.LoyaltyAdmin })),
  { loading: () => <SettingsSkeleton /> }
);

type ViewType = 'pos' | 'receipts' | 'dispatch' | 'katalog' | 'aichat' | 'reports' | 'vernost' | 'settings';
const VIEWS: ViewType[] = ['pos', 'receipts', 'dispatch', 'katalog', 'aichat', 'reports', 'vernost', 'settings'];
const isViewType = (v: unknown): v is ViewType => typeof v === 'string' && (VIEWS as string[]).includes(v);

/** Skeleton odpovídající pohledu, na který uživatel míří (např. ?view=receipts). */
function viewSkeleton(view: ViewType) {
  switch (view) {
    case 'receipts':
      return <ListSkeleton label="Načítám doklady" />;
    case 'dispatch':
      return <ListSkeleton label="Načítám objednávky" />;
    case 'katalog':
      return <CatalogLoading />;
    case 'reports':
      return <ReportsLoading />;
    case 'settings':
    case 'vernost':
      return <SettingsSkeleton />;
    case 'aichat':
      return <ChatSkeleton className="h-[70vh] min-h-[420px]" />;
    default:
      return <PosSkeleton />;
  }
}

export default function StorePage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading, verificationRequired } = useAuth();
  const storeId = params.id as string;

  const [store, setStore] = useState<Store | null>(null);
  const [storeLoading, setStoreLoading] = useState(true);
  const [currentView, setCurrentView] = useState<ViewType>(() => {
    const v = searchParams.get('view');
    return isViewType(v) ? v : 'pos';
  });

  const [requestedTab, setRequestedTab] = useState<{ tab: SettingsTabId } | null>(null);

  // Prodej (POS) se připojí až při první návštěvě a pak zůstane připojený (košík, odběry).
  // Kdo otevře rovnou Doklady/Uzávěrky, nečeká na načítání produktů a košíku na pozadí.
  const [posMounted, setPosMounted] = useState(currentView === 'pos');
  useEffect(() => {
    if (currentView === 'pos') setPosMounted(true);
  }, [currentView]);

  // Aktuální pohled držet v URL – obnovení stránky nebo sdílený odkaz otevře stejnou záložku.
  const changeView = (view: ViewType) => {
    setCurrentView(view);
    setRequestedTab(null);
    const url = new URL(window.location.href);
    if (view === 'pos') url.searchParams.delete('view');
    else url.searchParams.set('view', view);
    window.history.replaceState(window.history.state, '', url.toString());
    window.scrollTo({ top: 0 });
  };

  useEffect(() => {
    if (authLoading) return;

    if (!user || !storeId) {
      setStoreLoading(false);
      return;
    }

    setStoreLoading(true);
    const storeRef = doc(db, 'users', user.uid, 'stores', storeId);

    const unsubscribe = onSnapshot(storeRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = { id: snapshot.id, ...snapshot.data() } as Store;
        setStore(data);
        rememberStorePreview(snapshot.id, data);
      } else {
        router.push('/');
      }
      setStoreLoading(false);
    });

    return unsubscribe;
  }, [user, authLoading, storeId, router]);

  // Jednorázově zafixuj nákupní ceny u historických prodejů, aby změna nákupky
  // v katalogu neovlivňovala zisk dříve prodaných produktů.
  useEffect(() => {
    if (!user || !storeId) return;
    void backfillSaleCosts(user.uid, storeId);
  }, [user, storeId]);

  if (authLoading || (user && storeLoading)) {
    return <StoreShellSkeleton storeId={storeId}>{viewSkeleton(currentView)}</StoreShellSkeleton>;
  }

  if (!user) {
    const query = searchParams.toString();
    const redirectPath = `/store/${storeId}${query ? `?${query}` : ''}`;
    return <LoginRequiredModal redirectPath={redirectPath} />;
  }

  if (verificationRequired) return <VerifyEmail key={user.uid} />;

  if (!store) {
    // Neexistující prodejna – přesměrování na dashboard už běží
    return <StoreShellSkeleton storeId={storeId}>{viewSkeleton(currentView)}</StoreShellSkeleton>;
  }

  const renderView = () => {
    return (
      <>
        {currentView === 'receipts' && <ReceiptsView storeId={storeId} />}
        {currentView === 'dispatch' && store.type === 'bistro' && <DispatchView storeId={storeId} />}
        {currentView === 'katalog' && <CatalogView storeId={storeId} />}
        {currentView === 'aichat' && <AICopilotView storeId={storeId} storeName={store.name} />}
        {currentView === 'reports' && <ReportsView storeId={storeId} />}
        {currentView === 'vernost' && <LoyaltyAdmin storeId={storeId} />}
        {currentView === 'settings' && <SettingsView storeId={storeId} onOpenLoyalty={() => changeView('vernost')} requestedTab={requestedTab} onReplayTour={() => startTour(storeId)} />}
      </>
    );
  };

  const getViewIcon = (view: ViewType) => {
    switch (view) {
      case 'pos':
        return <ShoppingCart className="h-5 w-5" />;
      case 'receipts':
        return <Receipt className="h-5 w-5" />;
      case 'dispatch':
        return <UtensilsCrossed className="h-5 w-5" />;
      case 'katalog':
        return <BookOpen className="h-5 w-5" />;
      case 'aichat':
        return <Sparkles className="h-5 w-5" />;
      case 'reports':
        return <BarChart3 className="h-5 w-5" />;
      case 'vernost':
        return <WalletCards className="h-5 w-5" />;
      case 'settings':
        return <Settings className="h-5 w-5" />;
    }
  };

  const getViewLabel = (view: ViewType) => {
    switch (view) {
      case 'pos':
        return 'Prodej';
      case 'receipts':
        return 'Doklady';
      case 'dispatch':
        return 'Výdej';
      case 'katalog':
        return 'Katalog';
      case 'aichat':
        return 'AI Chat';
      case 'reports':
        return 'Uzávěrky';
      case 'vernost':
        return 'Věrnost';
      case 'settings':
        return 'Nastavení';
    }
  };

  return (
    <StoreProvider store={store}>
      <BrandColorProvider store={store}>
      <div className="min-h-screen bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800">
        <header className="sticky top-0 z-50 bg-white dark:bg-gray-800 shadow-sm border-b border-gray-200 dark:border-gray-700">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex items-center justify-between h-16">
              <div className="flex items-center min-w-0">
                <Link
                  href="/"
                  aria-label="Zpět na přehled prodejen"
                  title="Zpět na přehled prodejen"
                  className="mr-4 w-10 h-10 shrink-0 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center"
                >
                  <ArrowLeft className="h-5 w-5 text-gray-600 dark:text-gray-300" />
                </Link>
                {store.type === 'bistro' ? (
                  <UtensilsCrossed className="h-8 w-8 shrink-0 text-brand-600 mr-3" />
                ) : (
                  <StoreIcon className="h-8 w-8 shrink-0 text-brand-600 mr-3" />
                )}
                <div className="min-w-0">
                  <h1 className="text-xl font-bold text-gray-900 dark:text-white truncate">{store.name}</h1>
                  <p className="text-sm text-gray-500 dark:text-gray-400">{store.type === 'bistro' ? 'Bistro' : 'Prodejna'}</p>
                </div>
              </div>
            </div>
          </div>
        </header>

        <nav className="sticky top-16 z-40 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="w-full flex justify-between items-stretch" role="tablist" aria-label="Sekce prodejny">
              {(['pos', 'receipts', ...(store.type === 'bistro' ? (['dispatch'] as ViewType[]) : []), 'katalog', 'aichat', 'reports', ...(store.loyalty || currentView === 'vernost' ? (['vernost'] as ViewType[]) : []), 'settings'] as ViewType[]).map((view) => (
                <button
                  key={view}
                  role="tab"
                  aria-selected={currentView === view}
                  aria-label={getViewLabel(view)}
                  title={getViewLabel(view)}
                  onClick={() => changeView(view)}
                  className={`flex-1 min-h-[56px] flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2 px-1 md:px-3 py-2 md:py-4 text-sm font-medium border-b-2 transition-colors ${
                    currentView === view
                      ? 'border-brand-500 text-brand-600 dark:text-brand-400'
                      : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600'
                  }`}
                >
                  {getViewIcon(view)}
                  <span className="hidden md:block">{getViewLabel(view)}</span>
                </button>
              ))}
            </div>
          </div>
        </nav>

        <TestModeBanner />

        <main className={`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 ${currentView === 'pos' ? 'pt-3 pb-6 md:pt-4' : 'py-8'}`}>
          {/* Prodej zůstává připojený i na jiných záložkách – košík a rozpracovaný nákup se neztratí. */}
          {posMounted && (
            <div className={currentView === 'pos' ? undefined : 'hidden'} aria-hidden={currentView !== 'pos'}>
              <POSSystem storeId={storeId} storeName={store.name} />
            </div>
          )}
          <AnimatePresence mode="wait" initial={false}>
            {currentView !== 'pos' && (
              <motion.div
                key={currentView}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
              >
                {renderView()}
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        <TourHost
          store={store}
          onNavigate={(view, tab) => {
            if (view !== currentView) changeView(view);
            setRequestedTab(tab ? { tab } : null);
            if (!tab) {
              // Po průvodci nenechat v adrese záložku nastavení, kterou si uživatel nevybral.
              const url = new URL(window.location.href);
              url.searchParams.delete('tab');
              window.history.replaceState(window.history.state, '', url.toString());
            }
          }}
        />
      </div>
      </BrandColorProvider>
    </StoreProvider>
  );
}
