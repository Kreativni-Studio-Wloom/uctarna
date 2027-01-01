'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { authMessage, loginKey, useSecondFactor } from './security';
import {
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
} from 'firebase/auth';
import { switchKeyError } from '@/lib/rememberedAccounts';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { requestReset } from '@/lib/accountMailClient';
import './account.css';
import { Eye, EyeOff, Store, ArrowRight, Fingerprint, Cookie, Coffee, Check } from 'lucide-react';
import Link from 'next/link';
import { isValidIco, LEGAL_LINKS } from '@/lib/legal';
import { submitConsent } from '@/lib/consentClient';
import { billingPending, TRIAL_DAYS } from '@/lib/billingPlan';
import { SignupIntro } from './SignupIntro';

function focusTitle(node: HTMLHeadingElement | null) {
  node?.focus({ preventScroll: true });
}

interface LoginFormProps {
  switchEmail?: string;
  onCancel?: () => void;
  onSuccess: () => void;
}

export const LoginForm: React.FC<LoginFormProps> = ({ onSuccess, switchEmail, onCancel }) => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, rememberAccountSession, forgetAccountSession } = useAuth();
  const [isLogin, setIsLogin] = useState(switchEmail !== undefined || !searchParams.has('registrace'));
  const [email, setEmail] = useState(switchEmail ?? '');
  const [reset, setReset] = useState(false);
  const [fallbackSent, setFallbackSent] = useState(false);
  const [notice, setNotice] = useState('');
  const modal = useRef<HTMLDialogElement>(null);
  const mfa = useSecondFactor(email.trim(), modal);
  useEffect(() => {
    const dialog = modal.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>(switchEmail ? '#account-password' : '[name=email]')?.focus();
    return () => dialog.close();
  }, [switchEmail]);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [ico, setIco] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [rememberDevice, setRememberDevice] = useState(!!switchEmail);
  const [showRegistration, setShowRegistration] = useState(false);

  useEffect(() => {
    const preset = searchParams.get('email');
    if (preset && switchEmail === undefined) setEmail(preset);
  }, [searchParams, switchEmail]);

  function finish(address: string) {
    if (rememberDevice) rememberAccountSession(address);
    else forgetAccountSession(address);
    const redirect = searchParams.get('redirect');
    if (
      switchEmail === undefined &&
      (redirect?.startsWith('/store/') || redirect?.startsWith('/pozvanka/'))
    ) {
      router.replace(redirect);
    } else {
      onSuccess();
    }
  }

  async function passkey() {
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      const { token, email: keyEmail } = await loginKey();
      if (switching) {
        if (modal.current?.open !== true) return;
        const mismatch = switchKeyError(user?.email, email, keyEmail);
        if (mismatch) {
          setError(mismatch);
          return;
        }
      }
      const result = await signInWithCustomToken(auth, token);
      finish(result.user.email!);
    } catch (e) {
      setError(authMessage(e));
    } finally {
      setLoading(false);
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setNotice('');

    if (switching && !reset && email.trim().toLowerCase() === user?.email?.toLowerCase()) {
      setError('Tento účet už používáte. Zadejte jiný e-mail.');
      return;
    }
    const normalizedIco = ico.replace(/\s/g, '');
    if (!isLogin) {
      if (!isValidIco(normalizedIco)) {
        setError('Zadejte platné IČO (8 číslic). Účtárna je určena jen podnikatelům.');
        return;
      }
      if (!acceptedTerms) {
        setError('Pro vytvoření účtu potvrďte, že jste podnikatel a souhlasíte s Podmínkami užívání.');
        return;
      }
    }

    setLoading(true);
    try {
      if (reset) {
        setFallbackSent(false);
        await requestReset(email.trim());
        setNotice('Pokud účet existuje, pošleme vám odkaz pro nastavení nového hesla. Zkontrolujte i spam.');
        return;
      }
      if (isLogin) {
        await mfa.complete(signInWithEmailAndPassword(auth, email.trim(), password));
      } else {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
        // Záznam souhlasu; když selže (např. ARES), TermsGate v Dashboardu si ho vyžádá znovu.
        await submitConsent(normalizedIco, 'registration').catch((e) => console.error('Souhlas s podmínkami:', e));
      }
      finish(email);
    } catch (error) {
      setError(authMessage(error));
    } finally {
      setLoading(false);
    }
  };

  function changeMode(next: 'login' | 'signup' | 'reset') {
    setShowRegistration(false);
    setIsLogin(next !== 'signup');
    setReset(next === 'reset');
    setNotice('');
    setShowPassword(false);
    setPassword('');
    setAcceptedTerms(false);
    setError('');
  }

  const switching = switchEmail !== undefined;
  const isSignup = !isLogin && !reset && !switching;

  const normalizedIco = ico.replace(/\s/g, '');
  const icoComplete = normalizedIco.length === 8;
  const icoLooksValid = icoComplete && isValidIco(normalizedIco);
  const passwordReady = password.length >= 12;
  const title = reset
    ? 'Obnova hesla'
    : switching
      ? 'Přepnout účet'
      : isLogin
        ? 'Přihlášení'
        : 'Založte si účet';

  if (isSignup && !showRegistration) {
    return (
      <SignupIntro
        email={email}
        onEmail={setEmail}
        onLogin={() => changeMode('login')}
        onContinue={() => {
          setShowRegistration(true);
          window.scrollTo(0, 0);
        }}
      />
    );
  }

  const content = (
    <div className={switching ? 'uc-access uc-compact' : `uc-access uc-entry${isSignup ? ' uc-signup' : ''}`}>
      {!switching && (
        <div className="uc-intro">
          <a href="/predstaveni" className="uc-logo">
            <Store size={32} aria-hidden />
            Účtárna
          </a>
          {isSignup ? (
            <div className="uc-signup-hero">
              <span className="uc-eyebrow">{TRIAL_DAYS} dní zdarma</span>
              <h2 className="uc-signup-title">Tři kroky k prvnímu prodeji.</h2>

              <ol className="uc-roadmap" aria-label="Jak probíhá spuštění">
                <li>
                  <span>1</span>
                  <div>
                    <strong>Založíte účet</strong>
                    <small>E-mail, heslo a IČO (ověříme v registru ARES).</small>
                  </div>
                </li>
                <li>
                  <span>2</span>
                  <div>
                    <strong>Ověříte e-mail</strong>
                    <small>Šestimístným kódem ze schránky.</small>
                  </div>
                </li>
                <li>
                  <span>3</span>
                  <div>
                    <strong>{billingPending ? 'Otevřete prodejnu' : 'Vyberete si předplatné'}</strong>
                    <small>{billingPending ? 'Zatím bez karty a bez účtování.' : 'Zadáte platební kartu (dnes 0 Kč) a otevřete první prodejnu.'}</small>
                  </div>
                </li>
              </ol>

            </div>
          ) : (
            <div className="uc-hero">
              <p>
                Celá pokladna
                <br />v telefonu.
              </p>
              <div className="uc-illustration" aria-hidden>
                <div className="uc-slip">
                  <span>
                    <Coffee />
                    Espresso<b>55 Kč</b>
                  </span>
                  <span>
                    <Cookie />
                    Cookie<b>45 Kč</b>
                  </span>
                  <strong>
                    Celkem<b>100 Kč</b>
                  </strong>
                </div>
                <span className="uc-paid">
                  <Check size={26} strokeWidth={3} />
                  Zaplaceno
                </span>
              </div>
            </div>
          )}
        </div>
      )}
      <div>
        <div className="uc-panel">
          {isSignup && <button type="button" disabled={loading} onClick={() => setShowRegistration(false)} className="uc-step-pill">← Přehled · Krok 1 z 3 · Registrace</button>}
          <h1 tabIndex={isSignup ? -1 : undefined} ref={isSignup ? focusTitle : undefined}>{title}</h1>
          {switching && !reset && <p className="break-words">Nyní používáte <strong>{user?.email}</strong>. Účet se změní až po úspěšném ověření.</p>}
          {reset && <p>Na e-mail k vašemu účtu vám pošleme odkaz pro nastavení nového hesla.</p>}
          {isSignup && (
            <p>{billingPending ? 'Po ověření e-mailu můžete začít bez karty.' : 'Po ověření e-mailu vyberete měsíční nebo roční platbu a zadáte kartu. Dnes platíte 0 Kč.'}</p>
          )}
          <form onSubmit={handleSubmit} className="uc-fields">
            <label>
              E-mail
              <input
                type="email"
                name="email"
                disabled={loading}
                readOnly={!!switchEmail}
                autoComplete="username"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError('');
                  setNotice('');
                }}
                placeholder="vas@email.cz"
              />
            </label>
            {!reset && (
              <>
                <div>
                  <div className="uc-row">
                    <label htmlFor="account-password">Heslo</label>
                    {isLogin && (
                      <button type="button" className="uc-link" disabled={loading} onClick={() => changeMode('reset')}>
                        Zapomenuté heslo?
                      </button>
                    )}
                  </div>
                  <div className="uc-password">
                    <input
                      id="account-password"
                      name="password"
                      disabled={loading}
                      autoComplete={isLogin ? 'current-password' : 'new-password'}
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={isLogin ? undefined : 12}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      aria-describedby={isLogin ? undefined : 'password-help'}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Skrýt heslo' : 'Zobrazit heslo'}
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                    </button>
                  </div>
                  {!isLogin && (
                    <small id="password-help" className={passwordReady ? 'uc-hint-ok' : undefined}>
                      {passwordReady
                        ? 'Heslo má dostatečnou délku (12+ znaků).'
                        : `Použijte alespoň 12 znaků (${password.length}/12).`}
                    </small>
                  )}
                </div>
                {!isLogin && (
                  <>
                    <label>
                      IČO
                      <input
                        name="ico"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={10}
                        value={ico}
                        onChange={(e) => setIco(e.target.value.replace(/[^\d\s]/g, ''))}
                        required
                        aria-describedby="ico-help"
                        placeholder="12345678"
                      />
                      <small
                        id="ico-help"
                        className={icoComplete ? (icoLooksValid ? 'uc-hint-ok' : 'uc-hint-err') : undefined}
                      >
                        {icoComplete
                          ? icoLooksValid
                            ? 'Formát IČO v pořádku — po odeslání ho ověříme v registru ARES.'
                            : 'Toto IČO nemá platnou kontrolní číslici. Zkontrolujte prosím zadané číslo.'
                          : 'Účtárna je určena podnikatelům. IČO ověříme v registru ARES.'}
                      </small>
                    </label>
                    <label className="uc-choice">
                      <input
                        type="checkbox"
                        required
                        checked={acceptedTerms}
                        onChange={(e) => setAcceptedTerms(e.target.checked)}
                      />
                      <span>
                        Jsem podnikatel a souhlasím s{' '}
                        <Link href={LEGAL_LINKS.terms} target="_blank">
                          Podmínkami užívání
                        </Link>{' '}
                        {!billingPending && <>(včetně automatického obnovení předplatného po {TRIAL_DAYS}&nbsp;dnech) </>}a{' '}
                        <Link href={LEGAL_LINKS.dpa} target="_blank">
                          Zpracovatelskou smlouvou
                        </Link>
                        .
                      </span>
                    </label>
                  </>
                )}
                <label className="uc-choice">
                  <input
                    type="checkbox"
                    checked={rememberDevice}
                    disabled={loading}
                    onChange={(e) => setRememberDevice(e.target.checked)}
                  />
                  <span>
                    Zapamatovat e-mail pro přepínání účtů
                    <small>Na sdíleném zařízení se po práci odhlaste.</small>
                  </span>
                </label>
                {!isLogin && (
                  <small>
                    Jak zacházíme s údaji, popisují{' '}
                    <Link href={LEGAL_LINKS.privacy} target="_blank">
                      Zásady ochrany osobních údajů
                    </Link>
                    .
                  </small>
                )}
              </>
            )}
            {notice && <p role="status">{notice}</p>}
            {reset && notice && !fallbackSent && (
              <button
                className="uc-link"
                type="button"
                disabled={loading}
                onClick={async () => {
                  setLoading(true);
                  setError('');
                  try {
                    auth.languageCode = 'cs';
                    await sendPasswordResetEmail(auth, email.trim());
                    setFallbackSent(true);
                  } catch (e) {
                    setError(authMessage(e));
                  } finally {
                    setLoading(false);
                  }
                }}
              >
                E-mail nedorazil? Poslat nový odkaz přes Firebase
              </button>
            )}
            {error && <p role="alert">{error}</p>}
            <button type="submit" className="uc-primary" disabled={loading}>
              {loading
                ? 'Chvíli prosím…'
                : reset
                  ? 'Poslat odkaz na e-mail'
                  : isLogin
                    ? switching ? 'Přepnout účet' : 'Přihlásit se'
                    : 'Vytvořit účet'}
              <ArrowRight size={19} aria-hidden />
            </button>
            {isLogin && !reset && (
              <button type="button" disabled={loading} onClick={passkey} className="uc-secondary">
                <Fingerprint size={21} aria-hidden />
                Přihlásit přes passkey
              </button>
            )}
          </form>
          {switching && <div className="uc-alt">
            <button type="button" className="uc-link" disabled={loading} onClick={onCancel}>Zpět k provozovnám</button>
          </div>}
          {(reset || !switching) && (
            <div className="uc-alt">
              {!reset && (isLogin ? 'Nemáte účet? ' : 'Už máte účet? ')}
              <button
                className="uc-link"
                disabled={loading}
                onClick={() => changeMode(reset || !isLogin ? 'login' : 'signup')}
              >
                {reset ? 'Zpět k přihlášení' : isLogin ? `Vyzkoušet ${TRIAL_DAYS} dní zdarma` : 'Přihlásit se'}
              </button>
            </div>
          )}
        </div>
        {!switching && (
          <p className="uc-loyalty">
            Hledáte věrnostní kartu?{' '}
            <a
              href={
                process.env.NODE_ENV === 'production'
                  ? 'https://vernostni.uctarna.eu/prihlaseni'
                  : '/vernostni/prihlaseni'
              }
            >
              Přihlášení zákazníků
            </a>
          </p>
        )}
      </div>
      {mfa.dialog}
    </div>
  );

  if (!switching) return content;
  return (
    <dialog ref={modal} aria-label="Přepnout účet"
      className="m-auto w-full max-w-md bg-transparent p-3 backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        if (!loading) onCancel?.();
      }}>
      {content}
    </dialog>
  );
};
