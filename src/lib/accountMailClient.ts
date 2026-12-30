import { authHeaders } from './authHeaders';

async function request(action: 'reset' | 'change', email: string) {
  const headers = action === 'change' ? await authHeaders() : {};
  const result = await fetch('/api/account/mail', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, email }),
  });
  if (!result.ok) {
    const code =
      result.status === 429
        ? 'auth/too-many-requests'
        : result.status === 400
          ? 'auth/invalid-email'
          : 'auth/network-request-failed';
    throw Object.assign(new Error('Žádost se nepodařilo odeslat.'), { code });
  }
}

export const requestReset = (email: string) => request('reset', email);
export const requestEmailChange = (email: string) => request('change', email);
