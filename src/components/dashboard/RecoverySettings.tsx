'use client';
import { useState } from 'react';
import { multiFactor } from 'firebase/auth';
import { useAuth } from '@/contexts/AuthContext';
import { useSecondFactor, authMessage } from '../auth/security';

export function RecoverySettings() {
  const { firebaseUser: user } = useAuth();
  const mfa = useSecondFactor();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false);
  const [password, setPassword] = useState(''),
    [error, setError] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  if (!user || !multiFactor(user).enrolledFactors.length) return null;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <strong>Záložní kódy</strong>
        <button
          type="button"
          className="font-semibold underline"
          disabled={busy}
          onClick={() => {
            setCodes([]);
            setError('');
            setPassword('');
            setOpen(!open);
          }}
        >
          {open ? 'Zavřít' : 'Vytvořit sadu'}
        </button>
      </div>
      <p className="text-gray-600 dark:text-gray-300">
        Při ztrátě telefonu potřebujete jeden záložní kód a přístup k e-mailu. Nová sada nahradí předchozí.
      </p>
      {open &&
        (codes.length ? (
          <div className="space-y-2">
            <p>Uložte si kódy mimo telefon. Po zavření je už neuvidíte.</p>
            <div className="space-y-1 select-all rounded-xl bg-black/5 p-3 font-mono text-xs">
              {codes.map((c) => (
                <div key={c}>{c}</div>
              ))}
            </div>
            <a
              className="inline-block underline"
              download="uctarna-zalozni-kody.txt"
              href={
                'data:text/plain;charset=utf-8,' +
                encodeURIComponent('Účtárna – kódy pro obnovu účtu\n' + codes.join('\n'))
              }
            >
              Stáhnout kódy
            </a>
          </div>
        ) : (
          <form
            className="space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              setBusy(true);
              setError('');
              try {
                await mfa.recheck(user, password);
                const response = await fetch('/api/account/recovery', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await user.getIdToken()) },
                  body: JSON.stringify({ action: 'generate' }),
                });
                const data = await response.json();
                if (response.ok) setCodes(data.codes);
                else setError(data.error || 'Vytvoření sady se nezdařilo.');
              } catch (e) {
                setError(authMessage(e));
              } finally {
                setBusy(false);
                setPassword('');
              }
            }}
          >
            <input
              className="w-full rounded-lg border bg-transparent p-2"
              required
              type="password"
              autoComplete="current-password"
              aria-label="Aktuální heslo"
              placeholder="Aktuální heslo"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {error && <p role="alert">{error}</p>}
            <button type="submit" disabled={busy} className="font-semibold underline">
              {busy ? 'Ověřuji…' : 'Vygenerovat deset kódů'}
            </button>
          </form>
        ))}
      {mfa.dialog}
    </div>
  );
}
