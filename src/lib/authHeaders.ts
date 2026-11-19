import { auth } from '@/lib/firebase';

/** `Authorization: Bearer <Firebase ID token>` pro volání vlastních API rout. */
export async function authHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Přihlaste se znovu.');
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}
