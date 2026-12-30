import 'server-only';
import { securityEmail } from './legalEmails';
import { sendServiceEmail } from './mailer';

/** Nezvrací již dokončenou operaci, ani když poskytovatel pošty neodpoví. */
export async function securityNotice(to: string, message: string) {
  try {
    await sendServiceEmail({ to, ...securityEmail(message) });
    return true;
  } catch {
    console.error('security_notice_delivery_failed');
    return false;
  }
}
