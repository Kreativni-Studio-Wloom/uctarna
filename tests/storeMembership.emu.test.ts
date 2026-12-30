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
      await db.doc('users/' + ownerUid + '/stores/' + id).set({ name: id, type: 'prodejna', isActive: true });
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
    await expect(resolveStoreAccess(memberUid, storeId, ownerUid, { requireAll: ['dispatchManage'] }))
      .rejects.toMatchObject({ status: 403 });
    await plan.update({ status: 'canceled' });
    await expect(access()).rejects.toMatchObject({ status: 402 });
    await plan.update({ status: 'active' });
    await revokeStoreMember(ownerUid, storeId, memberUid);
    await expect(access()).rejects.toMatchObject({ status: 403 });
  },
  30000,
);

it.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)(
  'redigované čtení stránek dokladů a výdeje ve Firestore emulátoru nikdy nevrátí cost',
  async () => {
    const { adminDb: db } = await import('@/lib/firebase-admin');
    const { PRESET_PERMISSIONS } = await import('@/lib/employees/permissions');
    const { listRedactedProducts, queryRedactedSales, updateDispatchStatus } = await import('@/lib/employees/redactedData');
    const ownerUid = 'ownerRed' + Date.now();
    const staffUid = 'staffRed' + Date.now();
    const storeId = 'bistro1';

    await db.doc(`billing/${ownerUid}`).set({ status: 'active', until: Timestamp.fromMillis(Date.now() + 3600000) });
    await db.doc(`users/${ownerUid}/stores/${storeId}`).set({ name: 'Bistro', type: 'bistro', isActive: true });
    await db.doc(`users/${ownerUid}/stores/${storeId}/members/${staffUid}`).set({
      uid: staffUid,
      ownerUid,
      storeId,
      email: 'staff@example.com',
      status: 'active',
      preset: 'employee',
      permissions: PRESET_PERMISSIONS.employee,
    });
    await db.doc(`users/${ownerUid}/stores/${storeId}/products/p1`).set({
      name: 'Burger',
      price: 180,
      cost: 65,
      isPopular: false,
      soldCount: 2,
      createdAt: Timestamp.fromMillis(Date.now() - 5000),
      updatedAt: Timestamp.fromMillis(Date.now() - 5000),
    });
    await db.doc(`users/${ownerUid}/stores/${storeId}/sales/s1`).set({
      documentId: 'DOC0000001',
      items: [{ productId: 'p1', productName: 'Burger', price: 180, quantity: 1, cost: 65 }],
      totalAmount: 180,
      paymentMethod: 'cash',
      currency: 'CZK',
      storeId,
      userId: ownerUid,
      served: false,
      createdAt: Timestamp.fromMillis(Date.now() - 2000),
    });
    await db.doc(`users/${ownerUid}/stores/${storeId}/sales/s2`).set({
      documentId: 'DOC0000002',
      items: [{ productId: 'p1', productName: 'Burger', price: 180, quantity: 2, cost: 65 }],
      totalAmount: 360,
      paymentMethod: 'card',
      currency: 'CZK',
      storeId,
      userId: ownerUid,
      served: true,
      createdAt: Timestamp.fromMillis(Date.now() - 1000),
    });

    const products = await listRedactedProducts(staffUid, storeId, ownerUid);
    expect(products).toHaveLength(1);
    expect(JSON.stringify(products)).not.toContain('cost');
    expect(products[0]).not.toHaveProperty('purchasePrice');

    const page1 = await queryRedactedSales(staffUid, storeId, ownerUid, { mode: 'page', limit: 1 });
    expect(page1.sales?.map((s) => s.id)).toEqual(['s2']);
    expect(page1.hasMore).toBe(true);
    expect(JSON.stringify(page1)).not.toContain('cost');

    const page2 = await queryRedactedSales(staffUid, storeId, ownerUid, {
      mode: 'page',
      limit: 1,
      cursor: page1.nextCursor,
    });
    expect(page2.sales?.map((s) => s.id)).toEqual(['s1']);
    expect(page2.hasMore).toBe(false);
    expect(JSON.stringify(page2)).not.toContain('cost');

    const dispatch = await queryRedactedSales(staffUid, storeId, ownerUid, { mode: 'dispatch' });
    expect(dispatch.sales?.map((s) => s.id)).toEqual(['s1']);
    expect(JSON.stringify(dispatch)).not.toContain('cost');

    await updateDispatchStatus(staffUid, storeId, ownerUid, 'serve', ['s1']);
    const afterServe = await queryRedactedSales(staffUid, storeId, ownerUid, { mode: 'dispatch' });
    expect(afterServe.sales).toHaveLength(0);
  },
  30000,
);

it.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('offline doklad při souběhu klienta a fronty započítá množství i cenu jen jednou', async () => {
  const { adminDb: db } = await import('@/lib/firebase-admin');
  const { syncPendingSale, syncPendingCatalog } = await import('@/lib/employees/catalogSync');
  const uid = 'offline' + Date.now();
  const base = 'users/' + uid + '/stores/store';
  const product = db.doc(base + '/products/p1');
  const sale = db.doc(base + '/sales/s1');
  await product.set({ purchasePrice: 21, soldCount: 3 });
  await sale.set({
    catalogSyncPending: true,
    items: [
      { productId: 'p1', quantity: 3, cost: 999 },
      { productId: 'p1', quantity: -1 },
      { productId: 'quick-sale-123', quantity: 1 },
    ],
  });
  await Promise.all([syncPendingSale(db, uid, 'store', 's1'), syncPendingCatalog(db)]);
  await product.update({ purchasePrice: 42 });
  expect(await syncPendingSale(db, uid, 'store', 's1')).toBe(false);
  expect((await product.get()).data()?.soldCount).toBe(5);
  expect((await sale.get()).data()).toMatchObject({
    catalogSyncPending: false, items: [{ cost: 21 }, { cost: 21 }, { cost: null }],
  });
});
