import { type Draft, parseText, tableRows, limit } from './productImport';

function decode(data: Uint8Array) {
  if (data[0] === 255 && data[1] === 254) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 254 && data[1] === 255) return new TextDecoder('utf-16be').decode(data);
  try {
    return new TextDecoder('utf8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1250').decode(data);
  }
}

async function photo(file: File) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    const scale = Math.min(1, 2600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth * scale;
    canvas.height = img.naturalHeight * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject()), 'image/jpeg', 0.88),
    );
  } catch {
    throw Error('Fotku nelze otevřít. Zkuste JPG nebo PNG.');
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

export async function readProducts(file: File, extract: (body: Blob) => Promise<Draft[]>) {
  if (!file.size || file.size > 20000000) throw Error('Soubor je prázdný nebo přesahuje 20 MB.');
  const ext = file.name.split('.').pop()!.toLowerCase();
  if (ext === 'pdf' || file.type === 'application/pdf')
    return extract(file.slice(0, file.size, 'application/pdf'));
  if (file.type.startsWith('image/') || /^(jpe?g|png|gif|webp|bmp|heic|avif)$/.test(ext))
    return extract(await photo(file));

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/^(xlsx?|xlsb|xlsm|ods|numbers)$/.test(ext)) {
    const { read, utils } = await import('@e965/xlsx');
    const book = read(bytes, { sheetRows: limit + 2 });
    return book.SheetNames.flatMap((name) => {
      const sheet = book.Sheets[name];
      if (sheet['!fullref']) throw Error('Rozdělte tabulku na menší části.');
      return tableRows(
        utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '', blankrows: false }),
      );
    });
  }
  if (ext === 'docx' || ext === 'odt') {
    const { unzipSync, strFromU8 } = await import('fflate');
    const path = ext === 'docx' ? 'word/document.xml' : 'content.xml';
    const xml = unzipSync(bytes, { filter: (f) => f.name === path && f.originalSize <= 5000000 })[path];
    if (!xml) throw Error('Dokument nelze přečíst. Zkuste export do PDF.');
    const doc = new DOMParser().parseFromString(strFromU8(xml), 'application/xml');
    const text = Array.from(doc.getElementsByTagNameNS('*', 'p'), (p) => p.textContent).join('\n');
    return extract(new Blob([text], { type: 'text/plain' }));
  }
  if (/^(csv|cvc|tsv|txt|md|json|xml|html?|log|yaml|yml)$/.test(ext) || file.type.startsWith('text/')) {
    const text = decode(bytes);
    if (/^(csv|cvc|tsv)$/.test(ext)) return parseText(text, true);
    if (ext === 'txt') {
      const rows = parseText(text, false);
      if (rows.every((r) => r.price)) return rows;
    }
    return extract(new Blob([text], { type: 'text/plain' }));
  }
  throw Error('Neznámý formát. Zkuste export do PDF nebo CSV.');
}
