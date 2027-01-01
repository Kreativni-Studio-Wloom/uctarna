'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  createUserWithEmailAndPassword,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import {
  Store as StoreIcon,
  UtensilsCrossed,
  ChefHat,
  ShieldCheck,
  Check,
  AlertTriangle,
  LogOut,
  Fingerprint,
  Eye,
  EyeOff,
  ArrowRight,
  Clock,
} from 'lucide-react';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { VerifyEmail } from '@/components/auth/VerifyEmail';
import { authMessage, loginKey, useSecondFactor } from '@/components/auth/security';
import { requestReset } from '@/lib/accountMailClient';
import { EmployeeApiError, acceptInviteRequest, previewInviteRequest } from '@/lib/employees/client';
import { ROLE_LABELS, enabledPermissionLabels } from '@/lib/employees/permissions';
import type { StoreInvitePreview } from '@/lib/employees/types';

function formatExpiry(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('cs-CZ', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export default function AcceptInvitePage() {
  const params = useParams();
  const router = useRouter();
  const token = typeof params.token === 'string' ? params.token : '';
  const { user, loading: authLoading, emailVerified, verificationRequired, signOutUser } = useAuth();

  const [invite, setInvite] = useState<StoreInvitePreview | null>(null);
  const [loadingInvite, setLoadingInvite] = useState(true);
  const [previewError, setPreviewError] = useState('');

  // Přihlášení / vytvoření účtu zaměstnance přímo na stránce pozvánky
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [suggestLogin, setSuggestLogin] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState('');

  // Přijetí pozvánky
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState('');
  const [forceVerify, setForceVerify] = useState(false);

  const mfa = useSecondFactor(invite?.email ?? '');

  useEffect(() => {
    if (!token) {
      setPreviewError('Chybí kód pozvánky.');
      setLoadingInvite(false);
      return;
    }
    let active = true;
    setLoadingInvite(true);
    setPreviewError('');
    previewInviteRequest(token)
      .then((res) => {
        if (active) setInvite(res.invite);
      })
      .catch((e) => {
        if (active) setPreviewError(e instanceof Error ? e.message : 'Pozvánku se nepodařilo načíst.');
      })
      .finally(() => {
        if (active) setLoadingInvite(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invite || authBusy) return;
    setAuthError('');
    setSuggestLogin(false);
    setResetNotice('');

    if (authMode === 'register' && password.length < 12) {
      setAuthError('Heslo musí mít alespoň 12 znaků.');
      return;
    }

    setAuthBusy(true);
    try {
      if (authMode === 'login') {
        await mfa.complete(signInWithEmailAndPassword(auth, invite.email, password));
      } else {
        const cred = await createUserWithEmailAndPassword(auth, invite.email, password);
        if (displayName.trim()) {
          await updateProfile(cred.user, { displayName: displayName.trim() }).catch(() => {});
        }
      }
      setPassword('');
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (authMode === 'register' && code === 'auth/email-already-in-use') {
        setSuggestLogin(true);
      }
      setAuthError(authMessage(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!invite || resetBusy || authBusy) return;
    setResetBusy(true);
    setAuthError('');
    setResetNotice('');
    try {
      await requestReset(invite.email);
      setResetNotice('Pokud účet existuje, poslali jsme odkaz pro nastavení nového hesla. Zkontrolujte i spam.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Odkaz pro obnovu hesla se nepodařilo odeslat.');
    } finally {
      setResetBusy(false);
    }
  };

  const handlePasskey = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthError('');
    try {
      const { token: customToken } = await loginKey();
      await signInWithCustomToken(auth, customToken);
    } catch (err) {
      setAuthError(authMessage(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAccept = async () => {
    if (!token || accepting) return;
    setAccepting(true);
    setAcceptError('');
    try {
      const res = await acceptInviteRequest(token);
      router.replace(`/store/${res.storeId}?owner=${encodeURIComponent(res.ownerUid)}`);
    } catch (err) {
      if (err instanceof EmployeeApiError && err.code === 'email_unverified') {
        setForceVerify(true);
      }
      setAcceptError(err instanceof Error ? err.message : 'Pozvánku se nepodařilo přijmout.');
    } finally {
      setAccepting(false);
    }
  };

  if (loadingInvite || authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-8 text-center shadow-sm">
          <div className="w-10 h-10 mx-auto mb-3 rounded-full border-2 border-brand-600 border-t-transparent animate-spin" />
          <p className="text-sm text-gray-600 dark:text-gray-300">Načítám pozvánku…</p>
        </div>
      </div>
    );
  }

  if (previewError || !invite) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 sm:p-8 text-center shadow-sm space-y-4">
          <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center mx-auto">
            <AlertTriangle className="h-6 w-6 text-red-600 dark:text-red-400" />
          </div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">Pozvánka není platná</h1>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {previewError || 'Pozvánka neexistuje nebo byla zrušena.'}
          </p>
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium"
          >
            Přejít do Účtárny
          </Link>
        </div>
      </div>
    );
  }

  const emailMatches = !!user && user.email.trim().toLowerCase() === invite.email.trim().toLowerCase();
  const needsEmailVerification = forceVerify || verificationRequired || !emailVerified;

  // Ověření e-mailu u zaměstnance před přijetím pozvánky (vyžadováno i serverem).
  if (user && emailMatches && needsEmailVerification && invite.status === 'pending') {
    return (
      <VerifyEmail
        key={user.uid}
        flow="invite"
        nextStepText={`Po potvrzení e-mailu dokončíte přijetí pozvánky do prodejny ${invite.storeName}. Nepotřebujete vlastní předplatné.`}
        onVerified={() => {
          setForceVerify(false);
          setAcceptError('');
        }}
      />
    );
  }

  const StoreBadgeIcon =
    invite.storeType === 'restaurant' ? ChefHat : invite.storeType === 'bistro' ? UtensilsCrossed : StoreIcon;
  const permLabels = enabledPermissionLabels(invite.permissions, { storeType: invite.storeType });

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800 p-4 py-8">
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-lg overflow-hidden">
        {/* Hlavička */}
        <div className="p-6 sm:p-7 border-b border-gray-200 dark:border-gray-700 bg-gradient-to-r from-brand-50 to-white dark:from-brand-900/20 dark:to-gray-800">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0">
              <StoreBadgeIcon className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wider text-brand-700 dark:text-brand-300">
                Pozvánka do prodejny
              </p>
              <h1 className="text-xl font-bold text-gray-900 dark:text-white truncate">
                {invite.storeName}
              </h1>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Pozval(a): {invite.ownerLabel}
              </p>
            </div>
          </div>
        </div>

        {/* Detaily role a oprávnění */}
        <div className="p-6 sm:p-7 space-y-5">
          <div className="rounded-xl bg-gray-50 dark:bg-gray-700/40 border border-gray-200 dark:border-gray-700 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-white">
                <ShieldCheck className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                Role: {ROLE_LABELS[invite.preset]}
                {invite.note && <span className="font-normal text-gray-500 dark:text-gray-400">({invite.note})</span>}
              </span>
              <span className="text-xs text-gray-500 dark:text-gray-400">
                Pro účet: <strong className="text-gray-800 dark:text-gray-200">{invite.email}</strong>
              </span>
            </div>

            <div>
              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-2">
                Udělená oprávnění:
              </p>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {permLabels.map((label) => (
                  <li key={label} className="flex items-center gap-1.5 text-xs text-gray-700 dark:text-gray-200">
                    <Check className="h-3.5 w-3.5 text-green-600 dark:text-green-400 shrink-0" />
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
            </div>

            {invite.expiresAt && invite.status === 'pending' && (
              <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1.5 pt-1 border-t border-gray-200 dark:border-gray-600">
                <Clock className="h-3.5 w-3.5" />
                Platnost odkazu do {formatExpiry(invite.expiresAt)}
              </p>
            )}
          </div>

          {invite.status !== 'pending' ? (
            <div className="space-y-4 text-center py-2">
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-sm text-amber-900 dark:text-amber-200">
                {invite.status === 'accepted' && 'Tato pozvánka už byla přijata. Prodejnu najdete po přihlášení v přehledu sdílených prodejen.'}
                {invite.status === 'revoked' && 'Tato pozvánka byla zrušena majitelem prodejny.'}
                {invite.status === 'expired' && 'Platnost této pozvánky vypršela. Požádejte majitele o novou.'}
              </div>
              <Link
                href="/"
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium"
              >
                Přejít do Účtárny
              </Link>
            </div>
          ) : !user ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-gray-100 dark:bg-gray-700">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setAuthError('');
                    setSuggestLogin(false);
                    setResetNotice('');
                  }}
                  className={`py-2 px-3 rounded-lg text-sm font-medium transition-colors ${
                    authMode === 'login'
                      ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-sm'
                      : 'text-gray-600 dark:text-gray-300'
                  }`}
                >
                  Už mám účet
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setAuthError('');
                    setSuggestLogin(false);
                    setResetNotice('');
                  }}
                  className={`py-2 px-3 rounded-lg text-sm font-medium transition-colors ${
                    authMode === 'register'
                      ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-sm'
                      : 'text-gray-600 dark:text-gray-300'
                  }`}
                >
                  Nový účet zaměstnance
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3.5">
                <div>
                  <label htmlFor="inv-email" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    E-mail
                  </label>
                  <input
                    id="inv-email"
                    type="email"
                    value={invite.email}
                    readOnly
                    className="w-full px-3.5 py-2.5 rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-100 dark:bg-gray-700/70 text-gray-700 dark:text-gray-300 text-sm"
                  />
                </div>

                {authMode === 'register' && (
                  <div>
                    <label htmlFor="inv-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                      Vaše jméno <span className="text-gray-400 font-normal">(nepovinné)</span>
                    </label>
                    <input
                      id="inv-name"
                      type="text"
                      maxLength={80}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Např. Jana Nováková"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="inv-pass" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {authMode === 'login' ? 'Heslo' : 'Zvolte heslo (min. 12 znaků)'}
                  </label>
                  <div className="relative">
                    <input
                      id="inv-pass"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={authMode === 'register' ? 12 : 1}
                      autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3.5 py-2.5 pr-10 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Skrýt heslo' : 'Zobrazit heslo'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {authError && (
                  <div role="alert" className="text-sm text-red-600 dark:text-red-400 space-y-1.5">
                    <p>{authError}</p>
                    {suggestLogin && (
                      <button
                        type="button"
                        onClick={() => {
                          setAuthMode('login');
                          setAuthError('');
                          setSuggestLogin(false);
                        }}
                        className="text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline"
                      >
                        Přepnout na přihlášení
                      </button>
                    )}
                  </div>
                )}

                {resetNotice && (
                  <p role="status" className="text-sm text-green-700 dark:text-green-400">
                    {resetNotice}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full py-2.5 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold disabled:opacity-50 transition-colors"
                >
                  {authBusy
                    ? 'Pracuji…'
                    : authMode === 'login'
                      ? 'Přihlásit se'
                      : 'Vytvořit účet a pokračovat'}
                </button>

                {authMode === 'login' && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handlePasskey()}
                      disabled={authBusy}
                      className="w-full py-2.5 px-4 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium inline-flex items-center justify-center gap-2"
                    >
                      <Fingerprint className="h-4 w-4" />
                      Přihlásit klíčem (Passkey)
                    </button>
                    <div className="text-center">
                      <button
                        type="button"
                        onClick={() => void handlePasswordReset()}
                        disabled={resetBusy || authBusy}
                        className="text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline disabled:opacity-50"
                      >
                        {resetBusy ? 'Posílám odkaz…' : 'Zapomenuté heslo?'}
                      </button>
                    </div>
                  </>
                )}
              </form>
              {mfa.dialog}
            </div>
          ) : !emailMatches ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-sm text-amber-900 dark:text-amber-200">
                Jste přihlášeni jako <strong>{user.email}</strong>, ale tato pozvánka je určena výhradně pro účet{' '}
                <strong>{invite.email}</strong>.
              </div>
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="w-full py-2.5 px-4 rounded-lg bg-gray-900 dark:bg-gray-700 hover:bg-gray-800 text-white text-sm font-medium inline-flex items-center justify-center gap-2"
              >
                <LogOut className="h-4 w-4" />
                Odhlásit se a použít {invite.email}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-gray-600 dark:text-gray-300">
                Přihlášeni jako <strong>{user.email}</strong>. Po přijetí získáte přístup k prodejně v rámci uvedených oprávnění.
              </p>
              {acceptError && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {acceptError}
                </p>
              )}
              <button
                type="button"
                onClick={() => void handleAccept()}
                disabled={accepting}
                className="w-full py-3 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-colors"
              >
                {accepting ? 'Přijímám pozvánku…' : 'Přijmout pozvánku a otevřít prodejnu'}
                {!accepting && <ArrowRight className="h-4 w-4" />}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
