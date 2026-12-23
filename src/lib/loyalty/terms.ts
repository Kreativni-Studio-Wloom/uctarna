import type { ProgramConfig } from './config';
import { activeRewards, describeAuto, describeEffect, hasSlots } from './engine';
import type { Lang } from './present';
import { formatBalance } from './units';

/*
 * Podmínky programu a zásady ochrany údajů pro zákazníky obchodu. Skládají se z nastavení programu,
 * takže nikdy neslibují něco jiného, než pokladna skutečně počítá. Podnik může doplnit vlastní odstavce
 * nebo podmínky nahradit celé.
 */

export interface LegalSection { h: string; p: string[]; li?: string[] }

const op = (c: ProgramConfig) => {
  const o = c.terms.operator;
  return { name: o.name || c.name, ico: o.ico, address: o.address || c.design.contact.address, email: o.email || c.design.contact.email };
};
const who = (c: ProgramConfig, lang: Lang) => { const o = op(c); return [o.name, o.ico ? `${lang === 'cs' ? 'IČO' : 'company ID'} ${o.ico}` : '', o.address, o.email].filter(Boolean).join(', '); };

export function programTerms(c: ProgramConfig, o: { slug: string }, lang: Lang = 'cs'): LegalSection[] {
  if (c.terms.custom.trim()) return [{ h: '', p: c.terms.custom.trim().split(/\n{2,}/) }];
  const cs = lang === 'cs';
  const n = (v: number) => v.toLocaleString(cs ? 'cs-CZ' : 'en-GB');
  const v = (x: number) => formatBalance(x, c.mode, lang);
  const what = c.mode === 'points' ? (cs ? 'body' : 'points') : cs ? 'razítka' : 'stamps';
  const min = c.mode === 'points' ? c.points.minPurchase : c.stamps.minPurchase;
  const rules = describeAuto(c, lang).map(({ name, text, rule: r }) => `${name === text ? '' : `${name}: `}${text}${r.validTo ? (cs ? ` (do ${r.validTo.split('-').reverse().map(Number).join('. ')})` : ` (until ${r.validTo})`) : ''}`);
  const rewards = activeRewards(c).map((r) => `${r.name}: ${v(r.cost)}, ${describeEffect(r.effect, lang)}`);
  const extra = c.terms.extra.trim();
  const out: LegalSection[] = cs
    ? [
        { h: '1. Kdo program provozuje', p: [`Věrnostní program „${c.name}“ provozuje ${who(c, lang)} (dále „obchod“). Technicky ho zajišťuje pokladní systém Účtárna. Členství je bezplatné a dobrovolné.`] },
        { h: '2. Členství a karta', p: ['Členem se může stát každý starší 15 let, mladší se souhlasem zákonného zástupce. Členství vzniká založením karty a souhlasem s těmito podmínkami.', 'Karta platí jen u tohoto obchodu, je určená pro osobní potřebu a nejde převést na jiného. Kartu je potřeba ukázat před zaplacením.', c.lateAttachHours ? `Zapomenutou kartu může obchod připsat k dokladu dodatečně, nejpozději do ${n(c.lateAttachHours)} hodin od zaplacení.` : 'Nákup bez předložené karty nejde připsat zpětně.'] },
        { h: `3. Jak se sbírají ${what}`, p: [
          c.mode === 'points' ? `Za každých ${n(c.points.perCzk)} Kč z ceny po slevách dostanete 1 bod, zaokrouhluje se dolů.` : c.stamps.per === 'item' ? `Za každý kus ${c.stamps.productIds.length || c.stamps.categories.length ? 'vybraného ' : ''}zboží dostanete 1 razítko.` : 'Za každý nákup dostanete 1 razítko.',
          min ? `Počítají se nákupy od ${n(min)} Kč.` : '', c.tiers.some((t) => t.multiplier > 1) ? `Vyšší úroveň body násobí: ${c.tiers.filter((t) => t.multiplier > 1).map((t) => `${t.name} od ${v(t.threshold)} × ${n(t.multiplier)}`).join(', ')}.` : '',
          c.excluded.productIds.length || c.excluded.categories.length ? `Nepočítá se zboží, které je z programu vyloučené${c.excluded.categories.length ? ` (${c.excluded.categories.join(', ')})` : ''}. Aktuální seznam sdělí obsluha.` : '',
          c.welcome.amount ? `Na uvítanou dostanete ${v(c.welcome.amount)} po ověření e-mailu${c.welcome.when === 'first_purchase' ? ' a prvním nákupu' : ''}.` : '', c.birthday.enabled ? `K narozeninám dostanete ${v(c.birthday.bonus)}, pokud datum narození vyplníte.` : '', c.referral.enabled ? `Když doporučíte nového člena, dostanete po jeho prvním nákupu oba ${v(c.referral.bonus)}.` : '',
        ].filter(Boolean) },
        { h: '4. Slevy a odměny', p: [rules.length || rewards.length ? 'Automatické slevy se odečtou na pokladně samy, odměnu si vyberete u obsluhy:' : 'Aktuální slevy a odměny najdete na stránce programu.', ...(rules.length && rewards.length ? [c.combineWithRewards ? 'Automatickou slevu a odměnu jde uplatnit na jednom dokladu.' : 'Automatickou slevu a odměnu nejde uplatnit na jednom dokladu.'] : []), hasSlots(c) ? `Karta má ${n(c.stamps.goal)} políček. Slevu z políčka odečte pokladna při nákupu, kterým se políčko zaplní${c.stamps.per === 'item' ? ', a to na jeden kus zboží, od nejlevnějšího' : ''}. Po posledním políčku začne nová karta.` : '', rules.length > 1 ? { best: 'Když platí víc automatických slev najednou, použije se ta nejvýhodnější.', priority: 'Když platí víc automatických slev najednou, použije se jen jedna podle pořadí, které určil obchod.', all: 'Když platí víc automatických slev najednou, sčítají se, nejvýše do ceny nákupu.' }[c.combine] : '', 'Odměnu jde uplatnit jen u zboží, které má obchod v nabídce. Nejde ji vyměnit za peníze.'].filter(Boolean), li: [...rules, ...rewards] },
        { h: `5. Platnost a povaha`, p: [c.expiryMonths ? `${c.mode === 'points' ? 'Body' : 'Razítka'} platí ${n(c.expiryMonths)} měsíců od připsání, potom propadnou. Na větší propadnutí předem upozorníme e-mailem.` : `${c.mode === 'points' ? 'Body' : 'Razítka'} po dobu trvání programu nepropadají.`, `${c.mode === 'points' ? 'Body' : 'Razítka'} nejsou peníze ani poukaz. Nejde je vyplatit, prodat ani převést, slouží jen k získání slevy nebo odměny.`] },
        { h: '6. Vrácení zboží a chyby', p: [`Při zrušení nebo vrácení nákupu se odečtou připsané ${what} a vrátí uplatněná odměna. Vaše práva z vadného plnění ani případné právo odstoupit od smlouvy tím nejsou dotčena.`, 'Chybu v připsání nahlaste obchodu, nejlépe s účtenkou. Obchod ji ověří a opraví.', 'Kartu může obchod zablokovat, když je důvodné podezření na zneužití (například cizí nebo smyšlené nákupy). Důvod vám sdělí a můžete se vyjádřit.'] },
        { h: '7. Změny a konec programu', p: ['Pravidla může obchod změnit z vážného důvodu, například při změně nákladů, sortimentu nebo zákona. Podstatnou změnu v neprospěch členů oznámí předem na kartě nebo e-mailem a nechá přiměřený čas využít nasbírané výhody.', 'Program může ukončit po oznámení nejméně 30 dní předem; do konce této doby jde odměny vybrat.', 'Členství můžete kdykoli zrušit v sekci Účet. Nevybrané výhody tím zaniknou.'] },
        { h: '8. Spory a účet Účtárny', p: ['Dotazy a reklamace vyřizuje obchod na kontaktu výše. Spotřebitelský spor jde řešit mimosoudně u České obchodní inspekce (coi.gov.cz/informace-o-adr). Platí české právo; ochrana podle práva země, kde žijete, vám zůstává.', 'Společný účet, ve kterém máte karty víc obchodů, provozuje Účtárna podle vlastních podmínek (uctarna.eu/vernostni-karty-ucet).'] },
      ]
    : [
        { h: '1. Who runs the programme', p: [`The “${c.name}” loyalty programme is run by ${who(c, lang)} (the “shop”). It uses the Účtárna point of sale. Membership is free and voluntary. This is a translation; the Czech version prevails.`] },
        { h: '2. Membership and card', p: ['Anyone over 15 may join; younger people need a guardian’s consent. Membership starts when you create a card and agree to these terms.', 'The card is valid at this shop only, is for personal use and cannot be transferred. Show it before you pay.', c.lateAttachHours ? `If you forget your card, the shop may add the purchase within ${n(c.lateAttachHours)} hours of payment.` : 'Purchases without the card cannot be added later.'] },
        { h: `3. Collecting ${what}`, p: [c.mode === 'points' ? `You get 1 point for every ${n(c.points.perCzk)} CZK of the price after discounts, rounded down.` : c.stamps.per === 'item' ? `You get 1 stamp for each ${c.stamps.productIds.length || c.stamps.categories.length ? 'selected ' : ''}item.` : 'You get 1 stamp for each purchase.', min ? `Purchases from ${n(min)} CZK count.` : '', c.excluded.productIds.length || c.excluded.categories.length ? 'Some goods are excluded; ask the staff for the current list.' : '', c.welcome.amount ? `You get ${v(c.welcome.amount)} after confirming your e-mail${c.welcome.when === 'first_purchase' ? ' and your first purchase' : ''}.` : '', c.birthday.enabled ? `You get ${v(c.birthday.bonus)} for your birthday if you enter your date of birth.` : '', c.referral.enabled ? `If you refer a new member, you both get ${v(c.referral.bonus)} after their first purchase.` : ''].filter(Boolean) },
        { h: '4. Discounts and rewards', p: ['Automatic discounts apply at the till; ask the staff for a reward. Rewards depend on what the shop has available and cannot be exchanged for money.', hasSlots(c) ? `The card has ${n(c.stamps.goal)} spaces. A discount applies to the purchase that fills its space${c.stamps.per === 'item' ? ', on one item starting with the cheapest' : ''}. A new card starts after the last space.` : '', rules.length && rewards.length ? (c.combineWithRewards ? 'An automatic discount and a reward can be used on one receipt.' : 'An automatic discount and a reward cannot be used on one receipt.') : ''].filter(Boolean), li: [...rules, ...rewards] },
        { h: '5. Validity', p: [c.expiryMonths ? `They are valid for ${n(c.expiryMonths)} months and then expire.` : 'They do not expire while the programme runs.', 'They are not money or a voucher and cannot be paid out, sold or transferred.'] },
        { h: '6. Refunds and mistakes', p: [`If a purchase is cancelled or refunded, the ${what} are deducted and any reward used is returned. Your statutory rights are not affected.`, 'Report mistakes to the shop, ideally with your receipt. The shop may block a card on reasonable suspicion of misuse and will tell you why.'] },
        { h: '7. Changes and end', p: ['The shop may change the rules for a serious reason and will announce any significant change to members’ disadvantage in advance.', 'It may end the programme with at least 30 days’ notice, during which rewards can be redeemed. You can cancel your membership at any time in Account.'] },
        { h: '8. Disputes and your account', p: ['The shop handles questions and complaints. Consumer disputes can be resolved out of court by the Czech Trade Inspection Authority (coi.gov.cz). Czech law applies; the protection of the law where you live remains.', 'The shared account that holds your cards is run by Účtárna under its own terms (uctarna.eu/vernostni-karty-ucet).'] },
      ];
  if (extra) out.push({ h: cs ? '9. Další ujednání obchodu' : '9. Additional terms', p: extra.split(/\n{2,}/) });
  return out;
}

