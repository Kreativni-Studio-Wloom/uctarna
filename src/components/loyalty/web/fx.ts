/** Papírové konfety v barvách obchodu. Bez knihovny, uklidí se samy. */
export function confetti(host: HTMLElement | null, intensity: string) {
  if (!host || intensity === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const n = { subtle: 16, normal: 34, rich: 64 }[intensity] ?? 34;
  const box = document.createElement('div');
  box.className = 'papirky';
  box.setAttribute('aria-hidden', 'true');
  const s = getComputedStyle(host);
  const colors = ['--ca', '--p', '--c', '--tx'].map((v) => s.getPropertyValue(v).trim()).filter(Boolean);
  for (let i = 0; i < n; i++) {
    const e = document.createElement('i');
    e.style.cssText = `--k:${colors[i % colors.length]};--x:${(Math.random() * 90 - 45).toFixed(0)}vw;--y:${(-12 - Math.random() * 24).toFixed(0)}vh;--z:${(Math.random() * 900 - 450).toFixed(0)}deg;--d:${(1.4 + Math.random() * 1.1).toFixed(2)}s`;
    box.appendChild(e);
  }
  host.appendChild(box);
  setTimeout(() => box.remove(), 2800);
}
