'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, MapPin, Play, X } from 'lucide-react';
import { getPrinterStatus } from '@/lib/receiptPrinter';
import { saveTourRun, type TourRun } from '@/lib/onboarding';
import type { Store } from '@/types';
import { Scene, sceneTone } from './scenes';
import { printStepText, tourSteps, type TourSettingsTab, type TourView } from './steps';
import css from './onboarding.module.css';

/** Hlavička (64) a lišta záložek (57) drží nahoře; prvek se posune těsně pod ně. */
const TOP = 136;
const GAP = 14;
const EDGE = 12;
const MOBILE = 768;

interface Layout {
  hole: { x: number; y: number; w: number; h: number } | null;
  card: { x: number; y: number };
  /** Karta se vedle prvku vešla, aniž by ho zakryla. */
  fits: boolean;
}

/** Karta vedle zvýrazněného prvku; na mobilu vždy dole, aby byla pod palcem. */
function computeLayout(target: Element | null, card: { w: number; h: number }): Layout {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const maxX = Math.max(EDGE, vw - card.w - EDGE);
  const maxY = Math.max(EDGE, vh - card.h - EDGE);
  const center = { x: (vw - card.w) / 2, y: Math.max(EDGE, (vh - card.h) / 2) };
  if (!target) return { hole: null, fits: true, card: vw < MOBILE ? { x: center.x, y: maxY } : center };

  const r = target.getBoundingClientRect();
  const pad = 6;
  const left = Math.max(4, r.left - pad);
  const top = Math.max(4, r.top - pad);
  const hole = { x: left, y: top, w: Math.min(vw - 4, r.right + pad) - left, h: r.bottom + pad - top };
  if (vw < MOBILE) {
    const y = maxY;
    hole.h = Math.min(hole.h, y - GAP - hole.y);
    return { hole: hole.h >= 40 ? hole : null, fits: top >= TOP - pad - 1 && hole.h >= r.height, card: { x: center.x, y } };
  }

  const clamp = (v: number, max: number) => Math.min(Math.max(EDGE, v), max);
  const alongX = clamp(hole.x, maxX);
  const alongY = clamp(hole.y, maxY);
  const right = hole.x + hole.w + GAP;
  const below = hole.y + hole.h + GAP;
  const spot =
    right <= maxX ? { x: right, y: alongY }
    : below <= maxY ? { x: hole.w > card.w ? alongX : clamp(hole.x + hole.w - card.w, maxX), y: below }
    : hole.x - GAP - card.w >= EDGE ? { x: hole.x - GAP - card.w, y: alongY }
    : null;
  return { hole, fits: !!spot && top >= TOP - pad - 1 && r.bottom <= vh, card: spot ?? { x: maxX, y: maxY } };
}

const sameLayout = (a: Layout | null, b: Layout) =>
  !!a && Math.abs(a.card.x - b.card.x) < 0.5 && Math.abs(a.card.y - b.card.y) < 0.5 && !a.hole === !b.hole &&
  (!a.hole || !b.hole || (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(a.hole![k] - b.hole![k]) < 0.5));

interface TourProps {
  store: Store;
  run: TourRun;
  onRun: (run: TourRun | null) => void;
  /** Přepne pohled prodejny, případně záložku nastavení. */
  onNavigate: (view: TourView, tab?: TourSettingsTab) => void;
}

