'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Check as CheckIcon, Copy, Download, Share2 } from 'lucide-react';
import type { ProgramView } from '@/lib/loyalty/server/actions';
import { LOYALTY_HOST } from '@/lib/loyalty/config';
import { qrSvg, svgUri } from '@/lib/loyalty/qr';
import { slugify } from '@/lib/loyalty/slug';
import { adminFetch, download, useAdmin } from './data';
import { Btn, Dialog, inputClass, mutedClass, Section, Text, useTask } from './ui';

interface SlugCheck { slug: string; available: boolean; reason: string | null; suggestions: string[] }

/** Volba názvu v adrese s okamžitou kontrolou dostupnosti. */
export function SlugField({ onSaved, autoSuggest }: { onSaved?: () => void; autoSuggest?: boolean }) {
  const { program, draft, run, act } = useAdmin();
  const [value, setValue] = useState(program.slug ?? (autoSuggest ? slugify(draft.name) : ''));
  const [res, setRes] = useState<SlugCheck | null>(null);
  const task = useTask();
  const clean = slugify(value);
  const same = clean === program.slug;
  useEffect(() => {
    setRes(null);
    if (!clean || same) return;
    const t = setTimeout(() => run<SlugCheck>('slug.check', { slug: clean }).then(setRes, () => undefined), 350);
    return () => clearTimeout(t);
  }, [clean, same, run]);
  const save = () => {
    if (program.slug && program.version > 0 && !confirm(`Změnit adresu na ${LOYALTY_HOST}/${clean}? Stará adresa i vytištěné QR kódy budou dál fungovat.`)) return;
    void task.run('slug', async () => { await act<{ program: ProgramView }>('slug.set', { slug: clean }); onSaved?.(); return 'Adresa je uložená.'; });
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (res?.available) save(); }}>
      <label htmlFor="slug" className="sr-only">Název v adrese</label>
      <div className="flex flex-wrap gap-2">
        <span className={`${inputClass} flex-1 min-w-[260px] flex items-center !py-0`}><span className="text-gray-600 dark:text-gray-400 whitespace-nowrap">{LOYALTY_HOST}/</span><input id="slug" value={value} maxLength={60} autoCapitalize="none" spellCheck={false} onChange={(e) => setValue(e.target.value)} onBlur={() => setValue(clean)} className="flex-1 min-w-0 bg-transparent outline-none h-10" /></span>
        {!same ? <Btn type="submit" tone="main" busy={task.busy === 'slug'} disabled={!res?.available}>Uložit adresu</Btn> : null}
      </div>
      <div className="min-h-[24px] mt-1.5 text-sm" aria-live="polite">
        {res && !same ? res.available ? <p className="text-green-800 dark:text-green-400">{value !== clean ? `Bude ${LOYALTY_HOST}/${clean}. ` : ''}Adresa je volná.</p> : (
          <p className="text-red-700 dark:text-red-400">{res.reason}{res.suggestions.length ? <span className="block text-gray-800 dark:text-gray-200">Volné: {res.suggestions.map((s) => <button key={s} type="button" onClick={() => setValue(s)} className="mr-3 underline underline-offset-4">{s}</button>)}</span> : null}</p>
        ) : null}
        {task.note}
      </div>
    </form>
  );
}

const FILES: { q: string; label: string; ext: string }[] = [
  { q: 'type=pdf&format=stojanek', label: 'Stojánek na pult, 10 × 15 cm', ext: 'pdf' },
  { q: 'type=pdf&format=samolepka', label: 'Samolepka na dveře, 10 × 10 cm', ext: 'pdf' },
  { q: 'type=pdf&format=a4', label: 'Plakát A4', ext: 'pdf' },
  { q: 'type=pdf&format=a5', label: 'Leták A5', ext: 'pdf' },
  { q: 'type=pdf&format=a6', label: 'Kartička A6', ext: 'pdf' },
  { q: 'type=png', label: 'Samotný QR kód', ext: 'png' },
  { q: 'type=svg', label: 'QR kód pro grafika', ext: 'svg' },
];

