'use client';

import React, { useEffect, useRef, useState } from 'react';
import { animate, motion, useReducedMotion } from 'framer-motion';
import {
  Banknote, BarChart3, Check, ChefHat, CreditCard, Euro, FileText, Gift, Pin, QrCode, ScanBarcode, ShieldCheck,
  Smartphone, Store as StoreIcon, Trash2, UtensilsCrossed, X,
} from 'lucide-react';
import type { StoreType } from '@/types';
import type { StepId } from './steps';
import css from './onboarding.module.css';

/*
 * Malé smyčky k jednotlivým krokům průvodce. Každá scéna je řada „dob“ (useBeats) a prvky se
 * animují podle toho, která doba zrovna běží. S omezeným pohybem se ukáže rovnou poslední doba.
 * Zboží, jména a částky jsou jen ukázka.
 */

const spring = { type: 'spring', stiffness: 380, damping: 28 } as const;

function useBeats(ms: number[]): number {
  const reduce = useReducedMotion();
  const [beat, setBeat] = useState(0);
  const msRef = useRef(ms);
  useEffect(() => {
    if (reduce) return;
    const t = setTimeout(() => setBeat((b) => (b + 1) % msRef.current.length), msRef.current[beat]);
    return () => clearTimeout(t);
  }, [beat, reduce]);
  return reduce ? ms.length - 1 : beat;
}

const Box = ({ x, y, w, h, className = '', children }: { x: number; y: number; w: number; h?: number; className?: string; children?: React.ReactNode }) => (
  <div className={`absolute rounded-xl bg-white shadow-lg shadow-black/15 ${className}`} style={{ left: x, top: y, width: w, height: h }}>{children}</div>
);

