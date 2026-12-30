'use client';

import { useStoreOwnerUid as useReportOwner, useStorePermission as useGrantedPermission } from '@/contexts/StoreContext';
import React, { useState, useEffect, useMemo } from 'react';
import { authHeaders } from '@/lib/authHeaders';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/firebase';
import { collection, query, where, orderBy, onSnapshot, Timestamp } from 'firebase/firestore';
import { format, startOfDay, endOfDay, startOfMonth, endOfMonth } from 'date-fns';
import { cs } from 'date-fns/locale';
import { Sale, Product } from '@/types';
import { saleTipInCzk } from '@/lib/saleTip';
import { motion } from 'framer-motion';
import { FileText, Calendar, TrendingDown, DollarSign, Users, CreditCard, Banknote, Mail, BarChart3, Euro, Calculator, QrCode, Package } from 'lucide-react';
import { generateEmailContent, reportSubject, EmailReportData, buildEmailReportData } from '@/lib/email';
import { ProfitPrivacy, PrivateProfit, PrivateAmount } from '@/components/pos/ProfitPrivacy';
import { computeVatBreakdown, formatVatAmount, isVatSale, sumVatBreakdowns } from '@/lib/vat';
import { useStore } from '@/contexts/StoreContext';
import { TestSalesReportControls } from '@/components/pos/TestSalesReportControls';
import { filterSales, isTestSale, summarizeTestSales, testSalesUiEnabled } from '@/lib/testSales';
import { isEetEnabled } from '@/lib/eet/flags';
import { pluralDoklad, pluralPolozka, summarizeEetReport } from '@/lib/eetUi';
import { ReportsBodySkeleton } from '@/components/ui/Skeleton';
import { isQuickSaleItem } from './quickSale';
import {
  fetchRedactedProducts,
  fetchRedactedSalesRange,
  onStoreProductsChanged,
  onStoreSalesChanged,
} from '@/lib/employees/storeDataClient';

// Rozšířený User interface s prodejnami
interface ExtendedUser {
  uid: string;
  email: string;
  displayName?: string | null;
  createdAt: Date;
  settings: {
    eurRate: number;
    theme: 'light' | 'dark' | 'auto';
  };
  stores?: Array<{
    id: string;
    name: string;
    createdAt: Date;
    updatedAt: Date;
    isActive: boolean;
  }>;
}

interface ReportsViewProps {
  storeId: string;
}

// Prázdné nebo nedokončené pole (např. smazané datum) se ignoruje, jinak by
// neplatné datum shodilo formátování i dotaz na tržby.
function parseDateInput(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}
const isTimeInput = (value: string) => /^\d{2}:\d{2}$/.test(value);

function combineDateAndTime(date: Date, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  const combined = startOfDay(date);
  combined.setHours(hours, minutes, 0, 0);
  return combined;
}

function formatCustomPeriodDate(date: Date, time: string, boundary: 'start' | 'end'): string {
  const dateLabel = format(date, 'd.M.yyyy', { locale: cs });
  const prefix = boundary === 'start' ? 'od' : 'do';
  return `${dateLabel} ${prefix} ${time}`;
}

function formatCustomPeriodRange(
  startDate: Date,
  startTime: string,
  endDate: Date,
  endTime: string
): string {
  const sameDay = format(startDate, 'yyyy-MM-dd') === format(endDate, 'yyyy-MM-dd');
  if (sameDay) {
    const dateLabel = format(startDate, 'd.M.yyyy', { locale: cs });
    return `${dateLabel} od ${startTime} do ${endTime}`;
  }
  return `${formatCustomPeriodDate(startDate, startTime, 'start')} – ${formatCustomPeriodDate(endDate, endTime, 'end')}`;
}

function getCustomPeriodEmailLabels(
  startDate: Date,
  startTime: string,
  endDate: Date,
  endTime: string
): { startDate: string; endDate: string } {
  const sameDay = format(startDate, 'yyyy-MM-dd') === format(endDate, 'yyyy-MM-dd');
  if (sameDay) {
    const dateLabel = format(startDate, 'd.M.yyyy', { locale: cs });
    return {
      startDate: `${dateLabel} od ${startTime}`,
      endDate: `do ${endTime}`,
    };
  }
  return {
    startDate: formatCustomPeriodDate(startDate, startTime, 'start'),
    endDate: formatCustomPeriodDate(endDate, endTime, 'end'),
  };
}

const periodInputClassName =
  'px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm';

