'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { ProgramConfig } from '@/lib/loyalty/config';
import type { ProgramFacts } from '@/lib/loyalty/present';
import type { ProgramView } from '@/lib/loyalty/server/actions';
import { patternUri } from '@/lib/loyalty/pattern';
import { adminFetch } from './data';

const factsOf = (p: ProgramView): ProgramFacts => ({ id: p.id, slug: p.slug ?? 'obchod', running: true, accepts: true, endsAt: null, version: p.version, stores: Object.values(p.storePages).map(({ slug, name, address, hours }) => ({ slug, name, address, hours })) });

/** Skutečná zákaznická stránka v rámu; vzhled dostává z editoru bez ukládání. */
export function Frame({ program, config, screen, device, tierId }: { program: ProgramView; config: ProgramConfig; screen: 'page' | 'card'; device: 'mobile' | 'desktop'; tierId?: string | null }) {
  const W = device === 'mobile' ? 390 : 1180;
  const H = device === 'mobile' ? 780 : 740;
  const wrap = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0.5);
  const [ready, setReady] = useState(0);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const o = new ResizeObserver(() => setScale(el.clientWidth / W));
    o.observe(el);
    return () => o.disconnect();
  }, [W]);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.source === frame.current?.contentWindow && e.data?.type === 'vernostni-nahled-ready') setReady((n) => n + 1); };
    addEventListener('message', on);
    return () => removeEventListener('message', on);
  }, []);
  useEffect(() => { if (ready) frame.current?.contentWindow?.postMessage({ type: 'vernostni-nahled', facts: factsOf(program), config, screen, tierId }, location.origin); }, [ready, program, config, screen, tierId]);
  return (
    <div ref={wrap} className={`relative overflow-hidden border border-gray-300 dark:border-gray-600 bg-white ${device === 'mobile' ? 'rounded-[22px]' : 'rounded-lg'}`} style={{ aspectRatio: `${W}/${H}` }}>
      <iframe ref={frame} src="/vernostni/nahled" title={device === 'mobile' ? 'Náhled v telefonu' : 'Náhled na počítači'} style={{ position: 'absolute', left: 0, top: 0, maxWidth: 'none', width: W, height: H, transform: `scale(${scale})`, transformOrigin: '0 0', border: 0 }} />
    </div>
  );
}

/** Obrázek vykreslený serverem z uloženého konceptu (galerie, Wallet). */
export function ServerImage({ program, what, alt, className }: { program: ProgramView; what: string; alt: string; className?: string }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    adminFetch(`/api/loyalty/image/preview?p=${program.id}&what=${what}&r=${program.draftRev}`).then(async (r) => { if (!r.ok) throw new Error(); const u = URL.createObjectURL(await r.blob()); if (alive) { setFailed(false); setSrc((o) => { if (o) URL.revokeObjectURL(o); return u; }); } else URL.revokeObjectURL(u); }).catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, [program.id, program.draftRev, what]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt={alt} className={className} /> : <div className={`bg-gray-100 dark:bg-gray-700 grid place-items-center text-sm text-gray-600 dark:text-gray-300 ${className}`} style={{ aspectRatio: what === 'gallery-phone' ? '9/16' : '1.586' }}>{failed ? 'Náhled nejde načíst' : 'Kreslím náhled…'}</div>;
}

export function MiniCard({ name, bg, text, accent, pattern, font, className = '' }: { name: string; bg: { type: string; color: string; color2: string; angle: number }; text: string; accent: string; pattern: Parameters<typeof patternUri>[0]; font: string; className?: string }) {
  const uri = patternUri(pattern, text);
  return (
    <span aria-hidden className={`block relative overflow-hidden rounded-md aspect-[1.586] p-[7%] text-left ${className}`} style={{ backgroundColor: bg.color, backgroundImage: [uri ? `url("${uri}")` : '', bg.type === 'gradient' ? `linear-gradient(${bg.angle}deg,${bg.color},${bg.color2})` : ''].filter(Boolean).join(',') || undefined, backgroundSize: 'cover', color: text, fontFamily: `vk-${font},system-ui` }}>
      <span className="block font-bold text-sm leading-tight truncate">{name}</span>
      <span className="absolute left-[7%] bottom-[9%] font-bold text-lg leading-none" style={{ color: accent }}>70</span>
    </span>
  );
}
