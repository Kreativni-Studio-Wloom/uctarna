'use client';

import { useEffect, useState } from 'react';
import type { ProgramConfig } from '@/lib/loyalty/config';
import { emptyCardState } from '@/lib/loyalty/config';
import { presentProgram, presentState, type ProgramFacts } from '@/lib/loyalty/present';
import { staticQr } from '@/lib/loyalty/codes';
import { CardView } from './CardView';
import { CodePanel } from './CodePanel';
import { WebProvider } from './ctx';
import { Foot, Frame, Top } from './Frame';
import { amount, DICT, unit } from './i18n';
import { ShopPage } from './ShopPage';
import { animOf } from './theme';
import { Tilt } from './Tilt';

export interface PreviewMessage { type: 'vernostni-nahled'; facts: ProgramFacts; config: ProgramConfig; screen: 'page' | 'card'; tierId?: string | null; lang?: 'cs' | 'en' }

/** Skutečné veřejné komponenty nad konceptem z editoru: co je tady, to uvidí zákazník. */
export function DraftPreview() {
  const [m, setM] = useState<PreviewMessage | null>(null);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.origin === location.origin && e.data?.type === 'vernostni-nahled') setM(e.data); };
    addEventListener('message', on);
    parent.postMessage({ type: 'vernostni-nahled-ready' }, location.origin);
    return () => removeEventListener('message', on);
  }, []);
  if (!m) return <div className="vk" />;
  const lang = m.lang ?? 'cs';
  const t = DICT[lang];
  const p = presentProgram(m.facts, m.config, lang);
  const tier = p.tiers.find((x) => x.id === m.tierId);
  const balance = p.mode === 'stamps' ? Math.max(1, Math.round(p.stampsGoal * 0.6)) : p.rewards[0] ? Math.round(p.rewards[0].cost * 0.7) : 70;
  const s = presentState(m.config, { ...emptyCardState(p.mode), balance, lifetime: tier?.threshold ?? 0 }, lang);
  return (
    <WebProvider base="" lang={lang}>
      <div onClickCapture={(e) => { if ((e.target as Element).closest('a,button[type=submit]')) e.preventDefault(); }}>
        <Frame p={p}>
          <Top p={p} base="" lang={lang} signedIn={m.screen === 'card'} />
          {m.screen === 'page' ? <><ShopPage p={p} base="" lang={lang} /><Foot p={p} base="" lang={lang} /></> : (
            <main className="cardpage"><div className="wrap two">
              <div><Tilt intensity={animOf(p.design)}><CardView p={p} face={{ name: t.namePh, balance: s.balance, unitLabel: unit(s.balance, s.unit, lang), tierId: s.tier?.id, tierName: s.tier?.name, next: s.next ? t.toReward(amount(s.next.remaining, s.unit, lang), s.next.name) : null }} /></Tilt><CodePanel number="2901234567896" qr={staticQr('ABCDEFGHJKMNPQRSTVWXAB')} dynamic={false} slug={p.slug} live={false} /></div>
              {s.next ? <section className="panel stack"><h3>{t.toReward(amount(s.next.remaining, s.unit, lang), s.next.name)}</h3><div className="bar"><i style={{ ['--v' as string]: s.ratio }} /></div></section> : null}
            </div></main>
          )}
        </Frame>
      </div>
    </WebProvider>
  );
}
