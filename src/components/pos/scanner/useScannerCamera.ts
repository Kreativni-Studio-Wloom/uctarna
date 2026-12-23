'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createBarcodeDecoder, type BarcodeDecoder, type FrameRegion } from './decoder';
import { ScanGate } from './scanGate';

export type CameraStatus = 'starting' | 'running' | 'denied' | 'unavailable' | 'error';

/** Kolik nad a pod rámečkem se ještě čte – kód nemusí být přesně uvnitř. */
const REGION_MARGIN_Y = 0.35;

/**
 * Výřez snímku (v pixelech videa) pro dekódování: celá šířka obrazu (široký kód
 * často přesahuje rámeček, hlavně na telefonu na výšku) a svisle pás kolem rámečku,
 * aby se nepřečetl jiný kód nad nebo pod ním. Video je object-fit: cover.
 */
function regionFor(video: HTMLVideoElement, frame: HTMLElement | null): FrameRegion {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const full = { sx: 0, sy: 0, sw: vw, sh: vh };
  if (!frame || !vw || !vh) return full;
  const vRect = video.getBoundingClientRect();
  const fRect = frame.getBoundingClientRect();
  if (!vRect.width || !vRect.height) return full;

  const scale = Math.max(vRect.width / vw, vRect.height / vh);
  const offY = (vh * scale - vRect.height) / 2;
  const my = fRect.height * REGION_MARGIN_Y;

  const y0 = Math.max(0, (fRect.top - vRect.top - my + offY) / scale);
  const y1 = Math.min(vh, (fRect.bottom - vRect.top + my + offY) / scale);
  if (y1 - y0 < 32) return full;
  return { sx: 0, sy: Math.round(y0), sw: vw, sh: Math.round(y1 - y0) };
}

interface Options {
  videoRef: RefObject<HTMLVideoElement>;
  frameRef: RefObject<HTMLElement>;
  onCode: (code: string) => void;
  paused?: boolean;
  /** Číst kromě čárových kódů i QR (věrnostní karty) */
  qr?: boolean;
}

export function useScannerCamera({ videoRef, frameRef, onCode, paused = false, qr = false }: Options) {
  const [status, setStatus] = useState<CameraStatus>('starting');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const gateRef = useRef(new ScanGate());
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let decoder: BarcodeDecoder | null = null;
    let timer: number | null = null;

    const stop = () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      decoder?.dispose();
      trackRef.current = null;
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('unavailable');
        return;
      }
      // Kamera a dekodér startují souběžně – na iPhonu se mezitím stahuje WASM.
      const decoderPromise = createBarcodeDecoder(qr);
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
      } catch (err) {
        decoderPromise.then((d) => d.dispose(), () => undefined);
        if (cancelled) return;
        const name = (err as { name?: string })?.name;
        setStatus(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' ? 'unavailable' : 'error');
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        decoderPromise.then((d) => d.dispose(), () => undefined);
        return;
      }

      const track = stream.getVideoTracks()[0];
      trackRef.current = track ?? null;
      try {
        const caps = (track?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] };
        setTorchSupported(caps.torch === true);
        if (caps.focusMode?.includes('continuous')) {
          await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
        }
      } catch {
        /* ostření a svítilna nejsou všude */
      }

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        /* autoplay bez zvuku projde; chyba jen při rychlém zavření */
      }

      try {
        decoder = await decoderPromise;
      } catch {
        if (!cancelled) setStatus('error');
        return;
      }
      if (cancelled) {
        decoder.dispose();
        return;
      }
      setStatus('running');

      const interval = decoder.kind === 'native' ? 50 : 15;
      const tick = async () => {
        if (cancelled || !decoder) return;
        const v = videoRef.current;
        if (v && !pausedRef.current && !document.hidden && v.readyState >= 2 && v.videoWidth) {
          try {
            const codes = await decoder.detect(v, regionFor(v, frameRef.current));
            if (cancelled) return;
            const now = performance.now();
            for (const code of codes) {
              const accepted = gateRef.current.push(code, now);
              if (accepted) onCodeRef.current(accepted);
            }
          } catch {
            /* jeden vadný snímek nevadí */
          }
        }
        if (!cancelled) timer = window.setTimeout(tick, interval);
      };
      void tick();
    })();

    return stop;
  }, [videoRef, frameRef, qr]);

  const toggleTorch = useCallback(async () => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }, [torchOn]);

  const resetGate = useCallback(() => gateRef.current.reset(), []);

  return { status, torchSupported, torchOn, toggleTorch, resetGate };
}
