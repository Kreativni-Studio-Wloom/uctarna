'use client';

import { useStoreOwnerUid, useStorePermission } from '@/contexts/StoreContext';
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, CreditCard, DollarSign, Euro, Calculator, QrCode, Receipt, Scale } from 'lucide-react';
import { CartItem } from '@/types';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { addDoc, collection, serverTimestamp, doc, updateDoc, increment, writeBatch } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { sumUpService, SumUpService, SumUpPaymentParams } from '@/lib/sumup';
import QRCode from 'react-qr-code';
import { autoPrintReceipt } from '@/lib/receiptPrinter';
import { recordPendingSumUpPayment } from '@/lib/sumupPending';
import type { Sale } from '@/types';
import { TestSaleToggle } from './TestSaleToggle';
import { defaultTestSaleState, resolveIsTestSale, testSalesUiEnabled, withTestFlag } from '@/lib/testSales';
import { buildCashCardSaleDraft, buildQrSaleDraft, buildSumUpPaymentData, type SaleDraftObject } from '@/lib/checkoutSale';
import { decideSaleSavePath, isEetEnabled } from '@/lib/eet/flags';
import { saveSaleWithEet, type EetSaveResult } from '@/lib/eetCheckout';
import { defaultEvidenceChoice, NON_EVIDENCE_REASONS, resolveCheckoutEvidence, type EetEvidenceChoice } from '@/lib/eetUi';
import { EetEvidenceRow } from '@/components/eet/EetEvidenceRow';
import { applySaleVat, type VatRate } from '@/lib/vat';
import { formatBalance } from '@/lib/loyalty/units';
import { settleSale } from '@/components/loyalty/pos/api';
import { filterCatalogCartItems, formatPosCzk, roundCzk } from './quickSale';
import { StoreDataApiError, createRedactedLegacySale, fetchRedactedSingleSale, notifyStoreSalesChanged, syncOfflineCatalog } from '@/lib/employees/storeDataClient';
import { isStoreType, type StoreType } from '@/lib/employees/permissions';

export interface CheckoutCustomSaveContext {
  draft: SaleDraftObject;
  documentId: string;
  nonEvidenceReason?: string;
}

