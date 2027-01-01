'use client';

import { useStoreOwnerUid, useStorePermission } from '@/contexts/StoreContext';
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { cartItemVatFields, isValidVatRate, isVatPayer, type VatRate } from '@/lib/vat';
import { collection, query, orderBy, limit, onSnapshot, addDoc, serverTimestamp, deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Product, CartItem, PendingPurchase, Sale } from '@/types';
import { autoPrintOptions, autoPrintReceipt, printReceipt, PRINT_ERROR_EVENT } from '@/lib/receiptPrinter';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, ShoppingCart, CreditCard, DollarSign, AlertCircle, Package, Pin, PinOff, CheckCircle, X, Plus, ChevronUp, ChevronDown, Printer, ScanBarcode, UserRound, Calculator, LayoutGrid } from 'lucide-react';
import { DiscountModal } from './DiscountModal';
import { QuickSaleKeypad } from './QuickSaleKeypad';
import {
  addQuickSaleItemToCart,
  buildQuickSaleCartItem,
  formatPosCzk,
  isQuickSaleItem,
  roundCzk,
} from './quickSale';
import { isEetEnabled } from '@/lib/eet/flags';
import { eetAuthHeaders, retryMyEetQueue } from '@/lib/eetClient';
import { saveEetFallbackSale } from '@/lib/sumupFallback';
import { reconcileSumUpPayment, sweepPendingSumUpPayments } from '@/lib/sumupPending';
import {
  clearPendingSumUpPayment,
  readPendingSumUpPayment,
  shouldVerifySumUpOnReturn,
  stripSumUpHandoffParams,
} from '@/lib/browserReturn';
import { EetQueueBanner } from '@/components/eet/EetQueueBanner';
import { EetCertificateBanner } from '@/components/eet/EetCertificateBanner';
import { EetResultHost, type EetResultSource } from '@/components/eet/EetResultHost';
import { useEetQueue, useMinuteTick } from '@/components/eet/useEetQueue';
import { PosSkeleton } from '@/components/ui/Skeleton';
import { barcodeKey, buildBarcodeIndex, cleanBarcode } from '@/lib/ean';
import { useHardwareScanner } from '@/hooks/useHardwareScanner';
import { loadBarcodeScanner, prefetchBarcodeScanner } from './scanner/lazy';
import { scanFeedback, unlockScanAudio } from './scanner/feedback';
import type { ScanOutcome, ScannerCartLine } from './scanner/BarcodeScanner';
import { usePosLoyalty } from '@/components/loyalty/pos/usePosLoyalty';
import { stripCostFromCartItems } from '@/lib/employees/cartSanitize';
import { fetchRedactedProducts, notifyStoreSalesChanged, onStoreProductsChanged } from '@/lib/employees/storeDataClient';

const CheckoutModal = dynamic(
  () => import('./CheckoutModal').then((m) => ({ default: m.CheckoutModal })),
  { ssr: false }
);
const PinnedProductsGrid = dynamic(
  () => import('./PinnedProductsGrid').then((m) => ({ default: m.PinnedProductsGrid })),
  { ssr: false }
);
const SelectExtrasModal = dynamic(
  () => import('./SelectExtrasModal').then((m) => ({ default: m.SelectExtrasModal })),
  { ssr: false }
);
const ReceiptReturn = dynamic(() => import('./ReceiptActions').then(m => m.ReceiptReturn), { ssr: false });
const BarcodeScanner = dynamic(loadBarcodeScanner, { ssr: false });

const CART_SAVE_DEBOUNCE_MS = 400;
/** Mezera mezi přidáními stejného produktu – po delší pauze začíná badge znovu od 1× */
const CART_ADD_BURST_GAP_MS = 900;
const CART_ADD_HIGHLIGHT_MS = 500;

/** Stabilní obrys bez ring-offset — na mobilu neposouvá layout při highlightu */
const productPickButtonClass = (isHighlighted: boolean) =>
  `relative overflow-visible ring-2 ring-inset touch-target transition-colors duration-200 ${
    isHighlighted
      ? 'ring-brand-500 bg-brand-50 dark:bg-brand-900/10'
      : 'ring-transparent'
  }`;

type AddedProductHighlight = { productId: string; count: number };

const ProductAddedBadge: React.FC<{ count: number; positionClassName?: string }> = ({
  count,
  positionClassName = 'top-1.5 right-1.5',
}) => (
  <motion.span
    key={count}
    initial={{ opacity: 0, scale: 0.8 }}
    animate={{ opacity: 1, scale: 1 }}
    transition={{ duration: 0.15, ease: 'easeOut' }}
    className={`pointer-events-none absolute z-10 rounded-md bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold leading-none tracking-tight text-white shadow-sm ring-1 ring-brand-400/30 dark:bg-brand-500 dark:ring-brand-300/20 ${positionClassName}`}
    aria-hidden
  >
    {count}×
  </motion.span>
);

/** Srozumitelná zpráva místo technické chyby Web Bluetooth (často anglicky). */
function friendlyPrintError(message: string): string {
  const known = [
    'Tento prohlížeč neumí Bluetooth',
    'Tiskárna nemá zapisovatelnou',
  ];
  if (known.some((k) => message.startsWith(k))) return message;
  if (/cancel/i.test(message)) return 'Výběr tiskárny byl zrušen.';
  return 'Tiskárna je vypnutá, mimo dosah nebo odpojená. Zapněte ji a zkuste to znovu.';
}

export interface CounterSale {
  cart: CartItem[];
  replaceCart: (items: CartItem[]) => void;
  clear: () => void;
  discount: PendingPurchase['discount'];
  setDiscount: (discount: NonNullable<PendingPurchase['discount']> | null) => void;
  finalAmount: number;
  discountAmount: number;
  loyalty: ReturnType<typeof usePosLoyalty>;
  checkout: () => void;
  postpone: () => void;
  modalOpen: boolean;
  closeScanner?: () => void;
}

interface POSSystemProps {
  restaurantCounter?: (sale: CounterSale) => React.ReactNode;
  storeId: string;
  storeName: string;
}

