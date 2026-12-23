'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { AssetKind, AssetMeta } from '@/lib/loyalty/server/assets';
import { cutBackground, plainBackground } from '@/lib/loyalty/logo';
import type { ProgramView } from '@/lib/loyalty/server/actions';
import { useAdmin } from './data';
import { FileBtn, fileToBase64 } from './Rules';
import { Btn, Check, Dialog, mutedClass, useTask } from './ui';

/** Poměry stran podle toho, kde se obrázek použije. null = poměr nahraného obrázku. */
const FRAME: Partial<Record<AssetKind, number>> = { icon: 1, cover: 16 / 9, card: 1.586, strip: 1125 / 432, reward: 1 };
const ALPHA: AssetKind[] = ['logo', 'icon'];
const MAX_SIDE = 1800;

/** Pozná jednobarevné pozadí a připraví náhled bez něj. Totéž pak v plné velikosti udělá server. */
function withoutBackground(el: HTMLImageElement, w: number, h: number): string | null {
  const k = Math.min(1, 900 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d')!;
  g.drawImage(el, 0, 0, c.width, c.height);
  const px = g.getImageData(0, 0, c.width, c.height);
  const bg = plainBackground(px.data, c.width, c.height);
  if (!bg) return null;
  cutBackground(px.data, c.width, c.height, bg);
  g.putImageData(px, 0, 0);
  return c.toDataURL('image/png');
}

function Cropper({ file, kind, onClose, onDone }: { file: File; kind: AssetKind; onClose: () => void; onDone: (r: { asset: AssetMeta; program?: ProgramView }) => void }) {
  const { act } = useAdmin();
  const [img, setImg] = useState<{ el: HTMLImageElement; w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0.5, y: 0.5 });
  const [clean, setClean] = useState(false);
  const [cut, setCut] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const task = useTask();
  const { setError } = task;
  useEffect(() => {
    const u = URL.createObjectURL(file);
    const el = new Image();
    let alive = true;
    // SVG bez rozměrů se kreslí v rozumné velikosti.
    el.onload = () => { if (!alive) return; setError(''); const svg = file.type === 'image/svg+xml'; const r = (el.naturalWidth || 1) / (el.naturalHeight || 1); const w = svg ? 1200 : el.naturalWidth, h = svg ? 1200 / r : el.naturalHeight; setImg({ el, w, h }); if (ALPHA.includes(kind)) { const c = withoutBackground(el, w, h); setCut(c); setClean(!!c && kind === 'logo'); } };
    el.onerror = () => alive && setError('Obrázek nejde otevřít. Použijte PNG, JPG, WebP nebo SVG.');
    el.src = u;
    return () => { alive = false; URL.revokeObjectURL(u); };
  }, [file, kind, setError]);
  const own = img ? img.w / img.h : 1;
  const ratio = FRAME[kind] ?? (kind === 'gallery' ? 9 / 16 : own);
  // Logo a ikona se do rámu vejdou celé, fotka ho vyplní.
  const fit = ALPHA.includes(kind);
  const base = fit ? (own > ratio ? { w: 1, h: ratio / own } : { w: own / ratio, h: 1 }) : own > ratio ? { w: own / ratio, h: 1 } : { w: 1, h: ratio / own };
  const size = { w: base.w * zoom, h: base.h * zoom };
  const place = (s: number, p: number) => (s <= 1 ? (1 - s) / 2 : -(s - 1) * p);
  const left = place(size.w, pos.x), top = place(size.h, pos.y);
  const move = (dx: number, dy: number) => setPos((p) => ({ x: size.w > 1 ? Math.min(1, Math.max(0, p.x - dx / (size.w - 1))) : p.x, y: size.h > 1 ? Math.min(1, Math.max(0, p.y - dy / (size.h - 1))) : p.y }));
  const save = () => task.run('save', async () => {
    if (!img) return;
    const wide = Math.min(MAX_SIDE, Math.max(400, Math.round(Math.max(img.w / size.w, (img.h / size.h) * ratio))));
    const W = ratio >= 1 ? wide : Math.round(Math.min(wide, MAX_SIDE * ratio)), H = Math.round(W / ratio);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d')!;
    if (!fit) { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); }
    g.drawImage(img.el, left * W, top * H, size.w * W, size.h * H);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, fit ? 'image/png' : 'image/jpeg', 0.9));
    if (!blob) throw new Error('Obrázek nejde zpracovat.');
    onDone(await act('asset.upload', { kind, base64: await fileToBase64(blob), removeBackground: clean && !!cut, use: kind !== 'reward' }));
  });
  return (
    <Dialog title="Upravit obrázek" onClose={onClose} footer={<><Btn onClick={onClose}>Zrušit</Btn><Btn tone="main" busy={task.busy === 'save'} disabled={!img} onClick={save}>Použít</Btn></>}>
      <div ref={box} className={`relative mx-auto overflow-hidden touch-none cursor-move rounded border border-gray-300 dark:border-gray-600 bg-[length:20px_20px] ${dark ? 'bg-[repeating-conic-gradient(#26282d_0_25%,#17191c_0_50%)]' : 'bg-[repeating-conic-gradient(#e5e7eb_0_25%,#fff_0_50%)]'}`} style={{ aspectRatio: ratio, width: `min(100%, ${Math.round(320 * ratio)}px)` }}
        tabIndex={0} role="application" aria-label="Posun obrázku šipkami nebo tažením"
        onKeyDown={(e) => { const d = { ArrowLeft: [-0.03, 0], ArrowRight: [0.03, 0], ArrowUp: [0, -0.03], ArrowDown: [0, 0.03] }[e.key]; if (d) { e.preventDefault(); move(d[0], d[1]); } }}
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const d = drag.current, b = box.current; if (!d || !b) return; move((e.clientX - d.x) / b.clientWidth, (e.clientY - d.y) / b.clientHeight); d.x = e.clientX; d.y = e.clientY; }}
        onPointerUp={() => { drag.current = null; }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {img ? <img src={clean && cut ? cut : img.el.src} alt="" draggable={false} className="absolute max-w-none pointer-events-none" style={{ left: `${left * 100}%`, top: `${top * 100}%`, width: `${size.w * 100}%`, height: `${size.h * 100}%` }} /> : null}
      </div>
      <label className="block text-sm">Přiblížení<input type="range" min={1} max={4} step={0.02} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-full accent-brand-600 h-11" /></label>
      {fit && cut ? <Check label="Odstranit pozadí (i uvnitř písmen)" checked={clean} onChange={setClean} /> : null}
      {fit && (clean || !cut) ? <Check label="Zkusit na tmavém podkladu" checked={dark} onChange={setDark} /> : null}
      {img && Math.max(img.w, img.h) < 400 && file.type !== 'image/svg+xml' ? <p className={mutedClass}>Obrázek má jen {img.w} × {img.h} px, při tisku bude rozmazaný.</p> : null}
      {task.note}
    </Dialog>
  );
}

