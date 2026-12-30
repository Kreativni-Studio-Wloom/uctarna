import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserRecord } from 'firebase-admin/auth';
import { MockFirestore, asDb } from './eet/firestoreMock';
import {
  ALL_PERMISSIONS_FALSE,
  ALL_PERMISSIONS_TRUE,
  PRESET_PERMISSIONS,
  canAccessStoreView,
  clonePresetPermissions,
  defaultViewForAccess,
  detectPreset,
  enabledPermissionLabels,
  hasAnyPermission,
  normalizePermissions,
  togglePermission,
  visiblePermissionMeta,
} from '@/lib/employees/permissions';
import { HttpError } from '@/lib/eet/db';

const requirePlanMock = vi.hoisted(() => vi.fn(async (_uid: string) => {}));
vi.mock('@/lib/server/plan', () => ({ requirePlan: requirePlanMock }));

import {
  INVITE_TTL_MS,
  acceptStoreInvite,
  cancelStoreInvite,
  createStoreInvite,
  hashInviteToken,
  leaveStoreMembership,
  listEmployeeMemberships,
  listStoreStaff,
  previewStoreInvite,
  resendStoreInvite,
  resolveStoreAccess,
  revokeStoreMember,
  updateStoreMember,
} from '@/lib/employees/server';

