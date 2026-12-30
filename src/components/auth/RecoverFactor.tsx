'use client';
import { useState } from 'react';
export function RecoverFactor({ address, cancel }: { address: string; cancel: (message: string) => void }) {
  const [backup, setBackup] = useState(''),
    [pin, setPin] = useState(''),
    [error, setError] = useState('');
  const [sent, setSent] = useState(false),
    [busy, setBusy] = useState(false);
  return (
    <form
      role="dialog"
      aria-modal="true"
      aria-label="Obnova přístupu"
      className="w-full max-w-sm rounded-2xl bg-white text-gray-900 p-6 space-y-4 text-sm"
      onClick={(e) => e.stopPropagation()}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError('');
        try {
          const res = await fetch('/api/account/recovery', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: sent ? 'recover' : 'send', email: address, backup, pin }),
          });
          const data = await res.json();
          if (!res.ok) setError(data.error || 'Kód není platný.');
          else if (sent) cancel('Obnova proběhla. Přihlaste se znovu heslem a nastavte si dvoufázové ověření.');
          else setSent(true);
        } catch {
          setError('Zkontrolujte připojení.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-lg font-semibold">Obnova přístupu</h2>
      <p>
        Po potvrzení vypneme dvoufázové ověření, odebereme přístupové i záložní klíče a ukončíme obnovování přihlášení
        na všech zařízeních.
      </p>
      {sent ? (
        <label className="block">
          Osmimístný kód zaslaný na {address}
          <input
            required
            className="w-full rounded-lg border p-3 mt-2"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{8}"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
          />
        </label>
      ) : (
        <label className="block">
          Záložní kód z uložené sady
          <input
            required
            autoFocus
            autoComplete="off"
            className="w-full rounded-lg border p-3 mt-2"
            maxLength={50}
            value={backup}
            onChange={(e) => setBackup(e.target.value)}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between">
        <button disabled={busy} type="button" onClick={() => cancel('Obnova zrušena.')}>
          Zrušit
        </button>
        <button disabled={busy} className="rounded-lg bg-gray-900 text-white px-3 py-2">
          {sent ? 'Potvrdit obnovu' : 'Poslat kód na e-mail'}
        </button>
      </div>
    </form>
  );
}