interface CheckoutModalProps {
  onClose: () => void;
  cart: CartItem[];
  totalAmount: number;
  storeId: string;
  storeName: string;
  onSuccess: () => void;
  discount?: { type: 'percentage' | 'amount'; value: number } | null;
  discountAmount?: number;
  finalAmount?: number;
  /** Věrnostní karta zákazníka a uplatněné slevy (jsou součástí `discountAmount`) */
  loyalty?: Sale['loyalty'];
  /** ID testovacích produktů; doklad jen s nimi má přepínač „Testovací prodej“ zapnutý. */
  testProductIds?: string[];
  /** Sazby DPH produktů z katalogu (doplní chybějící sazbu položky, když je prodejna plátce DPH). */
  productVatRates?: Map<string, VatRate | undefined>;
  /** Nákupní ceny produktů (jen v paměti pro majitele/oprávněné pro zafixování na dokladu). */
  productCosts?: Map<string, number>;
  /** EET 2.0 (jen při zapnutém EET): výsledek uložení přes /api/sales/finalize (POS ukáže okno výsledku). */
  onEetResult?: (result: EetSaveResult, sale: { saleId: string; amountLabel: string; isTest: boolean }) => void;
  /** Volitelný přepis vlastníka prodejny (jinak `useStoreOwnerUid`). */
  ownerUid?: string;
  /** Pevné ID dokladu (např. zámek účtu v restauraci); negeneruje se náhodné. */
  fixedDocumentId?: string;
  /** Pouze platby v CZK (skryje volbu EUR a vynutí měnu CZK). */
  czkOnly?: boolean;
  /** Zakáže testovací prodeje (včetně režimu školení a volby testovacího dokladu v EET). */
  disableTestSales?: boolean;
  /** Vynutí ruční potvrzení platby kartou na terminálu bez přesměrování na SumUp callback. */
  manualCardOnly?: boolean;
  /** Text nápovědy pro ruční potvrzení platby kartou na terminálu. */
  manualCardNotice?: string;
  /** Zablokuje zavření modálu a úpravu platebních údajů (např. v nejistém stavu po výpadku sítě). */
  preventClose?: boolean;
  /** Volitelný blok slev / věrnostní karty zobrazený před celkovou částkou. */
  adjustmentsSlot?: React.ReactNode;
  /** Volitelný stavový nebo chybový pruh (např. chyba uložení / nejistý stav). */
  statusBanner?: React.ReactNode;
  /** Vlastní popisek hlavního tlačítka pro odeslání platby. */
  submitLabel?: string;
  /** Vlastní uložení prodeje (nahrazuje výchozí saveSale i SumUp redirect/callback). */
  terminalStart?: (ctx: CheckoutCustomSaveContext) => Promise<void>;
  customSave?: (ctx: CheckoutCustomSaveContext) => Promise<void>;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  onClose,
  cart,
  totalAmount,
  storeId,
  storeName,
  onSuccess,
  discount,
  discountAmount,
  finalAmount,
  loyalty,
  testProductIds,
  productVatRates,
  productCosts,
  onEetResult,
  ownerUid,
  fixedDocumentId,
  czkOnly = false,
  disableTestSales = false,
  manualCardOnly = false,
  manualCardNotice,
  preventClose = false,
  adjustmentsSlot,
  statusBanner,
  submitLabel,
  terminalStart,
  customSave,
}) => {
  const { user } = useAuth();
  const contextOwnerUid = useStoreOwnerUid() ?? '';
  const storeOwnerUid = ownerUid || contextOwnerUid;
  const canSeeProfit = useStorePermission('reportsProfit');
  const storeDoc = useStore();
  // Položky dokladu podle plátcovství DPH v okamžiku placení (neplátce: beze změny jako dřív).
  const saleCart = applySaleVat(cart, storeDoc, productVatRates);
  /** Pro přímý zápis majitele/oprávněného doplníme zafixované `cost` až při uložení dokladu. */
  const saleCartWithCost = canSeeProfit && productCosts
    ? saleCart.map((item) => {
        if (typeof item.cost === 'number') return item;
        const c = productCosts.get(item.productId);
        return c !== undefined ? { ...item, cost: c } : item;
      })
    : saleCart;
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'qr'>('cash');
  const [loading, setLoading] = useState(false);
  const [showEurConversion, setShowEurConversion] = useState(false);
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [paidCurrency, setPaidCurrency] = useState<'CZK' | 'EUR'>('CZK');
  const [sumUpAvailable, setSumUpAvailable] = useState(false);
  const [sumUpAffiliateKeyConfigured, setSumUpAffiliateKeyConfigured] = useState(false);
  const [payInEUR, setPayInEUR] = useState(false);
  const [customerName, setCustomerName] = useState<string>('');
  const [storeType, setStoreType] = useState<StoreType | null>(null);
  const [redirectToSumUp, setRedirectToSumUp] = useState(true);
  const [manualSumUpCode, setManualSumUpCode] = useState('');
  const [tipsEnabled, setTipsEnabled] = useState(false);
  const [tipInput, setTipInput] = useState('');
  const [iban, setIban] = useState<string>('');
  const [qrDocumentId, setQrDocumentId] = useState<string>(''); // 10 chars (existing format)
  const [qrVariableSymbol, setQrVariableSymbol] = useState<string>(''); // numeric only
  const [qrFullscreen, setQrFullscreen] = useState(false);
  const [testSaleToggle, setTestSaleToggle] = useState(() => !disableTestSales && defaultTestSaleState(cart, testProductIds ?? []));
  // Bez zapnutého vypínače prodejny je prodej vždy reálný (chování jako dřív).
  const showTestSaleToggle = !disableTestSales && testSalesUiEnabled(storeDoc);
  // EET 2.0: řádek „Evidovat v EET“ nahrazuje přepínač testovacího prodeje (jen při zapnutém EET).
  const eetEnabled = isEetEnabled(storeDoc);
  const [eetChoice, setEetChoice] = useState<EetEvidenceChoice>(() =>
    disableTestSales ? { mode: 'send' } : defaultEvidenceChoice(defaultTestSaleState(cart, testProductIds ?? []))
  );
  const [exemptDialogOpen, setExemptDialogOpen] = useState(false);
  const [exemptReason, setExemptReason] = useState<string>(NON_EVIDENCE_REASONS[0]);
  const [exemptCustom, setExemptCustom] = useState('');

  const [eurRate, setEurRate] = useState<number>(25.0);
  const effectivePayInEUR = czkOnly ? false : payInEUR;
  const effectiveRedirectToSumUp = manualCardOnly ? false : redirectToSumUp;
  const closeBlocked = preventClose || (Boolean(customSave) && loading);
  const inputsLocked = closeBlocked;
  const handleRequestClose = () => {
    if (closeBlocked) return;
    onClose();
  };
  const baseAmount = finalAmount !== undefined ? finalAmount : totalAmount;
  const tipParsed =
    tipsEnabled && baseAmount >= 0
      ? Math.max(0, parseFloat(tipInput.replace(/\s/g, '').replace(',', '.') || '') || 0)
      : 0;
  /** Příspěvek spropitného k celkové částce v Kč (u plateb v EUR je vstup v €). */
  const tipAmountKč = effectivePayInEUR ? tipParsed * eurRate : tipParsed;
  const actualTotalAmount = roundCzk(baseAmount + tipAmountKč);
  const isRefund = baseAmount < 0;
  const eurAmount = actualTotalAmount / eurRate;

  // Výpočet částky k vrácení
  let changeAmountCZK: number;
  let changeAmountInEUR: number;
  let paidAmountInCZK: number;
  
  if (effectivePayInEUR) {
    // Při platbě v eurech: vrací se vždy v eurech
    const paidAmountInEUR = paidCurrency === 'EUR' ? paidAmount : paidAmount / eurRate;
    changeAmountInEUR = paidAmountInEUR - eurAmount; // Zaplacená částka minus hodnota nákupu
    changeAmountCZK = changeAmountInEUR * eurRate; // pouze informativní přepočet
    paidAmountInCZK = paidAmountInEUR * eurRate; // Pro zobrazení - přepočítat zaplacenou částku na koruny
  } else {
    // Při platbě v korunách: standardní výpočet
    paidAmountInCZK = paidCurrency === 'EUR' ? paidAmount * eurRate : paidAmount;
    changeAmountCZK = paidAmountInCZK - actualTotalAmount;
    changeAmountInEUR = changeAmountCZK / eurRate;
  }

  // Aktuální částka pro zobrazení (v eurech pokud je vybrána platba v eurech)
  const displayAmount = effectivePayInEUR ? eurAmount : actualTotalAmount;
  const displayCurrency = effectivePayInEUR ? 'EUR' : 'CZK';

  const refundAmount = Math.abs(baseAmount);

  // Deaktivace platby kartou při vratce
  const canUseCard = !isRefund;
  const effectiveEetChoice: EetEvidenceChoice =
    disableTestSales && eetChoice.mode === 'test' ? { mode: 'send' } : eetChoice;
  const eetEvidence = eetEnabled
    ? resolveCheckoutEvidence({
        store: disableTestSales ? { testMode: false } : storeDoc,
        choice: effectiveEetChoice,
        viaSumUpRedirect: paymentMethod === 'card' && sumUpAvailable && effectiveRedirectToSumUp,
      })
    : null;
  const isTestSale = disableTestSales
    ? false
    : eetEvidence
      ? eetEvidence.isTest
      : showTestSaleToggle && resolveIsTestSale(storeDoc, testSaleToggle);
  // Nákup zdarma díky kartě nemá co strhnout, SumUp by nulu odmítl.
  // Testovací prodej kartou neprochází SumUp terminálem, uloží se jen doklad.
  const requiresSumUpRedirect =
    !manualCardOnly &&
    paymentMethod === 'card' &&
    sumUpAvailable &&
    effectiveRedirectToSumUp &&
    !isTestSale &&
    !(loyalty && actualTotalAmount <= 0);
  const canProceedWithCard = !requiresSumUpRedirect || sumUpAffiliateKeyConfigured;
  const hasIban = Boolean(iban && iban.trim().length > 0);
  const canUseQr = !isRefund && displayCurrency === 'CZK' && paymentMethod !== 'card' ? hasIban : hasIban && !isRefund; // guard; UI also checks
  const customerNameEnabled = storeDoc?.customerNameEnabled !== false;
  const collectCustomerName = storeType === 'bistro' && customerNameEnabled;

  // Nastavení prodejny sdílená z StoreContext (bez duplicitního Firestore listeneru).
  useEffect(() => {
    if (typeof window !== 'undefined') {
      SumUpService.detectSumUpApp().then(setSumUpAvailable);
      setSumUpAffiliateKeyConfigured(sumUpService.hasAffiliateKeyConfigured());
    }
  }, []);

  useEffect(() => {
    if (!storeDoc) return;
    if (typeof storeDoc.eurRate === 'number') {
      setEurRate(storeDoc.eurRate);
    }
    if (isStoreType(storeDoc.type)) {
      setStoreType(storeDoc.type);
    }
    if (typeof storeDoc.redirectToSumUp === 'boolean') {
      setRedirectToSumUp(storeDoc.redirectToSumUp);
    }
    if (typeof storeDoc.iban === 'string') {
      setIban(storeDoc.iban);
    } else {
      setIban('');
    }
    if (typeof storeDoc.tipsEnabled === 'boolean') {
      setTipsEnabled(storeDoc.tipsEnabled);
    }
  }, [storeDoc]);

  useEffect(() => {
    if (!tipsEnabled) setTipInput('');
  }, [tipsEnabled]);

  useEffect(() => {
    if (!collectCustomerName) setCustomerName('');
    // Zákazníka s kartou už pokladna zná, jméno na objednávku se nemusí psát.
    else if (loyalty?.cardId && loyalty.label !== 'Bez jména') setCustomerName((v) => v || loyalty.label.split(' ')[0]);
  }, [collectCustomerName, loyalty?.cardId, loyalty?.label]);

  useEffect(() => {
    setTipInput('');
  }, [payInEUR]);

  // Poslech výsledku platby z návratové stránky (BroadcastChannel + storage event)
  useEffect(() => {
    if (customSave) return;
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('uctarna_payments');
      bc.onmessage = (ev) => {
        if (ev?.data?.type === 'PAYMENT_SUCCESS') {
          // Uložení prodeje (vč. spropitného z terminálu) řeší POSSystem přes pendingSave.
          if (ev?.data?.pendingSave) return;
          onSuccess();
        }
      };
    } catch {}
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'uctarna_payment_result' && e.newValue) {
        try {
          const data = JSON.parse(e.newValue);
          if (data?.type === 'PAYMENT_SUCCESS') {
            if (data?.pendingSave) return;
            onSuccess();
          }
        } catch {}
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      try { bc && bc.close(); } catch {}
    };
  }, [onSuccess, customSave]);

  // Automaticky nastavit měnu podle platby v eurech
  useEffect(() => {
    if (effectivePayInEUR) {
      setPaidCurrency('EUR');
    } else {
      setPaidCurrency('CZK');
    }
  }, [effectivePayInEUR]);

  // Resetovat platbu v eurech při změně způsobu platby na kartu nebo při vynuceném CZK režimu
  useEffect(() => {
    if (paymentMethod === 'card' || czkOnly) {
      setPayInEUR(false);
    }
  }, [paymentMethod, czkOnly]);

  // Při volbě QR vygeneruj documentId, pokud ještě není (nebo použij pevné fixedDocumentId)
  useEffect(() => {
    if (paymentMethod !== 'qr') return;
    if (fixedDocumentId) {
      if (qrDocumentId !== fixedDocumentId) setQrDocumentId(fixedDocumentId);
    } else if (!qrDocumentId) {
      setQrDocumentId(SumUpService.generateDocumentId());
    }
    if (!qrVariableSymbol) {
      // 10 číslic pro maximální kompatibilitu bank u SPAYD X-VS
      const digits = Array.from({ length: 10 }, () => Math.floor(Math.random() * 10)).join('');
      setQrVariableSymbol(digits);
    }
  }, [paymentMethod, fixedDocumentId, qrDocumentId, qrVariableSymbol]);

  useEffect(() => {
    if (paymentMethod !== 'qr') setQrFullscreen(false);
  }, [paymentMethod]);

  useEffect(() => {
    if (!qrFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setQrFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [qrFullscreen]);

  const normalizeIban = (value: string) => value.replace(/\s+/g, '').toUpperCase();
  const normalizeSpaydMsg = (value: string) => {
    const ascii = value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]/g, ''); // only ASCII
    return ascii.replace(/\*/g, ' ').trim().slice(0, 60);
  };

  const getSpaydString = () => {
    const acc = normalizeIban(iban || '');
    const amount = Math.abs(actualTotalAmount).toFixed(2); // dot separator
    const vs = qrVariableSymbol;
    const msg = normalizeSpaydMsg(storeName || '');
    return `SPD*1.0*ACC:${acc}*AM:${amount}*CC:CZK*X-VS:${vs}*MSG:${msg}`;
  };

  const openSumUpManualRedirect = () => {
    if (typeof window === 'undefined') return;
    try {
      // V manuálním režimu jen otevřeme SumUp app bez předání transakčních dat.
      window.location.assign('sumupmerchant://');
    } catch (error) {
      console.error('❌ Chyba při manuálním otevření SumUp app:', error);
    }
  };

  const commonSaleParams = (userId: string) => ({
    cart: saleCartWithCost,
    actualTotalAmount,
    totalAmount,
    storeId,
    userId,
    customerName: collectCustomerName ? (customerName || null) : null,
    isRefund,
    refundAmount,
    discount,
    discountAmount,
    tipParsed,
    ...(loyalty ? { loyalty } : {}),
  });

  // Bez zapnutého EET (decideSaleSavePath → 'legacy'):
  //  - vlastník a zaměstnanec s `reportsProfit`: přímo addDoc + soldCount jako dřív,
  //  - zaměstnanec bez `reportsProfit`: serverové API (doplní zafixované `cost` a zvýší `soldCount`),
  //    při výpadku sítě záložní přímý `create` do `sales`.
  // Se zapnutým EET: /api/sales/finalize (číslo dokladu a EET na serveru), offline záloha z klienta.
  const saveSale = async (userId: string, draft: SaleDraftObject) => {
    const legacySave = async () => {
      if (!canSeeProfit) {
        const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
        if (isOnline) {
          try {
            const { saleId } = await createRedactedLegacySale({
              storeId,
              ownerUid: userId,
              documentId: draft.documentId,
              isTest: isTestSale || undefined,
              sale: draft,
            });
            autoPrintReceipt({ ...draft, id: saleId, createdAt: new Date() } as unknown as Sale, storeDoc);
            return;
          } catch (err) {
            // Explicit API rejections must never be retried as direct client writes.
            if (err instanceof StoreDataApiError) throw err;
            console.warn('⚠️ Serverové uložení prodeje selhalo, zkouším offline zálohu:', err);
          }
        }
        const salesRef = collection(db, 'users', userId, 'stores', storeId, 'sales');
        const saleData = withTestFlag({ ...draft, createdByUid: user!.uid, createdAt: serverTimestamp(),
          catalogSyncPending: true }, isTestSale);
        // Same ID as the API request in case only the response was lost.
        const saleRef = doc(salesRef, draft.documentId);
        const batch = writeBatch(db);
        batch.set(saleRef, saleData);
        if (draft.loyalty && !isTestSale) {
          batch.set(doc(db, 'users', userId, 'stores', storeId, 'state', 'loyalty', 'loyaltyOutbox', saleRef.id), { op: 'settle', saleId: saleRef.id, at: serverTimestamp() });
        }
        try {
          await batch.commit();
        } catch (error) {
          // A lost response can leave the original document already committed.
          const saved = await fetchRedactedSingleSale(storeId, userId, saleRef.id).catch(() => null);
          if (!saved || saved.documentId !== draft.documentId || saved.totalAmount !== draft.totalAmount ||
              saved.paymentMethod !== draft.paymentMethod) throw error;
        }
        if (draft.loyalty && !isTestSale) void settleSale(storeId, saleRef.id, userId);
        void syncOfflineCatalog(userId, storeId, saleRef.id).catch(() => {
          console.warn('Doplnění katalogu zkusí znovu plánovaná úloha.');
        });
        autoPrintReceipt({ ...draft, id: saleRef.id, createdAt: new Date() } as unknown as Sale, storeDoc);
        notifyStoreSalesChanged(storeId);
        return;
      }

      const salesRef = collection(db, 'users', userId, 'stores', storeId, 'sales');
      const saleData = withTestFlag({ ...draft, createdByUid: user!.uid, createdAt: serverTimestamp() }, isTestSale);
      let saleRef;
      if (draft.loyalty && !isTestSale) {
        // Doklad i pokyn k připsání bodů se uloží najednou, takže se nic neztratí ani při výpadku.
        saleRef = doc(salesRef);
        const batch = writeBatch(db);
        batch.set(saleRef, saleData);
        batch.set(doc(db, 'users', userId, 'stores', storeId, 'state', 'loyalty', 'loyaltyOutbox', saleRef.id), { op: 'settle', saleId: saleRef.id, at: serverTimestamp() });
        await batch.commit();
        void settleSale(storeId, saleRef.id, userId);
      } else {
        saleRef = await addDoc(salesRef, saleData);
      }
      // Tisk běží na pozadí – pokladna nečeká na tiskárnu.
      autoPrintReceipt({ ...draft, id: saleRef.id, createdAt: new Date() } as unknown as Sale, storeDoc);

      // Aktualizuj počet prodaných kusů pro každý katalogový produkt (vratky se odečítají).
      // Položky z rychlého prodeje (volná částka) nemají dokument v kolekci `products`.
      for (const item of filterCatalogCartItems(cart)) {
        const productRef = doc(db, 'users', userId, 'stores', storeId, 'products', item.productId);
        await updateDoc(productRef, {
          soldCount: increment(item.quantity), // item.quantity je záporné pro vratky
          updatedAt: serverTimestamp()
        });
      }
    };
    if (decideSaleSavePath(storeDoc) === 'legacy') {
      await legacySave();
      return;
    }
    const result = await saveSaleWithEet({
      uid: userId,
      actorUid: user?.uid,
      storeId,
      draft,
      isTest: isTestSale,
      nonEvidenceReason: eetEvidence?.nonEvidenceReason,
      legacySave,
    });
    if (result.kind !== 'legacy') {
      autoPrintReceipt({ ...draft, id: draft.documentId, createdAt: new Date() } as unknown as Sale, storeDoc);
      notifyStoreSalesChanged(storeId);
    }
    const amountLabel = draft.currency === 'EUR' ? `${draft.totalAmount.toFixed(2)} €` : `${draft.totalAmount.toFixed(2)} Kč`;
    onEetResult?.(result, { saleId: draft.documentId, amountLabel, isTest: isTestSale });
  };

  const handlePayment = async () => {
    if (!user) return;

    setLoading(true);
    try {
      if (paymentMethod === 'qr') {
        if (!hasIban) return;
        const documentId = fixedDocumentId || qrDocumentId || SumUpService.generateDocumentId();
        const variableSymbol =
          qrVariableSymbol || Array.from({ length: 10 }, () => Math.floor(Math.random() * 10)).join('');
        const sale = buildQrSaleDraft({
          ...commonSaleParams(storeOwnerUid),
          documentId,
          variableSymbol,
        });

        if (customSave) {
          setQrFullscreen(false);
          await customSave({
            draft: sale,
            documentId,
            nonEvidenceReason: eetEvidence?.nonEvidenceReason,
          });
          return;
        }

        await saveSale(storeOwnerUid, sale);

        onSuccess();
        return;
      }

      if (requiresSumUpRedirect && !sumUpAffiliateKeyConfigured) {
        alert('Chybí SumUp affiliate key. Nastavte NEXT_PUBLIC_SUMUP_AFFILIATE_KEY a restartujte aplikaci.');
        return;
      }

      // SumUp platba kartou - otevře se až při kliknutí "Zaplatit kartou"
      if (requiresSumUpRedirect && !isRefund && !customSave) {
        // Vygenerujeme unikátní ID dokladu
        const documentId = fixedDocumentId || SumUpService.generateDocumentId();

        // Uložíme kompletní informace o platbě do localStorage pro callback navigaci a opakování
        // `eet: true` jen při zapnutém EET: číslo dokladu a odeslání pak řeší server v callbacku.
        localStorage.setItem('uctarna_payment_data', JSON.stringify(buildSumUpPaymentData({
          storeId,
          userId: storeOwnerUid,
          cart: saleCart,
          actualTotalAmount,
          documentId,
          timestamp: Date.now(),
          discount,
          discountAmount,
          tipAmountKc: tipAmountKč,
          customerName: collectCustomerName ? (customerName || null) : null,
          ...(loyalty ? { loyalty } : {})
        }, isEetEnabled(storeDoc))));
        
        // Jistota zápisu: rozpracovaná platba i do Firestore. Kdyby se návrat ze SumUp
        // nepovedl (zavřený prohlížeč, chyba sítě…), doklad dořeší pokladna nebo noční kontrola.
        await recordPendingSumUpPayment(storeOwnerUid, storeId, documentId);

        const paymentParams: SumUpPaymentParams = {
          amount: actualTotalAmount,
          currency: 'CZK',
          title: `${documentId} - ${storeName}`,
          foreignTxId: documentId,
          skipSuccessScreen: true,
          // Přidáno pro callback handling
          storeId,
          userId: storeOwnerUid,
          cartItems: saleCart
        };
        
        // Automatické otevření SumUp app pro platbu kartou
        // Prodej se NEukládá do databáze - čekáme na callback od SumUp
        sumUpService.openSumUpForCardPayment(paymentParams);
        return; // Nezavírej modal, nech SumUp app otevřít
      }

      // Hotovost nebo platba kartou bez přesměrování na SumUp - vytvoř prodej/vratku
      const documentId = fixedDocumentId || SumUpService.generateDocumentId(); // Generuj documentId i pro hotovost
      const trimmedManualSumUpCode = manualSumUpCode.trim();
      // Hotovostní vratka (záporná částka) jde se zapnutým EET jako záporná tržba.
      const sale = buildCashCardSaleDraft({
        ...commonSaleParams(storeOwnerUid),
        paymentMethod: paymentMethod as 'cash' | 'card',
        documentId,
        payInEUR: effectivePayInEUR,
        eurAmount,
        eurRate,
        paidAmount,
        paidCurrency: effectivePayInEUR ? 'EUR' : 'CZK',
        changeAmountCZK,
        changeAmountInEUR,
        redirectToSumUp: effectiveRedirectToSumUp,
        manualSumUpCode: trimmedManualSumUpCode,
      });

      if (customSave) {
        await (paymentMethod === "card" && terminalStart ? terminalStart : customSave)({
          draft: sale,
          documentId,
          nonEvidenceReason: eetEvidence?.nonEvidenceReason,
        });
        return;
      }

      await saveSale(storeOwnerUid, sale);

      onSuccess();
    } catch (error) {
      console.error('Error processing payment:', error);
      if (!customSave) {
        alert(error instanceof StoreDataApiError ? error.message :
          'Uložení prodeje se nepodařilo potvrdit. Před opakováním zkontrolujte doklady a stav platby.');
      }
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
        className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-2 sm:p-4"
        onClick={() => {
          if (qrFullscreen) {
            setQrFullscreen(false);
            return;
          }
          handleRequestClose();
        }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.9, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.9, y: 20 }}
          transition={{ type: 'spring', damping: 25, stiffness: 300 }}
          className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="bg-gradient-to-r from-brand-500 to-brand-700 px-5 py-3 short:py-2.5 sm:px-6 tall:py-4 shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center">
                <CreditCard className="h-5 w-5 text-white mr-3" />
                <h2 className="text-lg font-semibold text-white">
                  Dokončit nákup
                </h2>
              </div>
              <button
                type="button"
                onClick={handleRequestClose}
                disabled={closeBlocked}
                aria-label="Zavřít"
                className="w-9 h-9 text-white hover:text-gray-200 transition-colors rounded-lg hover:bg-white hover:bg-opacity-20 flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Content */}
          <div className="px-5 py-4 short:py-3 sm:px-6 tall:py-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-3.5 short:space-y-2.5 tall:space-y-5">
            {/* Cart Summary */}
            <div>
              <h3 className="hidden tall:block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2.5">
                Přehled nákupu
              </h3>
              <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1">
                {saleCart.map((item, index) => (
                  <div key={item.itemId || `${item.productId}-${index}`} className="flex justify-between items-center gap-3 text-sm">
                    <span className="text-gray-700 dark:text-gray-300 truncate">
                      {item.productName} × {item.quantity}
                      {typeof item.vatRate === 'number' && (
                        <span className="ml-1.5 text-xs text-gray-500 dark:text-gray-400">
                          ({item.vatRate} % DPH)
                        </span>
                      )}
                    </span>
                    <span className="font-medium text-gray-900 dark:text-white whitespace-nowrap">
                      {formatPosCzk(roundCzk(item.price * item.quantity))}
                    </span>
                  </div>
                ))}
              </div>

              {!adjustmentsSlot && loyalty && (loyalty.discounts.length > 0 || loyalty.earned !== 0 || !loyalty.cardId) && (
                <div className="mt-2 space-y-1 border-t border-dashed border-gray-300 dark:border-gray-600 pt-2 text-sm">
                  {loyalty.discounts.map((d) => (
                    <div key={`${d.kind}-${d.refId}`} className="flex justify-between gap-3 text-green-700 dark:text-green-400">
                      <span className="truncate">{d.name}</span>
                      <span className="font-medium whitespace-nowrap">-{d.amount.toFixed(2)} Kč</span>
                    </div>
                  ))}
                  <div className="flex justify-between gap-3 text-xs text-gray-600 dark:text-gray-300">
                    <span className="truncate">{loyalty.label}</span>
                    {loyalty.earned !== 0 && <span className="whitespace-nowrap">{loyalty.earned > 0 ? '+' : '−'}{formatBalance(Math.abs(loyalty.earned), loyalty.unit)}</span>}
                  </div>
                </div>
              )}

              {adjustmentsSlot && (
                <div className="mt-3 tall:mt-4">
                  {adjustmentsSlot}
                </div>
              )}

              {/* Jméno zákazníka (bistro) + spropitné vedle sebe */}
              {(collectCustomerName || (tipsEnabled && !isRefund)) && (
                <div
                  className={`grid gap-3 mt-3 tall:mt-4 ${
                    collectCustomerName && tipsEnabled && !isRefund ? 'grid-cols-[3fr_2fr]' : 'grid-cols-1'
                  }`}
                >
                  {collectCustomerName && (
                    <div>
                      <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1.5">
                        Jméno
                      </label>
                      <input
                        type="text"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        disabled={inputsLocked}
                        placeholder="Jméno zákazníka"
                        className="w-full px-3 py-2 tall:py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white disabled:opacity-60"
                      />
                    </div>
                  )}
                  {tipsEnabled && !isRefund && (
                    <div>
                      <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1.5">
                        {effectivePayInEUR ? 'Spropitné (€)' : 'Spropitné (Kč)'}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={tipInput}
                        onChange={(e) => setTipInput(e.target.value)}
                        disabled={inputsLocked}
                        placeholder="0"
                        className="w-full px-3 py-2 tall:py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white disabled:opacity-60"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="border-t border-gray-200 dark:border-gray-700 pt-3 mt-3 tall:mt-4">
                <div className="flex justify-between items-baseline text-lg font-bold text-gray-900 dark:text-white">
                  <span>{tipsEnabled && !isRefund && tipParsed > 0 ? 'K úhradě:' : 'Celkem:'}</span>
                  <span>
                    {displayCurrency === 'EUR' ?
                      `${displayAmount.toFixed(2)} €` :
                      `${displayAmount.toFixed(2)} Kč`
                    }
                    {effectivePayInEUR && (
                      <span className="text-sm font-normal text-gray-500 ml-2">
                        ({totalAmount} Kč)
                      </span>
                    )}
                  </span>
                </div>
                {((tipsEnabled && !isRefund && tipParsed > 0) || effectivePayInEUR) && (
                  <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400 mt-1">
                    <span>
                      {tipsEnabled && !isRefund && tipParsed > 0 && (
                        <>
                          Po slevě{' '}
                          {effectivePayInEUR
                            ? `${(baseAmount / eurRate).toFixed(2)} €`
                            : `${baseAmount.toFixed(2)} Kč`}
                          {' '}+ spropitné {effectivePayInEUR ? `${tipParsed.toFixed(2)} €` : `${tipParsed.toFixed(2)} Kč`}
                        </>
                      )}
                    </span>
                    {effectivePayInEUR && <span>kurz {eurRate} Kč/€</span>}
                  </div>
                )}
              </div>
            </div>

            {eetEvidence && !disableTestSales && (
              <EetEvidenceRow evidence={eetEvidence} choice={eetChoice} onChange={setEetChoice} />
            )}

            {eetEvidence && disableTestSales && (
              <div
                className={`flex items-center justify-between gap-3 px-4 py-2.5 short:py-2 tall:py-3 rounded-xl border ${
                  eetEvidence.effective === 'send'
                    ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800'
                    : 'bg-orange-50 dark:bg-orange-900/20 border-orange-300 dark:border-orange-700'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  {eetEvidence.effective === 'send' ? (
                    <Receipt className="h-5 w-5 mt-0.5 shrink-0 text-green-600" aria-hidden="true" />
                  ) : (
                    <Scale className="h-5 w-5 mt-0.5 shrink-0 text-orange-600" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-gray-900 dark:text-white">Evidovat v EET</div>
                    <div className="text-xs text-gray-600 dark:text-gray-400">
                      {eetEvidence.effective === 'exempt'
                        ? `Neeviduje se: ${eetEvidence.nonEvidenceReason}`
                        : 'Tržba se po zaplacení odešle do EET.'}
                    </div>
                  </div>
                </div>
                <label className={`relative inline-flex items-center shrink-0 ${inputsLocked ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                  <input
                    type="checkbox"
                    checked={eetEvidence.effective === 'send'}
                    disabled={inputsLocked}
                    onChange={(e) => {
                      if (inputsLocked) return;
                      if (e.target.checked) setEetChoice({ mode: 'send' });
                      else setExemptDialogOpen(true);
                    }}
                    aria-label="Evidovat v EET"
                    className="sr-only peer"
                  />
                  <div className="relative w-11 h-6 bg-orange-300 dark:bg-orange-700 rounded-full peer peer-checked:bg-green-600 peer-disabled:opacity-60 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-green-500 peer-focus:ring-offset-2 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-full"></div>
                </label>
              </div>
            )}

            {!eetEvidence && showTestSaleToggle && (
              <TestSaleToggle
                checked={isTestSale}
                locked={storeDoc?.testMode === true}
                onChange={setTestSaleToggle}
              />
            )}

            {/* Informace o vratce */}
            {isRefund && (
              <div className="px-3 py-2 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 rounded-lg">
                <div className="flex items-center text-sm">
                  <svg className="h-4 w-4 text-red-600 mr-2 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
                  </svg>
                  <span className="text-red-700 dark:text-red-300 font-medium">
                    Vratka: Zákazníkovi se musí vrátit {formatPosCzk(roundCzk(refundAmount))}
                  </span>
                </div>
              </div>
            )}

            {/* Payment Method – všechny volby v jedné řadě */}
            <div>
              <h3 className="hidden tall:block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2.5">
                Způsob platby
              </h3>
              <div
                className={`grid gap-2.5 sm:gap-3 ${
                  czkOnly
                    ? hasIban && !isRefund
                      ? 'grid-cols-3'
                      : 'grid-cols-2'
                    : hasIban && !isRefund
                      ? 'grid-cols-4'
                      : 'grid-cols-3'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setPaymentMethod('card')}
                  disabled={!canUseCard || inputsLocked}
                  title={!canUseCard ? 'Karta je u vratky nedostupná' : undefined}
                  className={`py-2.5 short:py-2 tall:py-3 px-1 rounded-xl border-2 transition-all duration-200 flex flex-col items-center justify-center gap-1 ${
                    paymentMethod === 'card'
                      ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20'
                      : 'border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500'
                  } ${
                    !canUseCard || inputsLocked ? 'opacity-50 cursor-not-allowed' : ''
                  }`}
                >
                  <CreditCard className="h-5 w-5 text-brand-600" />
                  <span className="text-sm font-medium text-gray-900 dark:text-white">Karta</span>
                </button>

                <button
                  type="button"
                  onClick={() => { setPaymentMethod('cash'); setPayInEUR(false); }}
                  disabled={inputsLocked}
                  className={`py-2.5 short:py-2 tall:py-3 px-1 rounded-xl border-2 transition-all duration-200 flex flex-col items-center justify-center gap-1 ${
                    paymentMethod === 'cash' && !effectivePayInEUR
                      ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20'
                      : 'border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500'
                  } ${inputsLocked ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <DollarSign className="h-5 w-5 text-green-600" />
                  <span className="text-sm font-medium text-gray-900 dark:text-white">Hotovost</span>
                </button>

                {!czkOnly && (
                  <button
                    type="button"
                    onClick={() => { setPaymentMethod('cash'); setPayInEUR(!(payInEUR && paymentMethod === 'cash')); }}
                    disabled={inputsLocked}
                    className={`py-2.5 short:py-2 tall:py-3 px-1 rounded-xl border-2 transition-all duration-200 flex flex-col items-center justify-center gap-1 ${
                      effectivePayInEUR
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                        : 'border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500'
                    } ${inputsLocked ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <Euro className="h-5 w-5 text-blue-600" />
                    <span className="text-sm font-medium text-gray-900 dark:text-white">Eura</span>
                  </button>
                )}

                {hasIban && !isRefund && (
                  <button
                    type="button"
                    onClick={() => { setPayInEUR(false); setPaymentMethod('qr'); }}
                    disabled={inputsLocked}
                    className={`py-2.5 short:py-2 tall:py-3 px-1 rounded-xl border-2 transition-all duration-200 flex flex-col items-center justify-center gap-1 ${
                      paymentMethod === 'qr'
                        ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20'
                        : 'border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500'
                    } ${inputsLocked ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <QrCode className="h-5 w-5 text-brand-600" />
                    <span className="text-sm font-medium text-gray-900 dark:text-white">QR kód</span>
                  </button>
                )}
              </div>
            </div>

            {/* Zaplaceno / Vrátit - pouze při platbě hotovostí */}
            {paymentMethod === 'cash' && (
              <div className="p-3.5 short:p-3 tall:p-4 bg-gradient-to-r from-brand-50 to-brand-100 dark:from-brand-900/20 dark:to-brand-800/20 rounded-xl border border-brand-200 dark:border-brand-700">
                <div className="grid grid-cols-2 gap-3 sm:gap-4 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-brand-700 dark:text-brand-300 mb-1.5">
                      Zaplaceno
                    </label>
                    <div className="relative">
                      <input
                        type="tel"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={paidAmount ? String(Math.trunc(paidAmount)) : ''}
                        onChange={(e) => {
                          const digitsOnly = e.target.value.replace(/\D/g, '');
                          setPaidAmount(digitsOnly ? parseInt(digitsOnly, 10) : 0);
                        }}
                        disabled={inputsLocked}
                        placeholder="0"
                        className="w-full pl-3 pr-9 py-2 tall:py-2.5 border border-brand-300 dark:border-brand-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-lg font-medium [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none disabled:opacity-60"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm font-medium text-gray-500 dark:text-gray-400 pointer-events-none">
                        {effectivePayInEUR || paidCurrency === 'EUR' ? '€' : 'Kč'}
                      </span>
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-semibold text-green-600 dark:text-green-400 mb-1.5">
                      Vrátit
                    </span>
                    <div className="h-[46px] tall:h-[50px] px-3 bg-white dark:bg-gray-800 rounded-lg border border-brand-200 dark:border-brand-600 flex items-center justify-end">
                      <span className="text-lg font-bold text-green-600 dark:text-green-400 whitespace-nowrap">
                        {paidAmount <= 0 ? (
                          '—'
                        ) : effectivePayInEUR ? (
                          changeAmountInEUR > 0 ? `${changeAmountInEUR.toFixed(2)} €` : '0 €'
                        ) : changeAmountCZK > 0 ? (
                          `${changeAmountCZK.toFixed(2)} Kč`
                        ) : (
                          '0 Kč'
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                {paidAmount > 0 && (
                  ((effectivePayInEUR && changeAmountInEUR < 0) || (!effectivePayInEUR && changeAmountCZK < 0)) ? (
                    <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                      ⚠️ Zaplaceno méně než celková částka
                    </p>
                  ) : effectivePayInEUR ? (
                    <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                      Zaplaceno {(paidAmount * eurRate).toFixed(2)} Kč
                      {changeAmountInEUR > 0 && ` · vrátit informačně ${(changeAmountInEUR * eurRate).toFixed(2)} Kč`}
                    </p>
                  ) : !effectivePayInEUR && paidCurrency === 'EUR' ? (
                    <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                      Zaplaceno {paidAmountInCZK.toFixed(2)} Kč
                    </p>
                  ) : null
                )}
              </div>
            )}

            {/* QR kód – vedle textu, aby se vešel i na nižší displeje */}
            {paymentMethod === 'qr' && hasIban && !isRefund && (
              <button
                type="button"
                disabled={inputsLocked}
                onClick={() => setQrFullscreen(true)}
                className="group w-full p-3 short:p-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700/50 flex items-center gap-4 text-left transition-all duration-200 hover:border-brand-400 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 dark:focus:ring-offset-gray-800 disabled:opacity-60 disabled:cursor-not-allowed"
                aria-label="Zvětšit QR kód na celou obrazovku"
              >
                <div className="shrink-0 bg-white p-2 rounded-lg w-[clamp(88px,calc(100dvh_-_664px),168px)] tall:w-[clamp(104px,calc(100dvh_-_764px),168px)]">
                  <QRCode
                    value={getSpaydString()}
                    size={168}
                    className="block"
                    style={{ display: 'block', height: 'auto', maxWidth: '100%', width: '100%' }}
                    viewBox="0 0 256 256"
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <p className="text-sm text-gray-600 dark:text-gray-300">Naskenujte v bankovní aplikaci</p>
                  <p className="text-lg font-bold text-gray-900 dark:text-white">{actualTotalAmount.toFixed(2)} Kč</p>
                  <p className="text-xs text-brand-600 dark:text-brand-300 group-hover:underline">Klepněte pro zvětšení</p>
                </div>
              </button>
            )}

            {/* SumUp info - pouze při platbě kartou */}
            {requiresSumUpRedirect && (
              <div className="px-3 py-2 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700 rounded-lg">
                <div className="flex items-center text-xs text-blue-700 dark:text-blue-300">
                  <CreditCard className="h-4 w-4 mr-2 shrink-0" />
                  <span>
                    Po kliknutí na „Zaplatit“ se otevře SumUp s předvyplněnou částkou {actualTotalAmount.toFixed(2)} Kč.
                  </span>
                </div>
              </div>
            )}

            {/* Chybějící affiliate key - může způsobit chybu při volbě terminálu */}
            {requiresSumUpRedirect && !sumUpAffiliateKeyConfigured && (
              <div className="px-3 py-2 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 rounded-lg">
                <div className="flex items-center text-xs text-red-700 dark:text-red-300">
                  <CreditCard className="h-4 w-4 mr-2 shrink-0" />
                  <span>
                    Chybí SumUp affiliate key. Tap to Pay může fungovat, ale platba přes terminál často selže chybou připojení k serveru.
                  </span>
                </div>
              </div>
            )}

            {paymentMethod === 'card' && sumUpAvailable && effectiveRedirectToSumUp && isTestSale && (
              <div className="px-3 py-2 bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-700 rounded-lg">
                <div className="flex items-center text-xs text-orange-700 dark:text-orange-300">
                  <CreditCard className="h-4 w-4 mr-2 shrink-0" />
                  <span>Testovací prodej kartou se neodesílá do SumUp. Uloží se jen testovací doklad.</span>
                </div>
              </div>
            )}

            {/* SumUp vypnuté nebo ruční potvrzení terminálu - pouze při platbě kartou */}
            {terminalStart && paymentMethod === "card" && <p>Platbu ověříme po návratu ze SumUp. Neúčtujte ji podruhé.</p>}
            {!terminalStart && paymentMethod === 'card' && (manualCardOnly || (sumUpAvailable && !effectiveRedirectToSumUp)) && (
              <div className="space-y-2">
                <p className="text-xs text-green-700 dark:text-green-300">
                  {manualCardNotice ?? 'Platba kartou se zaznamená pouze do dokladu. SumUp aplikace se neotevře.'}
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={manualSumUpCode}
                    onChange={(e) => setManualSumUpCode(e.target.value)}
                    disabled={inputsLocked}
                    placeholder="Kód transakce (nepovinné)"
                    className="flex-1 min-w-0 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white disabled:opacity-60"
                  />
                  {sumUpAvailable && (
                    <button
                      type="button"
                      onClick={openSumUpManualRedirect}
                      disabled={inputsLocked}
                      className="shrink-0 px-3 py-2 rounded-lg text-sm font-medium border border-blue-300 text-blue-700 bg-white hover:bg-blue-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:bg-gray-800 dark:border-blue-700 dark:text-blue-300 dark:hover:bg-blue-900/20 transition-all duration-200 disabled:opacity-50"
                    >
                      Otevřít SumUp
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* SumUp nedostupná - pouze při platbě kartou (v běžném režimu) */}
            {paymentMethod === 'card' && !manualCardOnly && !sumUpAvailable && (
              <div className="px-3 py-2 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-700 rounded-lg">
                <div className="flex items-center text-xs text-yellow-700 dark:text-yellow-300">
                  <CreditCard className="h-4 w-4 mr-2 shrink-0" />
                  <span>
                    SumUp aplikace není dostupná. Pro platbu kartou nainstalujte SumUp app.
                  </span>
                </div>
              </div>
            )}

            {statusBanner}
          </div>

          {/* Action Buttons – vždy viditelné dole */}
          <div className="shrink-0 flex gap-3 px-5 py-3.5 short:py-3 sm:px-6 tall:py-4 border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
            <motion.button
              whileHover={closeBlocked ? undefined : { scale: 1.02 }}
              whileTap={closeBlocked ? undefined : { scale: 0.98 }}
              type="button"
              onClick={handleRequestClose}
              disabled={closeBlocked}
              className="w-1/3 px-4 py-3 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-500 focus:ring-offset-2 disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-200"
            >
              Zrušit
            </motion.button>
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={handlePayment}
              disabled={loading || (paymentMethod === 'card' && !canProceedWithCard)}
              className="flex-1 bg-gradient-to-r from-brand-500 to-brand-700 text-white px-4 py-3 rounded-lg font-medium hover:from-brand-600 hover:to-brand-800 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200"
            >
              {loading ? (
                <div className="flex items-center justify-center">
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                  Zpracování...
                </div>
              ) : submitLabel ? (
                submitLabel
              ) : (
                isRefund ?
                  (displayCurrency === 'EUR'
                    ? `Vrátit zákazníkovi ${displayAmount.toFixed(2)} €`
                    : `Vrátit zákazníkovi ${formatPosCzk(roundCzk(refundAmount))}`) :
                  paymentMethod === 'qr' ?
                    'Dokončit prodej' :
                  displayCurrency === 'EUR' ?
                    `Zaplatit ${displayAmount.toFixed(2)} €` :
                    `Zaplatit ${displayAmount.toFixed(2)} Kč`
              )}
            </motion.button>
          </div>
        </motion.div>

        <AnimatePresence>
          {exemptDialogOpen && disableTestSales && (
            <motion.div
              key="eet-exempt-dialog"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
              onClick={(e) => {
                e.stopPropagation();
                setExemptDialogOpen(false);
              }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="restaurant-eet-exempt-title"
                initial={{ opacity: 0, scale: 0.95, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 12 }}
                className="w-full max-w-md bg-white dark:bg-gray-800 rounded-2xl shadow-xl p-6"
                onClick={(e) => e.stopPropagation()}
              >
                <h3 id="restaurant-eet-exempt-title" className="text-lg font-bold text-gray-900 dark:text-white mb-1">
                  Platba nepodléhá evidenci
                </h3>
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
                  Kontaktní platby se evidují vždy. Vyberte zákonný důvod výjimky (testovací doklady nejsou v restauraci povoleny).
                </p>
                <div className="space-y-2">
                  <label htmlFor="restaurant-eet-reason" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                    Důvod
                  </label>
                  <select
                    id="restaurant-eet-reason"
                    value={exemptReason}
                    onChange={(e) => setExemptReason(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white"
                  >
                    {NON_EVIDENCE_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                    <option value="__custom">Jiný důvod…</option>
                  </select>
                  {exemptReason === '__custom' && (
                    <input
                      value={exemptCustom}
                      onChange={(e) => setExemptCustom(e.target.value)}
                      maxLength={200}
                      placeholder="Napište důvod"
                      aria-label="Vlastní důvod"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white"
                    />
                  )}
                </div>
                <div className="flex gap-2 mt-6">
                  <button
                    type="button"
                    onClick={() => setExemptDialogOpen(false)}
                    className="flex-1 px-4 py-2.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700"
                  >
                    Evidovat
                  </button>
                  <button
                    type="button"
                    disabled={exemptReason === '__custom' && exemptCustom.trim().length < 3}
                    onClick={() => {
                      const finalReason = exemptReason === '__custom' ? exemptCustom.trim() : exemptReason;
                      if (finalReason.length < 3) return;
                      setEetChoice({ mode: 'exempt', reason: finalReason });
                      setExemptDialogOpen(false);
                    }}
                    className="flex-1 px-4 py-2.5 rounded-lg font-medium text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50"
                  >
                    Neevidovat
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {qrFullscreen && paymentMethod === 'qr' && hasIban && !isRefund && (
            <motion.div
              key="qr-fullscreen"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 z-[80] flex flex-col bg-gray-950/90 backdrop-blur-sm"
              onClick={(e) => {
                e.stopPropagation();
                setQrFullscreen(false);
              }}
              role="dialog"
              aria-modal="true"
              aria-label="QR kód na celou obrazovku"
            >
              <div className="flex items-center justify-between px-5 py-4 shrink-0">
                <div className="flex items-center min-w-0">
                  <div className="w-9 h-9 bg-brand-500/20 rounded-lg flex items-center justify-center mr-3">
                    <QrCode className="h-5 w-5 text-brand-300" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-white font-semibold truncate">Platba QR kódem</p>
                    <p className="text-sm text-gray-400 truncate">
                      {actualTotalAmount.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kč
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setQrFullscreen(false);
                  }}
                  className="w-11 h-11 text-white/90 hover:text-white transition-colors rounded-xl hover:bg-white/10 flex items-center justify-center"
                  aria-label="Zavřít zvětšený QR kód"
                >
                  <X className="h-6 w-6" />
                </button>
              </div>

              <div className="flex-1 flex items-center justify-center px-4 min-h-0">
                <motion.div
                  initial={{ scale: 0.92, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.96, opacity: 0 }}
                  transition={{ type: 'spring', damping: 26, stiffness: 320 }}
                  className="bg-white rounded-3xl p-5 sm:p-8 shadow-2xl flex items-center justify-center"
                  style={{
                    width: 'min(92vw, calc(100dvh - 12rem))',
                    height: 'min(92vw, calc(100dvh - 12rem))',
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <QRCode
                    value={getSpaydString()}
                    size={512}
                    style={{ height: 'auto', maxWidth: '100%', width: '100%' }}
                    viewBox="0 0 256 256"
                  />
                </motion.div>
              </div>

              <div
                className="shrink-0 px-5 pb-6 pt-3 space-y-3"
                onClick={(e) => e.stopPropagation()}
              >
                <p className="text-center text-sm text-gray-400">
                  Namiřte fotoaparát bankovní aplikace na kód
                </p>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={handlePayment}
                  disabled={loading}
                  className="w-full max-w-lg mx-auto block bg-gradient-to-r from-brand-500 to-brand-700 text-white px-4 py-3.5 rounded-xl font-medium hover:from-brand-600 hover:to-brand-800 focus:outline-none focus:ring-2 focus:ring-brand-400 focus:ring-offset-2 focus:ring-offset-gray-950 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200"
                >
                  {loading ? 'Zpracování...' : 'Dokončit prodej'}
                </motion.button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </AnimatePresence>
  );
};
