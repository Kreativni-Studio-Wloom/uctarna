'use client';

import { useEffect, useRef, type ReactNode } from 'react';

const POWER = { off: 0, subtle: 5, normal: 9, rich: 14 } as Record<string, number>;

/** Karta se naklání za prstem nebo telefonem a leskne se. Gyroskop jen tam, kde nevyžaduje dotaz na oprávnění. */
export function Tilt({ intensity = 'normal', children }: { intensity?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    const max = POWER[intensity] ?? 9;
    if (!box || !max || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const set = (x: number, y: number, on: boolean) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        box.style.setProperty('--ry', `${(x * max).toFixed(2)}deg`);
        box.style.setProperty('--rx', `${(-y * max).toFixed(2)}deg`);
        box.style.setProperty('--gx', `${(50 - x * 50).toFixed(1)}%`);
        box.style.setProperty('--go', on ? '1' : '0');
      });
    };
    const move = (e: PointerEvent) => { const r = box.getBoundingClientRect(); set(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1, true); };
    const leave = () => set(0, 0, false);
    let zero: number | null = null;
    const turn = (e: DeviceOrientationEvent) => {
      if (e.gamma === null || e.beta === null) return;
      zero ??= e.beta;
      const c = (v: number) => Math.max(-1, Math.min(1, v));
      set(c(e.gamma / 30), c((e.beta - zero) / 30), Math.abs(e.gamma) > 4);
    };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerleave', leave);
    box.addEventListener('pointercancel', leave);
    const gyro = 'DeviceOrientationEvent' in window && !('requestPermission' in DeviceOrientationEvent) && matchMedia('(pointer: coarse)').matches;
    if (gyro) addEventListener('deviceorientation', turn);
    return () => { cancelAnimationFrame(raf); box.removeEventListener('pointermove', move); box.removeEventListener('pointerleave', leave); box.removeEventListener('pointercancel', leave); if (gyro) removeEventListener('deviceorientation', turn); };
  }, [intensity]);
  return <div ref={ref} className="tilt">{children}</div>;
}
