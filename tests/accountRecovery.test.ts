import { beforeEach, expect, it, vi } from 'vitest';
import { adminDb } from '@/lib/firebase-admin';
import { POST } from '@/app/api/account/recovery/route';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getUserByEmail: vi.fn(),
  verifyIdToken: vi.fn(),
  updateUser: vi.fn(),
  revokeRefreshTokens: vi.fn(),
  notice: vi.fn(),
}));
vi.mock('@/lib/firebase-admin', async () => ({
  adminAuth: mocks,
  adminDb: new (await import('./eet/firestoreMock')).MockFirestore(),
}));
vi.mock('@/lib/securityMail', () => ({ securityNotice: mocks.notice }));
const email = 'owner@example.com',
  uid = 'merchant';
const record = { uid, email, emailVerified: true, multiFactor: { enrolledFactors: [{ uid: 'factor-1' }] } };
const call = (action: string, data: object = {}) =>
  POST(
    new Request('https://app.uctarna.eu/api/account/recovery', {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: JSON.stringify({ action, ...data }),
    }),
  );
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.notice.mockResolvedValue(true);
  mocks.getUser.mockResolvedValue(record);
  mocks.getUserByEmail.mockResolvedValue(record);
  mocks.verifyIdToken.mockResolvedValue({
    uid,
    email,
    auth_time: Date.now() / 1000,
    firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp', second_factor_identifier: 'factor-1' },
  });
  await adminDb.doc('accountRecovery/' + uid).delete();
});
it('vytvoření sady vyžaduje aktuální druhý faktor', async () => {
  mocks.verifyIdToken.mockResolvedValueOnce({
    uid,
    auth_time: Date.now() / 1000,
    firebase: { sign_in_provider: 'password' },
  });
  expect((await call('generate')).status).toBe(403);
});
it('obnova vyžaduje sadu i e-mail a při souběhu dokončí jedinou obnovu', async () => {
  const { codes } = await (await call('generate')).json();
  expect(new Set(codes).size).toBe(10);
  const stored = JSON.stringify((await adminDb.doc('accountRecovery/' + uid).get()).data());
  expect(stored).not.toContain(codes[0].replaceAll('-', ''));
  const data = { email, backup: codes[0] };
  expect((await call('send', data)).status).toBe(200);
  const pin = mocks.notice.mock.calls.at(-1)![1].match(/\d{8}/)[0];
  expect((await call('recover', { ...data, pin: pin === '00000000' ? '11111111' : '00000000' })).status).toBe(403);
  await adminDb.doc('accountPasskeys/a').set({ uid });
  const responses = await Promise.all([call('recover', { ...data, pin }), call('recover', { ...data, pin })]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 403]);
  expect(mocks.revokeRefreshTokens).toHaveBeenCalledWith(uid);
  expect(mocks.updateUser).toHaveBeenCalledTimes(1);
  expect((await adminDb.doc('accountPasskeys/a').get()).exists).toBe(false);
});
it('po změně faktoru je původní sada nepoužitelná', async () => {
  const { codes } = await (await call('generate')).json();
  mocks.getUserByEmail.mockResolvedValueOnce({ ...record, multiFactor: { enrolledFactors: [{ uid: 'other' }] } });
  expect((await call('send', { email, backup: codes[0] })).status).toBe(403);
  expect(mocks.updateUser).not.toHaveBeenCalled();
});
