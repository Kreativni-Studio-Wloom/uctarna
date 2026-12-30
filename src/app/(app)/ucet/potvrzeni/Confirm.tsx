'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { applyActionCode, checkActionCode, confirmPasswordReset, signOut } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { LEGAL_LINKS } from '@/lib/legal';
import styles from './confirm.module.css';

type Action = { code: string; reset: boolean; email: string; oldEmail: string | null };

const invalid = 'Odkaz už neplatí nebo je neúplný. Požádejte o nový a použijte vždy nejnovější zprávu.';

export default function Confirm() {
  const started = useRef(false);
  const [action, setAction] = useState<Action>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const code = new URLSearchParams(location.hash.slice(1)).get('code');
    history.replaceState(history.state, '', location.pathname);
    if (!code) return setError(invalid);
    // Pouhé otevření odkazu (např. poštovním skenerem) žádnou změnu neprovede.
    void checkActionCode(auth, code)
      .then(({ data, operation }) => {
        if (!data.email || (operation !== 'PASSWORD_RESET' && operation !== 'VERIFY_AND_CHANGE_EMAIL')) {
          setError(invalid);
          return;
        }
        setAction({
          code,
          email: data.email,
          oldEmail: data.previousEmail ?? null,
          reset: operation === 'PASSWORD_RESET',
        });
      })
      .catch((e) =>
        setError(
          e.code === 'auth/network-request-failed'
            ? 'Zkontrolujte připojení a otevřete odkaz z e-mailu ještě jednou.'
            : invalid,
        ),
      );
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || busy) return;
    setError('');
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') || '');
    if (action.reset && password !== form.get('repeat')) return setError('Zadaná hesla se liší.');
    setBusy(true);
    try {
      if (action.reset) await confirmPasswordReset(auth, action.code, password);
      else await applyActionCode(auth, action.code);
      await auth.authStateReady();
      const email = auth.currentUser?.email?.toLowerCase();
      if (email && email === (action.oldEmail || action.email).toLowerCase()) await signOut(auth).catch(() => {});
      setDone(true);
    } catch (e) {
      switch ((e as { code?: string }).code) {
        case 'auth/weak-password':
        case 'auth/password-does-not-meet-requirements':
          setError('Zvolte silnější heslo o alespoň 12 znacích.');
          break;
        case 'auth/network-request-failed':
          setError('Zkontrolujte připojení a zkuste to znovu.');
          break;
        default:
          setAction(undefined);
          setError(invalid);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.main}>
      <section>
        <a href="https://uctarna.eu" className={styles.logo}>
          Účtárna<span>.</span>
        </a>
        <h1>
          {done
            ? 'Hotovo'
            : !action
              ? error
                ? 'Ověření se nezdařilo'
                : 'Ověřujeme odkaz…'
              : action.reset
                ? 'Nastavte si nové heslo'
                : 'Potvrďte novou adresu'}
        </h1>
        {action &&
          (done ? (
            <p role="status">
              {action.reset ? 'Heslo je změněné.' : 'Adresa je potvrzená.'} Znovu se přihlaste k účtu{' '}
              <strong>{action.email}</strong>.
            </p>
          ) : (
            <form onSubmit={submit}>
              {!action.reset && (
                <p>
                  Potvrďte změnu jen tehdy, pokud jste ji sami zahájili v nastavení vlastního účtu{' '}
                  <strong>{action.oldEmail}</strong>.
                </p>
              )}
              <p>
                {action.reset ? 'Změníte heslo k účtu' : 'Nová přihlašovací adresa bude'}{' '}
                <strong>{action.email}</strong>.
              </p>
              {action.reset && (
                <>
                  <input type="hidden" name="username" autoComplete="username" value={action.email} />
                  <label>
                    Nové heslo (alespoň 12 znaků)
                    <input required type="password" autoComplete="new-password" name="password" minLength={12} />
                  </label>
                  <label>
                    Zopakujte nové heslo
                    <input required type="password" autoComplete="new-password" name="repeat" minLength={12} />
                  </label>
                </>
              )}
              <button disabled={busy}>
                {busy ? 'Ukládám…' : action.reset ? 'Uložit nové heslo' : 'Potvrdit adresu'}
              </button>
            </form>
          ))}
        {error && <p role="alert">{error}</p>}
        <footer>
          <a href="/?login">Přejít k přihlášení</a>
          <a href={LEGAL_LINKS.privacy}>Ochrana osobních údajů</a>
        </footer>
      </section>
    </main>
  );
}
