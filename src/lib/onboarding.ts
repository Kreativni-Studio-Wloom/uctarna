import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { User } from '@/types';

/*
 * Průvodce pokladnou pro nové účty.
 * - „Viděl průvodce“ se ukládá k účtu hned při spuštění (`users/{uid}.onboarding`), takže se
 *   sám nikdy neukáže podruhé – ani u další prodejny, ani na jiném zařízení.
 * - Rozjetý průvodce žije jen v sessionStorage: přežije obnovení stránky, ne zavření panelu.
 */

const RUN_KEY = 'uctarna_pruvodce';
const SEEN_KEY = 'uctarna_pruvodce_videno';
export const TOUR_EVENT = 'uctarna:pruvodce';

export interface TourRun {
  storeId: string;
  /** ID kroku; neznámé ID = začíná se od začátku. */
  step: string;
  /** Uživatel si zrovna něco zkouší, místo průvodce je vidět jen tlačítko „Pokračovat“. */
  paused: boolean;
}

export function parseTourRun(raw: string | null, storeId: string): TourRun | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<TourRun> | null;
    if (!v || v.storeId !== storeId || typeof v.step !== 'string') return null;
    return { storeId, step: v.step, paused: v.paused === true };
  } catch {
    return null;
  }
}

export function readTourRun(storeId: string): TourRun | null {
  try {
    return parseTourRun(sessionStorage.getItem(RUN_KEY), storeId);
  } catch {
    return null;
  }
}

export function saveTourRun(run: TourRun | null): void {
  try {
    if (run) sessionStorage.setItem(RUN_KEY, JSON.stringify(run));
    else sessionStorage.removeItem(RUN_KEY);
  } catch {
    // Bez úložiště průvodce jen nepřežije obnovení stránky.
  }
}

/** Spustí průvodce od začátku. Otevřená prodejna zareaguje hned, jinak se spustí po jejím otevření. */
export function startTour(storeId: string): void {
  saveTourRun({ storeId, step: '', paused: false });
  window.dispatchEvent(new CustomEvent(TOUR_EVENT));
}

export function hasSeenOnboarding(user: Pick<User, 'uid' | 'onboarding'>): boolean {
  if (user.onboarding) return true;
  try {
    return localStorage.getItem(`${SEEN_KEY}:${user.uid}`) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingSeen(uid: string): void {
  try {
    localStorage.setItem(`${SEEN_KEY}:${uid}`, '1');
  } catch {
    // Platí zápis k účtu níže.
  }
  // updateDoc, ne setDoc: nesmí založit neúplný profil dřív než AuthContext.
  updateDoc(doc(db, 'users', uid), { onboarding: { seenAt: serverTimestamp() } }).catch((e) =>
    console.error('Průvodce: uložení k účtu se nepodařilo', e)
  );
}
