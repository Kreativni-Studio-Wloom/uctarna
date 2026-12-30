import { verifyCronSecret, reply, errorReply } from '@/lib/eet/http';
import { runReminders } from '@/lib/server/trialReminder';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    verifyCronSecret(request);
    const result = await runReminders();
    return reply(result, result.errors ? 503 : 200);
  } catch (error) {
    return errorReply(error, 'account/reminder/cron');
  }
}
