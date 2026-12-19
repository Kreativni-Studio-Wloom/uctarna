import { describe, expect, it } from 'vitest';
import { barcodeKey, buildBarcodeIndex, hasValidGtinChecksum, validateProductBarcode } from '@/lib/ean';

describe('ean', () => {
  it('kontroluje kontrolní číslici', () => {
    expect(hasValidGtinChecksum('8594001021499')).toBe(true);
    expect(hasValidGtinChecksum('8594001021498')).toBe(false);
    expect(hasValidGtinChecksum('96385074')).toBe(true); // EAN-8
    expect(hasValidGtinChecksum('036000291452')).toBe(true); // UPC-A
  });

  it('UPC-A a EAN-13 s nulou mají stejný klíč', () => {
    expect(barcodeKey('036000291452')).toBe(barcodeKey('0036000291452'));
    expect(barcodeKey(' 8594 0010 21499 ')).toBe('08594001021499');
    expect(barcodeKey('abc-12')).toBe('ABC12');
  });

  it('validuje kód produktu', () => {
    expect(validateProductBarcode('')).toEqual({ ok: true, value: '' });
    expect(validateProductBarcode('8594001021499')).toEqual({ ok: true, value: '8594001021499' });
    expect(validateProductBarcode('8594001021498').ok).toBe(false);
    expect(validateProductBarcode('INT-0042')).toEqual({ ok: true, value: 'INT0042' });
    expect(validateProductBarcode('ab ?').ok).toBe(false);
  });

  it('najde produkt podle kódu', () => {
    const index = buildBarcodeIndex([{ id: 'a', ean: '036000291452' }, { id: 'b' }]);
    expect(index.get(barcodeKey('0036000291452'))?.id).toBe('a');
  });
});
