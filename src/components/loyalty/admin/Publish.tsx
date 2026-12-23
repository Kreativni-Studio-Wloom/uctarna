'use client';

import React, { useEffect, useState } from 'react';
import type { PublishCheck } from '@/lib/loyalty/server/programs';
import { useAdmin } from './data';
import { Btn, Check, Dialog, Empty, Num, Pick, useTask } from './ui';

export function Publish({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { run, act, persist, program, draft } = useAdmin();
  const [c, setC] = useState<PublishCheck | null>(null);
  const [agree, setAgree] = useState(false);
  const [notify, setNotify] = useState(true);
  const [transition, setTransition] = useState<'convert' | 'finish'>('convert');
  const [days, setDays] = useState<number | null>(30);
  const task = useTask();
  const { setError } = task;
  useEffect(() => { void (async () => { try { if (!(await persist())) throw new Error('Nejdřív opravte označená pole.'); setC(await run<PublishCheck>('program.check')); } catch (e) { setError((e as Error).message); } })(); }, [persist, run, setError]);
  const bad = c?.issues.filter((i) => i.level === 'error') ?? [];
  const go = () => task.run('go', async () => { await act('program.publish', { acceptAgreement: agree || undefined, notify, transition, transitionDays: days || 30 }); onDone(); });
  return (
    <Dialog title={program.version ? 'Publikovat změny' : 'Spustit věrnostní karty'} onClose={onClose} footer={<><Btn onClick={onClose}>Zrušit</Btn><Btn tone="main" busy={task.busy === 'go'} disabled={!c || !!c.blockers.length || (c.needsAgreement && !agree)} onClick={go}>{program.version ? 'Publikovat' : 'Spustit'}</Btn></>}>
      {!c ? task.note ?? <Empty>Kontroluji…</Empty> : (
        <>
          {c.blockers.length ? <div role="alert" className="text-sm text-red-800 dark:text-red-300"><p className="font-semibold">Ještě chybí:</p><ul className="list-disc pl-5">{c.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div> : <p>{program.version ? 'Zákazníci uvidí nový vzhled i pravidla hned.' : `Stránka začne fungovat na vernostni.uctarna.eu/${program.slug} a pokladna začne načítat karty.`}</p>}
          {bad.length ? <ul className="text-sm text-amber-900 dark:text-amber-200 list-disc pl-5">{bad.map((i) => <li key={i.message}>{i.message}</li>)}</ul> : null}
          {c.changedRules.length && program.members ? (
            <div className="space-y-4">
              <p className="text-sm">Mění se {c.changedRules.join(', ')}. Zákazníků s kartou je {program.members.toLocaleString('cs-CZ')}.</p>
              <Pick label="Rozpracované karty" value={transition} onChange={setTransition} options={[{ id: 'convert', label: 'Převést na nová pravidla hned' }, { id: 'finish', label: 'Nechat doběhnout podle starých' }]} />
              {transition === 'finish' ? <Num inline label="Jak dlouho" min={1} max={365} value={days} onChange={setDays} unit="dní" /> : null}
              <Check label="Dát zákazníkům vědět e-mailem" checked={notify} onChange={setNotify} />
            </div>
          ) : null}
          {c.needsAgreement ? <Check checked={agree} onChange={setAgree} label={<>Souhlasím s <a className="underline" href="/vernostni-karty-podminky" target="_blank" rel="noreferrer">podmínkami věrnostních karet</a> včetně zpracování údajů zákazníků. Za pravidla programu odpovídá {(draft.terms.operator.name || 'moje firma').replace(/\.$/, '')}.</>} /> : null}
          {task.note}
        </>
      )}
    </Dialog>
  );
}
