/**
 * Pípnutí a vibrace po načtení kódu. Malý modul bez závislostí – smí být
 * v hlavním balíčku, aby šel zvuk odemknout přímo při kliknutí na tlačítko
 * (iOS pustí WebAudio jen z gesta uživatele).
 */

let audioCtx: AudioContext | null = null;

/** Zavolat v obsluze kliknutí, které otevírá čtečku. */
export function unlockScanAudio(): void {
  try {
    if (!audioCtx) {
      const Ctor =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') void audioCtx.resume();
  } catch {
    audioCtx = null;
  }
}

function tone(freq: number, durationMs: number, startOffset = 0, volume = 0.18) {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const t0 = audioCtx.currentTime + startOffset;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'square';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationMs / 1000);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t0);
  osc.stop(t0 + durationMs / 1000 + 0.02);
}

export function scanFeedback(kind: 'ok' | 'unknown'): void {
  try {
    if (kind === 'ok') {
      tone(1760, 70);
      navigator.vibrate?.(35);
    } else {
      tone(330, 110, 0, 0.14);
      tone(260, 140, 0.13, 0.14);
      navigator.vibrate?.([60, 60, 60]);
    }
  } catch {
    /* zvuk ani vibrace nejsou podstatné */
  }
}
