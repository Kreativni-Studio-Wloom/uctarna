import type { CSSProperties, ReactNode } from 'react';
import { luminance } from '@/lib/loyalty/colors';
import { cardBase, stampCols, stampInk } from '@/lib/loyalty/logo';
import { CHECK, patternUri, stampTurn } from '@/lib/loyalty/pattern';
import type { PublicProgram } from '@/lib/loyalty/present';
import { Logo } from './Logo';
import { asset } from './theme';

export interface CardFaceData {
  name: string;
  balance: number;
  unitLabel: string;
  tierId?: string | null;
  tierName?: string | null;
  next?: string | null;
}

const Check = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={CHECK} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** Vzhled karty včetně barev a obrázku úrovně. */
export function cardStyle(p: PublicProgram, tierId?: string | null): CSSProperties {
  const d = p.design.card;
  const tier = p.tiers.find((t) => t.id === tierId);
  const image = tier?.cardImage ?? (d.bg.type === 'image' && !tier?.cardColor ? d.bg.image : null);
  const c = tier?.cardColor ?? d.bg.color;
  const c2 = tier?.cardColor ? tier.cardColor2 : d.bg.type === 'gradient' ? d.bg.color2 : null;
  const veil = luminance(d.text) > 0.4 ? 'rgb(0 0 0/.42)' : 'rgb(255 255 255/.55)';
  const pattern = image ? null : patternUri(d.pattern, d.text);
  const layers = [image ? `linear-gradient(${veil},${veil}),url("${asset(image)}")` : '', pattern ? `url("${pattern}")` : '', c2 ? `linear-gradient(${d.bg.angle}deg,${c},${c2})` : ''].filter(Boolean);
  return { '--c': c, '--ct': d.text, '--ca': d.accent, '--onca': stampInk(d.accent, image ? cardBase({ ...d.bg, type: 'image' }, d.text) : c), ...(layers.length ? { backgroundImage: layers.join(',') } : {}) } as CSSProperties;
}

/** Kartička. Kreslí se stejně na webu, v přehledu karet i v živém náhledu editoru. */
export function CardView({ p, face, fresh = 0, children }: { p: PublicProgram; face: CardFaceData; /** Kolik posledních razítek se má právě otisknout */ fresh?: number; children?: ReactNode }) {
  const d = p.design.card;
  const goal = p.mode === 'stamps' ? p.stampsGoal : 0;
  const icon = p.design.icon;
  const grid = goal > 0 && goal <= 20;
  const cols = stampCols(goal);
  const tier = p.tiers.find((t) => t.id === face.tierId);
  const on = cardBase(tier?.cardImage ? { ...d.bg, type: 'image' } : tier?.cardColor ? { type: tier.cardColor2 ? 'gradient' : 'color', color: tier.cardColor, color2: tier.cardColor2 ?? tier.cardColor } : d.bg, d.text);
  return (
    <div className="card" style={cardStyle(p, face.tierId)}>
      <div className="card-in">
        <div className="card-top">
          {p.design.logo ? <Logo p={p} on={on} ink={d.text} unit="cqw" area={(grid ? 210 : 300) * d.logoSize ** 2} maxW={Math.min(66, 44 * d.logoSize)} maxH={(grid ? 11.5 : 17) * Math.min(1.4, d.logoSize)} /> : <span className="card-name" style={{ fontSize: `${6.4 * d.logoSize}cqw` }}>{p.name}</span>}
          <span className="card-side">
            {grid && d.showBalance ? <span className="card-count num">{face.balance.toLocaleString('cs-CZ')}<small> / {goal}</small></span> : null}
            {d.showTier && face.tierName ? <span className="card-tier">{face.tierName}</span> : null}
          </span>
        </div>
        {grid ? (
          <div className="stamps" style={{ '--cols': cols, '--size': `${Math.min(11.8, (88 - (cols - 1) * 2) / cols).toFixed(2)}cqw` } as CSSProperties} role="img" aria-label={`${face.balance} / ${goal}`}>
            {Array.from({ length: goal }, (_, i) => {
              const yes = i < face.balance;
              const gift = p.slots.find((s) => s.at === i + 1);
              const isNew = yes && i >= face.balance - fresh;
              return (
                <span key={i} className={`stamp ${yes ? 'yes' : gift ? 'no gift' : 'no'}${isNew ? ' fresh' : ''}`} style={{ '--t': `${stampTurn(i)}deg`, '--i': isNew ? i - (face.balance - fresh) : 0 } as CSSProperties}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {yes ? (icon ? <img src={asset(icon, true)} alt="" /> : <Check />) : gift ? gift.label : i + 1}
                </span>
              );
            })}
          </div>
        ) : null}
        <div className="card-bot">
          <div>
            {d.showBalance && !grid ? <div className="card-bal num">{face.balance.toLocaleString('cs-CZ')}<small>{face.unitLabel}</small></div> : null}
            {d.showName && face.name ? <div className="card-who">{face.name}</div> : null}
          </div>
          {d.showProgress && face.next ? <div className="card-next">{face.next}</div> : null}
        </div>
      </div>
      <span className="gloss" />
      {children}
    </div>
  );
}
