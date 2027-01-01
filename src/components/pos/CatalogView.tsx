'use client';

import { useStoreOwnerUid } from '@/contexts/StoreContext';
import { useStorePermission as useGrantedPermission } from '@/contexts/StoreContext';
import styles from './Catalog.module.css';
import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/firebase';
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  deleteField,
  Timestamp,
} from 'firebase/firestore';
import { Product, CartItem } from '@/types';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BookOpen,
  Package,
  Sparkles,
  Search,
  Pencil,
  Check,
  X,
  Plus,
  Trash2,
  AlertTriangle,
  Trophy,
  Calendar,
  CalendarDays,
  CalendarRange,
  ScanBarcode,
  Upload,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { AddProductModal } from './AddProductModal';
import { barcodeKey, cleanBarcode, validateProductBarcode } from '@/lib/ean';
import { loadBarcodeScanner } from './scanner/lazy';
import { unlockScanAudio } from './scanner/feedback';

const MenuSettings = dynamic(() => import('@/components/restaurant/MenuSettings'), { ssr: false, loading: () => <TableSkeleton /> });
const BulkImportModal = dynamic(() => import('./BulkImportModal').then(m => m.BulkImportModal), { ssr: false });
const BarcodeScanner = dynamic(loadBarcodeScanner, { ssr: false });
import { useStore } from '@/contexts/StoreContext';
import { testSalesUiEnabled } from '@/lib/testSales';
import {
  VAT_RATES,
  isValidVatRate,
  isVatPayer,
  productVatRate,
  storeDefaultVatRate,
  type VatRate,
} from '@/lib/vat';
import { TableSkeleton } from '@/components/ui/Skeleton';
import {
  createRedactedProduct,
  deleteRedactedProduct,
  fetchRedactedProducts,
  fetchRedactedSalesRange,
  onStoreProductsChanged,
  onStoreSalesChanged,
  updateRedactedProduct,
} from '@/lib/employees/storeDataClient';

interface CatalogViewProps {
  storeId: string;
  openMenu?: boolean;
}

type TabType = 'products' | 'extras' | 'menu';

interface SaleForStats {
  items: CartItem[];
  createdAt: Date;
  isRefund?: boolean;
  isTest?: boolean;
}

interface TopProductEntry {
  productId: string;
  name: string;
  quantity: number;
  revenue: number;
}

const formatCZK = (value: number) =>
  `${value.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} Kč`;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Posledních N kalendářních dní včetně dneška (N=7 → dnes + 6 předchozích dní). */
const startOfLastNDays = (d: Date, days: number) => {
  const day = startOfDay(d);
  day.setDate(day.getDate() - (days - 1));
  return day;
};

