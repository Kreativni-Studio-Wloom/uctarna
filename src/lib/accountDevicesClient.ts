import type { User } from 'firebase/auth';
import { auth } from '@/lib/firebase';

// Náhodný identifikátor profilu prohlížeče, bez oprávnění k účtu.
let memory: string | undefined;
function browserId() {
  if (memory) return memory;
  const key = 'uctarna_device_v1';
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved?.expires > Date.now() && typeof saved.id === 'string' && /^[a-f0-9-]{36}$/i.test(saved.id))
      memory = saved.id;
  } catch {
    /* soukromé okno */
  }
  memory ??= crypto.randomUUID();
  try {
    localStorage.setItem(key, JSON.stringify({ id: memory, expires: Date.now() + 90 * 86400000 }));
  } catch {
    /* jen v paměti */
  }
  return memory;
}

export type DeviceLogin = { label: string; signedIn: number; current: boolean };
export async function deviceAction(user: User, action: 'record' | 'list' | 'revoke') {
  const token = await user.getIdToken();
  if (user !== auth.currentUser) throw new Error('Účet se změnil.');
  const response = await fetch('/api/account/devices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(action === 'revoke' ? { action } : { action, device: browserId() }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('Nedostupná služba.');
  return (await response.json()) as { items?: DeviceLogin[] };
}
