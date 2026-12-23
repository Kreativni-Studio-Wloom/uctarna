'use client';

import { useEffect, useRef, type ReactNode } from 'react';

const POWER = { off: 0, subtle: 5, normal: 9, rich: 14 } as Record<string, number>;
const DEG = Math.PI / 180;
/** Pevnost pružiny: myš reaguje svižněji, telefon klidněji (a vyhladí chvění senzoru). */
const SPRING = { pointer: 260, phone: 90 };
/** Za kolik sekund se nové držení telefonu stane výchozí polohou. */
const SETTLE = 4;

type Ask = { requestPermission?: () => Promise<string> };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Měkký doraz: malý pohyb odpovídá naplno, velký kartu nepřetočí. */
const soft = (rad: number) => Math.tanh(rad / DEG / 24) * 0.85;

/** Karta se naklání za myší, prstem nebo pohybem telefonu a leskne se. iPhone vyžaduje souhlas, ptá se až po klepnutí na kartu. */
export function Tilt({ intensity = 'normal', children }: { intensity?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    const max = POWER[intensity] ?? 9;
    if (!box || !max || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let raf = 0, last = 0, k = SPRING.pointer;
    let x = 0, y = 0, vx = 0, vy = 0, tx = 0, ty = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
      last = now;
      const damp = 2 * Math.sqrt(k);
      vx += (k * (tx - x) - damp * vx) * dt; x += vx * dt;
      vy += (k * (ty - y) - damp * vy) * dt; y += vy * dt;
      const rest = Math.abs(tx - x) + Math.abs(ty - y) < 0.001 && Math.abs(vx) + Math.abs(vy) < 0.005;
      if (rest) { x = tx; y = ty; vx = vy = 0; }
      box.style.setProperty('--ry', `${(x * max).toFixed(3)}deg`);
      box.style.setProperty('--rx', `${(-y * max).toFixed(3)}deg`);
      box.style.setProperty('--gx', `${(50 - x * 50).toFixed(2)}%`);
      raf = rest ? 0 : requestAnimationFrame(frame);
    };
    const aim = (nx: number, ny: number, glow: number, spring: number) => {
      tx = nx; ty = ny; k = spring;
      box.style.setProperty('--go', glow.toFixed(2));
      if (!raf && Math.abs(tx - x) + Math.abs(ty - y) > 0.002) { last = performance.now(); raf = requestAnimationFrame(frame); }
    };

    let phone = false; // telefon už posílá náklon, prst do něj nezasahuje
    const move = (e: PointerEvent) => {
      if (phone && e.pointerType !== 'mouse') return;
      const r = box.getBoundingClientRect();
      const c = (v: number) => Math.max(-1, Math.min(1, v));
      aim(c(((e.clientX - r.left) / r.width) * 2 - 1), c(((e.clientY - r.top) / r.height) * 2 - 1), 1, SPRING.pointer);
    };
    const leave = (e: PointerEvent) => { if (!phone || e.pointerType === 'mouse') aim(0, 0, 0, SPRING.pointer); };

    let base: { roll: number; pitch: number; angle: number; at: number } | null = null;
    const turn = (e: DeviceOrientationEvent) => {
      if (e.gamma === null || e.beta === null) return;
      phone = true;
      // Počítá se se směrem tíže; samotné úhly u svisle drženého telefonu přeskakují.
      const b = e.beta * DEG, g = e.gamma * DEG;
      const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b), uz = Math.cos(b) * Math.cos(g);
      const angle = screen.orientation?.angle ?? 0;
      const ca = Math.cos(angle * DEG), sa = Math.sin(angle * DEG);
      const sx = ux * ca - uy * sa, sy = ux * sa + uy * ca;
      const roll = -Math.asin(Math.max(-1, Math.min(1, sx)));
      const pitch = Math.atan2(sy, uz);
      const now = performance.now();
      if (!base || base.angle !== angle || now - base.at > 1000) base = { roll, pitch, angle, at: now };
      const drift = 1 - Math.exp(-(now - base.at) / 1000 / SETTLE);
      base.at = now;
      base.roll += (roll - base.roll) * drift;
      base.pitch = wrap(base.pitch + wrap(pitch - base.pitch) * drift);
      const nx = soft(roll - base.roll), ny = soft(wrap(pitch - base.pitch) * Math.hypot(sy, uz));
      aim(nx, ny, Math.min(1, Math.hypot(nx, ny) * 2.5), SPRING.phone);
    };

    let alive = true;
    const listen = () => { if (alive) addEventListener('deviceorientation', turn); };
    const ask = typeof DeviceOrientationEvent === 'undefined' ? undefined : (DeviceOrientationEvent as unknown as Ask);
    const tap = () => {
      ask?.requestPermission?.().then((r) => { box.removeEventListener('click', tap); if (r === 'granted') listen(); }).catch(() => { /* zkusí se při dalším klepnutí */ });
    };
    if (ask && matchMedia('(pointer: coarse)').matches) {
      if (!ask.requestPermission) listen();
      else {
        box.addEventListener('click', tap);
        // Dříve udělený souhlas platí i bez klepnutí; jinak volání jen tiše selže.
        ask.requestPermission().then((r) => { if (r === 'granted') { box.removeEventListener('click', tap); listen(); } }).catch(() => { /* počká na klepnutí */ });
      }
    }

    box.addEventListener('pointermove', move);
    box.addEventListener('pointerleave', leave);
    box.addEventListener('pointercancel', leave);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      removeEventListener('deviceorientation', turn);
      box.removeEventListener('click', tap);
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerleave', leave);
      box.removeEventListener('pointercancel', leave);
    };
  }, [intensity]);
  return <div ref={ref} className="tilt">{children}</div>;
}
