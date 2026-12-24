'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MailCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { authHeaders } from '@/lib/authHeaders';

async function post(body: object): Promise<{ verified: boolean; sent?: boolean }> {
  let res: Response;
  try {
    res = await fetch('/api/account/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Nepodařilo se připojit. Zkontrolujte internet a zkuste to znovu.');
  }
  const data = (await res.json().catch(() => ({}))) as { verified?: boolean; sent?: boolean; error?: string };
  if (!res.ok) throw new Error(data.error || 'Něco se nepovedlo. Zkuste to znovu.');
  return { verified: !!data.verified, sent: data.sent };
}

/**
 * Potvrzení e-mailu kódem. Bez `onClose` je to celá stránka (nový účet dál nepustí),
 * s ním okno nad přehledem prodejen.
 */
export function VerifyEmail({ onVerified, onClose }: { onVerified?: () => void; onClose?: () => void }) {
  const { firebaseUser, refreshEmailVerified, signOutUser } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const done = useRef(onVerified);
  done.current = onVerified;

  const run = useCallback(async (body: object, message: string) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const r = await post(body);
      if (r.verified) {
        await refreshEmailVerified();
        done.current?.();
      } else setNote(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [refreshEmailVerified]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run({ action: 'send' }, '');
  }, [run]);

  const card = (
    <form
      onSubmit={(e) => { e.preventDefault(); if (code.length === 6) void run({ action: 'confirm', code }, ''); }}
      className="w-full max-w-md max-h-[90vh] overflow-y-auto space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 dark:bg-brand-900/30">
          <MailCheck className="h-5 w-5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
        </div>
        <h1 id="verify-email-title" className="text-lg font-semibold text-gray-900 dark:text-white">Potvrďte svůj e-mail</h1>
      </div>
      <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">
        Na <strong className="break-all text-gray-900 dark:text-white">{firebaseUser?.email}</strong> jsme poslali šestimístný kód. {onClose ? 'Bez potvrzení nejde založit další prodejnu.' : 'Po jeho zadání vás pustíme do účtu.'} Když nepřišel, podívejte se i do spamu.
      </p>
      <div>
        <label htmlFor="verify-email-code" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Kód z e-mailu</label>
        <input
          id="verify-email-code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          className="w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-center text-2xl tabular-nums tracking-[0.3em] text-gray-900 focus:border-transparent focus:ring-2 focus:ring-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
        />
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400">{error}</p>}
      {note && <p role="status" className="text-sm text-green-700 dark:text-green-400">{note}</p>}
      <button type="submit" disabled={busy || code.length < 6} className="w-full rounded-lg bg-brand-600 px-4 py-3 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">Potvrdit</button>
      <div className="flex flex-wrap justify-between gap-x-4 text-sm">
        <button type="button" disabled={busy} onClick={() => { setCode(''); void run({ action: 'send', resend: true }, 'Poslali jsme nový kód.'); }} className="min-h-[40px] font-medium text-brand-700 underline disabled:opacity-50 dark:text-brand-300">Poslat nový kód</button>
        {onClose
          ? <button type="button" onClick={onClose} className="min-h-[40px] text-gray-600 underline dark:text-gray-300">Zavřít</button>
          : <button type="button" onClick={() => void signOutUser()} className="min-h-[40px] text-gray-600 underline dark:text-gray-300">Špatný e-mail? Odhlásit se</button>}
      </div>
    </form>
  );

  return onClose
    ? <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="verify-email-title">{card}</div>
    : <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800">{card}</main>;
}
