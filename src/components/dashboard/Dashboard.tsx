'use client';

import React, { useState, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { collection, query, where, onSnapshot, addDoc, setDoc, serverTimestamp, doc, deleteDoc, updateDoc, getDocs, writeBatch, getDoc } from 'firebase/firestore';
import { duplicateSaleData, duplicateStoreData } from '@/lib/storeDuplicate';
import { db } from '@/lib/firebase';
import { Store } from '@/types';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Store as StoreIcon, User, Trash2, Check, MoreHorizontal, Copy } from 'lucide-react';
import { DashboardSkeleton } from '@/components/ui/Skeleton';
import { StoreCard } from './StoreCard';
import { AddStoreModal } from './AddStoreModal';
import { LoginForm } from '@/components/auth/LoginForm';
import { VerifyEmail } from '@/components/auth/VerifyEmail';
import { UserMenu } from './UserMenu';
import { UserSettingsModal } from './UserSettingsModal';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { TermsGate } from '@/components/legal/TermsGate';
import { hasSeenOnboarding, markOnboardingSeen, startTour } from '@/lib/onboarding';

const FirstStore = dynamic(() => import('@/components/onboarding/FirstStore').then((m) => ({ default: m.FirstStore })));

export const Dashboard: React.FC = () => {
  const { user, profileReady, emailVerified } = useAuth();
  const router = useRouter();
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddStore, setShowAddStore] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [switchEmail, setSwitchEmail] = useState<string | null>(null);
  const [showUserSettings, setShowUserSettings] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [selectedStores, setSelectedStores] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [storeToDuplicate, setStoreToDuplicate] = useState<Store | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [copySalesHistory, setCopySalesHistory] = useState(false);
  const [openingFirst, setOpeningFirst] = useState(false);
  // Starší účet bez potvrzeného e-mailu: funguje dál, ale novou prodejnu založí až po ověření.
  const [afterVerify, setAfterVerify] = useState<(() => void) | null>(null);
  const whenVerified = (run: () => void) => (emailVerified ? run() : setAfterVerify(() => run));
  const [profileTimeout, setProfileTimeout] = useState(false);
  const userMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const menuDropdownRef = useRef<HTMLDivElement | null>(null);

  const backfilledStoreTypesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!user || !user.uid) return;

    const storesQuery = query(
      collection(db, 'users', user.uid, 'stores'),
      where('isActive', '==', true)
    );

    const unsubscribe = onSnapshot(storesQuery, (snapshot) => {
      const storesData: Store[] = [];
      const updates: Promise<unknown>[] = [];
      snapshot.forEach((storeDoc) => {
        const data = storeDoc.data();
        const storeWithDefaults = {
          id: storeDoc.id,
          ...data,
          type: data.type || 'prodejna',
          createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : new Date(),
          updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : new Date(),
        } as Store;
        storesData.push(storeWithDefaults);
        if (!data.type && !backfilledStoreTypesRef.current.has(storeDoc.id)) {
          backfilledStoreTypesRef.current.add(storeDoc.id);
          updates.push(updateDoc(storeDoc.ref, { type: 'prodejna' }));
        }
      });
      setStores(storesData);
      setLoading(false);
      if (updates.length > 0) {
        void Promise.allSettled(updates);
      }
    }, (error: unknown) => {
      console.error('Error loading stores:', error);
      setStores([]);
      setLoading(false);
    });

    return unsubscribe;
  }, [user]);

  // Zavřít user menu po kliknutí mimo
  useEffect(() => {
    if (!showUserMenu) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (userMenuContainerRef.current?.contains(target)) return;
      setShowUserMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [showUserMenu]);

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

  const handleAddStore = async (storeName: string, type: 'prodejna' | 'bistro') => {
    if (!user) return;

    try {
      const newStore: Omit<Store, 'id'> = {
        name: storeName,
        type,
        companyName: '',
        ico: '',
        companyAddress: '',
        createdAt: new Date(),
        updatedAt: new Date(),
        isActive: true,
      };

      await addDoc(collection(db, 'users', user.uid, 'stores'), {
        ...newStore,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setShowAddStore(false);
    } catch (error) {
      console.error('Error adding store:', error);
    }
  };

  // Bez profilu nevíme, jestli účet průvodce už viděl. Offline se na něj ale nečeká věčně.
  useEffect(() => {
    const t = setTimeout(() => setProfileTimeout(true), 3000);
    return () => clearTimeout(t);
  }, []);

  /** První prodejna nového účtu: rovnou se otevře, volitelně s průvodcem. Znovu se už nenabídne. */
  const openFirstStore = (storeName: string, type: 'prodejna' | 'bistro', withTour: boolean) => {
    if (!user) return;
    setOpeningFirst(true);
    const ref = doc(collection(db, 'users', user.uid, 'stores'));
    // Na potvrzení serverem se nečeká, prodejna se otevře z místních dat i bez internetu.
    setDoc(ref, {
      name: storeName,
      type,
      companyName: '',
      ico: '',
      companyAddress: '',
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch((error) => console.error('Error adding store:', error));
    markOnboardingSeen(user.uid);
    if (withTour) startTour(ref.id);
    router.push(`/store/${ref.id}`);
  };

  const handleDeleteSelectedStores = async () => {
    if (!user || selectedStores.length === 0) return;

    setDeleting(true);
    try {
      // Označit vybrané prodejny jako neaktivní místo fyzického smazání
      const deletePromises = selectedStores.map(storeId => 
        updateDoc(doc(db, 'users', user.uid, 'stores', storeId), {
          isActive: false,
          updatedAt: serverTimestamp()
        })
      );

      await Promise.all(deletePromises);
      setShowDeleteModal(false);
      setSelectedStores([]);
    } catch (error) {
      console.error('Error deleting stores:', error);
    } finally {
      setDeleting(false);
    }
  };

  const handleStoreSelect = (storeId: string) => {
    setSelectedStores(prev => 
      prev.includes(storeId) 
        ? prev.filter(id => id !== storeId)
        : [...prev, storeId]
    );
  };

  const handleSelectAll = () => {
    if (selectedStores.length === stores.length) {
      setSelectedStores([]);
    } else {
      setSelectedStores(stores.map(store => store.id));
    }
  };

  const handleDuplicateStore = (store: Store) => whenVerified(() => {
    setStoreToDuplicate(store);
    setCopySalesHistory(false);
    setShowDuplicateModal(true);
  });

  const closeDuplicateModal = () => {
    if (duplicating) return;
    setShowDuplicateModal(false);
    setStoreToDuplicate(null);
    setCopySalesHistory(false);
  };

  const duplicateStore = async () => {
    if (!user || !storeToDuplicate) return;

    setDuplicating(true);
    try {
      const sourceStoreRef = doc(db, 'users', user.uid, 'stores', storeToDuplicate.id);
      const productsRef = collection(db, 'users', user.uid, 'stores', storeToDuplicate.id, 'products');
      const [storeSnap, productsSnapshot, salesSnapshot] = await Promise.all([
        getDoc(sourceStoreRef),
        getDocs(productsRef),
        copySalesHistory
          ? getDocs(collection(db, 'users', user.uid, 'stores', storeToDuplicate.id, 'sales'))
          : Promise.resolve(null),
      ]);

      const storeData = storeSnap.exists() ? storeSnap.data() : {};
      const newStoreRef = doc(collection(db, 'users', user.uid, 'stores'));
      const productIdMap = new Map<string, string>();

      const writes: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];

      productsSnapshot.forEach((productDoc) => {
        const productData = productDoc.data();
        const newProductRef = doc(collection(db, 'users', user.uid, 'stores', newStoreRef.id, 'products'));
        productIdMap.set(productDoc.id, newProductRef.id);
        writes.push({
          ref: newProductRef,
          data: {
            ...productData,
            soldCount: copySalesHistory ? (productData.soldCount ?? 0) : 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      });

      const newStoreData: Record<string, unknown> = {
        // EET 2.0: kopie má EET vypnuté, bez certifikátu a evidenční jednotky (viz storeDuplicate.ts).
        ...duplicateStoreData(storeData),
        name: `${storeToDuplicate.name} 2`,
        type: storeData.type || storeToDuplicate.type || 'prodejna',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        isActive: true,
      };

      if (Array.isArray(storeData.pinnedProductIds)) {
        newStoreData.pinnedProductIds = storeData.pinnedProductIds
          .map((id: string) => productIdMap.get(id))
          .filter((id): id is string => Boolean(id));
      }

      writes.unshift({
        ref: newStoreRef,
        data: newStoreData,
      });

      // Nová id dokladů předem, aby šla přemapovat vazba storno ↔ původní doklad.
      const saleIdMap = new Map<string, string>();
      const newSaleRefs = new Map<string, ReturnType<typeof doc>>();
      salesSnapshot?.forEach((saleDoc) => {
        const newSaleRef = doc(collection(db, 'users', user.uid, 'stores', newStoreRef.id, 'sales'));
        saleIdMap.set(saleDoc.id, newSaleRef.id);
        newSaleRefs.set(saleDoc.id, newSaleRef);
      });

      salesSnapshot?.forEach((saleDoc) => {
        writes.push({
          ref: newSaleRefs.get(saleDoc.id)!,
          // EET 2.0: kopie dokladu bez receiptNo / eet / pendingNumber (neodešle se podruhé).
          data: duplicateSaleData(saleDoc.data(), {
            sourceStoreId: storeToDuplicate.id,
            sourceSaleId: saleDoc.id,
            newStoreId: newStoreRef.id,
            userId: user.uid,
            productIdMap,
            saleIdMap,
          }),
        });
      });

      const chunkSize = 450;
      for (let i = 0; i < writes.length; i += chunkSize) {
        const batch = writeBatch(db);
        for (const write of writes.slice(i, i + chunkSize)) {
          batch.set(write.ref, write.data);
        }
        await batch.commit();
      }

      setShowDuplicateModal(false);
      setStoreToDuplicate(null);
      setCopySalesHistory(false);
    } catch (error) {
      console.error('Error duplicating store:', error);
      alert('Chyba při duplikaci prodejny. Zkuste to znovu.');
    } finally {
      setDuplicating(false);
    }
  };

  if (loading || (stores.length === 0 && !profileReady && !profileTimeout && !openingFirst)) {
    return <DashboardSkeleton />;
  }

  const showFirstStore =
    openingFirst || (stores.length === 0 && profileReady && !!user && !hasSeenOnboarding(user));

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-white dark:bg-gray-800 shadow-sm border-b border-gray-200 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-14 sm:h-16">
            <div className="flex items-center">
              <StoreIcon className="h-6 w-6 sm:h-8 sm:w-8 text-brand-600 mr-2 sm:mr-3" />
              <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">
                Účtárna
              </h1>
            </div>

            <div className="flex items-center space-x-2 sm:space-x-4">
              <div ref={userMenuContainerRef} className="relative">
                <button
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  aria-label="Účet a nastavení"
                  aria-expanded={showUserMenu}
                  className="w-10 h-10 sm:w-11 sm:h-11 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center"
                >
                  <User className="h-5 w-5 sm:h-6 sm:w-6 text-gray-600 dark:text-gray-300" />
                </button>
                {showUserMenu && (
                  <UserMenu
                    onClose={() => setShowUserMenu(false)}
                    onSwitch={setSwitchEmail}
                    onOpenSettings={() => setShowUserSettings(true)}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8">
        <div className="mb-8">
          {!showFirstStore && (
          <div className="flex justify-between items-end mb-6 gap-3">
            <div className="min-w-0">
              <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white">
                Moje prodejny
              </h2>
              {stores.length > 0 && (
                <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">
                  {stores.length === 1 ? '1 prodejna' : stores.length < 5 ? `${stores.length} prodejny` : `${stores.length} prodejen`}
                </p>
              )}
            </div>
            {stores.length > 0 && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => whenVerified(() => setShowAddStore(true))}
                  className="h-10 px-3 sm:px-4 rounded-lg bg-brand-600 text-white hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 transition-colors flex items-center gap-2 text-sm font-medium"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Nová prodejna</span>
                  <span className="sm:hidden">Nová</span>
                </button>
                <div className="relative">
                  <button
                    onClick={() => setShowMenu(!showMenu)}
                    ref={menuButtonRef}
                    aria-label="Další akce"
                    aria-haspopup="menu"
                    aria-expanded={showMenu}
                    className="w-10 h-10 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors flex items-center justify-center text-gray-600 dark:text-gray-300"
                  >
                    <MoreHorizontal className="h-5 w-5" />
                  </button>
                  {showMenu && (
                    <div
                      ref={menuDropdownRef}
                      role="menu"
                      className="absolute top-12 right-0 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-xl shadow-xl z-50 min-w-52 p-1.5"
                    >
                      <button
                        role="menuitem"
                        onClick={() => {
                          setShowDeleteModal(true);
                          setShowMenu(false);
                        }}
                        className="w-full px-3 py-2.5 rounded-lg text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors flex items-center gap-3 text-sm font-medium"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                        Odstranit prodejny…
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          )}

          {showFirstStore ? (
            <FirstStore busy={openingFirst} onCreate={(name, type, withTour) => whenVerified(() => openFirstStore(name, type, withTour))} />
          ) : stores.length === 0 ? (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-center py-12"
            >
              <div className="w-16 h-16 rounded-2xl bg-brand-50 dark:bg-brand-900/20 flex items-center justify-center mx-auto mb-4">
                <StoreIcon className="h-8 w-8 text-brand-600 dark:text-brand-400" />
              </div>
              <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
                Zatím nemáte žádné prodejny
              </h3>
              <p className="text-gray-600 dark:text-gray-400 mb-6">
                Vytvořte svou první prodejnu a začněte prodávat
              </p>
              <button
                onClick={() => whenVerified(() => setShowAddStore(true))}
                className="inline-flex items-center gap-2 bg-brand-600 text-white px-5 py-3 rounded-lg font-medium hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 transition-colors"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Vytvořit první prodejnu
              </button>
            </motion.div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <AnimatePresence>
                {stores.map((store, index) => (
                  <motion.div
                    key={store.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(index, 8) * 0.04, duration: 0.2 }}
                    exit={{ opacity: 0 }}
                  >
                    <StoreCard store={store} onDuplicate={handleDuplicateStore} />
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>
      </main>

      <LegalFooter className="px-4 pb-8 pt-2" />
      <TermsGate />
      {switchEmail !== null && (
        <div role="dialog" aria-label="Přepnout účet" className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4">
          <div className="mx-auto max-w-md py-6">
            <button className="mb-3 text-white" onClick={() => setSwitchEmail(null)}>← Zpět k provozovnám</button>
            <LoginForm switchEmail={switchEmail} onSuccess={() => setSwitchEmail(null)} />
          </div>
        </div>
      )}
      {afterVerify && <VerifyEmail onClose={() => setAfterVerify(null)} onVerified={() => { setAfterVerify(null); afterVerify(); }} />}

      {/* Add Store Modal */}
      <AnimatePresence>
        {showAddStore && (
          <AddStoreModal
            onClose={() => setShowAddStore(false)}
            onAdd={handleAddStore}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showUserSettings && (
          <UserSettingsModal
            onClose={() => setShowUserSettings(false)}
            onReplayTour={
              stores.length > 0
                ? () => {
                    startTour(stores[0].id);
                    router.push(`/store/${stores[0].id}`);
                  }
                : undefined
            }
          />
        )}
      </AnimatePresence>

      {/* Delete Stores Modal */}
      <AnimatePresence>
        {showDeleteModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white dark:bg-gray-800 rounded-xl shadow-xl p-6 max-w-2xl w-full mx-4 max-h-[80vh] overflow-hidden flex flex-col"
            >
              <div className="flex items-center mb-4">
                <div className="w-12 h-12 bg-red-100 dark:bg-red-900/20 rounded-full flex items-center justify-center mr-4">
                  <Trash2 className="h-6 w-6 text-red-600 dark:text-red-400" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  Odstranit prodejny
                </h3>
              </div>
              
              <div className="flex items-center justify-between mb-4">
                <p className="text-gray-600 dark:text-gray-400">
                  Odstraněné prodejny zmizí z přehledu.
                </p>
                <button
                  onClick={handleSelectAll}
                  className="text-sm text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 font-medium"
                >
                  {selectedStores.length === stores.length ? 'Odznačit vše' : 'Označit vše'}
                </button>
              </div>
              
              <div className="flex-1 overflow-y-auto mb-6">
                <div className="space-y-3">
                  {stores.map((store) => (
                    <div
                      key={store.id}
                      className={`p-4 rounded-lg border-2 cursor-pointer transition-all ${
                        selectedStores.includes(store.id)
                          ? 'border-red-500 bg-red-50 dark:bg-red-900/20'
                          : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                      }`}
                      onClick={() => handleStoreSelect(store.id)}
                    >
                      <div className="flex items-center">
                        <div className={`w-5 h-5 rounded border-2 mr-3 flex items-center justify-center ${
                          selectedStores.includes(store.id)
                            ? 'border-red-500 bg-red-500'
                            : 'border-gray-300 dark:border-gray-600'
                        }`}>
                          {selectedStores.includes(store.id) && (
                            <Check className="w-3.5 h-3.5 text-white" strokeWidth={3} />
                          )}
                        </div>
                        <div className="flex-1">
                          <h4 className="font-medium text-gray-900 dark:text-white">
                            {store.name}
                          </h4>
                          <p className="text-sm text-gray-500 dark:text-gray-400">
                            Založeno {new Intl.DateTimeFormat('cs-CZ', {
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                            }).format(store.createdAt)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              
              <div className="flex space-x-3">
                <button
                  onClick={() => {
                    setShowDeleteModal(false);
                    setSelectedStores([]);
                  }}
                  disabled={deleting}
                  className="flex-1 px-4 py-2 text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors disabled:opacity-50"
                >
                  Zrušit
                </button>
                <button
                  onClick={handleDeleteSelectedStores}
                  disabled={deleting || selectedStores.length === 0}
                  className="flex-1 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors disabled:opacity-50 flex items-center justify-center"
                >
                  {deleting ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                      Odstraňuji…
                    </>
                  ) : (
                    `Odstranit (${selectedStores.length})`
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Duplicate Store Modal */}
      <AnimatePresence>
        {showDuplicateModal && storeToDuplicate && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white dark:bg-gray-800 rounded-xl shadow-xl p-6 max-w-md w-full mx-4"
            >
              <div className="flex items-center mb-4">
                <div className="w-12 h-12 bg-brand-100 dark:bg-brand-900/20 rounded-full flex items-center justify-center mr-4">
                  <Copy className="h-6 w-6 text-brand-600 dark:text-brand-400" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  Duplikovat prodejnu
                </h3>
              </div>
              
              <div className="mb-6">
                <p className="text-gray-600 dark:text-gray-400 mb-4">
                  Chcete duplikovat prodejnu <strong>„{storeToDuplicate.name}“</strong>?
                </p>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                  Nová prodejna <strong>„{storeToDuplicate.name} 2“</strong> vždy dostane název, nastavení, produkty a ceny.
                </p>
                <div className="flex items-center justify-between gap-4 p-4 bg-gray-50 dark:bg-gray-700 rounded-lg">
                  <div>
                    <div className="text-sm font-medium text-gray-900 dark:text-white mb-1">
                      Kopírovat historii prodejů a tržby
                    </div>
                    <div className="text-xs text-gray-600 dark:text-gray-400">
                      {copySalesHistory
                        ? 'Doklady, tržby a počty prodaných kusů se přenesou.'
                        : 'Historie zůstane prázdná, počty prodaných kusů začnou od nuly.'}
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={copySalesHistory}
                      onChange={(e) => setCopySalesHistory(e.target.checked)}
                      disabled={duplicating}
                      aria-label="Kopírovat historii prodejů a tržby"
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-gray-200 dark:bg-gray-600 rounded-full peer peer-checked:bg-brand-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-brand-500 peer-focus:ring-offset-2 peer-focus:ring-offset-white dark:peer-focus:ring-offset-gray-800 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-full peer-disabled:opacity-50"></div>
                  </label>
                </div>
              </div>
              
              <div className="flex space-x-3">
                <button
                  onClick={closeDuplicateModal}
                  disabled={duplicating}
                  className="flex-1 px-4 py-2 text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors disabled:opacity-50"
                >
                  Zrušit
                </button>
                <button
                  onClick={duplicateStore}
                  disabled={duplicating}
                  className="flex-1 px-4 py-2 bg-brand-600 text-white rounded-lg hover:bg-brand-700 transition-colors disabled:opacity-50 flex items-center justify-center"
                >
                  {duplicating ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                      Duplikuji…
                    </>
                  ) : (
                    'Duplikovat'
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
