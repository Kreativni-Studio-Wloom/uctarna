/// <reference lib="webworker" />
/**
 * Dekódování čárových kódů mimo hlavní vlákno (záloha tam, kde prohlížeč nemá
 * nativní BarcodeDetector – hlavně Safari / iPhone). WASM se servíruje z vlastní
 * domény (/_next/static/media), takže ho service worker nacachuje i pro offline.
 */
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';

const wasmUrl = new URL('zxing-wasm/reader/zxing_reader.wasm', import.meta.url).href;

prepareZXingModule({
  overrides: {
    locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
  },
  fireImmediately: true,
}).then(
  () => self.postMessage({ type: 'ready' }),
  (error: unknown) => self.postMessage({ type: 'error', message: String(error) })
);

const OPTIONS: ReaderOptions = {
  formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128'],
  tryHarder: true,
  tryRotate: false,
  tryInvert: false,
  maxNumberOfSymbols: 1,
};
const OPTIONS_QR: ReaderOptions = { ...OPTIONS, formats: [...(OPTIONS.formats as string[]), 'QRCode'] as ReaderOptions['formats'] };

type FrameMessage = { type: 'frame'; id: number; width: number; height: number; buffer: ArrayBuffer; qr?: boolean };

self.onmessage = async (event: MessageEvent<FrameMessage>) => {
  const msg = event.data;
  if (msg?.type !== 'frame') return;
  let codes: string[] = [];
  try {
    const image = new ImageData(new Uint8ClampedArray(msg.buffer), msg.width, msg.height);
    const results = await readBarcodes(image, msg.qr ? OPTIONS_QR : OPTIONS);
    codes = results.filter((r) => r.isValid && r.text).map((r) => r.text);
  } catch {
    codes = [];
  }
  // Buffer se vrací zpět, aby se nemusel pro každý snímek alokovat nový.
  (self as unknown as Worker).postMessage({ type: 'result', id: msg.id, codes, buffer: msg.buffer }, [msg.buffer]);
};
