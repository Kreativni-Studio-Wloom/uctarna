import { beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { POST } from '@/app/api/account/devices/route';

const mocks = vi.hoisted(() => ({ verifyIdToken: vi.fn(), revokeRefreshTokens: vi.fn(), notice: vi.fn() }));
vi.mock('@/lib/firebase-admin', async () => ({
  adminDb: new (await import('./eet/firestoreMock')).MockFirestore(),
  adminAuth: mocks,
}));
vi.mock('@/lib/accountWelcome', () => ({ welcomeVerifiedOwner: vi.fn() }));
vi.mock('@/lib/securityMail', () => ({ securityNotice: mocks.notice }));

const session = () => ({
  uid: randomUUID(),
  email: 'owner@example.com',
  email_verified: true,
  auth_time: Math.floor(Date.now() / 1000),
  firebase: { sign_in_provider: 'password' },
});
const req = (action: string, device?: string) =>
  POST(
    new Request('https://app.uctarna.eu/api/account/devices', {
      method: 'POST',
      headers: { authorization: 'Bearer test', 'user-agent': 'Chrome Windows private-text' },
      body: JSON.stringify({ action, device }),
    }),
  );
beforeEach(() => {
  vi.clearAllMocks();
  mocks.notice.mockResolvedValue(true);
  mocks.verifyIdToken.mockResolvedValue(session());
});

it('upozorní na nový prohlížeč právě jednou a vrátí pouze vlastní přihlášení', async () => {
  const device = randomUUID();
  await Promise.all([req('record', device), req('record', device)]);
  expect(mocks.notice).toHaveBeenCalledTimes(1);
  expect(mocks.notice.mock.calls[0][1]).not.toContain('private-text');
  const data = await (await req('list', device)).json();
  expect(data.items).toEqual([{ label: 'Chrome · Windows', signedIn: expect.any(Number), current: true }]);
  mocks.verifyIdToken.mockResolvedValue(session());
  expect((await (await req('list', device)).json()).items).toEqual([]);
});

it('neodesílá na nepotvrzenou adresu a po jejím ověření upozorní', async () => {
  const device = randomUUID();
  const user = session();
  mocks.verifyIdToken.mockResolvedValueOnce({ ...user, email_verified: false }).mockResolvedValue(user);
  await req('record', device);
  expect(mocks.notice).not.toHaveBeenCalled();
  await req('record', device);
  expect(mocks.notice).toHaveBeenCalledTimes(1);
});

it('odhlásí jen účet s platným tokenem a čerstvě ověřeným heslem', async () => {
  const user = session();
  mocks.verifyIdToken
    .mockRejectedValueOnce(new Error('revoked'))
    .mockResolvedValueOnce({ ...user, auth_time: 1 })
    .mockResolvedValueOnce({ ...user, firebase: { sign_in_provider: 'custom' } })
    .mockResolvedValueOnce(user);
  expect((await req('revoke')).status).toBe(401);
  expect((await req('revoke')).status).toBe(403);
  expect((await req('revoke')).status).toBe(403);
  expect((await req('revoke')).status).toBe(200);
  expect(mocks.verifyIdToken).toHaveBeenCalledWith('test', true);
  expect(mocks.revokeRefreshTokens).toHaveBeenCalledTimes(1);
  expect(mocks.revokeRefreshTokens).toHaveBeenCalledWith(user.uid);
});

it('při nedoručení vyhradí minutu na další pokus', async () => {
  vi.useFakeTimers();
  try {
    const device = randomUUID();
    mocks.notice.mockResolvedValueOnce(false);
    expect((await req('record', device)).status).toBe(503);
    await req('record', device);
    expect(mocks.notice).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(65_000);
    expect((await req('record', device)).status).toBe(200);
    expect(mocks.notice).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
