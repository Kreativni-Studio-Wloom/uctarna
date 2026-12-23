'use client';

import { useState } from 'react';
import { Sheet, useAction, useWeb } from './ctx';

export function Report({ slug }: { slug: string }) {
  const { t } = useWeb();
  const { busy, error, run, api } = useAction();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [reason, setReason] = useState('');
  const [contact, setContact] = useState('');
  return (
    <>
      <button type="button" onClick={() => { setDone(false); setOpen(true); }}>{t.report}</button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t.reportTitle}>
        {done ? <p role="status">{t.reportDone}</p> : (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('report', { slug, reason, contact }); setDone(true); }); }}>
            <p>{t.reportText}</p>
            <label className="field"><span>{t.reportWhat}</span><textarea rows={4} required minLength={5} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <label className="field"><span>{t.reportContact}</span><input type="email" value={contact} onChange={(e) => setContact(e.target.value)} /></label>
            {error ? <p className="err" role="alert">{error}</p> : null}
            <button className="btn wide" disabled={busy}>{t.send}</button>
          </form>
        )}
      </Sheet>
    </>
  );
}
