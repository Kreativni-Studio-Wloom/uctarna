import path from 'node:path';
import sharp from 'sharp';
import { createWorker, OEM, PSM } from 'tesseract.js';
import { emptyRow, parseText } from '../productImport';

export async function readPricePhoto(data: Buffer) {
  const image = await sharp(data, { limitInputPixels: 12_000_000 })
    .rotate()
    .resize(2600, 2600, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: 'white' })
    .greyscale()
    .normalize()
    .png()
    .toBuffer();
  const worker = await createWorker('ces', OEM.LSTM_ONLY, {
    langPath: path.join(process.cwd(), 'node_modules/@tesseract.js-data/ces/4.0.0_best_int'),
    cacheMethod: 'none',
    errorHandler: () => {}, // The worker also rejects the pending operation.
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    const { data: { text } } = await worker.recognize(image);
    return text.split(/\r?\n/).flatMap((raw) => {
      const line = raw.trim().replace(/[.·…]{2,}/g, ' ').replace(/\s+/g, ' ');
      if (!line || /^(?:ceník|název cena|celkem|součet|mezisoučet)\b/iu.test(line)) return [];
      // Keep unparsed lines visible so the user can correct missing prices.
      const [row] = parseText(line.replace(/[;|]/g, ' '), false);
      return [{ ...(row ?? { ...emptyRow, name: line }), uncertain: true }];
    });
  } finally {
    await worker.terminate();
  }
}
