import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/firebase', () => ({ db: {} }));

import { hasSeenOnboarding, parseTourRun } from '@/lib/onboarding';
import { printStepText, tourSteps } from '@/components/onboarding/steps';

describe('průvodce', () => {
  it('výdej vysvětluje jen bistru', () => {
    expect(tourSteps('prodejna').some((s) => s.id === 'vydej')).toBe(false);
    expect(tourSteps('bistro').some((s) => s.id === 'vydej')).toBe(true);
    expect(tourSteps('restaurant').some((s) => s.id === 'vydej')).toBe(false);
  });

  it('kroky mají jedinečná ID a začínají i končí bez zvýraznění', () => {
    const steps = tourSteps('bistro');
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    expect(steps[0].target).toBeUndefined();
    expect(steps[steps.length - 1].target).toBeUndefined();
  });

  it('rozjetý průvodce patří jen své prodejně a poškozený záznam se zahodí', () => {
    const raw = JSON.stringify({ storeId: 'a', step: 'qr', paused: true });
    expect(parseTourRun(raw, 'a')).toEqual({ storeId: 'a', step: 'qr', paused: true });
    expect(parseTourRun(raw, 'b')).toBeNull();
    expect(parseTourRun('{', 'a')).toBeNull();
    expect(parseTourRun(null, 'a')).toBeNull();
  });

  it('účet se záznamem ho podruhé neuvidí, ani když čas ještě nepotvrdil server', () => {
    expect(hasSeenOnboarding({ uid: 'u', onboarding: { seenAt: null } })).toBe(true);
    expect(hasSeenOnboarding({ uid: 'u' })).toBe(false);
  });

  it('text o tisku odpovídá prohlížeči', () => {
    expect(printStepText({ supported: true })).toContain('to umí');
    expect(printStepText({ supported: false })).toContain('Bluefy');
  });
});
