'use client';
import { useEffect, useState } from 'react';
import { verifyBeforeUpdateEmail, multiFactor, TotpMultiFactorGenerator as TOTP, type TotpSecret } from 'firebase/auth';
import QRCode from 'react-qr-code';
import { ShieldCheck } from 'lucide-react';
import { requestEmailChange } from '@/lib/accountMailClient';
import { RecoverySettings } from './RecoverySettings';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { VerifyEmail } from '../auth/VerifyEmail';
import { addKey, authMessage, keyApi, useSecondFactor } from '../auth/security';

type Key = { id: string; name: string; created: number; active: boolean; lastUsed: number | null };
type Action = 'email' | 'enable' | 'disable' | 'add' | 'remove';
const field = 'w-full rounded-lg border border-gray-300 bg-transparent p-2.5 dark:border-gray-600';
const link = 'shrink-0 font-medium text-brand-700 dark:text-brand-300 hover:underline disabled:opacity-50';
const labels = {
  email: 'Poslat potvrzovací odkaz',
  enable: 'Nastavit ověřovací aplikaci',
  disable: 'Vypnout dvoufázové ověření',
  add: 'Vytvořit passkey',
  remove: 'Odebrat passkey',
};

export function AccountSecurity() {
  const { firebaseUser: user, emailVerified, switchableAccounts, forgetAccountSession } = useAuth();
  const [action, setAction] = useState<Action>();
  const [verify, setVerify] = useState(false);
  const [retryEmail, setRetryEmail] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [keys, setKeys] = useState<Key[]>();
  const [selected, setSelected] = useState<Key>();
  const [secret, setSecret] = useState<TotpSecret>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const mfa = useSecondFactor();
  const refresh = () =>
    keyApi<{ keys: Key[] }>({ action: 'list' })
      .then((data) => setKeys(data.keys))
      .catch(() => setKeys(undefined));
  useEffect(() => {
    void refresh();
  }, [user?.uid]);
  if (!user?.email) return null;
  const factor = multiFactor(user).enrolledFactors.find((f) => f.factorId === TOTP.FACTOR_ID);
  function open(next?: Action) {
    setAction(next);
    setPassword('');
    setEmail('');
    setName('');
    setSecret(undefined);
    setCode('');
    setError('');
    setMessage('');
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !action || busy) return;
    setBusy(true);
    setError('');
    try {
      const factors = multiFactor(user);
      let note = 'Změna byla uložena.';
      if (!secret) await mfa.recheck(user, password);
      setPassword('');
      if (action === 'email') {
        if (retryEmail === email.trim()) {
          auth.languageCode = 'cs';
          await verifyBeforeUpdateEmail(user, email.trim());
          setRetryEmail('');
        } else {
          await requestEmailChange(email.trim());
          setRetryEmail(email.trim());
        }
        note = 'Pokud lze novou adresu použít, pošleme na ni potvrzovací odkaz. Do potvrzení platí původní adresa.';
      } else if (action === 'enable') {
        if (!secret) {
          setSecret(await TOTP.generateSecret(await factors.getSession()));
          return;
        }
        await factors.enroll(TOTP.assertionForEnrollment(secret, code), 'Účtárna');
        await refresh();
        note = 'Dvoufázové ověření je zapnuté. Vygenerujte si záložní kódy pro případ ztráty telefonu.';
      } else if (action === 'disable' && factor) {
        await factors.unenroll(factor);
        await refresh();
        note = 'Dvoufázové ověření je vypnuté.';
      } else if (action === 'add') {
        await addKey(name.trim());
        await refresh();
      } else if (action === 'remove' && selected) {
        await keyApi({ action: 'remove', id: selected.id });
        await refresh();
      }
      open();
      setMessage(note);
    } catch (e) {
      setError(authMessage(e));
      setCode('');
    } finally {
      setBusy(false);
    }
  }
  const editor = (kind: Action) =>
    action === kind && (
      <form className="space-y-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 p-3" onSubmit={submit}>
        {kind === 'email' && (
          <input
            required
            type="email"
            placeholder="Nová e-mailová adresa"
            aria-label="Nový e-mail"
            className={field}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        )}
        {kind === 'add' && (
          <input
            required
            pattern=".*\S.*"
            maxLength={60}
            className={field}
            placeholder="Název klíče, např. osobní telefon"
            aria-label="Název klíče"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
        {kind === 'remove' && <p>Odebrat klíč „{selected?.name}“?</p>}
        {secret ? (
          <>
            <p>
              Naskenujte QR kód v ověřovací aplikaci nebo ručně zadejte klíč. Klíč nikomu nesdělujte. Níže zadejte první
              kód z aplikace.
            </p>
            <div className="mx-auto w-fit bg-white p-3">
              <QRCode size={164} value={secret.generateQrCodeUrl(user.email!, 'Účtárna')} />
            </div>
            <code className="block break-all text-center select-text">{secret.secretKey}</code>
            <input
              required
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="Šestimístný kód"
              aria-label="Kód z aplikace"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={field}
            />
          </>
        ) : (
          <input
            required
            type="password"
            autoComplete="current-password"
            aria-label="Aktuální heslo"
            placeholder="Aktuální heslo"
            className={field}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
        {error && (
          <p role="alert" className="text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button disabled={busy} className="rounded-lg bg-brand-600 px-3 py-2 text-white disabled:opacity-50">
            {busy ? 'Ověřuji…' : secret ? 'Ověřit a zapnout' : labels[kind]}
          </button>
          <button type="button" disabled={busy} onClick={() => open()}>
            Zrušit
          </button>
        </div>
      </form>
    );
  return (
    <section className="uc-security space-y-4 text-sm text-gray-800 dark:text-gray-100">
      <h4 className="flex gap-2 items-center font-semibold">
        <ShieldCheck size={18} />
        Přihlášení a zabezpečení
      </h4>
      {message && (
        <p role="status" className="text-emerald-700 dark:text-emerald-300">
          {message}
        </p>
      )}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="break-all">{user.email}</span>
          <button disabled={busy || !emailVerified} className={link} onClick={() => open('email')}>
            Změnit
          </button>
        </div>
        {emailVerified ? (
          <p className="text-xs text-emerald-700 dark:text-emerald-300">E-mail ověřen</p>
        ) : (
          <button className={link} onClick={() => setVerify(true)}>
            Ověřit e-mail kódem
          </button>
        )}
        {retryEmail && (
          <p className="text-xs">Odkaz nedorazil? Zadejte stejnou adresu znovu a pošleme odkaz přes Firebase.</p>
        )}
        {editor('email')}
      </div>
      {verify && <VerifyEmail onVerified={() => setVerify(false)} onClose={() => setVerify(false)} />}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <strong>Dvoufázové ověření</strong>
          <button
            className={link}
            disabled={busy || !emailVerified}
            onClick={() => open(factor ? 'disable' : 'enable')}
          >
            {factor ? 'Vypnout' : 'Zapnout'}
          </button>
        </div>
        <p className="text-gray-600 dark:text-gray-300">
          {factor
            ? 'Zapnuto. Po hesle zadejte kód z aplikace.'
            : 'Po zadání hesla si vyžádáme kód z ověřovací aplikace. Po zapnutí bude potřeba nahradit dříve přidané přístupové klíče.'}
        </p>
        {editor('enable')}
        {editor('disable')}
      </div>
      <RecoverySettings key={factor?.uid} />
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <strong>Přístupové klíče (passkey)</strong>
          <button className={link} disabled={busy || !emailVerified} onClick={() => open('add')}>
            Přidat
          </button>
        </div>
        <p className="text-gray-600 dark:text-gray-300">
          {factor
            ? 'Nově přidaný ověřený klíč nahradí heslo i kód z aplikace. Starší klíče vytvořené před zapnutím dvoufázového ověření odeberte a přidejte znovu.'
            : 'Přihlaste se otiskem prstu, obličejem nebo PINem zařízení.'}
        </p>
        {!keys && (
          <button className={link} onClick={refresh}>
            Načíst klíče znovu
          </button>
        )}
        {keys?.map((k) => (
          <div key={k.id} className="flex gap-3 justify-between">
            <span className="break-all">
              {k.name} · {new Date(k.created).toLocaleDateString('cs-CZ')}
              <small className="block">
                {!k.active
                  ? 'Neaktivní po změně ověření. Odeberte a přidejte znovu.'
                  : k.lastUsed
                    ? 'Poslední použití ' + new Date(k.lastUsed).toLocaleDateString('cs-CZ')
                    : 'Zatím nepoužitý'}
              </small>
            </span>
            <button
              className={link}
              disabled={busy}
              onClick={() => {
                setSelected(k);
                open('remove');
              }}
            >
              Odebrat
            </button>
          </div>
        ))}
        {editor('add')}
        {editor('remove')}
      </div>
      {!!switchableAccounts.length && (
        <div className="space-y-2">
          <strong>Zapamatované účty v tomto prohlížeči</strong>
          {switchableAccounts.map((a) => (
            <div className="flex gap-3 justify-between" key={a.email}>
              <span className="break-all">{a.email}</span>
              <button className={link} onClick={() => forgetAccountSession(a.email)}>
                Zapomenout
              </button>
            </div>
          ))}
        </div>
      )}
      {mfa.dialog}
    </section>
  );
}
