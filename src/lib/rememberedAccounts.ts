export const ACCOUNT_KEY = 'uctarna_account_emails_v2';
export const LEGACY_KEY = 'uctarna_account_sessions_v1';

export interface SwitchableAccount {
  email: string;
  displayName: string | null;
  lastUsedAt: number;
}

// Výslovný seznam povolených polí platí při načtení i před zápisem.
function clean(accounts: SwitchableAccount[]) {
  return accounts
    .filter((a) => typeof a?.email === 'string' && a.email.trim())
    .map((a) => ({
      email: a.email.trim().toLowerCase(),
      displayName: typeof a.displayName === 'string' ? a.displayName : null,
      lastUsedAt: Number.isFinite(a.lastUsedAt) ? a.lastUsedAt : 0,
    }))
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .filter((a, i, all) => all.findIndex((b) => b.email === a.email) === i)
    .slice(0, 10);
}

export function loadStoredSessions(): SwitchableAccount[] {
  try {
    localStorage.removeItem(LEGACY_KEY);
    const parsed = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? '[]');
    return Array.isArray(parsed) ? clean(parsed) : [];
  } catch {
    return [];
  }
}

export function saveAccounts(accounts: SwitchableAccount[]) {
  const safe = clean(accounts);
  try {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(safe));
  } catch {
    // Při blokovaném úložišti zůstane seznam jen v paměti.
  }
  return safe;
}
