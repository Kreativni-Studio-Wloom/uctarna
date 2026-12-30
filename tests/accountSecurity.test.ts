import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { POST as verify } from '@/app/api/account/verify-email/route';
import { POST as keys } from '@/app/api/account/passkeys/route';
import { sha256 } from '@/lib/loyalty/server/core';

const mocks = vi.hoisted(() => ({
  updateUser: vi.fn(),
  send: vi.fn(),
  getUser: vi.fn(),
  verifyIdToken: vi.fn(),
  createCustomToken: vi.fn(),
}));
vi.mock('@/lib/firebase-admin', async () => ({
  adminDb: new (await import('./eet/firestoreMock')).MockFirestore(),
  adminAuth: mocks,
}));
vi.mock('@/lib/securityMail', () => ({ securityNotice: vi.fn().mockResolvedValue(true) }));
vi.mock('@/lib/mailer', () => ({ sendServiceEmail: mocks.send }));
const origin = 'https://app.uctarna.eu';
function req(body: object, from = origin) {
  return new Request(origin, {
    method: 'POST',
    headers: { origin: from, authorization: 'Bearer test' },
    body: JSON.stringify(body),
  });
}
const pending = adminDb.doc('emailVerifications/owner');
const email = 'owner@example.com';
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.verifyIdToken.mockResolvedValue({
    uid: 'owner',
    email,
    auth_time: Date.now() / 1000,
    firebase: { sign_in_provider: 'password' },
  });
  mocks.getUser.mockResolvedValue({ uid: 'owner', email, emailVerified: false });
  await pending.set({
    codeHash: sha256('owner:123456'),
    email,
    attempts: 0,
    sentAt: Timestamp.now(),
    expiresAt: Timestamp.fromMillis(Date.now() + 60000),
  });
});
describe('Potvrzení adresy', () => {
  const confirm = (code = '123456') => verify(req({ action: 'confirm', code }));
  it('při souběhu spotřebuje kód jen jednou', async () => {
    const responses = await Promise.all([confirm(), confirm()]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
  });
  it('po pěti chybách odmítne i správný kód', async () => {
    for (let i = 0; i < 5; i++) expect((await confirm('000000')).status).toBe(400);
    expect((await confirm()).status).toBe(400);
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it.each([{ email: 'other@example.com' }, { expiresAt: Timestamp.fromMillis(0) }])(
    'odmítne neaktuální kód',
    async (change) => {
      await pending.update(change);
      expect((await confirm()).status).toBe(400);
    },
  );
  it('pošle šestimístný kód a při návratu formuláře ho nezmění', async () => {
    await pending.delete();
    for (let i = 0; i < 2; i++) expect((await verify(req({ action: 'send' }))).status).toBe(200);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const code = mocks.send.mock.calls[0][0].subject.slice(0, 6);
    expect(code).toMatch(/^\d{6}$/);
    expect((await confirm(code)).status).toBe(200);
  });
});
describe('Passkeys', () => {
  it('odmítne cizí doménu', async () =>
    expect((await keys(req({ action: 'startLogin' }, 'https://example.com'))).status).toBe(403));
  it('ověření zařízení je povinné a výzva je jednorázová', async () => {
    const { options, challengeId } = await (await keys(req({ action: 'startLogin' }))).json();
    expect(options.userVerification).toBe('required');
    expect(options.rpId).toBe('app.uctarna.eu');
    const ref = adminDb.doc('accountChallenges/' + challengeId);
    expect((await ref.get()).exists).toBe(true);
    expect((await keys(req({ action: 'login', challengeId, response: { id: 'unknown' } }))).status).toBe(403);
    expect((await ref.get()).exists).toBe(false);
    expect(mocks.createCustomToken).not.toHaveBeenCalled();
  });
  it('nedovolí přidat klíč bez ověřené adresy ani bez potvrzení aktivního TOTP', async () => {
    expect((await keys(req({ action: 'startAdd' }))).status).toBe(403);
    mocks.getUser.mockResolvedValue({
      uid: 'owner',
      email,
      emailVerified: true,
      multiFactor: { enrolledFactors: [{ uid: 'factor' }] },
    });
    expect((await keys(req({ action: 'startAdd' }))).status).toBe(403);
  });
  it('ověří vlastníka i stáří přihlášení před odebráním', async () => {
    const ref = adminDb.doc('accountPasskeys/key');
    await ref.set({ uid: 'other' });
    const remove = () => keys(req({ action: 'remove', id: 'key' }));
    expect((await remove()).status).toBe(403);
    await ref.set({ uid: 'owner' });
    mocks.verifyIdToken.mockResolvedValueOnce({
      uid: 'owner',
      auth_time: 1,
      firebase: { sign_in_provider: 'password' },
    });
    expect((await remove()).status).toBe(401);
    expect((await ref.get()).exists).toBe(true);
    expect((await remove()).status).toBe(200);
    expect((await ref.get()).exists).toBe(false);
  });
});

it('ověří registraci a podpis WebAuthn, při aktivním druhém faktoru nevydá token', async () => {
  const { generateKeyPairSync, createHash, sign, randomBytes } = await import('node:crypto');
  const { isoCBOR } = await import('@simplewebauthn/server/helpers');
  const profile = { uid: 'owner', email, emailVerified: true };
  mocks.getUser.mockResolvedValue(profile);
  mocks.createCustomToken.mockResolvedValue('test-token');
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const hash = (value: string | Buffer) => createHash('sha256').update(value).digest();
  const cose = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x!, 'base64url')],
      [-3, Buffer.from(jwk.y!, 'base64url')],
    ]),
  );
  const raw = randomBytes(16);
  const id = raw.toString('base64url');
  const common = { id, rawId: id, type: 'public-key', clientExtensionResults: {} };
  const rp = hash('app.uctarna.eu');
  const start = await (await keys(req({ action: 'startAdd' }))).json();
  const client = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, origin, challenge }));
  const authData = Buffer.concat([
    rp,
    Buffer.from([69, 0, 0, 0, 0]),
    Buffer.alloc(16),
    Buffer.from([0, 16]),
    raw,
    cose,
  ]);
  const attestationObject = Buffer.from(
    isoCBOR.encode(
      new Map<string, string | Uint8Array | Map<string, never>>([
        ['fmt', 'none'],
        ['attStmt', new Map<string, never>()],
        ['authData', authData],
      ]),
    ),
  ).toString('base64url');
  const add = await keys(
    req({
      action: 'add',
      name: 'Test',
      challengeId: start.challengeId,
      response: {
        ...common,
        response: {
          clientDataJSON: client('webauthn.create', start.options.challenge).toString('base64url'),
          attestationObject,
        },
      },
    }),
  );
  expect(add.status).toBe(200);
  async function login(counter: number) {
    const { options, challengeId } = await (await keys(req({ action: 'startLogin' }))).json();
    const data = client('webauthn.get', options.challenge);
    const bytes = Buffer.concat([rp, Buffer.from([5, 0, 0, 0, counter])]);
    const signature = sign('sha256', Buffer.concat([bytes, hash(data)]), privateKey);
    return keys(
      req({
        action: 'login',
        challengeId,
        response: {
          ...common,
          response: {
            clientDataJSON: data.toString('base64url'),
            authenticatorData: bytes.toString('base64url'),
            signature: signature.toString('base64url'),
          },
        },
      }),
    );
  }
  expect((await login(1)).status).toBe(200);
  expect(mocks.createCustomToken).toHaveBeenCalledWith('owner');
  mocks.getUser.mockResolvedValue({ ...profile, multiFactor: { enrolledFactors: [{ uid: 'factor' }] } });
  expect((await login(2)).status).toBe(403);
  expect(mocks.createCustomToken).toHaveBeenCalledTimes(1);
  // Nový klíč svázaný s nynějším faktorem je samostatná metoda s ověřením zařízení.
  await adminDb.doc('accountPasskeys/' + id).update({ binding: 'factor' });
  expect((await login(3)).status).toBe(200);
  expect(mocks.createCustomToken).toHaveBeenCalledTimes(2);
});

