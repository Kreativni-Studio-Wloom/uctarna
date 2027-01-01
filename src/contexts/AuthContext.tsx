'use client';

import React, { createContext, useContext, useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { User as FirebaseUser, onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, setDoc, collection, query, where, onSnapshot, getDocs, getDocsFromCache } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { deviceAction } from '@/lib/accountDevicesClient';
import { mustVerifyEmail } from '@/lib/emailVerification';
import { User, UserSettings, Store } from '@/types';

import { ACCOUNT_KEY, LEGACY_KEY, loadStoredSessions, saveAccounts, type SwitchableAccount } from '@/lib/rememberedAccounts';

interface AuthContextType {
  user: User | null;
  firebaseUser: FirebaseUser | null;
  loading: boolean;
  /** Profil je načtený z databáze (do té doby je `user` jen náhradní z přihlášení). */
  profileReady: boolean;
  emailVerified: boolean;
  /** Nový účet bez potvrzeného e-mailu: do aplikace zatím nesmí. */
  verificationRequired: boolean;
  /** Po potvrzení kódem načte nový stav i token (pravidla databáze ho kontrolují). */
  refreshEmailVerified: () => Promise<void>;
  signOutUser: () => Promise<void>;
  rememberAccountSession: (email: string) => void;
  forgetAccountSession: (email: string) => void;
  switchableAccounts: SwitchableAccount[];
  updateUserSettings: (settings: Partial<UserSettings>) => Promise<void>;
  refreshUserStores: () => Promise<void>;
}

interface ExtendedUser extends User {
  stores?: Store[];
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

function buildFallbackUser(firebaseUser: FirebaseUser): ExtendedUser {
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email || '',
    displayName: firebaseUser.displayName || null,
    createdAt: new Date(),
    settings: {
      eurRate: 25.0,
      theme: 'auto',
    },
    stores: [],
  };
}

function mapStoreDocs(snapshot: { forEach: (fn: (doc: { id: string; data: () => Record<string, unknown> }) => void) => void }): Store[] {
  const stores: Store[] = [];
  snapshot.forEach((storeDoc) => {
    const data = storeDoc.data();
    stores.push({
      id: storeDoc.id,
      ...data,
      createdAt: (data.createdAt as { toDate?: () => Date })?.toDate?.() || new Date(),
      updatedAt: (data.updatedAt as { toDate?: () => Date })?.toDate?.() || new Date(),
    } as Store);
  });
  return stores;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<ExtendedUser | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileReady, setProfileReady] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [switchableAccounts, setSwitchableAccounts] = useState<SwitchableAccount[]>([]);
  const creatingUserRef = useRef(new Set<string>());

  const saveStoredSessions = (sessions: SwitchableAccount[]) => setSwitchableAccounts(saveAccounts(sessions));

  const touchStoredSession = (email: string, displayName: string | null) => {
    const sessions = loadStoredSessions();
    const idx = sessions.findIndex((entry) => entry.email === email.toLowerCase());
    if (idx < 0) return;
    sessions[idx] = {
      ...sessions[idx],
      displayName,
      lastUsedAt: Date.now(),
    };
    saveStoredSessions(sessions);
  };

  const rememberAccountSession = (email: string) => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;
    const sessions = loadStoredSessions();
    const existing = sessions.find((entry) => entry.email === normalizedEmail);
    const updated: SwitchableAccount = {
      email: normalizedEmail,
      displayName: existing?.displayName || null,
      lastUsedAt: Date.now(),
    };
    const next = [updated, ...sessions.filter((entry) => entry.email !== normalizedEmail)].slice(0, 10);
    saveStoredSessions(next);
  };

  const forgetAccountSession = (email: string) => {
    const normalizedEmail = email.trim().toLowerCase();
    saveStoredSessions(loadStoredSessions().filter((entry) => entry.email !== normalizedEmail));
  };

  const loadUserStores = async (userId: string): Promise<Store[]> => {
    if (!userId) return [];

    const storesQuery = query(
      collection(db, 'users', userId, 'stores'),
      where('isActive', '==', true)
    );

    try {
      const cachedSnapshot = await getDocsFromCache(storesQuery);
      if (!cachedSnapshot.empty) {
        return mapStoreDocs(cachedSnapshot);
      }
    } catch {
      // Cache miss — pokračuj na síť na pozadí.
    }

    try {
      const snapshot = await getDocs(storesQuery);
      return mapStoreDocs(snapshot);
    } catch (error: unknown) {
      console.error('Error loading user stores:', error);
      return [];
    }
  };

  const refreshUserStores = useCallback(async () => {
    if (!firebaseUser?.uid) return;

    try {
      const stores = await loadUserStores(firebaseUser.uid);
      setUser((prev) => (prev?.uid === firebaseUser.uid ? { ...prev, stores } : prev));
    } catch (error) {
      console.error('Error refreshing user stores:', error);
    }
  }, [firebaseUser]);

  const refreshEmailVerified = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return;
    await current.reload();
    await current.getIdToken(true);
    if (auth.currentUser === current) setEmailVerified(current.emailVerified);
  }, []);
  const verificationRequired = !!firebaseUser && mustVerifyEmail(emailVerified, firebaseUser.metadata.creationTime);

  // Pokladnu nesmí zablokovat výpadek pošty ani připojení. Po návratu online záznam opakujeme.
  useEffect(() => {
    if (!firebaseUser || verificationRequired) return;
    let cancelled = false;
    let retries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const record = async () => {
      if (cancelled || firebaseUser !== auth.currentUser) return;
      window.removeEventListener('online', record);
      try {
        await deviceAction(firebaseUser, 'record');
      } catch {
        if (cancelled) return;
        if (!navigator.onLine) window.addEventListener('online', record);
        else if (retries++ < 2) timer = setTimeout(record, 65_000 * retries);
      }
    };
    void record();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener('online', record);
    };
  }, [firebaseUser, verificationRequired, emailVerified]);

  const signOutUser = useCallback(async () => {
    try {
      await signOut(auth);
    } catch (error) {
      console.error('Error signing out:', error);
    }
  }, []);

  const updateUserSettings = useCallback(async (settings: Partial<UserSettings>) => {
    if (!user) return;

    try {
      const updatedUser = { ...user, settings: { ...user.settings, ...settings } };
      await setDoc(doc(db, 'users', user.uid), updatedUser);
      if (auth.currentUser?.uid === user.uid) setUser(updatedUser);
    } catch (error) {
      console.error('Error updating user settings:', error);
    }
  }, [user]);

  const value = useMemo<AuthContextType>(() => ({
    user,
    firebaseUser,
    loading,
    profileReady,
    emailVerified,
    verificationRequired,
    refreshEmailVerified,
    signOutUser,
    rememberAccountSession,
    forgetAccountSession,
    switchableAccounts,
    updateUserSettings,
    refreshUserStores,
  }), [
    user,
    firebaseUser,
    loading,
    profileReady,
    emailVerified,
    verificationRequired,
    refreshEmailVerified,
    signOutUser,
    switchableAccounts,
    updateUserSettings,
    refreshUserStores,
  ]);

  useEffect(() => {
    const sync = (event?: StorageEvent) => {
      if (!event?.key || event.key === ACCOUNT_KEY || event.key === LEGACY_KEY) {
        setSwitchableAccounts(loadStoredSessions(!!event));
      }
    };
    sync();
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  useEffect(() => {
    let unsubscribeUserDoc: (() => void) | undefined;

    const ensureUserDocument = async (firebaseUser: FirebaseUser) => {
      if (creatingUserRef.current.has(firebaseUser.uid)) return;
      creatingUserRef.current.add(firebaseUser.uid);
      try {
        const newUser = buildFallbackUser(firebaseUser);
        await setDoc(doc(db, 'users', firebaseUser.uid), newUser);
        if (auth.currentUser?.uid !== newUser.uid) return;
        setUser(newUser);
        touchStoredSession((firebaseUser.email || '').toLowerCase(), newUser.displayName || null);
      } catch (error) {
        console.error('Error creating user document:', error);
      } finally {
        creatingUserRef.current.delete(firebaseUser.uid);
      }
    };

    const unsubscribeAuth = onAuthStateChanged(auth, (nextFirebaseUser) => {
      if (window.location.hostname === 'app.uctarna.eu') {
        document.cookie = `uctarna_app=1; Domain=uctarna.eu; Path=/; Secure; SameSite=Lax; Max-Age=${nextFirebaseUser ? 31536000 : 0}`;
      }
      setFirebaseUser(nextFirebaseUser);
      setEmailVerified(!!nextFirebaseUser?.emailVerified);
      unsubscribeUserDoc?.();
      unsubscribeUserDoc = undefined;
      setProfileReady(false);

      if (!nextFirebaseUser?.uid) {
        setUser(null);
        setLoading(false);
        return;
      }

      const fallbackUser = buildFallbackUser(nextFirebaseUser);
      setUser(fallbackUser);
      setLoading(false);

      void nextFirebaseUser.getIdToken().catch(() => {});

      const userRef = doc(db, 'users', nextFirebaseUser.uid);
      unsubscribeUserDoc = onSnapshot(
        userRef,
        (snapshot) => {
          if (auth.currentUser?.uid !== nextFirebaseUser.uid) return;
          if (snapshot.exists()) {
            const userData = snapshot.data() as User;
            const email = nextFirebaseUser.email || '';
            setUser({ ...userData, uid: nextFirebaseUser.uid, email, stores: [] });
            if (email && email !== userData.email && !snapshot.metadata.fromCache) {
              if (userData.email) forgetAccountSession(userData.email);
              void setDoc(userRef, { email }, { merge: true }).catch(() => {});
            }
            setProfileReady(true);
            touchStoredSession((nextFirebaseUser.email || '').toLowerCase(), userData.displayName || null);
            return;
          }

          if (snapshot.metadata.fromCache) {
            return;
          }

          void ensureUserDocument(nextFirebaseUser);
        },
        (error) => {
          if (auth.currentUser?.uid !== nextFirebaseUser.uid) return;
          console.error('Error loading user profile:', error);
          setUser(fallbackUser);
          setLoading(false);
        }
      );
    });

    return () => {
      unsubscribeAuth();
      unsubscribeUserDoc?.();
    };
  }, []);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
