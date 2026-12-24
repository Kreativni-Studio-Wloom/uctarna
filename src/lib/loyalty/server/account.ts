import 'server-only';
import type { Lang } from '../present';
import { getCard } from './cards';
import { listPasskeys, type CustomerDoc } from './customers';
import { getProgram } from './programs';
import { customerCard, publicProgram } from './view';

/** Účet pro zákazníka: karty všech obchodů, passkeys a souhlasy. */
export async function account(c: CustomerDoc, lang: Lang = c.lang) {
  const [cards, passkeys] = await Promise.all([
    Promise.all(Object.entries(c.cards).map(async ([pid, cardId]) => {
      const [p, card] = await Promise.all([getProgram(pid), getCard(pid, cardId)]);
      return p?.slug && card && card.status !== 'deleted' ? { card: customerCard(p, card), program: publicProgram(p, undefined, lang) } : null;
    })),
    listPasskeys(c.id),
  ]);
  return { id: c.id, name: c.name, email: c.email, emailVerified: c.emailVerified, pendingEmail: c.pendingEmail, phone: c.phone, birthday: c.birthday, birthdayLocked: !!c.birthday || !!c.birthdayLocked, lang: c.lang, passkeys, cards: cards.filter((x): x is NonNullable<typeof x> => !!x) };
}
export type Account = Awaited<ReturnType<typeof account>>;
