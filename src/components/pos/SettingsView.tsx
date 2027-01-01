'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useIsStoreOwner, useStore, useStoreOwnerUid, useStorePermission } from '@/contexts/StoreContext';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Euro,
  Save,
  Check,
  CreditCard,
  QrCode,
  Banknote,
  Store as StoreIcon,
  Palette,
  UserRound,
  Building2,
  Printer,
  ShieldCheck,
  SlidersHorizontal,
  Wallet,
  Percent,
  WalletCards,
  Play,
  Users,
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { applyStoreBrandColor, DEFAULT_BRAND_HUE, DEFAULT_BRAND_SHADE, resolveBrandColor } from '@/lib/colorScheme';
import { ColorWheelPicker } from '@/components/pos/ColorWheelPicker';
import { ProfitProtectionSettings } from '@/components/pos/ProfitProtectionSettings';
import { TestSalesSettings } from '@/components/pos/TestSalesSettings';
import { EetSettings } from '@/components/eet/EetSettings';
import { DuplicateSalesCleaner } from '@/components/pos/DuplicateSalesCleaner';
import { ReceiptPrinterSettings } from '@/components/pos/ReceiptPrinterSettings';
import { EmployeesSettings } from '@/components/pos/EmployeesSettings';
import { Switch } from '@/components/eet/Switch';
import { normalizeDic, RE_DIC, VAT_RATES, VAT_RATE_LABELS, storeDefaultVatRate, type VatRate } from '@/lib/vat';
import type { Store } from '@/types';

interface SettingsViewProps {
  restaurantSettings?: React.ReactNode;
  storeId: string;
  onOpenLoyalty?: () => void;
  /** Záložka vyžádaná zvenku (průvodce). Nový objekt = přepnout. */
  requestedTab?: { tab: SettingsTabId } | null;
  onReplayTour?: () => void;
}

export type SettingsTabId = 'restaurace' | 'prodejna' | 'platby' | 'tisk' | 'eet' | 'zamestnanci' | 'pokrocile';
type TabId = SettingsTabId;

const TABS: { id: TabId; label: string; icon: React.ElementType; ownerOnly?: boolean }[] = [
  { id: 'prodejna', label: 'Prodejna', icon: StoreIcon },
  { id: 'restaurace', label: 'Provoz restaurace', icon: SlidersHorizontal },
  { id: 'platby', label: 'Platby', icon: Wallet },
  { id: 'tisk', label: 'Tisk', icon: Printer },
  { id: 'eet', label: 'EET', icon: ShieldCheck },
  { id: 'zamestnanci', label: 'Zaměstnanci', icon: Users, ownerOnly: true },
  { id: 'pokrocile', label: 'Pokročilé', icon: SlidersHorizontal },
];

const isTabId = (v: unknown): v is TabId => typeof v === 'string' && TABS.some((t) => t.id === v);

interface FormState {
  storeName: string;
  eurRate: number;
  redirectToSumUp: boolean;
  tipsEnabled: boolean;
  customerNameEnabled: boolean;
  iban: string;
  companyName: string;
  ico: string;
  companyAddress: string;
  dic: string;
  vatPayer: boolean;
  defaultVatRate: VatRate;
  brandHue: number;
  brandShade: number;
}

const formFromStore = (store: Store | null | undefined): FormState => {
  const brand = store ? resolveBrandColor(store) : { hue: DEFAULT_BRAND_HUE, shade: DEFAULT_BRAND_SHADE };
  return {
    storeName: typeof store?.name === 'string' ? store.name : '',
    eurRate: typeof store?.eurRate === 'number' ? store.eurRate : 25,
    redirectToSumUp: typeof store?.redirectToSumUp === 'boolean' ? store.redirectToSumUp : true,
    tipsEnabled: typeof store?.tipsEnabled === 'boolean' ? store.tipsEnabled : false,
    customerNameEnabled: typeof store?.customerNameEnabled === 'boolean' ? store.customerNameEnabled : true,
    iban: typeof store?.iban === 'string' ? store.iban : '',
    companyName: typeof store?.companyName === 'string' ? store.companyName : '',
    ico: typeof store?.ico === 'string' ? store.ico : '',
    companyAddress: typeof store?.companyAddress === 'string' ? store.companyAddress : '',
    dic: typeof store?.dic === 'string' ? store.dic : '',
    vatPayer: store?.vatPayer === true,
    defaultVatRate: storeDefaultVatRate(store),
    brandHue: brand.hue,
    brandShade: brand.shade,
  };
};

