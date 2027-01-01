import 'server-only';
import { checkEetSettings, eetSettingsToForm, toDateLoose } from '@/lib/eetUi';
import { resolveEetSettings } from '@/lib/eet/flags';
import { checkCertificate } from '@/lib/eet/certificate';
import { getStoreCredentials } from '@/lib/eet/credentials';
import { HttpError, type Db } from '@/lib/eet/db';
import type { StoreEetSettings } from '@/types';
import { connectLive } from './guestConnect';

export const CHECKOUT_TTL_SEC = 35 * 60;

// Only the owner/staff settings endpoint may expose the detailed reason.
export function guestEetProblem(eet?: StoreEetSettings, now = new Date()): string | null {
  if (!eet?.enabled) return null;
  const form = eetSettingsToForm(eet);
  if (form.environment !== (connectLive() ? 'production' : 'playground')) {
    return connectLive()
      ? 'Pro skutečné QR platby nastavte v Nastavení → EET prostředí Produkce a produkční certifikát. Playground slouží jen ke zkouškám.'
      : 'Testovací QR platby lze použít pouze s testovacím prostředím EET Playground.';
  }
  const cert = eet.certificate;
  const problem = checkEetSettings(form, cert, now).blockers[0];
  if (problem) return 'Zkontrolujte Nastavení → EET. ' + problem;
  const start = toDateLoose(cert?.validFrom);
  const end = toDateLoose(cert?.validTo);
  if (!start || !end || start > now || end.getTime() <= now.getTime() + CHECKOUT_TTL_SEC * 1000)
    return 'Certifikát musí platit po celou dobu platby. Zkontrolujte ho v Nastavení → EET.';
  return null;
}

// Verify the private certificate before redirecting the customer. Persist only
// the fiscal settings, never the certificate or credentials, with the lock.
export async function checkoutEet(
  db: Db,
  owner: string,
  storeId: string,
  eet: StoreEetSettings | undefined,
  now: Date,
) {
  if (!eet?.enabled) return null;
  const blocked = new HttpError(
    409,
    'qr_eet_unavailable',
    'Online platba teď není dostupná. Obraťte se na obsluhu.',
  );
  if (guestEetProblem(eet, now)) throw blocked;
  const settings = resolveEetSettings(eet);
  const creds = await getStoreCredentials(db, owner, storeId).catch(() => null);
  if (
    !creds ||
    checkCertificate({ creds, eic: settings.eic, environment: settings.environment, now }).problems.length ||
    creds.notAfter.getTime() <= now.getTime() + CHECKOUT_TTL_SEC * 1000
  )
    throw blocked;
  return settings;
}