/** Průvodce nad skutečnou pokladnou: posvítí na prvek a vedle něj ukáže krátkou scénu s vysvětlením. */
export default function Tour({ store, run, onRun, onNavigate }: TourProps) {
  const bistro = store.type === 'bistro';
  const steps = useMemo(() => tourSteps(store.type), [store.type]);
  const index = Math.max(0, steps.findIndex((s) => s.id === run.step));
  const step = steps[index];
  const last = index === steps.length - 1;
  const first = index === 0;
  const { paused } = run;
  const reduce = useReducedMotion();

  const cardRef = useRef<HTMLDivElement>(null);
  const directionRef = useRef(1);
  const touchRef = useRef<{ x: number; y: number } | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [printText] = useState(() => printStepText(getPrinterStatus()));

  const navigateRef = useRef(onNavigate);
  navigateRef.current = onNavigate;

  const go = useCallback((to: number) => {
    const next = steps[to];
    if (!next) return;
    directionRef.current = to >= index ? 1 : -1;
    onRun({ storeId: store.id, step: next.id, paused: false });
  }, [index, onRun, steps, store.id]);
  const end = useCallback(() => onRun(null), [onRun]);

  useEffect(() => saveTourRun(run), [run]);

  // Otevřít místo, o kterém krok mluví (i po návratu z vlastního zkoušení).
  useEffect(() => {
    if (!paused && step.view) navigateRef.current(step.view, step.tab);
  }, [step, paused]);

  // Sledování prvku: pohledy se načítají postupně a obsah nad prvkem ještě mění výšku.
  useEffect(() => {
    if (paused) return;
    let frame = 0;
    let settledUntil = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const card = cardRef.current;
      if (!card) return;
      const el = step.target ? document.querySelector(`[data-tour="${step.target}"]`) : null;
      const visible = el && el.getClientRects().length > 0 ? el : null;
      const size = { w: card.offsetWidth, h: card.offsetHeight };
      if (visible) {
        const now = performance.now();
        if (!settledUntil) {
          settledUntil = now + 1500;
          visible.scrollIntoView({ block: 'nearest', inline: 'center' });
        }
        // Posouvá se, jen když by karta prvek zakryla; jinak zůstane pokladna, jak je.
        if (now < settledUntil && !computeLayout(visible, size).fits) {
          const off = visible.getBoundingClientRect().top - TOP;
          if (Math.abs(off) > 2) window.scrollBy({ top: off, behavior: 'auto' });
        }
      }
      const next = computeLayout(visible, size);
      setLayout((prev) => (sameLayout(prev, next) ? prev : next));
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [step, paused]);

  // Nový krok přečte i čtečka obrazovky a klávesnice zůstane v kartě.
  useEffect(() => {
    if (!paused) cardRef.current?.focus({ preventScroll: true });
  }, [step, paused]);

  useEffect(() => {
    if (paused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') end();
      else if (e.key === 'ArrowRight' && !last) go(index + 1);
      else if (e.key === 'ArrowLeft') go(index - 1);
      else if (e.key === 'Tab') {
        const items = Array.from(cardRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
        if (!items.length) return;
        const at = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
        return;
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [end, go, index, last, paused]);

  const tryIt = () => {
    const el = step.target ? document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`) : null;
    onRun({ ...run, step: step.id, paused: true });
    if (!step.tryIt || !el) return;
    if (step.tryIt.act === 'click') el.click();
    if (step.tryIt.act === 'focus') el.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
  };

  if (paused) {
    return createPortal(
      <motion.div
        initial={reduce ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="fixed right-3 z-40 flex items-center rounded-2xl bg-[#24103a] p-1.5 text-white shadow-2xl sm:right-5"
        style={{ bottom: 'calc(92px + env(safe-area-inset-bottom))' }}
      >
        <button type="button" onClick={() => go(last ? index : index + 1)} className={`${css.primary} flex items-center gap-2 px-4 text-sm`}>
          <Play className="h-4 w-4" fill="currentColor" aria-hidden="true" /> Pokračovat v průvodci
        </button>
        <button type="button" onClick={end} aria-label="Ukončit průvodce" className={`${css.plain} grid place-items-center rounded-xl text-white/80 hover:text-white`}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </motion.div>,
      document.body
    );
  }

  const move = reduce || !layout ? { duration: 0 } : { type: 'spring' as const, stiffness: 260, damping: 30 };
  const hole = layout?.hole;
  const text = step.id === 'tisk' ? printText : step.text;

  return (
    <>
      {/* Místo pod obsahem, aby šel i spodní prvek posunout nad kartu. */}
      <div aria-hidden="true" className="h-[80vh]" />
      {createPortal(
        <div className="fixed inset-0 z-[90] overflow-hidden" onWheel={(e) => e.stopPropagation()}>
          {/* Stín kolem prvku. Bez prvku se díra stáhne do středu a ztmaví se vše. */}
          <motion.div
            className="absolute left-0 top-0 rounded-2xl"
            style={{ boxShadow: '0 0 0 200vmax rgb(23 10 38 / .62)' }}
            initial={false}
            animate={
              hole
                ? { x: hole.x, y: hole.y, width: hole.w, height: hole.h }
                : { x: window.innerWidth / 2, y: window.innerHeight / 2, width: 0, height: 0 }
            }
            transition={move}
          >
            {hole && (
              <motion.div
                key={step.id}
                className="absolute inset-0 rounded-2xl ring-[3px] ring-[#ffc83d]"
                initial={reduce ? false : { opacity: 0, scale: 1.12 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: reduce ? 0 : 0.18, type: 'spring', stiffness: 300, damping: 16 }}
              />
            )}
          </motion.div>
          {hole && step.tryIt && (
            <div className="absolute cursor-pointer" style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }} onClick={tryIt} />
          )}

          <motion.div
            ref={cardRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="pruvodce-nadpis"
            aria-describedby="pruvodce-text"
            tabIndex={-1}
            className="absolute left-0 top-0 flex max-h-[calc(100%-24px)] w-[calc(100%-24px)] max-w-[384px] flex-col overflow-y-auto rounded-3xl bg-white shadow-2xl outline-none dark:bg-gray-800"
            initial={false}
            animate={{ x: layout?.card.x ?? 0, y: layout?.card.y ?? 0, opacity: layout ? 1 : 0 }}
            transition={{ ...move, opacity: { duration: 0.2 } }}
            onTouchStart={(e) => { touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={(e) => {
              const from = touchRef.current;
              touchRef.current = null;
              if (!from) return;
              const dx = e.changedTouches[0].clientX - from.x;
              const dy = e.changedTouches[0].clientY - from.y;
              if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
              if (dx < 0 && !last) go(index + 1);
              if (dx > 0) go(index - 1);
            }}
          >
            <div className={`${css[sceneTone(step.id)]} shrink-0 transition-colors duration-300`}>
              <div className="flex items-center gap-2 pl-4 pr-2 pt-1">
                <div className="flex flex-1" role="group" aria-label={`Krok ${index + 1} z ${steps.length}`}>
                  {steps.map((s, i) => (
                    <button key={s.id} type="button" onClick={() => go(i)} aria-label={s.title} aria-current={i === index ? 'step' : undefined} title={s.title} data-on={i <= index} className={css.seg}><i /></button>
                  ))}
                </div>
                {!last && <button type="button" onClick={end} className="px-2 text-sm font-semibold opacity-85 hover:opacity-100">Ukončit</button>}
              </div>
              <Scene key={step.id} id={step.id} storeName={store.name} bistro={bistro} storeType={store.type} />
            </div>

            <motion.div
              key={step.id}
              className="px-5 pt-4"
              initial={reduce ? false : { opacity: 0, x: directionRef.current * 22 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
            >
              <h2 id="pruvodce-nadpis" className={`${css.title} text-[23px] text-gray-900 dark:text-white`}>{step.title}</h2>
              <p id="pruvodce-text" className="mt-2 text-[15px] leading-[1.45] text-gray-600 dark:text-gray-300">{text}</p>
              {step.where && (
                <p className={`${css.where} mt-2 flex items-start gap-1.5 text-[13px] leading-[1.4] text-gray-500 dark:text-gray-400`}>
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {step.where}
                </p>
              )}
            </motion.div>

            <div className="flex items-center gap-2 px-5 pb-5 pt-4">
              {!first && (
                <button type="button" onClick={() => go(index - 1)} aria-label="Zpět" className={`${css.plain} grid shrink-0 place-items-center rounded-xl text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700`}>
                  <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
              {step.tryIt && (
                <button type="button" onClick={tryIt} className={`${css.plain} flex-1 whitespace-nowrap rounded-xl px-2 text-sm font-semibold text-gray-700 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 dark:text-gray-200 dark:ring-gray-600 dark:hover:bg-gray-700`}>
                  {step.tryIt.label}
                </button>
              )}
              {last ? (
                <button type="button" onClick={() => { end(); onNavigate('katalog'); }} className={`${css.primary} flex-1 whitespace-nowrap px-4 text-sm`}>Přidat zboží</button>
              ) : (
                <button type="button" onClick={() => go(index + 1)} className={`${css.primary} flex flex-1 items-center justify-center gap-2 whitespace-nowrap px-4 text-sm`}>
                  {first ? 'Jdeme na to' : 'Další'} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              {last && <button type="button" onClick={end} className={`${css.plain} flex-1 whitespace-nowrap rounded-xl px-2 text-sm font-semibold text-gray-700 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 dark:text-gray-200 dark:ring-gray-600 dark:hover:bg-gray-700`}>Zavřít</button>}
            </div>
          </motion.div>
        </div>,
        document.body
      )}
    </>
  );
}
