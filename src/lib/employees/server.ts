import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { HttpError, ID_RE, toDate } from '@/lib/eet/db';
import { assertEmailVerified } from '@/lib/eet/http';
import { rateLimit } from '@/lib/loyalty/server/core';
import { sendServiceEmail } from '@/lib/mailer';
import { requirePlan } from '@/lib/server/plan';
import {
  ALL_PERMISSIONS_TRUE,
  ROLE_LABELS,
  detectPreset,
  enabledPermissionLabels,
  hasAnyPermission,
  normalizePermissions,
  normalizeStoreType,
  resolvePresetAndPermissions,
  sanitizePermissionsForStoreType,
  type EmployeePreset,
  type StorePermissionKey,
  type StorePermissions,
  type StoreRole,
  type StoreType,
} from './permissions';
import type {
  EmployeeMembership,
  StoreInvitePreview,
  StoreInviteRecord,
  StoreMemberRecord,
} from './types';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashInviteToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generateInviteToken(): { rawToken: string; tokenHash: string; inviteId: string } {
  const rawToken = randomBytes(32).toString('base64url');
  const tokenHash = hashInviteToken(rawToken);
  const inviteId = randomBytes(12).toString('hex');
  return { rawToken, tokenHash, inviteId };
}

export const membershipDocId = (ownerUid: string, storeId: string) => `${ownerUid}_${storeId}`;
export const storeKeyOf = (ownerUid: string, storeId: string) => `${ownerUid}_${storeId}`;

export const employeePaths = {
  store: (ownerUid: string, storeId: string) => `users/${ownerUid}/stores/${storeId}`,
  membersCol: (ownerUid: string, storeId: string) => `users/${ownerUid}/stores/${storeId}/members`,
  member: (ownerUid: string, storeId: string, memberUid: string) =>
    `users/${ownerUid}/stores/${storeId}/members/${memberUid}`,
  userMembershipsCol: (memberUid: string) => `users/${memberUid}/storeMemberships`,
  userMembership: (memberUid: string, ownerUid: string, storeId: string) =>
    `users/${memberUid}/storeMemberships/${membershipDocId(ownerUid, storeId)}`,
  invitesCol: () => 'storeInvites',
  invite: (tokenHash: string) => `storeInvites/${tokenHash}`,
};