export function QrBox({ storeId }: { storeId?: string }) {
  const { program } = useAdmin();
  const page = storeId ? program.storePages[storeId] : null;
  const url = `${program.url}${page ? `/${page.slug}` : ''}`;
  const [copied, setCopied] = useState(false);
  const task = useTask();
  const src = useMemo(() => svgUri(qrSvg(url, { ecc: 'Q' })), [url]);
  const get = (f: (typeof FILES)[number]) => task.run(f.q, async () => {
    const r = await adminFetch(`/api/loyalty/qr/${program.id}?${f.q}${storeId ? `&store=${encodeURIComponent(storeId)}` : ''}`);
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? 'Soubor se nepodařilo připravit.');
    download(/filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? `qr.${f.ext}`, await r.blob());
  });
  return (
    <div className="grid sm:grid-cols-[160px_1fr] gap-6 items-start">
      <div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`QR kód na ${url}`} className="w-40 bg-white border border-gray-200" />
      </div>
      <div className="min-w-0">
        <a href={url} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4 break-all">{url.replace('https://', '')}</a>
        <div className="flex flex-wrap gap-2 mt-3">
          <Btn onClick={() => navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}>{copied ? <CheckIcon className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied ? 'Zkopírováno' : 'Kopírovat odkaz'}</Btn>
          {typeof navigator !== 'undefined' && 'share' in navigator ? <Btn onClick={() => navigator.share({ url, title: program.draft.name }).catch(() => undefined)}><Share2 className="h-4 w-4" />Sdílet</Btn> : null}
        </div>
        <ul className="mt-4 divide-y divide-gray-200 dark:divide-gray-700 border-y border-gray-200 dark:border-gray-700">
          {FILES.map((f) => <li key={f.q}><button type="button" disabled={!!task.busy} onClick={() => get(f)} className="w-full flex items-center justify-between gap-3 min-h-[44px] text-sm text-left"><span>{f.label}</span><span className="flex items-center gap-2 text-gray-600 dark:text-gray-400 uppercase text-xs">{task.busy === f.q ? 'Připravuji…' : f.ext}<Download className="h-4 w-4" /></span></button></li>)}
        </ul>
        {task.note}
      </div>
    </div>
  );
}

function StorePageDialog({ storeId, onClose }: { storeId: string; onClose: () => void }) {
  const { program, stores, act } = useAdmin();
  const store = stores.find((s) => s.id === storeId);
  const page = program.storePages[storeId];
  const [f, setF] = useState(page ?? { slug: '', name: store?.name ?? '', address: store?.address ?? '', hours: '' });
  const task = useTask();
  const save = (value: typeof f | null) => task.run('save', async () => { await act('storePage.set', { storeId, page: value }); onClose(); });
  return (
    <Dialog title={store?.name ?? 'Prodejna'} onClose={onClose} footer={<>{page ? <Btn tone="danger" className="mr-auto" onClick={() => save(null)}>Zrušit stránku</Btn> : null}<Btn onClick={onClose}>Zavřít</Btn><Btn tone="main" busy={!!task.busy} onClick={() => save(f)}>Uložit</Btn></>}>
      <Text label="Název" value={f.name} maxLength={80} onChange={(name) => setF({ ...f, name })} />
      <Text label="Název v adrese" value={f.slug} placeholder={slugify(f.name)} maxLength={60} onChange={(slug) => setF({ ...f, slug })} hint={`${LOYALTY_HOST}/${program.slug}/${slugify(f.slug || f.name)}`} />
      <Text label="Adresa" value={f.address} maxLength={200} onChange={(address) => setF({ ...f, address })} />
      <Text label="Otevírací doba" value={f.hours} rows={3} maxLength={500} onChange={(hours) => setF({ ...f, hours })} />
      {task.note}
    </Dialog>
  );
}

export function Address() {
  const { program, stores } = useAdmin();
  const [edit, setEdit] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      <Section title="Adresa stránky"><SlugField autoSuggest /></Section>
      {program.slug ? <Section title="QR kód a tisk" hint={program.version ? undefined : 'Stránka začne fungovat po publikování. Tisknout můžete už teď.'}><QrBox /></Section> : null}
      {program.slug ? (
        <Section title="Stránky prodejen" hint="Vlastní QR kód ukáže, kde se zákazníci registrují.">
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {program.storeIds.map((id) => { const p = program.storePages[id]; return (
              <li key={id} className="flex flex-wrap items-center justify-between gap-3 py-2"><div className="min-w-0"><p className="font-medium">{stores.find((s) => s.id === id)?.name}</p>{p ? <p className={mutedClass}>/{program.slug}/{p.slug}</p> : null}</div><div className="flex gap-2">{p ? <Btn onClick={() => setQr(id)}>QR a tisk</Btn> : null}<Btn onClick={() => setEdit(id)}>{p ? 'Upravit' : 'Založit stránku'}</Btn></div></li>
            ); })}
          </ul>
        </Section>
      ) : null}
      {edit ? <StorePageDialog storeId={edit} onClose={() => setEdit(null)} /> : null}
      {qr ? <Dialog title={program.storePages[qr]?.name ?? 'QR'} wide onClose={() => setQr(null)}><QrBox storeId={qr} /></Dialog> : null}
    </div>
  );
}
