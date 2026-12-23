import { z } from 'zod';
import { reply, requireUser } from '@/lib/eet/http';
import { ID_RE } from '@/lib/eet/db';
import { runAction } from '@/lib/loyalty/server/actions';
import { rateLimitLocal } from '@/lib/loyalty/server/core';
import { dispatch, loyaltyError, originOf } from '@/lib/loyalty/server/http';
import { runCampaign } from '@/lib/loyalty/server/campaigns';
import { continueQueue } from '@/lib/loyalty/server/cron';
import { after } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const schema = z.object({ action: z.string().max(60), storeId: z.string().regex(ID_RE).optional(), programId: z.string().regex(ID_RE).optional(), args: z.unknown().optional() });

/** POST /api/loyalty/admin – {action, storeId | programId, args}. Jen přihlášený majitel. */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    rateLimitLocal(`admin:${uid}`, 240, 60);
    const b = schema.parse(await request.json().catch(() => null));
    const r = await runAction(b.action, b.args, { uid, actor: { uid, source: 'admin' }, storeId: b.storeId, programId: b.programId });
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