it('odmítne odvolanou relaci i token se starou adresou', async () => {
  mocks.verifyIdToken.mockRejectedValueOnce(new Error('revoked'));
  expect((await verify(req({ action: 'confirm', code: '123456' }))).status).toBe(401);
  expect(mocks.verifyIdToken).toHaveBeenCalledWith('test', true);
  mocks.verifyIdToken.mockResolvedValueOnce({ uid: 'owner', email: 'old@example.com' });
  expect((await verify(req({ action: 'confirm', code: '123456' }))).status).toBe(401);
  expect(mocks.updateUser).not.toHaveBeenCalled();
});

it('uvítání s IČO odešle jen jednou a pouze na potvrzenou adresu souhlasu', async () => {
  const { welcomeVerifiedOwner } = await import('@/lib/accountWelcome');
  const consent = adminDb.doc('legalConsents/welcome');
  await consent.set({ email, welcomePending: true, ico: '12345678', acceptedAt: Timestamp.now() });
  expect(await welcomeVerifiedOwner('welcome','other@example.com')).toBe(false);
  await Promise.all([welcomeVerifiedOwner('welcome',email),welcomeVerifiedOwner('welcome',email)]);
  expect(mocks.send).toHaveBeenCalledTimes(1);
  expect(mocks.send.mock.calls[0][0].to).toBe(email);
});