/** Prvek, který vyskočí, když na něj přijde řada. */
const Pop = ({ on, className, style, children }: { on: boolean; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) => (
  <motion.div className={className} style={style} initial={false} animate={{ opacity: on ? 1 : 0, scale: on ? 1 : 0.6 }} transition={on ? spring : { duration: 0.15 }}>{children}</motion.div>
);

/** Prst: jezdí mezi místy a při klepnutí se přimáčkne. */
const Finger = ({ x, y, down, hide = false }: { x: number; y: number; down: boolean; hide?: boolean }) => (
  <motion.div className="absolute left-0 top-0 z-10 -ml-3.5 -mt-3.5 h-7 w-7" initial={false} animate={{ x, y, opacity: hide ? 0 : 1 }} transition={{ type: 'spring', stiffness: 210, damping: 25, opacity: { duration: 0.2 } }}>
    <motion.div className="absolute inset-0 rounded-full border-2 border-white bg-[#24103a]/45 shadow-md" animate={{ scale: down ? 0.72 : 1 }} transition={{ duration: 0.14 }} />
    <motion.div className="absolute inset-0 rounded-full border-2 border-[#24103a]/50" initial={false} animate={down ? { scale: [0.8, 1.9], opacity: [0.8, 0] } : { opacity: 0 }} transition={{ duration: 0.45 }} />
  </motion.div>
);

const Typed = ({ text, on }: { text: string; on: boolean }) => (
  <span aria-hidden="true">
    {[...text].map((ch, i) => (
      <motion.span key={i} initial={false} animate={{ opacity: on ? 1 : 0 }} transition={{ duration: 0.01, delay: on ? i * 0.055 : 0 }}>{ch}</motion.span>
    ))}
  </span>
);

const Count = ({ to, className }: { to: number; className?: string }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(0);
  const reduce = useReducedMotion();
  useEffect(() => {
    const c = animate(last.current, to, {
      duration: reduce ? 0 : to === 0 ? 0.1 : 0.55,
      ease: 'easeOut',
      onUpdate: (v) => {
        last.current = v;
        if (ref.current) ref.current.textContent = `${Math.round(v).toLocaleString('cs-CZ')} Kč`;
      },
    });
    return () => c.stop();
  }, [to, reduce]);
  return <span ref={ref} className={className}>0 Kč</span>;
};

const Tile = ({ name, price, pressed }: { name: string; price: number; pressed?: boolean }) => (
  <motion.div className="h-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5" initial={false} animate={{ scale: pressed ? 0.93 : 1, borderColor: pressed ? '#a855f7' : '#e5e7eb' }} transition={{ duration: 0.12 }}>
    <div className="truncate font-medium">{name}</div>
    <div className="font-bold text-[#7e22ce]">{price} Kč</div>
  </motion.div>
);

const Ok = ({ on, size = 44, className = '', style }: { on: boolean; size?: number; className?: string; style?: React.CSSProperties }) => (
  <Pop on={on} className={`grid place-items-center rounded-full bg-emerald-500 text-white shadow-lg ${className}`} style={{ width: size, height: size, ...style }}>
    <Check style={{ width: size * 0.55, height: size * 0.55 }} strokeWidth={3} />
  </Pop>
);

/** Cedule prodejny pod markýzou. Používá ji i založení první prodejny, kde se jméno píše živě. */
export function ShopSign({ name, bistro, storeType }: { name: string; bistro?: boolean; storeType?: StoreType }) {
  const reduce = useReducedMotion();
  const resolvedType: StoreType = storeType ?? (bistro ? 'bistro' : 'prodejna');
  const Icon = resolvedType === 'restaurant' ? ChefHat : resolvedType === 'bistro' ? UtensilsCrossed : StoreIcon;
  return (
    <div className="mx-auto w-full max-w-[280px]" aria-hidden="true">
      <div className={css.awning}>{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</div>
      <motion.div style={{ transformOrigin: '50% 0' }} animate={reduce ? undefined : { rotate: [-2.4, 2.4] }} transition={{ duration: 1.9, repeat: Infinity, repeatType: 'reverse', ease: 'easeInOut' }}>
        <div className="mx-auto flex h-6 w-32 justify-between"><i className="w-0.5 bg-white/70" /><i className="w-0.5 bg-white/70" /></div>
        <motion.div key={resolvedType} initial={reduce ? false : { scale: 0.92 }} animate={{ scale: 1 }} transition={spring} className="mx-auto flex w-fit min-w-[190px] max-w-full items-center justify-center gap-2.5 rounded-2xl bg-[#ffc83d] px-5 py-3.5 text-[#24103a] shadow-xl shadow-black/25">
          <Icon className="h-6 w-6 shrink-0" />
          <span className={`${css.title} truncate py-0.5 text-xl`}>{name}</span>
        </motion.div>
      </motion.div>
    </div>
  );
}

function Product() {
  const b = useBeats([500, 900, 700, 350, 2600]);
  const field = 'h-7 rounded-md border border-gray-300 px-2 leading-7';
  return (
    <>
      <Box x={14} y={8} w={172} h={144} className="p-3">
        <div className="text-[11px] text-gray-500">Název produktu</div>
        <div className={field}><Typed text="Espresso" on={b >= 1} /></div>
        <div className="mt-1.5 text-[11px] text-gray-500">Cena (Kč)</div>
        <div className={field}><Typed text="55" on={b >= 2} /></div>
        <div className="mt-2.5 rounded-md bg-[#9333ea] py-1 text-center font-medium text-white">Vytvořit produkt</div>
      </Box>
      <motion.div className="absolute left-[210px] top-[52px] h-[54px] w-24" initial={false} animate={b >= 4 ? { x: 0, opacity: 1, scale: 1, rotate: 0 } : { x: -90, opacity: 0, scale: 0.6, rotate: -8 }} transition={b >= 4 ? spring : { duration: 0.1 }}>
        <Tile name="Espresso" price={55} />
      </motion.div>
      <Finger x={b >= 2 ? 100 : 150} y={b >= 2 ? 136 : b === 1 ? 44 : 92} down={b === 3} hide={b === 4} />
    </>
  );
}

const PIN_ROWS = [['Espresso', 55], ['Cookie', 45], ['Croissant', 49]] as const;
function PinTiles() {
  const b = useBeats([700, 250, 700, 250, 700, 250, 2300]);
  const pinned = [b >= 2, b >= 4, b >= 6];
  const row = b < 2 ? 0 : b < 4 ? 1 : 2;
  return (
    <>
      <Box x={10} y={12} w={140} h={136} className="p-2">
        {PIN_ROWS.map(([name], i) => (
          <div key={name} className="flex h-10 items-center justify-between rounded-md px-2">
            <span className="font-medium">{name}</span>
            <motion.span initial={false} animate={{ rotate: pinned[i] ? -35 : 0, color: pinned[i] ? '#9333ea' : '#9ca3af' }}><Pin className="h-4 w-4" fill={pinned[i] ? 'currentColor' : 'none'} /></motion.span>
          </div>
        ))}
      </Box>
      {PIN_ROWS.map(([name, price], i) => (
        <div key={name} className="absolute h-[42px] w-[134px] rounded-lg border-2 border-dashed border-[#24103a]/25" style={{ left: 172, top: 12 + i * 47 }}>
          <motion.div className="absolute -inset-0.5" initial={false} animate={pinned[i] ? { x: 0, opacity: 1, scale: 1 } : { x: -70, opacity: 0, scale: 0.7 }} transition={pinned[i] ? spring : { duration: 0.1 }}><Tile name={name} price={price} /></motion.div>
        </div>
      ))}
      <Finger x={128} y={40 + row * 40} down={b === 1 || b === 3 || b === 5} hide={b === 6} />
    </>
  );
}

const SELL = [['Espresso', 55], ['Cookie', 45]] as const;
function Sell() {
  const b = useBeats([600, 220, 500, 220, 600, 220, 700, 700, 2400]);
  const esp = b >= 3 ? 2 : b >= 1 ? 1 : 0;
  const cook = b >= 5 ? 1 : 0;
  const med = b >= 8 ? 1 : 0;
  const lines = [['Espresso', esp], ['Cookie', cook], ['Med květový', med]] as const;
  const scanning = b === 7;
  return (
    <>
      {SELL.map(([name, price], i) => (
        <div key={name} className="absolute h-[50px] w-[104px]" style={{ left: 10, top: 10 + i * 56 }}><Tile name={name} price={price} pressed={i === 0 ? b === 1 || b === 3 : b === 5} /></div>
      ))}
      <motion.div className="absolute left-[10px] top-[122px] flex h-[30px] w-[104px] items-center justify-center gap-1.5 overflow-hidden rounded-lg bg-[#24103a] font-medium text-white" initial={false} animate={{ scale: scanning ? 1.06 : 1 }}>
        <ScanBarcode className="h-4 w-4" /> Skenovat
        <motion.i className="absolute inset-x-2 h-0.5 rounded bg-red-500" initial={false} animate={scanning ? { opacity: 1, y: [-11, 11, -11] } : { opacity: 0, y: 0 }} transition={{ duration: 0.65 }} />
      </motion.div>
      <Box x={134} y={10} w={176} h={142} className="flex flex-col p-3">
        <div className="font-semibold">Košík ({esp + cook + med})</div>
        <div className="mt-1 flex-1">
          {lines.map(([name, n]) => (
            <motion.div key={name} className="flex justify-between overflow-hidden" initial={false} animate={{ height: n ? 20 : 0, opacity: n ? 1 : 0 }}><span>{name}</span><span className="text-gray-500">× {n || 1}</span></motion.div>
          ))}
        </div>
        <div className="rounded-lg bg-[#9333ea] py-1.5 text-center font-semibold text-white">Zaplatit <Count to={esp * 55 + cook * 45 + med * 189} /></div>
      </Box>
      <Finger x={b >= 6 ? 90 : 88} y={b >= 6 ? 138 : b >= 4 ? 96 : 40} down={b === 1 || b === 3 || b === 5 || b === 6} hide={b === 8} />
    </>
  );
}

const METHODS = [['Karta', CreditCard], ['Hotovost', Banknote], ['Eura', Euro], ['QR kód', QrCode]] as const;
function Pay() {
  const b = useBeats([650, 650, 650, 650, 300, 2000]);
  return (
    <>
      <div className="absolute inset-x-2 top-3 grid grid-cols-4 gap-2">
        {METHODS.map(([label, Icon], i) => (
          <motion.div key={label} className="flex h-[70px] flex-col items-center justify-center gap-1.5 rounded-xl border-2 bg-white font-medium shadow-lg shadow-black/10" initial={false} animate={{ y: b === i ? -4 : 0, borderColor: b === i || (b > 3 && i === 3) ? '#a855f7' : '#ffffff', color: b === i || (b > 3 && i === 3) ? '#7e22ce' : '#374151' }} transition={spring}>
            <Icon className="h-5 w-5" />{label}
          </motion.div>
        ))}
      </div>
      <motion.div className="absolute left-2 right-2 top-[102px] flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold text-white shadow-lg" initial={false} animate={{ backgroundColor: b === 5 ? '#10b981' : '#9333ea', scale: b === 4 ? 0.96 : 1 }}>
        {b === 5 ? <><Check className="h-5 w-5" strokeWidth={3} /> Zaplaceno</> : 'Zaplatit 289 Kč'}
      </motion.div>
      <Finger x={b >= 4 ? 200 : 44 + b * 78} y={b >= 4 ? 128 : 62} down={b === 4} hide={b === 5} />
    </>
  );
}

function Dispatch() {
  const b = useBeats([900, 220, 1200, 220, 2200]);
  const state = b >= 4 ? 2 : b >= 2 ? 1 : 0;
  const label = ['Připraveno', 'Vydáno', 'Hotovo'][state];
  return (
    <>
      <Box x={70} y={8} w={180} h={144} className="flex flex-col px-3.5 pb-3 pt-2.5">
        <div className="text-[10px] uppercase tracking-wide text-gray-500">Jméno</div>
        <div className="text-sm font-semibold">Jana</div>
        <div className="mt-1.5 flex justify-between text-sm font-medium"><span>Cappuccino</span><span>× 2</span></div>
        <div className="flex justify-between text-sm font-medium"><span>Bábovka</span><span>× 1</span></div>
        <motion.div className="mt-auto flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-sm font-medium text-white" initial={false} animate={{ backgroundColor: ['#ea580c', '#16a34a', '#0f5c4a'][state] }}>
          {state === 2 ? <Check className="h-4 w-4" strokeWidth={3} /> : null}{label}
        </motion.div>
      </Box>
      <Finger x={196} y={134} down={b === 1 || b === 3} hide={b === 4} />
    </>
  );
}

function Header() {
  const b = useBeats([500, 700, 700, 700, 2600]);
  return (
    <motion.div className="absolute left-[66px] top-1 w-[188px] bg-white px-4 pb-4 pt-3 text-center font-mono text-[11px] shadow-lg shadow-black/15" style={{ clipPath: 'polygon(0 0,100% 0,100% 96%,95% 100%,90% 96%,85% 100%,80% 96%,75% 100%,70% 96%,65% 100%,60% 96%,55% 100%,50% 96%,45% 100%,40% 96%,35% 100%,30% 96%,25% 100%,20% 96%,15% 100%,10% 96%,5% 100%,0 96%)' }}>
      <div className="text-sm font-bold"><Typed text="Jan Novák" on={b >= 1} /></div>
      <div><Typed text="IČO 12345678" on={b >= 2} /></div>
      <div><Typed text="Hlavní 1, Praha" on={b >= 3} /></div>
      <div className="mt-2 space-y-0.5 border-t border-dashed border-gray-300 pt-2 text-gray-500">
        <div className="flex justify-between"><span>2× Espresso</span><span>110,00</span></div>
        <div className="flex justify-between"><span>1× Cookie</span><span>45,00</span></div>
        <div className="flex justify-between font-bold text-gray-900"><span>Celkem</span><span>155,00</span></div>
      </div>
    </motion.div>
  );
}

/** Jen kresba, nejde o platný kód. */
const QR = Array.from({ length: 121 }, (_, i) => {
  const x = i % 11, y = Math.floor(i / 11);
  const corner = (cx: number, cy: number) => x >= cx && x < cx + 3 && y >= cy && y < cy + 3 ? !(x === cx + 1 && y === cy + 1) : null;
  const c = corner(0, 0) ?? corner(8, 0) ?? corner(0, 8);
  const quiet = (x === 3 && y < 4) || (y === 3 && x < 4) || (x === 7 && y < 4) || (y === 3 && x > 6) || (y === 7 && x < 4) || (x === 3 && y > 6);
  return c ?? (!quiet && (x * 7 + y * 5 + x * y * 3) % 5 < 2);
});
function QrPay() {
  const b = useBeats([400, 1300, 1000, 800, 2300]);
  return (
    <>
      <Box x={10} y={8} w={168} h={52} className="px-3 py-2">
        <div className="text-[11px] text-gray-500">IBAN</div>
        <div className="font-mono text-[11px] font-medium"><Typed text="CZ65 0800 0000 1920…" on={b >= 1} /></div>
      </Box>
      <Pop on={b >= 2} className="absolute left-[50px] top-[68px] rounded-lg bg-white p-1.5 shadow-lg shadow-black/15">
        <svg width="76" height="76" viewBox="0 0 11 11" shapeRendering="crispEdges">{QR.map((on, i) => on ? <rect key={i} x={i % 11} y={Math.floor(i / 11)} width="1" height="1" fill="#111827" /> : null)}</svg>
        <motion.i className="absolute inset-x-1 top-1 h-0.5 bg-[#a855f7]" initial={false} animate={b === 3 ? { opacity: 1, y: [0, 78, 0] } : { opacity: 0 }} transition={{ duration: 0.8 }} />
      </Pop>
      <motion.div className="absolute left-[212px] top-[6px] h-[148px] w-[92px] rounded-[18px] border-4 border-[#120a1b] bg-white px-2 pt-4 text-center shadow-xl" initial={false} animate={{ x: b >= 2 ? 0 : 24, opacity: b >= 2 ? 1 : 0.35 }} transition={spring}>
        <div className="text-[10px] text-gray-500">Moje banka</div>
        <Pop on={b >= 4}><div className="mt-1 text-base font-bold">289 Kč</div><div className="text-[10px] text-gray-500">účet vyplněný</div></Pop>
        <Ok on={b >= 4} size={34} className="mx-auto mt-2" />
      </motion.div>
    </>
  );
}

function SumUp() {
  const b = useBeats([900, 220, 900, 1100, 2300]);
  const inSumUp = b === 2 || b === 3;
  return (
    <>
      <div className="absolute left-[112px] top-[4px] h-[152px] w-[96px] overflow-hidden rounded-[18px] border-4 border-[#120a1b] bg-white text-center shadow-xl">
        <div className="absolute inset-0 px-2 pt-3">
          <div className="text-[10px] font-semibold text-[#7e22ce]">Účtárna</div>
          {b === 4 ? <><Ok on size={38} className="mx-auto mt-5" /><div className="mt-2 font-semibold">Zaplaceno</div></> : <><CreditCard className="mx-auto mt-5 h-7 w-7 text-gray-400" /><motion.div className="mt-6 rounded-md bg-[#9333ea] py-1.5 text-[11px] font-semibold text-white" animate={{ scale: b === 1 ? 0.93 : 1 }}>Zaplatit 289 Kč</motion.div></>}
        </div>
        <motion.div className="absolute inset-0 bg-[#170a26] px-2 pt-3 text-white" initial={false} animate={{ x: inSumUp ? '0%' : '110%' }} transition={{ type: 'spring', stiffness: 260, damping: 30 }}>
          <div className="text-[10px] font-semibold">SumUp</div>
          <div className="mt-6 text-lg font-bold">289 Kč</div>
          <div className="mt-1 text-[10px] text-white/70">Přiložte kartu</div>
        </motion.div>
      </div>
      <motion.div className="absolute left-[226px] top-[62px] h-[52px] w-[82px] rounded-lg bg-[#24103a] p-2 shadow-xl" initial={false} animate={b === 3 ? { x: -52, rotate: -14, opacity: 1 } : { x: 0, rotate: 0, opacity: inSumUp ? 1 : 0.4 }} transition={spring}>
        <div className="h-3.5 w-5 rounded-sm bg-[#ffc83d]" /><div className="mt-2.5 h-1 w-12 rounded bg-white/40" />
      </motion.div>
      <Finger x={172} y={122} down={b === 1} hide={b >= 2} />
    </>
  );
}

const BROWSERS = [['Safari, Firefox', 'tisk neumí', false], ['Bluefy', 'iPhone, iPad', true], ['Chrome', 'Android, počítač', true]] as const;
function Print() {
  const b = useBeats([600, 600, 600, 500, 2800]);
  return (
    <>
      {BROWSERS.map(([name, note, ok], i) => (
        <motion.div key={name} className="absolute left-[8px] flex h-[44px] w-[160px] items-center gap-2.5 rounded-xl bg-white px-2.5 shadow-lg shadow-black/10" style={{ top: 8 + i * 50 }} initial={false} animate={{ opacity: b > i ? (ok ? 1 : 0.7) : 0.35 }}>
          <Pop on={b > i} className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-white ${ok ? 'bg-emerald-500' : 'bg-red-500'}`}>{ok ? <Check className="h-4 w-4" strokeWidth={3} /> : <X className="h-4 w-4" strokeWidth={3} />}</Pop>
          <div className="min-w-0 leading-[15px]"><div className="font-semibold">{name}</div><div className="text-[11px] text-gray-500">{note}</div></div>
        </motion.div>
      ))}
      <div className="absolute left-[196px] top-[62px] h-[98px] w-[96px] overflow-hidden">
        <motion.div className="mx-auto w-[88px] whitespace-nowrap bg-white px-2 pb-3 pt-2 font-mono text-[9px] leading-[13px]" initial={false} animate={{ y: b >= 4 ? 0 : -100 }} transition={b >= 4 ? { duration: 1.1, ease: 'linear' } : { duration: 0.1 }}>
          <div className="text-center font-bold">Na Rohu</div><div>2× Espresso</div><div>1× Cookie</div><div className="border-t border-dashed border-gray-400 font-bold">155,00 Kč</div>
        </motion.div>
      </div>
      <motion.div className="absolute left-[184px] top-[14px] h-[52px] w-[120px] rounded-xl bg-[#24103a] shadow-xl" animate={b >= 4 ? { x: [0, -1, 1, -1, 1, 0] } : { x: 0 }} transition={{ duration: 0.35, repeat: b >= 4 ? 2 : 0 }}>
        <i className="absolute inset-x-4 bottom-1.5 h-1.5 rounded bg-black" /><i className={`absolute right-3 top-3 h-2 w-2 rounded-full ${b >= 3 ? 'bg-emerald-400' : 'bg-white/30'}`} />
      </motion.div>
    </>
  );
}

function Eet() {
  const b = useBeats([800, 900, 500, 2600]);
  return (
    <>
      <Box x={14} y={22} w={104} h={116} className="p-3 font-mono text-[10px]">
        <div className="font-bold">Doklad</div><div className="mt-1 text-gray-500">2027-000128</div><div className="mt-1 flex justify-between"><span>Celkem</span><b>289</b></div>
        <Pop on={b >= 3} className="mt-3 rounded bg-emerald-100 px-1.5 py-1 text-center font-bold text-emerald-800">POK 7b1e…</Pop>
      </Box>
      {[0, 1, 2, 3].map((i) => (
        <motion.i key={i} className="absolute top-[77px] h-1.5 w-1.5 rounded-full bg-[#ffc83d]" style={{ left: 134 + i * 16 }} initial={false} animate={b === 1 ? { opacity: [0.2, 1, 0.2] } : { opacity: b === 0 ? 0.2 : 1 }} transition={{ duration: 0.6, delay: b === 1 ? i * 0.12 : 0 }} />
      ))}
      <div className="absolute left-[212px] top-[34px] grid h-[92px] w-[92px] place-items-center rounded-full bg-white text-[#0f5c4a] shadow-xl"><ShieldCheck className="h-11 w-11" /></div>
      <Ok on={b >= 2} size={32} className="absolute" style={{ left: 280, top: 100 }} />
    </>
  );
}

function Loyalty() {
  const b = useBeats([500, ...Array<number>(9).fill(170), 500, 2600]);
  return (
    <motion.div className="absolute left-[34px] top-[6px] h-[148px] w-[252px] rounded-2xl bg-[#5a189a] p-4 text-white shadow-xl" initial={false} animate={{ rotate: b >= 11 ? [0, -2.5, 2, 0] : 0, scale: b >= 11 ? [1, 1.04, 1] : 1 }} transition={{ duration: 0.5 }}>
      <div className="flex items-baseline justify-between"><b className="text-sm">Na Rohu</b><span className="text-white/80">{b >= 11 ? '10. káva zdarma' : `${Math.min(b, 9)} / 10`}</span></div>
      <div className="mt-3 grid grid-cols-5 gap-x-3 gap-y-2.5">
        {Array.from({ length: 10 }, (_, i) => {
          const last = i === 9;
          const on = last ? b >= 11 : b > i;
          return (
            <div key={i} className="grid h-9 w-9 place-items-center rounded-full border-2 border-dashed border-white/40">
              <motion.div className="grid h-9 w-9 place-items-center rounded-full bg-[#ffc83d] text-[#24103a]" initial={false} animate={on ? { scale: 1, opacity: 1, rotate: -8 } : { scale: 1.9, opacity: 0, rotate: 10 }} transition={{ duration: on ? 0.16 : 0.05 }}>{last ? <Gift className="h-5 w-5" /> : <Check className="h-5 w-5" strokeWidth={3} />}</motion.div>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
}

const SALES = [['14:32', 'QR kód', 289], ['14:10', 'Karta', 155], ['13:58', 'Hotovost', 94]] as const;
function Receipts() {
  const b = useBeats([900, 220, 2700]);
  const open = b >= 2;
  return (
    <>
      <Box x={24} y={8} w={272} h={144} className="overflow-hidden p-2">
        {SALES.map(([time, how, sum], i) => (
          <React.Fragment key={time}>
            <motion.div className="flex h-9 items-center rounded-md px-2.5" initial={false} animate={{ backgroundColor: open && i === 1 ? '#f3e8ff' : '#ffffff' }}><span className="w-12 text-gray-500">{time}</span><span className="flex-1 font-medium">{how}</span><b>{sum} Kč</b></motion.div>
            {i === 1 ? (
              <motion.div className="flex gap-2 overflow-hidden px-2.5" initial={false} animate={{ height: open ? 34 : 0, opacity: open ? 1 : 0 }}>
                <span className="mt-1.5 flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md bg-blue-50 font-medium text-blue-700"><FileText className="h-3.5 w-3.5" /> Doklad</span>
                <span className="mt-1.5 flex h-7 w-11 items-center justify-center rounded-md bg-red-50 text-red-600"><Trash2 className="h-3.5 w-3.5" /></span>
              </motion.div>
            ) : null}
          </React.Fragment>
        ))}
      </Box>
      <Finger x={210} y={68} down={b === 1} hide={b === 2} />
    </>
  );
}

const BARS = [38, 52, 44, 70, 58, 92, 80];
function Reports() {
  const b = useBeats([400, 3600]);
  return (
    <>
      <Box x={10} y={10} w={140} h={66} className="p-3"><div className="text-gray-500">Celková tržba</div><Count to={b ? 12480 : 0} className="text-xl font-bold leading-7" /></Box>
      <Box x={10} y={84} w={140} h={66} className="p-3"><div className="text-gray-500">Zisk</div><Count to={b ? 7135 : 0} className="text-xl font-bold leading-7 text-emerald-600" /></Box>
      <Box x={162} y={10} w={148} h={140} className="flex flex-col p-3">
        <div className="flex items-center gap-1.5 text-gray-500"><BarChart3 className="h-3.5 w-3.5" /> Tento týden</div>
        <div className="flex flex-1 items-end gap-1.5 pt-2">{BARS.map((h, i) => <motion.i key={i} className="flex-1 rounded-t bg-[#a855f7]" initial={false} animate={{ height: b ? h : 4 }} transition={b ? { ...spring, delay: i * 0.05 } : { duration: 0.1 }} />)}</div>
      </Box>
    </>
  );
}

const CONFETTI = Array.from({ length: 26 }, (_, i) => ({
  x: Math.cos(i * 2.4) * (60 + ((i * 37) % 95)),
  y: Math.sin(i * 2.4) * (30 + ((i * 23) % 45)),
  r: (i * 67) % 360,
  c: ['#ffc83d', '#ff9a78', '#dcc8fb', '#ffffff'][i % 4],
}));
function Done() {
  const reduce = useReducedMotion();
  return (
    <>
      {CONFETTI.map((p, i) => (
        <motion.i key={i} className="absolute left-[156px] top-[76px] h-3 w-1.5 rounded-sm" style={{ background: p.c }} initial={reduce ? false : { x: 0, y: 0, scale: 0 }} animate={{ x: p.x, y: p.y, scale: 1, rotate: p.r }} transition={{ type: 'spring', stiffness: 90, damping: 11, delay: 0.12 }} />
      ))}
      <motion.div className="absolute left-[118px] top-[38px] grid h-[84px] w-[84px] place-items-center rounded-3xl bg-[#ffc83d] text-[#24103a] shadow-xl" initial={reduce ? false : { scale: 0, rotate: -25 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }}><Smartphone className="h-10 w-10" /></motion.div>
      <Ok on size={34} className="absolute" style={{ left: 184, top: 100 }} />
    </>
  );
}

type Tone = 'plum' | 'honey' | 'lilac' | 'night' | 'green' | 'coral';
const SCENES: Record<Exclude<StepId, 'vitejte'>, [Tone, React.FC]> = {
  katalog: ['lilac', Product],
  pripnuti: ['honey', PinTiles],
  markovani: ['coral', Sell],
  platba: ['plum', Pay],
  vydej: ['honey', Dispatch],
  udaje: ['lilac', Header],
  qr: ['green', QrPay],
  sumup: ['honey', SumUp],
  tisk: ['coral', Print],
  eet: ['green', Eet],
  vernost: ['lilac', Loyalty],
  doklady: ['honey', Receipts],
  uzaverky: ['night', Reports],
  hotovo: ['plum', Done],
};

export const sceneTone = (id: StepId): Tone => (id === 'vitejte' ? 'plum' : SCENES[id][0]);

export function Scene({ id, storeName, bistro, storeType }: { id: StepId; storeName: string; bistro?: boolean; storeType?: StoreType }) {
  const View = id === 'vitejte' ? null : SCENES[id][1];
  return (
    <div className={css.stage} aria-hidden="true">
      <div className={css.canvas}>{View ? <View /> : <div className="pt-1"><ShopSign name={storeName} bistro={bistro} storeType={storeType} /></div>}</div>
    </div>
  );
}
