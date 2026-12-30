'use client';

import { authHeaders } from '@/lib/authHeaders';
import type { AssignablePreset, StorePermissions } from './permissions';
import type {
  EmployeeMembership,
  StoreInvitePreview,
  StoreInviteRecord,
  StoreMemberRecord,
} from './types';

export class EmployeeApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

async function requestJson<T>(url: string, init: RequestInit & { auth?: boolean; json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (init.auth !== false) {
    Object.assign(headers, await authHeaders());
  }
  if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, {
    ...init,
    headers,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    cache: 'no-store',
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    throw new EmployeeApiError(res.status, body.code ?? 'http_error', body.error ?? `Chyba požadavku (${res.status}).`);
  }
  return body as T;
}

export interface StaffListResponse {
  members: StoreMemberRecord[];
  revokedMembers: StoreMemberRecord[];
  invites: StoreInviteRecord[];
}

export const fetchStoreStaff = (storeId: string) =>
  requestJson<StaffListResponse>(`/api/employees?storeId=${encodeURIComponent(storeId)}`);

export const sendStoreInvite = (body: {
  storeId: string;
  email: string;
  preset?: AssignablePreset;
  permissions?: StorePermissions;
  note?: string;
}) =>
  requestJson<{ invite: StoreInviteRecord; inviteUrl: string; emailSent: boolean }>('/api/employees/invite', {
    method: 'POST',
    json: body,
  });

export const resendInviteRequest = (inviteId: string, storeId: string) =>
  requestJson<{ invite: StoreInviteRecord; inviteUrl: string; emailSent: boolean }>(
    `/api/employees/invite/${encodeURIComponent(inviteId)}`,
    { method: 'POST', json: { storeId } }
  );

export const cancelInviteRequest = (inviteId: string, storeId: string) =>
  requestJson<{ ok: true }>(`/api/employees/invite/${encodeURIComponent(inviteId)}`, {
    method: 'DELETE',
    json: { storeId },
  });

export const updateMemberRequest = (
  memberUid: string,
  body: { storeId: string; preset?: AssignablePreset; permissions?: StorePermissions; note?: string | null }
) =>
  requestJson<{ member: StoreMemberRecord }>(`/api/employees/${encodeURIComponent(memberUid)}`, {
    method: 'PATCH',
    json: body,
  });

export const revokeMemberRequest = (memberUid: string, storeId: string) =>
  requestJson<{ ok: true }>(`/api/employees/${encodeURIComponent(memberUid)}`, {
    method: 'DELETE',
    json: { storeId },
  });

export const previewInviteRequest = (token: string) =>
  requestJson<{ invite: StoreInvitePreview }>(`/api/employees/accept?token=${encodeURIComponent(token)}`, {
    auth: false,
  });

export const acceptInviteRequest = (token: string) =>
  requestJson<{ ownerUid: string; storeId: string; storeName: string }>('/api/employees/accept', {
    method: 'POST',
    json: { token },
  });

export const fetchMyMemberships = () =>
  requestJson<{ memberships: EmployeeMembership[] }>('/api/employees/memberships');

export const leaveStoreRequest = (ownerUid: string, storeId: string) =>
  requestJson<{ ok: true }>('/api/employees/leave', {
    method: 'POST',
    json: { ownerUid, storeId },
  });