export const POSSystem: React.FC<POSSystemProps> = ({ storeId, storeName, restaurantCounter }) => {
  const PENDING_PURCHASES_LIMIT = 20;
  const { user } = useAuth();
  const storeOwnerUid = useStoreOwnerUid() ?? '';
  const allowReturns = useStorePermission('posRefund');
  const allowDiscounts = useStorePermission('posDiscount');
  const allowPinning = useStorePermission('catalogManage');
  const canSeeProfit = useStorePermission('reportsProfit');
  const canReadSales = useStorePermission('receiptsView') || useStorePermission('reportsView') || useStorePermission('dispatchManage');
  const storeDoc = useStore();
  const [products, setProducts] = useState<Product[]>([]);
  /** Nákupní ceny jen v paměti pro majitele/oprávněné (nikdy se neukládají do sdíleného košíku). */
  const productCostsRef = useRef<Map<string, number>>(new Map());
  const [cart, setCart] = useState<CartItem[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [showCheckout, setShowCheckout] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAllProducts, setShowAllProducts] = useState(false);
  const [posInputMode, setPosInputMode] = useState<'products' | 'keypad'>('products');
  const [showMenu, setShowMenu] = useState(false);
  const [showDiscountModal, setShowDiscountModal] = useState(false);
  const [returnDialog, setReturnDialog] = useState(false);
  const [isReturnMode, setIsReturnMode] = useState(false);
  const [discount, setDiscount] = useState<{ type: 'percentage' | 'amount'; value: number } | null>(null);
  const [pendingPurchases, setPendingPurchases] = useState<PendingPurchase[]>([]);
  const [pendingPurchasesExpanded, setPendingPurchasesExpanded] = useState(true);
  const [showPinnedManager, setShowPinnedManager] = useState(false);
  const pinnedProductIds = storeDoc?.pinnedProductIds ?? [];
  const [pinnedSearchTerm, setPinnedSearchTerm] = useState('');
  const [showSelectExtras, setShowSelectExtras] = useState(false);
  const [extrasParentItemId, setExtrasParentItemId] = useState<string | null>(null);
  const [addedHighlight, setAddedHighlight] = useState<AddedProductHighlight | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  /** Krátké oznámení po načtení kódu ruční čtečkou (mimo kamerovou čtečku). */
  const [scanToast, setScanToast] = useState<{ id: number; ok: boolean; text: string } | null>(null);
  const scanToastTimerRef = useRef<number | null>(null);
  /** Odpočet popupu úspěšné platby; null = popup skrytý */
  const [successPopupCountdown, setSuccessPopupCountdown] = useState<number | null>(null);
  const [failedPrint, setFailedPrint] = useState<{ sale: Sale; message: string } | null>(null);
  const [retryingPrint, setRetryingPrint] = useState(false);
  const storeDocRef = useRef(storeDoc);
  storeDocRef.current = storeDoc;
  // Věrnostní karty: bez zapnutého programu se nic nenačítá ani nepočítá.
  const loyalty = usePosLoyalty({ storeId, ownerUid: storeOwnerUid, link: storeDoc?.loyalty, cart, products, discount, ready: !loading });
  const clearLoyalty = loyalty.clear;
  /** EET 2.0: okno s výsledkem evidence (jen při zapnutém EET). */
  const [eetResultSource, setEetResultSource] = useState<EetResultSource | null>(null);
  /** Čas posledního zpracovaného PAYMENT_SUCCESS – deduplikace zpráv z více kanálů */
  const paymentSuccessHandledAtRef = useRef(0);
  /** Zobrazení úspěchu platby (nastavuje posluchač níže) – sdílí ho i předání z Bluefy. */
  const paymentSuccessFnRef = useRef<((saleId?: string | null) => void) | null>(null);
  const sumUpVerifyingRef = useRef(false);
  const sumUpRerunRef = useRef(false);
  const sumUpSweepDoneRef = useRef(false);
  const verifyPendingSumUpRef = useRef<((hint?: { txCode: string | null } | null) => Promise<void>) | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const pendingHighlightRef = useRef<AddedProductHighlight | null>(null);
  const addBurstRef = useRef<Map<string, { count: number; lastAt: number }>>(new Map());
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const menuDropdownRef = useRef<HTMLDivElement | null>(null);
  const cartColumnRef = useRef<HTMLDivElement | null>(null);
  const cartColumnHeightRef = useRef<number | null>(null);

  /** Na mobilu dorovná scroll, když košík nahoře změní výšku — produkty zůstanou na místě */
  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.matchMedia('(max-width: 1023px)').matches) return;

    const column = cartColumnRef.current;
    if (!column) return;

    const newHeight = column.offsetHeight;
    const prevHeight = cartColumnHeightRef.current;
    cartColumnHeightRef.current = newHeight;
    if (prevHeight === null) return;

    const delta = newHeight - prevHeight;
    if (delta === 0) return;

    const scrollRoot =
      document.getElementById('__next') ?? document.documentElement;
    if (scrollRoot.scrollTop <= 0) return;

    scrollRoot.scrollTop += delta;
  }, [cart, discount, isReturnMode, loyalty.customer, loyalty.conflict, loyalty.result]);

  // Funkce pro normalizaci diakritiky
  const normalizeText = (text: string): string => {
    return text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // Odstraní diakritiku
      .toLowerCase();
  };

  // Firestore perzistence košíku (per uživatel a prodejna)
  const suppressNextSaveRef = useRef(false);
  const hasLoadedCartRef = useRef(false);
  const cartPersistGenerationRef = useRef(0);
  const cartSaveTimerRef = useRef<number | null>(null);
  const skipCartSnapshotRef = useRef(false);
  /** Každá lokální změna košíku; snapshot z Firestore nesmí přepsat novější stav. */
  const cartRevisionRef = useRef(0);
  const lastSavedRevisionRef = useRef(0);

  const bumpCartRevision = () => {
    cartRevisionRef.current += 1;
  };

  const persistCartToFirestore = useCallback(
    async (items: CartItem[], generationAtCall?: number) => {
      if (!storeOwnerUid || !storeId) return;
      if (
        generationAtCall !== undefined &&
        generationAtCall !== cartPersistGenerationRef.current
      ) {
        return;
      }

      const cartDocRef = doc(db, 'users', storeOwnerUid, 'stores', storeId, 'state', 'cart');
      if (items.length === 0) {
        await deleteDoc(cartDocRef);
        return;
      }
      await setDoc(
        cartDocRef,
        {
          items: stripCostFromCartItems(items),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    },
    [storeOwnerUid, storeId]
  );

  const clearCartState = useCallback(async () => {
    const generationAtClear = ++cartPersistGenerationRef.current;
    const revisionAtClear = ++cartRevisionRef.current;
    if (cartSaveTimerRef.current !== null) {
      window.clearTimeout(cartSaveTimerRef.current);
      cartSaveTimerRef.current = null;
    }
    suppressNextSaveRef.current = true;
    setCart([]);

    if (!storeOwnerUid || !storeId) return;

    try {
      await persistCartToFirestore([], generationAtClear);
      if (revisionAtClear === cartRevisionRef.current) {
        lastSavedRevisionRef.current = revisionAtClear;
      }
    } catch (error) {
      console.error('❌ Chyba při mazání košíku ve Firestore:', error);
    }
  }, [user, storeId, persistCartToFirestore]);

  // Odběr košíku z Firestore
  useEffect(() => {
    if (!user || !storeOwnerUid || !storeId) return;

    const cartDocRef = doc(db, 'users', storeOwnerUid, 'stores', storeId, 'state', 'cart');
    const unsubscribe = onSnapshot(cartDocRef, (snapshot) => {
      if (skipCartSnapshotRef.current) return;

      const data = snapshot.data();
      const items: CartItem[] =
        snapshot.exists() && data && Array.isArray(data.items) ? stripCostFromCartItems(data.items) : [];

      if (!hasLoadedCartRef.current) {
        suppressNextSaveRef.current = true;
        setCart(items);
        hasLoadedCartRef.current = true;
        lastSavedRevisionRef.current = cartRevisionRef.current;
        return;
      }

      if (cartRevisionRef.current > lastSavedRevisionRef.current) {
        return;
      }

      suppressNextSaveRef.current = true;
      setCart(items);
    }, (error) => {
      console.error('Error loading cart:', error);
      hasLoadedCartRef.current = true;
    });

    return unsubscribe;
  }, [user, storeId]);

  // Dokončení checkoutu v původním okně: uloží prodej přes API z dat v localStorage.
  // Volá se, když návratová stránka SumUp poslala PAYMENT_SUCCESS s pendingSave
  // (duplicitní tab se zavřel dřív, než stihl prodej uložit sám).
  const finishSumUpCheckout = useCallback(async (txCode: string | null, foreignTxId: string | null) => {
    // EET 2.0: data platby pro záložní uložení, když server prodej neuloží (jen při zapnutém EET).
    let eetPaymentData: Record<string, unknown> | null = null;
    // Jistota zápisu: když /api/sumup-callback selže, doklad dořeší server z rozpracované platby.
    let reconcileDocId: string | null = null;
    let printReceiptNow: (() => void) | null = null;
    try {
      const raw = localStorage.getItem('uctarna_payment_data');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.eet === true) eetPaymentData = parsed;
      reconcileDocId = parsed?.documentId || parsed?.foreignTxId || foreignTxId || null;
      const {
        storeId: paymentStoreId,
        userId,
        cartItems,
        totalAmount,
        documentId,
        foreignTxId: storedForeign,
        discount: storedDiscount,
        discountAmount,
        finalAmount,
        customerName,
        tipAmount: storedTip,
        eet: eetMode,
        loyalty: paymentLoyalty
      } = parsed;

      if (!paymentStoreId || !userId || !Array.isArray(cartItems) || cartItems.length === 0) {
        console.error('❌ Chybí data pro dokončení prodeje v localStorage');
        return;
      }

      // „Zámek": okamžitě odstraníme payment data, aby prodej neuložila
      // i návratová stránka (její fallback kontroluje přítomnost tohoto klíče).
      localStorage.removeItem('uctarna_payment_data');

      const appTip = typeof storedTip === 'number' && storedTip > 0 ? storedTip : null;

      // Spropitné z terminálu doplní server v /api/sumup-callback ze SumUp REST API.
      // Server ukládá data platby jen přihlášené pokladně (ID token); se zapnutým EET
      // v callbacku přidělí i číslo dokladu a odešle tržbu.
      const response = await fetch('/api/sumup-callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await eetAuthHeaders()) },
        body: JSON.stringify({
          status: 'success',
          txCode,
          foreignTxId: foreignTxId || storedForeign,
          documentId: documentId || foreignTxId || storedForeign,
          amount: totalAmount,
          currency: 'CZK',
          storeId: paymentStoreId,
          userId,
          cartItems,
          discount: storedDiscount || null,
          discountAmount: discountAmount || 0,
          finalAmount: finalAmount || totalAmount,
          customerName: customerName || null,
          tipAmount: appTip,
          ...(paymentLoyalty ? { loyalty: paymentLoyalty } : {})
        }),
      });

      const finalTotal = finalAmount || totalAmount;
      printReceiptNow = () => autoPrintReceipt(
          {
            id: documentId || foreignTxId || storedForeign || '',
            documentId: documentId || foreignTxId || storedForeign,
            items: cartItems,
            totalAmount: finalTotal,
            finalAmount: finalTotal,
            paymentMethod: 'card',
            currency: 'CZK',
            discount: storedDiscount || null,
            discountAmount: discountAmount || 0,
            tipAmount: appTip ?? undefined,
            customerName: customerName || undefined,
            createdAt: new Date(),
            storeId: paymentStoreId,
            userId,
            ...(paymentLoyalty ? { loyalty: paymentLoyalty } : {}),
          },
          storeDocRef.current
        );

      if (response.ok) {
        console.log('✅ Prodej uložen z původního okna (SumUp návrat)');
        notifyStoreSalesChanged(storeId);
        printReceiptNow();
        return;
      }
      console.error('❌ Chyba při ukládání prodeje:', response.status, await response.text());
    } catch (error) {
      console.error('❌ Chyba při dokončování SumUp platby:', error);
    }
    if (reconcileDocId) {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt > 0) await new Promise((r) => window.setTimeout(r, 2500));
        const r = await reconcileSumUpPayment(storeId, reconcileDocId, storeOwnerUid);
        if (r.state === 'saved') {
          console.log('✅ Prodej uložen přes dořešení rozpracované platby');
          printReceiptNow?.();
          return;
        }
        if (r.state === 'failed' || r.state === 'unknown') break;
      }
    }
    // EET 2.0: platba proběhla, ale server doklad neuložil (např. přihlášení se po návratu
    // ze SumUp ještě neobnovilo). Uložíme ho z prohlížeče; číslo a EET dodělá fronta.
    if (eetPaymentData) {
      const foreign = (foreignTxId || (eetPaymentData.foreignTxId as string) || (eetPaymentData.documentId as string)) ?? '';
      try {
        const r = await saveEetFallbackSale(eetPaymentData, foreign, txCode);
        console.log('ℹ️ EET: záložní uložení SumUp dokladu:', r);
      } catch (e) {
        console.error('❌ EET: záložní uložení SumUp dokladu selhalo:', e);
      }
    }
  }, [storeId]);

  // Neúspěšný automatický tisk → lišta s možností tisk zopakovat (kliknutí umožní znovu spárovat tiskárnu)
  useEffect(() => {
    const onPrintError = (event: Event) => {
      const detail = (event as CustomEvent<{ sale: Sale; message: string }>).detail;
      if (detail?.sale) setFailedPrint({ sale: detail.sale, message: detail.message });
    };
    window.addEventListener(PRINT_ERROR_EVENT, onPrintError);
    return () => window.removeEventListener(PRINT_ERROR_EVENT, onPrintError);
  }, []);

  const retryFailedPrint = async () => {
    if (!failedPrint) return;
    setRetryingPrint(true);
    try {
      await printReceipt(failedPrint.sale, storeDoc ?? {}, { ...autoPrintOptions(), allowPicker: true });
      setFailedPrint(null);
    } catch (error) {
      setFailedPrint({
        sale: failedPrint.sale,
        message: error instanceof Error ? error.message : 'Tisk se nezdařil',
      });
    } finally {
      setRetryingPrint(false);
    }
  };
  // EET 2.0: fronta neodeslaných dokladů této prodejny (náhrada za častý cron na tarifu Hobby).
  // Jen při zapnutém EET; bez něj se nic nevolá.
  const eetEnabled = isEetEnabled(storeDoc);
  const eetEnabledRef = useRef(eetEnabled);
  eetEnabledRef.current = eetEnabled;
  const eetQueue = useEetQueue(storeOwnerUid, storeId, eetEnabled && canReadSales);
  const minuteNow = useMinuteTick(eetEnabled);
  const closeEetResult = useCallback(() => setEetResultSource(null), []);
  useEffect(() => {
    if (!eetEnabled || !storeOwnerUid || !storeId) return;
    const run = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      retryMyEetQueue(storeId, storeOwnerUid).catch((e) => console.warn('EET fronta:', e));
    };
    run();
    const timer = window.setInterval(run, 2 * 60_000);
    window.addEventListener('online', run);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', run);
    };
  }, [eetEnabled, storeOwnerUid, storeId]);

  // Automatické zavření popupu úspěšné platby po odpočtu
  useEffect(() => {
    if (successPopupCountdown === null) return;
    if (successPopupCountdown <= 0) {
      setSuccessPopupCountdown(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setSuccessPopupCountdown((current) => (current === null ? null : current - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [successPopupCountdown]);

  // Posluchač úspěšné platby (SumUp návrat – stejné kanály jako CheckoutModal)
  useEffect(() => {
    const handlePaymentSuccess = (saleId?: string | null) => {
      // Stejná platba dorazí více kanály (BroadcastChannel, storage event,
      // postMessage) – zpracujeme jen první signál, aby opožděný duplikát
      // znovu neotevřel popup, který už uživatel zavřel.
      const now = Date.now();
      if (now - paymentSuccessHandledAtRef.current < 5000) return;
      paymentSuccessHandledAtRef.current = now;

      void clearCartState();
      setShowCheckout(false);
      setDiscount(null);
      clearLoyalty();
      // EET 2.0: jedno okno „Platba ✓ + stav EET“ místo prostého potvrzení platby.
      if (eetEnabledRef.current && saleId) setEetResultSource({ kind: 'sumup', saleId });
      else setSuccessPopupCountdown(3);
      console.log('✅ Úspěšná platba – košík vyčištěn');
    };

    paymentSuccessFnRef.current = handlePaymentSuccess;

    // pendingSave: prodej ještě není uložen a duplicitní tab se zavírá –
    // uložení převezme toto (původní) okno.
    const handleSuccessData = (data: { type?: string; pendingSave?: boolean; txCode?: string | null; foreignTxId?: string | null } | undefined) => {
      if (data?.type !== 'PAYMENT_SUCCESS') return;
      if (data.pendingSave) {
        void finishSumUpCheckout(data.txCode ?? null, data.foreignTxId ?? null).then(() =>
          handlePaymentSuccess(data.foreignTxId)
        );
        return;
      }
      handlePaymentSuccess(data.foreignTxId);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'PAYMENT_SUCCESS') return;
      if (event.data.pendingSave && event.origin !== window.location.origin) return;
      handleSuccessData(event.data);
    };

    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('uctarna_payments');
      bc.onmessage = (ev) => handleSuccessData(ev?.data);
    } catch {
      /* BroadcastChannel nemusí být k dispozici */
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key !== 'uctarna_payment_result' || !e.newValue) return;
      try {
        handleSuccessData(JSON.parse(e.newValue));
      } catch {
        /* ignore */
      }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
      try {
        bc?.close();
      } catch {
        /* ignore */
      }
    };
  }, [clearCartState, finishSumUpCheckout, clearLoyalty]);

  // Bluefy: po platbě se SumUp vrací do STEJNÉHO okna (jen přepne aplikaci), nebo do
  // nové záložky, která přejde sem. Výsledek platby proto neověřujeme z callback URL,
  // ale přímo u SumUp podle čísla dokladu – po návratu do okna a při načtení pokladny.
  /** Tisk dokladu z dat rozpracované platby (localStorage) po uložení na serveru. */
  const printPendingSumUpReceipt = useCallback((documentId: string, tipAmount: number | null) => {
    try {
      const raw = localStorage.getItem('uctarna_payment_data');
      const p = raw ? JSON.parse(raw) : null;
      if (!p || (p.documentId || p.foreignTxId) !== documentId) return;
      const finalTotal = p.finalAmount || p.totalAmount;
      autoPrintReceipt(
        {
          id: documentId,
          documentId,
          items: p.cartItems,
          totalAmount: finalTotal,
          finalAmount: finalTotal,
          paymentMethod: 'card',
          currency: 'CZK',
          discount: p.discount || null,
          discountAmount: p.discountAmount || 0,
          tipAmount: tipAmount ?? (p.tipAmount > 0 ? p.tipAmount : undefined),
          createdAt: new Date(),
          storeId: p.storeId,
          userId: p.userId,
          ...(p.loyalty ? { loyalty: p.loyalty } : {}),
        },
        storeDocRef.current
      );
    } catch (e) {
      console.error('❌ Tisk dokladu po SumUp platbě selhal:', e);
    }
  }, []);

  // hint = výsledek z callback URL (nová záložka) – použije se, jen když SumUp API nejde ověřit.
  // Chová se jako Safari: žádná extra okna. Prošla → stejné potvrzení/EET jako v Safari,
  // neprošla nebo nenalezena → nic, košík zůstane, jak byl.
  const verifyPendingSumUp = useCallback(async (hint?: { txCode: string | null } | null) => {
    if (!shouldVerifySumUpOnReturn()) return;
    if (sumUpVerifyingRef.current) {
      // Ověřování už běží (např. z dřívějšího přepnutí) – po něm proběhne ještě jednou.
      sumUpRerunRef.current = true;
      return;
    }
    const pending = readPendingSumUpPayment(storeId);
    if (!pending) return;
    sumUpVerifyingRef.current = true;
    try {
      // Server platbu ověří u SumUp a doklad rovnou uloží (z rozpracované platby ve Firestore).
      // Transakce se v SumUp objeví s malým zpožděním – zkoušíme cca 20 s.
      for (let attempt = 0; attempt < 10; attempt++) {
        if (attempt > 0) await new Promise((r) => window.setTimeout(r, 2000));
        // Mezitím ji mohlo dokončit jiné okno.
        if (!readPendingSumUpPayment(storeId)) return;
        const r = await reconcileSumUpPayment(storeId, pending.documentId, storeOwnerUid);
        if (r.state === 'saved') {
          printPendingSumUpReceipt(pending.documentId, r.result?.tipAmount ?? null);
          clearPendingSumUpPayment();
          paymentSuccessFnRef.current?.(pending.documentId);
          return;
        }
        if (r.state === 'failed' || r.state === 'expired') {
          clearPendingSumUpPayment();
          return;
        }
        if (r.state === 'unknown') {
          // Rozpracovaná platba ve Firestore chybí (zápis se nepovedl) – ověříme jen stav
          // a uložíme klasicky přes /api/sumup-callback.
          let state = 'error';
          let txCode: string | null = null;
          try {
            const res = await fetch(`/api/sumup/status?foreignTxId=${encodeURIComponent(pending.documentId)}`, { cache: 'no-store' });
            const data = await res.json();
            state = data?.state ?? 'error';
            txCode = data?.txCode ?? null;
          } catch {
            state = 'error';
          }
          if (state === 'success') {
            await finishSumUpCheckout(txCode, pending.documentId);
            paymentSuccessFnRef.current?.(pending.documentId);
            return;
          }
          if (state === 'failed') {
            clearPendingSumUpPayment();
            return;
          }
        }
      }
      if (hint) {
        await finishSumUpCheckout(hint.txCode, pending.documentId);
        paymentSuccessFnRef.current?.(pending.documentId);
        return;
      }
      // Nenalezeno: košík zůstává. Rozpracovaná platba zůstává ve Firestore – kdyby
      // přece jen prošla, doklad dořeší další návrat, načtení pokladny nebo noční kontrola.
    } finally {
      sumUpVerifyingRef.current = false;
      if (sumUpRerunRef.current) {
        sumUpRerunRef.current = false;
        void verifyPendingSumUpRef.current?.(null);
      }
    }
  }, [storeId, finishSumUpCheckout, printPendingSumUpReceipt]);
  verifyPendingSumUpRef.current = verifyPendingSumUp;

  useEffect(() => {
    if (!user || !storeDoc) return;
    const hint = stripSumUpHandoffParams();
    void verifyPendingSumUp(hint);
    // Jistota zápisu: dořešit starší rozpracované platby (v každém prohlížeči).
    if (!sumUpSweepDoneRef.current) {
      sumUpSweepDoneRef.current = true;
      void sweepPendingSumUpPayments(storeOwnerUid, storeId, readPendingSumUpPayment(storeId)?.documentId);
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void verifyPendingSumUp(null);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onVisible);
    };
  }, [user, storeDoc, storeId, verifyPendingSumUp]);

  // Funkce pro aktivaci režimu vratky
  const activateReturnMode = () => {
    setIsReturnMode(true);
    setShowMenu(false);
  };

  // Funkce pro odložení nákupu
  const savePendingPurchase = async () => {
    if (!user || !storeId || cart.length === 0) return;

    try {
      const pendingPurchase: Omit<PendingPurchase, 'id'> = {
        items: stripCostFromCartItems(cart),
        totalAmount,
        discount,
        finalAmount,
        createdAt: new Date(),
        storeId,
        userId: storeOwnerUid,
        ...(loyalty.ref ? { loyalty: loyalty.ref } : {}),
      };

      await addDoc(collection(db, 'users', storeOwnerUid, 'stores', storeId, 'pendingPurchases'), pendingPurchase);
      
      await clearCartState();
      setDiscount(null);
      clearLoyalty();
      setShowMenu(false);
      
      console.log('✅ Nákup odložen:', pendingPurchase);
    } catch (error) {
      console.error('❌ Chyba při odkládání nákupu:', error);
    }
  };

  // Funkce pro obnovení odloženého nákupu
  const restorePendingPurchase = async (pendingPurchase: PendingPurchase) => {
    const items = Array.isArray(pendingPurchase.items) ? pendingPurchase.items : [];
    if (items.length === 0) {
      console.warn('⚠️ Odložený nákup nemá položky, obnovení přeskočeno');
      return;
    }

    cartPersistGenerationRef.current += 1;
    if (cartSaveTimerRef.current !== null) {
      window.clearTimeout(cartSaveTimerRef.current);
      cartSaveTimerRef.current = null;
    }

    skipCartSnapshotRef.current = true;
    bumpCartRevision();
    const revisionAtRestore = cartRevisionRef.current;
    setCart(items);
    setDiscount(pendingPurchase.discount || null);
    clearLoyalty();
    const { loyalty: savedCustomer } = pendingPurchase;
    if (savedCustomer && loyalty.on) {
      loyalty.attach(savedCustomer.cardId, { keep: savedCustomer }).catch((e) => showScanToast(false, `${savedCustomer.name}: ${(e as Error).message}`));
    }

    try {
      await persistCartToFirestore(items);
      await deletePendingPurchase(pendingPurchase.id);
      // Druhý zápis – starý deleteDoc z clearCartState mohl proběhnout až po prvním setDoc
      await persistCartToFirestore(items);
      if (revisionAtRestore === cartRevisionRef.current) {
        lastSavedRevisionRef.current = revisionAtRestore;
      }
      suppressNextSaveRef.current = true;
    } catch (error) {
      console.error('❌ Chyba při obnovení odloženého nákupu:', error);
    } finally {
      skipCartSnapshotRef.current = false;
    }

    console.log('✅ Nákup obnoven a smazán z uložených:', pendingPurchase);
  };

  // Funkce pro smazání odloženého nákupu
  const deletePendingPurchase = async (pendingPurchaseId: string) => {
    if (!user || !storeId) return;

    try {
      await deleteDoc(doc(db, 'users', storeOwnerUid, 'stores', storeId, 'pendingPurchases', pendingPurchaseId));
      setPendingPurchases(prev => prev.filter(p => p.id !== pendingPurchaseId));
      console.log('✅ Odložený nákup smazán:', pendingPurchaseId);
    } catch (error) {
      console.error('❌ Chyba při mazání odloženého nákupu:', error);
    }
  };

  // Ukládání košíku do Firestore s debounce – méně zápisů při rychlém přidávání položek.
  useEffect(() => {
    if (!user || !storeId) return;
    if (!hasLoadedCartRef.current) return;
    if (suppressNextSaveRef.current) {
      suppressNextSaveRef.current = false;
      return;
    }

    if (cartSaveTimerRef.current !== null) {
      window.clearTimeout(cartSaveTimerRef.current);
      cartSaveTimerRef.current = null;
    }

    const itemsToSave = cart;
    const generationAtSchedule = cartPersistGenerationRef.current;
    const revisionAtSchedule = cartRevisionRef.current;

    cartSaveTimerRef.current = window.setTimeout(async () => {
      cartSaveTimerRef.current = null;
      if (generationAtSchedule !== cartPersistGenerationRef.current) return;

      try {
        await persistCartToFirestore(itemsToSave, generationAtSchedule);
        if (revisionAtSchedule === cartRevisionRef.current) {
          lastSavedRevisionRef.current = revisionAtSchedule;
        }
      } catch (error) {
        console.error('❌ Chyba při ukládání košíku do Firestore:', error);
      }
    }, CART_SAVE_DEBOUNCE_MS);

    return () => {
      if (cartSaveTimerRef.current !== null) {
        window.clearTimeout(cartSaveTimerRef.current);
        cartSaveTimerRef.current = null;
      }
    };
  }, [cart, user, storeId, persistCartToFirestore]);

  // --- konec perzistence košíku ---

  /** Zachová focus vyhledávacího pole — na mobilu se nezavře klávesnice při výběru produktu */
  const keepSearchKeyboardOpen = (e: React.PointerEvent) => {
    e.preventDefault();
  };

  // Zavřít vyhledávač po kliknutí mimo oblast vyhledávání/popupu
  useEffect(() => {
    if (!showAllProducts) return;
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setShowAllProducts(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [showAllProducts]);

  // Zavřít menu po kliknutí mimo
  useEffect(() => {
    if (!showMenu) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (menuButtonRef.current?.contains(target)) return;
      if (menuDropdownRef.current?.contains(target)) return;
      setShowMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [showMenu]);

  useEffect(() => {
    if (!user || !storeOwnerUid || !storeId) return;

    if (!canSeeProfit) {
      productCostsRef.current = new Map();
      let active = true;
      const load = async () => {
        try {
          const data = await fetchRedactedProducts(storeId, storeOwnerUid);
          if (!active) return;
          setProducts(data);
          setLoading(false);
          setError(null);
        } catch (err) {
          if (!active) return;
          console.error('❌ Error loading redacted products:', err);
          setError('Chyba při načítání produktů: ' + (err instanceof Error ? err.message : 'Neznámá chyba'));
          setLoading(false);
        }
      };
      void load();
      const unsubEvent = onStoreProductsChanged(storeId, () => void load());
      const onVisible = () => {
        if (document.visibilityState === 'visible') void load();
      };
      const onOnline = () => void load();
      const timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') void load();
      }, 60_000);
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('online', onOnline);
      return () => {
        active = false;
        unsubEvent();
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('online', onOnline);
      };
    }

    const productsQuery = query(
      collection(db, 'users', storeOwnerUid, 'stores', storeId, 'products')
    );

    const unsubscribe = onSnapshot(productsQuery, (snapshot) => {
      const productsData: Product[] = [];
      const costMap = new Map<string, number>();

      snapshot.forEach((doc) => {
        const data = doc.data();
        if (typeof data.cost === 'number' && Number.isFinite(data.cost)) {
          costMap.set(doc.id, data.cost);
        }

        const product: Product = {
          id: doc.id,
          name: data.name || 'Neznámý produkt',
          price: data.price || 0,
          category: data.category,
          isPopular: data.isPopular || false,
          soldCount: data.soldCount || 0,
          createdAt: data.createdAt ? data.createdAt.toDate() : new Date(),
          updatedAt: data.updatedAt ? data.updatedAt.toDate() : new Date(),
          ...(data.isTestProduct === true ? { isTestProduct: true } : {}),
          ...(isValidVatRate(data.vatRate) ? { vatRate: data.vatRate } : {}),
          ...(typeof data.ean === 'string' && data.ean ? { ean: data.ean } : {}),
        };
        
        productsData.push(product);
      });

      productCostsRef.current = costMap;
      setProducts(productsData);
      setLoading(false);
      setError(null);
    }, (error) => {
      console.error('❌ Error loading products:', error);
      setError('Chyba při načítání produktů: ' + error.message);
      setLoading(false);
    });

    return unsubscribe;
  }, [user, storeOwnerUid, storeId, canSeeProfit]);

  // Načítání odložených nákupů
  useEffect(() => {
    if (!user || !storeOwnerUid || !storeId) return;

    const pendingQuery = query(
      collection(db, 'users', storeOwnerUid, 'stores', storeId, 'pendingPurchases'),
      orderBy('createdAt', 'desc'),
      limit(PENDING_PURCHASES_LIMIT)
    );

    const unsubscribe = onSnapshot(pendingQuery, (snapshot) => {
      const pendingData: PendingPurchase[] = [];
      
      snapshot.forEach((doc) => {
        const data = doc.data();
        pendingData.push({
          id: doc.id,
          items: Array.isArray(data.items) ? stripCostFromCartItems(data.items) : [],
          totalAmount: data.totalAmount || 0,
          discount: data.discount || null,
          finalAmount: data.finalAmount || 0,
          createdAt: data.createdAt ? data.createdAt.toDate() : new Date(),
          storeId: data.storeId,
          userId: data.userId,
          note: data.note,
          ...(data.loyalty ? { loyalty: data.loyalty } : {}),
        });
      });

      setPendingPurchases(pendingData);
    }, (error) => {
      console.error('❌ Error loading pending purchases:', error);
    });

    return unsubscribe;
  }, [user, storeId]);

  const filteredProducts = useMemo(() => {
    const term = normalizeText(searchTerm);
    const codeTerm = cleanBarcode(searchTerm);
    return products
      .filter(
        (product) =>
          normalizeText(product.name).includes(term) ||
          (codeTerm.length >= 3 && !!product.ean && product.ean.includes(codeTerm))
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  }, [products, searchTerm]);

  const barcodeIndex = useMemo(() => buildBarcodeIndex(products), [products]);
  const hasBarcodes = barcodeIndex.size > 0;

  // Čtečka se stáhne až v nečinnosti po načtení pokladny (a jen když má katalog EAN).
  useEffect(() => {
    if (loading || !(hasBarcodes || loyalty.on)) return;
    return prefetchBarcodeScanner();
  }, [loading, hasBarcodes, loyalty.on]);

  const topSellingProducts = useMemo(
    () => [...products].sort((a, b) => (b.soldCount || 0) - (a.soldCount || 0)).slice(0, 20),
    [products]
  );

  const pinnedProducts = useMemo(
    () =>
      products
        .filter((p) => pinnedProductIds.includes(p.id))
        .sort((a, b) => pinnedProductIds.indexOf(a.id) - pinnedProductIds.indexOf(b.id)),
    [products, pinnedProductIds]
  );

  const filteredPinnedManagerProducts = useMemo(
    () =>
      products
        .filter((product) => normalizeText(product.name).includes(normalizeText(pinnedSearchTerm)))
        .sort((a, b) => a.name.localeCompare(b.name, 'cs')),
    [products, pinnedSearchTerm]
  );

  const generateItemId = (): string => {
    return 'itm_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  };

  const getMainLineQuantity = (items: CartItem[], productId: string): number =>
    items
      .filter((item) => item.productId === productId && !item.parentItemId)
      .reduce((sum, item) => sum + item.quantity, 0);

  const markProductAddedForHighlight = (prevCart: CartItem[], nextCart: CartItem[], productId: string) => {
    const delta = getMainLineQuantity(nextCart, productId) - getMainLineQuantity(prevCart, productId);
    if (delta === 0) return;

    const addedNow = Math.abs(delta);
    const now = Date.now();
    const prevBurst = addBurstRef.current.get(productId);
    const burstCount =
      prevBurst && now - prevBurst.lastAt <= CART_ADD_BURST_GAP_MS
        ? prevBurst.count + addedNow
        : addedNow;

    addBurstRef.current.set(productId, { count: burstCount, lastAt: now });
    pendingHighlightRef.current = { productId, count: burstCount };
  };

  const flashProductAdded = (productId: string, count: number) => {
    setAddedHighlight({ productId, count });
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setAddedHighlight((current) => (current?.productId === productId ? null : current));
      highlightTimerRef.current = null;
      addBurstRef.current.delete(productId);
    }, CART_ADD_HIGHLIGHT_MS);
  };

  useLayoutEffect(() => {
    const pending = pendingHighlightRef.current;
    if (!pending) return;
    pendingHighlightRef.current = null;
    if (getMainLineQuantity(cart, pending.productId) === 0) return;
    flashProductAdded(pending.productId, pending.count);
  }, [cart]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Funkce pro přidání produktu (normální nebo vratka)
  const addToCart = (product: Product) => {
    bumpCartRevision();
    if (isReturnMode) {
      setCart((prevCart) => {
        const existingItem = prevCart.find((item) => item.productId === product.id);
        let nextCart: CartItem[];
        if (existingItem) {
          nextCart = prevCart.map((item) =>
            item.productId === product.id
              ? { ...item, quantity: item.quantity - 1 }
              : item
          );
        } else {
          nextCart = [
            ...prevCart,
            {
              itemId: generateItemId(),
              productId: product.id,
              productName: product.name,
              price: product.price,
              ...cartItemVatFields(product, storeDoc),
              quantity: -1,
              parentItemId: null,
            },
          ];
        }
        markProductAddedForHighlight(prevCart, nextCart, product.id);
        return nextCart;
      });
      setIsReturnMode(false);
      return;
    }

    setCart((prevCart) => {
      const existingItem = prevCart.find(
        (item) => item.productId === product.id && !item.parentItemId
      );
      let nextCart: CartItem[];
      if (existingItem) {
        nextCart = prevCart.map((item) =>
          item.productId === product.id && !item.parentItemId
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      } else {
        nextCart = [
          ...prevCart,
          {
            itemId: generateItemId(),
            productId: product.id,
            productName: product.name,
            price: product.price,
            ...cartItemVatFields(product, storeDoc),
            quantity: 1,
            parentItemId: null,
          },
        ];
      }
      markProductAddedForHighlight(prevCart, nextCart, product.id);
      return nextCart;
    });
  };

  // Funkce pro přidání volné částky z číselné klávesnice
  const addQuickSale = useCallback(
    (payload: { amount: number; label: string; vatRate?: VatRate }) => {
      bumpCartRevision();
      const item = buildQuickSaleCartItem({
        amount: payload.amount,
        label: payload.label,
        vatRate: payload.vatRate,
        store: storeDocRef.current,
        isReturn: isReturnMode,
        itemId: generateItemId(),
      });
      setCart((prevCart) => addQuickSaleItemToCart(prevCart, item));
      if (isReturnMode) {
        setIsReturnMode(false);
      }
    },
    [isReturnMode]
  );

  const addQuickSaleAndCheckout = useCallback(
    (payload: { amount: number; label: string; vatRate?: VatRate }) => {
      addQuickSale(payload);
      setShowCheckout(true);
    },
    [addQuickSale]
  );

  /** Načtený kód → produkt do košíku. Sdílí ho kamerová i ruční (USB/Bluetooth) čtečka. */
  const handleScannedCode = (code: string): ScanOutcome => {
    const product = barcodeIndex.get(barcodeKey(code));
    // Zboží má přednost; teprve neznámý kód může být věrnostní karta.
    const card = product ? null : loyalty.scan(code);
    if (card) return { status: 'card', message: card };
    if (!product) return { status: 'unknown', code: cleanBarcode(code) };
    addToCart(product);
    return { status: 'added', productId: product.id, name: product.name, price: product.price };
  };

  const showScanToast = (ok: boolean, text: string) => {
    setScanToast({ id: Date.now(), ok, text });
    if (scanToastTimerRef.current !== null) window.clearTimeout(scanToastTimerRef.current);
    scanToastTimerRef.current = window.setTimeout(() => setScanToast(null), ok ? 1500 : 2800);
  };

  useHardwareScanner((code) => {
    const outcome = handleScannedCode(code);
    const active = document.activeElement as HTMLElement | null;
    if (active?.hasAttribute('data-scanner-input')) {
      setSearchTerm('');
      setShowAllProducts(false);
      active.blur();
    }
    if (outcome.status === 'added') {
      scanFeedback('ok');
      showScanToast(true, `+1 ${outcome.name}`);
    } else if (outcome.status === 'unknown') {
      scanFeedback('unknown');
      showScanToast(false, `Neznámý kód ${outcome.code}`);
    } else if (outcome.status === 'card') {
      void outcome.message.then((m) => {
        scanFeedback(m.ok ? 'ok' : 'unknown');
        showScanToast(m.ok, m.detail ? `${m.title} · ${m.detail}` : m.title);
      });
    }
  }, !restaurantCounter && !returnDialog && !showScanner && !showCheckout && posInputMode === 'products');

  const openScanner = () => {
    unlockScanAudio();
    setShowScanner(true);
  };

  const scannerLines: ScannerCartLine[] = cart
    .filter((item) => !item.parentItemId && item.itemId)
    .map((item) => ({
      itemId: item.itemId!,
      productId: item.productId,
      name: item.productName,
      price: item.price,
      quantity: item.quantity,
    }));

  const removeItemByItemId = (itemId: string) => {
    bumpCartRevision();
    setCart(prevCart => prevCart.filter(item => item.itemId !== itemId && item.parentItemId !== itemId));
  };

  const updateQuantity = (itemId: string, quantity: number) => {
    // Najdeme položku v košíku pro určení, zda je to vratka
    const cartItem = cart.find(item => item.itemId === itemId);
    const isReturnItem = cartItem && cartItem.quantity < 0;
    
    // U vratek (negativní množství) povolíme záporná čísla, ale odstraníme při 0 nebo kladném
    if (isReturnItem && quantity >= 0) {
      if (cartItem?.itemId) removeItemByItemId(cartItem.itemId);
      return;
    }
    
    // U normálních produktů (kladné množství) odstraníme při množství <= 0
    if (!isReturnItem && quantity <= 0) {
      if (cartItem?.itemId) removeItemByItemId(cartItem.itemId);
      return;
    }

    bumpCartRevision();
    setCart(prevCart =>
      prevCart.map(item =>
        item.itemId === itemId
          ? { ...item, quantity }
          : item
      )
    );
  };

  const openSelectExtrasForItem = (parentItemId: string) => {
    setExtrasParentItemId(parentItemId);
    setShowSelectExtras(true);
  };

  const handleSelectExtras = (selectedExtras: Product[]) => {
    if (!extrasParentItemId) return;
    bumpCartRevision();
    setCart(prev => {
      const updated = [...prev];
      for (const p of selectedExtras) {
        // Pokud už existuje stejný extra pro tento parent, zvyšit množství
        const existing = updated.find(i => i.productId === p.id && i.parentItemId === extrasParentItemId);
        if (existing) {
          existing.quantity += 1;
        } else {
          updated.push({
            itemId: generateItemId(),
            productId: p.id,
            productName: p.name,
            price: p.price,
            ...cartItemVatFields(p, storeDoc),
            quantity: 1,
            parentItemId: extrasParentItemId,
          });
        }
      }
      return updated;
    });
    setExtrasParentItemId(null);
  };

  const togglePinnedProduct = async (productId: string) => {
    if (!user || !storeId) return;
    const isPinned = pinnedProductIds.includes(productId);
    const next = isPinned
      ? pinnedProductIds.filter((id) => id !== productId)
      : [...pinnedProductIds, productId];

    try {
      await updateDoc(doc(db, 'users', storeOwnerUid, 'stores', storeId), {
        pinnedProductIds: next,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      console.error('❌ Chyba při ukládání připnutých položek:', error);
    }
  };

  const reorderPinnedProducts = async (orderedIds: string[]) => {
    if (!user || !storeId) return;
    try {
      await updateDoc(doc(db, 'users', storeOwnerUid, 'stores', storeId), {
        pinnedProductIds: orderedIds,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      console.error('❌ Chyba při ukládání pořadí připnutých položek:', error);
    }
  };

  const movePinnedProduct = (productId: string, direction: -1 | 1) => {
    const orderedIds = pinnedProducts.map((p) => p.id);
    const from = orderedIds.indexOf(productId);
    const to = from + direction;
    if (from === -1 || to < 0 || to >= orderedIds.length) return;
    [orderedIds[from], orderedIds[to]] = [orderedIds[to], orderedIds[from]];
    void reorderPinnedProducts(orderedIds);
  };

  const totalAmount = roundCzk(cart.reduce((sum, item) => sum + (item.price * item.quantity), 0));
  
  // Výpočet slevy. Se zákazníkem se nejdřív odečtou věrnostní slevy a ruční sleva až ze zbytku.
  const loyaltyResult = totalAmount >= 0 ? loyalty.result : null;
  const manualDiscountAmount = roundCzk(
    loyaltyResult
      ? loyaltyResult.manualAmount
      : discount
        ? (discount.type === 'percentage' ? (totalAmount * discount.value / 100) : discount.value)
        : 0
  );
  const discountAmount = loyaltyResult ? roundCzk(loyaltyResult.discountTotal + manualDiscountAmount) : manualDiscountAmount;
  
  // Finální částka po slevě
  const finalAmount = roundCzk(totalAmount - discountAmount);

  const testProductIds = products.filter((p) => p.isTestProduct).map((p) => p.id);
  // Sazby DPH z katalogu pro položky košíku, které sazbu nemají (např. odložený nákup z doby neplátce).
  const productVatRates = new Map(products.map((p) => [p.id, p.vatRate] as const));

  if (loading) {
    return <PosSkeleton />;
  }

  if (error) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
          <p className="text-red-600 dark:text-red-400">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="pos-system w-full">
      {/* Header */}
      {!restaurantCounter && <div className="flex items-center justify-between gap-2 mb-2 md:mb-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <h2 className="text-xl md:text-2xl font-bold text-gray-900 dark:text-white shrink-0">
            Prodej
          </h2>
          <div
            role="tablist"
            aria-label="Režim prodeje"
            className="inline-flex p-1 rounded-lg bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700"
          >
            <button
              type="button"
              role="tab"
              aria-selected={posInputMode === 'products'}
              onClick={() => setPosInputMode('products')}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium transition-colors ${
                posInputMode === 'products'
                  ? 'bg-white dark:bg-gray-700 text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              <span>Produkty</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={posInputMode === 'keypad'}
              onClick={() => {
                setPosInputMode('keypad');
                setShowAllProducts(false);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium transition-colors ${
                posInputMode === 'keypad'
                  ? 'bg-white dark:bg-gray-700 text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              <Calculator className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              <span>Klávesnice</span>
            </button>
          </div>
        </div>
        <div className="flex items-center space-x-2 md:space-x-3 shrink-0">
        <button
            onClick={() => setShowMenu(!showMenu)}
            ref={menuButtonRef}
            data-tour="pos-menu"
            className="w-10 h-10 md:w-auto md:h-10 md:px-3 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 active:bg-gray-100 dark:active:bg-gray-600 transition-colors flex items-center justify-center md:gap-2 text-gray-600 dark:text-gray-300 text-xs md:text-sm lg:text-base"
          >
            <svg className="h-4 w-4 md:h-5 md:w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
            <span className="hidden md:inline">Menu</span>
        </button>
        </div>
      </div>}

      {eetEnabled && <EetCertificateBanner className="mb-4" store={storeDoc} now={minuteNow} />}

      {eetEnabled && (
        <EetQueueBanner
          className="mb-4"
          sales={eetQueue}
          now={minuteNow}
          onRetry={async () => {
            await retryMyEetQueue(storeId, storeOwnerUid).catch((e) => console.warn('EET fronta:', e));
          }}
        />
      )}

      {/* Menu dropdown - responzivní pozice */}
      {showMenu && (
        <div ref={menuDropdownRef} className="absolute top-16 md:top-20 right-2 md:right-4 lg:right-6 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-xl shadow-2xl z-50 min-w-40 md:min-w-48 max-w-xs">
          <div className="p-2">
            {allowPinning && <button
              onClick={() => {
                setShowPinnedManager(true);
                setShowMenu(false);
              }}
              className="w-full text-left px-3 md:px-4 py-2 md:py-3 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center text-sm"
            >
              <span className="w-8 flex items-center justify-center flex-shrink-0">
                <Pin className="w-5 h-5 text-indigo-500" />
              </span>
              <span className="truncate">Připnuté položky</span>
            </button>}
            {allowDiscounts && <button
              onClick={() => {
                setShowDiscountModal(true);
                setShowMenu(false);
              }}
              className="w-full text-left px-3 md:px-4 py-2 md:py-3 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center text-sm"
            >
              <span className="w-8 flex items-center justify-center flex-shrink-0">
                <DollarSign className="w-5 h-5 text-green-500" />
              </span>
              <span className="truncate">Sleva</span>
            </button>}
            {allowReturns && <button
              onClick={() => { setShowMenu(false); setReturnDialog(true); }}
              className="w-full text-left px-3 md:px-4 py-2 md:py-3 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center text-sm"
            >
              <span className="w-8 flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
                </svg>
              </span>
              <span className="truncate">Vratka</span>
            </button>}
            {cart.length > 0 && (
              <button
                onClick={savePendingPurchase}
                className="w-full text-left px-3 md:px-4 py-2 md:py-3 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center text-sm"
              >
                <span className="w-8 flex items-center justify-center flex-shrink-0">
                  <svg className="w-5 h-5 text-orange-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </span>
                <span className="truncate">Odložit nákup</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className={restaurantCounter ? undefined : 'grid grid-cols-1 lg:grid-cols-3 gap-3 md:gap-4 lg:gap-6'}>
        {/* Right Column - Cart (na mobilu nahoře, na desktopu vpravo) */}
        {!restaurantCounter && <div
          ref={cartColumnRef}
          className="lg:order-2 space-y-3 md:space-y-4 [overflow-anchor:none]"
        >
          {/* Cart Header */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="text-sm md:text-base lg:text-lg font-semibold text-gray-900 dark:text-white">
                Košík ({cart.reduce((sum, item) => sum + Math.abs(item.quantity), 0)})
              </h3>
              <button
                type="button"
                onClick={openScanner}
                onPointerEnter={() => void loadBarcodeScanner()}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs md:text-sm font-medium bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-300 hover:bg-brand-100 dark:hover:bg-brand-900/40 ring-1 ring-inset ring-brand-200 dark:ring-brand-800 transition-colors"
                title="Skenovat čárové kódy kamerou"
              >
                <ScanBarcode className="h-4 w-4" />
                Skenovat
              </button>
              {loyalty.on && !loyalty.customer && !loyalty.conflict && (
                <button
                  type="button"
                  onClick={() => loyalty.open({ view: 'search' })}
                  disabled={loyalty.busy}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs md:text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 ring-1 ring-inset ring-gray-300 dark:ring-gray-600 transition-colors flex-shrink-0 disabled:opacity-60"
                  title="Přiřadit zákazníka s věrnostní kartou"
                  aria-label="Zákazník s věrnostní kartou"
                >
                  <UserRound className="h-4 w-4" />
                  <span className={isReturnMode ? 'hidden sm:inline' : ''}>{loyalty.busy ? 'Načítám…' : 'Zákazník'}</span>
                </button>
              )}
            </div>
            {isReturnMode && (
              <div className="bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-400 pl-2 md:pl-3 pr-1.5 py-1 rounded-lg text-xs md:text-sm font-medium flex items-center">
                <svg className="h-3 w-3 md:h-4 md:w-4 mr-1 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
                </svg>
                <span className="truncate">Režim vratky</span>
                <button
                  onClick={() => setIsReturnMode(false)}
                  className="ml-1 w-4 h-4 flex items-center justify-center rounded hover:bg-red-200 dark:hover:bg-red-900/40 transition-colors flex-shrink-0"
                  title="Zrušit režim vratky"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {loyalty.mod && (loyalty.customer || loyalty.conflict) && (
            <loyalty.mod.CustomerPanel
              l={loyalty}
              addProduct={(productId, name) => {
                // Stejný produkt má v každé prodejně jiné ID, proto se hledá i podle názvu.
                const gift = products.find((x) => x.id === productId) ?? products.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
                if (gift) addToCart(gift);
                return !!gift;
              }}
            />
          )}

          {/* Cart Items */}
          <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-2 md:p-3 lg:p-4 max-h-64 md:max-h-80 lg:max-h-96 overflow-y-auto text-gray-900 dark:text-gray-100">
            {cart.length === 0 ? (
              <div className="text-center py-4 md:py-6 lg:py-8">
                <ShoppingCart className="h-8 w-8 md:h-10 md:w-10 lg:h-12 lg:w-12 text-gray-400 mx-auto mb-2 md:mb-3 lg:mb-4" />
                <p className="text-xs md:text-sm lg:text-base text-gray-500 dark:text-gray-400">Košík je prázdný</p>
              </div>
            ) : (
              <div className="space-y-2 md:space-y-3">
                {cart.filter(ci => !ci.parentItemId).map((item) => {
                  const children = cart.filter(c => c.parentItemId === item.itemId);
                  return (
                    <div key={item.itemId || item.productId} className="flex flex-col gap-2 w-full p-2 bg-white dark:bg-gray-800 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 shadow-sm">
                      <div className="flex justify-between items-start w-full gap-2 min-w-0">
                        <h4 className="font-semibold text-gray-900 dark:text-gray-100 text-sm md:text-base leading-tight min-w-0 break-words">
                          {item.productName}
                        </h4>
                        <span className={`font-semibold text-sm md:text-base whitespace-nowrap flex-shrink-0 ${
                          item.quantity < 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'
                        }`}>
                          {formatPosCzk(roundCzk(item.price * item.quantity))}
                        </span>
                      </div>

                      <div className="flex justify-between items-center w-full mt-1 gap-2 min-w-0">
                        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-wrap">
                          <div className="bg-gray-100 dark:bg-gray-800 rounded-full p-1 flex items-center flex-shrink-0">
                            <button
                              onClick={() => item.itemId && updateQuantity(item.itemId, item.quantity - 1)}
                              className="w-7 h-7 rounded-full bg-white dark:bg-gray-700 shadow-sm text-rose-600 dark:text-rose-300 inline-flex items-center justify-center text-sm font-semibold leading-none flex-shrink-0"
                            >
                              -
                            </button>
                            <span className="w-8 text-center font-medium text-gray-900 dark:text-white text-sm whitespace-nowrap">
                              {item.quantity}
                            </span>
                            <button
                              onClick={() => item.itemId && updateQuantity(item.itemId, item.quantity + 1)}
                              className="w-7 h-7 rounded-full bg-white dark:bg-gray-700 shadow-sm text-emerald-600 dark:text-emerald-300 inline-flex items-center justify-center text-sm font-semibold leading-none flex-shrink-0"
                            >
                              +
                            </button>
                          </div>
                          <span className="text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                            {formatPosCzk(item.price)} / ks
                          </span>
                          {isVatPayer(storeDoc) && typeof item.vatRate === 'number' && isQuickSaleItem(item) && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 whitespace-nowrap">
                              DPH {item.vatRate} %
                            </span>
                          )}
                        </div>

                        {!isReturnMode && !isQuickSaleItem(item) && (
                          <button
                            onClick={() => item.itemId && openSelectExtrasForItem(item.itemId)}
                            className="h-7 px-2.5 rounded-md text-xs leading-none bg-brand-100 dark:bg-brand-900/20 text-brand-700 dark:text-brand-300 hover:bg-brand-200 dark:hover:bg-brand-900/40 inline-flex items-center justify-center whitespace-nowrap flex-shrink-0"
                          >
                            Extra
                          </button>
                        )}
                      </div>

                      {item.quantity < 0 && (
                        <p className="text-xs text-red-500 whitespace-nowrap leading-none m-0">Vratka</p>
                      )}
                      {children.length > 0 && (
                        <div className="mt-1 pl-3 border-l border-gray-300 dark:border-gray-600 space-y-2 min-w-0">
                          {children.map(ch => (
                            <div key={ch.itemId || `${item.itemId}-${ch.productId}`}
                              className="flex flex-col gap-1.5 w-full p-2 bg-transparent rounded-md min-w-0">
                              <div className="flex justify-between items-start w-full gap-2 min-w-0 text-xs md:text-sm text-gray-800 dark:text-gray-200">
                                <span className="min-w-0 break-words">
                                  + {ch.productName}
                                </span>
                                <span className="font-medium whitespace-nowrap flex-shrink-0">
                                  {ch.price * ch.quantity} Kč
                                </span>
                              </div>
                              <div className="flex justify-between items-center w-full gap-2 min-w-0">
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="bg-gray-100 dark:bg-gray-800 rounded-full p-1 flex items-center flex-shrink-0">
                                    <button onClick={() => ch.itemId && updateQuantity(ch.itemId, ch.quantity - 1)}
                                      className="w-7 h-7 rounded-full bg-white dark:bg-gray-700 shadow-sm text-rose-600 dark:text-rose-300 inline-flex items-center justify-center text-sm font-semibold leading-none flex-shrink-0">
                                      -
                                    </button>
                                    <span className="w-8 text-center text-sm whitespace-nowrap">{ch.quantity}</span>
                                    <button onClick={() => ch.itemId && updateQuantity(ch.itemId, ch.quantity + 1)}
                                      className="w-7 h-7 rounded-full bg-white dark:bg-gray-700 shadow-sm text-emerald-600 dark:text-emerald-300 inline-flex items-center justify-center text-sm font-semibold leading-none flex-shrink-0">
                                      +
                                    </button>
                                  </div>
                                  <span className="text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                                    {ch.price} Kč / ks
                                  </span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                
                {loyalty.mod && loyaltyResult && <loyalty.mod.DiscountRows l={loyalty} />}

                {/* Sleva */}
                {discount && (
                  <div className="flex items-center justify-between p-2 md:p-3 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-700">
                    <div className="flex items-center min-w-0 flex-1">
                      <svg className="h-3 w-3 md:h-4 md:w-4 text-green-600 mr-2 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1" />
                      </svg>
                      <span className="text-xs md:text-sm font-medium text-green-700 dark:text-green-300 truncate">
                        Sleva {discount.type === 'percentage' ? `${discount.value}%` : `${discount.value} Kč`}
                      </span>
                    </div>
                    <div className="flex items-center space-x-2 md:space-x-3 flex-shrink-0">
                      <span className="text-xs md:text-sm font-semibold text-green-600 dark:text-green-400">
                        -{manualDiscountAmount.toFixed(2)} Kč
                      </span>
                      <button
                        onClick={() => setDiscount(null)}
                        className="w-5 h-5 md:w-6 md:h-6 bg-red-100 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded hover:bg-red-200 dark:hover:bg-red-900/40 transition-colors flex items-center justify-center flex-shrink-0"
                        title="Odstranit slevu"
                      >
                        <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Cart Summary */}
          <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-2 md:p-3 lg:p-4">
            <div className="space-y-1.5 md:space-y-2">
              <div className="flex justify-between text-xs md:text-sm text-gray-600 dark:text-gray-400">
                <span>Mezisoučet:</span>
                <span>{formatPosCzk(totalAmount)}</span>
              </div>
              {(discount || !!loyaltyResult?.discountTotal) && (
                <div className="flex justify-between text-xs md:text-sm text-green-600 dark:text-green-400">
                  <span>Sleva:</span>
                  <span>-{discountAmount.toFixed(2)} Kč</span>
                </div>
              )}
              <div className="border-t border-gray-200 dark:border-gray-600 pt-1.5 md:pt-2">
                <div className="flex justify-between items-center text-sm md:text-base lg:text-lg font-bold text-gray-900 dark:text-white">
                  <span>Celkem:</span>
                  <span>{formatPosCzk(finalAmount)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Checkout Button */}
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setShowCheckout(true)}
            data-tour="pos-zaplatit"
            className="w-full bg-gradient-to-r from-brand-500 to-brand-700 text-white py-2.5 md:py-3 px-3 md:px-4 lg:px-6 rounded-lg font-medium hover:from-brand-600 hover:to-brand-800 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 transition-all duration-200 shadow-brand-lg flex items-center justify-center text-xs md:text-sm lg:text-base"
          >
            <CreditCard className="h-3 w-3 md:h-4 md:w-4 lg:h-5 lg:w-5 mr-2 flex-shrink-0" />
            <span className="truncate">
              {finalAmount < 0 ? `Vrátit zákazníkovi ${formatPosCzk(Math.abs(finalAmount))}` : `Zaplatit ${formatPosCzk(finalAmount)}`}
            </span>
          </motion.button>
        </div>}

        {/* Left Column - Products / Quick Sale Keypad (na mobilu dole, na desktopu vlevo) */}
        <div className={restaurantCounter ? 'space-y-4' : 'lg:col-span-2 lg:order-1 space-y-3 md:space-y-4 lg:space-y-6'}>
          {restaurantCounter ? restaurantCounter({
            cart, discount, setDiscount, discountAmount, finalAmount, loyalty,
            modalOpen: showCheckout || showScanner || !!loyalty.sheet,
            closeScanner: showScanner ? () => setShowScanner(false) : undefined,
            replaceCart: (items) => {
              bumpCartRevision();
              setCart(items);
            },
            clear: () => {
              void clearCartState();
              setDiscount(null);
              clearLoyalty();
            },
            checkout: () => setShowCheckout(true),
            postpone: savePendingPurchase,
          }) : posInputMode === 'keypad' ? (
            <QuickSaleKeypad
              store={storeDoc}
              isReturnMode={isReturnMode}
              cartItemCount={cart.length}
              keyboardEnabled={
                posInputMode === 'keypad' &&
                !showCheckout &&
                !showDiscountModal &&
                !showPinnedManager &&
                !showSelectExtras &&
                !returnDialog && !showScanner &&
                !loyalty.sheet
              }
              onAdd={addQuickSale}
              onAddAndCheckout={addQuickSaleAndCheckout}
            />
          ) : (
            <>
          {/* Search */}
          <div className="relative" ref={searchContainerRef} data-tour="pos-hledani">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-5 w-5" />
            <input
              type="text"
              placeholder="Hledat produkty…"
              data-scanner-input
              onKeyDown={(e) => {
                // Číslo karty napsané ručně do hledání
                if (e.key !== 'Enter' || e.defaultPrevented || !searchTerm.trim()) return;
                const outcome = barcodeIndex.has(barcodeKey(searchTerm)) ? null : loyalty.scan(searchTerm);
                if (!outcome) return;
                setSearchTerm('');
                setShowAllProducts(false);
                e.currentTarget.blur();
                void outcome.then((m) => showScanToast(m.ok, m.detail ? `${m.title} · ${m.detail}` : m.title));
              }}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onFocus={() => setShowAllProducts(true)}
              className="w-full pl-10 pr-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
            />
            
            {/* Moderní popup s produkty */}
            {showAllProducts && (
              <div className="absolute top-full left-0 right-0 mt-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-xl shadow-2xl z-50 max-h-96 overflow-hidden">
                {/* Header popupu */}
                <div className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700">
                  <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    Všechny produkty ({filteredProducts.length})
                  </h3>
                  <button
                    type="button"
                    onPointerDown={keepSearchKeyboardOpen}
                    onClick={() => setShowAllProducts(false)}
                    className="text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300 p-1 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors inline-flex items-center justify-center"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                
                {/* Obsah popupu */}
                <div className="p-4 max-h-80 overflow-y-auto">
                  {filteredProducts.length === 0 ? (
                    <div className="text-center py-8">
                      <Package className="h-8 w-8 text-gray-400 mx-auto mb-3" />
                      <p className="text-sm text-gray-500 dark:text-gray-400">
                        {searchTerm ? `Žádné produkty neodpovídají vyhledávání "${searchTerm}"` : 'Žádné produkty nebyly nalezeny'}
                      </p>
                      {products.length === 0 && (
                        <div className="mt-3 space-y-2">
                          <p className="text-xs text-gray-400">
                            Produkty přidáte v záložce Katalog, nebo můžete rovnou zadat volnou částku.
                          </p>
                          <button
                            type="button"
                            onPointerDown={keepSearchKeyboardOpen}
                            onClick={() => {
                              setShowAllProducts(false);
                              setPosInputMode('keypad');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300 hover:bg-brand-100 dark:hover:bg-brand-900/50 text-xs font-medium transition-colors"
                          >
                            <Calculator className="h-3.5 w-3.5" />
                            Prodat volnou částku
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2">
                      {filteredProducts.map((product) => {
                        const isHighlighted = addedHighlight?.productId === product.id;
                        return (
                          <motion.button
                            key={product.id}
                            type="button"
                            onPointerDown={keepSearchKeyboardOpen}
                            onClick={() => addToCart(product)}
                            className={`w-full p-3 rounded-lg border border-gray-200 dark:border-gray-600 hover:border-brand-300 dark:hover:border-brand-600 hover:bg-brand-50 dark:hover:bg-brand-900/10 text-left group ${productPickButtonClass(isHighlighted)}`}
                        >
                          {isHighlighted && addedHighlight && (
                            <ProductAddedBadge count={addedHighlight.count} positionClassName="top-1.5 left-1.5" />
                          )}
                          <div className="flex items-center justify-between">
                            <div className="flex-1 min-w-0">
                              <h4 className="font-medium text-gray-900 dark:text-white text-sm truncate group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors">
                                {product.name}
                              </h4>
                            </div>
                            <div className="ml-3 flex-shrink-0">
                              <span className="text-lg font-bold text-brand-600 dark:text-brand-400">
                                {product.price} Kč
                              </span>
                            </div>
                          </div>
                        </motion.button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Prázdný katalog – rychlý přechod na prodej volnou částkou bez produktu */}
          {products.length === 0 && (
            <div className="bg-white dark:bg-gray-800 rounded-xl border border-dashed border-gray-300 dark:border-gray-600 p-6 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-brand-50 dark:bg-brand-900/20 text-brand-600 dark:text-brand-400 flex items-center justify-center mx-auto">
                <Calculator className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
                  Prodej bez produktu
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm mx-auto">
                  V katalogu zatím nejsou žádné položky. Částku můžete namarkovat rovnou přes číselnou klávesnici.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAllProducts(false);
                  setPosInputMode('keypad');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium transition-colors"
              >
                <Calculator className="h-4 w-4" />
                Otevřít číselnou klávesnici
              </button>
            </div>
          )}

          {/* Připnuté položky */}
          {pinnedProducts.length > 0 && (
            <PinnedProductsGrid
              products={pinnedProducts}
              highlightedProductId={addedHighlight?.productId ?? null}
              renderBadge={() =>
                addedHighlight ? <ProductAddedBadge count={addedHighlight.count} /> : null
              }
              pickButtonClass={productPickButtonClass}
              onProductClick={addToCart}
              onReorder={reorderPinnedProducts}
            />
          )}

          {/* Top 20 Nejprodávanějších */}
          {topSellingProducts.length > 0 && (
            <div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
                Nejprodávanější
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {topSellingProducts.map((product) => {
                  const isHighlighted = addedHighlight?.productId === product.id;
                  return (
                    <motion.button
                      key={product.id}
                      type="button"
                      onClick={() => addToCart(product)}
                      className={`bg-white dark:bg-gray-800 p-4 rounded-lg border border-gray-200 dark:border-gray-700 hover:border-brand-300 dark:hover:border-brand-600 text-left ${productPickButtonClass(isHighlighted)}`}
                    >
                      {isHighlighted && addedHighlight && (
                        <ProductAddedBadge count={addedHighlight.count} />
                      )}
                      <h4 className="font-medium text-gray-900 dark:text-white text-sm mb-2">
                        {product.name}
                      </h4>
                      <p className="text-lg font-bold text-brand-600 dark:text-brand-400">
                        {product.price} Kč
                      </p>
                    </motion.button>
                  );
                })}
              </div>
            </div>
          )}
            </>
          )}

          {/* Odložené nákupy – dostupné v režimu produktů i klávesnice */}
          {pendingPurchases.length > 0 && (
            <div>
              <div className={`flex items-center justify-between ${pendingPurchasesExpanded ? 'mb-4' : 'mb-0'}`}>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  Odložené nákupy
                </h3>
                <button
                  type="button"
                  onClick={() => setPendingPurchasesExpanded((v) => !v)}
                  className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700 transition-colors"
                  aria-expanded={pendingPurchasesExpanded}
                  aria-label={pendingPurchasesExpanded ? 'Skrýt odložené nákupy' : 'Zobrazit odložené nákupy'}
                >
                  <motion.span
                    animate={{ rotate: pendingPurchasesExpanded ? 0 : -90 }}
                    transition={{ duration: 0.2 }}
                    className="flex items-center justify-center"
                  >
                    <ChevronDown className="h-5 w-5" />
                  </motion.span>
                </button>
              </div>
              <motion.div
                initial={false}
                animate={{
                  height: pendingPurchasesExpanded ? 'auto' : 0,
                  opacity: pendingPurchasesExpanded ? 1 : 0,
                }}
                transition={{ duration: 0.25, ease: 'easeInOut' }}
                className="overflow-hidden"
              >
              <div className="space-y-3">
                {pendingPurchases.map((pending) => (
                  <motion.div
                    key={pending.id}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-white dark:bg-gray-800 p-4 rounded-lg border border-gray-200 dark:border-gray-700 hover:border-orange-300 dark:hover:border-orange-600 transition-all duration-200"
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center space-x-3">
                        <svg className="h-5 w-5 text-orange-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span className="text-sm text-gray-500 dark:text-gray-400">
                          {pending.createdAt.toLocaleString('cs-CZ', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>
                      <div className="flex items-center space-x-2">
                        <button
                          onClick={() => restorePendingPurchase(pending)}
                          className="px-3 py-1 bg-blue-100 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 rounded-lg text-sm hover:bg-blue-200 dark:hover:bg-blue-900/40 transition-colors"
                        >
                          Obnovit
                        </button>
                        <button
                          onClick={() => deletePendingPurchase(pending.id)}
                          className="px-3 py-1 bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded-lg text-sm hover:bg-red-200 dark:hover:bg-red-900/40 transition-colors"
                        >
                          Smazat
                        </button>
                      </div>
                    </div>
                    
                    {pending.loyalty && <p className="mb-2 truncate text-sm font-medium text-gray-900 dark:text-white">{pending.loyalty.name}</p>}
                    <div className="space-y-2 mb-3">
                      {pending.items.map((item, index) => (
                        <div key={index} className="flex justify-between text-sm">
                          <span className="text-gray-700 dark:text-gray-300">
                            {item.productName} × {item.quantity}
                          </span>
                          <span className={`font-medium ${
                            item.quantity < 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-white'
                          }`}>
                            {formatPosCzk(roundCzk(item.price * item.quantity))}
                          </span>
                        </div>
                      ))}
                    </div>
                    
                    {pending.discount && (
                      <div className="flex justify-between text-sm text-green-600 dark:text-green-400 mb-2">
                        <span>Sleva:</span>
                        <span>-{pending.discount.type === 'percentage' ? `${pending.discount.value}%` : `${pending.discount.value} Kč`}</span>
                      </div>
                    )}
                    
                    <div className="border-t border-gray-200 dark:border-gray-600 pt-2">
                      <div className="flex justify-between items-center">
                        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Celkem:</span>
                        <span className={`text-lg font-bold ${
                          pending.finalAmount < 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-white'
                        }`}>
                          {formatPosCzk(pending.finalAmount)}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                ))}
              </div>
              </motion.div>
            </div>
          )}
        </div>
      </div>

      {/* Doklad se nevytiskl – karta ve stylu ostatních oken, nad potvrzením platby */}
      <AnimatePresence>
        {failedPrint && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            className="fixed inset-x-0 bottom-0 z-[70] flex justify-center p-4 pointer-events-none"
          >
            <div className="pointer-events-auto w-full max-w-sm bg-white dark:bg-gray-800 rounded-2xl shadow-xl border border-gray-200 dark:border-gray-700 p-5">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 shrink-0 rounded-full bg-amber-100 dark:bg-amber-900/20 flex items-center justify-center">
                  <Printer className="w-6 h-6 text-amber-600 dark:text-amber-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white">Doklad se nevytiskl</h3>
                  <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{friendlyPrintError(failedPrint.message)}</p>
                </div>
              </div>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setFailedPrint(null)}
                  className="flex-1 px-4 py-2.5 rounded-lg text-sm font-medium bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600"
                >
                  Zavřít
                </button>
                <button
                  type="button"
                  onClick={retryFailedPrint}
                  disabled={retryingPrint}
                  className="flex-1 px-4 py-2.5 rounded-lg text-sm font-medium bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {retryingPrint ? 'Tisknu…' : 'Vytisknout znovu'}
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {scanToast && (
          <motion.div
            key={scanToast.id}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="fixed inset-x-0 bottom-6 z-[75] flex justify-center px-4 pointer-events-none"
          >
            <div className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-white shadow-xl ${scanToast.ok ? 'bg-emerald-600' : 'bg-red-600'}`}>
              <ScanBarcode className="h-4 w-4 flex-shrink-0" />
              <span className="truncate">{scanToast.text}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {allowReturns && returnDialog && <ReceiptReturn key={storeId} storeId={storeId} ownerUid={storeOwnerUid}
        close={() => setReturnDialog(false)}
        manual={() => { setReturnDialog(false); activateReturnMode(); }} />}
      <AnimatePresence>
        {!restaurantCounter && showScanner && (
          <BarcodeScanner
            mode="cart"
            title={isReturnMode ? 'Skenování – vratka' : 'Skenování do košíku'}
            cards={loyalty.on}
            customer={loyalty.customer ? (loyalty.customer.card?.name ?? 'Karta bez internetu') : null}
            onClose={() => setShowScanner(false)}
            onCode={handleScannedCode}
            lines={scannerLines}
            total={finalAmount}
            onChangeQuantity={updateQuantity}
          />
        )}
      </AnimatePresence>

      {loyalty.sheet && loyalty.mod && (
        <loyalty.mod.CustomerSheet
          key={loyalty.sheet.number ?? 'zakaznik'}
          storeId={storeId}
          view={loyalty.sheet.view}
          number={loyalty.sheet.number}
          onPick={(cardId) => loyalty.attach(cardId)}
          onCreated={(card) => loyalty.accept(card)}
          onScan={() => { loyalty.open(null); openScanner(); }}
          onClose={() => loyalty.open(null)}
        />
      )}

      {/* Modals */}
      <AnimatePresence>
        {showCheckout && (
          <CheckoutModal
            onClose={() => setShowCheckout(false)}
            cart={cart}
            totalAmount={totalAmount}
            storeId={storeId}
            storeName={storeName}
            discount={discount}
            discountAmount={discountAmount}
            finalAmount={finalAmount}
            loyalty={loyalty.sale}
            testProductIds={testProductIds}
            productVatRates={productVatRates}
            productCosts={canSeeProfit ? productCostsRef.current : undefined}
            onEetResult={(result, sale) => {
              if (result.kind === 'legacy' || !storeOwnerUid) return;
              setEetResultSource({ kind: 'checkout', saleId: sale.saleId, save: result, amountLabel: sale.amountLabel, isTest: sale.isTest });
            }}
            onSuccess={() => {
              void clearCartState();
              setShowCheckout(false);
              setDiscount(null); // Reset slevy po úspěšném prodeji
              clearLoyalty();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showDiscountModal && (
          <DiscountModal
            onClose={() => setShowDiscountModal(false)}
            onApply={(discountData) => {
              setDiscount(discountData);
              setShowDiscountModal(false);
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showPinnedManager && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
            onClick={() => { setShowPinnedManager(false); setPinnedSearchTerm(''); }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              className="w-full max-w-lg bg-white dark:bg-gray-800 rounded-2xl shadow-2xl overflow-hidden max-h-[85vh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header ve stylu ostatních modálů */}
              <div className="bg-gradient-to-r from-brand-500 to-brand-700 px-6 py-4 flex-shrink-0">
                <div className="flex items-center justify-between">
                  <div className="flex items-center">
                    <Pin className="h-6 w-6 text-white mr-3" />
                    <div>
                      <h2 className="text-xl font-semibold text-white">Připnuté položky</h2>
                      <p className="text-xs text-brand-100">
                        {pinnedProducts.length === 0
                          ? 'Zatím nic nepřipnuto'
                          : `Připnuto: ${pinnedProducts.length}`}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => { setShowPinnedManager(false); setPinnedSearchTerm(''); }}
                    className="w-8 h-8 flex items-center justify-center text-white hover:text-gray-200 transition-colors rounded-lg hover:bg-white hover:bg-opacity-20"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              <div className="overflow-y-auto flex-1">
                {/* Připnuté – v pořadí z mřížky, s řazením a odepnutím */}
                <div className="p-4 border-b border-gray-200 dark:border-gray-700">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">
                    Připnuté v mřížce
                  </h3>
                  {pinnedProducts.length === 0 ? (
                    <p className="text-sm text-gray-500 dark:text-gray-400 py-3 text-center">
                      Vyhledejte produkt níže a připněte ho tlačítkem +
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {pinnedProducts.map((product, index) => (
                        <motion.div
                          key={product.id}
                          layout
                          transition={{ duration: 0.15 }}
                          className="flex items-center gap-2 px-3 py-2 rounded-lg border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/15"
                        >
                          <span className="w-5 text-center text-xs font-semibold text-brand-400 dark:text-brand-500 flex-shrink-0">
                            {index + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <span className="block font-medium text-sm text-gray-900 dark:text-white truncate">
                              {product.name}
                            </span>
                            <span className="text-xs text-brand-600 dark:text-brand-400">
                              {product.price} Kč
                            </span>
                          </div>
                          <div className="flex items-center gap-0.5 flex-shrink-0">
                            <button
                              onClick={() => movePinnedProduct(product.id, -1)}
                              disabled={index === 0}
                              className="w-7 h-7 flex items-center justify-center rounded-md text-gray-500 dark:text-gray-400 hover:bg-brand-100 dark:hover:bg-brand-900/40 disabled:opacity-30 transition-colors"
                              title="Posunout výš"
                            >
                              <ChevronUp className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => movePinnedProduct(product.id, 1)}
                              disabled={index === pinnedProducts.length - 1}
                              className="w-7 h-7 flex items-center justify-center rounded-md text-gray-500 dark:text-gray-400 hover:bg-brand-100 dark:hover:bg-brand-900/40 disabled:opacity-30 transition-colors"
                              title="Posunout níž"
                            >
                              <ChevronDown className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => togglePinnedProduct(product.id)}
                              className="w-7 h-7 flex items-center justify-center rounded-md text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                              title="Odepnout"
                            >
                              <PinOff className="h-4 w-4" />
                            </button>
                          </div>
                        </motion.div>
                      ))}
                    </div>
                  )}
                  {pinnedProducts.length > 1 && (
                    <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-2">
                      Tip: pořadí změníte i dlouhým podržením karty přímo v mřížce.
                    </p>
                  )}
                </div>

                {/* Přidání dalších produktů */}
                <div className="p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">
                    Přidat produkt
                  </h3>
                  <div className="relative mb-3">
                    <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={pinnedSearchTerm}
                      onChange={(e) => setPinnedSearchTerm(e.target.value)}
                      placeholder="Hledat produkt…"
                      className="w-full pl-9 pr-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    {filteredPinnedManagerProducts
                      .filter((product) => !pinnedProductIds.includes(product.id))
                      .map((product) => (
                        <button
                          key={product.id}
                          onClick={() => togglePinnedProduct(product.id)}
                          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 hover:border-brand-300 dark:hover:border-brand-600 hover:bg-brand-50/50 dark:hover:bg-brand-900/10 text-left transition-colors group"
                        >
                          <div className="flex-1 min-w-0">
                            <span className="block font-medium text-sm text-gray-900 dark:text-white truncate">
                              {product.name}
                            </span>
                            <span className="text-xs text-gray-500 dark:text-gray-400">
                              {product.price} Kč
                            </span>
                          </div>
                          <span className="w-7 h-7 flex items-center justify-center rounded-md text-gray-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 group-hover:bg-brand-100 dark:group-hover:bg-brand-900/30 transition-colors flex-shrink-0">
                            <Plus className="h-4 w-4" />
                          </span>
                        </button>
                      ))}
                    {filteredPinnedManagerProducts.filter((p) => !pinnedProductIds.includes(p.id)).length === 0 && (
                      <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">
                        {pinnedSearchTerm.trim()
                          ? 'Žádné produkty pro hledaný výraz.'
                          : 'Všechny produkty už jsou připnuté.'}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showSelectExtras && extrasParentItemId && (
          <SelectExtrasModal
            storeId={storeId}
            onClose={() => { setShowSelectExtras(false); setExtrasParentItemId(null); }}
            onSelect={handleSelectExtras}
          />
        )}
      </AnimatePresence>

      {/* EET 2.0: výsledek evidence (checkout i SumUp návrat) */}
      <AnimatePresence>
        {eetEnabled && eetResultSource && storeOwnerUid && (
          <EetResultHost
            key={eetResultSource.saleId}
            uid={storeOwnerUid}
            storeId={storeId}
            store={storeDoc}
            source={eetResultSource}
            onClose={closeEetResult}
          />
        )}
      </AnimatePresence>

      {/* Popup potvrzení úspěšné platby (SumUp návrat) – zavře se samo po odpočtu */}
      <AnimatePresence>
        {successPopupCountdown !== null && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4"
            onClick={() => setSuccessPopupCountdown(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              className="w-full max-w-sm bg-white dark:bg-gray-800 rounded-2xl shadow-xl p-8 text-center relative"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => setSuccessPopupCountdown(null)}
                aria-label="Zavřít"
                className="absolute top-3 right-3 w-8 h-8 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center justify-center text-gray-500 dark:text-gray-400"
              >
                ✕
              </button>
              <motion.div
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.1, type: 'spring', stiffness: 300, damping: 20 }}
                className="mx-auto w-20 h-20 bg-green-100 dark:bg-green-900/20 rounded-full flex items-center justify-center mb-5"
              >
                <CheckCircle className="w-12 h-12 text-green-600 dark:text-green-400" />
              </motion.div>
              <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2">
                Platba byla úspěšná!
              </h3>
              <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
                Prodej byl zaznamenán a košík vyčištěn.
              </p>
              <p className="text-xs text-gray-400 dark:text-gray-500">
                Okno se zavře za {successPopupCountdown} s
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
