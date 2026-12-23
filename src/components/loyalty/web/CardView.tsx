import type { CSSProperties, ReactNode } from 'react';
import { luminance, readableOn } from '@/lib/loyalty/colors';
import { patternUri, stampTurn } from '@/lib/loyalty/pattern';
import type { PublicProgram } from '@/lib/loyalty/present';
import { asset } from './theme';

export interface CardFaceData {
  name: string;
  balance: number;
  unitLabel: string;
  tierId?: string | null;
  tierName?: string | null;
  next?: string | null;
}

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
  return { '--c': c, '--ct': d.text, '--ca': d.accent, '--onca': readableOn(d.accent), ...(layers.length ? { backgroundImage: layers.join(',') } : {}) } as CSSProperties;
}

/** Kartička. Kreslí se stejně na webu, v přehledu karet i v živém náhledu editoru. */
export function CardView({ p, face, fresh = 0, children }: { p: PublicProgram; face: CardFaceData; /** Kolik posledních razítek se má právě otisknout */ fresh?: number; children?: ReactNode }) {
  const d = p.design.card;
  const goal = p.mode === 'stamps' ? p.stampsGoal : 0;
  const icon = p.design.icon;
  return (
    <div className="card" style={cardStyle(p, face.tierId)}>
      <div className="card-in">
        <div className="card-top">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {p.design.logo ? <img className="card-logo" src={asset(p.design.logo, true)} alt={p.name} style={{ maxHeight: `${12 * d.logoSize}cqw`, maxWidth: `${50 * Math.min(1.3, d.logoSize)}cqw` }} /> : <span className="card-name" style={{ fontSize: `${5.6 * d.logoSize}cqw` }}>{p.name}</span>}
          {d.showTier && face.tierName ? <span className="card-tier">{face.tierName}</span> : null}
        </div>
        {goal > 0 && goal <= 20 ? (
          <div className="stamps" style={{ '--cols': Math.min(10, Math.max(5, Math.ceil(goal / 2))) } as CSSProperties} role="img" aria-label={`${face.balance} / ${goal}`}>
            {Array.from({ length: goal }, (_, i) => {
              const yes = i < face.balance;
              const gift = p.slots.find((s) => s.at === i + 1);
              const isNew = yes && i >= face.balance - fresh;
              return (
                <span key={i} className={`stamp ${yes ? 'yes' : gift ? 'no gift' : 'no'}${isNew ? ' fresh' : ''}`} style={{ '--t': `${stampTurn(i)}deg`, '--i': isNew ? i - (face.balance - fresh) : 0 } as CSSProperties}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {yes ? (icon ? <img src={asset(icon, true)} alt="" /> : p.name.trim().charAt(0).toUpperCase()) : gift ? gift.label : i + 1}
                </span>
              );
            })}
          </div>
        ) : null}
        <div className="card-bot">
          <div>
            {d.showBalance ? <div className="card-bal num">{face.balance.toLocaleString('cs-CZ')}<small>{face.unitLabel}</small></div> : null}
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
