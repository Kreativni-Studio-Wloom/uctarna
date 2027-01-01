import { afterEach, expect, it, vi } from 'vitest';
import { ACCOUNT_KEY, LEGACY_KEY, loadStoredSessions, saveAccounts, switchKeyError } from '@/lib/rememberedAccounts';

afterEach(() => vi.unstubAllGlobals());

it('vyčistí dřívější hesla a zapamatuje jen nejnovejší záznam každého účtu', () => {
  const values = new Map([[LEGACY_KEY, 'old']]);
  vi.stubGlobal('localStorage', {
    getItem: values.get.bind(values),
    removeItem: values.delete.bind(values),
    setItem: values.set.bind(values),
  });
  expect(loadStoredSessions()).toEqual([]);
  expect(values.has(LEGACY_KEY)).toBe(false);
  const entry = { email: 'A@example.com', password: 'secret', displayName: null, lastUsedAt: 1 };
  saveAccounts([
    entry,
    { ...entry, email: 'b@example.com', lastUsedAt: 2 },
    { ...entry, email: 'a@example.com', lastUsedAt: 3 },
  ]);
  expect(values.get(ACCOUNT_KEY)).not.toContain('secret');
  expect(loadStoredSessions().map((a) => a.email)).toEqual(['a@example.com', 'b@example.com']);
});
it('blokované úložiště nezastaví přihlášení', () => {
  vi.stubGlobal('localStorage', undefined);
  expect(loadStoredSessions()).toEqual([]);
  const account = { email: 'b@example.com', displayName: null, lastUsedAt: 1 };
  saveAccounts([account]);
  expect(loadStoredSessions()).toEqual([account]);
  expect(loadStoredSessions(true)).toEqual([]);

});

it('před přepnutím vyžaduje klíč vybraného účtu a odmítne současný účet', () => {
  const current = 'a@example.com';
  const target = 'b@example.com';
  expect(switchKeyError(current, target, ' B@example.com ')).toBeNull();
  expect(switchKeyError(current, '', target)).toBeNull();
  expect(switchKeyError(current, target, 'c@example.com')).toBeTruthy();
  expect(switchKeyError(current, '', 'A@example.com')).toBeTruthy();
  expect(switchKeyError(current, target, undefined)).toBeTruthy();
});
