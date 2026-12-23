import { Frame, Foot, Top } from '@/components/loyalty/web/Frame';
import { LoginGate, MyCards } from '@/components/loyalty/web/screens';
import { account, ctx, me, PRIVATE } from '@/lib/loyalty/server/page';

export const metadata = { title: 'Moje karty', ...PRIVATE };

export default async function MyCardsPage() {
  const [{ base, lang }, user] = await Promise.all([ctx(), me()]);
  return <Frame><Top base={base} lang={lang} signedIn={!!user} />{user ? <MyCards me={await account(user)} /> : <LoginGate next="/moje-karty" />}<Foot base={base} lang={lang} /></Frame>;
}
