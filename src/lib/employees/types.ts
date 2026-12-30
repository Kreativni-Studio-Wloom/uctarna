import type { EmployeePreset, StorePermissions, StoreRole } from './permissions';

export type MemberStatus = 'active' | 'revoked';
export type InviteStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface StoreMemberRecord {
  uid: string;
  ownerUid: string;
  storeId: string;
  email: string;
  displayName: string | null;
  note: string | null;
  preset: EmployeePreset;
  permissions: StorePermissions;
  status: MemberStatus;
  invitedBy: string;
  inviteId: string | null;
  acceptedAt: string | null;
  updatedAt: string | null;
  revokedAt: string | null;
}

export interface StoreInviteRecord {
  inviteId: string;
  ownerUid: string;
  storeId: string;
  storeName: string;
  storeType: 'prodejna' | 'bistro';
  email: string;
  note: string | null;
  preset: EmployeePreset;
  permissions: StorePermissions;
  status: InviteStatus;
  createdAt: string | null;
  expiresAt: string | null;
  lastSentAt: string | null;
  acceptedAt: string | null;
  revokedAt: string | null;
}

export interface StoreInvitePreview {
  inviteId: string;
  storeName: string;
  storeType: 'prodejna' | 'bistro';
  ownerLabel: string;
  email: string;
  note: string | null;
  preset: EmployeePreset;
  permissions: StorePermissions;
  status: InviteStatus;
  expiresAt: string | null;
}

export interface EmployeeMembership {
  id: string;
  ownerUid: string;
  storeId: string;
  storeName: string;
  storeType: 'prodejna' | 'bistro';
  ownerEmail: string;
  ownerName: string | null;
  preset: EmployeePreset;
  permissions: StorePermissions;
  status: 'active';
  acceptedAt: string | null;
  updatedAt: string | null;
}

export interface StoreAccessInfo {
  ownerUid: string;
  storeId: string;
  isOwner: boolean;
  role: StoreRole;
  permissions: StorePermissions;
  memberEmail?: string;
  memberNote?: string | null;
}
