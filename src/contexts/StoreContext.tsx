'use client';

import React, { createContext, useContext } from 'react';
import { Store } from '@/types';
import { useAuth } from '@/contexts/AuthContext';
import { ALL_PERMISSIONS_TRUE, type StorePermissionKey } from '@/lib/employees/permissions';
import type { StoreAccessInfo } from '@/lib/employees/types';

const StoreContext = createContext<Store | null>(null);
const StoreAccessContext = createContext<StoreAccessInfo | null>(null);

export function StoreProvider({
  store,
  access,
  children,
}: {
  store: Store;
  access?: StoreAccessInfo | null;
  children: React.ReactNode;
}) {
  return (
    <StoreContext.Provider value={store}>
      <StoreAccessContext.Provider value={access ?? null}>
        {children}
      </StoreAccessContext.Provider>
    </StoreContext.Provider>
  );
}

export function useStore() {
  return useContext(StoreContext);
}

export function useStoreAccess(): StoreAccessInfo | null {
  return useContext(StoreAccessContext);
}

/** UID vlastníka aktuálně otevřené prodejny (u zaměstnance je jiný než `user.uid`). */
export function useStoreOwnerUid(): string | undefined {
  const access = useContext(StoreAccessContext);
  const { user } = useAuth();
  return access?.ownerUid ?? user?.uid;
}

/** Kontrola konkrétního oprávnění v aktuálně otevřené prodejně (majitel má vždy vše). */
export function useStorePermission(perm: StorePermissionKey): boolean {
  const access = useContext(StoreAccessContext);
  if (!access) return true;
  if (access.isOwner) return true;
  return access.permissions[perm] === true;
}

export function useIsStoreOwner(): boolean {
  const access = useContext(StoreAccessContext);
  return access ? access.isOwner : true;
}

export function ownerAccessFallback(ownerUid: string, storeId: string): StoreAccessInfo {
  return {
    ownerUid,
    storeId,
    isOwner: true,
    role: 'owner',
    permissions: { ...ALL_PERMISSIONS_TRUE },
  };
}
