'use client';
import { RecoverFactor } from './RecoverFactor';
import { createPortal } from 'react-dom';
import { useState } from 'react';
import {
  EmailAuthProvider,
  getMultiFactorResolver,
  reauthenticateWithCredential,
  TotpMultiFactorGenerator as TOTP,
  type MultiFactorError,
  type MultiFactorResolver,
  type User,
  type UserCredential,
} from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { authHeaders } from '@/lib/authHeaders';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';

export function authMessage(error: unknown) {
  const code = (error as { code?: string })?.code;
  switch (code) {
    case 'auth/invalid-email':
      return 'Zkontrolujte e-mailovou adresu.';
    case 'auth/too-many-requests':
      return 'Příliš mnoho pokusů. Zkuste to později.';
    case 'auth/network-request-failed':
      return 'Zkontrolujte připojení k internetu.';
    case 'auth/email-already-in-use':
      return 'Účet nelze vytvořit. Zkuste přihlášení nebo obnovu hesla.';
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements':
      return 'Zvolte silnější heslo o alespoň 12 znacích.';
    case 'auth/code-expired':
    case 'auth/invalid-verification-code':
      return 'Kód neplatí nebo už byl použit. Počkejte na další kód v aplikaci.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
      return 'E-mail nebo heslo není správné.';
    case 'auth/operation-not-allowed':
    case 'auth/unsupported-first-factor':
      return 'Tato metoda zatím není dostupná.';
    default:
      return error instanceof SecurityError ? error.message : 'Ověření se nezdařilo. Zkuste to znovu.';
  }
}
class SecurityError extends Error {}
export async function keyApi<T>(body: { action: string; [key: string]: unknown }): Promise<T> {
  const headers = ['startLogin', 'login'].includes(body.action) ? {} : await authHeaders();
  const res = await fetch('/api/account/passkeys', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new SecurityError(data.error);
  return data;
}
export async function loginKey() {
  const { startAuthentication } = await import('@simplewebauthn/browser');
  const { options, challengeId } = await keyApi<{
    options: PublicKeyCredentialRequestOptionsJSON;
    challengeId: string;
  }>({ action: 'startLogin' });
  const response = await startAuthentication({ optionsJSON: options });
  return keyApi<{ token: string; email?: string }>({ action: 'login', challengeId, response });
}
export async function addKey(name: string) {
  const { startRegistration } = await import('@simplewebauthn/browser');
  const { options, challengeId } = await keyApi<{
    options: PublicKeyCredentialCreationOptionsJSON;
    challengeId: string;
  }>({ action: 'startAdd' });
  const response = await startRegistration({ optionsJSON: options });
  await keyApi({ action: 'add', challengeId, response, name });
}

// Firebase používá stejnou výzvu při přihlášení i při ověření citlivé změny.
export function useSecondFactor(address?: string, container?: React.RefObject<HTMLElement>) {
  const [recover, setRecover] = useState(false);
  const [pending, setPending] = useState<{
    resolver: MultiFactorResolver;
    resolve: () => void;
    reject: (e: Error) => void;
  }>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function complete(attempt: Promise<UserCredential>) {
    try {
      await attempt;
    } catch (e) {
      if ((e as MultiFactorError).code !== 'auth/multi-factor-auth-required') throw e;
      const resolver = getMultiFactorResolver(auth, e as MultiFactorError);
      if (!resolver.hints.some((h) => h.factorId === TOTP.FACTOR_ID))
        throw new SecurityError('Účet vyžaduje jinou metodu ověření.');
      setRecover(false);
      setCode('');
      setError('');
      await new Promise<void>((resolve, reject) => setPending({ resolver, resolve, reject }));
    }
  }
  async function recheck(user: User, password: string) {
    await complete(reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email!, password)));
    if (auth.currentUser !== user) throw new SecurityError('Účet se změnil. Zkuste to znovu.');
  }
  const dialog =
    pending &&
    createPortal(
      <div
        className="fixed inset-0 z-[100] grid place-items-center bg-black/60 p-4"
        onClick={(e) => e.stopPropagation()}
      >
        {recover && address ? (
          <RecoverFactor
            address={address}
            cancel={(message) => {
              setPending(undefined);
              pending.reject(new SecurityError(message));
            }}
          />
        ) : (
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Dvoufázové ověření"
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-gray-800 dark:text-white p-6 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              setBusy(true);
              try {
                const hint = pending.resolver.hints.find((h) => h.factorId === TOTP.FACTOR_ID)!;
                await pending.resolver.resolveSignIn(TOTP.assertionForSignIn(hint.uid, code));
                setPending(undefined);
                pending.resolve();
              } catch (e) {
                setCode('');
                setError(authMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <h2 className="font-semibold text-lg">Dvoufázové ověření</h2>
            <label className="block text-sm">
              Kód z ověřovací aplikace
              <input
                autoFocus
                required
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="mt-2 w-full bg-transparent rounded-lg border p-3 text-center text-xl tracking-widest"
              />
            </label>
            {error && (
              <p role="alert" className="text-sm text-red-500">
                {error}
              </p>
            )}
            <div className="flex justify-between">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPending(undefined);
                  pending.reject(new SecurityError('Ověření zrušeno.'));
                }}
              >
                Zrušit
              </button>
              <button disabled={busy} className="rounded-lg px-4 py-2 bg-brand-600 text-white">
                Ověřit
              </button>
            </div>
            {address && (
              <button type="button" disabled={busy} className="text-sm underline" onClick={() => setRecover(true)}>
                Nemám telefon, použít záložní kód
              </button>
            )}
          </form>
        )}
      </div>,
      container?.current ?? document.body,
    );
  return { complete, recheck, dialog };
}
