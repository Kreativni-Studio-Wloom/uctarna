import type { CSSProperties } from 'react';
import { logoBox, logoOn } from '@/lib/loyalty/logo';
import type { PublicProgram } from '@/lib/loyalty/present';
import { asset } from './theme';

interface Props {
  p: PublicProgram;
  /** Barva plochy pod logem a barva textu na ní */
  on: string;
  ink: string;
  /** Plocha a největší rozměry v jednotce `unit` */
  area: number;
  maxW: number;
  maxH: number;
  unit: 'px' | 'cqw';
}

/** Logo podniku, které je na daném podkladu vždy vidět: původní, jednobarevné, nebo na destičce. */
export function Logo({ p, on, ink, area, maxW, maxH, unit }: Props) {
  const id = p.design.logo;
  if (!id) return null;
  const info = p.design.logoInfo;
  const u = (v: number) => `${v.toFixed(2)}${unit}`;
  // eslint-disable-next-line @next/next/no-img-element
  if (!info?.w || !info.h) return <img className="logo" src={asset(id, true)} alt={p.name} style={{ maxWidth: u(maxW), maxHeight: u(maxH), width: 'auto' }} />;
  const { w, h } = logoBox(info.w / info.h, area, maxW, maxH);
  const size: CSSProperties = { width: u(w), height: u(h) };
  const look = logoOn(info, on, ink);
  if (look.as === 'mono') {
    const mask = `url("${asset(id, true)}") center/contain no-repeat`;
    return <span className="logo" role="img" aria-label={p.name} style={{ ...size, background: look.ink, WebkitMask: mask, mask }} />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  const img = <img className="logo" src={asset(id, true)} alt={p.name} style={size} />;
  const pad = h * 0.2;
  return look.as === 'plate' ? <span className="logo-plate" style={{ background: look.plate, padding: `${u(pad)} ${u(pad * 1.25)}`, borderRadius: u(pad * 1.1) }}>{img}</span> : img;
}
