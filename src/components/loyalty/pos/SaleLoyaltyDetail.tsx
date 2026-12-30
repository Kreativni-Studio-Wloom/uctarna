'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { UserRound } from 'lucide-react';
import type { Sale, Store } from '@/types';
import { toDateLoose } from '@/lib/eetUi';
import { formatBalance } from '@/lib/loyalty/units';
import { posCall } from './api';

const CustomerSheet = dynamic(() => import('./Sheet').then((m) => m.CustomerSheet), { ssr: false });
const row = 'flex justify-between gap-3 text-sm';

/** Věrnostní karta v detailu dokladu a dodatečné přiřazení, když ji zákazník zapomněl ukázat. */
export function SaleLoyaltyDetail({ storeId, link, sale }: { storeId: string; link: Store['loyalty']; sale: Sale }) {
  const [open, setOpen] = useState(false);
  const [late, setLate] = useState<{ earned?: number; balance?: number } | null>(null);
  const l = sale.loyalty;
  if (l) {
    return (
      <div className="space-y-1.5 border-t border-gray-200 pt-4 dark:border-gray-700">
        <p className={row}><span className="text-gray-600 dark:text-gray-400">Věrnostní karta:</span><span className="truncate font-medium text-gray-900 dark:text-white">{l.label}{l.number ? ` · …${l.number.slice(-4)}` : ''}</span></p>
        {l.earned !== 0 && <p className={row}><span className="text-gray-600 dark:text-gray-400">{l.earned > 0 ? 'Připsáno:' : 'Odečteno:'}</span><span className="text-gray-900 dark:text-white">{formatBalance(Math.abs(l.earned), l.unit)}</span></p>}
        {l.spent !== 0 && <p className={row}><span className="text-gray-600 dark:text-gray-400">{l.spent > 0 ? 'Uplatněno:' : 'Vráceno:'}</span><span className="text-gray-900 dark:text-white">{formatBalance(Math.abs(l.spent), l.unit)}</span></p>}
        {!l.settledAt && !sale.stornoOf && !sale.isTest && <p className="text-xs text-gray-600 dark:text-gray-400">Čeká na připsání. Proběhne samo, jakmile bude spojení.</p>}
        {sale.storno && <p className="text-xs text-gray-600 dark:text-gray-400">Stornem se body, pořadí nákupu i uplatněné odměny vrátily.</p>}
      </div>
    );
  }
  if (late) return <p role="status" className="border-t border-gray-200 pt-4 text-sm text-emerald-700 dark:border-gray-700 dark:text-emerald-400">Nákup je započítaný na kartu zákazníka.</p>;
  const at = toDateLoose(sale.createdAt)?.getTime() ?? NaN;
  const canAttach = !!link?.enabled && link.lateAttachHours > 0 && !sale.isTest && !sale.returnedUnits && !sale.isRefund && !sale.stornoOf && !sale.storno && sale.totalAmount >= 0 && Date.now() - at < link.lateAttachHours * 3_600_000;
  if (!canAttach) return null;
  return (
    <div className="border-t border-gray-200 pt-4 dark:border-gray-700">
      <button type="button" onClick={() => setOpen(true)} className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"><UserRound className="h-4 w-4" />Započítat na věrnostní kartu</button>
      <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">Zákazník kartu zapomněl? Body a pořadí nákupu se dopočítají, slevu zpětně dát nejde.</p>
      {open && <CustomerSheet storeId={storeId} title="Komu nákup započítat?" onClose={() => setOpen(false)} onPick={async (cardId, pin) => setLate(await posCall(storeId, 'late', { saleId: sale.id, cardId, ...(pin ? { pin } : {}) }))} />}
    </div>
  );
}
