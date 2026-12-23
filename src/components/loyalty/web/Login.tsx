'use client';

import { useEffect, useRef, useState } from 'react';
import type { Account } from '@/lib/loyalty/server/account';
import { passkeysHere, useAction, useWeb } from './ctx';

const saveAccess = async (api: <T>(a: string, b?: object) => Promise<T>) => {
  const { startRegistration } = await import('@simplewebauthn/browser');
  const o = await api<{ challengeId: string; options: Parameters<typeof startRegistration>[0]['optionsJSON'] }>('passkeyOptions');
  const response = await startRegistration({ optionsJSON: o.options });
  return api<{ customer: Account }>('passkeySave', { challengeId: o.challengeId, response });
};

/** Pole na šestimístný kód z e-mailu; po poslední číslici se odešle samo. */
export function CodeForm({ otpId, email, onDone, onOther }: { otpId: string; email: string; onDone: (c: Account) => void; onOther?: () => void }) {
  const { t, lang } = useWeb();
  const { busy, error, run, api } = useAction();
  const [id, setId] = useState(otpId);
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(30);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { if (wait <= 0) return; const i = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(i); }, [wait]);
  const send = (c: string) => run(async () => {
    try { onDone((await api<{ customer: Account }>('verify', { id, code: c })).customer); } catch (e) { setCode(''); input.current?.focus(); throw e; }
  });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (code.length === 6) send(code); }}>
      <p aria-live="polite">{t.codeSent(email)}</p>
      <label className="field"><span>{t.code}</span>
        <input ref={input} className="code-in" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} disabled={busy} aria-invalid={!!error} onChange={(e) => { const c = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(c); if (c.length === 6) send(c); }} />
        <small>{t.codeHint}</small>
      </label>
      {error ? <p className="err" role="alert">{error}</p> : null}
      <div className="row between">
        <button type="button" className="lnk" disabled={wait > 0 || busy} onClick={() => run(async () => { const r = onOther ? await api<{ otpId: string }>('otp', { email, lang }) : await api<{ otpId: string }>('resend'); setId(r.otpId); setWait(45); })}>{wait > 0 ? t.resendIn(wait) : t.resend}</button>
        {onOther ? <button type="button" className="lnk" onClick={onOther}>{t.otherEmail}</button> : null}
      </div>
    </form>
  );
}

/** Přihlášení zákazníka: passkey, nebo kód z e-mailu. Nemá nic společného s účtem firmy v pokladně. */
export function Login({ next, onDone }: { next?: string; onDone: (c: Account) => void }) {
  const { t, lang } = useWeb();
  const { busy, error, run, api } = useAction();
  const [pk, setPk] = useState(false);
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  useEffect(() => setPk(passkeysHere()), []);
  if (otp) return <CodeForm otpId={otp} email={email} onDone={onDone} onOther={() => setOtp('')} />;
  return (
    <div className="stack">
      {pk ? (
        <>
          <button type="button" className="btn wide" disabled={busy} onClick={() => run(async () => {
            const { startAuthentication } = await import('@simplewebauthn/browser');
            const o = await api<{ challengeId: string; options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>('passkeyLoginOptions');
            const response = await startAuthentication({ optionsJSON: o.options });
            onDone((await api<{ customer: Account }>('passkeyLogin', { challengeId: o.challengeId, response })).customer);
          })}>{t.passkeyIn}</button>
          <p className="mut" style={{ textAlign: 'center' }}>{t.or}</p>
        </>
      ) : null}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => setOtp((await api<{ otpId: string }>('otp', { email, lang, next })).otpId)); }}>
        <label className="field"><span>{t.email}</span><input type="email" required autoComplete="email webauthn" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <button className={`btn wide${pk ? ' line' : ''}`} disabled={busy}>{t.sendCode}</button>
      </form>
      {error ? <p className="err" role="alert">{error}</p> : null}
    </div>
  );
}

/** Nabídka uložit přístup do telefonu (passkey). */
export function PasskeyOffer({ onDone, onLater }: { onDone: (c: Account) => void; onLater?: () => void }) {
  const { t } = useWeb();
  const { busy, error, run, api } = useAction();
  return (
    <div className="stack">
      <p>{t.passkeyOfferText}</p>
      <button type="button" className="btn wide" disabled={busy} onClick={() => run(async () => onDone((await saveAccess(api)).customer))}>{t.passkeyAdd}</button>
      {onLater ? <button type="button" className="lnk" onClick={onLater}>{t.later}</button> : null}
      {error ? <p className="err" role="alert">{error}</p> : null}
    </div>
  );
}
