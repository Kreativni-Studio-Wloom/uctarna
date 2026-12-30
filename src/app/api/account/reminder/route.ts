import { after } from 'next/server';
import { z } from 'zod';
import { parseJson, reply } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { clientIp, rateLimit } from '@/lib/loyalty/server/core';
import { requestReminder } from '@/lib/server/trialReminder';

const input = z.object({ email: z.string().trim().email().max(254), consent: z.literal(true) });

export async function POST(request: Request) {
  try {
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({}, 415);
    const { email } = await parseJson(request, input);
    await rateLimit('reminder-ip:' + clientIp(request), 12, 3600);
    await rateLimit('reminder:' + email.toLowerCase(), 3, 86400);
    after(async () => {
      try { await requestReminder(email); }
      catch { console.error('reminder_confirmation_failed'); }
    });
    return reply({ accepted: true }, 202);
  } catch (error) {
    return reply({}, error instanceof HttpError ? error.status : error instanceof z.ZodError ? 400 : 503);
  }
}
