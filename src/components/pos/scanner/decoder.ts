/**
 * Dekodér snímků z kamery: nativní BarcodeDetector (Android, Chrome, Edge),
 * jinak ZXing ve Web Workeru. Oba čtou jen výřez uprostřed obrazu (rámeček),
 * takže jsou rychlejší a nepřečtou omylem jiný kód vedle.
 */

export interface FrameRegion {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface BarcodeDecoder {
  kind: 'native' | 'zxing';
  /** Vrátí přečtené kódy ve výřezu snímku (prázdné pole = nic). */
  detect(video: HTMLVideoElement, region: FrameRegion): Promise<string[]>;
  dispose(): void;
}

const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];
/** Delší strana výřezu posílaného do ZXing – víc už čtení EAN nezlepší, jen zpomalí. */
const ZXING_MAX_SIDE = 1280;

type NativeDetectorCtor = new (opts: { formats: string[] }) => {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
};

async function createNativeDecoder(qr: boolean): Promise<BarcodeDecoder | null> {
  const Ctor = (globalThis as unknown as { BarcodeDetector?: NativeDetectorCtor & { getSupportedFormats?: () => Promise<string[]> } })
    .BarcodeDetector;
  if (!Ctor || typeof Ctor.getSupportedFormats !== 'function') return null;
  try {
    const supported = await Ctor.getSupportedFormats();
    const formats = [...NATIVE_FORMATS, ...(qr ? ['qr_code'] : [])].filter((f) => supported.includes(f));
    if (qr && !formats.includes('qr_code')) return null;
    if (!formats.includes('ean_13')) return null;
    const detector = new Ctor({ formats });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) return null;
    return {
      kind: 'native',
      async detect(video, r) {
        if (canvas.width !== r.sw || canvas.height !== r.sh) {
          canvas.width = r.sw;
          canvas.height = r.sh;
        }
        ctx.drawImage(video, r.sx, r.sy, r.sw, r.sh, 0, 0, r.sw, r.sh);
        const found = await detector.detect(canvas);
        return found.map((b) => b.rawValue).filter(Boolean);
      },
      dispose() {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  } catch {
    return null;
  }
}

function createZxingDecoder(qr: boolean): BarcodeDecoder {
  const worker = new Worker(new URL('./zxing.worker.ts', import.meta.url), { type: 'module' });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  let nextId = 1;
  let spare: ArrayBuffer | null = null;
  const pending = new Map<number, (codes: string[]) => void>();

  worker.onmessage = (e: MessageEvent<{ type: string; id?: number; codes?: string[]; buffer?: ArrayBuffer }>) => {
    const msg = e.data;
    if (msg.type !== 'result' || msg.id === undefined) return;
    if (msg.buffer) spare = msg.buffer;
    pending.get(msg.id)?.(msg.codes ?? []);
    pending.delete(msg.id);
  };

  return {
    kind: 'zxing',
    detect(video, r) {
      const scale = Math.min(1, ZXING_MAX_SIDE / Math.max(r.sw, r.sh));
      const w = Math.max(1, Math.round(r.sw * scale));
      const h = Math.max(1, Math.round(r.sh * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.drawImage(video, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      let buffer: ArrayBuffer;
      if (spare && spare.byteLength === data.byteLength) {
        new Uint8ClampedArray(spare).set(data);
        buffer = spare;
      } else {
        buffer = data.slice().buffer;
      }
      spare = null;
      const id = nextId++;
      return new Promise<string[]>((resolve) => {
        pending.set(id, resolve);
        worker.postMessage({ type: 'frame', id, width: w, height: h, buffer, qr }, [buffer]);
      });
    },
    dispose() {
      worker.terminate();
      pending.forEach((resolve) => resolve([]));
      pending.clear();
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

/** `qr` zapíná čtení QR kódů; bez věrnostního programu se hledají jen čárové kódy a čtení je rychlejší. */
export async function createBarcodeDecoder(qr = false): Promise<BarcodeDecoder> {
  return (await createNativeDecoder(qr)) ?? createZxingDecoder(qr);
}
