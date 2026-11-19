import { INACTIVITY_WARNING_DAYS, RETENTION_YEARS } from '@/lib/legal';

/* Rozhodování retence neaktivních účtů (čisté funkce, testované v tests/legal.test.ts). */

const DAY = 24 * 60 * 60 * 1000;

export function yearsBefore(now: Date, years = RETENTION_YEARS): Date {
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d;
}

export function addYears(date: Date, years = RETENTION_YEARS): Date {
  const d = new Date(date);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d;
}

/** Poslední aktivita z metadat Firebase Auth (přihlášení nebo obnova tokenu). */
export function lastActivity(meta: { creationTime?: string | null; lastSignInTime?: string | null; lastRefreshTime?: string | null }): Date {
  const times = [meta.creationTime, meta.lastSignInTime, meta.lastRefreshTime]
    .map((t) => (t ? Date.parse(t) : NaN))
    .filter((t) => Number.isFinite(t));
  return new Date(times.length ? Math.max(...times) : 0);
}

export type RetentionAction =
  | { kind: 'none' }
  | { kind: 'clear_warning' }
  | { kind: 'warn'; deleteAfter: Date }
  | { kind: 'wait'; deleteAfter: Date }
  | { kind: 'delete' };

/**
 * @param warning dřívější upozornění (pokud bylo odesláno)
 * Účet se smaže nejdřív `INACTIVITY_WARNING_DAYS` po upozornění a ne dřív, než uplyne 5 let od poslední aktivity.
 */
export function decideRetention(
  now: Date,
  lastActive: Date,
  warning: { warnedAt: Date; deleteAfter: Date } | null
): RetentionAction {
  const inactiveUntil = addYears(lastActive);
  const warnFrom = new Date(inactiveUntil.getTime() - INACTIVITY_WARNING_DAYS * DAY);

  if (warning && lastActive > warning.warnedAt) return { kind: 'clear_warning' };
  if (warning) return now >= warning.deleteAfter ? { kind: 'delete' } : { kind: 'wait', deleteAfter: warning.deleteAfter };
  if (now < warnFrom) return { kind: 'none' };
  const deleteAfter = new Date(Math.max(inactiveUntil.getTime(), now.getTime() + INACTIVITY_WARNING_DAYS * DAY));
  return { kind: 'warn', deleteAfter };
}
