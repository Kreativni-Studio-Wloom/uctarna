'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { readTourRun, saveTourRun, TOUR_EVENT, type TourRun } from '@/lib/onboarding';
import type { Store } from '@/types';
import type { TourSettingsTab, TourView } from './steps';

// Kód průvodce a jeho animace se stáhnou, až když opravdu běží.
const Tour = dynamic(() => import('./Tour'), { ssr: false });

export function TourHost({ store, onNavigate }: { store: Store; onNavigate: (view: TourView, tab?: TourSettingsTab) => void }) {
  const [run, setRun] = useState<TourRun | null>(null);

  useEffect(() => {
    const sync = () => setRun(readTourRun(store.id));
    sync();
    window.addEventListener(TOUR_EVENT, sync);
    return () => window.removeEventListener(TOUR_EVENT, sync);
  }, [store.id]);

  if (!run) return null;
  return (
    <Tour
      store={store}
      run={run}
      onNavigate={onNavigate}
      onRun={(next) => {
        saveTourRun(next);
        setRun(next);
      }}
    />
  );
}
