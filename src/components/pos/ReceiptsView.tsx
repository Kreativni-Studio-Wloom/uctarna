'use client';

import { ReceiptShare } from './ReceiptActions';
import { receiptEan } from '@/lib/receiptCode';
import { receiptMatcher } from '@/lib/receiptSearch';
import { useStoreOwnerUid, useStorePermission } from '@/contexts/StoreContext';
import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Receipt, Calendar, Eye, DollarSign, CreditCard, QrCode, Trash2, AlertTriangle, ChevronLeft, ChevronRight, Loader2, Download, X, RotateCcw } from 'lucide-react';
import { Sale } from '@/types';
import { useAuth } from '@/contexts/AuthContext';
import { collection, query, orderBy, limit, startAfter, onSnapshot, getDocs, doc, deleteDoc, updateDoc, increment, where, Timestamp, QueryDocumentSnapshot, DocumentData, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { generateReceiptPdfBlob, generateDailySalesReportPdfBlob } from '@/lib/pdfGenerator';
import { useStore } from '@/contexts/StoreContext';
import { isTestSale, testSalesUiEnabled } from '@/lib/testSales';
import { isEetEnabled } from '@/lib/eet/flags';
import { sendSaleToEet, stornoSaleRequest } from '@/lib/eetClient';
import { isEetUnsent, saleRemovalPolicy, toDateLoose } from '@/lib/eetUi';
import { EetBadge } from '@/components/eet/EetBadge';
import { EetQueueBanner } from '@/components/eet/EetQueueBanner';
import { EetSaleDetail } from '@/components/eet/EetSaleDetail';
import { StornoSaleModal } from '@/components/eet/StornoSaleModal';
import { useEetQueue, useMinuteTick } from '@/components/eet/useEetQueue';
import { format, startOfDay, endOfDay } from 'date-fns';
import { cs } from 'date-fns/locale';
import { computeVatBreakdown, formatVatAmount, isVatSale } from '@/lib/vat';
import { ListSkeleton, ListRowsSkeleton } from '@/components/ui/Skeleton';
import { pluralPolozka } from '@/lib/eetUi';
import { SaleLoyaltyDetail } from '@/components/loyalty/pos/SaleLoyaltyDetail';
import { posCall, reverseSale } from '@/components/loyalty/pos/api';
import { saleDiscountRows } from '@/lib/saleDiscounts';
import { filterCatalogCartItems } from './quickSale';
import {
  deleteRedactedSales,
  fetchRedactedSalesPage,
  fetchRedactedSalesRange,
  notifyStoreSalesChanged,
  onStoreSalesChanged,
} from '@/lib/employees/storeDataClient';

interface ReceiptsViewProps {
  storeId: string;
}

const SEARCH_DEBOUNCE_MS = 400;

type TestFilter = 'all' | 'real' | 'test';

const TestBadge: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300 ${className}`}>
    TEST
  </span>
);

const formatSaleDate = (date: any) => {
  if (!date) return 'N/A';

  const dateObj = date instanceof Date ? date : date.toDate();
  return new Intl.DateTimeFormat('cs-CZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dateObj);
};

interface DeleteSaleModalProps {
  sale: Sale;
  onClose: () => void;
  onDelete: (sale: Sale) => Promise<void>;
}

const DeleteSaleModal: React.FC<DeleteSaleModalProps> = ({ sale, onClose, onDelete }) => {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await onDelete(sale);
      onClose();
    } catch {
      setIsDeleting(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4"
      onClick={() => !isDeleting && onClose()}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9, y: 20 }}
        className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-red-600 to-red-700 px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center">
              <AlertTriangle className="h-6 w-6 text-white mr-3" />
              <h3 className="text-xl font-semibold text-white">
                Smazat doklad
              </h3>
            </div>
            <button
              onClick={onClose}
              className="text-white hover:text-gray-200 transition-colors"
              disabled={isDeleting}
            >
              ✕
            </button>
          </div>
        </div>

        <div className="p-6">
          <div className="space-y-4">
            <div className="flex items-center p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 rounded-lg">
              <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400 mr-3" />
              <div className="text-sm text-red-700 dark:text-red-300">
                <strong>Pozor!</strong> Tato akce je nevratná. Doklad bude trvale smazán z databáze.
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-gray-600 dark:text-gray-400">Datum:</span>
                <span className="font-medium text-gray-900 dark:text-white">{formatSaleDate(sale.createdAt)}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-600 dark:text-gray-400">Částka:</span>
                <span className="font-medium text-gray-900 dark:text-white">
                  {sale.currency === 'EUR' ?
                    `${sale.totalAmount.toFixed(2)} €` :
                    `${sale.totalAmount.toLocaleString('cs-CZ')} Kč`
                  }
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-600 dark:text-gray-400">Položky:</span>
                <span className="font-medium text-gray-900 dark:text-white">{sale.items.length}</span>
              </div>
            </div>

            <div className="flex space-x-3 pt-4">
              <button
                onClick={onClose}
                disabled={isDeleting}
                className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-500 focus:ring-offset-2 transition-all duration-200 disabled:opacity-50"
              >
                Zrušit
              </button>
              <button
                onClick={handleDelete}
                disabled={isDeleting}
                className="flex-1 bg-red-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 flex items-center justify-center gap-2"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Mazání
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" />
                    Smazat
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

export const ReceiptsView: React.FC<ReceiptsViewProps> = ({ storeId }) => {
  const ITEMS_PER_PAGE = 12;
  const { user } = useAuth();
  const storeOwnerUid = useStoreOwnerUid() ?? '';
  const canRefund = useStorePermission('posRefund');
  const canSeeProfit = useStorePermission('reportsProfit');
  const storeDoc = useStore();
  const [pageSales, setPageSales] = useState<Sale[]>([]);
  const [allSales, setAllSales] = useState<Sale[]>([]);
  const [pageLoading, setPageLoading] = useState(true);
  const [searchLoading, setSearchLoading] = useState(false);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [generatingPdfForSaleId, setGeneratingPdfForSaleId] = useState<string | null>(null);
  const [filterDate, setFilterDate] = useState<Date | null>(null);
  const [daySales, setDaySales] = useState<Sale[]>([]);
  const [dayLoading, setDayLoading] = useState(false);
  const [generatingDayPdf, setGeneratingDayPdf] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [testFilter, setTestFilter] = useState<TestFilter>('all');
  const [includeTestInDayPdf, setIncludeTestInDayPdf] = useState(false);
  const pageCursorsRef = useRef<(QueryDocumentSnapshot<DocumentData> | null)[]>([]);
  const redactedCursorsRef = useRef<(string | null)[]>([]);
  const [redactedRefreshTick, setRedactedRefreshTick] = useState(0);
  // EET 2.0 (jen při zapnutém EET): fronta neodeslaných dokladů, filtr chyb, storno místo mazání.
  const eetEnabled = isEetEnabled(storeDoc);
  const eetQueue = useEetQueue<Sale>(storeOwnerUid, storeId, eetEnabled);
  const minuteNow = useMinuteTick(eetEnabled);
  const [eetErrorsOnly, setEetErrorsOnly] = useState(false);
  const [saleToStorno, setSaleToStorno] = useState<Sale | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const menuDropdownRef = useRef<HTMLDivElement | null>(null);

  const isSearchMode = debouncedSearch.length > 0;
  const isDayMode = !isSearchMode && filterDate !== null;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch]);

  useEffect(() => {
    if (!showMenu) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (menuButtonRef.current?.contains(target)) return;
      if (menuDropdownRef.current?.contains(target)) return;
      setShowMenu(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowMenu(false);
        menuButtonRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showMenu]);

  // Reakce na změnu dokladů v redigovaném režimu (nový prodej, storno, smazání, obnovení viditelnosti)
  useEffect(() => {
    if (canSeeProfit || !storeId) return;
    const bump = () => setRedactedRefreshTick((v) => v + 1);
    const unsub = onStoreSalesChanged(storeId, bump);
    const onVisible = () => {
      if (document.visibilityState === 'visible') bump();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [canSeeProfit, storeId]);

  // Běžný režim: načítat vždy jen jednu stránku (12 dokladů).
  useEffect(() => {
    if (!user || !storeOwnerUid || !storeId || isSearchMode || isDayMode) return;

    setPageLoading(true);

    if (!canSeeProfit) {
      let cancelled = false;
      const prevCursor = currentPage > 1 ? redactedCursorsRef.current[currentPage - 2] : null;
      if (currentPage > 1 && !prevCursor) {
        setPageLoading(false);
        return;
      }
      fetchRedactedSalesPage(storeId, storeOwnerUid, { limit: ITEMS_PER_PAGE, cursor: prevCursor })
        .then((res) => {
          if (cancelled) return;
          setPageSales(res.sales);
          setHasNextPage(res.hasMore);
          if (res.nextCursor) {
            redactedCursorsRef.current[currentPage - 1] = res.nextCursor;
          }
          setPageLoading(false);
        })
        .catch((error) => {
          console.error('❌ Chyba při načítání dokladů:', error);
          if (!cancelled) {
            setPageSales([]);
            setPageLoading(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    const salesRef = collection(db, 'users', storeOwnerUid, 'stores', storeId, 'sales');

    const prevCursor = currentPage > 1 ? pageCursorsRef.current[currentPage - 2] : null;
    if (currentPage > 1 && !prevCursor) {
      setPageLoading(false);
      return;
    }

    const q =
      currentPage === 1
        ? query(salesRef, orderBy('createdAt', 'desc'), limit(ITEMS_PER_PAGE + 1))
        : query(
            salesRef,
            orderBy('createdAt', 'desc'),
            startAfter(prevCursor!),
            limit(ITEMS_PER_PAGE + 1)
          );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const docs = snapshot.docs;
      const hasMore = docs.length > ITEMS_PER_PAGE;
      const pageDocs = hasMore ? docs.slice(0, ITEMS_PER_PAGE) : docs;

      setPageSales(
        pageDocs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        })) as Sale[]
      );
      setHasNextPage(hasMore);

      if (pageDocs.length > 0) {
        pageCursorsRef.current[currentPage - 1] = pageDocs[pageDocs.length - 1];
      }

      setPageLoading(false);
    });

    return unsubscribe;
  }, [user, storeOwnerUid, storeId, currentPage, isSearchMode, isDayMode, canSeeProfit, redactedRefreshTick]);

  // Režim výběru dne: načíst všechny doklady za vybraný den.
  useEffect(() => {
    if (!user || !storeOwnerUid || !storeId || !filterDate || isSearchMode) {
      setDaySales([]);
      setDayLoading(false);
      return;
    }

    setDayLoading(true);
    if (!canSeeProfit) {
      let cancelled = false;
      fetchRedactedSalesRange(storeId, storeOwnerUid, {
        fromMs: startOfDay(filterDate).getTime(),
        toMs: endOfDay(filterDate).getTime(),
      })
        .then((list) => {
          if (!cancelled) {
            setDaySales(list);
            setDayLoading(false);
          }
        })
        .catch((error) => {
          console.error('❌ Chyba při načítání dokladů za den:', error);
          if (!cancelled) {
            setDaySales([]);
            setDayLoading(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    const salesRef = collection(db, 'users', storeOwnerUid, 'stores', storeId, 'sales');
    const q = query(
      salesRef,
      where('createdAt', '>=', Timestamp.fromDate(startOfDay(filterDate))),
      where('createdAt', '<=', Timestamp.fromDate(endOfDay(filterDate))),
      orderBy('createdAt', 'desc')
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        setDaySales(
          snapshot.docs.map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          })) as Sale[]
        );
        setDayLoading(false);
      },
      (error) => {
        console.error('❌ Chyba při načítání dokladů za den:', error);
        setDaySales([]);
        setDayLoading(false);
      }
    );

    return unsubscribe;
  }, [user, storeOwnerUid, storeId, filterDate, isSearchMode, canSeeProfit, redactedRefreshTick]);

  // Režim vyhledávání: jednorázově načíst historii, ne realtime listener na celou kolekci.
  useEffect(() => {
    if (!user || !storeOwnerUid || !storeId || !isSearchMode) {
      setAllSales([]);
      setSearchLoading(false);
      return;
    }

    let cancelled = false;
    setSearchLoading(true);
    if (!canSeeProfit) {
      fetchRedactedSalesRange(storeId, storeOwnerUid)
        .then((list) => {
          if (!cancelled) setAllSales(list);
        })
        .catch((error) => {
          console.error('❌ Chyba při načítání dokladů pro vyhledávání:', error);
          if (!cancelled) setAllSales([]);
        })
        .finally(() => {
          if (!cancelled) setSearchLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    const salesRef = collection(db, 'users', storeOwnerUid, 'stores', storeId, 'sales');
    const q = query(salesRef, orderBy('createdAt', 'desc'));

    getDocs(q)
      .then((snapshot) => {
        if (cancelled) return;
        setAllSales(
          snapshot.docs.map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          })) as Sale[]
        );
      })
      .catch((error) => {
        console.error('❌ Chyba při načítání dokladů pro vyhledávání:', error);
        if (!cancelled) setAllSales([]);
      })
      .finally(() => {
        if (!cancelled) setSearchLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, storeOwnerUid, storeId, isSearchMode, canSeeProfit, redactedRefreshTick]);

  const formatDate = formatSaleDate;

  const getPaymentIcon = (method: Sale['paymentMethod']) => {
    switch (method) {
      case 'cash':
        return <DollarSign className="h-4 w-4" />;
      case 'card':
        return <CreditCard className="h-4 w-4" />;
      case 'qr':
        return <QrCode className="h-4 w-4" />;
      default:
        return <CreditCard className="h-4 w-4" />;
    }
  };

  const getPaymentLabel = (method: Sale['paymentMethod']) => {
    switch (method) {
      case 'cash':
        return 'Hotovost';
      case 'card':
        return 'Karta'; // Zahrnuje i SumUp platby
      case 'qr':
        return 'QR kód';
      default:
        return 'Neznámé';
    }
  };

  const getPaymentColor = (method: Sale['paymentMethod']) => {
    switch (method) {
      case 'cash':
        return 'text-green-600 dark:text-green-400';
      case 'card':
        return 'text-brand-600 dark:text-brand-400'; // Zahrnuje i SumUp platby
      case 'qr':
        return 'text-blue-600 dark:text-blue-400';
      default:
        return 'text-gray-600 dark:text-gray-400';
    }
  };

  const [emailCards, setEmailCards] = useState<string[]>([]);
  const email = debouncedSearch.split(/\s+/).find(term => /^[^@]+@[^@]+\.[^@]+$/.test(term));
  useEffect(() => {
    let active = true;
    setEmailCards([]);
    if (email && user && storeOwnerUid && storeId && storeDoc?.loyalty?.programId) {
      posCall<{ ids: string[] }>(storeId, 'receiptEmail', { email }, storeOwnerUid)
        .then(r => { if (active) setEmailCards(r.ids); })
        .catch(() => { /* Lokální hledání zůstává dostupné i offline. */ });
    }
    return () => { active = false; };
  }, [email, user, storeOwnerUid, storeId, storeDoc?.loyalty?.programId]);

  const searchResults = React.useMemo(
    () => isSearchMode ? allSales.filter(receiptMatcher(debouncedSearch, emailCards)) : [],
    [allSales, isSearchMode, debouncedSearch, emailCards],
  );

  const searchTotalPages = Math.max(1, Math.ceil(searchResults.length / ITEMS_PER_PAGE));
  const loadedSales = isSearchMode
    ? searchResults.slice(
        (currentPage - 1) * ITEMS_PER_PAGE,
        currentPage * ITEMS_PER_PAGE
      )
    : isDayMode
      ? daySales
      : pageSales;
  // Filtr testovacích dokladů je jen v rámci načtené stránky/dne/hledání.
  const eetErrorsMode = eetEnabled && eetErrorsOnly;
  // Filtr „chyby EET“ bere doklady z fronty (napříč historií), ne jen z načtené stránky.
  const eetErrorSales = eetErrorsMode
    ? eetQueue
        .filter((sale) => isEetUnsent(sale, minuteNow))
        .sort((a, b) => (toDateLoose(b.createdAt)?.getTime() ?? 0) - (toDateLoose(a.createdAt)?.getTime() ?? 0))
    : [];
  const baseSales = eetErrorsMode ? eetErrorSales : loadedSales;
  const displaySales =
    testFilter === 'all'
      ? baseSales
      : baseSales.filter((sale) => isTestSale(sale) === (testFilter === 'test'));
  // Detail se aktualizuje živě (Odeslat znovu, storno).
  const liveSelectedSale = selectedSale
    ? [...loadedSales, ...eetQueue].find((sale) => sale.id === selectedSale.id) ?? selectedSale
    : null;
  const showTestFilter = testSalesUiEnabled(storeDoc) || testFilter !== 'all' || loadedSales.some(isTestSale);
  const dayHasTestSales = daySales.some(isTestSale);

  const canGoNext = isSearchMode
    ? currentPage < searchTotalPages
    : isDayMode
      ? false
      : hasNextPage;

  const handleSearchChange = (value: string) => {
    setSearch(value);
    if (!value.trim()) {
      setDebouncedSearch('');
      setCurrentPage(1);
      pageCursorsRef.current = [];
      redactedCursorsRef.current = [];
    }
  };

  const handlePrevPage = () => {
    setCurrentPage((prev) => Math.max(1, prev - 1));
  };

  const handleNextPage = () => {
    if (canGoNext) {
      setCurrentPage((prev) => prev + 1);
    }
  };

  const showPagination = isDayMode
    ? false
    : isSearchMode
      ? searchResults.length > ITEMS_PER_PAGE
      : currentPage > 1 || hasNextPage;

  const handleDeleteSale = async (sale: Sale) => {
    if (!user || !storeId) return;
    // EET: reálný doklad se nemaže, jen stornuje (pojistka i mimo tlačítko).
    const removal = saleRemovalPolicy(storeDoc, sale);
    if (removal.action !== 'delete') {
      alert(removal.reason ?? 'Doklad nejde smazat. Použijte Stornovat.');
      throw new Error('delete_blocked');
    }

    try {
      if (!canSeeProfit) {
        await deleteRedactedSales(storeId, storeOwnerUid, [sale.id], {
          reason: 'Doklad smazán',
          adjustSoldCount: true,
        });
        console.log('✅ Doklad úspěšně smazán:', sale.id);
        return;
      }

      const saleRef = doc(db, 'users', storeOwnerUid, 'stores', storeId, 'sales', sale.id);
      if (sale.loyalty) {
        // Smazání a pokyn k vrácení bodů v jednom zápisu; vrácení pak doběhne na serveru.
        const batch = writeBatch(db);
        batch.delete(saleRef);
        batch.set(doc(db, 'users', storeOwnerUid, 'stores', storeId, 'state', 'loyalty', 'loyaltyOutbox', sale.id), { op: 'reverse', saleId: sale.id, reason: 'Doklad smazán', at: serverTimestamp() });
        await batch.commit();
        void reverseSale(storeId, sale.id, 'Doklad smazán', storeOwnerUid);
      } else {
        await deleteDoc(saleRef);
      }

      for (const item of filterCatalogCartItems(sale.items)) {
        const productRef = doc(db, 'users', storeOwnerUid, 'stores', storeId, 'products', item.productId);
        await updateDoc(productRef, {
          soldCount: increment(-item.quantity),
        });
      }

      console.log('✅ Doklad úspěšně smazán:', sale.id);
    } catch (error) {
      console.error('❌ Chyba při mazání dokladu:', error);
      alert('Chyba při mazání dokladu. Zkuste to znovu.');
      throw error;
    }
  };

  const handleResendEet = async (saleId: string) => {
    const r = await sendSaleToEet(storeId, saleId, storeOwnerUid);
    setSelectedSale((current) =>
      current && current.id === saleId ? { ...current, receiptNo: r.receiptNo ?? current.receiptNo, eet: (r.eet as Sale['eet']) ?? current.eet } : current
    );
    notifyStoreSalesChanged(storeId);
  };

  const handleStornoSale = async (sale: Sale) => {
    await stornoSaleRequest(storeId, sale.id, storeOwnerUid);
    notifyStoreSalesChanged(storeId);
  };

  const handleOpenReceiptPdf = async (sale: Sale) => {
    if (generatingPdfForSaleId) return;
    setGeneratingPdfForSaleId(sale.id);
    try {
      const pdfBlob = await generateReceiptPdfBlob(sale, {
        name: storeDoc?.name,
        companyName: storeDoc?.companyName,
        ico: storeDoc?.ico,
        companyAddress: storeDoc?.companyAddress,
        dic: storeDoc?.dic,
        eet: storeDoc?.eet,
      });

      const objectUrl = URL.createObjectURL(pdfBlob);
      const openedWindow = window.open(objectUrl, '_blank', 'noopener,noreferrer');
      if (!openedWindow) {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = `doklad-${sale.receiptNo || sale.documentId || sale.id}.pdf`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      }
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (error) {
      console.error('❌ Chyba při generování PDF dokladu:', error);
      alert('Nepodařilo se vygenerovat PDF doklad. Zkuste to prosím znovu.');
    } finally {
      setGeneratingPdfForSaleId(null);
    }
  };

  const handleDownloadDayReport = async () => {
    if (!filterDate || generatingDayPdf) return;
    if (daySales.length === 0) {
      alert('Za vybraný den nejsou žádné doklady ke stažení.');
      return;
    }
    setGeneratingDayPdf(true);
    try {
      const pdfBlob = await generateDailySalesReportPdfBlob(
        daySales,
        {
          companyName: storeDoc?.companyName,
          ico: storeDoc?.ico,
          companyAddress: storeDoc?.companyAddress,
          dic: storeDoc?.dic,
        },
        filterDate,
        { includeTest: includeTestInDayPdf }
      );

      const objectUrl = URL.createObjectURL(pdfBlob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `doklady-${format(filterDate, 'yyyy-MM-dd')}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (error) {
      console.error('❌ Chyba při generování seznamu dokladů:', error);
      alert('Nepodařilo se vygenerovat PDF se seznamem dokladů. Zkuste to prosím znovu.');
    } finally {
      setGeneratingDayPdf(false);
    }
  };

  if (pageLoading && !isSearchMode && pageSales.length === 0) {
    return <ListSkeleton label="Načítám doklady" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
          Doklady
        </h2>
        <div className="flex items-center gap-2 md:gap-3">
          <div className="hidden sm:block text-sm text-gray-500 dark:text-gray-400">
            {isSearchMode
              ? searchLoading
                ? 'Načítám doklady pro vyhledávání…'
                : `${searchResults.length} nalezených dokladů`
              : isDayMode
                ? dayLoading
                  ? 'Načítám doklady za den…'
                  : `${daySales.length} dokladů za den`
                : `Strana ${currentPage}${displaySales.length > 0 ? ` · ${displaySales.length} dokladů` : ''}`}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMenu((visible) => !visible)}
              ref={menuButtonRef}
              aria-expanded={showMenu}
              aria-haspopup="menu"
              aria-label="Menu dokladů"
              className="w-10 h-10 md:w-auto md:px-3 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 active:bg-gray-100 dark:active:bg-gray-600 transition-colors flex items-center justify-center md:gap-2 text-gray-600 dark:text-gray-300 text-sm"
            >
              <svg className="h-4 w-4 md:h-5 md:w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
              <span className="hidden md:inline">Menu</span>
            </button>

            {showMenu && (
              <div
                ref={menuDropdownRef}
                role="menu"
                className="absolute top-full right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-xl shadow-2xl z-50"
              >
                <div className="min-w-0 p-4">
                  <label htmlFor="receipts-day-filter" className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    <Calendar className="h-5 w-5 text-brand-600 dark:text-brand-400" />
                    Doklady za den
                  </label>
                  <input
                    id="receipts-day-filter"
                    type="date"
                    value={filterDate ? format(filterDate, 'yyyy-MM-dd') : ''}
                    onChange={(e) => {
                      const value = e.target.value;
                      setFilterDate(value ? new Date(`${value}T00:00:00`) : null);
                      setCurrentPage(1);
                    }}
                    disabled={isSearchMode}
                    className="receipts-day-input block w-full min-w-0 max-w-full box-border px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-brand-500 focus:border-transparent disabled:opacity-50 disabled:cursor-not-allowed"
                  />

                  {isDayMode && (
                    <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                      {format(filterDate as Date, 'EEEE, d. MMMM yyyy', { locale: cs })}
                    </p>
                  )}

                  <div className="mt-4 pt-3 border-t border-gray-200 dark:border-gray-700 space-y-1">
                    <button
                      type="button"
                      onClick={handleDownloadDayReport}
                      disabled={!isDayMode || dayLoading || generatingDayPdf || daySales.length === 0}
                      className="w-full text-left px-3 py-3 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center text-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                    >
                      <span className="w-8 flex items-center justify-center flex-shrink-0">
                        {generatingDayPdf ? (
                          <Loader2 className="h-5 w-5 text-brand-600 dark:text-brand-400 animate-spin" />
                        ) : (
                          <Download className="h-5 w-5 text-brand-600 dark:text-brand-400" />
                        )}
                      </span>
                      <span>{generatingDayPdf ? 'Generuji PDF…' : 'Stáhnout seznam dokladů (PDF)'}</span>
                    </button>

                    {isDayMode && dayHasTestSales && (
                      <label className="w-full px-3 py-2 rounded-lg flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                        <span className="w-8 flex items-center justify-center flex-shrink-0">
                          <input
                            type="checkbox"
                            checked={includeTestInDayPdf}
                            onChange={(e) => setIncludeTestInDayPdf(e.target.checked)}
                            className="h-4 w-4 rounded border-gray-300 text-orange-500 focus:ring-orange-500"
                          />
                        </span>
                        <span>Zahrnout i testovací prodeje</span>
                      </label>
                    )}

                    {isDayMode && (
                      <button
                        type="button"
                        onClick={() => setFilterDate(null)}
                        className="w-full text-left px-3 py-3 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center text-sm"
                      >
                        <span className="w-8 flex items-center justify-center flex-shrink-0">
                          <X className="h-5 w-5 text-gray-500 dark:text-gray-400" />
                        </span>
                        <span>Zrušit filtr dne</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <input
          value={search}
          onChange={(e) => handleSearchChange(e.target.value)}
          data-tour="doklady"
          placeholder="Číslo, jméno, e-mail, platba, zboží, částka…"
          className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
        />
        {(showTestFilter || eetEnabled) && (
          <div className="flex flex-wrap items-center gap-2 md:flex-nowrap md:shrink-0">
            {showTestFilter && (
              <div
                role="radiogroup"
                aria-label="Filtr testovacích dokladů"
                className="flex flex-1 md:flex-none p-1 gap-1 rounded-lg bg-gray-100 dark:bg-gray-700"
              >
                {(
                  [
                    ['all', 'Všechny'],
                    ['real', 'Reálné'],
                    ['test', 'Testovací'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={testFilter === value}
                    onClick={() => setTestFilter(value)}
                    className={`flex-1 md:flex-none px-3 py-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors ${
                      testFilter === value
                        ? value === 'test'
                          ? 'bg-orange-500 text-white shadow-sm'
                          : 'bg-brand-600 text-white shadow-sm'
                        : 'text-gray-700 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-600'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {eetEnabled && (
              <button
                type="button"
                onClick={() => setEetErrorsOnly((v) => !v)}
                aria-pressed={eetErrorsOnly}
                className={`shrink-0 px-3 py-3 rounded-lg border text-sm font-medium whitespace-nowrap transition-colors ${
                  eetErrorsOnly
                    ? 'bg-red-600 border-red-600 text-white'
                    : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                }`}
              >
                Chyby EET
              </button>
            )}
          </div>
        )}
      </div>

      {eetEnabled && !eetErrorsOnly && (
        <EetQueueBanner sales={eetQueue} now={minuteNow} onShow={() => setEetErrorsOnly(true)} />
      )}

      {(searchLoading && isSearchMode) || (dayLoading && isDayMode) ? (
        <div role="status" aria-busy="true">
          <span className="sr-only">{isDayMode ? 'Načítám doklady za vybraný den…' : 'Prohledávám všechny doklady…'}</span>
          <ListRowsSkeleton rows={5} />
        </div>
      ) : displaySales.length === 0 ? (
        <div className="text-center py-12">
          <Receipt className="h-16 w-16 text-gray-400 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
            {isSearchMode
              ? 'Nenalezeny žádné doklady'
              : isDayMode
                ? 'Za vybraný den nejsou žádné doklady'
                : pageSales.length === 0
                  ? 'Zatím nejsou žádné doklady'
                  : 'Nenalezeny žádné doklady'}
          </h3>
          <p className="text-gray-600 dark:text-gray-400">
            {isSearchMode
              ? 'Zkuste upravit hledaný výraz'
              : isDayMode
                ? 'Zvolte jiný den nebo zrušte filtr'
                : 'Po prvním prodeji se zde zobrazí doklady'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <AnimatePresence>
            {displaySales.map((sale, index) => (
              <motion.div
                key={sale.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.1 }}
                className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-700 p-5 hover:shadow-md transition-all duration-200 select-text"
              >
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center">
                    <Receipt className="h-5 w-5 text-brand-600 mr-2" />
                    <span className="text-sm font-medium text-gray-500 dark:text-gray-400">
                      {(eetEnabled && sale.receiptNo) || sale.documentId || `#${sale.id.slice(-8)}`}
                    </span>
                    {eetEnabled ? <EetBadge sale={sale} className="ml-2" /> : isTestSale(sale) && <TestBadge className="ml-2" />}
                  </div>
                  <div className="flex items-center text-sm text-gray-700 dark:text-gray-300">
                    <div className={getPaymentColor(sale.paymentMethod)}>
                      {getPaymentIcon(sale.paymentMethod)}
                    </div>
                    <span className="ml-1">{getPaymentLabel(sale.paymentMethod)}</span>
                  </div>
                </div>

                <div className="mb-4">
                  <div className="flex items-center text-sm text-gray-700 dark:text-gray-300 mb-2">
                    <Calendar className="h-4 w-4 mr-2" />
                    {formatDate(sale.createdAt)}
                  </div>
                  {sale.customerName && (
                    <div className="text-sm text-gray-700 dark:text-gray-300 mb-2">
                      <span className="text-gray-500 dark:text-gray-400 mr-2">Jméno:</span>
                      <span className="font-medium">{sale.customerName}</span>
                    </div>
                  )}
                  <div className="text-2xl font-bold text-gray-900 dark:text-white">
                    {sale.currency === 'EUR' ? 
                      `${sale.totalAmount.toFixed(2)} €` : 
                      `${sale.totalAmount} Kč`
                    }
                    {sale.currency === 'EUR' && sale.originalAmountCZK && (
                      <span className="text-sm text-gray-500 ml-2">
                        ({sale.originalAmountCZK} Kč)
                      </span>
                    )}
                  </div>
                  {typeof sale.tipAmount === 'number' && sale.tipAmount > 0 && (
                    <div className="text-sm text-amber-700 dark:text-amber-300 mt-1">
                      vč. spropitného{' '}
                      {sale.currency === 'EUR'
                        ? `${sale.tipAmount.toFixed(2)} €`
                        : `${sale.tipAmount} Kč`}
                    </div>
                  )}
                  <div className="text-sm text-gray-500 dark:text-gray-400">
                    {pluralPolozka(sale.items.length)}
                    {sale.loyalty && ` · karta: ${sale.loyalty.label}`}
                  </div>
                  {sale.paymentMethod === 'card' && sale.sumUpData?.sumUpTxCode && (
                    <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      <span className="text-gray-400 mr-1">SumUp:</span>
                      <span className="font-mono">{sale.sumUpData.sumUpTxCode}</span>
                    </div>
                  )}
                </div>

                <div className="flex space-x-2">
                  <button
                    onClick={() => handleOpenReceiptPdf(sale)}
                    disabled={generatingPdfForSaleId === sale.id}
                    className="flex-1 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 py-2 px-3 rounded-lg font-medium hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors flex items-center justify-center disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {generatingPdfForSaleId === sale.id ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600 dark:border-blue-400 mr-2"></div>
                        Generuji…
                      </>
                    ) : (
                      <>PDF</>
                    )}
                  </button>
                  <button
                    onClick={() => setSelectedSale(sale)}
                    className="flex-1 bg-brand-50 dark:bg-brand-900/20 text-brand-600 dark:text-brand-400 py-2 px-4 rounded-lg font-medium hover:bg-brand-100 dark:hover:bg-brand-900/40 transition-colors flex items-center justify-center"
                  >
                    <Eye className="h-4 w-4 mr-2" />
                    {isTestSale(sale) ? 'Detail' : 'Detail a sdílení'}
                  </button>
                  {canRefund && (() => {
                    const removal = saleRemovalPolicy(storeDoc, sale);
                    if (removal.action === 'storno') {
                      return (
                        <button
                          onClick={() => setSaleToStorno(sale)}
                          title="Stornovat"
                          aria-label="Stornovat"
                          className="bg-orange-50 dark:bg-orange-900/20 text-orange-600 dark:text-orange-400 py-2 px-4 rounded-lg font-medium hover:bg-orange-100 dark:hover:bg-orange-900/40 transition-colors flex items-center justify-center"
                        >
                          <RotateCcw className="h-4 w-4" />
                        </button>
                      );
                    }
                    if (removal.action === 'none') return null;
                    return (
                      <button
                        onClick={() => setSaleToDelete(sale)}
                        className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 py-2 px-4 rounded-lg font-medium hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors flex items-center justify-center"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    );
                  })()}
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      {showPagination && (
        <div className="flex items-center justify-center mt-6">
          <div className="flex items-center gap-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-2 shadow-sm">
            <button
              onClick={handlePrevPage}
              disabled={currentPage === 1 || pageLoading || searchLoading}
              className="px-3 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent transition-colors flex items-center"
            >
              <ChevronLeft className="h-4 w-4 mr-1" />
              Předchozí
            </button>

            <div className="px-3 text-sm font-medium text-gray-600 dark:text-gray-300">
              {isSearchMode
                ? `Strana ${currentPage} z ${searchTotalPages}`
                : `Strana ${currentPage}`}
            </div>

            <button
              onClick={handleNextPage}
              disabled={!canGoNext || pageLoading || searchLoading}
              className="px-3 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent transition-colors flex items-center"
            >
              Další
              <ChevronRight className="h-4 w-4 ml-1" />
            </button>
          </div>
        </div>
      )}

      {/* Sale Detail Modal */}
      <AnimatePresence>
        {selectedSale && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4"
            onClick={() => setSelectedSale(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto select-text"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="border-b border-gray-100 dark:border-gray-700 px-5 py-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                    Doklad {selectedSale.documentId}
                    {isTestSale(selectedSale) && <TestBadge className="ml-2 align-middle" />}
                  </h3>
                  <button
                    onClick={() => setSelectedSale(null)}
                    aria-label="Zavřít doklad" className="p-2 text-gray-500 hover:text-gray-700 dark:text-gray-300"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              <div className="p-6">
                <div className="space-y-4">
                  {eetEnabled && selectedSale.receiptNo && (
                    <div className="flex justify-between items-center">
                      <span className="text-gray-600 dark:text-gray-400">Číslo dokladu:</span>
                      <span className="font-mono font-medium text-gray-900 dark:text-white">{selectedSale.receiptNo}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center">
                    <span className="text-gray-600 dark:text-gray-400">Datum:</span>
                    <span className="font-medium text-gray-900 dark:text-white">{formatDate(selectedSale.createdAt)}</span>
                  </div>
                  {selectedSale.customerName && (
                    <div className="flex justify-between items-center">
                      <span className="text-gray-600 dark:text-gray-400">Jméno:</span>
                      <span className="font-medium text-gray-900 dark:text-white">{selectedSale.customerName}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center">
                    <span className="text-gray-600 dark:text-gray-400">Způsob platby:</span>
                    <span className="font-medium text-gray-900 dark:text-white">{getPaymentLabel(selectedSale.paymentMethod)}</span>
                  </div>
                  {selectedSale.paymentMethod === 'card' && selectedSale.sumUpData?.sumUpTxCode && (
                    <div className="flex justify-between items-center">
                      <span className="text-gray-600 dark:text-gray-400">SumUp kód:</span>
                      <span className="font-mono text-sm text-gray-900 dark:text-white">{selectedSale.sumUpData.sumUpTxCode}</span>
                    </div>
                  )}
                  <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
                    <h4 className="font-medium text-gray-900 dark:text-white mb-3">Položky:</h4>
                    <div className="space-y-2">
                      {(selectedSale.items as any[]).filter(i => !i.parentItemId).map((item: any, index: number) => {
                        const children = (selectedSale.items as any[]).filter(c => c.parentItemId === item.itemId);
                        return (
                          <div key={index}>
                            <div className="flex justify-between items-center text-sm">
                              <span className="text-gray-700 dark:text-gray-300">
                                {item.productName} × {item.quantity}
                                {typeof item.vatRate === 'number' && (
                                  <span className="ml-1.5 text-xs text-gray-500 dark:text-gray-400">DPH {item.vatRate} %</span>
                                )}
                              </span>
                              <span className="font-medium text-gray-900 dark:text-white">
                                {item.price * item.quantity} Kč
                              </span>
                            </div>
                            {children.length > 0 && (
                              <div className="mt-1 pl-3 border-l border-gray-300 dark:border-gray-600 space-y-1">
                                {children.map((ch, cidx) => (
                                  <div key={cidx} className="flex justify-between items-center text-xs">
                                    <span className="text-gray-600 dark:text-gray-400">
                                      + {ch.productName} × {ch.quantity}
                                      {typeof ch.vatRate === 'number' && <span className="ml-1.5 text-gray-500">DPH {ch.vatRate} %</span>}
                                    </span>
                                    <span className="text-gray-700 dark:text-gray-300">{ch.price * ch.quantity} Kč</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="border-t border-gray-200 dark:border-gray-700 pt-4 space-y-2">
                    {saleDiscountRows(selectedSale).map((d, i) => (
                      <div key={i} className="flex justify-between items-center gap-3 text-sm text-green-700 dark:text-green-400">
                        <span>{d.label}:</span>
                        <span className="whitespace-nowrap">{d.amount > 0 ? '-' : '+'}{Math.abs(d.amount).toFixed(2)} Kč</span>
                      </div>
                    ))}
                    {typeof selectedSale.tipAmount === 'number' && selectedSale.tipAmount > 0 && (
                      <div className="flex justify-between items-center text-sm text-amber-700 dark:text-amber-300">
                        <span>Spropitné:</span>
                        <span>
                          {selectedSale.currency === 'EUR'
                            ? `${selectedSale.tipAmount.toFixed(2)} €`
                            : `${selectedSale.tipAmount} Kč`}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between items-center text-lg font-bold text-gray-900 dark:text-white">
                      <span>Celkem:</span>
                      <span>
                        {selectedSale.currency === 'EUR' ? 
                          `${selectedSale.totalAmount.toFixed(2)} €` : 
                          `${selectedSale.totalAmount} Kč`
                        }
                        {selectedSale.currency === 'EUR' && selectedSale.originalAmountCZK && (
                          <span className="text-sm text-gray-500 ml-2">
                            ({selectedSale.originalAmountCZK} Kč)
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                  {liveSelectedSale?.returnedUnits && <p className="text-sm text-amber-700 dark:text-amber-300">Vráceno {liveSelectedSale.returnedUnits.reduce((sum, n) => sum + n, 0)} ks z tohoto dokladu</p>}
                  {receiptEan(selectedSale.documentId) && <div className="flex justify-between text-sm text-gray-500 dark:text-gray-400"><span>EAN dokladu</span><span className="font-mono">{receiptEan(selectedSale.documentId)}</span></div>}
                  {!isTestSale(selectedSale) && <ReceiptShare key={selectedSale.id} saleId={selectedSale.id} storeId={storeId} ownerUid={storeOwnerUid} />}
                  <SaleLoyaltyDetail storeId={storeId} link={storeDoc?.loyalty} sale={liveSelectedSale ?? selectedSale} />
                  {isVatSale(selectedSale) && <VatSummaryTable sale={selectedSale} />}
                  {eetEnabled && liveSelectedSale && (
                    <EetSaleDetail sale={liveSelectedSale} store={storeDoc} onResend={handleResendEet} />
                  )}
                  <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
                    <div className="flex space-x-2">
                      <button
                        onClick={() => handleOpenReceiptPdf(liveSelectedSale ?? selectedSale)}
                        disabled={generatingPdfForSaleId === selectedSale.id}
                        className="w-full bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 py-2.5 px-4 rounded-lg font-medium hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors flex items-center justify-center disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {generatingPdfForSaleId === selectedSale.id ? (
                          <>
                            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600 dark:border-blue-400 mr-2"></div>
                            Generuji…
                          </>
                        ) : (
                          <>Otevřít PDF</>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {saleToDelete && (
          <DeleteSaleModal
            key={saleToDelete.id}
            sale={saleToDelete}
            onClose={() => setSaleToDelete(null)}
            onDelete={handleDeleteSale}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {saleToStorno && (
          <StornoSaleModal
            key={saleToStorno.id}
            receiptLabel={saleToStorno.receiptNo || saleToStorno.documentId || saleToStorno.id}
            amountLabel={saleToStorno.currency === 'EUR' ? `${saleToStorno.totalAmount.toFixed(2)} €` : `${saleToStorno.totalAmount} Kč`}
            isCash={saleToStorno.paymentMethod === 'cash'}
            onClose={() => setSaleToStorno(null)}
            onStorno={() => handleStornoSale(saleToStorno)}
          />
        )}
      </AnimatePresence>
    </div>
  );
};

/** Rekapitulace DPH daňového dokladu (plátce). Doklady bez sazeb ji nemají. */
const VatSummaryTable: React.FC<{ sale: Sale }> = ({ sale }) => {
  const vat = computeVatBreakdown(sale);
  return (
    <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
      <h4 className="font-medium text-gray-900 dark:text-white mb-2">Rekapitulace DPH</h4>
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-xs text-gray-500 dark:text-gray-400">
            <th className="text-left font-medium pb-1">Sazba</th>
            <th className="text-right font-medium pb-1">Základ</th>
            <th className="text-right font-medium pb-1">DPH</th>
            <th className="text-right font-medium pb-1">Celkem</th>
          </tr>
        </thead>
        <tbody className="text-gray-700 dark:text-gray-300">
          {vat.rows.map((row) => (
            <tr key={row.rate}>
              <td>{row.rate} %</td>
              <td className="text-right">{formatVatAmount(row.base)}</td>
              <td className="text-right">{formatVatAmount(row.vat)}</td>
              <td className="text-right">{formatVatAmount(row.gross)}</td>
            </tr>
          ))}
          {vat.rows.length > 1 && (
            <tr className="font-semibold text-gray-900 dark:text-white">
              <td>Celkem</td>
              <td className="text-right">{formatVatAmount(vat.base)}</td>
              <td className="text-right">{formatVatAmount(vat.vat)}</td>
              <td className="text-right">{formatVatAmount(vat.gross)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Částky v Kč{sale.tipAmount ? ', bez spropitného' : ''}.</p>
    </div>
  );
};