export const ReportsView: React.FC<ReportsViewProps> = ({ storeId }) => {
  const granted = useGrantedPermission('reportsClose');
  const canSeeProfit = useGrantedPermission('reportsProfit');
  const { user, firebaseUser } = useAuth();
  const storeDoc = useStore();
  const [sales, setSales] = useState<Sale[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  // ready = potvrzeno serverem (odeslání/PDF), shown = už máme data aspoň z lokální cache (zobrazení).
  const [salesStatus, setSalesStatus] = useState({ key: '', ready: false, error: false, shown: false });
  const [productsStatus, setProductsStatus] = useState({ key: '', ready: false, error: false, shown: false });
  const [retry, setRetry] = useState(0);
  const [offline, setOffline] = useState(false);
  const [generatingPDF, setGeneratingPDF] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState<'day' | 'month' | 'total' | 'custom'>('day');
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [customStartDate, setCustomStartDate] = useState(new Date());
  const [customEndDate, setCustomEndDate] = useState(new Date());
  const [customStartTime, setCustomStartTime] = useState('00:00');
  const [customEndTime, setCustomEndTime] = useState('23:59');
  const [showActionNameModal, setShowActionNameModal] = useState(false);
  const [actionName, setActionName] = useState('');
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successCountdown, setSuccessCountdown] = useState(5);
  // Testovací prodeje se do uzávěrky (obrazovka i e-mail) počítají jen po zaškrtnutí.
  const [includeTestSales, setIncludeTestSales] = useState(false);

  // Cast user na ExtendedUser
  const extendedUser = user as ExtendedUser | null;

  const customRangeStart = useMemo(
    () => combineDateAndTime(customStartDate, customStartTime),
    [customStartDate, customStartTime]
  );
  const customRangeEnd = useMemo(
    () => combineDateAndTime(customEndDate, customEndTime),
    [customEndDate, customEndTime]
  );
  const isCustomRangeInvalid = customRangeStart.getTime() > customRangeEnd.getTime();

  const uid = useReportOwner();
  const storeKey = JSON.stringify([uid, storeId, retry]);
  const range = useMemo(() => {
    if (selectedPeriod === 'day') return [startOfDay(selectedDate), endOfDay(selectedDate)];
    if (selectedPeriod === 'month') return [startOfMonth(selectedDate), endOfMonth(selectedDate)];
    if (selectedPeriod === 'custom') return [customRangeStart, customRangeEnd];
    return null;
  }, [selectedPeriod, selectedDate, customRangeStart, customRangeEnd]);
  const rangeKey = JSON.stringify([storeKey, range?.map(date => date.getTime())]);
  const invalidRange = selectedPeriod === 'custom' && isCustomRangeInvalid;
  // Klíč blokuje starý součet už při renderu nového období, ještě před spuštěním effectu.
  const loadError = (salesStatus.key === rangeKey && salesStatus.error) ||
    (productsStatus.key === storeKey && productsStatus.error);
  const reportReady = !invalidRange && salesStatus.key === rangeKey && salesStatus.ready &&
    productsStatus.key === storeKey && productsStatus.ready && !loadError;
  // Přehled ukážeme hned z lokální cache; akce (e-mail, PDF) čekají na potvrzení serverem.
  const reportShown = !invalidRange && !loadError &&
    salesStatus.key === rangeKey && (salesStatus.ready || salesStatus.shown) &&
    productsStatus.key === storeKey && (productsStatus.ready || productsStatus.shown);
  const reportSyncing = reportShown && !reportReady;

  useEffect(() => {
    const updateOnline = () => setOffline(!navigator.onLine);
    updateOnline();
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  useEffect(() => {
    if (!uid || !storeId || invalidRange) return;
    let active = true;
    setSalesStatus({ key: rangeKey, ready: false, error: false, shown: false });
    let unsubscribe = () => {};
    // U vlastního období se data i čas mění po krocích; odběr spustíme až po krátké pauze,
    // aby každé kliknutí v kalendáři nezakládalo nový dotaz na server.
    const timer = setTimeout(() => {
      if (!canSeeProfit) {
        const load = async () => {
          try {
            const list = await fetchRedactedSalesRange(
              storeId,
              uid,
              range ? { fromMs: range[0].getTime(), toMs: range[1].getTime() } : {}
            );
            if (!active) return;
            setSales(list);
            setSalesStatus({ key: rangeKey, ready: true, error: false, shown: true });
          } catch {
            if (active) setSalesStatus({ key: rangeKey, ready: false, error: true, shown: false });
          }
        };
        void load();
        unsubscribe = onStoreSalesChanged(storeId, () => void load());
        return;
      }

      const salesRef = collection(db, 'users', uid, 'stores', storeId, 'sales');
      const salesQuery = range
        ? query(salesRef,
            where('createdAt', '>=', Timestamp.fromDate(range[0])),
            where('createdAt', '<=', Timestamp.fromDate(range[1])),
            orderBy('createdAt', 'desc'))
        : query(salesRef, orderBy('createdAt', 'desc'));
      unsubscribe = onSnapshot(salesQuery, { includeMetadataChanges: true }, (snapshot) => {
        if (!active) return;
        // Lokální cache může obsahovat jen část období. Metadata zachytí i potvrzení beze změny dat.
        const ready = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
        // Prázdná cache nic neříká (období mohlo jen ještě nedorazit) – tu nezobrazujeme.
        const shown = ready || snapshot.docs.length > 0;
        if (shown) {
          setSales(snapshot.docs.map(doc => {
            const data = doc.data();
            return { ...data, id: doc.id, createdAt: data.createdAt?.toDate() || new Date() } as Sale;
          }));
        }
        // Změny jen v metadatech nemají překreslovat celý přehled.
        setSalesStatus(prev => prev.key === rangeKey && prev.ready === ready && prev.shown === shown && !prev.error ? prev : { key: rangeKey, ready, error: false, shown });
      }, () => {
        if (active) setSalesStatus({ key: rangeKey, ready: false, error: true, shown: false });
      });
    }, selectedPeriod === 'custom' ? 350 : 0);
    return () => { active = false; clearTimeout(timer); unsubscribe(); };
  }, [uid, storeId, range, rangeKey, invalidRange, selectedPeriod, canSeeProfit]);

  // Produkty nezávisí na období; při změně období není třeba obnovovat jejich odběr.
  useEffect(() => {
    if (!uid || !storeId) return;
    let active = true;
    setProductsStatus({ key: storeKey, ready: false, error: false, shown: false });
    if (!canSeeProfit) {
      const load = async () => {
        try {
          const list = await fetchRedactedProducts(storeId, uid);
          if (!active) return;
          setProducts(list);
          setProductsStatus({ key: storeKey, ready: true, error: false, shown: true });
        } catch {
          if (active) setProductsStatus({ key: storeKey, ready: false, error: true, shown: false });
        }
      };
      void load();
      const unsub = onStoreProductsChanged(storeId, () => void load());
      return () => {
        active = false;
        unsub();
      };
    }

    const unsubscribe = onSnapshot(
      collection(db, 'users', uid, 'stores', storeId, 'products'),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!active) return;
        const ready = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
        const shown = ready || snapshot.docs.length > 0;
        if (shown) {
          setProducts(snapshot.docs.map(doc => ({
            ...doc.data(), id: doc.id,
            createdAt: doc.data().createdAt?.toDate() || new Date(),
            updatedAt: doc.data().updatedAt?.toDate() || new Date(),
          } as Product)));
        }
        setProductsStatus(prev => prev.key === storeKey && prev.ready === ready && prev.shown === shown && !prev.error ? prev : { key: storeKey, ready, error: false, shown });
      },
      () => {
        if (active) setProductsStatus({ key: storeKey, ready: false, error: true, shown: false });
      }
    );
    return () => { active = false; unsubscribe(); };
  }, [uid, storeId, storeKey, canSeeProfit]);

  const handlePeriodChange = (period: 'day' | 'month' | 'total' | 'custom') => {
    setSelectedPeriod(period);
  };

  // Období filtruje Firestore dotaz; klient jen vynechá testovací prodeje (pokud nejsou zahrnuty).
  const getFilteredSales = () => filterSales(sales, includeTestSales);
  const testSalesSummary = useMemo(() => summarizeTestSales(sales), [sales]);
  const showTestSalesControls = testSalesUiEnabled(storeDoc) || testSalesSummary.count > 0;
  // EET 2.0: „z toho zaevidováno v EET“ a počet neodeslaných (jen při zapnutém EET).
  const eetEnabled = isEetEnabled(storeDoc);
  const eetSummary = useMemo(() => (eetEnabled ? summarizeEetReport(sales) : null), [eetEnabled, sales]);

  const getReportData = () => {
    const filteredSales = getFilteredSales();
    const eurRate = extendedUser?.settings?.eurRate || 25.0;
    
    // Výpočet tržeb podle měn
    let totalSalesCZK = 0; // Celková tržba přepočtená na koruny
    let salesInCZK = 0; // Tržby v korunách
    let salesInEUR = 0; // Skutečně vybrané eura (po vrácení)
    
    filteredSales.forEach(sale => {
      if (sale.currency === 'EUR' && sale.eurRate) {
        // Prodej v eurech
        const amountInCZK = sale.totalAmount * sale.eurRate;
        totalSalesCZK += amountInCZK;
        
        // Přidej skutečně vybrané eura po vrácení
        if (sale.paidAmount && sale.paidCurrency === 'EUR') {
          const returnedEur = sale.changeAmountEUR && sale.changeAmountEUR > 0 ? sale.changeAmountEUR : 0;
          salesInEUR += sale.paidAmount - returnedEur;
        } else {
          // Fallback - pokud nejsou uloženy informace o platbě
          salesInEUR += sale.totalAmount;
        }
      } else {
        // Prodej v korunách
        totalSalesCZK += sale.totalAmount;
        salesInCZK += sale.totalAmount;
      }
    });
    
    const cashSales = filteredSales
      .filter(sale => sale.paymentMethod === 'cash')
      .reduce((sum, sale) => {
        if (sale.currency === 'EUR' && sale.eurRate) {
          return sum + (sale.totalAmount * sale.eurRate);
        }
        return sum + sale.totalAmount;
      }, 0);
    const cardSales = filteredSales
      .filter(sale => sale.paymentMethod === 'card')
      .reduce((sum, sale) => {
        if (sale.currency === 'EUR' && sale.eurRate) {
          return sum + (sale.totalAmount * sale.eurRate);
        }
        return sum + sale.totalAmount;
      }, 0);
    const qrSales = filteredSales
      .filter(sale => sale.paymentMethod === 'qr')
      .reduce((sum, sale) => {
        if (sale.currency === 'EUR' && sale.eurRate) {
          return sum + (sale.totalAmount * sale.eurRate);
        }
        return sum + sale.totalAmount;
      }, 0);
    const customerCount = filteredSales.length;

    // Výpočet celkových nákladů, zisku a prodaných kusů
    let totalCosts = 0;
    let totalProfit = 0;
    let totalItemsSold = 0;

    // Vytvoření mapy produktů pro rychlé vyhledávání
    const productMap = new Map(products.map(p => [p.id, p]));

    filteredSales.forEach(sale => {
      sale.items?.forEach(item => {
        totalItemsSold += item.quantity;
        // Přednostně použij nákupní cenu zafixovanou v okamžiku prodeje;
        // u starších prodejů (bez item.cost) padni zpět na aktuální cenu z katalogu.
        const lockedCost = typeof item.cost === 'number' ? item.cost : undefined;
        const product = productMap.get(item.productId);
        const unitCost = lockedCost !== undefined ? lockedCost : product?.cost;
        if (unitCost !== undefined) {
          totalCosts += unitCost * item.quantity;
        }
      });
    });

    // Plátce DPH: DPH z daňových dokladů není výnos, zisk se počítá ze základu daně.
    const vatBreakdown = sumVatBreakdowns(filteredSales.filter(isVatSale).map((sale) => computeVatBreakdown(sale)));
    totalProfit = totalSalesCZK - vatBreakdown.vat - totalCosts;

    // Výpočet celkových slev
    const totalDiscounts = filteredSales.reduce((sum, sale) => {
      return sum + (sale.discountAmount || 0);
    }, 0);

    // Počet prodejů se slevou
    const salesWithDiscount = filteredSales.filter(sale => (sale.discount || sale.loyalty) && sale.discountAmount && sale.discountAmount > 0).length;
    // Z toho slevy z věrnostních karet
    const loyaltyDiscounts = filteredSales.reduce((sum, sale) => sum + (sale.loyalty?.discountTotal ?? 0), 0);

    const totalTips = filteredSales.reduce((sum, sale) => sum + saleTipInCzk(sale), 0);

    return {
      totalSales: totalSalesCZK, // Celková tržba v korunách
      salesInCZK, // Tržby v korunách (odečtené vrácené koruny)
      salesInEUR, // Skutečně vybrané eura
      cashSales,
      cardSales,
      qrSales,
      customerCount,
      totalCosts, // Celkové náklady
      totalProfit, // Celkový zisk
      totalDiscounts, // Celkové slevy
      salesWithDiscount, // Počet prodejů se slevou
      loyaltyDiscounts, // Z toho věrnostní slevy
      totalTips,
      totalItemsSold,
      vatBreakdown,
      sales: filteredSales,
    };
  };

  const reportData = useMemo(
    () => getReportData(),
    [sales, products, selectedPeriod, selectedDate, customStartDate, customEndDate, extendedUser, includeTestSales]
  );
  const productMap = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const soldProductsSummary = useMemo(
    () =>
      Array.from(
        reportData.sales.reduce((acc, sale) => {
          sale.items?.forEach((item) => {
            const quick = isQuickSaleItem(item);
            const key = quick
              ? `quick-sale:${item.productName.trim().toLowerCase()}`
              : item.productId || item.productName;
            const product = quick ? undefined : productMap.get(item.productId);
            const unitCost = typeof item.cost === 'number' ? item.cost : product?.cost || 0;
            const revenue = item.price * item.quantity;
            const costs = unitCost * item.quantity;
            const itemVat = typeof item.vatRate === 'number' && item.vatRate > 0 ? (revenue * item.vatRate) / (100 + item.vatRate) : 0;
            const profit = revenue - itemVat - costs;

            const existing = acc.get(key);
            if (existing) {
              if (existing.unitPrice !== item.price) existing.unitPrice = null;
              existing.quantity += item.quantity;
              existing.revenue += revenue;
              existing.costs += costs;
              existing.profit += profit;
              return;
            }

            acc.set(key, {
              name: item.productName,
              quantity: item.quantity,
              unitPrice: item.price,
              revenue,
              costs,
              profit,
            });
          });

          return acc;
        }, new Map<string, {
          name: string;
          quantity: number;
          unitPrice: number | null;
          revenue: number;
          costs: number;
          profit: number;
        }>())
      ).sort((a, b) => b[1].revenue - a[1].revenue),
    [reportData.sales, productMap]
  );

  const buildEmailPayload = (): EmailReportData => {
    const reportData = getReportData();
    const customPeriodLabels =
      selectedPeriod === 'custom'
        ? getCustomPeriodEmailLabels(customStartDate, customStartTime, customEndDate, customEndTime)
        : null;

    return buildEmailReportData(
      {
        storeName: storeDoc?.name || extendedUser?.stores?.find((s) => s.id === storeId)?.name || 'Neznámá prodejna',
        period:
          selectedPeriod === 'day'
            ? 'Denní'
            : selectedPeriod === 'month'
              ? 'Měsíční'
              : selectedPeriod === 'custom'
                ? 'Vlastní období'
                : 'Celková',
        startDate:
          selectedPeriod === 'day'
            ? format(selectedDate, 'd.M.yyyy (EEEE)', { locale: cs })
            : selectedPeriod === 'month'
              ? format(selectedDate, 'MMMM yyyy', { locale: cs })
              : selectedPeriod === 'custom'
                ? customPeriodLabels!.startDate
                : storeDoc?.createdAt
                  ? format(storeDoc.createdAt instanceof Date ? storeDoc.createdAt : new Date(storeDoc.createdAt), 'd.M.yyyy', { locale: cs })
                  : extendedUser?.stores?.find((s) => s.id === storeId)?.createdAt
                  ? format(extendedUser.stores.find((s) => s.id === storeId)!.createdAt, 'd.M.yyyy', { locale: cs })
                  : 'Od založení',
        endDate:
          selectedPeriod === 'day'
            ? format(selectedDate, 'd.M.yyyy (EEEE)', { locale: cs })
            : selectedPeriod === 'month'
              ? format(selectedDate, 'MMMM yyyy', { locale: cs })
              : selectedPeriod === 'custom'
                ? customPeriodLabels!.endDate
                : format(new Date(), 'd.M.yyyy', { locale: cs }),
      },
      {
        totalSales: reportData.totalSales,
        salesInCZK: reportData.salesInCZK,
        salesInEUR: reportData.salesInEUR,
        cashSales: reportData.cashSales,
        cardSales: reportData.cardSales,
        qrSales: reportData.qrSales,
        customerCount: reportData.customerCount,
        totalCosts: reportData.totalCosts,
        totalProfit: reportData.totalProfit,
        totalDiscounts: reportData.totalDiscounts,
        salesWithDiscount: reportData.salesWithDiscount,
        totalTips: reportData.totalTips,
      },
      reportData.sales,
      products.map((product) => ({ id: product.id, cost: product.cost })),
      { includeTest: includeTestSales }
    );
  };

  const generatePDFReport = async (customActionName?: string) => {
    if (!granted || !reportReady) return;
    if (!user || !firebaseUser) {
      alert('Pro generování uzávěrky musíte být přihlášeni');
      return;
    }

    setGeneratingPDF(true);
    try {
      // Generování uzávěrky lokálně v prohlížeči
      console.log('🔍 Generating report locally...');
      
      // Získej filtrované prodeje
      const filteredSales = getFilteredSales();
      
      if (filteredSales.length === 0) {
        alert('Pro generování uzávěrky potřebujete mít alespoň jeden prodej v vybraném období.');
        return;
      }

      const emailPayload = buildEmailPayload();
      await sendReportEmail(emailPayload, user.email || '', customActionName);

      // Zobraz potvrzovací modal s odpočtem a automatickým zavřením
      setShowSuccessModal(true);
      setSuccessCountdown(5);
      const intervalId = setInterval(() => {
        setSuccessCountdown(prev => {
          if (prev <= 1) {
            clearInterval(intervalId);
            setShowSuccessModal(false);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      
    } catch (error: unknown) {
      console.error('❌ Error generating report:', error);
      
      let errorMessage = 'Neznámá chyba';
      if (error instanceof Error) {
        errorMessage = error.message;
      }
      
      alert('Chyba při generování uzávěrky: ' + errorMessage);
    } finally {
      setGeneratingPDF(false);
    }
  };

  const sendReportEmail = async (
    reportData: EmailReportData,
    userEmail: string,
    customActionName?: string
  ) => {
    try {
      // Obsah skládá server a posílá ho jen na e-mail účtu.
      const response = await fetch('/api/send-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(await authHeaders()),
        },
        body: JSON.stringify({ report: reportData, actionName: customActionName, ownerUid: uid, storeId }),
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      await response.json();
      
    } catch (error) {
      console.error('❌ Error sending email via SMTP:', error);
      
      // Fallback: otevři email klienta s předvyplněnými daty
      const emailSubject = reportSubject(reportData, customActionName);
      const emailContent = generateEmailContent(reportData, customActionName, { hideProfit: !canSeeProfit });
      const mailtoLink = `mailto:${userEmail}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailContent.text)}`;
      
      console.log('📧 Fallback: opening email client');
      window.open(mailtoLink);
      
      throw new Error(`Chyba při odesílání emailu přes SMTP: ${error instanceof Error ? error.message : 'Neznámá chyba'}`);
    }
  };

  const handleActionNameSubmit = () => {
    const trimmedActionName = actionName.trim();
    if (selectedPeriod === 'custom') {
      generatePDFReport(trimmedActionName || 'vlastni obdobi uzaverka');
    } else {
      generatePDFReport(trimmedActionName || undefined);
    }
    setShowActionNameModal(false);
    setActionName('');
  };

  const handleActionNameCancel = () => {
    setShowActionNameModal(false);
    setActionName('');
  };

  const formatDate = (date: Date) => {
    if (selectedPeriod === 'day') {
      return format(date, 'EEEE, d. MMMM yyyy', { locale: cs });
    } else if (selectedPeriod === 'month') {
      return format(date, 'MMMM yyyy', { locale: cs });
    } else if (selectedPeriod === 'custom') {
      if (isCustomRangeInvalid) {
        return 'Neplatný interval';
      }
      return formatCustomPeriodRange(customStartDate, customStartTime, customEndDate, customEndTime);
    } else {
      return 'Od založení obchodu';
    }
  };

  return (
    // Odkrytí platí pro návštěvu uzávěrek, nezávisle na zvoleném období.
    // Odchod ze stránky nebo změna účtu/provozovny ochranu resetuje.
    <ProfitPrivacy key={JSON.stringify([uid, storeId])} storeId={storeId}>
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
          Přehled a reporty
        </h2>
        <div className="flex space-x-3">
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => {
              if (selectedPeriod === 'day' || selectedPeriod === 'custom') {
                setShowActionNameModal(true);
              } else {
                generatePDFReport();
              }
            }}
            disabled={!granted || !reportReady || generatingPDF || reportData.sales.length === 0}
            className="bg-green-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 flex items-center"
          >
            {generatingPDF ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                Odesílám uzávěrku…
              </>
            ) : (
              <>
                <Mail className="h-4 w-4 mr-2" />
                Email uzávěrka
              </>
            )}
          </motion.button>
        </div>
      </div>

      {/* Period Selection */}
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-6">
        <div data-tour="uzaverky" className="flex flex-wrap gap-2 mb-4">
          <button
            onClick={() => handlePeriodChange('day')}
            className={`px-3 py-2 sm:px-4 rounded-lg font-medium transition-colors text-sm sm:text-base ${
              selectedPeriod === 'day'
                ? 'bg-brand-600 text-white'
                : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
            }`}
          >
            Den
          </button>
          <button
            onClick={() => handlePeriodChange('month')}
            className={`px-3 py-2 sm:px-4 rounded-lg font-medium transition-colors text-sm sm:text-base ${
              selectedPeriod === 'month'
                ? 'bg-brand-600 text-white'
                : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
            }`}
          >
            Měsíc
          </button>
          <button
            onClick={() => handlePeriodChange('custom')}
            className={`px-3 py-2 sm:px-4 rounded-lg font-medium transition-colors text-sm sm:text-base ${
              selectedPeriod === 'custom'
                ? 'bg-brand-600 text-white'
                : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
            }`}
          >
            Období
          </button>
          <button
            onClick={() => handlePeriodChange('total')}
            className={`px-3 py-2 sm:px-4 rounded-lg font-medium transition-colors text-sm sm:text-base ${
              selectedPeriod === 'total'
                ? 'bg-brand-600 text-white'
                : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
            }`}
          >
            Celkem
          </button>
        </div>

        {selectedPeriod !== 'total' && (
          <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
            {selectedPeriod === 'custom' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                      Začátek období
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="date"
                        value={format(customStartDate, 'yyyy-MM-dd')}
                        onChange={(e) => { const date = parseDateInput(e.target.value); if (date) setCustomStartDate(date); }}
                        className={`${periodInputClassName} flex-1 min-w-0`}
                      />
                      <input
                        type="time"
                        value={customStartTime}
                        onChange={(e) => { if (isTimeInput(e.target.value)) setCustomStartTime(e.target.value); }}
                        className={`${periodInputClassName} w-[7.5rem] shrink-0`}
                        title="Čas od kterého platí první den období"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                      Konec období
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="date"
                        value={format(customEndDate, 'yyyy-MM-dd')}
                        onChange={(e) => { const date = parseDateInput(e.target.value); if (date) setCustomEndDate(date); }}
                        className={`${periodInputClassName} flex-1 min-w-0`}
                      />
                      <input
                        type="time"
                        value={customEndTime}
                        onChange={(e) => { if (isTimeInput(e.target.value)) setCustomEndTime(e.target.value); }}
                        className={`${periodInputClassName} w-[7.5rem] shrink-0`}
                        title="Čas do kterého platí poslední den období"
                      />
                    </div>
                  </div>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Pro vícedenní akce nastavte jiné datum u začátku a konce. Čas platí jen pro první a poslední den.
                </p>
              </div>
            ) : (
              <input
                type="date"
                value={format(selectedDate, 'yyyy-MM-dd')}
                onChange={(e) => { const date = parseDateInput(e.target.value); if (date) setSelectedDate(date); }}
                className={periodInputClassName}
              />
            )}
          </div>
        )}

        <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 text-lg font-medium text-gray-900 dark:text-white">
          {formatDate(selectedDate)}
        </div>
        {selectedPeriod === 'custom' && isCustomRangeInvalid && (
          <div className="mt-3 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 rounded-lg">
            <div className="flex items-center">
              <svg className="h-5 w-5 text-red-600 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L3.732 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
              <span className="text-red-700 dark:text-red-300 font-medium">
                Neplatný interval: Začátek období musí být před koncem (včetně času)
              </span>
            </div>
          </div>
        )}
      </div>

      {!reportShown && !invalidRange && !loadError && !offline && <ReportsBodySkeleton />}

      {!reportShown && !invalidRange && (loadError || offline) && (
        <div role={loadError ? 'alert' : 'status'} aria-live="polite"
          className="flex flex-wrap items-center justify-center gap-3 py-12">
          <span className="text-gray-600 dark:text-gray-400">
            {loadError ? 'Data se nepodařilo načíst.' : 'Pro ověření tržeb čekám na připojení…'}
          </span>
          {loadError && <button onClick={() => setRetry(value => value + 1)}
            className="rounded-lg bg-brand-600 px-4 py-2 text-white hover:bg-brand-700">
            Zkusit znovu
          </button>}
        </div>
      )}

      {reportSyncing && (
        <p role="status" className="-mt-2 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          {offline ? 'Offline – zobrazuji data uložená v zařízení' : 'Ověřuji aktuální data…'}
        </p>
      )}

      {reportShown && <>
      {showTestSalesControls && (
        <TestSalesReportControls
          includeTest={includeTestSales}
          onIncludeTestChange={setIncludeTestSales}
          summary={testSalesSummary}
          testSales={sales.filter(isTestSale)}
        />
      )}

      {/* Statistics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {/* celkova trzba */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.015 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/20 rounded-lg flex items-center justify-center mr-3">
              <DollarSign className="h-5 w-5 text-blue-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Celková tržba
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.totalSales.toLocaleString('cs-CZ')} Kč
              </p>
              {eetSummary && (
                <p className="text-xs text-gray-600 dark:text-gray-400 truncate">
                  z toho zaevidováno v EET {eetSummary.sentAmount.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} Kč
                </p>
              )}
              {eetSummary && eetSummary.unsentCount > 0 && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400 truncate">
                  {pluralDoklad(eetSummary.unsentCount)} ve frontě EET
                </p>
              )}
            </div>
          </div>
        </motion.div>

        {/* zisk */}
        {canSeeProfit && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.022 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-emerald-100 dark:bg-emerald-900/20 rounded-lg flex items-center justify-center mr-3">
              <Calculator className="h-5 w-5 text-emerald-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Zisk
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white">
                <PrivateProfit value={reportData.totalProfit} />
              </p>
            </div>
          </div>
        </motion.div>
        )}

        {/* hotovost */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.03 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-yellow-100 dark:bg-yellow-900/20 rounded-lg flex items-center justify-center mr-3">
              <Banknote className="h-5 w-5 text-yellow-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Hotovost
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.cashSales.toLocaleString('cs-CZ')} Kč
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {reportData.sales.filter(sale => sale.paymentMethod === 'cash').length} prodejů
              </p>
            </div>
          </div>
        </motion.div>

        {/* karty */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.037 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-indigo-100 dark:bg-indigo-900/20 rounded-lg flex items-center justify-center mr-3">
              <CreditCard className="h-5 w-5 text-indigo-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Karty
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.cardSales.toLocaleString('cs-CZ')} Kč
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {reportData.sales.filter(sale => sale.paymentMethod === 'card').length} prodejů
              </p>
            </div>
          </div>
        </motion.div>

        {/* qr kod */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.045 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/20 rounded-lg flex items-center justify-center mr-3">
              <QrCode className="h-5 w-5 text-blue-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                QR kód
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.qrSales.toLocaleString('cs-CZ')} Kč
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {reportData.sales.filter(sale => sale.paymentMethod === 'qr').length} prodejů
              </p>
            </div>
          </div>
        </motion.div>

        {/* eura */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.052 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-brand-100 dark:bg-brand-900/20 rounded-lg flex items-center justify-center mr-3">
              <Euro className="h-5 w-5 text-brand-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Eura
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.salesInEUR.toFixed(2)} €
              </p>
            </div>
          </div>
        </motion.div>

        {/* koruny po vraceni */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.06 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-green-100 dark:bg-green-900/20 rounded-lg flex items-center justify-center mr-3">
              <Banknote className="h-5 w-5 text-green-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Koruny
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.salesInCZK.toLocaleString('cs-CZ')} Kč
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.068 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-orange-100 dark:bg-orange-900/20 rounded-lg flex items-center justify-center mr-3">
              <Users className="h-5 w-5 text-orange-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Zákazníci
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.customerCount}
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.07 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-cyan-100 dark:bg-cyan-900/20 rounded-lg flex items-center justify-center mr-3">
              <Package className="h-5 w-5 text-cyan-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Položky
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.totalItemsSold.toLocaleString('cs-CZ')} ks
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.075 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-red-100 dark:bg-red-900/20 rounded-lg flex items-center justify-center mr-3">
              <TrendingDown className="h-5 w-5 text-red-600" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Slevy
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.totalDiscounts.toLocaleString('cs-CZ')} Kč
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {reportData.salesWithDiscount} prodejů{reportData.loyaltyDiscounts > 0 ? ` · z toho karty ${reportData.loyaltyDiscounts.toLocaleString('cs-CZ')} Kč` : ''}
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.078 }}
          className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-4"
        >
          <div className="flex items-center">
            <div className="w-10 h-10 bg-amber-100 dark:bg-amber-900/20 rounded-lg flex items-center justify-center mr-3">
              <Banknote className="h-5 w-5 text-amber-700 dark:text-amber-300" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">
                Spropitné
              </p>
              <p className="text-lg font-bold text-gray-900 dark:text-white truncate">
                {reportData.totalTips.toLocaleString('cs-CZ')} Kč
              </p>
            </div>
          </div>
        </motion.div>
      </div>

      {reportData.vatBreakdown.rows.length > 0 && (
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-6">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Rekapitulace DPH</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
            Z daňových dokladů v období, v Kč. Spropitné není předmětem DPH.{canSeeProfit ? ' Zisk je počítaný bez DPH.' : ''}
          </p>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm tabular-nums">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                  <th className="text-left py-2 px-2 font-semibold text-gray-600 dark:text-gray-300">Sazba</th>
                  <th className="text-right py-2 px-2 font-semibold text-gray-600 dark:text-gray-300">Základ daně</th>
                  <th className="text-right py-2 px-2 font-semibold text-gray-600 dark:text-gray-300">DPH</th>
                  <th className="text-right py-2 px-2 font-semibold text-gray-600 dark:text-gray-300">Celkem vč. DPH</th>
                </tr>
              </thead>
              <tbody>
                {reportData.vatBreakdown.rows.map((row) => (
                  <tr key={row.rate} className="border-b border-gray-100 dark:border-gray-700/70">
                    <td className="py-2 px-2 text-gray-900 dark:text-white">{row.rate} %</td>
                    <td className="py-2 px-2 text-right text-gray-700 dark:text-gray-300">{formatVatAmount(row.base)} Kč</td>
                    <td className="py-2 px-2 text-right text-gray-700 dark:text-gray-300">{formatVatAmount(row.vat)} Kč</td>
                    <td className="py-2 px-2 text-right text-gray-900 dark:text-white">{formatVatAmount(row.gross)} Kč</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-gray-50 dark:bg-gray-700/60 font-semibold text-gray-900 dark:text-white">
                  <td className="py-2 px-2">Celkem</td>
                  <td className="py-2 px-2 text-right">{formatVatAmount(reportData.vatBreakdown.base)} Kč</td>
                  <td className="py-2 px-2 text-right">{formatVatAmount(reportData.vatBreakdown.vat)} Kč</td>
                  <td className="py-2 px-2 text-right">{formatVatAmount(reportData.vatBreakdown.gross)} Kč</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Recent Sales + Detailed Product Breakdown */}
      <div className="space-y-6">
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-6">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
            Poslední prodeje
          </h3>
          {reportData.sales.length > 0 ? (
            <div className="space-y-3">
              {reportData.sales.slice(0, 5).map((sale) => (
                <div key={sale.id} className="flex justify-between items-center p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
                  <div className="flex items-center">
                    <Calendar className="h-4 w-4 text-gray-400 mr-2" />
                    <span className="text-sm text-gray-600 dark:text-gray-400">
                      {format(sale.createdAt, 'HH:mm')}
                    </span>
                    <span className="mx-2 text-gray-400">•</span>
                    <span className="text-sm text-gray-700 dark:text-gray-300">
                      {pluralPolozka(sale.items.length)}
                    </span>
                    {isTestSale(sale) && (
                      <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-bold bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300">
                        TEST
                      </span>
                    )}
                  </div>
                  <div className="flex items-center space-x-3">
                    <span className="text-sm text-gray-500 dark:text-gray-400">
                      {sale.paymentMethod === 'cash' ? 'Hotovost' : sale.paymentMethod === 'card' ? 'Karta' : 'QR kód'}
                    </span>
                    <span className="text-xs text-gray-400">
                      {sale.currency === 'EUR' ? 'EUR' : 'CZK'}
                    </span>
                    <span className="font-medium text-gray-900 dark:text-white">
                      {sale.currency === 'EUR' ?
                        `${sale.totalAmount.toFixed(2)} €` :
                        `${sale.totalAmount.toLocaleString('cs-CZ')} Kč`
                      }
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-gray-600 dark:text-gray-400">
              Pro vybrané období nejsou žádné prodeje.
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-6">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
            Rozpis prodaných produktů
          </h3>

          {soldProductsSummary.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-700">
                    <th className="text-left py-3 px-2 font-semibold text-gray-600 dark:text-gray-300">Produkt</th>
                    <th className="text-right py-3 px-2 font-semibold text-gray-600 dark:text-gray-300">Počet ks</th>
                    <th className="hidden sm:table-cell text-right py-3 px-2 font-semibold text-gray-600 dark:text-gray-300">Cena / ks</th>
                    <th className="text-right py-3 px-2 font-semibold text-gray-600 dark:text-gray-300">Tržba celkem</th>
                    {canSeeProfit && (
                      <>
                        <th className="text-right py-3 px-2 font-semibold text-gray-600 dark:text-gray-300">Náklady</th>
                        <th className="text-right py-3 px-2 font-semibold text-gray-600 dark:text-gray-300">Zisk</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {soldProductsSummary.map(([key, item]) => (
                    <tr key={key} className="border-b border-gray-100 dark:border-gray-700/70">
                      <td className="py-3 px-2 font-medium text-gray-900 dark:text-white">{item.name}</td>
                      <td className="py-3 px-2 text-right whitespace-nowrap tabular-nums text-gray-700 dark:text-gray-300">{item.quantity}</td>
                      <td className="hidden sm:table-cell py-3 px-2 text-right whitespace-nowrap tabular-nums text-gray-700 dark:text-gray-300">
                        {item.unitPrice === null ? 'různá' : `${item.unitPrice.toLocaleString('cs-CZ')} Kč`}
                      </td>
                      <td className="py-3 px-2 text-right whitespace-nowrap tabular-nums font-medium text-gray-900 dark:text-white">{item.revenue.toLocaleString('cs-CZ')} Kč</td>
                      {canSeeProfit && (
                        <>
                          <td className="py-3 px-2 text-right whitespace-nowrap tabular-nums text-gray-700 dark:text-gray-300"><PrivateAmount value={item.costs} label="náklady" /></td>
                          <td className="py-3 px-2 text-right whitespace-nowrap tabular-nums font-semibold text-emerald-600 dark:text-emerald-400"><PrivateProfit value={item.profit} /></td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-gray-50 dark:bg-gray-700/60">
                    <td className="py-3 px-2 font-semibold text-gray-900 dark:text-white">Celkem</td>
                    <td className="py-3 px-2 text-right whitespace-nowrap tabular-nums font-semibold text-gray-900 dark:text-white">
                      {soldProductsSummary.reduce((sum, [, item]) => sum + item.quantity, 0)}
                    </td>
                    <td className="hidden sm:table-cell py-3 px-2" />
                    <td className="py-3 px-2 text-right whitespace-nowrap tabular-nums font-semibold text-gray-900 dark:text-white">
                      {soldProductsSummary.reduce((sum, [, item]) => sum + item.revenue, 0).toLocaleString('cs-CZ')} Kč
                    </td>
                    {canSeeProfit && (
                      <>
                        <td className="py-3 px-2 text-right whitespace-nowrap tabular-nums font-semibold text-gray-900 dark:text-white">
                          <PrivateAmount value={soldProductsSummary.reduce((sum, [, item]) => sum + item.costs, 0)} label="náklady" />
                        </td>
                        <td className="py-3 px-2 text-right whitespace-nowrap tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                          <PrivateProfit value={soldProductsSummary.reduce((sum, [, item]) => sum + item.profit, 0)} />
                        </td>
                      </>
                    )}
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <p className="text-gray-600 dark:text-gray-400">
              V tomto období nejsou prodané položky k rozepsání.
            </p>
          )}
        </div>
      </div>

      {reportData.sales.length === 0 && (
        <div className="text-center py-12">
          <BarChart3 className="h-16 w-16 text-gray-400 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
            Žádné prodeje pro vybrané období
          </h3>
          <p className="text-gray-600 dark:text-gray-400">
            Pro generování uzávěrky potřebujete mít alespoň jeden prodej
          </p>
        </div>
      )}

      </>}

      {/* Action Name Modal */}
      {showActionNameModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            className="bg-white dark:bg-gray-800 rounded-xl shadow-xl p-6 max-w-md w-full mx-4"
          >
            <div className="flex items-center mb-4">
              <div className="w-12 h-12 bg-green-100 dark:bg-green-900/20 rounded-full flex items-center justify-center mr-4">
                <FileText className="h-6 w-6 text-green-600 dark:text-green-400" />
              </div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                Název akce
              </h3>
            </div>
            
            <p className="text-gray-600 dark:text-gray-400 mb-4">
              Zadejte název akce, který se zobrazí v předmětu a nadpisu emailu. Můžete nechat prázdné.
            </p>
            
            <input
              type="text"
              value={actionName}
              onChange={(e) => setActionName(e.target.value)}
              placeholder="Např. Ranní směna, Večerní uzávěrka…"
              className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white mb-6"
              autoFocus
            />
            
            <div className="flex space-x-3">
              <button
                onClick={handleActionNameCancel}
                className="flex-1 px-4 py-2 text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
              >
                Zrušit
              </button>
              <button
                onClick={handleActionNameSubmit}
                disabled={!granted || !reportReady || generatingPDF}
                className="disabled:opacity-50 disabled:cursor-not-allowed flex-1 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
              >
                Generovat uzávěrku
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Success Modal */}
      {showSuccessModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            className="bg-white dark:bg-gray-800 rounded-xl shadow-xl p-6 max-w-md w-full mx-4"
          >
            <div className="flex items-start">
              <div className="w-12 h-12 bg-green-100 dark:bg-green-900/20 rounded-full flex items-center justify-center mr-4">
                <svg className="h-6 w-6 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Uzávěrka odeslána</h3>
                <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">Uzávěrka byla úspěšně vygenerována a odeslána na váš email.</p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between">
              <button
                onClick={() => setShowSuccessModal(false)}
                className="px-4 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
              >
                Zavřít
              </button>
              <div className="flex items-center text-sm text-gray-600 dark:text-gray-300">
                <svg className="h-4 w-4 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Zavírám za {successCountdown}s
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </div>
    </ProfitPrivacy>
  );
};
