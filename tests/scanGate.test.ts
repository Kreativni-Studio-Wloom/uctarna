import { describe, expect, it } from 'vitest';
import { ScanGate } from '@/components/pos/scanner/scanGate';

const A = '8594001021499';
const B = '036000291452';

describe('ScanGate', () => {
  it('potvrdí kód až ve druhém snímku', () => {
    const g = new ScanGate();
    expect(g.push(A, 0)).toBeNull();
    expect(g.push(A, 80)).toBe(A);
  });

  it('dokud je kód v záběru, nepřidá ho znovu', () => {
    const g = new ScanGate();
    g.push(A, 0);
    g.push(A, 80);
    for (let t = 160; t < 3000; t += 80) expect(g.push(A, t)).toBeNull();
  });

  it('po odchodu ze záběru přidá další kus', () => {
    const g = new ScanGate();
    g.push(A, 0);
    g.push(A, 80);
    expect(g.push(A, 1200)).toBeNull();
    expect(g.push(A, 1280)).toBe(A);
  });

  it('jiný kód přidá hned po sobě', () => {
    const g = new ScanGate();
    g.push(A, 0);
    g.push(A, 80);
    expect(g.push(B, 400)).toBeNull();
    expect(g.push(B, 480)).toBe(B);
  });

  it('jednorázové chybné čtení neprojde', () => {
    const g = new ScanGate();
    expect(g.push(A, 0)).toBeNull();
    expect(g.push(B, 80)).toBeNull();
    expect(g.push(A, 160)).toBeNull();
  });
});