function iso(v: unknown): string | null {
  const d = toDate(v);
  return d ? d.toISOString() : null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface ResolvedStoreAccess {
  ownerUid: string;
  storeId: string;
  actorUid: string;
  isOwner: boolean;
  role: StoreRole;
  permissions: StorePermissions;
  store: Record<string, unknown>;
}

export interface ResolveAccessOptions {
  /** Všechna tato oprávnění musí být splněna. */
  requireAll?: StorePermissionKey[];
  /** Alespoň jedno z těchto oprávnění musí být splněno. */
  requireAny?: StorePermissionKey[];
  /** Jen vlastník prodejny (zaměstnanci jsou vždy odmítnuti). */
  ownerOnly?: boolean;
  /** Přeskočit kontrolu aktivního předplatného majitele (výchozí false = VŽDY kontrolovat). */
  skipPlanCheck?: boolean;
  db?: Firestore;
}

/**
 * Centrální ověření přístupu k prodejně pro všechny API routy.
 * Vždy vynucuje `await requirePlan(ownerUid)` z `@/lib/server/plan`.
 */
export async function resolveStoreAccess(
  actorUid: string,
  storeId: string,
  requestedOwnerUid?: string | null,
  options: ResolveAccessOptions = {}
): Promise<ResolvedStoreAccess> {
  const db = options.db ?? adminDb;
  if (!ID_RE.test(storeId)) {
    throw new HttpError(400, 'invalid_store', 'Neplatné ID prodejny.');
  }
  const ownerUid = requestedOwnerUid?.trim() || actorUid;
  if (!ID_RE.test(ownerUid)) {
    throw new HttpError(400, 'invalid_owner', 'Neplatné ID vlastníka prodejny.');
  }

  if (options.ownerOnly && actorUid !== ownerUid) {
    throw new HttpError(403, 'owner_required', 'Tuto akci může provést jen majitel prodejny.');
  }

  if (!options.skipPlanCheck) {
    await requirePlan(ownerUid);
  }

  const storeSnap = await db.doc(employeePaths.store(ownerUid, storeId)).get();
  if (!storeSnap.exists) {
    throw new HttpError(404, 'store_not_found', 'Prodejna nenalezena.');
  }
  const storeData = (storeSnap.data() ?? {}) as Record<string, unknown>;
  if (storeData.isActive === false) {
    throw new HttpError(404, 'store_inactive', 'Prodejna byla odstraněna.');
  }

  if (actorUid === ownerUid) {
    return {
      ownerUid,
      storeId,
      actorUid,
      isOwner: true,
      role: 'owner',
      permissions: { ...ALL_PERMISSIONS_TRUE },
      store: storeData,
    };
  }

  const memberSnap = await db.doc(employeePaths.member(ownerUid, storeId, actorUid)).get();
  if (!memberSnap.exists) {
    throw new HttpError(403, 'store_access_denied', 'Nemáte přístup k této prodejně.');
  }
  const member = memberSnap.data() as Record<string, unknown>;
  if (member.status !== 'active') {
    throw new HttpError(403, 'store_access_revoked', 'Váš přístup k této prodejně byl odebrán.');
  }

  const storeType = normalizeStoreType(storeData.type);
  const permissions = sanitizePermissionsForStoreType(normalizePermissions(member.permissions), storeType);
  const preset = (typeof member.preset === 'string' ? member.preset : 'custom') as EmployeePreset;

  if (options.requireAll?.length) {
    for (const key of options.requireAll) {
      if (!permissions[key]) {
        throw new HttpError(403, 'permission_denied', 'K této akci nemáte oprávnění.');
      }
    }
  }
  if (options.requireAny?.length) {
    if (!options.requireAny.some((key) => permissions[key])) {
      throw new HttpError(403, 'permission_denied', 'K této akci nemáte oprávnění.');
    }
  }

  return {
    ownerUid,
    storeId,
    actorUid,
    isOwner: false,
    role: preset,
    permissions,
    store: storeData,
  };
}

export function assertStorePermission(
  access: ResolvedStoreAccess,
  perm: StorePermissionKey,
  message = 'K této akci nemáte oprávnění.'
): void {
  if (!access.isOwner && !access.permissions[perm]) {
    throw new HttpError(403, 'permission_denied', message);
  }
}

export function assertAnyStorePermission(
  access: ResolvedStoreAccess,
  perms: StorePermissionKey[],
  message = 'K této akci nemáte oprávnění.'
): void {
  if (!access.isOwner && !perms.some((p) => access.permissions[p])) {
    throw new HttpError(403, 'permission_denied', message);
  }
}

function serializeMember(
  uid: string,
  ownerUid: string,
  storeId: string,
  d: Record<string, unknown>,
  storeType?: StoreType
): StoreMemberRecord {
  const permissions = sanitizePermissionsForStoreType(normalizePermissions(d.permissions), storeType);
  return {
    uid,
    ownerUid,
    storeId,
    email: typeof d.email === 'string' ? d.email : '',
    displayName: typeof d.displayName === 'string' && d.displayName.trim() ? d.displayName : null,
    note: typeof d.note === 'string' && d.note.trim() ? d.note : null,
    preset: (typeof d.preset === 'string' ? d.preset : 'custom') as EmployeePreset,
    permissions,
    status: d.status === 'active' ? 'active' : 'revoked',
    invitedBy: typeof d.invitedBy === 'string' ? d.invitedBy : ownerUid,
    inviteId: typeof d.inviteId === 'string' ? d.inviteId : null,
    acceptedAt: iso(d.acceptedAt),
    updatedAt: iso(d.updatedAt),
    revokedAt: iso(d.revokedAt),
  };
}

function effectiveInviteStatus(d: Record<string, unknown>, nowMs: number): StoreInviteRecord['status'] {
  const raw = d.status;
  if (raw === 'accepted' || raw === 'revoked' || raw === 'expired') return raw;
  const exp = toDate(d.expiresAt);
  if (exp && exp.getTime() <= nowMs) return 'expired';
  return 'pending';
}

function serializeInvite(d: Record<string, unknown>, nowMs: number): StoreInviteRecord {
  const storeType = normalizeStoreType(d.storeType);
  return {
    inviteId: typeof d.inviteId === 'string' ? d.inviteId : '',
    ownerUid: typeof d.ownerUid === 'string' ? d.ownerUid : '',
    storeId: typeof d.storeId === 'string' ? d.storeId : '',
    storeName: typeof d.storeName === 'string' ? d.storeName : 'Prodejna',
    storeType,
    email: typeof d.email === 'string' ? d.email : '',
    note: typeof d.note === 'string' && d.note.trim() ? d.note : null,
    preset: (typeof d.preset === 'string' ? d.preset : 'custom') as EmployeePreset,
    permissions: sanitizePermissionsForStoreType(normalizePermissions(d.permissions), storeType),
    status: effectiveInviteStatus(d, nowMs),
    createdAt: iso(d.createdAt),
    expiresAt: iso(d.expiresAt),
    lastSentAt: iso(d.lastSentAt),
    acceptedAt: iso(d.acceptedAt),
    revokedAt: iso(d.revokedAt),
  };
}

export async function listStoreStaff(
  ownerUid: string,
  storeId: string,
  deps: { db?: Firestore; now?: Date } = {}
): Promise<{
  members: StoreMemberRecord[];
  revokedMembers: StoreMemberRecord[];
  invites: StoreInviteRecord[];
}> {
  const db = deps.db ?? adminDb;
  const nowMs = (deps.now ?? new Date()).getTime();
  const access = await resolveStoreAccess(ownerUid, storeId, ownerUid, { ownerOnly: true, db });
  const storeType = normalizeStoreType(access.store.type);

  const [membersSnap, invitesSnap] = await Promise.all([
    db.collection(employeePaths.membersCol(ownerUid, storeId)).get(),
    db.collection(employeePaths.invitesCol()).where('storeKey', '==', storeKeyOf(ownerUid, storeId)).get(),
  ]);

  const members: StoreMemberRecord[] = [];
  const revokedMembers: StoreMemberRecord[] = [];
  for (const docSnap of membersSnap.docs) {
    const rec = serializeMember(docSnap.id, ownerUid, storeId, docSnap.data() as Record<string, unknown>, storeType);
    if (rec.status === 'active') members.push(rec);
    else revokedMembers.push(rec);
  }
  members.sort((a, b) => (b.acceptedAt ?? '').localeCompare(a.acceptedAt ?? ''));
  revokedMembers.sort((a, b) => (b.revokedAt ?? '').localeCompare(a.revokedAt ?? ''));

  const invites: StoreInviteRecord[] = [];
  for (const docSnap of invitesSnap.docs) {
    const rec = serializeInvite(docSnap.data() as Record<string, unknown>, nowMs);
    if (rec.status === 'pending') invites.push(rec);
  }
  invites.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));

  return { members, revokedMembers, invites };
}

