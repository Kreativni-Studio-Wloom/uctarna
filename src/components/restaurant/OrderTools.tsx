'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Calculator,
  Clock,
  LayoutGrid,
  Menu,
  Percent,
  Pin,
  RotateCcw,
  ScanBarcode,
  X,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useStore, useStoreAccess } from '@/contexts/StoreContext';
import { db } from '@/lib/firebase';
import type { MenuItem } from '@/lib/restaurant/model';
import { loadBarcodeScanner } from '@/components/pos/scanner/lazy';
import { unlockScanAudio } from '@/components/pos/scanner/feedback';

const button =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:hover:bg-gray-700';
const option =
  'flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-700';
export type OrderDialog = 'menu' | 'pins' | 'discount' | 'scanner' | 'return';

export function OrderTools({
  keypad,
  switchMode,
  dialog,
  open,
  postpone,
  discounted,
  returning,
  items,
}: {
  keypad: boolean;
  switchMode: (keypad: boolean) => void;
  dialog?: OrderDialog;
  open: (dialog?: OrderDialog) => void;
  postpone?: () => void;
  discounted: boolean;
  returning: boolean;
  items: MenuItem[];
}) {
  const { permissions: p } = useStoreAccess()!;
  const dropdown = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (dialog !== 'menu') return;
    const dismiss = (e: PointerEvent) => {
      if (!dropdown.current?.contains(e.target as Node)) open();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') open();
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [dialog, open]);
  const canDiscount = p.posDiscount && !returning;
  const canReturn = p.posSell && p.posRefund;
  const scan = () => {
    unlockScanAudio();
    open('scanner');
  };
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-1 sm:ml-auto sm:w-auto sm:gap-2">
      {p.posSell && (
        <div
          role="group"
          aria-label="Režim prodeje"
          className="flex rounded-xl border border-gray-200 bg-gray-100 p-1 dark:border-gray-700 dark:bg-gray-800"
        >
          {(['Produkty', 'Klávesnice'] as const).map((text, index) => {
            const Icon = index ? Calculator : LayoutGrid;
            const active = keypad === !!index;
            return (
              <button
                key={text}
                aria-pressed={active}
                onClick={() => switchMode(!!index)}
                className={
                  'flex min-h-8 items-center gap-1.5 rounded-lg px-1.5 text-xs font-medium sm:px-2.5 sm:text-sm ' +
                  (active
                    ? 'bg-white text-brand-700 shadow-sm dark:bg-gray-700 dark:text-brand-300'
                    : 'text-gray-600 dark:text-gray-300')
                }
              >
                <Icon size={16} />
                {text}
              </button>
            );
          })}
        </div>
      )}
      <button
        className={button}
        aria-label="Skenovat"
        title="Skenovat čárové kódy"
        onPointerEnter={() => void loadBarcodeScanner()}
        onClick={scan}
      >
        <ScanBarcode size={17} />
        <span className="hidden sm:inline">Skenovat</span>
      </button>
      {canDiscount && (
        <button
          className={button}
          aria-label={discounted ? 'Upravit slevu' : 'Přidat slevu'}
          onClick={() => open('discount')}
        >
          <Percent size={16} />
          <span className="hidden sm:inline">{discounted ? 'Upravit slevu' : 'Přidat slevu'}</span>
        </button>
      )}
      <div className="relative ml-auto" ref={dropdown}>
        <button
          className={button}
          aria-label="Menu"
          aria-expanded={dialog === 'menu'}
          data-tour="pos-menu"
          onClick={() => open(dialog === 'menu' ? undefined : 'menu')}
        >
          <Menu size={17} />
          <span className="hidden sm:inline">Menu</span>
        </button>
        {dialog === 'menu' && (
          <div className="absolute right-0 top-full z-40 mt-2 w-56 rounded-xl border border-gray-200 bg-white p-2 shadow-xl dark:border-gray-700 dark:bg-gray-800">
            <button className={option} onClick={scan}>
              <ScanBarcode size={17} />
              Skenovat
            </button>
            {p.catalogManage && (
              <button className={option} onClick={() => open('pins')}>
                <Pin size={17} />
                Připnuté položky
              </button>
            )}
            {canDiscount && (
              <button className={option} onClick={() => open('discount')}>
                <Percent size={17} />
                Sleva
              </button>
            )}
            {canReturn && (
              <button className={option} onClick={() => open('return')}>
                <RotateCcw size={17} />
                Vratka
              </button>
            )}
            {postpone && (
              <button
                className={option}
                onClick={() => {
                  open();
                  postpone();
                }}
              >
                <Clock size={17} />
                Odložit nákup
              </button>
            )}
          </div>
        )}
      </div>
      {dialog === 'pins' && p.catalogManage && <Pins items={items} close={() => open()} />}
    </div>
  );
}

function Pins({ items, close }: { items: MenuItem[]; close: () => void }) {
  const store = useStore()!;
  const { ownerUid } = useStoreAccess()!;
  const pinned = store.pinnedProductIds ?? [];
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, search] = useState('');
  const [error, fail] = useState(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const save = async (ids: string[]) => {
    fail(false);
    try {
      await updateDoc(doc(db, 'users', ownerUid, 'stores', store.id), {
        pinnedProductIds: ids,
        updatedAt: serverTimestamp(),
      });
    } catch {
      fail(true);
    }
  };
  const move = (index: number, step: number) => {
    const next = [...pinned];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    void save(next);
  };
  const rank = (id: string) => (pinned.includes(id) ? pinned.indexOf(id) : pinned.length);
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      className="!m-auto w-[min(94vw,480px)] rounded-2xl bg-white p-4 text-gray-900 shadow-xl backdrop:bg-black/50 dark:bg-gray-900 dark:text-gray-100"
    >
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">Připnuté položky</h3>
        <button className={button} onClick={close} aria-label="Zavřít">
          <X size={17} />
        </button>
      </div>
      <input
        type="search"
        aria-label="Hledat položku"
        placeholder="Hledat položku"
        className={button + ' mb-2 w-full'}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {error && <p role="alert">Změnu se nepodařilo uložit.</p>}
      <div className="max-h-[55dvh] overflow-auto">
        {items
          .filter((m) => m.name.toLowerCase().includes(query.toLowerCase()))
          .sort((a, b) => rank(a.id) - rank(b.id))
          .map((m) => {
            const i = pinned.indexOf(m.id);
            return (
              <div key={m.id} className="flex items-center gap-1">
                <button
                  className={option}
                  aria-pressed={i >= 0}
                  onClick={() => save(i >= 0 ? pinned.filter((id) => id !== m.id) : [...pinned, m.id])}
                >
                  <Pin size={16} className={i >= 0 ? 'fill-brand-500 text-brand-500' : 'text-gray-400'} />
                  {m.name}
                </button>
                {i >= 0 && (
                  <>
                    <button
                      className={button}
                      disabled={!i}
                      aria-label={'Posunout nahoru ' + m.name}
                      onClick={() => move(i, -1)}
                    >
                      <ChevronUp size={15} />
                    </button>
                    <button
                      className={button}
                      disabled={i === pinned.length - 1}
                      aria-label={'Posunout dolů ' + m.name}
                      onClick={() => move(i, 1)}
                    >
                      <ChevronDown size={15} />
                    </button>
                  </>
                )}
              </div>
            );
          })}
      </div>
    </dialog>
  );
}
