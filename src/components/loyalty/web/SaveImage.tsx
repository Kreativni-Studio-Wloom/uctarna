'use client';

import { useEffect, useState } from 'react';
import type { CustomerCard } from '@/lib/loyalty/server/view';
import { isIos, Sheet, useWeb } from './ctx';

/** Karta jako obrázek do galerie. Na iPhonu přes sdílení, jinde stažením. */
export function SaveImage({ card, open, onClose }: { card: CustomerCard; open: boolean; onClose: () => void }) {
  const { t } = useWeb();
  const [format, setFormat] = useState<'card' | 'phone'>('card');
  const [name, setName] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const [hold, setHold] = useState(false);
  const url = `/api/loyalty/image/gallery?slug=${card.slug}&format=${format}&name=${name ? 1 : 0}`;
  useEffect(() => {
    if (!open) return;
    let alive = true;
    let u = '';
    setSrc(''); setFile(null); setFailed(false); setHold(false);
    fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error()))).then((b) => { if (!alive) return; u = URL.createObjectURL(b); setSrc(u); setFile(new File([b], `vernostni-karta-${card.slug}.png`, { type: 'image/png' })); }).catch(() => alive && setFailed(true));
    return () => { alive = false; if (u) URL.revokeObjectURL(u); };
  }, [open, url, card.slug]);
  const share = isIos();
  const save = async () => {
    if (!file) return;
    if (share && navigator.canShare?.({ files: [file] })) {
      // Zrušené sdílení není chyba.
      try { await navigator.share({ files: [file] }); } catch (e) { if ((e as Error).name !== 'AbortError') setHold(true); }
      return;
    }
    if (share) return setHold(true);
    const a = document.createElement('a');
    a.href = src; a.download = file.name; a.click();
  };
  return (
    <Sheet open={open} onClose={onClose} title={t.saveImage}>
      <p>{t.saveImageLead}</p>
      <div className="seg" style={{ justifyContent: 'flex-start' }}>
        {(['card', 'phone'] as const).map((f) => <button key={f} type="button" aria-pressed={format === f} onClick={() => setFormat(f)} style={{ color: 'inherit', borderColor: format === f ? 'currentColor' : 'transparent' }}>{f === 'card' ? t.formatCard : t.formatPhone}</button>)}
      </div>
      <div style={{ display: 'grid', placeItems: 'center', minHeight: 230 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {src ? <img src={src} alt={t.saveImage} style={{ maxHeight: '44dvh', borderRadius: format === 'card' ? 12 : 18 }} /> : failed ? <p className="err">{t.failed}</p> : <div className="skel" style={{ width: format === 'card' ? '100%' : 130, aspectRatio: format === 'card' ? '1.586' : '9/16' }} />}
      </div>
      {format === 'phone' ? <p className="mut sm">{t.formatPhoneHint}</p> : null}
      <label className="check"><input type="checkbox" checked={name} onChange={(e) => setName(e.target.checked)} /><span>{t.showName}</span></label>
      {hold ? <p role="status"><b>{t.holdHint}</b></p> : null}
      <button type="button" className="btn wide" disabled={!file} onClick={save}>{share ? t.shareSave : t.download}</button>
      {share && !hold ? <p className="mut sm">{t.shareSaveHint}</p> : null}
      <a className="lnk sm" href={`/api/loyalty/image/code?slug=${card.slug}&type=${card.dynamicQr ? 'ean' : 'qr'}`} download={`kod-${card.slug}.png`}>{t.onlyCode}</a>
    </Sheet>
  );
}
