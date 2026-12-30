import { verifyCronSecret, reply } from '@/lib/eet/http';
import { sandboxConfigured } from '@/lib/server/stripe';
import { getSmtpConfig } from '@/lib/smtp-config';
import nodemailer from 'nodemailer';

export const runtime = 'nodejs';
export const preferredRegion = 'fra1';

// Authenticated sandbox diagnostics. Never send a message or include provider output.
export async function POST(request: Request) {
  try {
    verifyCronSecret(request);
    if (!sandboxConfigured()) return reply({}, 404);
  } catch {
    return reply({}, 404);
  }
  try {
    const { host, port, user, pass } = getSmtpConfig();
    const transport = nodemailer.createTransport({
      host, port, secure: true, auth: { user, pass },
      connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000,
    });
    try {
      await transport.verify();
      return reply({ smtp: 'ready' });
    } finally { transport.close(); }
  } catch (e) {
    const err = e as { responseCode?: number; code?: string };
    return reply({ smtp: 'unavailable', status: err.responseCode ?? null,
      authentication: err.code === 'EAUTH' }, 503);
  }
}