/** Řádek s obrázkem: náhled, nahrání s ořezem, odebrání. */
export function ImageField({ label, hint, kind, value, onRemove, onUploaded }: { label: string; hint?: string; kind: AssetKind; value: string | null; onRemove: () => void; onUploaded?: (a: AssetMeta) => void }) {
  const [file, setFile] = useState<File | null>(null);
  return (
    <div className="flex items-center gap-4 py-2">
      <span className="w-20 h-14 shrink-0 rounded border border-gray-200 dark:border-gray-600 bg-[repeating-conic-gradient(#e5e7eb_0_25%,#fff_0_50%)] bg-[length:14px_14px] overflow-hidden grid place-items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {value ? <img src={`/api/loyalty/asset/${value}?v=s`} alt="" className="max-w-full max-h-full object-contain" /> : null}
      </span>
      <div className="min-w-0 flex-1"><p className="text-sm font-medium">{label}</p>{hint ? <p className="text-xs text-gray-600 dark:text-gray-400">{hint}</p> : null}</div>
      <FileBtn onFile={setFile}>{value ? 'Změnit' : 'Nahrát'}</FileBtn>
      {value ? <button type="button" aria-label={`${label}: odebrat`} onClick={onRemove} className="w-11 h-11 -ml-2 grid place-items-center text-gray-600 dark:text-gray-400"><Trash2 className="h-4 w-4" /></button> : null}
      {file ? <Cropper file={file} kind={kind} onClose={() => setFile(null)} onDone={(r) => { setFile(null); onUploaded?.(r.asset); }} /> : null}
    </div>
  );
}