function aggregateTopProducts(sales: SaleForStats[], since: Date): TopProductEntry[] {
  const map = new Map<string, TopProductEntry>();
  for (const sale of sales) {
    if (sale.isRefund) continue;
    // Testovací doklady se do žebříčků nepočítají
    if (sale.isTest) continue;
    if (sale.createdAt < since) continue;
    for (const item of sale.items || []) {
      // Extras (položky s parentItemId) do žebříčku hlavních produktů nepatří
      if (item.parentItemId) continue;
      const key = item.productId || item.productName;
      const existing = map.get(key);
      if (existing) {
        existing.quantity += item.quantity;
        existing.revenue += item.price * item.quantity;
      } else {
        map.set(key, {
          productId: key,
          name: item.productName,
          quantity: item.quantity,
          revenue: item.price * item.quantity,
        });
      }
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, 5);
}

/** Cena bez DPH (u plátce se marže počítá ze základu, DPH není výnos). */
const netOfVat = (price: number, vatRate: number | null) =>
  vatRate ? Math.round((price * 10000) / (100 + vatRate)) / 100 : price;

function MarginCell({ price, cost, vatRate = null }: { price: number; cost?: number | null; vatRate?: number | null }) {
  if (typeof cost !== 'number') {
    return <span className="text-gray-400 dark:text-gray-500">—</span>;
  }
  const net = netOfVat(price, vatRate);
  const margin = net - cost;
  const percent = net > 0 ? (margin / net) * 100 : 0;
  const color =
    margin > 0
      ? 'text-green-600 dark:text-green-400'
      : margin < 0
      ? 'text-red-600 dark:text-red-400'
      : 'text-gray-500 dark:text-gray-400';
  return (
    <span className={`whitespace-nowrap ${color}`}>
      {formatCZK(margin)}
      <span className="ml-1 text-xs text-gray-400 dark:text-gray-500">
        ({percent.toFixed(0)} %)
      </span>
    </span>
  );
}

interface LeaderboardCardProps {
  title: string;
  icon: React.ReactNode;
  entries: TopProductEntry[];
  loading: boolean;
}

function LeaderboardCard({ title, icon, entries, loading }: LeaderboardCardProps) {
  const medalColors = ['text-amber-500', 'text-gray-400', 'text-orange-500'];
  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-4">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-brand-600 dark:text-brand-400">{icon}</span>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h3>
      </div>
      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-8 rounded-lg bg-gray-100 dark:bg-gray-700 animate-pulse" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400 py-2">
          Žádné prodeje v tomto období
        </p>
      ) : (
        <ol className="space-y-1.5">
          {entries.map((entry, index) => (
            <li
              key={entry.productId}
              className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
            >
              <span
                className={`w-5 text-center text-sm font-bold ${
                  index < 3 ? medalColors[index] : 'text-gray-400 dark:text-gray-500'
                }`}
              >
                {index + 1}
              </span>
              <span className="flex-1 truncate text-sm text-gray-900 dark:text-white">
                {entry.name}
              </span>
              <span className="text-sm font-semibold text-brand-600 dark:text-brand-400">
                {entry.quantity}×
              </span>
              <span className="hidden sm:block w-24 text-right text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                {formatCZK(entry.revenue)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

interface EditState {
  id: string;
  name: string;
  price: string;
  cost: string;
  isTestProduct: boolean;
  /** Jen u plátce DPH. */
  vatRate: VatRate;
  /** Volitelný EAN / čárový kód. */
  ean: string;
  eanError?: string;
}

interface CatalogTableProps {
  items: Product[];
  showCategory: boolean;
  showTestToggle: boolean;
  editing: EditState | null;
  saving: boolean;
  onStartEdit?: (p: Product) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onEditChange: (patch: Partial<EditState>) => void;
  onDelete?: (p: Product) => void;
  showProfit?: boolean;
  /** Sloupec/pole pro EAN (u hlavních produktů). */
  showEan?: boolean;
  onScanEan?: () => void;
  emptyMessage: string;
  /** Prodejna je plátce DPH: sloupec sazby, marže ze základu bez DPH. */
  vatStore: { vatPayer?: boolean; defaultVatRate?: VatRate } | null;
}

function CatalogTable({
  items,
  showCategory,
  showTestToggle,
  editing,
  saving,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onEditChange,
  onDelete,
  showProfit = true,
  showEan = false,
  onScanEan,
  emptyMessage,
  vatStore,
}: CatalogTableProps) {
  const showVat = isVatPayer(vatStore);
  const inputClass =
    'w-full px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-base md:text-sm text-gray-900 dark:text-white';

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') onSaveEdit();
    if (e.key === 'Escape') onCancelEdit();
  };

  return (
    <div className={styles.catalog}>
      <div className="xl:overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 dark:bg-gray-900">
            <tr className="border-b border-gray-200 dark:border-gray-700">
              <th className="text-left py-3 px-4 font-semibold text-gray-600 dark:text-gray-300">
                Název
              </th>
              {showCategory && (
                <th className="text-left py-3 px-4 font-semibold text-gray-600 dark:text-gray-300">
                  Kategorie
                </th>
              )}
              <th className="text-right py-3 px-4 font-semibold text-gray-600 dark:text-gray-300 whitespace-nowrap min-w-[8.5rem]">
                {showVat ? 'Cena vč. DPH' : 'Prodejní cena'}
              </th>
              {showVat && (
                <th className="text-right py-3 px-4 font-semibold text-gray-600 dark:text-gray-300 whitespace-nowrap">
                  DPH
                </th>
              )}
              {showProfit && (
                <>
                  <th className="text-right py-3 px-4 font-semibold text-gray-600 dark:text-gray-300 whitespace-nowrap min-w-[8.5rem]">
                    {showVat ? 'Nákupní bez DPH' : 'Nákupní cena'}
                  </th>
                  <th className="text-right py-3 px-4 font-semibold text-gray-600 dark:text-gray-300 whitespace-nowrap min-w-[10rem]">
                    Marže
                  </th>
                </>
              )}
              {(onStartEdit || onDelete) && <th className="w-24 py-3 px-4" />}
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td
                  colSpan={(showCategory ? 4 : 3) + (showVat ? 1 : 0) + (showProfit ? 2 : 0) + (onStartEdit || onDelete ? 1 : 0)}
                  className="py-10 text-center text-gray-500 dark:text-gray-400"
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              items.map((product) => {
                const isEditing = editing?.id === product.id;
                return (
                  <tr
                    key={product.id}
                    className="bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700/60 last:border-b-0 hover:bg-gray-50 dark:hover:bg-gray-700/40 transition-colors"
                  >
                    <td data-field="name" className="py-2.5 px-4 text-gray-900 dark:text-white font-medium">
                      {isEditing ? (
                        <>
                          <input
                            aria-label="Název"
                            value={editing.name}
                            onChange={(e) => onEditChange({ name: e.target.value })}
                            onKeyDown={handleKeyDown}
                            className={inputClass}
                            autoFocus
                          />
                          {showEan && (
                            <div className="mt-1.5">
                              <div className="flex items-center gap-1.5">
                                <input
                                  value={editing.ean}
                                  onChange={(e) => onEditChange({ ean: e.target.value, eanError: undefined })}
                                  onKeyDown={handleKeyDown}
                                  inputMode="numeric"
                                  placeholder="EAN (nepovinné)"
                                  aria-label="EAN"
                                  className={`${inputClass} font-mono text-xs ${editing.eanError ? 'border-red-400 dark:border-red-500' : ''}`}
                                />
                                {onScanEan && (
                                  <button
                                    type="button"
                                    onClick={onScanEan}
                                    className="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg text-brand-600 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-900/20 transition-colors"
                                    title="Načíst EAN kamerou"
                                  >
                                    <ScanBarcode className="h-4 w-4" />
                                  </button>
                                )}
                              </div>
                              {editing.eanError && (
                                <p className="mt-1 text-xs font-normal text-red-600 dark:text-red-400">{editing.eanError}</p>
                              )}
                            </div>
                          )}
                          {(showTestToggle || product.isTestProduct) && (
                            <label className="mt-1.5 flex items-center gap-2 text-xs font-normal text-gray-600 dark:text-gray-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editing.isTestProduct}
                                onChange={(e) => onEditChange({ isTestProduct: e.target.checked })}
                                className="h-4 w-4 rounded border-gray-300 text-orange-500 focus:ring-orange-500"
                              />
                              Testovací produkt
                            </label>
                          )}
                        </>
                      ) : (
                        <>
                          {product.name}
                          {product.isTestProduct && (
                            <span className="ml-2 inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300 align-middle">
                              TEST
                            </span>
                          )}
                          {showEan && product.ean && (
                            <span className="mt-0.5 flex items-center gap-1 text-[11px] font-normal font-mono text-gray-500 dark:text-gray-400">
                              <ScanBarcode className="h-3 w-3" />
                              {product.ean}
                            </span>
                          )}
                        </>
                      )}
                    </td>
                    {showCategory && (
                      <td data-field="category" data-empty={!product.category} className="py-2.5 px-4">
                        {product.category ? (
                          <span className="inline-block px-2 py-0.5 rounded-full text-xs bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300">
                            {product.category}
                          </span>
                        ) : (
                          <span className="text-gray-400 dark:text-gray-500">—</span>
                        )}
                      </td>
                    )}
                    <td data-field="price" data-label={showVat ? 'Cena vč. DPH' : 'Prodejní cena'} className="py-2.5 px-4 text-right text-gray-900 dark:text-white whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          aria-label="Prodejní cena"
                          value={editing.price}
                          onChange={(e) => onEditChange({ price: e.target.value })}
                          onKeyDown={handleKeyDown}
                          className={`${inputClass} w-28 ml-auto text-right`}
                        />
                      ) : (
                        formatCZK(product.price)
                      )}
                    </td>
                    {showVat && (
                      <td data-field="vat" data-label="DPH" className="py-2.5 px-4 text-right text-gray-600 dark:text-gray-300 whitespace-nowrap">
                        {isEditing ? (
                          <select
                            value={editing.vatRate}
                            onChange={(e) => onEditChange({ vatRate: Number(e.target.value) as VatRate })}
                            aria-label="Sazba DPH"
                            className={`${inputClass} w-20 ml-auto`}
                          >
                            {VAT_RATES.map((rate) => (
                              <option key={rate} value={rate}>
                                {rate} %
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span title={isValidVatRate(product.vatRate) ? undefined : 'Výchozí sazba prodejny'}>
                            {productVatRate(product, vatStore)} %
                            {!isValidVatRate(product.vatRate) && <span className="text-gray-400 dark:text-gray-500">*</span>}
                          </span>
                        )}
                      </td>
                    )}
                    {showProfit && (
                      <>
                        <td data-field="cost" data-label={showVat ? 'Nákupní bez DPH' : 'Nákupní cena'} className="py-2.5 px-4 text-right text-gray-600 dark:text-gray-300 whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              aria-label="Nákupní cena"
                              value={editing.cost}
                              onChange={(e) => onEditChange({ cost: e.target.value })}
                              onKeyDown={handleKeyDown}
                              placeholder="—"
                              className={`${inputClass} w-28 ml-auto text-right`}
                            />
                          ) : typeof product.cost === 'number' ? (
                            formatCZK(product.cost)
                          ) : (
                            <span className="text-gray-400 dark:text-gray-500">—</span>
                          )}
                        </td>
                        <td data-field="margin" data-label="Marže" className="py-2.5 px-4 text-right whitespace-nowrap">
                          <MarginCell
                            price={product.price}
                            cost={product.cost}
                            vatRate={showVat ? productVatRate(product, vatStore) : null}
                          />
                        </td>
                      </>
                    )}
                    {(onStartEdit || onDelete) && (
                    <td data-field="actions" className="py-2.5 px-4">
                      <div className="flex items-center justify-end gap-1">
                        {isEditing ? (
                          <>
                            <button
                              onClick={onSaveEdit}
                              disabled={saving || !editing.name.trim()}
                              className="w-8 h-8 flex items-center justify-center rounded-lg text-green-600 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-900/20 disabled:opacity-40 transition-colors"
                              title="Uložit"
                            >
                              <Check className="h-4 w-4" />
                            </button>
                            <button
                              onClick={onCancelEdit}
                              disabled={saving}
                              className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                              title="Zrušit"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              disabled={!onStartEdit} hidden={!onStartEdit} onClick={() => onStartEdit?.(product)}
                              className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 dark:text-gray-500 hover:text-brand-600 dark:hover:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-900/20 transition-colors"
                              title="Upravit"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              hidden={!onDelete}
                              disabled={!onDelete}
                              onClick={() => onDelete?.(product)}
                              className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                              title="Smazat"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const CatalogView: React.FC<CatalogViewProps> = ({ storeId, openMenu }) => {
  const canEditCatalog = useGrantedPermission('catalogManage');
  const granted = useGrantedPermission('catalogDelete') && canEditCatalog;
  const canSeeProfit = useGrantedPermission('reportsProfit');
  const canReadReceipts = useGrantedPermission('receiptsView');
  const canReadSales = useGrantedPermission('reportsView') || canReadReceipts;
  const { user } = useAuth();
  const storeOwnerUid = useStoreOwnerUid() ?? '';
  const storeDoc = useStore();
  const showTestToggle = testSalesUiEnabled(storeDoc);
  const vatPayer = isVatPayer(storeDoc);
  const vatStore = storeDoc ? { vatPayer: storeDoc.vatPayer, defaultVatRate: storeDoc.defaultVatRate } : null;

  const canManageMenu = useGrantedPermission('restaurantSettings') && storeDoc?.type === 'restaurant';
  const [tab, setActiveTab] = useState<TabType>(openMenu && canManageMenu ? 'menu' : 'products');
  const activeTab = tab === 'menu' && !canManageMenu ? 'products' : tab;
  const [addSection, setAddSection] = useState('');
  const [newMenuItem, setNewMenuItem] = useState('');

  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);

  const [showStats, setShowStats] = useState(false);
  const [sales, setSales] = useState<SaleForStats[]>([]);
  const [salesLoading, setSalesLoading] = useState(true);

  const [productSearch, setProductSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [extrasSearch, setExtrasSearch] = useState('');

  const [editing, setEditing] = useState<EditState | null>(null);
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [addModal, setAddModal] = useState<'product' | 'extra' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Kompletní katalog (produkty i extras v jedné kolekci, extras mají isExtra: true)
  useEffect(() => {
    if (!user || !storeOwnerUid || !storeId) return;
    setProductsLoading(true);
    if (!canSeeProfit) {
      let active = true;
      const load = async () => {
        try {
          const data = await fetchRedactedProducts(storeId, storeOwnerUid);
          if (!active) return;
          setAllProducts(data);
          setProductsLoading(false);
        } catch (e) {
          console.error('Nepodařilo se načíst katalog', e);
          if (active) setProductsLoading(false);
        }
      };
      void load();
      const unsubEvent = onStoreProductsChanged(storeId, () => void load());
      const onVisible = () => {
        if (document.visibilityState === 'visible') void load();
      };
      document.addEventListener('visibilitychange', onVisible);
      return () => {
        active = false;
        unsubEvent();
        document.removeEventListener('visibilitychange', onVisible);
      };
    }

    const productsQuery = query(
      collection(db, 'users', storeOwnerUid, 'stores', storeId, 'products')
    );
    const unsubscribe = onSnapshot(productsQuery, (snapshot) => {
      const data: Product[] = snapshot.docs.map((d) => {
        const v = d.data();
        return {
          id: d.id,
          name: v.name || '',
          price: v.price || 0,
          cost: typeof v.cost === 'number' ? v.cost : undefined,
          category: v.category || undefined,
          isPopular: v.isPopular || false,
          soldCount: v.soldCount || 0,
          createdAt: v.createdAt?.toDate?.() || new Date(),
          updatedAt: v.updatedAt?.toDate?.() || new Date(),
          isExtra: v.isExtra === true,
          isTestProduct: v.isTestProduct === true,
          ...(isValidVatRate(v.vatRate) ? { vatRate: v.vatRate } : {}),
          ...(typeof v.ean === 'string' && v.ean ? { ean: v.ean } : {}),
        };
      });
      setAllProducts(data.sort((a, b) => a.name.localeCompare(b.name, 'cs')));
      setProductsLoading(false);
    });
    return unsubscribe;
  }, [user, storeOwnerUid, storeId, canSeeProfit]);

  // Prodeje pro žebříčky – posledních 30 dní (pokrývá i 7denní okno)
  useEffect(() => {
    if (!showStats || activeTab !== 'products' || !user || !storeOwnerUid || !storeId || !canReadSales) return;
    setSalesLoading(true);
    const now = new Date();
    const since = startOfLastNDays(now, 30);

    if (!canSeeProfit) {
      let active = true;
      const load = async () => {
        try {
          const list = await fetchRedactedSalesRange(storeId, storeOwnerUid, { fromMs: since.getTime() });
          if (!active) return;
          setSales(
            list.map((s) => ({
              items: s.items || [],
              createdAt: s.createdAt instanceof Date ? s.createdAt : new Date(s.createdAt),
              isRefund: s.isRefund === true,
              isTest: s.isTest === true,
            }))
          );
          setSalesLoading(false);
        } catch (e) {
          console.error('Nepodařilo se načíst žebříčky prodejů', e);
          if (active) setSalesLoading(false);
        }
      };
      void load();
      const unsubEvent = onStoreSalesChanged(storeId, () => void load());
      return () => {
        active = false;
        unsubEvent();
      };
    }

    const salesQuery = query(
      collection(db, 'users', storeOwnerUid, 'stores', storeId, 'sales'),
      where('createdAt', '>=', Timestamp.fromDate(since))
    );
    const unsubscribe = onSnapshot(salesQuery, (snapshot) => {
      const data: SaleForStats[] = snapshot.docs.map((d) => {
        const v = d.data();
        return {
          items: (v.items || []) as CartItem[],
          createdAt: v.createdAt?.toDate?.() || new Date(),
          isRefund: v.isRefund === true,
          isTest: v.isTest === true,
        };
      });
      setSales(data);
      setSalesLoading(false);
    });
    return unsubscribe;
  }, [user, storeOwnerUid, storeId, showStats, activeTab, canReadSales, canSeeProfit]);

  const mainProducts = useMemo(() => allProducts.filter((p) => !p.isExtra), [allProducts]);
  const extras = useMemo(() => allProducts.filter((p) => p.isExtra), [allProducts]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    mainProducts.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'cs'));
  }, [mainProducts]);

  const filteredProducts = useMemo(() => {
    const term = productSearch.trim().toLowerCase();
    const codeTerm = cleanBarcode(productSearch);
    return mainProducts.filter((p) => {
      if (term && !p.name.toLowerCase().includes(term) && !(codeTerm && p.ean?.includes(codeTerm))) return false;
      if (categoryFilter && p.category !== categoryFilter) return false;
      return true;
    });
  }, [mainProducts, productSearch, categoryFilter]);

  const filteredExtras = useMemo(() => {
    const term = extrasSearch.trim().toLowerCase();
    if (!term) return extras;
    return extras.filter((p) => p.name.toLowerCase().includes(term));
  }, [extras, extrasSearch]);

  const leaderboards = useMemo(() => {
    const now = new Date();
    return {
      day: aggregateTopProducts(sales, startOfDay(now)),
      last7Days: aggregateTopProducts(sales, startOfLastNDays(now, 7)),
      last30Days: aggregateTopProducts(sales, startOfLastNDays(now, 30)),
    };
  }, [sales]);

  const startEdit = (p: Product) => {
    setEditing({
      id: p.id,
      name: p.name,
      price: String(p.price),
      cost: typeof p.cost === 'number' ? String(p.cost) : '',
      isTestProduct: p.isTestProduct === true,
      vatRate: productVatRate(p, storeDoc),
      ean: p.ean ?? '',
    });
  };

  /** Název produktu, který už daný kód používá (kromě exceptId), jinak null. */
  const eanOwner = (ean: string, exceptId?: string): string | null => {
    const key = barcodeKey(ean);
    if (!key) return null;
    return allProducts.find((p) => p.id !== exceptId && barcodeKey(p.ean) === key)?.name ?? null;
  };

  const [scanTarget, setScanTarget] = useState<'edit' | null>(null);

  const saveEdit = async () => {
    if (saving || !user || !storeId || !editing || !editing.name.trim()) return;
    const eanCheck = validateProductBarcode(editing.ean);
    if (!eanCheck.ok) {
      setEditing({ ...editing, eanError: eanCheck.error });
      return;
    }
    const owner = eanOwner(eanCheck.value, editing.id);
    if (owner) {
      setEditing({ ...editing, eanError: `Tento kód už má produkt „${owner}“.` });
      return;
    }
    const previousEan = allProducts.find((p) => p.id === editing.id)?.ean ?? '';
    const existingProduct = allProducts.find((p) => p.id === editing.id);
    setSaving(true);
    try {
      if (!canSeeProfit) {
        const updated = await updateRedactedProduct(storeId, storeOwnerUid, editing.id, {
          name: editing.name.trim(),
          price: Number(editing.price) || 0,
          ...(editing.isTestProduct !== (existingProduct?.isTestProduct === true)
            ? { isTestProduct: editing.isTestProduct }
            : {}),
          ...(vatPayer && editing.vatRate !== productVatRate(existingProduct, storeDoc)
            ? { vatRate: editing.vatRate }
            : {}),
          ...(eanCheck.value !== previousEan ? { ean: eanCheck.value || null } : {}),
        });
        setAllProducts((prev) =>
          prev.map((p) => (p.id === updated.id ? updated : p)).sort((a, b) => a.name.localeCompare(b.name, 'cs'))
        );
        setEditing(null);
        return;
      }

      const parsedCost = editing.cost.trim() === '' ? null : Number(editing.cost);
      await updateDoc(
        doc(db, 'users', storeOwnerUid, 'stores', storeId, 'products', editing.id),
        {
          name: editing.name.trim(),
          price: Number(editing.price) || 0,
          cost: parsedCost !== null && Number.isFinite(parsedCost) ? parsedCost : null,
          // Příznak se zapisuje jen při změně, jinak zůstává uložení produktu stejné jako dřív.
          ...(editing.isTestProduct !== (existingProduct?.isTestProduct === true)
            ? { isTestProduct: editing.isTestProduct }
            : {}),
          // Sazba DPH jen u plátce a jen při změně (produkt bez sazby dál používá výchozí sazbu prodejny).
          ...(vatPayer && editing.vatRate !== productVatRate(existingProduct, storeDoc)
            ? { vatRate: editing.vatRate }
            : {}),
          ...(eanCheck.value !== previousEan ? { ean: eanCheck.value || deleteField() } : {}),
          updatedAt: serverTimestamp(),
        }
      );
      setEditing(null);
    } catch (e) {
      console.error('Nepodařilo se uložit změny produktu', e);
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!user || !storeId || !deleteTarget) return;
    setDeleting(true);
    try {
      if (!canSeeProfit) {
        await deleteRedactedProduct(storeId, storeOwnerUid, deleteTarget.id);
        setAllProducts((prev) => prev.filter((p) => p.id !== deleteTarget.id));
        setDeleteTarget(null);
        return;
      }
      await deleteDoc(doc(db, 'users', storeOwnerUid, 'stores', storeId, 'products', deleteTarget.id));
      setDeleteTarget(null);
    } catch (e) {
      console.error('Nepodařilo se smazat položku katalogu', e);
    } finally {
      setDeleting(false);
    }
  };

  const handleAdd = async (name: string, price: number, cost?: number, vatRate?: VatRate, ean?: string) => {
    if (!user || !storeId || !addModal) return;
    const section = activeTab === 'menu' && addSection ? { category: addSection } : {};
    const added = (id: string) => {
      if (activeTab === 'menu') setNewMenuItem(id);
      setAddModal(null);
    };
    try {
      if (!canSeeProfit) {
        const created = await createRedactedProduct(storeId, storeOwnerUid, {
          ...section,
          name,
          price,
          ...(ean ? { ean } : {}),
          ...(addModal === 'extra' ? { isExtra: true } : {}),
          ...(vatPayer && isValidVatRate(vatRate) ? { vatRate } : {}),
        });
        setAllProducts((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'cs')));
        added(created.id);
        return;
      }
      const created = await addDoc(collection(db, 'users', storeOwnerUid, 'stores', storeId, 'products'), {
        ...section,
        name,
        price,
        ...(ean ? { ean } : {}),
        cost: typeof cost === 'number' ? cost : addModal === 'extra' ? null : 0,
        ...(addModal === 'extra' ? { isExtra: true } : {}),
        ...(vatPayer && isValidVatRate(vatRate) ? { vatRate } : {}),
        isPopular: false,
        soldCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      added(created.id);
    } catch (e) {
      console.error('Nepodařilo se přidat položku do katalogu', e);
      if (storeDoc?.type === 'restaurant') throw e;
    }
  };

  const searchInputClass =
    'w-full pl-10 pr-4 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-base md:text-sm text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500';

  const selectClass =
    'px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-base md:text-sm text-gray-900 dark:text-white';

  return (
    <div className="space-y-3">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden sm:w-fit sm:p-1">
        <div className={canManageMenu ? "flex sm:gap-1" : "flex sm:grid sm:grid-cols-2 sm:gap-1"}>
          {(
            [
              { id: 'products' as TabType, label: 'Produkty', icon: <Package className="h-5 w-5" /> },
              { id: 'extras' as TabType, label: canManageMenu ? 'Doplňky' : 'Extras', icon: <Sparkles className="h-5 w-5" /> },
              ...(canManageMenu ? [{ id: 'menu' as const, label: 'Jídelní lístek', icon: <BookOpen className="h-5 w-5" /> }] : []),
            ]
          ).map((tab) => (
            <button
              key={tab.id}
              aria-pressed={activeTab === tab.id}
              onClick={() => {
                if (canManageMenu && activeTab === tab.id) return;
                setNewMenuItem('');
                setActiveTab(tab.id);
                setEditing(null);
              }}
              className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-2 sm:px-4 py-3.5 sm:py-2 sm:rounded-lg sm:border-b-0 text-sm font-medium border-b-2 transition-colors ${
                activeTab === tab.id
                  ? 'border-brand-500 text-brand-600 dark:text-brand-400 bg-brand-50/50 dark:bg-brand-900/10 sm:bg-brand-50 dark:sm:bg-brand-900/40'
                  : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 sm:hover:bg-gray-50 dark:sm:hover:bg-gray-700'
              }`}
            >
              {canManageMenu ? <span className="hidden sm:block">{tab.icon}</span> : tab.icon}
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.15 }}
        >
          {activeTab === 'menu' ? (
            <MenuSettings createdId={newMenuItem} onAdd={(kind, category) => {
              setAddSection(category);
              setAddModal(kind);
            }} />
          ) : activeTab === 'products' ? (
            <div className="space-y-3">
              {/* Ovládání */}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:flex">
                <div className="relative col-span-2 min-w-0 flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 dark:text-gray-500" />
                  <input
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    type="search" aria-label="Hledat produkt" placeholder="Název nebo EAN…"
                    className={searchInputClass}
                  />
                </div>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  aria-label="Kategorie" className={`${selectClass} min-w-0 md:w-52`}
                >
                  <option value="">Všechny kategorie</option>
                  {categories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
                {canEditCatalog && <button
                  onClick={() => setImportOpen(true)}
                  disabled={productsLoading}
                  className="col-span-2 order-last flex items-center justify-center gap-2 min-h-11 rounded-lg border dark:border-gray-600 px-3 text-sm font-medium text-brand-700 dark:text-brand-300"
                >
                  <Upload size={16}/> Ze souboru nebo fotky
                </button>}
                {canEditCatalog && <button
                  data-tour="novy-produkt"
                  onClick={() => setAddModal('product')}
                  className="flex items-center justify-center gap-2 px-2 sm:px-4 min-h-11 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  Nový produkt
                </button>}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600 dark:text-gray-300">
                <span>Produktů: {filteredProducts.length} / {mainProducts.length}</span>
                {(productSearch || categoryFilter) && (
                  <button className="min-h-11 underline" onClick={() => { setProductSearch(''); setCategoryFilter(''); }}>Zrušit filtry</button>
                )}
                {canReadSales && (
                <button aria-expanded={showStats} onClick={() => setShowStats(!showStats)}
                  className="flex min-h-11 items-center gap-2 font-medium text-brand-700 dark:text-brand-300">
                  <Trophy className="h-4 w-4" /> {showStats ? 'Skrýt žebříčky' : 'Nejprodávanější'}
                </button>
                )}
              </div>
              {showStats && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <LeaderboardCard
                    title="Dnes"
                    icon={<Calendar className="h-4 w-4" />}
                    entries={leaderboards.day}
                    loading={salesLoading}
                  />
                  <LeaderboardCard
                    title="Posledních 7 dní"
                    icon={<CalendarDays className="h-4 w-4" />}
                    entries={leaderboards.last7Days}
                    loading={salesLoading}
                  />
                  <LeaderboardCard
                    title="Posledních 30 dní"
                    icon={<CalendarRange className="h-4 w-4" />}
                    entries={leaderboards.last30Days}
                    loading={salesLoading}
                  />
                </div>
              )}

              {/* Tabulka produktů */}
              {productsLoading ? (
                <TableSkeleton />
              ) : (
                <>
                  <CatalogTable
                    items={filteredProducts}
                    showCategory
                    showTestToggle={showTestToggle}
                    editing={editing}
                    saving={saving}
                    onStartEdit={canEditCatalog ? startEdit : undefined}
                    onCancelEdit={() => setEditing(null)}
                    onSaveEdit={saveEdit}
                        onEditChange={(patch) =>
                          setEditing((prev) => (prev ? { ...prev, ...patch } : prev))
                        }
                        onDelete={granted ? setDeleteTarget : undefined}
                        showProfit={canSeeProfit}
                        showEan
                        onScanEan={() => {
                          unlockScanAudio();
                          setScanTarget('edit');
                        }}
                        vatStore={vatStore}
                        emptyMessage={
                          mainProducts.length === 0
                            ? 'Katalog je prázdný. Přidejte první produkt tlačítkem výše.'
                            : 'Hledání nevrátilo žádné produkty.'
                        }
                  />
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                    {vatPayer && (canSeeProfit
                      ? ' Ceny jsou včetně DPH, marže ze základu bez DPH. * = výchozí sazba prodejny (Nastavení).'
                      : ' Ceny jsou včetně DPH. * = výchozí sazba prodejny (Nastavení).')}
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {/* Ovládání extras */}
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative min-w-0 flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 dark:text-gray-500" />
                  <input
                    type="search" aria-label={canManageMenu ? "Hledat doplňky" : "Hledat extras"} value={extrasSearch}
                    onChange={(e) => setExtrasSearch(e.target.value)}
                    placeholder={canManageMenu ? "Hledat doplněk…" : "Hledat extra…"}
                    className={searchInputClass}
                  />
                </div>
                {canEditCatalog && <button
                  onClick={() => setAddModal('extra')}
                  className="flex items-center justify-center gap-2 px-2 sm:px-4 min-h-11 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  {canManageMenu ? 'Nový doplněk' : 'Nové extra'}
                </button>}
              </div>

              {/* Tabulka extras */}
              {productsLoading ? (
                <TableSkeleton />
              ) : (
                <>
                  <CatalogTable
                    items={filteredExtras}
                    showCategory={false}
                    showTestToggle={false}
                    editing={editing}
                    saving={saving}
                    onStartEdit={canEditCatalog ? startEdit : undefined}
                    onCancelEdit={() => setEditing(null)}
                    onSaveEdit={saveEdit}
                    onEditChange={(patch) =>
                      setEditing((prev) => (prev ? { ...prev, ...patch } : prev))
                    }
                    onDelete={granted ? setDeleteTarget : undefined}
                    showProfit={canSeeProfit}
                    vatStore={vatStore}
                    emptyMessage={
                      extras.length === 0
                        ? (canManageMenu ? 'Zatím žádné doplňky.' : 'Zatím žádná extras. Přidejte první tlačítkem výše.')
                        : (canManageMenu ? 'Hledání nevrátilo žádné doplňky.' : 'Hledání nevrátilo žádná extras.')
                    }
                  />
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                    {filteredExtras.length} z {extras.length} {canManageMenu ? 'doplňků' : 'extras'}
                    {vatPayer && (canSeeProfit
                      ? ' Ceny jsou včetně DPH, marže ze základu bez DPH. * = výchozí sazba prodejny (Nastavení).'
                      : ' Ceny jsou včetně DPH. * = výchozí sazba prodejny (Nastavení).')}
                  </p>
                </>
              )}
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      <AnimatePresence>
        {importOpen && user && (
          <BulkImportModal key={storeOwnerUid + storeId} uid={storeOwnerUid} storeId={storeId}
            existing={allProducts} vat={vatPayer} showCost={canSeeProfit} onClose={() => setImportOpen(false)}
            onSaved={() => { setImportOpen(false); setProductSearch(''); setCategoryFilter(''); }} />
        )}
        {addModal && (
          <AddProductModal
            onClose={() => setAddModal(null)}
            onAdd={handleAdd}
            restaurant={storeDoc?.type === 'restaurant'}
            allowZero={canManageMenu && addModal === 'extra'}
            title={addModal === 'extra'
              ? (canManageMenu ? 'Nový doplněk' : 'Nové extra')
              : activeTab === 'menu' ? 'Nová položka lístku' : 'Nový produkt'}
            submitLabel={activeTab === 'menu'
              ? 'Vytvořit a upravit'
              : addModal === 'extra' ? (canManageMenu ? 'Vytvořit doplněk' : 'Vytvořit extra') : 'Vytvořit produkt'}
            costRequired={canSeeProfit && addModal === 'product'}
            showCost={canSeeProfit}
            defaultVatRate={vatPayer ? storeDefaultVatRate(storeDoc) : null}
            showEan={addModal === 'product'}
            eanOwner={(ean) => eanOwner(ean)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {deleteTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
            onClick={() => !deleting && setDeleteTarget(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-sm p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center flex-shrink-0">
                  <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  {deleteTarget.isExtra ? 'Smazat extra?' : 'Smazat produkt?'}
                </h3>
              </div>
              <p className="text-sm text-gray-600 dark:text-gray-300 mb-6">
                Opravdu chcete trvale smazat{' '}
                <span className="font-semibold text-gray-900 dark:text-white">
                  {deleteTarget.name}
                </span>
                ? Tuto akci nelze vrátit zpět. Vystavené doklady zůstanou beze změny.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setDeleteTarget(null)}
                  disabled={deleting}
                  className="flex-1 px-4 py-2.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
                >
                  Zrušit
                </button>
                <button
                  onClick={confirmDelete}
                  disabled={deleting}
                  className="flex-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg font-medium transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {deleting ? (
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  Smazat
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {scanTarget === 'edit' && editing && (
          <BarcodeScanner
            mode="single"
            title="Načíst EAN produktu"
            onClose={() => setScanTarget(null)}
            onCode={(code) => {
              setEditing((prev) => (prev ? { ...prev, ean: cleanBarcode(code), eanError: undefined } : prev));
              return { status: 'done' };
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
};
