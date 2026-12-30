import { describe, expect, it, vi } from 'vitest';
import { utils, write } from '@e965/xlsx';
import { emptyRow, parseText, review } from '@/lib/productImport';
import { readProducts } from '@/lib/productFiles';

describe('import produktů', () => {
  it('čte české CSV včetně uvozovek, DPH, kategorie a EAN', () => {
    const rows = parseText(
      'EAN;Název;Cena (Kč);Náklady;DPH;Kategorie\n001;"Čaj; ""les""";1 249,90 Kč;9,5;12 %;Nápoje',
      true,
    );
    expect(review(rows, [], true)).toEqual([
      {
        error: '',
        product: {
          name: 'Čaj; "les"',
          price: 1249.9,
          cost: 9.5,
          vatRate: 12,
          category: 'Nápoje',
          ean: '001',
        },
      },
    ]);
  });
  it('zachová cizí písmo i desetinnou čárku uvnitř CSV', () => {
    expect(parseText('name,price\n"茶, 緑","19,50"', true)[0]).toMatchObject({
      name: '茶, 緑',
      price: '19,50',
    });
  });
  it('načte ceník z textu', () => {
    expect(
      review(parseText('Čaj – 45,- Kč\nКофе 59,90', false), [], false).map((r) => r.product.price),
    ).toEqual([45, 59.9]);
  });
  it.each(['', '0', '-10', '39 EUR', '12.349', '12k', 'Infinity'])('odmítne cenu %s', (price) => {
    expect(review([{ ...emptyRow, name: 'Test', price }], [], false)[0].error).toBeTruthy();
  });
  it('blokuje duplicity a neplatné kódy', () => {
    const row = { ...emptyRow, name: 'Med', price: '42', ean: '123' };
    const results = review(
      [row, { ...row, name: 'Čaj' }, { ...row, ean: '4006381333932' }],
      [{ name: 'med' }],
      false,
    );
    expect(results.every((r) => r.error)).toBe(true);
  });
  it.each(['xlsx', 'xls', 'ods'] as const)('přečte více listů %s bez AI', async (bookType) => {
    const book = utils.book_new();
    for (const name of ['Káva', 'Čaj'])
      utils.book_append_sheet(
        book,
        utils.aoa_to_sheet([
          ['Název', 'Cena'],
          [name, 29.5],
        ]),
        name,
      );
    const file = new File([write(book, { type: 'array', bookType })], 'cenik.' + bookType);
    const rows = await readProducts(file, vi.fn());
    expect(rows.map((r) => [r.name, r.price])).toEqual([
      ['Káva', '29.5'],
      ['Čaj', '29.5'],
    ]);
  });
  it('předá PDF beze změny přepisu a zachová nejistotu', async () => {
    const pdf = new File(['%PDF-1.4'], 'rukopis.pdf');
    const extract = vi.fn(async (body: Blob) => {
      expect(await body.text()).toBe('%PDF-1.4');
      return [{ ...emptyRow, name: 'Čaj', uncertain: true }];
    });
    const rows = await readProducts(pdf, extract);
    expect(extract.mock.calls[0][0].type).toBe('application/pdf');
    expect(rows[0].uncertain).toBe(true);
    expect(review(rows, [], false)[0].error).toBeTruthy();
  });
  it('neodesílá neznámé soubory', async () => {
    const extract = vi.fn();
    await expect(readProducts(new File(['x'], 'x.exe'), extract)).rejects.toThrow();
    expect(extract).not.toHaveBeenCalled();
  });
});

it('neignoruje sloupec navíc u neuzavřené desetinné čárky', () => {
  expect(() => parseText('name,price\nTea,12,50', true)).toThrow();
});
