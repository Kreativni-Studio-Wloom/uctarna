import { useCallback } from 'react';
import { auth } from '@/lib/firebase';
import { useStoreAccess } from '@/contexts/StoreContext';

export function useRestaurantRequest() {
  const { ownerUid, storeId } = useStoreAccess()!;
  return useCallback(
    async (action: string, data: object = {}) => {
      if (!navigator.onLine) throw Error('Bez připojení · Zkontrolujte síť.');
      if (!auth.currentUser) throw Error('Přihlaste se znovu.');
      const res = await fetch('/api/restaurant', {
        signal: AbortSignal.timeout(20000),
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + (await auth.currentUser?.getIdToken()),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ storeId, ownerUid, key: crypto.randomUUID(), action, ...data }),
      });
      const result = await res.json();
      if (!res.ok) throw Error(result.error || 'Spojení selhalo.');
      return result;
    },
    [ownerUid, storeId],
  );
}
