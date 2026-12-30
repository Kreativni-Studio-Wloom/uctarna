'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Upload, Trash2, X, Plus } from 'lucide-react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { type Draft, emptyRow, limit, review } from '@/lib/productImport';
import { readProducts } from '@/lib/productFiles';
import { bulkCreateRedactedProducts } from '@/lib/employees/storeDataClient';
import type { Product } from '@/types';

interface Props {
  existing: Product[];
  uid: string;
  storeId: string;
  vat: boolean;
  /** Skryje nákupní ceny a uloží produkty přes redigovaný serverový endpoint (zaměstnanec bez `reportsProfit`). */
  showCost?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

async function extract(body: Blob, storeId: string, ownerUid: string): Promise<Draft[]> {
  if (body.size > 4000000) throw Error('Pro AI přepis rozdělte soubor na části do 4 MB.');
  const token = await auth.currentUser?.getIdToken();
  const response = await fetch('/api/products/extract', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'X-Store-Id': storeId,
      'X-Store-Owner': ownerUid,
    },
    body,
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result.products;
}

const field =
  'w-full min-w-0 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 p-2 text-base sm:text-sm';
const button =
  'inline-flex items-center justify-center gap-2 rounded-lg border dark:border-gray-600 px-3 py-2 text-sm font-medium cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700';
const labels = { name: 'Název', price: 'Cena (Kč)', cost: 'Náklady (Kč)', category: 'Kategorie', ean: 'EAN' };

export function BulkImportModal({ existing, uid, storeId, vat, showCost = true, onClose, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const [rows, setRows] = useState<(Draft & { skipped?: boolean })[]>([]);
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const visibleKeys = (Object.keys(labels) as (keyof typeof labels)[]).filter((k) => showCost || k !== 'cost');
  const checked = review(rows.filter((r) => !r.skipped), existing, vat);
  let selectedIndex = 0;
  const results = rows.map((row) => row.skipped ? undefined : checked[selectedIndex++]);
  const invalid = checked.filter((r) => r.error).length;

  async function load(input: HTMLInputElement) {
    const files = Array.from(input.files || []);
    input.value = '';
    const issues: string[] = [];
    const added: Draft[] = [];
    for (const file of files) {
      setBusy('Načítám ' + file.name + '…');
      try {
        const products = await readProducts(file, (blob) => extract(blob, storeId, uid));
        if (!products.length) throw Error('Žádné produkty k načtení.');
        if (rows.length + added.length + products.length > limit)
          throw Error('Najednou lze přidat až 500 produktů. Rozdělte import.');
        added.push(...(showCost ? products : products.map((p) => ({ ...p, cost: '' }))));
      } catch (e) {
        issues.push(file.name + ' – ' + (e instanceof Error ? e.message : 'Soubor nelze otevřít.'));
      }
    }
    setRows((prev) => [...prev, ...added]);
    setErrors(issues);
    setBusy('');
  }

  async function save() {
    if (busy || invalid || !checked.length) return;
    setBusy('Ukládám…');
    try {
      if (!showCost) {
        await bulkCreateRedactedProducts(
          storeId,
          uid,
          checked.map(({ product }) => ({
            name: product.name,
            price: product.price,
            ...(product.category ? { category: product.category } : {}),
            ...(product.ean ? { ean: product.ean } : {}),
            ...(product.vatRate !== undefined ? { vatRate: product.vatRate } : {}),
          }))
        );
        onSaved();
        return;
      }
      const batch = writeBatch(db);
      const products = collection(db, 'users', uid, 'stores', storeId, 'products');
      for (const { product } of checked) {
        batch.set(doc(products), {
          ...product,
          isPopular: false,
          soldCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      onSaved();
    } catch {
      setErrors(['Produkty se nepodařilo uložit. Zkontrolujte připojení a zkuste to znovu.']);
    } finally {
      setBusy('');
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Hromadný import"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className="fixed m-auto w-[96vw] max-w-5xl rounded-2xl bg-white text-gray-900 shadow-xl backdrop:bg-black/50 dark:bg-gray-900 dark:text-white"
    >
      <fieldset disabled={!!busy} className="flex max-h-[88dvh] min-w-0 flex-col">
        <header className="flex items-center justify-between border-b p-4 dark:border-gray-700">
          <h2 className="text-lg font-semibold">Hromadný import produktů</h2>
          <button onClick={onClose} aria-label="Zavřít">
            <X />
          </button>
        </header>
        <div className="overflow-auto p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <label className={button}>
              <Upload size={18} />
              Vybrat soubory
              <input type="file" multiple className="sr-only" onChange={(e) => load(e.currentTarget)} />
            </label>
            <label className={button}>
              <Camera size={18} />
              Vyfotit
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={(e) => load(e.currentTarget)}
              />
            </label>
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            CSV, Excel, ODS a jednoduché TXT se čtou v zařízení. Fotky a dokumenty posíláme na server.
            Je-li zapnutá AI (Anthropic), přečte i rukopis, PDF do 4 MB, DOCX a ODT.
            Bez AI vyfoťte tištěný ceník s názvem a cenou na každém řádku.
          </p>
          {errors.map((error, i) => (
            <p role="alert" key={i} className="text-red-600 dark:text-red-400 break-words">
              {error}
            </p>
          ))}
          {!!rows.length && (
            <>
              <h3 className="font-semibold">Náhled ({rows.length})</h3>
              <p className="text-sm">
                Odškrtnuté řádky se nepřidají. Zkontrolujte přepis a ceny{vat && ' včetně DPH'}.{showCost ? ' Prázdné náklady se uloží jako 0 Kč.' : ''}
              </p>
              {rows.map((row, i) => {
                const edit = (key: keyof typeof labels | 'vatRate', value: string) =>
                  setRows((prev) => prev.map((r, index) => (i === index ? { ...r, [key]: value } : r)));
                return (
                  <div key={i} className="border-t dark:border-gray-700 pt-3">
                    <label className="mb-2 inline-flex items-center gap-2 text-sm cursor-pointer">
                      <input type="checkbox" className="size-4 accent-brand-600"
                        checked={!row.skipped}
                        onChange={() => setRows((prev) => prev.map((r, n) =>
                          n === i ? { ...r, skipped: !r.skipped } : r))} />
                      Přidat řádek {i + 1}
                    </label>
                    <div className="grid grid-cols-2 sm:flex items-end gap-2">
                      {visibleKeys.map((key) => (
                        <label
                          key={key}
                          className={'text-xs min-w-0 ' + (key === 'name' ? 'col-span-2 flex-[2]' : 'flex-1')}
                        >
                          {labels[key]}
                          <input
                            className={field}
                            value={row[key]}
                            inputMode={key === 'price' || key === 'cost' ? 'decimal' : 'text'}
                            onChange={(e) => edit(key, e.target.value)}
                          />
                        </label>
                      ))}
                      {vat && (
                        <label className="text-xs">
                          DPH
                          <select
                            className={field}
                            value={row.vatRate}
                            onChange={(e) => edit('vatRate', e.target.value)}
                          >
                            <option value="">Výchozí</option>
                            {Array.from(new Set(['0', '12', '21', row.vatRate]))
                              .filter(Boolean)
                              .map((v) => (
                                <option key={v} value={v}>
                                  {v} %
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                      <button
                        className={button}
                        aria-label={'Odebrat řádek ' + (i + 1)}
                        onClick={() => setRows(rows.filter((_, n) => n !== i))}
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                    {results[i]?.error ? (
                      <p className="text-sm text-red-600 dark:text-red-400">{results[i]?.error}</p>
                    ) : (
                      !row.skipped && row.uncertain && (
                        <p className="text-sm text-amber-700 dark:text-amber-400">
                          Nejistý přepis, ověřte údaje.
                        </p>
                      )
                    )}
                  </div>
                );
              })}
              {rows.length < limit && (
                <button className={button} onClick={() => setRows([...rows, emptyRow])}>
                  <Plus size={16} />
                  Přidat řádek
                </button>
              )}
            </>
          )}
        </div>
        <footer className="flex items-center justify-between gap-2 border-t dark:border-gray-700 p-4">
          <span role="status" className="text-sm truncate">
            {busy || (invalid ? 'K opravě: ' + invalid : '')}
          </span>
          <button
            disabled={!!busy || !checked.length || !!invalid}
            onClick={save}
            className="shrink-0 rounded-lg bg-brand-600 px-4 py-3 text-white disabled:opacity-40"
          >
            Přidat do katalogu ({checked.length})
          </button>
        </footer>
      </fieldset>
    </dialog>
  );
}
