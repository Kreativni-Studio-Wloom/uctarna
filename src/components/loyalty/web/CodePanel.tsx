'use client';

import { useEffect, useState } from 'react';
import { ean13Modules, formatCardNumber, modulesToPath } from '@/lib/loyalty/codes';
import { qrMatrix, qrPath } from '@/lib/loyalty/qr';
import { call, useWeb } from './ctx';

export const Ean = ({ number }: { number: string }) => (
  <svg className="ean" viewBox="0 0 113 44" shapeRendering="crispEdges" role="img" aria-label={formatCardNumber(number)}>
    <rect width="113" height="44" fill="#fff" /><path transform="translate(11 0)" d={modulesToPath(ean13Modules(number), 44)} fill="#000" />
  </svg>
);
export function Qr({ text, label }: { text: string; label: string }) {
  const m = qrMatrix(text);
  return <svg className="qr" viewBox={`-3 -3 ${m.size + 6} ${m.size + 6}`} shapeRendering="crispEdges" role="img" aria-label={label}><rect x="-3" y="-3" width={m.size + 6} height={m.size + 6} fill="#fff" /><path d={qrPath(m)} fill="#000" /></svg>;
}

/** Útržek s kódem pod kartou. Proměnlivý QR si každých 25 s vyžádá nový. */
export function CodePanel({ number, qr, dynamic, slug, live = true }: { number: string; qr: string; dynamic: boolean; slug: string; live?: boolean }) {
  const { t, lang } = useWeb();
  const [kind, setKind] = useState<'ean' | 'qr'>(dynamic ? 'qr' : 'ean');
  const [code, setCode] = useState(qr);
  useEffect(() => setCode(qr), [qr]);
  useEffect(() => {
    if (!dynamic || kind !== 'qr' || !live) return;
    const tick = () => { if (document.visibilityState === 'visible') call<{ qr: string }>('qr', { slug }, lang).then((r) => setCode(r.qr)).catch(() => undefined); };
    tick();
    const i = setInterval(tick, 25_000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', tick); };
  }, [dynamic, kind, slug, lang, live]);
  return (
    <section className="tear" aria-label={t.yourCode}>
      {kind === 'ean' ? <Ean number={number} /> : <Qr text={code} label={t.qr} />}
      <p className="cislo num">{formatCardNumber(number)}</p>
      <div className="seg">
        <button type="button" aria-pressed={kind === 'ean'} onClick={() => setKind('ean')}>{t.barcode}</button>
        <button type="button" aria-pressed={kind === 'qr'} onClick={() => setKind('qr')}>{t.qr}</button>
      </div>
      {dynamic && kind === 'qr' ? <p className="sm">{t.qrChanges}</p> : null}
    </section>
  );
}