const sameForm = (a: FormState, b: FormState) =>
  (Object.keys(a) as (keyof FormState)[]).every((k) => {
    if (k === 'dic') return normalizeDic(a.dic) === normalizeDic(b.dic);
    const x = a[k];
    const y = b[k];
    return typeof x === 'string' && typeof y === 'string' ? x.trim() === y.trim() : x === y;
  });

const inputClass =
  'w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white transition-colors';
const labelClass = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

/** Karta jedné skupiny nastavení – stejná hlavička všude. */
function Section({
  icon: Icon,
  title,
  description,
  tour,
  children,
}: {
  icon: React.ElementType;
  title: string;
  description?: React.ReactNode;
  /** Značka pro průvodce (`data-tour`). */
  tour?: string;
  children: React.ReactNode;
}) {
  return (
    <section data-tour={tour} className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-5 sm:p-6">
      <div className="flex items-start mb-4">
        <div className="w-10 h-10 shrink-0 bg-brand-50 dark:bg-brand-900/20 rounded-lg flex items-center justify-center mr-4">
          <Icon className="h-5 w-5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>
          {description && <p className="text-sm text-gray-600 dark:text-gray-400 mt-0.5">{description}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/** Řádek s přepínačem a popisem aktuálního stavu. */
function ToggleRow({
  title,
  hint,
  checked,
  onChange,
  label,
}: {
  title: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 p-4 bg-gray-50 dark:bg-gray-700/60 rounded-lg">
      <div className="min-w-0">
        <div className="text-sm font-medium text-gray-900 dark:text-white">{title}</div>
        <div className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">{hint}</div>
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export const SettingsView: React.FC<SettingsViewProps> = ({ storeId, onOpenLoyalty, requestedTab, onReplayTour, restaurantSettings }) => {
  const { user } = useAuth();
  const ownerUid = useStoreOwnerUid();
  const isOwner = useIsStoreOwner();
  const canRefund = useStorePermission('posRefund');
  const storeDoc = useStore();
  const visibleTabs = useMemo(() => TABS.filter((t) => (t.id !== 'restaurace' || !!restaurantSettings) && (!t.ownerOnly || isOwner)), [isOwner, restaurantSettings]);
  const savedForm = useMemo(() => formFromStore(storeDoc), [storeDoc]);
  const [form, setForm] = useState<FormState>(savedForm);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [tab, setTab] = useState<TabId>(() => {
    if (typeof window === 'undefined') return 'prodejna';
    const t = new URLSearchParams(window.location.search).get('tab');
    return isTabId(t) && (t !== 'restaurace' || restaurantSettings) ? t : 'prodejna';
  });

  const dirty = !sameForm(form, savedForm);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setSaveError('');
    setForm((f) => ({ ...f, [key]: value }));
  };

  // Synchronizace z jediného store listeneru na úrovni stránky prodejny.
  // Rozepsané (neuložené) změny se při aktualizaci dokumentu nepřepisují.
  useEffect(() => {
    if (!dirtyRef.current) setForm(savedForm);
  }, [savedForm]);

  // Okamžitý náhled vybrané barvy před uložením
  useEffect(() => {
    applyStoreBrandColor({ brandHue: form.brandHue, brandShade: form.brandShade });
  }, [form.brandHue, form.brandShade]);

  // Po opuštění nastavení bez uložení vrátit uloženou barvu prodejny
  useEffect(() => {
    return () => {
      if (storeDoc) applyStoreBrandColor(storeDoc);
    };
  }, [storeDoc]);

  const normalizedDic = normalizeDic(form.dic);
  const dicError =
    normalizedDic && !RE_DIC.test(normalizedDic)
      ? 'DIČ musí být ve tvaru CZ a 8–10 číslic.'
      : form.vatPayer && !normalizedDic
        ? 'Plátce DPH musí mít na dokladu DIČ.'
        : null;
  // Původní stav plátcovství: změna se ukládá jen při skutečné změně (staré prodejny pole nemají).
  const savedVatPayer = storeDoc?.vatPayer === true;
  const vatChanged =
    form.vatPayer !== savedVatPayer || (form.vatPayer && form.defaultVatRate !== storeDefaultVatRate(storeDoc));
  const dicChanged = normalizedDic !== normalizeDic(storeDoc?.dic);
  const eurValid = form.eurRate > 0;
  const nameValid = form.storeName.trim().length > 0;
  const canSave = nameValid && eurValid && !dicError;

  const changeTab = (next: TabId) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === 'prodejna') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(window.history.state, '', url.toString());
  };

  const changeTabRef = useRef(changeTab);
  changeTabRef.current = changeTab;
  useEffect(() => {
    if (requestedTab) changeTabRef.current(requestedTab.tab);
  }, [requestedTab]);

  const handleSave = async () => {
    if (!user || !ownerUid) return;
    if (!canSave) {
      // Chyba je vždy v záložce Prodejna (název, DIČ) nebo Platby (kurz).
      changeTab(!eurValid && nameValid && !dicError ? 'platby' : 'prodejna');
      return;
    }

    setSaving(true);
    setSaveError('');
    const iban = form.iban.replace(/\s+/g, '').toUpperCase();
    try {
      await updateDoc(doc(db, 'users', ownerUid, 'stores', storeId), {
        name: form.storeName.trim(),
        eurRate: form.eurRate,
        redirectToSumUp: form.redirectToSumUp,
        tipsEnabled: form.tipsEnabled,
        customerNameEnabled: form.customerNameEnabled,
        iban,
        companyName: form.companyName.trim(),
        ico: form.ico.trim(),
        companyAddress: form.companyAddress.trim(),
        ...(dicChanged ? { dic: normalizedDic } : {}),
        ...(vatChanged ? { vatPayer: form.vatPayer, defaultVatRate: form.defaultVatRate } : {}),
        brandHue: form.brandHue,
        brandShade: form.brandShade,
        updatedAt: serverTimestamp(),
      });
      // Formulář srovnat s uloženou (normalizovanou) podobou, aby nezůstal „neuložený“.
      setForm((f) => ({ ...f, iban, storeName: f.storeName.trim() }));
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      console.error('Error saving settings:', error);
      setSaveError('Uložení se nepodařilo. Zkontrolujte připojení a zkuste to znovu.');
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setForm(savedForm);
    setSaveError('');
  };

  return (
    <div className="space-y-6 pb-24">
      <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Nastavení</h2>

      {/* Záložky */}
      <div
        role="tablist"
        aria-label="Skupiny nastavení"
        className="flex gap-1 p-1 bg-gray-100 dark:bg-gray-800 rounded-xl overflow-x-auto scrollbar-hide"
      >
        {visibleTabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => changeTab(id)}
            className={`flex-1 min-w-fit flex items-center justify-center gap-2 px-3 sm:px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
              tab === id
                ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </button>
        ))}
        {onOpenLoyalty && (
          <button
            type="button"
            onClick={onOpenLoyalty}
            data-tour="vernostni-karty"
            className="flex-1 min-w-fit flex items-center justify-center gap-2 px-3 sm:px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
          >
            <WalletCards className="h-4 w-4" aria-hidden="true" />
            Věrnostní karty
          </button>
        )}
      </div>

      <div role="tabpanel" className="space-y-6">
        {tab === 'restaurace' && restaurantSettings}
        {tab === 'prodejna' && (
          <>
            <Section icon={StoreIcon} title="Název prodejny" description="Zobrazuje se v přehledu prodejen a v hlavičce.">
              <label htmlFor="storeName" className="sr-only">
                Název prodejny
              </label>
              <input
                id="storeName"
                type="text"
                value={form.storeName}
                onChange={(e) => set('storeName', e.target.value)}
                placeholder="Např. Hlavní prodejna"
                aria-invalid={!nameValid}
                className={`${inputClass} ${!nameValid ? 'border-red-500 dark:border-red-500' : ''}`}
              />
              {!nameValid && <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">Název nesmí být prázdný.</p>}
            </Section>

            <Section icon={Palette} title="Barva prodejny" description="Barva tlačítek a zvýraznění. Náhled se projeví hned.">
              <ColorWheelPicker
                hue={form.brandHue}
                shade={form.brandShade}
                onHueChange={(v) => set('brandHue', v)}
                onShadeChange={(v) => set('brandShade', v)}
              />
            </Section>

            <Section tour="udaje-dokladu" icon={Building2} title="Údaje na dokladu" description="Tisknou se v hlavičce účtenky a v PDF dokladech.">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="companyName" className={labelClass}>
                    Název firmy / jméno
                  </label>
                  <input
                    id="companyName"
                    type="text"
                    value={form.companyName}
                    onChange={(e) => set('companyName', e.target.value)}
                    placeholder="Např. Jan Novák"
                    autoComplete="organization"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="ico" className={labelClass}>
                    IČO
                  </label>
                  <input
                    id="ico"
                    type="text"
                    inputMode="numeric"
                    value={form.ico}
                    onChange={(e) => set('ico', e.target.value)}
                    placeholder="Např. 12345678"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="dic" className={labelClass}>
                    DIČ{!form.vatPayer && <span className="text-gray-500 dark:text-gray-400 font-normal"> (nepovinné)</span>}
                  </label>
                  <input
                    id="dic"
                    type="text"
                    value={form.dic}
                    onChange={(e) => set('dic', e.target.value)}
                    placeholder="Např. CZ12345678"
                    autoCapitalize="characters"
                    spellCheck={false}
                    aria-invalid={Boolean(dicError)}
                    aria-describedby={dicError ? 'dic-error' : undefined}
                    className={`${inputClass} ${dicError ? 'border-red-500 dark:border-red-500' : ''}`}
                  />
                  {dicError && (
                    <p id="dic-error" className="mt-1.5 text-xs text-red-600 dark:text-red-400">
                      {dicError}
                    </p>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="companyAddress" className={labelClass}>
                    Sídlo / adresa
                  </label>
                  <textarea
                    id="companyAddress"
                    value={form.companyAddress}
                    onChange={(e) => set('companyAddress', e.target.value)}
                    placeholder="Např. Hlavní 123, 110 00 Praha"
                    rows={2}
                    autoComplete="street-address"
                    className={`${inputClass} resize-y`}
                  />
                </div>
              </div>
            </Section>

            <Section icon={Percent} title="DPH">
              <div className="space-y-3">
                <ToggleRow
                  title="Plátce DPH"
                  hint={
                    form.vatPayer
                      ? 'Doklady jsou daňové: DIČ, sazby u položek a rekapitulace DPH.'
                      : 'Na dokladech je „Neplátce DPH“.'
                  }
                  checked={form.vatPayer}
                  onChange={(v) => set('vatPayer', v)}
                  label="Plátce DPH"
                />

                {form.vatPayer && (
                  <>
                    <div>
                      <label htmlFor="defaultVatRate" className={labelClass}>
                        Výchozí sazba DPH
                      </label>
                      <select
                        id="defaultVatRate"
                        value={form.defaultVatRate}
                        onChange={(e) => set('defaultVatRate', Number(e.target.value) as VatRate)}
                        className={inputClass}
                      >
                        {VAT_RATES.map((rate) => (
                          <option key={rate} value={rate}>
                            {VAT_RATE_LABELS[rate]}
                          </option>
                        ))}
                      </select>
                      <p className="mt-1.5 text-xs text-gray-600 dark:text-gray-400">
                        Platí pro produkty bez vlastní sazby. Sazbu jednotlivých produktů nastavíte v Katalogu.
                      </p>
                    </div>
                    <ul className="text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-700/60 rounded-lg p-3 space-y-1 list-disc pl-7">
                      <li>Ceny produktů zadávejte včetně DPH, daň se z nich spočítá.</li>
                      <li>Projeví se u nových dokladů. Vystavené doklady zůstávají, jak byly.</li>
                      <li>Nad 10 000 Kč potřebuje zákazník-plátce plný daňový doklad (fakturu) s jeho údaji.</li>
                    </ul>
                  </>
                )}
                {!form.vatPayer && savedVatPayer && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Po uložení budou nové doklady bez DPH. Vystavené daňové doklady zůstanou beze změny.
                  </p>
                )}
              </div>
            </Section>

            {onReplayTour && (
              <Section icon={Play} title="Průvodce pokladnou" description="Ukáže prodej, platby, tisk, věrnostní karty i uzávěrky.">
                <button
                  type="button"
                  onClick={onReplayTour}
                  className="px-4 py-2.5 rounded-lg text-sm font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                >
                  Přehrát znovu
                </button>
              </Section>
            )}
          </>
        )}

        {tab === 'platby' && (
          <>
            <Section tour="sumup" icon={CreditCard} title="Platba kartou">
              <ToggleRow
                title="Otevřít SumUp"
                hint={
                  form.redirectToSumUp
                    ? 'Platba kartou otevře aplikaci SumUp a po zaplacení se vrátí zpět.'
                    : 'Platba kartou se jen zaznamená do dokladu (terminál obsluhujete zvlášť).'
                }
                checked={form.redirectToSumUp}
                onChange={(v) => set('redirectToSumUp', v)}
                label="Přepnout přesměrování na SumUp"
              />
            </Section>

            <Section tour="qr-platba" icon={QrCode} title="Platba QR kódem" description="Po vyplnění IBAN se v pokladně objeví platba QR kódem.">
              <label htmlFor="iban" className={labelClass}>
                IBAN
              </label>
              <input
                id="iban"
                type="text"
                value={form.iban}
                onChange={(e) => set('iban', e.target.value)}
                placeholder="CZ65 0800 0000 1920 0014 5399"
                autoCapitalize="characters"
                spellCheck={false}
                className={`${inputClass} font-mono`}
              />
            </Section>

            <Section icon={Euro} title="Kurz EUR" description="Pro přepočet ceny při platbě v eurech.">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="relative sm:w-48">
                  <label htmlFor="eurRate" className="sr-only">
                    Kurz v Kč za 1 EUR
                  </label>
                  <input
                    id="eurRate"
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    value={form.eurRate}
                    onChange={(e) => set('eurRate', parseFloat(e.target.value) || 0)}
                    aria-invalid={!eurValid}
                    className={`${inputClass} pr-16 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${!eurValid ? 'border-red-500 dark:border-red-500' : ''}`}
                    placeholder="25.00"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm text-gray-500 dark:text-gray-400 pointer-events-none">
                    Kč/€
                  </span>
                </div>
                <p className={`text-sm ${eurValid ? 'text-gray-500 dark:text-gray-400' : 'text-red-600 dark:text-red-400'}`}>
                  {eurValid
                    ? `100 Kč = ${(100 / form.eurRate).toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} €`
                    : 'Zadejte kurz větší než 0.'}
                </p>
              </div>
            </Section>

            <Section icon={Banknote} title="Spropitné">
              <ToggleRow
                title="Pole pro spropitné"
                hint={
                  form.tipsEnabled
                    ? 'V pokladně lze zadat spropitné; přičte se k úhradě a zobrazí u dokladu.'
                    : 'Pokladna zůstane bez pole pro spropitné.'
                }
                checked={form.tipsEnabled}
                onChange={(v) => set('tipsEnabled', v)}
                label="Zapnout spropitné v pokladně"
              />
            </Section>

            {storeDoc?.type === 'bistro' && (
              <Section icon={UserRound} title="Jméno u objednávky">
                <ToggleRow
                  title="Pole pro jméno zákazníka"
                  hint={
                    form.customerNameEnabled
                      ? 'Jméno se zobrazí u dokladu a ve výdeji.'
                      : 'Pokladna zůstane bez pole pro jméno.'
                  }
                  checked={form.customerNameEnabled}
                  onChange={(v) => set('customerNameEnabled', v)}
                  label="Zapnout jméno u objednávky v pokladně"
                />
              </Section>
            )}
          </>
        )}

        {tab === 'tisk' && (
          <ReceiptPrinterSettings
            store={{
              companyName: form.companyName.trim(),
              ico: form.ico.trim(),
              companyAddress: form.companyAddress.trim(),
              dic: normalizedDic,
              vatPayer: form.vatPayer,
              defaultVatRate: form.defaultVatRate,
            }}
          />
        )}

        {tab === 'eet' && <EetSettings storeId={storeId} />}

        {tab === 'zamestnanci' && isOwner && (
          <EmployeesSettings
            storeId={storeId}
            storeName={storeDoc?.name}
            storeType={storeDoc?.type}
          />
        )}

        {tab === 'pokrocile' && (
          <>
            {isOwner && <ProfitProtectionSettings key={`${ownerUid}-${storeId}`} storeId={storeId} />}
            <TestSalesSettings storeId={storeId} />
            {(isOwner || canRefund) && <DuplicateSalesCleaner storeId={storeId} />}
          </>
        )}
      </div>

      {/* Lišta neuložených změn (Prodejna, Platby) – ostatní záložky se ukládají hned */}
      <AnimatePresence>
        {(dirty || saved || saveError) && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-x-0 bottom-0 z-40 px-3 sm:px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pointer-events-none"
          >
            <div className="pointer-events-auto max-w-3xl mx-auto flex items-center gap-2 sm:gap-3 rounded-xl bg-gray-900 dark:bg-gray-700 text-white shadow-xl px-4 py-3">
              <p className="flex-1 min-w-0 text-sm" role="status" aria-live="polite">
                {saveError ? (
                  <span className="text-red-300">{saveError}</span>
                ) : saved && !dirty ? (
                  <span className="inline-flex items-center gap-2">
                    <Check className="h-4 w-4 text-green-400" aria-hidden="true" /> Změny uloženy
                  </span>
                ) : !canSave ? (
                  <span className="text-amber-300">Opravte zvýrazněná pole</span>
                ) : (
                  'Neuložené změny'
                )}
              </p>
              {dirty && (
                <>
                  <button
                    type="button"
                    onClick={discard}
                    disabled={saving}
                    className="px-3 py-2 rounded-lg text-sm font-medium text-gray-300 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50"
                  >
                    Zahodit
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving}
                    className="px-4 py-2 rounded-lg text-sm font-medium bg-brand-600 hover:bg-brand-700 disabled:opacity-50 transition-colors flex items-center gap-2"
                  >
                    {saving ? (
                      <span className="h-4 w-4 rounded-full border-2 border-white/40 border-t-white animate-spin" aria-hidden="true" />
                    ) : (
                      <Save className="h-4 w-4" aria-hidden="true" />
                    )}
                    {saving ? 'Ukládám…' : 'Uložit'}
                  </button>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
