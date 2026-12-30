import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/account/mail/route';
import { securityNotice } from '@/lib/securityMail';

const mocks = vi.hoisted(() => ({
  jobs: [] as (() => Promise<void>)[],
  send: vi.fn(),
  verifyIdToken: vi.fn(),
  getUser: vi.fn(),
  generatePasswordResetLink: vi.fn(),
  generateVerifyAndChangeEmailLink: vi.fn(),
  rateLimit: vi.fn(),
}));
vi.mock('next/server', async (load) => ({
  ...(await load<typeof import('next/server')>()),
  after: (fn: () => Promise<void>) => mocks.jobs.push(fn),
}));
vi.mock('@/lib/mailer', () => ({ sendServiceEmail: mocks.send }));
vi.mock('@/lib/firebase-admin', () => ({ adminAuth: mocks }));
vi.mock('@/lib/loyalty/server/core', () => ({ clientIp: () => 'local', rateLimit: mocks.rateLimit }));

const email = 'new@example.org';
const old = 'old@example.org';
const request = (action: string) =>
  POST(
    new Request('https://untrusted.example/api/account/mail', {
      method: 'POST',
      headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
      body: JSON.stringify({ action, email }),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.jobs.length = 0;
  mocks.verifyIdToken.mockResolvedValue({
    uid: 'user',
    email: old,
    auth_time: Date.now() / 1000,
    firebase: { sign_in_provider: 'password' },
  });
  mocks.getUser.mockResolvedValue({ email: old, emailVerified: true });
  const url = 'https://firebase.example/?oobCode=code-secret&continueUrl=https://evil.example/';
  mocks.generatePasswordResetLink.mockResolvedValue(url);
  mocks.generateVerifyAndChangeEmailLink.mockResolvedValue(url);
});

it('vrací stejnou odpověď před vyhledáním adresy a odesláním', async () => {
  const first = await request('reset');
  const second = await request('reset');
  expect(first.status).toBe(202);
  expect(await first.text()).toEqual(await second.text());
  expect(mocks.generatePasswordResetLink).not.toHaveBeenCalled();
  mocks.generatePasswordResetLink.mockRejectedValueOnce({ code: 'auth/user-not-found' });
  await Promise.all(mocks.jobs.map((job) => job()));
  expect(mocks.send).toHaveBeenCalledTimes(1);
  const msg = mocks.send.mock.calls[0][0];
  expect(msg.to).toBe(email);
  expect(msg.text).toContain('https://app.uctarna.eu/ucet/potvrzeni#code=code-secret');
  expect(msg.html).not.toMatch(/untrusted|evil|oobCode/);
  expect(mocks.rateLimit).toHaveBeenCalledTimes(4);
});

it('pro změnu adresy vyžaduje čerstvé přihlášení a případný druhý faktor', async () => {
  mocks.verifyIdToken.mockResolvedValueOnce({ uid: 'user', auth_time: 1, firebase: { sign_in_provider: 'password' } });
  expect((await request('change')).status).toBe(401);
  mocks.getUser.mockResolvedValueOnce({ email: old, emailVerified: true, multiFactor: { enrolledFactors: [{}] } });
  expect((await request('change')).status).toBe(401);
  expect(mocks.jobs).toHaveLength(0);
  expect(mocks.verifyIdToken).toHaveBeenCalledWith('test', true);
});

it('pošle odkaz na novou adresu a na starou jen upozornění', async () => {
  expect((await request('change')).status).toBe(202);
  await mocks.jobs[0]();
  expect(mocks.generateVerifyAndChangeEmailLink).toHaveBeenCalledWith(old, email);
  expect(mocks.send.mock.calls.map(([m]) => m.to)).toEqual([email, old]);
  expect(mocks.send.mock.calls[1][0].html).not.toContain('code-secret');
});

it('nepropustí citlivé údaje poskytovatele do logu', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    mocks.send.mockRejectedValue(new Error('code-secret'));
    expect(await securityNotice(old, 'Test')).toBe(false);
    expect(JSON.stringify(log.mock.calls)).not.toContain('code-secret');
  } finally {
    log.mockRestore();
  }
});
