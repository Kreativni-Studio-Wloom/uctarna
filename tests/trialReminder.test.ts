import { beforeEach, describe, expect, it, vi } from 'vitest';
import { day, reminderMessage } from '@/lib/trialReminder';
import { eligibility, manageReminder, requestReminder, runReminders } from '@/lib/server/trialReminder';

const fake = vi.hoisted(() => {
  let row: Record<string, any> | undefined;
  let revision = 0;
  const ref = {
    update: async (data: object, precondition?: { lastUpdateTime: number }) => {
      if (precondition && revision !== precondition.lastUpdateTime) throw Error('changed');
      revision++;
      row = { ...row, ...data };
    },
  };
  const doc = () => ({ ref, updateTime: revision, data: () => row, exists: !!row });
  const col = {
    doc: () => ref,
    where: (key: string, op: string, value: any) => ({
      limit: () => ({ get: async () => ({
        docs: row && (op === '==' ? row[key] === value : row[key] <= value) ? [doc()] : [],
      }) }),
    }),
  };
  const db = {
    collection: () => col, batch: () => ({}),
    runTransaction: (fn: Function) => fn({
      get: doc, create: (_: unknown, data: object) => ref.update(data),
      update: (_: unknown, data: object) => ref.update(data),
    }),
  };
  return { db, doc, reset: () => { row = undefined; }, lookup: vi.fn(), sync: vi.fn(), saved: vi.fn(), send: vi.fn() };
});
vi.mock('@/lib/firebase-admin', () => ({ adminDb: fake.db, adminAuth: { getUserByEmail: fake.lookup } }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { delete: () => undefined } }));
vi.mock('@/lib/server/stripe', () => ({ sync: fake.sync }));
vi.mock('@/lib/server/plan', () => ({ billing: () => ({ get: async () => ({ data: fake.saved }) }) }));
vi.mock('@/lib/mailer', () => ({ sendServiceEmail: fake.send }));

const email = 'shop@example.com';
beforeEach(() => {
  vi.clearAllMocks();
  fake.reset();
  fake.lookup.mockResolvedValue({ uid: 'user' });
  fake.sync.mockResolvedValue(null);
  fake.saved.mockReturnValue(undefined);
});

describe('připomínka aktivace', () => {
  it('bez potvrzení ani před termínem nic dalšího neposílá', async () => {
    await requestReminder(email);
    await requestReminder(email);
    await runReminders();
    const token = fake.doc().data()!.token;
    await manageReminder(token, false);
    await runReminders();
    expect(fake.send).toHaveBeenCalledTimes(1);
    expect(fake.doc().data()!.due).toBeGreaterThanOrEqual(fake.doc().data()!.confirmed + day);
  });
  it('při souběhu odesílá jen jednou a zahodí adresu', async () => {
    await requestReminder(email);
    await manageReminder(fake.doc().data()!.token, false);
    await fake.doc().ref.update({ due: Date.now() - 1 });
    await Promise.all([runReminders(), runReminders()]);
    expect(fake.send).toHaveBeenCalledTimes(2);
    expect(fake.doc().data()!.email).toBeUndefined();
    expect(fake.send.mock.calls[1][0].text).toContain('?login=1');
  });
  it('odvolání nelze přepsat starým potvrzením', async () => {
    await requestReminder(email);
    const token = fake.doc().data()!.token;
    await manageReminder(token, true);
    expect(await manageReminder(token, false)).toBe(false);
    expect(fake.doc().data()!.email).toBeUndefined();
  });
  it.each(['trialing', 'active', 'past_due', 'canceled'])('vynechá stav %s', async status => {
    fake.sync.mockResolvedValue({ status });
    expect(await eligibility(email)).toBe('skip');
  });
  it('nepošle po využití zkoušky ani při nedostupnosti Stripe', async () => {
    fake.saved.mockReturnValueOnce({ used: true });
    expect(await eligibility(email)).toBe('skip');
    fake.sync.mockRejectedValueOnce(Error('offline'));
    await expect(eligibility(email)).rejects.toThrow('offline');
  });
  it('pro nedokončenou registraci odkazuje na založení účtu', async () => {
    fake.lookup.mockRejectedValueOnce({ code: 'auth/user-not-found' });
    expect(await eligibility(email)).toBe('register');
    const msg = reminderMessage('https://example.com', 'abc', false);
    for (const body of [msg.text, msg.html]) {
      expect(body).toContain('?registrace=1');
      expect(body).toContain(msg.unsubscribeUrl);
      expect(body).toContain('6,82 Kč');
    }
  });
});
