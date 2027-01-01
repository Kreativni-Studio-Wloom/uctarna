'use client';
import { useCallback, useEffect } from 'react';
import { EetQueueBanner } from '@/components/eet/EetQueueBanner';
import { useEetQueue, useMinuteTick } from '@/components/eet/useEetQueue';
import { retryMyEetQueue } from '@/lib/eetClient';

// The shared counter starts its own retry loop once it has been opened.
// Table service must also recover when nobody ever opens that counter.
export function RestaurantEetQueue({
  ownerUid,
  storeId,
  showQueue,
  autoRetry,
}: {
  ownerUid: string;
  storeId: string;
  showQueue: boolean;
  autoRetry: boolean;
}) {
  const sales = useEetQueue(ownerUid, storeId, showQueue);
  const now = useMinuteTick(showQueue);
  const retry = useCallback(async () => {
    if (document.visibilityState === 'hidden' || !navigator.onLine) return;
    try {
      await retryMyEetQueue(storeId, ownerUid);
    } catch {
      console.warn('Frontu EET restaurace se nepodařilo odeslat.');
    }
  }, [storeId, ownerUid]);
  useEffect(() => {
    if (!autoRetry) return;
    void retry();
    const timer = window.setInterval(retry, 120000);
    window.addEventListener('online', retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', retry);
    };
  }, [autoRetry, retry]);
  return showQueue ? <EetQueueBanner sales={sales} now={now} onRetry={retry} /> : null;
}
