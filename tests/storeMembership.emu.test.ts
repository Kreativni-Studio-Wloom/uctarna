import { it, expect, vi } from 'vitest';
import type { UserRecord } from 'firebase-admin/auth';
import { Timestamp } from 'firebase-admin/firestore';

it.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)(
  'pozvánka platí jen jednou, pro konkrétní e-mail a prodejnu s předplatným',
  async () => {
    const { adminDb: db } = await import('@/lib/firebase-admin');
    const { createStoreInvite, acceptStoreInvite, resolveStoreAccess, revokeStoreMember, updateStoreMember } =
      await import('@/lib/employees/server');
    const ownerUid = 'owner' + Date.now();
    const memberUid = 'staff' + Date.now();
    const storeId = 'one';
    const email = 'staff@example.com';
    const getUser = async (uid: string) =>
      ({
        uid,
        email: uid === memberUid ? email : uid + '@example.com',
        emailVerified: true,
        metadata: {},
      }) as UserRecord;
    const sendEmail = vi.fn(async () => {});
    const plan = db.doc('billing/' + ownerUid);
    await plan.set({ status: 'trialing', until: Timestamp.fromMillis(Date.now() + 3600000) });
    for (const id of [storeId, 'two'])
      await db.doc('users/' + ownerUid + '/stores/' + id).set({ name: id, isActive: true });
    const result = await createStoreInvite(
      { ownerUid, storeId, email, preset: 'temp', origin: 'https://example.com' },
      { getUser, sendEmail, skipRateLimit: true },
    );
    expect(sendEmail).toHaveBeenCalledOnce();
    const token = result.inviteUrl.split('/').pop()!;
    await expect(acceptStoreInvite(token, 'other', { getUser })).rejects.toMatchObject({ status: 403 });
    await acceptStoreInvite(token, memberUid, { getUser });
    await expect(acceptStoreInvite(token, memberUid, { getUser })).rejects.toMatchObject({ status: 409 });
    const access = () => resolveStoreAccess(memberUid, storeId, ownerUid, { requireAll: ['posSell'] });
    await expect(access()).resolves.toMatchObject({ isOwner: false });
    await expect(resolveStoreAccess(memberUid, 'two', ownerUid)).rejects.toMatchObject({ status: 403 });
    await expect(
      resolveStoreAccess(memberUid, storeId, ownerUid, { requireAll: ['catalogManage'] }),
    ).rejects.toMatchObject({ status: 403 });
    await updateStoreMember({ ownerUid, storeId, memberUid, preset: 'manager' });
    await expect(
      resolveStoreAccess(memberUid, storeId, ownerUid, { requireAll: ['catalogManage'] }),
    ).resolves.toMatchObject({ isOwner: false });
    await plan.update({ status: 'canceled' });
    await expect(access()).rejects.toMatchObject({ status: 402 });
    await plan.update({ status: 'active' });
    await revokeStoreMember(ownerUid, storeId, memberUid);
    await expect(access()).rejects.toMatchObject({ status: 403 });
  },
  30000,
);