/** Rozšíření MockFirestore o `batch()` bez úprav sdíleného EET mocku. */
function makeDb(nowFn = () => new Date()) {
  const m = new MockFirestore(nowFn);
  const withBatch = m as MockFirestore & {
    batch: () => {
      set: (ref: unknown, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
      update: (ref: unknown, data: Record<string, unknown>) => void;
      delete: (ref: unknown) => void;
      commit: () => Promise<void>;
    };
  };
  withBatch.batch = () => {
    const writes: Array<{ kind: 'set' | 'update' | 'delete'; ref: unknown; data?: Record<string, unknown>; merge?: boolean }> = [];
    return {
      set(ref, data, opts) {
        writes.push({ kind: 'set', ref, data, merge: !!opts?.merge });
      },
      update(ref, data) {
        writes.push({ kind: 'update', ref, data });
      },
      delete(ref) {
        writes.push({ kind: 'delete', ref });
      },
      async commit() {
        (m as unknown as { _applyWrites: (w: unknown[]) => void })._applyWrites(writes);
      },
    };
  };
  return withBatch;
}

const makeUser = (uid: string, email: string, emailVerified = true, displayName?: string): UserRecord =>
  ({
    uid,
    email,
    emailVerified,
    displayName,
    metadata: { creationTime: '2026-12-28T10:00:00.000Z' },
  }) as unknown as UserRecord;

describe('permissions & presets', () => {
  it('má správně nastavené předvolby Zaměstnanec, Brigádník, Vedoucí a Účetní', () => {
    expect(PRESET_PERMISSIONS.temp.posSell).toBe(true);
    expect(PRESET_PERMISSIONS.temp.posDiscount).toBe(false);
    expect(PRESET_PERMISSIONS.temp.posRefund).toBe(false);
    expect(PRESET_PERMISSIONS.temp.receiptsView).toBe(false);
    expect(PRESET_PERMISSIONS.temp.reportsView).toBe(false);
    expect(PRESET_PERMISSIONS.temp.reportsProfit).toBe(false);
    expect(PRESET_PERMISSIONS.temp.catalogManage).toBe(false);

    expect(PRESET_PERMISSIONS.employee.posSell).toBe(true);
    expect(PRESET_PERMISSIONS.employee.posDiscount).toBe(true);
    expect(PRESET_PERMISSIONS.employee.posRefund).toBe(false);
    expect(PRESET_PERMISSIONS.employee.receiptsView).toBe(true);
    expect(PRESET_PERMISSIONS.employee.reportsView).toBe(false);
    expect(PRESET_PERMISSIONS.employee.reportsProfit).toBe(false);

    expect(PRESET_PERMISSIONS.manager).toEqual(ALL_PERMISSIONS_TRUE);

    expect(PRESET_PERMISSIONS.accountant.posSell).toBe(false);
    expect(PRESET_PERMISSIONS.accountant.posDiscount).toBe(false);
    expect(PRESET_PERMISSIONS.accountant.posRefund).toBe(false);
    expect(PRESET_PERMISSIONS.accountant.receiptsView).toBe(true);
    expect(PRESET_PERMISSIONS.accountant.reportsView).toBe(true);
    expect(PRESET_PERMISSIONS.accountant.reportsClose).toBe(true);
    expect(PRESET_PERMISSIONS.accountant.reportsProfit).toBe(true);
    expect(PRESET_PERMISSIONS.accountant.settingsManage).toBe(false);
  });

  it('detekuje preset i vlastní kombinaci oprávnění', () => {
    expect(detectPreset(clonePresetPermissions('employee'))).toBe('employee');
    expect(detectPreset(clonePresetPermissions('temp'))).toBe('temp');
    expect(detectPreset(clonePresetPermissions('manager'))).toBe('manager');
    expect(detectPreset(clonePresetPermissions('accountant'))).toBe('accountant');

    const custom = { ...clonePresetPermissions('employee'), reportsView: true };
    expect(detectPreset(custom)).toBe('custom');
  });

  it('normalizuje neznámé a nečíselné/nebooleovské hodnoty na false', () => {
    const p = normalizePermissions({ posSell: true, posRefund: 'yes', unknownKey: true });
    expect(p).toEqual({ ...ALL_PERMISSIONS_FALSE, posSell: true });
  });

  it('vybírá výchozí pohled a filtruje záložky podle oprávnění', () => {
    expect(
      defaultViewForAccess({
        isOwner: false,
        permissions: PRESET_PERMISSIONS.accountant,
        storeType: 'prodejna',
      })
    ).toBe('reports');

    expect(
      defaultViewForAccess({
        isOwner: false,
        permissions: PRESET_PERMISSIONS.temp,
        storeType: 'bistro',
      })
    ).toBe('pos');

    expect(
      canAccessStoreView('pos', {
        isOwner: false,
        permissions: PRESET_PERMISSIONS.accountant,
        storeType: 'prodejna',
      })
    ).toBe(false);

    expect(
      canAccessStoreView('settings', {
        isOwner: false,
        permissions: PRESET_PERMISSIONS.employee,
        storeType: 'prodejna',
      })
    ).toBe(false);

    expect(
      canAccessStoreView('dispatch', {
        isOwner: true,
        permissions: ALL_PERMISSIONS_TRUE,
        storeType: 'prodejna',
      })
    ).toBe(false);
  });

  it('filtruje bistro oprávnění podle typu prodejny a řeší závislosti přepínačů', () => {
    const retailKeys = visiblePermissionMeta('prodejna').map((m) => m.key);
    const bistroKeys = visiblePermissionMeta('bistro').map((m) => m.key);
    expect(retailKeys).not.toContain('dispatchManage');
    expect(bistroKeys).toContain('dispatchManage');

    expect(enabledPermissionLabels(PRESET_PERMISSIONS.employee, { storeType: 'prodejna' })).not.toContain('Výdej objednávek');
    expect(enabledPermissionLabels(PRESET_PERMISSIONS.employee, { storeType: 'bistro' })).toContain('Výdej objednávek');

    const onlyDispatch = { ...ALL_PERMISSIONS_FALSE, dispatchManage: true };
    expect(hasAnyPermission(onlyDispatch, { storeType: 'prodejna' })).toBe(false);
    expect(hasAnyPermission(onlyDispatch, { storeType: 'bistro' })).toBe(true);

    const retailEmployeeNoDispatch = { ...clonePresetPermissions('employee'), dispatchManage: false };
    expect(detectPreset(retailEmployeeNoDispatch, { storeType: 'prodejna' })).toBe('employee');
    expect(detectPreset(retailEmployeeNoDispatch, { storeType: 'bistro' })).toBe('custom');

    // Závislosti oprávnění v matici
    const withDiscount = togglePermission(ALL_PERMISSIONS_FALSE, 'posDiscount', true);
    expect(withDiscount.posSell).toBe(true);
    expect(togglePermission(withDiscount, 'posSell', false).posDiscount).toBe(false);

    const withCatDelete = togglePermission(ALL_PERMISSIONS_FALSE, 'catalogDelete', true);
    expect(withCatDelete).toMatchObject({ catalogView: true, catalogManage: true, catalogDelete: true });
    expect(togglePermission(withCatDelete, 'catalogView', false)).toMatchObject({
      catalogView: false,
      catalogManage: false,
      catalogDelete: false,
    });

    const withClose = togglePermission(ALL_PERMISSIONS_FALSE, 'reportsClose', true);
    expect(withClose.reportsView).toBe(true);
    expect(togglePermission(withClose, 'reportsView', false).reportsClose).toBe(false);
  });
});

describe('per-store invitations, secure acceptance, permissions & revocation', () => {
  const OWNER = 'owner1';
  const STAFF = 'staff1';
  const OTHER = 'other1';
  const STORE_A = 'storeA';
  const STORE_B = 'storeB';

  let now: Date;
  let db: ReturnType<typeof makeDb>;
  const sendEmail = vi.fn(async () => {});
  const users: Record<string, UserRecord> = {};
  const getUser = async (uid: string) => {
    const u = users[uid];
    if (!u) throw new Error(`Unknown user ${uid}`);
    return u;
  };

  beforeEach(() => {
    now = new Date('2026-12-30T10:00:00.000Z');
    db = makeDb(() => now);
    db.seed(`users/${OWNER}/stores/${STORE_A}`, { name: 'Kavárna A', type: 'bistro', isActive: true });
    db.seed(`users/${OWNER}/stores/${STORE_B}`, { name: 'Obchod B', type: 'prodejna', isActive: true });
    users[OWNER] = makeUser(OWNER, 'owner@uctarna.cz', true, 'Majitel Karel');
    users[STAFF] = makeUser(STAFF, 'jana@uctarna.cz', true, 'Jana');
    users[OTHER] = makeUser(OTHER, 'cizi@uctarna.cz', true, 'Cizí');
    requirePlanMock.mockReset();
    requirePlanMock.mockResolvedValue(undefined);
    sendEmail.mockReset();
    sendEmail.mockResolvedValue(undefined);
  });

  it('ukládá jen SHA-256 hash tokenu, nikdy surový token, a vyžaduje aktivní plán majitele', async () => {
    const created = await createStoreInvite(
      {
        ownerUid: OWNER,
        storeId: STORE_A,
        email: 'JANA@uctarna.cz ',
        preset: 'temp',
        note: 'Víkendy',
        origin: 'https://app.uctarna.eu',
      },
      { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
    );

    expect(requirePlanMock).toHaveBeenCalledWith(OWNER);
    expect(created.emailSent).toBe(true);
    expect(sendEmail).toHaveBeenCalledOnce();
    const rawToken = created.inviteUrl.split('/').pop()!;
    const hash = hashInviteToken(rawToken);
    const stored = db.read(`storeInvites/${hash}`);
    expect(stored).toBeDefined();
    expect(JSON.stringify(stored)).not.toContain(rawToken);
    expect(stored?.email).toBe('jana@uctarna.cz');
    expect(stored?.preset).toBe('temp');

    // Bez plánu majitele nelze poslat pozvánku
    requirePlanMock.mockRejectedValueOnce(new HttpError(402, 'subscription_required', 'Vyberte předplatné'));
    await expect(
      createStoreInvite(
        { ownerUid: OWNER, storeId: STORE_A, email: 'dalsi@uctarna.cz', preset: 'employee', origin: 'https://app.uctarna.eu' },
        { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
      )
    ).rejects.toMatchObject({ status: 402 });
  });

  it('blokuje pozvání sama sebe a vyžaduje ověřený e-mail', async () => {
    await expect(
      createStoreInvite(
        { ownerUid: OWNER, storeId: STORE_A, email: 'owner@uctarna.cz', preset: 'employee', origin: 'https://app.uctarna.eu' },
        { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
      )
    ).rejects.toMatchObject({ status: 400, code: 'cannot_invite_self' });

    users[OWNER] = makeUser(OWNER, 'owner@uctarna.cz', false);
    await expect(
      createStoreInvite(
        { ownerUid: OWNER, storeId: STORE_A, email: 'jana@uctarna.cz', preset: 'employee', origin: 'https://app.uctarna.eu' },
        { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
      )
    ).rejects.toMatchObject({ status: 403, code: 'email_unverified' });
  });

  it('bezpečný náhled neprozradí interní ID a správně označí vypršelou pozvánku', async () => {
    const created = await createStoreInvite(
      { ownerUid: OWNER, storeId: STORE_A, email: 'jana@uctarna.cz', preset: 'accountant', origin: 'https://app.uctarna.eu' },
      { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
    );
    const rawToken = created.inviteUrl.split('/').pop()!;

    const preview = await previewStoreInvite(rawToken, { db: asDb(db), now });
    expect(preview.storeName).toBe('Kavárna A');
    expect(preview.preset).toBe('accountant');
    expect(preview.status).toBe('pending');
    expect(preview).not.toHaveProperty('ownerUid');
    expect(preview).not.toHaveProperty('storeId');
    expect(preview).not.toHaveProperty('tokenHash');

    const afterExpiry = new Date(now.getTime() + INVITE_TTL_MS + 1000);
    const expiredPreview = await previewStoreInvite(rawToken, { db: asDb(db), now: afterExpiry });
    expect(expiredPreview.status).toBe('expired');
  });

  it('bezpečné jednorázové přijetí: kontroluje e-mail, expiraci, plán majitele a atomické použití', async () => {
    const created = await createStoreInvite(
      { ownerUid: OWNER, storeId: STORE_A, email: 'jana@uctarna.cz', preset: 'employee', origin: 'https://app.uctarna.eu' },
      { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
    );
    const rawToken = created.inviteUrl.split('/').pop()!;

    // Cizí účet pozvánku nepřijme
    await expect(acceptStoreInvite(rawToken, OTHER, { db: asDb(db), now, getUser })).rejects.toMatchObject({
      status: 403,
      code: 'email_mismatch',
    });

    // Bez plánu majitele pozvánku nelze přijmout
    requirePlanMock.mockRejectedValueOnce(new HttpError(402, 'subscription_required', 'Vyberte předplatné'));
    await expect(acceptStoreInvite(rawToken, STAFF, { db: asDb(db), now, getUser })).rejects.toMatchObject({
      status: 402,
    });

    // Řádné přijetí vytvoří člena i membership
    const accepted = await acceptStoreInvite(rawToken, STAFF, { db: asDb(db), now, getUser });
    expect(accepted.ownerUid).toBe(OWNER);
    expect(accepted.storeId).toBe(STORE_A);
    expect(accepted.preset).toBe('employee');

    // Druhé použití téhož tokenu je odmítnuto (jednorázovost)
    await expect(acceptStoreInvite(rawToken, STAFF, { db: asDb(db), now, getUser })).rejects.toMatchObject({
      status: 409,
      code: 'invite_used',
    });

    // Zaměstnanec vidí sdílenou prodejnu ve svých memberships
    const memberships = await listEmployeeMemberships(STAFF, { db: asDb(db) });
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ ownerUid: OWNER, storeId: STORE_A, preset: 'employee' });

    // Přístup je izolovaný jen na STORE_A, nikoli STORE_B
    const okAccess = await resolveStoreAccess(STAFF, STORE_A, OWNER, { requireAll: ['posSell', 'posDiscount'], db: asDb(db) });
    expect(okAccess.isOwner).toBe(false);
    await expect(
      resolveStoreAccess(STAFF, STORE_A, OWNER, { requireAll: ['posRefund'], db: asDb(db) })
    ).rejects.toMatchObject({ status: 403, code: 'permission_denied' });
    await expect(
      resolveStoreAccess(STAFF, STORE_B, OWNER, { requireAll: ['posSell'], db: asDb(db) })
    ).rejects.toMatchObject({ status: 403, code: 'store_access_denied' });
  });

  it('znovuodeslání pozvánky rotuje token a zrušení pozvánku zneplatní', async () => {
    const first = await createStoreInvite(
      { ownerUid: OWNER, storeId: STORE_A, email: 'jana@uctarna.cz', preset: 'temp', origin: 'https://app.uctarna.eu' },
      { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
    );
    const oldToken = first.inviteUrl.split('/').pop()!;

    const second = await resendStoreInvite(
      { ownerUid: OWNER, storeId: STORE_A, inviteId: first.invite.inviteId, origin: 'https://app.uctarna.eu' },
      { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
    );
    const newToken = second.inviteUrl.split('/').pop()!;
    expect(newToken).not.toBe(oldToken);

    // Starý odkaz už nefunguje
    await expect(acceptStoreInvite(oldToken, STAFF, { db: asDb(db), now, getUser })).rejects.toMatchObject({
      status: 410,
      code: 'invite_revoked',
    });

    // Zrušení nové pozvánky ji také zneplatní
    await cancelStoreInvite(OWNER, STORE_A, second.invite.inviteId, { db: asDb(db), now });
    await expect(acceptStoreInvite(newToken, STAFF, { db: asDb(db), now, getUser })).rejects.toMatchObject({
      status: 410,
      code: 'invite_revoked',
    });
  });

  it('úprava granulárních oprávnění, okamžité odebrání přístupu i dobrovolné opuštění prodejny', async () => {
    const created = await createStoreInvite(
      { ownerUid: OWNER, storeId: STORE_A, email: 'jana@uctarna.cz', preset: 'temp', origin: 'https://app.uctarna.eu' },
      { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
    );
    await acceptStoreInvite(created.inviteUrl.split('/').pop()!, STAFF, { db: asDb(db), now, getUser });

    // Povýšení na vlastní kombinaci oprávnění
    const customPerms = { ...clonePresetPermissions('temp'), posDiscount: true, reportsView: true };
    const updated = await updateStoreMember(
      { ownerUid: OWNER, storeId: STORE_A, memberUid: STAFF, permissions: customPerms, note: 'Směnová' },
      { db: asDb(db), now }
    );
    expect(updated.preset).toBe('custom');
    expect(updated.note).toBe('Směnová');
    expect(updated.permissions.reportsView).toBe(true);

    // Změna se promítla i do resolveStoreAccess i do storeMemberships
    const access = await resolveStoreAccess(STAFF, STORE_A, OWNER, { requireAll: ['reportsView'], db: asDb(db) });
    expect(access.permissions.posDiscount).toBe(true);
    const mems = await listEmployeeMemberships(STAFF, { db: asDb(db) });
    expect(mems[0].preset).toBe('custom');
    expect(mems[0].permissions.reportsView).toBe(true);

    // Odebrání přístupu majitelem okamžitě zablokuje přístup a smaže membership
    await revokeStoreMember(OWNER, STORE_A, STAFF, { db: asDb(db), now });
    await expect(resolveStoreAccess(STAFF, STORE_A, OWNER, { db: asDb(db) })).rejects.toMatchObject({
      status: 403,
      code: 'store_access_revoked',
    });
    expect(await listEmployeeMemberships(STAFF, { db: asDb(db) })).toHaveLength(0);

    const staffList = await listStoreStaff(OWNER, STORE_A, { db: asDb(db), now });
    expect(staffList.members).toHaveLength(0);
    expect(staffList.revokedMembers).toHaveLength(1);

    // Opětovné pozvání a dobrovolné opuštění
    const reinvite = await createStoreInvite(
      { ownerUid: OWNER, storeId: STORE_A, email: 'jana@uctarna.cz', preset: 'manager', origin: 'https://app.uctarna.eu' },
      { db: asDb(db), now, getUser, sendEmail, skipRateLimit: true }
    );
    await acceptStoreInvite(reinvite.inviteUrl.split('/').pop()!, STAFF, { db: asDb(db), now, getUser });
    await leaveStoreMembership(STAFF, OWNER, STORE_A, { db: asDb(db), now });
    await expect(resolveStoreAccess(STAFF, STORE_A, OWNER, { db: asDb(db) })).rejects.toMatchObject({
      status: 403,
      code: 'store_access_revoked',
    });
  });
});
