import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { AccountScreen, LoginGate } from '@/components/loyalty/web/screens';
import { account, ctx, me, PRIVATE } from '@/lib/loyalty/server/page';

export const metadata = { title: 'Účet', ...PRIVATE };

export default async function AccountPage() {
  const [{ base, lang }, user] = await Promise.all([ctx(), me()]);
  return <Frame><Top base={base} lang={lang} signedIn={!!user} />{user ? <AccountScreen me={await account(user)} /> : <LoginGate next="/ucet" />}<Foot base={base} lang={lang} /></Frame>;
}
