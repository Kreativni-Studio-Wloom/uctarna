'use client';

import React, { useState } from 'react';
import { ProgramCtx, useProgram } from './data';
import { Address } from './Address';
import { Customers } from './Customers';
import { Design } from './Design';
import { Messages } from './Messages';
import { Overview } from './Overview';
import { Publish } from './Publish';
import { Rules } from './Rules';
import { Setup } from './Setup';
import { Btn, Dialog } from './ui';
import { QrBox } from './Address';
import { Finish, Start } from './Wizard';

const TABS = [['prehled', 'Přehled'], ['pravidla', 'Pravidla'], ['vzhled', 'Vzhled'], ['adresa', 'Adresa a QR'], ['zakaznici', 'Zákazníci'], ['zpravy', 'Zprávy'], ['nastaveni', 'Nastavení']] as const;
type Tab = (typeof TABS)[number][0];
const isTab = (v: string | null): v is Tab => TABS.some(([id]) => id === v);
const SAVE = { saved: 'Uloženo', dirty: 'Ukládám…', saving: 'Ukládám…', error: 'Neuloženo' };

/** Celá správa věrnostních karet. Načítá se až po otevření, pokladna o ní neví. */
export function LoyaltyAdmin({ storeId }: { storeId: string }) {
  const p = useProgram(storeId);
  const [tab, setTab] = useState<Tab>(() => { const t = typeof window === 'undefined' ? null : new URLSearchParams(location.search).get('cast'); return isTab(t) ? t : 'prehled'; });
  const [wizard, setWizard] = useState(false);
  const [publish, setPublish] = useState(false);
  const [done, setDone] = useState(false);
  const go = (t: Tab) => { setTab(t); const u = new URL(location.href); if (t === 'prehled') u.searchParams.delete('cast'); else u.searchParams.set('cast', t); history.replaceState(history.state, '', u.toString()); scrollTo({ top: 0 }); };
  const program = p.data?.program ?? null;

  if (!p.data) return <div className="space-y-4"><h2 className="text-2xl font-bold text-gray-900 dark:text-white">Věrnostní karty</h2>{p.error ? <div role="alert" className="space-y-3"><p className="text-red-700 dark:text-red-400">{p.error}</p><Btn onClick={p.reload}>Zkusit znovu</Btn></div> : <div className="animate-pulse space-y-4" aria-label="Načítám"><div className="h-11 rounded-lg bg-gray-200 dark:bg-gray-700" /><div className="h-64 rounded-xl bg-gray-200 dark:bg-gray-700" /></div>}</div>;
  if (!program || !p.draft) return <div className="text-gray-900 dark:text-white"><Start data={p} onCreated={() => setWizard(true)} /></div>;

  const status = !program.published ? 'Připravuje se' : program.status === 'active' ? 'Běží' : program.status === 'ending' ? 'Končí' : 'Vypnuto';
  const pending = p.save !== 'saved' || program.unpublishedChanges;
  return (
    <ProgramCtx value={p}>
      <div className="text-gray-900 dark:text-white">
        {wizard ? <Finish onDone={(now) => { setWizard(false); if (now) setPublish(true); }} /> : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div><h2 className="text-2xl font-bold">Věrnostní karty</h2><p className="text-sm text-gray-600 dark:text-gray-400">{status}{program.running && program.url ? <>, <a href={program.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">{program.url.replace('https://', '')}</a></> : null}</p></div>
              <div className="flex items-center gap-3"><span role="status" className={`text-sm ${p.save === 'error' ? 'text-red-700 dark:text-red-400' : 'text-gray-600 dark:text-gray-400'}`}>{p.save === 'saved' && !pending ? '' : SAVE[p.save]}</span>{pending || !program.published ? <Btn tone="main" onClick={() => setPublish(true)}>{program.published ? 'Publikovat změny' : 'Spustit program'}</Btn> : null}</div>
            </div>
            {p.save === 'error' ? <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg bg-red-50 dark:bg-red-900/30 px-4 py-2 text-sm text-red-900 dark:text-red-100"><span>{p.error || Object.values(p.errors)[0] || 'Změny se neuložily.'}</span><Btn tone="text" onClick={p.reload}>Vrátit uložený stav</Btn></div> : null}
            <nav aria-label="Věrnostní karty" className="flex gap-x-6 overflow-x-auto scrollbar-hide border-b border-gray-200 dark:border-gray-700 mb-6 -mx-4 px-4 sm:mx-0 sm:px-0">
              {TABS.map(([id, label]) => <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)} className={`shrink-0 min-h-[48px] whitespace-nowrap border-b-2 -mb-px ${tab === id ? 'border-brand-600 font-semibold' : 'border-transparent text-gray-600 dark:text-gray-400'}`}>{label}</button>)}
            </nav>
            {tab === 'prehled' ? <Overview go={go} /> : tab === 'pravidla' ? <Rules /> : tab === 'vzhled' ? <Design /> : tab === 'adresa' ? <Address /> : tab === 'zakaznici' ? <Customers /> : tab === 'zpravy' ? <Messages /> : <Setup />}
          </>
        )}
        {publish ? <Publish onClose={() => setPublish(false)} onDone={() => { const first = program.version === 0; setPublish(false); if (first) { go('prehled'); setDone(true); } }} /> : null}
        {done ? <Dialog title="Hotovo, program běží" wide onClose={() => setDone(false)}><QrBox /></Dialog> : null}
      </div>
    </ProgramCtx>
  );
}
