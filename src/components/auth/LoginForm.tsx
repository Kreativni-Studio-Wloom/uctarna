'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { authMessage, loginKey, useSecondFactor } from './security';
import {
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
} from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { requestReset } from '@/lib/accountMailClient';
import './account.css';
import { Eye, EyeOff, Store, ArrowRight, Fingerprint, Cookie, Coffee, Check, ShieldCheck, CreditCard } from 'lucide-react';
import Link from 'next/link';
import { isValidIco, LEGAL_LINKS } from '@/lib/legal';
import { submitConsent } from '@/lib/consentClient';
import {
  BILLING_PLANS,
  TRIAL_DAYS,
  parseBillingPlan,
  resolveInitialBillingPlan,
  saveBillingPlan,
  type BillingPlan,
} from '@/lib/billingPlan';

interface LoginFormProps {
  switchEmail?: string;
  onSuccess: () => void;
}

export const LoginForm: React.FC<LoginFormProps> = ({ onSuccess, switchEmail }) => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { rememberAccountSession, forgetAccountSession } = useAuth();
  const [isLogin, setIsLogin] = useState(switchEmail !== undefined || !searchParams.has('registrace'));
  const [email, setEmail] = useState(switchEmail ?? '');
  const [reset, setReset] = useState(false);
  const [fallbackSent, setFallbackSent] = useState(false);
  const [notice, setNotice] = useState('');
  const mfa = useSecondFactor(email.trim());
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [ico, setIco] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [rememberDevice, setRememberDevice] = useState(!!switchEmail);
  const [selectedPlan, setSelectedPlan] = useState<BillingPlan>(() =>
    resolveInitialBillingPlan(searchParams.get('plan'))
  );

  // Předvyplnit email a zvolený tarif z URL parametrů (přenos z uctarna.eu -> app.uctarna.eu)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const preset = params.get('email');
    if (preset && switchEmail === undefined) setEmail(preset);
    const urlPlan = parseBillingPlan(params.get('plan'));
    if (urlPlan) {
      setSelectedPlan(urlPlan);
      saveBillingPlan(urlPlan);
    }
  }, [switchEmail]);

  // Uložit zvolený tarif do localStorage, aby si ho po registraci převzal krok aktivace zkušebního období.
  useEffect(() => {
    if (!isLogin && !reset && switchEmail === undefined) {
      saveBillingPlan(selectedPlan);
    }
  }, [isLogin, reset, selectedPlan, switchEmail]);

  function selectPlan(plan: BillingPlan) {
    setSelectedPlan(plan);
    saveBillingPlan(plan);
  }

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
    setLoading(true);
    setError('');
    try {
      const { token } = await loginKey();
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
        saveBillingPlan(selectedPlan);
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
  const activePlan = BILLING_PLANS[selectedPlan];
  const normalizedIco = ico.replace(/\s/g, '');
  const icoComplete = normalizedIco.length === 8;
  const icoLooksValid = icoComplete && isValidIco(normalizedIco);
  const passwordReady = password.length >= 12;
  const title = reset
    ? 'Obnova hesla'
    : switching
      ? 'Přihlásit jiný účet'
      : isLogin
        ? 'Přihlášení'
        : `Vyzkoušet ${TRIAL_DAYS} dní zdarma`;
  return (
    <div className={switching ? 'uc-access uc-compact' : `uc-access uc-entry${isSignup ? ' uc-signup' : ''}`}>
      {!switching && (
        <div className="uc-intro">
          <a href="/predstaveni" className="uc-logo">
            <Store size={32} aria-hidden />
            Účtárna
          </a>
          {isSignup ? (
            <div className="uc-signup-hero">
              <span className="uc-eyebrow">{TRIAL_DAYS} dní zdarma · pak od 207,50 Kč/měs.</span>
              <h2 className="uc-signup-title">
                Celá pokladna připravená za&nbsp;5&nbsp;minut.
              </h2>
              <p className="uc-signup-lead">
                Jeden tarif se všemi funkcemi pro obchody a&nbsp;bistra. Na telefonu, tabletu i&nbsp;počítači.
              </p>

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
                    <strong>Aktivujete {TRIAL_DAYS} dní zdarma</strong>
                    <small>Zadáte platební kartu (dnes 0 Kč) a otevřete první prodejnu.</small>
                  </div>
                </li>
              </ol>

              <div className="uc-included">
                <p>Vše v ceně jednoho tarifu</p>
                <ul>
                  <li>
                    <Check size={16} aria-hidden />
                    Prodej, čtečka kódů, QR platby, SumUp i více prodejen
                  </li>
                  <li>
                    <Check size={16} aria-hidden />
                    EET 2.0 (s vlastním certifikátem z DIS+) a offline fronta
                  </li>
                  <li>
                    <Check size={16} aria-hidden />
                    Věrnostní karty v mobilním prohlížeči (až 20 000 karet)
                  </li>
                  <li>
                    <Check size={16} aria-hidden />
                    AI asistent Claude pro tržby a katalog (až 100 zpráv/den)
                  </li>
                </ul>
              </div>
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
          {isSignup && <span className="uc-step-pill">Krok 1 z 3 · Účet a výběr tarifu</span>}
          <h1>{title}</h1>
          {reset && <p>Na e-mail k vašemu účtu vám pošleme odkaz pro nastavení nového hesla.</p>}
          {isSignup && (
            <>
              <div className="uc-plan-picker" role="radiogroup" aria-label="Volba tarifu předplatného">
                {(['year', 'month'] as const).map((planId) => {
                  const plan = BILLING_PLANS[planId];
                  const checked = selectedPlan === planId;
                  return (
                    <button
                      key={planId}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      tabIndex={checked ? 0 : -1}
                      className="uc-plan-option"
                      onClick={() => selectPlan(planId)}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'ArrowRight' ||
                          e.key === 'ArrowDown' ||
                          e.key === 'ArrowLeft' ||
                          e.key === 'ArrowUp'
                        ) {
                          e.preventDefault();
                          selectPlan(planId === 'year' ? 'month' : 'year');
                        }
                      }}
                    >
                      <span className="uc-plan-top">
                        <b>{plan.label}</b>
                        {plan.savingsBadge && <span className="uc-plan-badge">{plan.savingsBadge}</span>}
                      </span>
                      <span className="uc-plan-price">
                        <strong>{plan.priceFormatted}</strong>
                        <span>{plan.periodLabel}</span>
                      </span>
                      <span className="uc-plan-sub">
                        {plan.monthlyEquivalent ?? plan.savingsDetail}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="uc-trial-summary">
                <div className="uc-trial-top">
                  <span>
                    <CreditCard size={16} aria-hidden />
                    Dnes platíte <strong>0 Kč</strong>
                  </span>
                  <span className="uc-trial-tag">{TRIAL_DAYS} dní zdarma</span>
                </div>
                <p>
                  Po ověření e-mailu zadáte platební kartu k aktivaci zkušebního období. Po {TRIAL_DAYS}&nbsp;dnech se
                  předplatné automaticky obnovuje za <strong>{activePlan.renewalPhrase}</strong> (neplátce DPH). Zrušíte
                  kdykoli v&nbsp;nastavení účtu před účtováním — během {TRIAL_DAYS}&nbsp;dnů nic neplatíte.
                </p>
              </div>

              <p className="uc-mobile-perks">
                <ShieldCheck size={15} aria-hidden />
                <span>
                  V ceně: pokladna, QR platby, SumUp, EET 2.0 (vlastní certifikát), věrnostní karty v mobilu i AI
                  asistent (až 100 zpráv/den).
                </span>
              </p>
            </>
          )}
          <form onSubmit={handleSubmit} className="uc-fields">
            <label>
              E-mail
              <input
                type="email"
                name="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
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
                        (včetně automatického obnovení předplatného po {TRIAL_DAYS}&nbsp;dnech) a{' '}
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
                    ? 'Přihlásit se'
                    : `Vytvořit účet · ${TRIAL_DAYS} dní zdarma`}
              <ArrowRight size={19} aria-hidden />
            </button>
            {isLogin && !reset && (
              <button type="button" disabled={loading} onClick={passkey} className="uc-secondary">
                <Fingerprint size={21} aria-hidden />
                Přihlásit přes passkey
              </button>
            )}
          </form>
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
};