export function buildInviteEmailContent(params: {
  storeName: string;
  storeType?: StoreType;
  ownerLabel: string;
  preset: EmployeePreset;
  permissions: StorePermissions;
  inviteUrl: string;
  expiresAt: Date;
  note?: string | null;
}): { subject: string; html: string; text: string } {
  const roleLabel = ROLE_LABELS[params.preset];
  const permLabels = enabledPermissionLabels(params.permissions, { storeType: params.storeType });
  const expText = new Intl.DateTimeFormat('cs-CZ', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Prague',
  }).format(params.expiresAt);

  const safeStore = escapeHtml(params.storeName);
  const safeOwner = escapeHtml(params.ownerLabel);
  const safeRole = escapeHtml(roleLabel);
  const safeNote = params.note ? escapeHtml(params.note) : null;
  const safeUrl = escapeHtml(params.inviteUrl);

  const subject = `Pozvánka do prodejny ${params.storeName} – Účtárna`;
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111827; max-width: 560px; margin: 0 auto; line-height: 1.6;">
      <h1 style="font-size: 20px; margin-bottom: 12px;">Pozvánka do prodejny ${safeStore}</h1>
      <p><strong>${safeOwner}</strong> vás zve ke spolupráci v prodejně <strong>${safeStore}</strong> v aplikaci Účtárna.</p>
      <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 12px; padding: 16px; margin: 16px 0;">
        <p style="margin: 0 0 8px;"><strong>Role:</strong> ${safeRole}${safeNote ? ` (${safeNote})` : ''}</p>
        <p style="margin: 0 0 6px;"><strong>Oprávnění:</strong></p>
        <ul style="margin: 0; padding-left: 20px; font-size: 14px; color: #374151;">
          ${permLabels.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}
        </ul>
      </div>
      <p style="margin: 24px 0;">
        <a href="${safeUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 22px; border-radius: 10px;">
          Přijmout pozvánku
        </a>
      </p>
      <p style="font-size: 13px; color: #6b7280;">Odkaz je jednorázový a platí do ${escapeHtml(expText)}. Pokud odkaz nefunguje, zkopírujte tuto adresu do prohlížeče:<br/>${safeUrl}</p>
    </div>
  `.trim();

  const text = [
    `Pozvánka do prodejny ${params.storeName} – Účtárna`,
    '',
    `${params.ownerLabel} vás zve ke spolupráci v prodejně ${params.storeName}.`,
    `Role: ${roleLabel}${params.note ? ` (${params.note})` : ''}`,
    `Oprávnění: ${permLabels.join(', ')}`,
    '',
    `Přijmout pozvánku: ${params.inviteUrl}`,
    `Odkaz je jednorázový a platí do ${expText}.`,
  ].join('\n');

  return { subject, html, text };
}

export async function createStoreInvite(
  params: {
    ownerUid: string;
    storeId: string;
    email: string;
    preset?: unknown;
    permissions?: unknown;
    note?: string | null;
    origin: string;
  },
  deps: {
    db?: Firestore;
    now?: Date;
    getUser?: typeof adminAuth.getUser;
    sendEmail?: typeof sendServiceEmail;
    skipRateLimit?: boolean;
  } = {}
): Promise<{ invite: StoreInviteRecord; inviteUrl: string; emailSent: boolean }> {
  const db = deps.db ?? adminDb;
  const now = deps.now ?? new Date();
  const getUser = deps.getUser ?? ((uid: string) => adminAuth.getUser(uid));
  const sendEmail = deps.sendEmail ?? sendServiceEmail;

  const access = await resolveStoreAccess(params.ownerUid, params.storeId, params.ownerUid, {
    ownerOnly: true,
    db,
  });

  const ownerUser = await getUser(params.ownerUid);
  assertEmailVerified(ownerUser);

  if (!deps.skipRateLimit) {
    await rateLimit(`emp-invite:${params.ownerUid}`, 30, 3600);
  }

  const email = normalizeEmail(params.email);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'invalid_email', 'Zadejte platný e-mail zaměstnance.');
  }
  if (ownerUser.email && normalizeEmail(ownerUser.email) === email) {
    throw new HttpError(400, 'cannot_invite_self', 'Nemůžete pozvat vlastní e-mail.');
  }

  const storeType = normalizeStoreType(access.store.type);
  const { preset, permissions } = resolvePresetAndPermissions({
    preset: params.preset,
    permissions: params.permissions,
    storeType,
  });
  if (!hasAnyPermission(permissions, { storeType })) {
    throw new HttpError(400, 'empty_permissions', 'Vyberte alespoň jedno oprávnění.');
  }

  const note = params.note?.trim().slice(0, 80) || null;

  // Ověř, zda e-mail už není aktivním zaměstnancem prodejny
  const existingMembers = await db
    .collection(employeePaths.membersCol(params.ownerUid, params.storeId))
    .where('email', '==', email)
    .get();
  if (existingMembers.docs.some((d) => d.data().status === 'active')) {
    throw new HttpError(409, 'already_member', 'Tento e-mail už má aktivní přístup k prodejně.');
  }

  // Zneplatnit předchozí nevyužité pozvánky pro tentýž e-mail v této prodejně
  const storeKey = storeKeyOf(params.ownerUid, params.storeId);
  const priorInvites = await db
    .collection(employeePaths.invitesCol())
    .where('storeKey', '==', storeKey)
    .get();

  const { rawToken, tokenHash, inviteId } = generateInviteToken();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  const storeName = typeof access.store.name === 'string' && access.store.name.trim() ? access.store.name : 'Prodejna';
  const ownerEmail = ownerUser.email ?? '';
  const ownerName = ownerUser.displayName?.trim() || null;
  const ownerLabel = ownerName || ownerEmail || 'Majitel prodejny';

  const inviteDoc = {
    inviteId,
    tokenHash,
    ownerUid: params.ownerUid,
    ownerEmail,
    ownerName,
    storeId: params.storeId,
    storeKey,
    storeName,
    storeType,
    email,
    note,
    preset,
    permissions,
    status: 'pending' as const,
    createdAt: Timestamp.fromDate(now),
    expiresAt: Timestamp.fromDate(expiresAt),
    lastSentAt: Timestamp.fromDate(now),
    acceptedAt: null,
    acceptedByUid: null,
    revokedAt: null,
  };

  const batch = db.batch();
  for (const docSnap of priorInvites.docs) {
    const d = docSnap.data();
    if (d.email === email && d.status === 'pending') {
      batch.update(docSnap.ref, { status: 'revoked', revokedAt: Timestamp.fromDate(now) });
    }
  }
  batch.set(db.doc(employeePaths.invite(tokenHash)), inviteDoc);
  await batch.commit();

  const inviteUrl = `${params.origin.replace(/\/$/, '')}/pozvanka/${rawToken}`;
  let emailSent = true;
  try {
    await sendEmail({
      to: email,
      ...buildInviteEmailContent({
        storeName,
        storeType,
        ownerLabel,
        preset,
        permissions,
        inviteUrl,
        expiresAt,
        note,
      }),
    });
  } catch (err) {
    console.warn('Pozvánka vytvořena, ale odeslání e-mailu selhalo:', err);
    emailSent = false;
  }

  return {
    invite: serializeInvite(inviteDoc, now.getTime()),
    inviteUrl,
    emailSent,
  };
}

export async function resendStoreInvite(
  params: { ownerUid: string; storeId: string; inviteId: string; origin: string },
  deps: {
    db?: Firestore;
    now?: Date;
    getUser?: typeof adminAuth.getUser;
    sendEmail?: typeof sendServiceEmail;
    skipRateLimit?: boolean;
  } = {}
): Promise<{ invite: StoreInviteRecord; inviteUrl: string; emailSent: boolean }> {
  const db = deps.db ?? adminDb;
  const now = deps.now ?? new Date();
  await resolveStoreAccess(params.ownerUid, params.storeId, params.ownerUid, { ownerOnly: true, db });

  const snap = await db
    .collection(employeePaths.invitesCol())
    .where('inviteId', '==', params.inviteId)
    .limit(1)
    .get();
  if (snap.empty) {
    throw new HttpError(404, 'invite_not_found', 'Pozvánka nenalezena.');
  }
  const existing = snap.docs[0].data() as Record<string, unknown>;
  if (existing.ownerUid !== params.ownerUid || existing.storeId !== params.storeId) {
    throw new HttpError(404, 'invite_not_found', 'Pozvánka nenalezena.');
  }
  if (existing.status === 'accepted') {
    throw new HttpError(409, 'invite_already_accepted', 'Pozvánka už byla přijata.');
  }

  // Zneplatnit původní token a vystavit nový se stejnými oprávněními
  return createStoreInvite(
    {
      ownerUid: params.ownerUid,
      storeId: params.storeId,
      email: String(existing.email ?? ''),
      preset: existing.preset,
      permissions: existing.permissions,
      note: typeof existing.note === 'string' ? existing.note : null,
      origin: params.origin,
    },
    deps
  );
}

export async function cancelStoreInvite(
  ownerUid: string,
  storeId: string,
  inviteId: string,
  deps: { db?: Firestore; now?: Date } = {}
): Promise<void> {
  const db = deps.db ?? adminDb;
  const now = deps.now ?? new Date();
  await resolveStoreAccess(ownerUid, storeId, ownerUid, { ownerOnly: true, db });

  const snap = await db
    .collection(employeePaths.invitesCol())
    .where('inviteId', '==', inviteId)
    .limit(1)
    .get();
  if (snap.empty) {
    throw new HttpError(404, 'invite_not_found', 'Pozvánka nenalezena.');
  }
  const docSnap = snap.docs[0];
  const d = docSnap.data();
  if (d.ownerUid !== ownerUid || d.storeId !== storeId) {
    throw new HttpError(404, 'invite_not_found', 'Pozvánka nenalezena.');
  }
  if (d.status !== 'pending') {
    return;
  }
  await docSnap.ref.update({ status: 'revoked', revokedAt: Timestamp.fromDate(now) });
}

export async function previewStoreInvite(
  rawToken: string,
  deps: { db?: Firestore; now?: Date } = {}
): Promise<StoreInvitePreview> {
  const db = deps.db ?? adminDb;
  const now = deps.now ?? new Date();
  if (!TOKEN_RE.test(rawToken)) {
    throw new HttpError(404, 'invite_invalid', 'Pozvánka je neplatná nebo vypršela.');
  }
  const tokenHash = hashInviteToken(rawToken);
  const snap = await db.doc(employeePaths.invite(tokenHash)).get();
  if (!snap.exists) {
    throw new HttpError(404, 'invite_not_found', 'Pozvánka neexistuje nebo byla zrušena.');
  }
  const d = snap.data() as Record<string, unknown>;
  const status = effectiveInviteStatus(d, now.getTime());
  const ownerLabel =
    (typeof d.ownerName === 'string' && d.ownerName.trim()) ||
    (typeof d.ownerEmail === 'string' && d.ownerEmail.trim()) ||
    'Majitel prodejny';

  const storeType = normalizeStoreType(d.storeType);
  return {
    inviteId: typeof d.inviteId === 'string' ? d.inviteId : '',
    storeName: typeof d.storeName === 'string' ? d.storeName : 'Prodejna',
    storeType,
    ownerLabel,
    email: typeof d.email === 'string' ? d.email : '',
    note: typeof d.note === 'string' && d.note.trim() ? d.note : null,
    preset: (typeof d.preset === 'string' ? d.preset : 'custom') as EmployeePreset,
    permissions: sanitizePermissionsForStoreType(normalizePermissions(d.permissions), storeType),
    status,
    expiresAt: iso(d.expiresAt),
  };
}

export async function acceptStoreInvite(
  rawToken: string,
  actorUid: string,
  deps: {
    db?: Firestore;
    now?: Date;
    getUser?: typeof adminAuth.getUser;
  } = {}
): Promise<{
  ownerUid: string;
  storeId: string;
  storeName: string;
  preset: EmployeePreset;
  permissions: StorePermissions;
}> {
  const db = deps.db ?? adminDb;
  const now = deps.now ?? new Date();
  const getUser = deps.getUser ?? ((uid: string) => adminAuth.getUser(uid));

  if (!TOKEN_RE.test(rawToken)) {
    throw new HttpError(404, 'invite_invalid', 'Neplatný odkaz pozvánky.');
  }

  const actor = await getUser(actorUid);
  if (!actor.emailVerified) throw new HttpError(403, 'email_unverified', 'Před přijetím pozvánky ověřte e-mail.');
  const actorEmail = actor.email ? normalizeEmail(actor.email) : '';
  if (!actorEmail) {
    throw new HttpError(400, 'missing_email', 'Váš účet nemá e-mailovou adresu.');
  }

  const tokenHash = hashInviteToken(rawToken);
  const inviteRef = db.doc(employeePaths.invite(tokenHash));

  // Předběžné čtení pro kontrolu plánu majitele (requirePlan čte mimo transakci)
  const preSnap = await inviteRef.get();
  if (!preSnap.exists) {
    throw new HttpError(404, 'invite_not_found', 'Pozvánka neexistuje.');
  }
  const pre = preSnap.data() as Record<string, unknown>;
  const ownerUid = String(pre.ownerUid ?? '');
  if (!ID_RE.test(ownerUid)) {
    throw new HttpError(400, 'invite_corrupted', 'Pozvánka je poškozená.');
  }

  await requirePlan(ownerUid);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(inviteRef);
    if (!snap.exists) {
      throw new HttpError(404, 'invite_not_found', 'Pozvánka neexistuje.');
    }
    const d = snap.data() as Record<string, unknown>;
    const status = effectiveInviteStatus(d, now.getTime());
    if (status === 'accepted') {
      throw new HttpError(409, 'invite_used', 'Tato pozvánka už byla použita.');
    }
    if (status === 'revoked') {
      throw new HttpError(410, 'invite_revoked', 'Tato pozvánka byla zrušena majitelem.');
    }
    if (status === 'expired') {
      tx.update(inviteRef, { status: 'expired' });
      throw new HttpError(410, 'invite_expired', 'Platnost pozvánky vypršela. Požádejte majitele o novou.');
    }

    const expectedEmail = normalizeEmail(String(d.email ?? ''));
    if (actorEmail !== expectedEmail) {
      throw new HttpError(
        403,
        'email_mismatch',
        `Pozvánka je určená pro e-mail ${expectedEmail}. Přihlaste se tímto účtem.`
      );
    }

    const storeId = String(d.storeId ?? '');
    if (actorUid === ownerUid) {
      throw new HttpError(400, 'cannot_accept_own', 'Jste majitelem této prodejny.');
    }

    const storeRef = db.doc(employeePaths.store(ownerUid, storeId));
    const storeSnap = await tx.get(storeRef);
    if (!storeSnap.exists || storeSnap.data()?.isActive === false) {
      throw new HttpError(404, 'store_not_found', 'Prodejna už neexistuje.');
    }
    const storeData = storeSnap.data() as Record<string, unknown>;
    const storeName =
      typeof storeData.name === 'string' && storeData.name.trim()
        ? storeData.name
        : String(d.storeName ?? 'Prodejna');
    const storeType = normalizeStoreType(storeData.type);
    const permissions = sanitizePermissionsForStoreType(normalizePermissions(d.permissions), storeType);
    if (!hasAnyPermission(permissions, { storeType })) {
      throw new HttpError(409, 'empty_permissions', 'Pozvánka neobsahuje žádná platná oprávnění pro tento typ provozovny.');
    }
    const preset = detectPreset(permissions, { storeType });
    const note = typeof d.note === 'string' && d.note.trim() ? d.note : null;
    const nowTs = Timestamp.fromDate(now);

    tx.update(inviteRef, {
      status: 'accepted',
      acceptedAt: nowTs,
      acceptedByUid: actorUid,
    });

    tx.set(db.doc(employeePaths.member(ownerUid, storeId, actorUid)), {
      uid: actorUid,
      ownerUid,
      storeId,
      email: actorEmail,
      displayName: actor.displayName?.trim() || null,
      note,
      preset,
      permissions,
      status: 'active',
      invitedBy: ownerUid,
      inviteId: typeof d.inviteId === 'string' ? d.inviteId : null,
      acceptedAt: nowTs,
      updatedAt: nowTs,
      revokedAt: null,
      revokedBy: null,
    });

    tx.set(db.doc(employeePaths.userMembership(actorUid, ownerUid, storeId)), {
      ownerUid,
      storeId,
      storeName,
      storeType,
      ownerEmail: typeof d.ownerEmail === 'string' ? d.ownerEmail : '',
      ownerName: typeof d.ownerName === 'string' ? d.ownerName : null,
      preset,
      permissions,
      status: 'active',
      acceptedAt: nowTs,
      updatedAt: nowTs,
    });

    return { ownerUid, storeId, storeName, preset, permissions };
  });
}

export async function updateStoreMember(
  params: {
    ownerUid: string;
    storeId: string;
    memberUid: string;
    preset?: unknown;
    permissions?: unknown;
    note?: string | null;
  },
  deps: { db?: Firestore; now?: Date } = {}
): Promise<StoreMemberRecord> {
  const db = deps.db ?? adminDb;
  const now = deps.now ?? new Date();
  if (!ID_RE.test(params.memberUid)) {
    throw new HttpError(400, 'invalid_member', 'Neplatné ID zaměstnance.');
  }
  const access = await resolveStoreAccess(params.ownerUid, params.storeId, params.ownerUid, { ownerOnly: true, db });

  const memberRef = db.doc(employeePaths.member(params.ownerUid, params.storeId, params.memberUid));
  const membershipRef = db.doc(employeePaths.userMembership(params.memberUid, params.ownerUid, params.storeId));

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(memberRef);
    if (!snap.exists) {
      throw new HttpError(404, 'member_not_found', 'Zaměstnanec nenalezen.');
    }
    const current = snap.data() as Record<string, unknown>;
    if (current.status !== 'active') {
      throw new HttpError(409, 'member_revoked', 'Přístup tohoto zaměstnance byl odebrán. Pozvěte ho znovu.');
    }

    const storeType = normalizeStoreType(access.store.type);
    const { preset, permissions } =
      params.permissions !== undefined || params.preset !== undefined
        ? resolvePresetAndPermissions({ preset: params.preset, permissions: params.permissions, storeType })
        : (() => {
            const sanitized = sanitizePermissionsForStoreType(normalizePermissions(current.permissions), storeType);
            return {
              preset: detectPreset(sanitized, { storeType }),
              permissions: sanitized,
            };
          })();

    if (!hasAnyPermission(permissions, { storeType })) {
      throw new HttpError(400, 'empty_permissions', 'Vyberte alespoň jedno oprávnění.');
    }

    const note =
      params.note !== undefined ? (params.note?.trim().slice(0, 80) || null) : ((current.note as string | null) ?? null);
    const nowTs = Timestamp.fromDate(now);

    const updated = {
      ...current,
      preset,
      permissions,
      note,
      updatedAt: nowTs,
    };
    tx.update(memberRef, { preset, permissions, note, updatedAt: nowTs });
    tx.set(membershipRef, { preset, permissions, storeType, updatedAt: nowTs }, { merge: true });

    return serializeMember(params.memberUid, params.ownerUid, params.storeId, updated, storeType);
  });
}

export async function revokeStoreMember(
  ownerUid: string,
  storeId: string,
  memberUid: string,
  deps: { db?: Firestore; now?: Date } = {}
): Promise<void> {
  const db = deps.db ?? adminDb;
  const now = deps.now ?? new Date();
  if (!ID_RE.test(memberUid)) {
    throw new HttpError(400, 'invalid_member', 'Neplatné ID zaměstnance.');
  }
  await resolveStoreAccess(ownerUid, storeId, ownerUid, { ownerOnly: true, db });

  const memberRef = db.doc(employeePaths.member(ownerUid, storeId, memberUid));
  const membershipRef = db.doc(employeePaths.userMembership(memberUid, ownerUid, storeId));

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(memberRef);
    if (!snap.exists) {
      throw new HttpError(404, 'member_not_found', 'Zaměstnanec nenalezen.');
    }
    const nowTs = Timestamp.fromDate(now);
    tx.update(memberRef, {
      status: 'revoked',
      revokedAt: nowTs,
      revokedBy: ownerUid,
      updatedAt: nowTs,
    });
    tx.delete(membershipRef);
  });
}

export async function leaveStoreMembership(
  actorUid: string,
  ownerUid: string,
  storeId: string,
  deps: { db?: Firestore; now?: Date } = {}
): Promise<void> {
  const db = deps.db ?? adminDb;
  const now = deps.now ?? new Date();
  if (!ID_RE.test(ownerUid) || !ID_RE.test(storeId)) {
    throw new HttpError(400, 'invalid_store', 'Neplatný identifikátor prodejny.');
  }
  if (actorUid === ownerUid) {
    throw new HttpError(400, 'owner_cannot_leave', 'Majitel nemůže opustit vlastní prodejnu.');
  }

  const memberRef = db.doc(employeePaths.member(ownerUid, storeId, actorUid));
  const membershipRef = db.doc(employeePaths.userMembership(actorUid, ownerUid, storeId));

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(memberRef);
    const nowTs = Timestamp.fromDate(now);
    if (snap.exists) {
      tx.update(memberRef, {
        status: 'revoked',
        revokedAt: nowTs,
        revokedBy: actorUid,
        updatedAt: nowTs,
      });
    }
    tx.delete(membershipRef);
  });
}

export async function listEmployeeMemberships(
  actorUid: string,
  deps: { db?: Firestore } = {}
): Promise<EmployeeMembership[]> {
  const db = deps.db ?? adminDb;
  const snap = await db.collection(employeePaths.userMembershipsCol(actorUid)).get();
  const list: EmployeeMembership[] = [];
  for (const docSnap of snap.docs) {
    const d = docSnap.data() as Record<string, unknown>;
    if (d.status !== 'active') continue;
    const storeType = normalizeStoreType(d.storeType);
    list.push({
      id: docSnap.id,
      ownerUid: String(d.ownerUid ?? ''),
      storeId: String(d.storeId ?? ''),
      storeName: String(d.storeName ?? 'Prodejna'),
      storeType,
      ownerEmail: String(d.ownerEmail ?? ''),
      ownerName: typeof d.ownerName === 'string' ? d.ownerName : null,
      preset: (typeof d.preset === 'string' ? d.preset : 'custom') as EmployeePreset,
      permissions: sanitizePermissionsForStoreType(normalizePermissions(d.permissions), storeType),
      status: 'active',
      acceptedAt: iso(d.acceptedAt),
      updatedAt: iso(d.updatedAt),
    });
  }
  list.sort((a, b) => a.storeName.localeCompare(b.storeName, 'cs'));
  return list;
}

/** Úklid zaměstnaneckých vazeb a pozvánek při smazání účtu (volá accountData.ts). */
export async function cleanupEmployeeDataForDeletedUser(db: Firestore, uid: string): Promise<void> {
  // 1) Pozvánky vytvořené tímto majitelem
  const invitesSnap = await db.collection(employeePaths.invitesCol()).where('ownerUid', '==', uid).get();
  if (!invitesSnap.empty) {
    const batch = db.batch();
    invitesSnap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }

  // 2) Kde byl tento uživatel zaměstnancem → označit jeho member záznam u majitelů jako odebraný
  const membershipsSnap = await db.collection(employeePaths.userMembershipsCol(uid)).get();
  if (!membershipsSnap.empty) {
    const batch = db.batch();
    for (const mDoc of membershipsSnap.docs) {
      const m = mDoc.data();
      if (typeof m.ownerUid === 'string' && typeof m.storeId === 'string') {
        const ref = db.doc(employeePaths.member(m.ownerUid, m.storeId, uid));
        batch.set(
          ref,
          { status: 'revoked', revokedAt: FieldValue.serverTimestamp(), revokedBy: uid },
          { merge: true }
        );
      }
    }
    await batch.commit();
  }

  // 3) Vlastní prodejny tohoto majitele → smazat záznamy storeMemberships u jeho zaměstnanců
  const storesSnap = await db.collection(`users/${uid}/stores`).get();
  for (const storeSnap of storesSnap.docs) {
    const membersSnap = await db.collection(employeePaths.membersCol(uid, storeSnap.id)).get();
    if (membersSnap.empty) continue;
    const batch = db.batch();
    for (const memberDoc of membersSnap.docs) {
      batch.delete(db.doc(employeePaths.userMembership(memberDoc.id, uid, storeSnap.id)));
    }
    await batch.commit();
  }
}
