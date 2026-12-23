import { reply, verifyCronSecret } from '@/lib/eet/http';
import { continueQueue, runDaily, sweepCampaigns } from '@/lib/loyalty/server/cron';
import { loyaltyError, originOf } from '@/lib/loyalty/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'fra1';
export const maxDuration = 60;

/** Denní údržba (Vercel Cron) a pokračování rozesílek (?job=queue). */
export async function GET(request: Request) {
  try {
    verifyCronSecret(request);
    if (new URL(request.url).searchParams.get('job') === 'queue') {
      const more = await sweepCampaigns(Date.now() + 48_000);
      if (more) continueQueue(originOf(request));
      return reply({ more });
    }
    const r = await runDaily();
    if (r.more) continueQueue(originOf(request));
    return reply(r);
  } catch (e) {
    return loyaltyError(e, 'cron');
  }
}
