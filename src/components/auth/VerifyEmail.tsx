'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import './account.css';
import { createPortal } from 'react-dom';
import { sendEmailVerification } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { MailCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { authHeaders } from '@/lib/authHeaders';
import { billingPending, TRIAL_DAYS } from '@/lib/billingPlan';

async function post(body: object): Promise<{ verified: boolean; sent?: boolean; link?: boolean }> {
  let res: Response;
  try {
    res = await fetch('/api/account/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Nepodařilo se připojit. Zkontrolujte internet a zkuste to znovu.');
  }
  const data = (await res.json().catch(() => ({}))) as { verified?: boolean; sent?: boolean; error?: string; code?: string };
  if (!res.ok && data.code === 'mail_failed' && auth.currentUser) {
    auth.languageCode = 'cs';
    await sendEmailVerification(auth.currentUser);
    return { verified: false, link: true };
  }
  if (!res.ok) throw new Error(data.error || 'Něco se nepovedlo. Zkuste to znovu.');
  return { verified: !!data.verified, sent: data.sent };
}

/**
 * Potvrzení e-mailu kódem. Bez `onClose` je to celá stránka (nový účet dál nepustí),
 * s ním okno nad přehledem prodejen.
 */
export function VerifyEmail({
  onVerified,
  onClose,
  nextStepText,
  flow = 'onboarding',
}: {
  onVerified?: () => void;
  onClose?: () => void;
  nextStepText?: string;
  flow?: 'onboarding' | 'invite';
}) {
  const { firebaseUser, refreshEmailVerified, signOutUser } = useAuth();
  const [code, setCode] = useState('');
  const [fallback, setFallback] = useState(false);
  const [linkSent, setLinkSent] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const done = useRef(onVerified);
  done.current = onVerified;

  const run = useCallback(
    async (body: object, message: string) => {
      setBusy(true);
      setFallback(false);
      setError('');
      setNote('');
      try {
        const r = await post(body);
        if (r.verified) {
          await refreshEmailVerified();
          done.current?.();
        } else if (r.link) {
          setLinkSent(true);
          setNote('Otevřete odkaz v e-mailu a vraťte se sem.');
        } else setNote(message);
      } catch (e) {
        setError((e as Error).message);
        if ('action' in body && body.action === 'send') setFallback(true);
      } finally {
        setBusy(false);
      }
    },
    [refreshEmailVerified],
  );

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run({ action: 'send' }, '');
  }, [run]);

  const card = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && code.length === 6) void run({ action: 'confirm', code }, '');
      }}
      className="uc-panel space-y-4"
    >
      {!onClose && (
        <span className="uc-step-pill">
          {flow === 'invite' ? 'Ověření e-mailu' : 'Krok 2 z 3 · Ověření e-mailu'}
        </span>
      )}
      <MailCheck size={36} color="#5a189a" aria-hidden />
      <h1 id="verify-email-title">Potvrďte e-mail</h1>
      <p>
        {linkSent ? <>Na adresu <strong>{firebaseUser?.email}</strong> jsme poslali ověřovací odkaz. Zkontrolujte i spam.</> : <>Zadejte šestimístný kód pro <strong>{firebaseUser?.email}</strong>. Platí 30 minut. Pokud zprávu nevidíte,
        zkontrolujte i spam.</>}
      </p>
      {!onClose && (
        <p className="uc-verify-next">
          {nextStepText ??
            (flow === 'invite'
              ? 'Po potvrzení e-mailu dokončíte přijetí pozvánky do prodejny.'
              : billingPending ? 'Po potvrzení e-mailu otevřete svou první prodejnu bez platební karty.' : `Po potvrzení e-mailu vyberete měsíční nebo roční platbu a aktivujete ${TRIAL_DAYS}denní zkušební období zdarma a otevřete svou první prodejnu.`)}
        </p>
      )}
      {!linkSent && <div>
        <label htmlFor="verify-email-code">Kód z e-mailu</label>
        <input
          id="verify-email-code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={6}
        />
      </div>}
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"
        >
          {error}
        </p>
      )}
      {(fallback || linkSent) && (
        <button
          type="button"
          className="uc-link"
          disabled={busy}
          onClick={async () => {
            if (!firebaseUser || firebaseUser !== auth.currentUser) return;
            setBusy(true);
            setError('');
            setNote('');
            try {
              if (linkSent) {
                await refreshEmailVerified();
                if (firebaseUser.emailVerified) done.current?.();
                else setNote('Nejdřív otevřete odkaz ze zprávy.');
              } else {
                auth.languageCode = 'cs';
                await sendEmailVerification(firebaseUser);
                setLinkSent(true);
                setNote('Otevřete odkaz v e-mailu a vraťte se sem.');
              }
            } catch {
              setError('Ověření přes odkaz se nezdařilo. Zkuste to později.');
            } finally {
              setBusy(false);
            }
          }}
        >
          {linkSent ? 'Už jsem otevřel odkaz – pokračovat' : 'Poslat místo kódu ověřovací odkaz'}
        </button>
      )}
      {note && (
        <p role="status" className="text-sm text-green-700 dark:text-green-400">
          {note}
        </p>
      )}
      {!linkSent && <button type="submit" disabled={busy || code.length < 6} className="uc-primary">
        {busy ? 'Chvíli prosím…' : 'Potvrdit e-mail'}
      </button>}
      <div className="flex flex-wrap justify-between gap-x-4 text-sm">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setCode('');
            setLinkSent(false);
            void run({ action: 'send', resend: true }, 'Poslali jsme nový kód.');
          }}
          className="uc-link"
        >
          {linkSent ? 'Poslat znovu' : 'Poslat nový kód'}
        </button>
        {onClose ? (
          <button type="button" onClick={onClose} className="uc-link">
            Zavřít
          </button>
        ) : (
          <button type="button" onClick={() => void signOutUser()} className="uc-link">
            Špatný e-mail? Odhlásit se
          </button>
        )}
      </div>
    </form>
  );

  return onClose ? (
    createPortal(
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="verify-email-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="uc-access uc-compact max-h-[90dvh] overflow-y-auto rounded-3xl">{card}</div>
      </div>,
      document.body,
    )
  ) : (
    <main className="uc-verification">
      <div className="uc-access uc-compact">{card}</div>
    </main>
  );
}