export function programPrivacy(c: ProgramConfig, lang: Lang = 'cs'): LegalSection[] {
  const cs = lang === 'cs';
  const email = op(c).email;
  const extra = c.terms.privacyExtra.trim();
  const out: LegalSection[] = cs
    ? [
        { h: '1. Kdo za údaje odpovídá', p: [`Správcem údajů o vašem členství je ${who(c, lang)} (dále „obchod“). Technicky je zpracovává Účtárna (Adam Grigar, IČO 23007966) jako zpracovatel.`, 'Přihlášení a společný účet s kartami více obchodů spravuje Účtárna samostatně: uctarna.eu/vernostni-karty-ucet. Obchod vidí jen kartu, kterou máte u něj.'] },
        { h: '2. Co a proč zpracováváme', p: [], li: [
          'Vedení karty, připisování výhod a historie: jméno, e-mail nebo telefon, číslo karty, nákupy s kartou (datum, prodejna, částka, slevy), stav a úroveň. Základem je plnění smlouvy o členství.',
          c.birthday.enabled ? 'Narozeninová výhoda: datum narození, jen když ho vyplníte. Základem je plnění smlouvy o členství.' : '',
          'Provozní zprávy o kartě (odměna, propadnutí, změna podmínek). Základem je plnění smlouvy o členství.',
          'Novinky a nabídky e-mailem a jako upozornění: jen s vaším souhlasem. Kdykoli ho odvoláte v Účtu nebo odkazem v každé zprávě, na členství to nemá vliv.',
          'Ochrana před zneužitím, statistiky programu a doložení souhlasů: oprávněný zájem obchodu.',
          'Doklady o nákupech: zákonné povinnosti obchodu v účetnictví a daních.',
        ].filter(Boolean) },
        { h: '3. Úrovně a výběr nabídek', p: [`Podle nákupů počítáme body, úroveň a postup k odměně. Pokud jste souhlasili s nabídkami, obchod je může poslat jen některým členům, například těm, kdo dlouho nebyli, nebo jsou blízko odměny. Na základě toho nevzniká žádné rozhodnutí s právními účinky.`] },
        { h: '4. Jak dlouho', p: [`Po dobu členství. Kartu bez nákupu po ${c.retentionMonths} měsících po předchozím upozornění smažeme. Po smazání zůstanou obchodu jen částky bez vazby na vás. Doklady o souhlasu uchováváme po dobu členství a 5 let po jeho konci, účetní doklady po dobu danou zákonem.`] },
        { h: '5. Kdo údaje dostane', p: ['Účtárna a její poskytovatelé: Google Cloud (databáze v EU), Vercel (provoz webu, Frankfurt), Seznam.cz (e-maily) a výrobce vašeho prohlížeče, když si zapnete upozornění. Pokud mají přístup z USA, chrání údaje rámec EU-US Data Privacy Framework nebo standardní smluvní doložky. Údaje se neprodávají.', 'Obchod může při správě programu použít AI asistenta. Do něj jdou jen údaje nutné pro daný úkol.'] },
        { h: '6. Vaše práva', p: [`Máte právo na přístup, opravu, výmaz, omezení, přenositelnost a odvolání souhlasu. Většinu vyřídíte hned v sekci Účet.${email ? ` Jinak napište na ${email}.` : ''}`, 'Proti zpracování z oprávněného zájmu můžete kdykoli vznést námitku. Stížnost podáte u Úřadu pro ochranu osobních údajů (uoou.gov.cz).', 'Jméno a kontakt jsou potřeba k vydání karty, ostatní je dobrovolné.'] },
      ]
    : [
        { h: '1. Who is responsible', p: [`The controller of your membership data is ${who(c, lang)} (the “shop”). Účtárna (Adam Grigar, company ID 23007966) processes it on the shop’s behalf. This is a translation; the Czech version prevails.`, 'Signing in and the shared account with cards from several shops are run separately by Účtárna: uctarna.eu/vernostni-karty-ucet. The shop sees only the card you have there.'] },
        { h: '2. What we process and why', p: [], li: ['Running your card and history: name, e-mail or phone, card number, purchases made with the card, balance and level. Legal basis: membership contract.', c.birthday.enabled ? 'Birthday benefit: date of birth, only if you enter it. Legal basis: membership contract.' : '', 'Service messages about your card. Legal basis: membership contract.', 'News and offers by e-mail and notification: only with your consent, which you can withdraw at any time in Account or in each message.', 'Preventing misuse, programme statistics and proof of consent: the shop’s legitimate interest.', 'Purchase records: the shop’s accounting and tax obligations.'].filter(Boolean) },
        { h: '3. Levels and offers', p: ['We calculate points, level and progress from your purchases. If you agreed to offers, the shop may send them only to some members, for example those close to a reward. No decision with legal effect is made this way.'] },
        { h: '4. How long', p: [`For the duration of membership. A card unused for ${c.retentionMonths} months is deleted after a warning. The shop then keeps only amounts not linked to you. Proof of consent is kept during membership and for 5 years after it ends.`] },
        { h: '5. Who receives the data', p: ['Účtárna and its providers: Google Cloud (database in the EU), Vercel (web hosting, Frankfurt), Seznam.cz (e-mail) and your browser vendor if you turn on notifications. Access from the USA is covered by the EU-US Data Privacy Framework or standard contractual clauses. Data is never sold.', 'The shop may use an AI assistant to manage the programme; it receives only the data needed for the task.'] },
        { h: '6. Your rights', p: [`You may access, correct, delete, restrict or port your data and withdraw consent, mostly directly in Account.${email ? ` Or write to ${email}.` : ''}`, 'You may object to processing based on legitimate interest at any time, and complain to the Czech data protection authority (uoou.gov.cz).'] },
      ];
  if (extra) out.push({ h: cs ? '7. Další informace obchodu' : '7. More from the shop', p: extra.split(/\n{2,}/) });
  return out;
}
