'use client';

import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useStorePermission } from '@/contexts/StoreContext';
import { fetchRedactedEetQueue, onStoreSalesChanged } from '@/lib/employees/storeDataClient';
import type { EetSaleLike } from '@/lib/eetUi';

export type EetQueueSale = EetSaleLike & { id: string };

/**
 * Neodeslané doklady prodejny (pending / queued / failed_permanent).
 * Majitel a oprávnění s `reportsProfit` čtou živě přes onSnapshot; zaměstnanci bez `reportsProfit`
 * čtou redigovaný endpoint `/api/employees/store-data/sales?mode=eetQueue`.
 */
export function useEetQueue<T extends EetSaleLike = EetSaleLike>(uid: string | undefined, storeId: string, enabled: boolean): (T & { id: string })[] {
  const canSeeProfit = useStorePermission('reportsProfit');
  const [sales, setSales] = useState<(T & { id: string })[]>([]);
  useEffect(() => {
    if (!enabled || !uid || !storeId) {
      setSales([]);
      return;
    }
    if (!canSeeProfit) {
      let active = true;
      const load = async () => {
        try {
          const list = await fetchRedactedEetQueue(storeId, uid);
          if (active) setSales(list as unknown as (T & { id: string })[]);
        } catch (e) {
          console.warn('EET fronta (redigované API):', e);
        }
      };
      void load();
      const unsubEvent = onStoreSalesChanged(storeId, () => void load());
      const onVisible = () => {
        if (document.visibilityState === 'visible') void load();
      };
      const onOnline = () => void load();
      const timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') void load();
      }, 30_000);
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

    const q = query(
      collection(db, 'users', uid, 'stores', storeId, 'sales'),
      where('eet.status', 'in', ['pending', 'queued', 'failed_permanent']),
      limit(200)
    );
    return onSnapshot(
      q,
      (snap) => setSales(snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }))),
      (e) => console.warn('EET fronta (posluchač):', e)
    );
  }, [uid, storeId, enabled, canSeeProfit]);
  return sales;
}

/** Překreslení jednou za minutu (stáří dokladů ve frontě). Bez EET (`active` = false) neběží. */
export function useMinuteTick(active = true): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}
