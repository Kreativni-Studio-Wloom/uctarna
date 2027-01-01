import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { createAnthropic } from '@ai-sdk/anthropic';
import { APICallError, NoObjectGeneratedError } from 'ai';
import sharp from 'sharp';
import { prepareInput, readPlan, toProposal } from '../src/app/api/restaurant/import/recognize';
import { isTable } from '../src/lib/restaurant/model';

async function main() {
  const [file, ...extra] = process.argv.slice(2);
  if (!file || extra.length || !/\.(jpe?g|png)$/i.test(file)) {
    throw new Error('Zadejte jeden obrázek pomocí npm run restaurant:ai -- cesta/k/fotce.jpg');
  }
  if ((await stat(file)).size > 25 * 1024 * 1024) throw new Error('Obrázek je větší než 25 MB.');
  const image = sharp(await readFile(file), { limitInputPixels: 55_000_000 });
  const { format } = await image.metadata();
  if (format !== 'jpeg' && format !== 'png') throw new Error('Podporované jsou jen JPG a PNG.');
  const data = await image.rotate().resize(1280, 960, { fit: 'inside', withoutEnlargement: true }).toBuffer();
  const input = await prepareInput({ data, mediaType: format === 'jpeg' ? 'image/jpeg' : 'image/png' });

  const path = join(homedir(), '.config/uctarna/restaurant-ai.env');
  const info = await stat(path);
  if (info.mode & 0o077) throw new Error('Soubor s klíčem musí mít oprávnění 600.');
  const apiKey = parseEnv(await readFile(path, 'utf8')).ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error('Chybí testovací klíč Anthropic.');

  // Klíč nepředáváme do procesního prostředí ani případnému vlastnímu API proxy.
  const provider = createAnthropic({ apiKey, baseURL: 'https://api.anthropic.com/v1' });
  try {
    const { object, usage } = await readPlan(input, {
      model: provider('claude-sonnet-4-6'),
      maxRetries: 0,
      maxOutputTokens: 1600,
      abortSignal: AbortSignal.timeout(60_000),
    });
    const plan = toProposal(object);
    const tables = plan.rooms.flatMap(r => r.objects.filter(isTable));
    console.log('Počet stolů a barových míst', tables.length);
    console.table(tables.map(({ name, type, seats, x, y }) => ({ name, type, seats, x, y })));
    console.log('Tokeny (vstup, výstup)', usage.inputTokens, usage.outputTokens);
  } catch (error) {
    // Chyba SDK může obsahovat hlavičky dotazu nebo fotku.
    if (NoObjectGeneratedError.isInstance(error)) throw new Error('AI nedokončila návrh v limitu. Dotaz se neopakuje.');
    const status = APICallError.isInstance(error) ? error.statusCode : undefined;
    throw new Error(`Dotaz na AI selhal (${status ?? 'bez odpovědi'}). Dotaz se neopakuje.`);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
