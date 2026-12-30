import { requirePlan } from '@/lib/server/plan';
import { z } from 'zod';
import { reply, requireUser } from '@/lib/eet/http';
import { HttpError, ID_RE } from '@/lib/eet/db';
import { resolveStoreAccess } from '@/lib/employees/server';
import { importHasBalance, runAction } from '@/lib/loyalty/server/actions';
import { rateLimitLocal } from '@/lib/loyalty/server/core';
import { dispatch, loyaltyError, originOf } from '@/lib/loyalty/server/http';
import { runCampaign } from '@/lib/loyalty/server/campaigns';
import { adjustFits, requireManager } from '@/lib/loyalty/server/pin';
import { programForStore, requireProgram } from '@/lib/loyalty/server/programs';
import { continueQueue } from '@/lib/loyalty/server/cron';
import { after } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const schema = z.object({ action: z.string().max(60), storeId: z.string().regex(ID_RE).optional(), ownerUid: z.string().regex(ID_RE).optional(), programId: z.string().regex(ID_RE).optional(), args: z.unknown().optional(), pin: z.string().regex(/^\d{4}$/).optional() });

/** Akce, kterými jde rozdat body nebo vynést data zákazníků, potvrzuje PIN vedoucího. MCP má vlastní oprávnění. */
async function guard(ownerUid: string, b: z.infer<typeof schema>): Promise<void> {
  const a = (b.args && typeof b.args === 'object' ? b.args : {}) as Record<string, unknown>;
  const adjust = b.action === 'customer.adjust';
  const always = b.action === 'customer.merge' || b.action === 'customer.export' || (b.action === 'customer.create' && Number(a.initialBalance) > 0) || (b.action === 'customer.import' && a.dryRun === false && importHasBalance(String(a.csv ?? '')));
  if (!adjust && !always) return;
  const p = b.programId ? await requireProgram(ownerUid, b.programId) : b.storeId ? await programForStore(ownerUid, b.storeId, true) : null;
  if (!p) return; // runAction vrátí srozumitelnou chybu
  if (adjust && !b.pin && (await adjustFits(p.id, Number(a.delta), (p.published ?? p.draft).adjustPinLimit))) return;
  // PIN musí patřit prodejně tohoto programu, ne libovolné jiné.
  await requireManager(ownerUid, b.storeId && p.storeIds.includes(b.storeId) ? b.storeId : p.storeIds[0], b.pin, { strict: true });
}

/** POST /api/loyalty/admin – {action, storeId | programId, ownerUid?, args}. Majitel nebo oprávněný zaměstnanec. */
export async function POST(request: Request) {
  try {
    const actorUid = await requireUser(request);
    rateLimitLocal(`admin:${actorUid}`, 240, 60);
    const b = schema.parse(await request.json().catch(() => null));
    let ownerUid = actorUid;
    if (b.storeId) {
      const access = await resolveStoreAccess(actorUid, b.storeId, b.ownerUid, { requireAll: ['loyaltyManage'] });
      ownerUid = access.ownerUid;
      // Account-wide lists and multi-store programs exceed a single store grant.
      if (!access.isOwner) {
        const program = await programForStore(ownerUid, b.storeId, true);
        if (!program || program.storeIds.length !== 1 || program.storeIds[0] !== b.storeId ||
            (b.programId && b.programId !== program.id) ||
            ['program.list', 'program.create', 'program.stores'].includes(b.action)) {
          throw new HttpError(403, 'owner_required', 'Sdílené programy spravuje majitel.');
        }
        b.programId = program.id;
      }
    } else {
      await requirePlan(actorUid);
    }
    await guard(ownerUid, b);
    const r = await runAction(b.action, b.args, { uid: ownerUid, actor: { uid: actorUid, source: 'admin' }, storeId: b.storeId, programId: b.programId });
    dispatch(r.events);
    if (b.action === 'campaign.send' && r.program) {
      const c = (r.result as { campaign: { id: string; status: string } }).campaign;
      const pid = r.program.id;
      const origin = originOf(request);
      if (c.status === 'sending') after(async () => { if (!(await runCampaign(pid, c.id, Date.now() + 45_000))) continueQueue(origin); });
    }
    return reply(r.result as object);
  } catch (e) {
    return loyaltyError(e, 'admin');
  }
}
