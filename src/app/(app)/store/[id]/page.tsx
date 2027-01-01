'use client';

import React, { useState, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { VerifyEmail } from '@/components/auth/VerifyEmail';
import { LoginRequiredModal } from '@/components/auth/LoginRequiredModal';
import { StoreProvider, ownerAccessFallback } from '@/contexts/StoreContext';
import { TestModeBanner } from '@/components/pos/TestModeBanner';
import { BrandColorProvider } from '@/components/BrandColorProvider';
import { collection, doc, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { backfillSaleCosts } from '@/lib/migrateSaleCosts';
import { Store } from '@/types';
import { motion, AnimatePresence } from 'framer-motion';
import Link from 'next/link';
import {
  ArrowLeft,
  Store as StoreIcon,
  ShoppingCart,
  Receipt,
  BarChart3,
  Settings,
  UtensilsCrossed,
  ChefHat,
  Sparkles,
  BookOpen,
  WalletCards,
  Shield,
  ShieldAlert,
} from 'lucide-react';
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
import {
  ROLE_LABELS,
  STORE_TYPE_LABELS,
  canAccessStoreView,
  defaultViewForAccess,
  normalizePermissions,
  normalizeStoreType,
  sanitizePermissionsForStoreType,
  type EmployeePreset,
  type StoreViewId,
} from '@/lib/employees/permissions';
import type { StoreAccessInfo } from '@/lib/employees/types';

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

const Restaurant = dynamic(() => import('@/components/restaurant/Restaurant'), { ssr: false });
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

type ViewType = StoreViewId;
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
  const { user } = useAuth();
  // Změna účtu v jiné kartě musí zahodit i lokální stav pokladny a oprávnění.
  return <StoreSession key={user?.uid} />;
}

function StoreSession() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading, verificationRequired } = useAuth();
  const storeId = params.id as string;
  const queryOwner = searchParams.get('owner')?.trim() || null;

  const [resolvedOwnerUid, setResolvedOwnerUid] = useState<string | null>(null);
  const [ownerResolved, setOwnerResolved] = useState(false);
  const [access, setAccess] = useState<StoreAccessInfo | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);

  const [store, setStore] = useState<Store | null>(null);
  const [storeLoading, setStoreLoading] = useState(true);
  const [currentView, setCurrentView] = useState<ViewType>(() => {
    const v = searchParams.get('view');
    return isViewType(v) ? v : 'pos';
  });

  const [openCatalogMenu, setOpenCatalogMenu] = useState(false);
  const [requestedTab, setRequestedTab] = useState<{ tab: SettingsTabId } | null>(null);

  // Určení vlastníka prodejny: ?owner= má přednost; jinak zkusíme vlastní prodejnu nebo membership zaměstnance.
  useEffect(() => {
    if (authLoading) return;
    if (!user || !storeId) {
      setResolvedOwnerUid(null);
      setOwnerResolved(true);
      return;
    }
    if (queryOwner) {
      setResolvedOwnerUid(queryOwner);
      setOwnerResolved(true);
      return;
    }
    let active = true;
    setOwnerResolved(false);
    // Pokud existuje sdílené členství pro tento storeId a uživatel nemá vlastní prodejnu, přesměrujeme na majitele.
    getDocs(query(collection(db, 'users', user.uid, 'storeMemberships'), where('storeId', '==', storeId)))
      .then((snap) => {
        if (!active) return;
        const activeMem = snap.docs.find((d) => d.data().status === 'active');
        if (activeMem && typeof activeMem.data().ownerUid === 'string') {
          setResolvedOwnerUid(activeMem.data().ownerUid as string);
        } else {
          setResolvedOwnerUid(user.uid);
        }
        setOwnerResolved(true);
      })
      .catch(() => {
        if (!active) return;
        setResolvedOwnerUid(user.uid);
        setOwnerResolved(true);
      });
    return () => {
      active = false;
    };
  }, [user, authLoading, storeId, queryOwner]);

  // Živý odběr oprávnění zaměstnance (okamžitě zachytí změnu oprávnění i odebrání přístupu!)
  useEffect(() => {
    if (authLoading || !ownerResolved || !user || !storeId || !resolvedOwnerUid) return;
    setAccessError(null);

    if (resolvedOwnerUid === user.uid) {
      setAccess(ownerAccessFallback(user.uid, storeId));
      return;
    }

    const memberRef = doc(db, 'users', resolvedOwnerUid, 'stores', storeId, 'members', user.uid);
    const unsubscribe = onSnapshot(
      memberRef,
      (snap) => {
        if (!snap.exists() || snap.data()?.status !== 'active') {
          setAccess(null);
          setAccessError('Váš přístup k této prodejně byl odebrán.');
          setStoreLoading(false);
          return;
        }
        const d = snap.data();
        setAccess({
          ownerUid: resolvedOwnerUid,
          storeId,
          isOwner: false,
          role: (typeof d.preset === 'string' ? d.preset : 'custom') as EmployeePreset,
          permissions: normalizePermissions(d.permissions),
          memberEmail: typeof d.email === 'string' ? d.email : user.email,
          memberNote: typeof d.note === 'string' ? d.note : null,
        });
        setAccessError(null);
      },
      () => {
        setAccess(null);
        setAccessError('K této prodejně nemáte oprávnění.');
        setStoreLoading(false);
      }
    );
    return unsubscribe;
  }, [user, authLoading, ownerResolved, resolvedOwnerUid, storeId]);

  // Odběr dokumentu prodejny
  useEffect(() => {
    if (authLoading || !ownerResolved) return;
    if (!user || !storeId || !resolvedOwnerUid) {
      setStoreLoading(false);
      return;
    }
    if (resolvedOwnerUid !== user.uid && !access) {
      return;
    }

    setStoreLoading(true);
    const storeRef = doc(db, 'users', resolvedOwnerUid, 'stores', storeId);

    const unsubscribe = onSnapshot(
      storeRef,
      (snapshot) => {
        if (snapshot.exists() && snapshot.data()?.isActive !== false) {
          const data = { id: snapshot.id, ...snapshot.data() } as Store;
          setStore(data);
          rememberStorePreview(snapshot.id, data);
        } else if (resolvedOwnerUid === user.uid) {
          router.push('/');
        } else {
          setStore(null);
          setAccessError('Prodejna už neexistuje nebo byla odstraněna.');
        }
        setStoreLoading(false);
      },
      () => {
        setStore(null);
        setAccessError(
          resolvedOwnerUid === user.uid
            ? 'Přístup k prodejně vyžaduje aktivní předplatné.'
            : 'Přístup k prodejně není momentálně dostupný (zkontrolujte předplatné majitele nebo svá oprávnění).'
        );
        setStoreLoading(false);
      }
    );

    return unsubscribe;
  }, [user, authLoading, ownerResolved, resolvedOwnerUid, storeId, access, router]);

  // Oprávnění vždy vyfiltrována podle typu prodejny (obrana do hloubky vedle serveru a pravidel)
  const effectiveAccess = useMemo<StoreAccessInfo | null>(() => {
    if (!access) return null;
    if (access.isOwner || !store) return access;
    return {
      ...access,
      permissions: sanitizePermissionsForStoreType(access.permissions, normalizeStoreType(store.type)),
    };
  }, [access, store]);

  const [compact, setCompact] = useState(false);
  const restaurantSettings = store?.type === 'restaurant' && (effectiveAccess?.permissions.restaurantSettings || effectiveAccess?.permissions.restaurantQr)
    ? <Restaurant settingsOnly openMenu={effectiveAccess.permissions.catalogView || effectiveAccess.permissions.catalogManage
        ? () => changeView('katalog', true) : undefined} /> : undefined;
  const hideHeader = compact && store?.type === 'restaurant' && currentView === 'pos';

  // Povolené záložky podle role a oprávnění
  const allowedViews = useMemo<ViewType[]>(() => {
    if (!store || !effectiveAccess) return [];
    const candidate: ViewType[] = [
      'pos',
      'receipts',
      ...(store.type === 'bistro' ? (['dispatch'] as ViewType[]) : []),
      'katalog',
      'aichat',
      'reports',
      ...(store.loyalty || currentView === 'vernost' ? (['vernost'] as ViewType[]) : []),
      'settings',
    ];
    return candidate.filter((v) =>
      canAccessStoreView(v, {
        isOwner: effectiveAccess.isOwner,
        permissions: effectiveAccess.permissions,
        storeType: store.type,
        hasLoyalty: !!store.loyalty,
      })
    );
  }, [store, effectiveAccess, currentView]);

  // Pokud uživatel nemá oprávnění na aktuální pohled, automaticky přepneme na první povolený
  useEffect(() => {
    if (!store || !effectiveAccess) return;
    const ok = canAccessStoreView(currentView, {
      isOwner: effectiveAccess.isOwner,
      permissions: effectiveAccess.permissions,
      storeType: store.type,
      hasLoyalty: !!store.loyalty,
    });
    if (!ok) {
      const next = defaultViewForAccess({
        isOwner: effectiveAccess.isOwner,
        permissions: effectiveAccess.permissions,
        storeType: store.type,
        hasLoyalty: !!store.loyalty,
      });
      setCurrentView(next);
    }
  }, [store, effectiveAccess, currentView]);

  // Prodej (POS) se připojí až při první návštěvě a jen pokud na něj má uživatel oprávnění.
  const canUsePos = allowedViews.includes('pos');
  const [posMounted, setPosMounted] = useState(currentView === 'pos');
  useEffect(() => {
    if (currentView === 'pos' && canUsePos) setPosMounted(true);
    if (!canUsePos) setPosMounted(false);
  }, [currentView, canUsePos]);

  // Aktuální pohled držet v URL – obnovení stránky nebo sdílený odkaz otevře stejnou záložku.
  const changeView = (view: ViewType, menu = false) => {
    setOpenCatalogMenu(menu);
    setCurrentView(view);
    setRequestedTab(null);
    const url = new URL(window.location.href);
    if (view === 'pos') url.searchParams.delete('view');
    else url.searchParams.set('view', view);
    window.history.replaceState(window.history.state, '', url.toString());
    window.scrollTo({ top: 0 });
  };

  // Historický backfill nákupních cen spouští jen majitel.
  useEffect(() => {
    if (!user || !storeId || !access?.isOwner) return;
    void backfillSaleCosts(user.uid, storeId);
  }, [user, storeId, access?.isOwner]);

  if (authLoading || (user && (!ownerResolved || (storeLoading && !accessError)))) {
    return <StoreShellSkeleton storeId={storeId}>{viewSkeleton(currentView)}</StoreShellSkeleton>;
  }

  if (!user) {
    const queryStr = searchParams.toString();
    const redirectPath = `/store/${storeId}${queryStr ? `?${queryStr}` : ''}`;
    return <LoginRequiredModal redirectPath={redirectPath} />;
  }

  if (verificationRequired) return <VerifyEmail key={user.uid} />;

  if (accessError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 sm:p-8 text-center shadow-sm space-y-4">
          <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center mx-auto">
            <ShieldAlert className="h-6 w-6 text-red-600 dark:text-red-400" />
          </div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">Přístup není dostupný</h1>
          <p className="text-sm text-gray-600 dark:text-gray-300">{accessError}</p>
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium"
          >
            <ArrowLeft className="h-4 w-4" />
            Zpět na přehled prodejen
          </Link>
        </div>
      </div>
    );
  }

  if (!store || !effectiveAccess) {
    return <StoreShellSkeleton storeId={storeId}>{viewSkeleton(currentView)}</StoreShellSkeleton>;
  }

  const renderView = () => {
    return (
      <>
        {currentView === 'receipts' && allowedViews.includes('receipts') && <ReceiptsView storeId={storeId} />}
        {currentView === 'dispatch' && store.type === 'bistro' && allowedViews.includes('dispatch') && <DispatchView storeId={storeId} />}
        {currentView === 'katalog' && allowedViews.includes('katalog') && <CatalogView storeId={storeId} openMenu={openCatalogMenu} />}
        {currentView === 'aichat' && allowedViews.includes('aichat') && <AICopilotView storeId={storeId} storeName={store.name} />}
        {currentView === 'reports' && allowedViews.includes('reports') && <ReportsView storeId={storeId} />}
        {currentView === 'vernost' && allowedViews.includes('vernost') && <LoyaltyAdmin storeId={storeId} />}
        {currentView === 'settings' && allowedViews.includes('settings') && (
          restaurantSettings && !effectiveAccess.isOwner && !effectiveAccess.permissions.settingsManage ? restaurantSettings : <SettingsView
            restaurantSettings={restaurantSettings}
            storeId={storeId}
            onOpenLoyalty={effectiveAccess.isOwner || effectiveAccess.permissions.loyaltyManage ? () => changeView('vernost') : undefined}
            requestedTab={requestedTab}
            onReplayTour={effectiveAccess.isOwner ? () => startTour(storeId) : undefined}
          />
        )}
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

  const resolvedStoreType = normalizeStoreType(store.type);

  return (
    <StoreProvider store={store} access={effectiveAccess}>
      <BrandColorProvider store={store}>
      <div className="min-h-screen bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800">
        {!hideHeader && <>
        <header className="sticky top-0 z-50 bg-white dark:bg-gray-800 shadow-sm border-b border-gray-200 dark:border-gray-700">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex items-center justify-between h-16 gap-3">
              <div className="flex items-center min-w-0">
                <Link
                  href="/"
                  aria-label="Zpět na přehled prodejen"
                  title="Zpět na přehled prodejen"
                  className="mr-4 w-10 h-10 shrink-0 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center"
                >
                  <ArrowLeft className="h-5 w-5 text-gray-600 dark:text-gray-300" />
                </Link>
                {resolvedStoreType === 'restaurant' ? (
                  <ChefHat className="h-8 w-8 shrink-0 text-brand-600 mr-3" />
                ) : resolvedStoreType === 'bistro' ? (
                  <UtensilsCrossed className="h-8 w-8 shrink-0 text-brand-600 mr-3" />
                ) : (
                  <StoreIcon className="h-8 w-8 shrink-0 text-brand-600 mr-3" />
                )}
                <div className="min-w-0">
                  <h1 className="text-xl font-bold text-gray-900 dark:text-white truncate">{store.name}</h1>
                  <p className="text-sm text-gray-500 dark:text-gray-400">{STORE_TYPE_LABELS[resolvedStoreType]}</p>
                </div>
              </div>
              {!effectiveAccess.isOwner && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300 shrink-0">
                  <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                  {ROLE_LABELS[effectiveAccess.role]}
                </span>
              )}
            </div>
          </div>
        </header>

        <nav className="sticky top-16 z-40 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="w-full flex justify-between items-stretch" role="tablist" aria-label="Sekce prodejny">
              {allowedViews.map((view) => (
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
        </nav></>}

        <TestModeBanner />

        <main className={`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 ${currentView === 'pos' ? 'pt-3 pb-6 md:pt-4' : 'py-8'}`}>
          {/* Prodej zůstává připojený i na jiných záložkách – košík a rozpracovaný nákup se neztratí. */}
          {posMounted && canUsePos && (
            <div className={currentView === 'pos' ? undefined : 'hidden'} aria-hidden={currentView !== 'pos'}>
              {store.type === 'restaurant' ? (
                <Restaurant active={currentView === 'pos'} compact={compact} toggleHeader={() => setCompact(v => !v)} key={JSON.stringify([effectiveAccess.ownerUid,storeId,user.uid,effectiveAccess.permissions])} />
              ) : <POSSystem storeId={storeId} storeName={store.name} />}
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

        {effectiveAccess.isOwner && (
          <TourHost
            store={store}
            onNavigate={(view, tab) => {
              if (view !== currentView) changeView(view);
              setRequestedTab(tab ? { tab } : null);
              if (!tab) {
                const url = new URL(window.location.href);
                url.searchParams.delete('tab');
                window.history.replaceState(window.history.state, '', url.toString());
              }
            }}
          />
        )}
      </div>
      </BrandColorProvider>
    </StoreProvider>
  );
}
