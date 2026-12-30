'use client';
import { useState, useRef } from 'react';
import dynamic from 'next/dynamic';
import QRCode from 'react-qr-code';
import { Mail, QrCode, ScanBarcode, X, CheckCircle2 } from 'lucide-react';
import { authHeaders } from '@/lib/authHeaders';
import { useHardwareScanner } from '@/hooks/useHardwareScanner';
import { notifyStoreSalesChanged } from '@/lib/employees/storeDataClient';
import { formatBalance } from '@/lib/loyalty/units';
import { loyaltyReturn, type ReturnBasis } from '@/lib/loyalty/returns';
import { returnCents, type ReturnLine } from '@/lib/receiptReturn';
import { loadBarcodeScanner } from './scanner/lazy';

const Scanner = dynamic(loadBarcodeScanner, { ssr: false });
type Scope = { storeId: string; ownerUid: string };
const button =
  'flex items-center justify-center gap-2 rounded-xl py-3 px-3 text-sm font-medium disabled:opacity-50';
const primary = button + ' bg-blue-600 text-white hover:bg-blue-700';
const secondary = button + ' bg-gray-100 dark:bg-gray-700 hover:opacity-80';
const field =
  'min-w-0 flex-1 border border-gray-300 dark:border-gray-600 rounded-xl px-3 py-2 bg-transparent';
