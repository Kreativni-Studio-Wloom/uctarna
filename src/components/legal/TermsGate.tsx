'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { isValidIco, LEGAL_LINKS, TERMS_VERSION } from '@/lib/legal';
import { getPendingConsent, submitConsent } from '@/lib/consentClient';
import { UserSettingsModal } from '@/components/dashboard/UserSettingsModal';
import { ShieldCheck, Building2 } from 'lucide-react';

type GateState =
  | { kind: 'loading' }
  | { kind: 'ok' }
  | { kind: 'required'; previousVersion: string | null; ico: string };

/**
 * Modal pro uživatele bez souhlasu s aktuální verzí podmínek (stávající účty, nová verze).
 * Blokuje jen podle odpovědi serveru – offline (data z cache) pokladnu nikdy nezablokuje.
 */
export function TermsGate({ disabled = false }: { disabled?: boolean } = {}) {
  const { user, signOutUser } = useAuth();
  const uid = user?.uid;
  const [settings, setSettings] = useState(false);
  const [state, setState] = useState<GateState>({ kind: 'loading' });
  const [ico, setIco] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!uid || disabled) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const subscribe = () => {
      unsubscribe = onSnapshot(
        doc(db, 'legalConsents', uid),
        { includeMetadataChanges: true },
        (snap) => {
          const data = snap.data() as { termsVersion?: string; ico?: string } | undefined;
          if (data?.termsVersion === TERMS_VERSION) {
            setState({ kind: 'ok' });
            return;
          }
          if (snap.metadata.fromCache) return; // bez potvrzení ze serveru neblokovat
          setState({ kind: 'required', previousVersion: data?.termsVersion ?? null, ico: data?.ico ?? '' });
          setIco((prev) => prev || data?.ico || '');
        },
        (err) => {
          console.error('TermsGate:', err);
          setState({ kind: 'ok' });
        }
      );
    };

    // Po registraci nejdřív počkat na právě odesílaný souhlas.
    const pending = getPendingConsent();
    if (pending) void pending.finally(() => !cancelled && subscribe());
    else subscribe();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [uid, disabled]);

  if (disabled || state.kind !== 'required') return null;
  if (settings) return <UserSettingsModal onClose={() => setSettings(false)} />;

  const isUpdate = state.previousVersion !== null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const normalized = ico.replace(/\s/g, '');
    if (!isValidIco(normalized)) {
      setError('Zadejte platné IČO (8 číslic).');
      return;
    }
    if (!accepted) {
      setError('Pro pokračování potvrďte souhlas s podmínkami.');
      return;
    }
    setSaving(true);
    try {
      await submitConsent(normalized, 'update');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Souhlas se nepodařilo uložit.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="terms-gate-title">
      <form
        onSubmit={submit}
        className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-xl p-6 space-y-4"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-brand-100 dark:bg-brand-900/30 flex items-center justify-center shrink-0">
            <ShieldCheck className="h-5 w-5 text-brand-600 dark:text-brand-400" />
          </div>
          <h2 id="terms-gate-title" className="text-lg font-semibold text-gray-900 dark:text-white">
            {isUpdate ? 'Aktualizovali jsme podmínky' : 'Podmínky užívání Účtárny'}
          </h2>
        </div>

        <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
          {isUpdate
            ? `Podmínky ${TERMS_VERSION} nově upravují předplatné Účtárny (14 dní zdarma s kartou, poté 249 Kč měsíčně nebo 2 490 Kč ročně s automatickým obnovením a možností zrušení kdykoli před účtováním). Aktualizovali jsme i zásady ochrany osobních údajů.`
            : 'Účtárna má podmínky užívání a zpracovatelskou smlouvu. Služba je určena jen podnikatelům, proto prosíme o IČO a souhlas.'}{' '}
          Pokud nesouhlasíte, můžete se odhlásit nebo <button type="button" className="underline" onClick={() => setSettings(true)}>otevřít nastavení účtu pro export dat a smazání účtu</button>.
        </p>

        <div>
          <label htmlFor="terms-gate-ico" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            IČO
          </label>
          <div className="relative">
            <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 h-5 w-5" />
            <input
              id="terms-gate-ico"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              value={ico}
              onChange={(e) => setIco(e.target.value.replace(/[^\d\s]/g, ''))}
              required
              className="w-full pl-10 pr-4 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
              placeholder="12345678"
            />
          </div>
        </div>

        <label className="flex items-start gap-3 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
            required
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 dark:border-gray-600 text-brand-600 focus:ring-brand-500"
          />
          <span>
            Jsem podnikatel a souhlasím s{' '}
            <Link href={LEGAL_LINKS.terms} target="_blank" className="text-brand-600 dark:text-brand-400 underline underline-offset-2">
              Podmínkami užívání
            </Link>{' '}
            včetně{' '}
            <Link href={LEGAL_LINKS.dpa} target="_blank" className="text-brand-600 dark:text-brand-400 underline underline-offset-2">
              Zpracovatelské smlouvy
            </Link>
            .
          </span>
        </label>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Jak zpracováváme osobní údaje, popisují{' '}
          <Link href={LEGAL_LINKS.privacy} target="_blank" className="text-brand-600 dark:text-brand-400 underline underline-offset-2">
            Zásady ochrany osobních údajů
          </Link>
          .
        </p>

        {error && (
          <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-3 text-sm text-red-700 dark:text-red-400">
            {error}
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row gap-2">
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="flex-1 px-4 py-2.5 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600"
          >
            Odhlásit se
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-1 px-4 py-2.5 rounded-lg text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50"
          >
            {saving ? 'Ukládám…' : 'Souhlasím a pokračovat'}
          </button>
        </div>
      </form>
    </div>
  );
}
