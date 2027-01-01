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

export function switchKeyError(current: string | undefined, target: string, keyEmail?: string) {
  const selected = target.trim().toLowerCase();
  const actual = keyEmail?.trim().toLowerCase();
  if (!actual || (selected && selected !== actual)) {
    return 'Klíč neodpovídá zadanému e-mailu. Vyberte jiný klíč nebo použijte heslo.';
  }
  if (actual === current?.trim().toLowerCase()) {
    return 'Tento účet už používáte. Vyberte jiný klíč.';
  }
  return null;
}

// Pokud zápis selže, další úprava musí vycházet z posledního seznamu v této kartě.
let memory: SwitchableAccount[] | undefined;

export function loadStoredSessions(fromStorageEvent = false): SwitchableAccount[] {
  if (fromStorageEvent) memory = undefined;
  if (memory) return memory.slice();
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
    memory = undefined;
  } catch {
    memory = safe;
  }
  return safe;
}