async function request<T>(body: object): Promise<T> {
  const response = await fetch('/api/receipts', {
    method: 'POST',
    headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Akce se nezdařila.');
  return data;
}
export function ReceiptShare(scope: Scope & { saleId: string }) {
  const [mode, setMode] = useState<'qr' | 'email'>();
  const [url, setUrl] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function share(address?: string) {
    setBusy(true);
    setMessage('');
    try {
      const result = await request<{ url?: string }>({ ...scope, action: 'share', email: address });
      if (result.url) setUrl(result.url);
      else {
        setMessage('Účtenka odeslána na ' + address);
        setEmail('');
      }
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3 text-gray-900 dark:text-white">
      <div className="grid grid-cols-2 gap-2">
        <button
          className={mode === 'qr' ? primary : secondary}
          disabled={busy}
          onClick={() => {
            setMode('qr');
            setMessage('');
            if (!url) void share();
          }}
        >
          <QrCode size={18} />
          Ukázat QR
        </button>
        <button
          className={mode === 'email' ? primary : secondary}
          disabled={busy}
          onClick={() => {
            setMode('email');
            setMessage('');
          }}
        >
          <Mail size={18} />
          E-mailem
        </button>
      </div>
      {mode === 'qr' && url && (
        <div className="text-center">
          <div className="inline-block bg-white p-4 rounded-xl">
            <QRCode size={200} value={url} />
          </div>
          <p className="text-sm">Naskenujte fotoaparátem telefonu</p>
        </div>
      )}
      {mode === 'email' && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void share(email.trim());
          }}
        >
          <input
            autoFocus
            type="email"
            autoComplete="off"
            maxLength={254}
            aria-label="E-mail zákazníka"
            placeholder="E-mail zákazníka"
            required
            className={field}
            disabled={busy}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setMessage('');
            }}
          />
          <button className={primary} disabled={busy}>
            Odeslat
          </button>
        </form>
      )}
      <div role="status" className="text-sm break-words">
        {busy ? 'Chvilku prosím…' : message}
      </div>
      {mode && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Kdokoli s odkazem může účtenku otevřít bez přihlášení po dobu jednoho roku.
        </p>
      )}
    </div>
  );
}
type Found = {
  saleId: string;
  version: string;
  number: string;
  date?: string;
  lines: ReturnLine[];
  loyalty: ReturnBasis | null;
};
const czk = (cents: number) => (cents / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });
export function ReceiptReturn({
  storeId,
  ownerUid,
  close,
  manual,
}: Scope & { close: () => void; manual: () => void }) {
  const [code, setCode] = useState('');
  const [camera, setCamera] = useState(false);
  const [found, setFound] = useState<Found>();
  const [counts, setCounts] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState('');
  const [balance, setBalance] = useState<number>();
  const change = found?.loyalty ? loyaltyReturn(found.loyalty, found.lines, counts) : null;
  const amount = found?.lines.reduce((s, l, i) => s + returnCents(l, counts[i]), 0) ?? 0;
  async function lookup(value: string) {
    if (lock.current) return;
    lock.current = true;
    setCamera(false);
    setError('');
    setBusy(true);
    setCode(value);
    try {
      const data = await request<Found>({ storeId, ownerUid, action: 'lookup', code: value.trim() });
      setCounts(data.lines.map(() => 0));
      setFound(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  useHardwareScanner((value) => void lookup(value), !camera && !found && !busy);
  async function refund() {
    if (!found || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await request<{ number: string; balance?: number }>({
        storeId,
        ownerUid,
        action: 'refund',
        saleId: found.saleId,
        version: found.version,
        counts,
        amount,
      });
      setBalance(result.balance);
      setDone(result.number);
      notifyStoreSalesChanged(storeId);
    } catch (e) {
      setError((e as Error).message + ' Před výplatou zkontrolujte Doklady.');
      setConfirm(false);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (camera)
    return (
      <Scanner
        mode="single"
        title="Načíst EAN účtenky"
        onClose={() => setCamera(false)}
        onCode={(value) => {
          void lookup(value);
          return { status: 'done' };
        }}
      />
    );
  return (
    <div className="fixed inset-0 z-[85] grid place-items-center bg-black/50 p-3 text-gray-900 dark:text-white">
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Vratka"
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white dark:bg-gray-800 p-5 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-lg">
            {done ? 'Vratka uložena' : confirm ? 'Potvrdit vratku' : 'Vratka'}
          </h2>
          <button className="p-2" disabled={busy} aria-label="Zavřít" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {done ? (
          <>
            <CheckCircle2 className="text-emerald-500" size={32} />
            {amount ? (
              <p>
                Vyplaťte zákazníkovi <b>{czk(amount)}</b> v hotovosti.
              </p>
            ) : (
              <p>Bez výplaty hotovosti.</p>
            )}
            {found?.loyalty && balance !== undefined && (
              <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200">
                Nový zůstatek na kartě <b>{formatBalance(balance, found.loyalty.unit)}</b>
              </p>
            )}
            <p className="text-sm">Doklad {done} najdete v Dokladech.</p>
            <button className={primary + ' w-full'} onClick={close}>
              Hotovo
            </button>
          </>
        ) : !found ? (
          <>
            <button className={primary + ' w-full'} disabled={busy} onClick={() => setCamera(true)}>
              <ScanBarcode />
              Naskenovat účtenku
            </button>
            <p className="text-sm">Použijte čtečku nebo zadejte EAN či ID dokladu.</p>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void lookup(code);
              }}
            >
              <input
                className={field}
                data-scanner-input
                aria-label="EAN nebo ID dokladu"
                placeholder="EAN nebo ID"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <button className={secondary} disabled={busy}>
                {busy ? 'Hledám…' : 'Načíst'}
              </button>
            </form>
            <button className={secondary + ' w-full'} disabled={busy} onClick={manual}>
              Vrátit ručně bez účtenky
            </button>
          </>
        ) : (
          <>
            <p className="text-sm">
              Doklad <b>{found.number}</b>{' '}
              {found.date && ' · ' + new Date(found.date).toLocaleString('cs-CZ')}
            </p>
            <div className="divide-y dark:divide-gray-700">
              {found.lines.map((l, i) => {
                const max = l.quantity - l.used;
                const count = counts[i];
                if (confirm && !count) return null;
                const update = (n: number) => setCounts((old) => old.map((v, j) => (j === i ? n : v)));
                return (
                  <div className="flex items-center gap-3 py-3" key={i}>
                    <label className="flex items-center gap-3 flex-1 min-w-0 break-words">
                      {!confirm && (
                        <input
                          className="h-5 w-5 shrink-0"
                          type="checkbox"
                          disabled={!max}
                          checked={count > 0}
                          onChange={() => update(count ? 0 : 1)}
                        />
                      )}
                      <span>
                        {l.name}
                        <small className="block text-gray-500 dark:text-gray-400">
                          {confirm ? count + ' ks' : max ? 'K vrácení ' + max + ' ks' : 'Již vráceno'}
                        </small>
                      </span>
                    </label>
                    <div className="text-right text-sm font-medium">
                      {czk(returnCents(l, count || max))}
                      {!confirm && count > 0 && max > 1 && (
                        <div className="mt-1 flex items-center gap-2">
                          <button
                            className={secondary}
                            aria-label="Ubrat kus"
                            onClick={() => update(count - 1)}
                          >
                            −
                          </button>
                          {count}
                          <button
                            className={secondary}
                            aria-label="Přidat kus"
                            disabled={count >= max}
                            onClick={() => update(count + 1)}
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {found.loyalty && change && (
              <div
                aria-live="polite"
                className="space-y-1 rounded-xl bg-gray-50 p-3 text-sm dark:bg-gray-700"
              >
                <p className="font-medium">Věrnostní karta</p>
                {change.earned + change.bonus > 0 && (
                  <p>
                    Odečteme za nákup <b>{formatBalance(change.earned + change.bonus, found.loyalty.unit)}</b>
                  </p>
                )}
                {change.spent > 0 && (
                  <p>
                    Vrátíme na kartu <b>{formatBalance(change.spent, found.loyalty.unit)}</b>
                  </p>
                )}
                {!change.earned && !change.bonus && !change.spent && <p>Zůstatek se nezmění.</p>}
              </div>
            )}
            <div className="sticky bottom-0 bg-white dark:bg-gray-800 space-y-2 py-2">
              <button
                disabled={busy || (!amount && !(found.loyalty && counts.some(Boolean)))}
                className={primary + ' w-full'}
                onClick={() => (confirm ? void refund() : setConfirm(true))}
              >
                {busy
                  ? 'Ukládám…'
                  : !amount && found.loyalty
                    ? confirm
                      ? 'Potvrdit vratku bez výplaty'
                      : 'Vrátit bez výplaty'
                    : confirm
                      ? 'Potvrdit výplatu v hotovosti · ' + czk(amount)
                      : 'Vrátit v hotovosti · ' + czk(amount)}
              </button>
              <button
                className={secondary + ' w-full'}
                disabled={busy}
                onClick={() => {
                  setError('');
                  if (confirm) setConfirm(false);
                  else setFound(undefined);
                }}
              >
                Zpět
              </button>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-300">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
