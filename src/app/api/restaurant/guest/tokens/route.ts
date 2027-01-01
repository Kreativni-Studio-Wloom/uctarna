import { z } from 'zod';
import { ID_RE } from '@/lib/eet/db';
import { parseJson } from '@/lib/eet/http';
import { guestErrorReply, guestJson } from '@/lib/restaurant/guestHttp';
import {
  issueTableTokens,
  listLiveTables,
  listStoreTokens,
  loadLiveState,
  requireStaffGuestAccess,
  revokeStoreTokens,
} from '@/lib/restaurant/guestStore';
import {
  DEFAULT_TOKEN_EXPIRY_DAYS,
  MAX_TOKEN_EXPIRY_DAYS,
} from '@/lib/restaurant/guestTypes';

const idSchema = z.string().regex(ID_RE);

const createSchema = z.object({
  storeId: idSchema,
  ownerUid: idSchema.optional(),
  tableId: idSchema.optional(),
  tableIds: z.array(idSchema).max(300).optional(),
  allTables: z.boolean().optional(),
  expiresInDays: z
    .number()
    .int()
    .min(0)
    .max(MAX_TOKEN_EXPIRY_DAYS)
    .default(DEFAULT_TOKEN_EXPIRY_DAYS),
});

const revokeSchema = z.object({
  storeId: idSchema,
  ownerUid: idSchema.optional(),
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  tableId: idSchema.optional(),
  revokeAll: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, createSchema);
    const access = await requireStaffGuestAccess(request, body.storeId, body.ownerUid);

    let tableIds: string[] = [];
    if (body.allTables) {
      const live = await loadLiveState(access.ownerUid, access.storeId);
      tableIds = listLiveTables(live?.rooms).map((t) => t.table.id);
    } else if (body.tableIds?.length) {
      tableIds = body.tableIds;
    } else if (body.tableId) {
      tableIds = [body.tableId];
    }

    const created = await issueTableTokens({
      ownerUid: access.ownerUid,
      storeId: access.storeId,
      actorUid: access.actorUid,
      tableIds,
      expiresInDays: body.expiresInDays,
    });
    const tokens = await listStoreTokens(access.ownerUid, access.storeId);
    return guestJson({ created, tokens }, 201);
  } catch (e) {
    return guestErrorReply(e, 'admin/tokens POST');
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await parseJson(request, revokeSchema);
    const access = await requireStaffGuestAccess(request, body.storeId, body.ownerUid);

    const revokedCount = await revokeStoreTokens({
      ownerUid: access.ownerUid,
      storeId: access.storeId,
      tokenHash: body.tokenHash,
      tableId: body.tableId,
      revokeAll: body.revokeAll,
    });
    const tokens = await listStoreTokens(access.ownerUid, access.storeId);
    return guestJson({ revokedCount, tokens });
  } catch (e) {
    return guestErrorReply(e, 'admin/tokens DELETE');
  }
}
