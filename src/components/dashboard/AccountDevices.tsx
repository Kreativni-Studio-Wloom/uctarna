'use client';
import { useEffect, useState } from 'react';
import { signOut } from 'firebase/auth';
import { MonitorSmartphone } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import { deviceAction, type DeviceLogin } from '@/lib/accountDevicesClient';
import { authMessage, useSecondFactor } from '@/components/auth/security';

export function AccountDevices() {
  const { firebaseUser: user } = useAuth();
  const [items, setItems] = useState<DeviceLogin[]>();
  const [revision, refresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mfa = useSecondFactor();

  useEffect(() => {
    if (!user) return;
    let stale = false;
    setFailed(false);
    setItems(undefined);
    void deviceAction(user, 'list')
      .then((result) => {
        if (!stale) setItems(result.items ?? []);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [user, revision]);

  if (!user) return null;

  async function revoke(event: React.FormEvent) {
    event.preventDefault();
    if (!user || busy) return;
    setError('');
    setBusy(true);
    let checked = false;
    let revoked = false;
    try {
      await mfa.recheck(user, password);
      checked = true;
      await deviceAction(user, 'revoke');
      revoked = true;
      if (auth.currentUser === user) await signOut(auth);
    } catch (e) {
      setError(
        revoked
          ? 'Relace byly zrušeny. Odhlaste se ještě v tomto prohlížeči.'
          : checked
            ? 'Odhlášení se nepodařilo potvrdit. Zkontrolujte připojení a zkuste to znovu.'
            : authMessage(e),
      );
    } finally {
      setBusy(false);
      setPassword('');
    }
  }

  return (
    <section className="space-y-3 text-sm text-gray-800 dark:text-gray-100">
      <div className="flex items-center justify-between gap-3">
        <h4 className="flex items-center gap-2 font-semibold">
          <MonitorSmartphone size={18} />
          Přihlášení zařízení
        </h4>
        <button
          type="button"
          className="shrink-0 font-medium text-brand-700 hover:underline dark:text-brand-300"
          onClick={() => refresh((v) => v + 1)}
        >
          Obnovit
        </button>
      </div>
      <p className="text-gray-600 dark:text-gray-400">
        Poslední přihlášení v prohlížečích za 90 dní. Historie ukazuje až 20 záznamů, včetně odhlášených zařízení.
      </p>
      {failed ? (
        <p role="alert">Historie není dostupná. Zkuste ji obnovit.</p>
      ) : !items ? (
        <p role="status">Načítám přihlášení…</p>
      ) : !items.length ? (
        <p>Zatím bez záznamů.</p>
      ) : (
        <ul className="max-h-52 divide-y overflow-auto rounded-xl border px-3 dark:divide-gray-700 dark:border-gray-700">
          {items.map((item, i) => (
            <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3" key={i}>
              <span className="font-medium">
                {item.label}{' '}
                {item.current && <span className="text-xs text-brand-700 dark:text-brand-300">· Tento prohlížeč</span>}
              </span>
              <time
                className="text-xs text-gray-600 dark:text-gray-400"
                dateTime={new Date(item.signedIn).toISOString()}
              >
                {new Date(item.signedIn).toLocaleString('cs-CZ', { dateStyle: 'medium', timeStyle: 'short' })}
              </time>
            </li>
          ))}
        </ul>
      )}
      {!confirm ? (
        <button
          type="button"
          className="font-medium text-red-700 hover:underline dark:text-red-400"
          onClick={() => setConfirm(true)}
        >
          Odhlásit všechna zařízení
        </button>
      ) : (
        <form className="space-y-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900/50" onSubmit={revoke}>
          <p>
            Odhlásíte i tento prohlížeč. Na ostatních zařízeních může přístup platit ještě hodinu. Data uložená offline
            se nesmažou.
          </p>
          <label className="block">
            Aktuální heslo
            <input
              required
              type="password"
              autoComplete="current-password"
              className="mt-1 w-full rounded-lg border border-gray-300 bg-transparent p-2.5 dark:border-gray-600"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="text-red-700 dark:text-red-400">
              {error}
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <button disabled={busy} className="rounded-lg bg-red-700 px-3 py-2 text-white disabled:opacity-50">
              {busy ? 'Ověřuji…' : 'Odhlásit všude'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirm(false);
                setError('');
                setPassword('');
              }}
            >
              Zrušit
            </button>
          </div>
        </form>
      )}
      {mfa.dialog}
    </section>
  );
}
