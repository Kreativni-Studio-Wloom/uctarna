/* Tiskové vzory karty. Stejné SVG kreslí web, editor i generátor obrázků. */

export const PATTERNS = ['none', 'guilloche', 'stripes', 'check', 'scales', 'dots', 'weave', 'rays'] as const;
export type Pattern = (typeof PATTERNS)[number];
export const PATTERN_LABELS: Record<Pattern, string> = { none: 'Bez vzoru', guilloche: 'Ceninový', stripes: 'Markýza', check: 'Ubrus', scales: 'Šupiny', dots: 'Puntíky', weave: 'Ošatka', rays: 'Paprsky' };

const W = 1000;
const H = 630;

function shapes(p: Pattern, ink: string): string {
  switch (p) {
    case 'none':
      return '';
    case 'guilloche': {
      // Propletené křivky jako na starých členských průkazech a ceninách.
      let d = '';
      for (let i = 0; i < 16; i++) {
        const y = 315 + (i - 7.5) * 9;
        const a = 210 * Math.sin((i / 15) * Math.PI) + 40;
        d += `M-40 ${y.toFixed(0)}q65 ${(i % 2 ? -a : a).toFixed(0)} 130 0${'t130 0'.repeat(8)}`;
      }
      return `<path d="${d}" fill="none" stroke="${ink}" stroke-width="1.6" opacity=".26"/>`;
    }
    case 'stripes': {
      let r = '';
      for (let i = 0; i < 7; i++) r += `<path d="M${i * 144} 0h72v${H - 40}a36 36 0 0 1-72 0z"/>`;
      return `<g fill="${ink}" opacity=".09">${r}</g>`;
    }
    case 'check':
      return `<defs><pattern id="c" width="90" height="90" patternUnits="userSpaceOnUse"><path d="M0 0h45v90h-45z" fill="${ink}" opacity=".07"/><path d="M0 0h90v45h-90z" fill="${ink}" opacity=".07"/></pattern></defs><rect width="${W}" height="${H}" fill="url(#c)"/>`;
    case 'scales':
      return `<defs><pattern id="s" width="100" height="100" patternUnits="userSpaceOnUse"><path d="M0 50a50 50 0 0 1 100 0M18 50a32 32 0 0 1 64 0M35 50a15 15 0 0 1 30 0M-50 100a50 50 0 0 1 100 0M-32 100a32 32 0 0 1 64 0M-15 100a15 15 0 0 1 30 0M50 100a50 50 0 0 1 100 0M68 100a32 32 0 0 1 64 0M85 100a15 15 0 0 1 30 0" fill="none" stroke="${ink}" stroke-width="2.4" opacity=".2"/></pattern></defs><rect width="${W}" height="${H}" fill="url(#s)"/>`;
    case 'dots':
      return `<defs><pattern id="d" width="64" height="64" patternUnits="userSpaceOnUse"><g fill="${ink}" opacity=".13"><circle cx="16" cy="16" r="9"/><circle cx="48" cy="48" r="9"/></g></pattern></defs><rect width="${W}" height="${H}" fill="url(#d)"/>`;
    case 'weave':
      return `<defs><pattern id="w" width="80" height="80" patternUnits="userSpaceOnUse"><g stroke="${ink}" stroke-width="5" opacity=".1"><path d="M4 8h32M4 20h32M4 32h32M44 48h32M44 60h32M44 72h32M48 4v32M60 4v32M72 4v32M8 44v32M20 44v32M32 44v32"/></g></pattern></defs><rect width="${W}" height="${H}" fill="url(#w)"/>`;
    case 'rays': {
      let d = '';
      for (let i = 0; i < 18; i++) {
        const a = (i * 10 * Math.PI) / 180;
        const b = ((i * 10 + 5) * Math.PI) / 180;
        d += `M500 700L${(500 - Math.cos(a) * 1300).toFixed(0)} ${(700 - Math.sin(a) * 1300).toFixed(0)}L${(500 - Math.cos(b) * 1300).toFixed(0)} ${(700 - Math.sin(b) * 1300).toFixed(0)}z`;
      }
      return `<path d="${d}" fill="${ink}" opacity=".08"/>`;
    }
  }
}
export const patternSvg = (p: Pattern, ink: string, w = W, h = H): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${shapes(p, ink)}</svg>`;
export const patternUri = (p: Pattern, ink: string, w?: number, h?: number) => (p === 'none' ? null : `data:image/svg+xml;utf8,${encodeURIComponent(patternSvg(p, ink, w, h))}`);

/** Fajfka v razítku, když podnik nemá vlastní ikonu (viewBox 24 × 24). */
export const CHECK = 'M5.5 12.6l4.3 4.3 8.7-9.4';
/** Natočení ikony v razítku: každé políčko nepatrně jinak, ale pokaždé stejně. */
export const stampTurn = (i: number) => [-7, 4, -3, 8, -5, 6, -8, 2, 7, -4][i % 10];
