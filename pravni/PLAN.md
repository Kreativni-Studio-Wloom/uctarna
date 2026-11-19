# Implementační plán – právní dokumenty Účtárny

Stav legislativy k 19. 11. 2026. Podklady: [FAKTA.md](FAKTA.md).

> **Stav realizace (19. 11. 2026, větev `pravni-dokumenty`, necommitnuto):** fáze 0–4 hotové
> kromě 0.4 (hesla v localStorage – jen zmírněno volitelným checkboxem), 2.4 (offline právní stránky),
> 3.6 (automatické mazání jmen zákazníků – lhůta nerozhodnuta) a `ZAZNAMY-CINNOSTI.md`.
> Lhůty retence jsou podle rozhodnutí provozovatele **5 let** (ne 24/12 měsíců jako v návrhu níže),
> stránka identifikace je `/provozovatel` (ne `/kontakt`), souhlas se ukládá do `legalConsents/{uid}`
> (ne do `users/{uid}`). Podrobnosti: [ZPRAVA.md](ZPRAVA.md), kontrola: [KONTROLA.md](KONTROLA.md).

## 1. Klasifikace

**Účtárna = B2B SaaS zdarma (s výhledem na placení) + AI funkce + zpracovatel osobních údajů pro uživatele.**

| Typ | Platí? | Proč |
|---|---|---|
| SaaS (účet, data uživatele) | ano | registrace, dashboard, prodejny |
| B2B | ano | jen podnikatelé (rozhodnutí provozovatele) → registrace musí IČO vyžadovat |
| AI | ano | AI asistent na Claude |
| Zpracovatel (DPA, čl. 28 GDPR) | ano | uživatelé ukládají OÚ třetích osob: jména zákazníků, e-maily příjemců uzávěrek, údaje ze SumUp |
| Předplatné (P) | zatím ne | připravit modul, zapnout až se zpoplatněním |
| B2C / e-shop | ne | → **odpadá** poučení o odstoupení, formulář, tlačítko „Odstoupit od smlouvy“ (§1830a), reklamační řád, ADR/ČOI |
| Přístupnost (zák. 424/2023) | ne | služby jen pro podnikatele a mikropodnik |
| Cookie lišta | ne | jen technicky nezbytné úložiště (viz FAKTA §4); stačí informace v zásadách. **Lišta bude nutná, jakmile se přidá GA4/Firebase Analytics, Hotjar apod.** |

## 2. Fáze 0 – Bezpečnost (blokuje vše ostatní)

Zásady OÚ i DPA slibují „přiměřená technická opatření“ (čl. 28 a 32 GDPR). S dnešním kódem by
to nebyla pravda a únik by byl hlášený incident (72 h na ÚOOÚ). Opravit nejdřív:

| # | Úkol | Soubory |
|---|---|---|
| 0.1 | Společný helper `requireUser(req)`: ověřit Firebase ID token (`Authorization: Bearer`) a `uid` brát z tokenu, nikdy z těla/URL. Využít existující vzor `src/lib/eet/http.ts` | nový `src/lib/apiAuth.ts` |
| 0.2 | Napojit helper na `/api/chat`, `/api/chats`, `/api/chats/[chatId]`, klient posílá token | `src/app/api/chat*`, `src/components/pos/AICopilotView.tsx`, `ChatSidebar.tsx` |
| 0.3 | `/api/send-email`: vyžadovat přihlášení + omezit rate limit; příjemce jen z nastavení prodejny | `src/app/api/send-email/route.ts`, `ReportsView.tsx` |
| 0.4 | Přestat ukládat hesla do localStorage – přepínání účtů přes víc instancí Firebase Auth / opětovné přihlášení; při startu staré záznamy smazat | `src/contexts/AuthContext.tsx`, `UserMenu.tsx` |
| 0.5 | Ladicí stránky a endpointy v produkci vypnout (404 mimo `NODE_ENV=development`) | `src/app/debug*`, `src/app/sumup-data`, `src/app/api/*debug*` |
| 0.6 | SMTP: `rejectUnauthorized: true` | `src/app/api/send-email/route.ts` |
| 0.7 | Testy na odmítnutí cizího `uid` (vitest) | `tests/` |

## 3. Fáze 1 – Dokumenty (Markdown v `pravni/`, zdroj pravdy)

| # | Dokument | Obsah (zkráceně) | URL |
|---|---|---|---|
| D1 | **Podmínky užívání služby Účtárna** (B2B) | omezení na podnikatele + prohlášení a IČO; uzavření smlouvy registrací; účet, zabezpečení, odpovědnost za zaměstnance; bezplatnost a „zkušební/beta“ povaha; licence, data zůstávají uživateli; **odpovědnost uživatele za EET, účetnictví a správnost dokladů**; AI asistent (informativní výstupy, potvrzování změn); dostupnost bez SLA, offline režim; omezení odpovědnosti (B2B, carve-out §2898); změny podmínek s 30denním oznámením a právem vypovědět (§1752); ukončení, export a smazání dat; rozhodné právo, soud podle sídla; archiv verzí. **Připravený, zatím vypnutý modul Ceník a předplatné** | `/podminky` |
| D2 | **Zásady zpracování osobních údajů** | provozovatel jako správce údajů uživatelů (účet, e-mail, IČO/DIČ, fakturační údaje, IBAN, logy, komunikace, AI chaty); účely a právní tituly (smlouva, oprávněný zájem – bezpečnost, právní povinnost); příjemci podle FAKTA §3; **předání do USA** (Google, Anthropic – EU-US DPF/SCC); doby uchování; práva subjektů, ÚOOÚ; úložiště v prohlížeči (krátká kapitola místo samostatných zásad cookies) | `/ochrana-osobnich-udaju` |
| D3 | **Zpracovatelská smlouva (DPA)** – příloha D1 | čl. 28 GDPR: předmět (data zákazníků a zaměstnanců uživatele), pokyny, mlčenlivost, TOM, subzpracovatelé s právem námitky, součinnost, oznámení incidentu do 48 h, výmaz/vrácení dat po skončení, audit | `/zpracovatelska-smlouva` |
| D4 | **Seznam subzpracovatelů** | Google, Vercel, Anthropic, Seznam.cz – účel, lokalita, záruka předání; datum změny | `/subzpracovatele` |
| D5 | **Informace o AI asistentovi** (čl. 50 AI Act, kapitola D1 + text v UI) | že jde o AI (Claude od Anthropic), jaká data vidí, že změny vyžadují potvrzení, že výstupy mohou být chybné, že se data nepoužívají k tréninku | v D1 + v chatu |
| D6 | **Kontakt / identifikace provozovatele** | Adam Grigar, IČO 23007966, Tyršova 843, 357 35 Chodov, zapsán v živnostenském rejstříku, neplátce DPH, e-mail | `/kontakt` + patička |

Postup: šablony `templates/podminky-uzivani-sluzby.md` (moduly SaaS, B2B, AI; bez B2C a předplatného),
`templates/zasady-zpracovani-osobnich-udaju.md`, DPA podle `references/sluzby-saas-aplikace.md` kap. 3.
Vykání (jako zbytek aplikace). Pak `check_docs.py pravni --typ saas` + ruční checklist → `pravni/KONTROLA.md`.

## 4. Fáze 2 – Stránky v aplikaci

| # | Úkol | Soubory |
|---|---|---|
| 2.1 | Sdílený layout právních stránek: Tailwind, styly jako `LoginForm` (karta, `brand-*`, dark mode), obsah (TOC), kotvy u článků, `max-w-prose`, tisk do PDF. Render Markdownu přes již nainstalované `react-markdown` + `remark-gfm` | nový `src/app/(pravni)/layout.tsx`, `src/components/legal/LegalPage.tsx` |
| 2.2 | Stránky D1–D6 jako statické routy (čtou `pravni/*.md` při buildu) | `src/app/(pravni)/podminky/page.tsx` aj. |
| 2.3 | Archiv verzí: `/podminky/verze/2026-12-01` atd.; v hlavičce dokumentu „Účinné od“ a verze | `pravni/archiv/`, route `[verze]` |
| 2.4 | Service worker: právní stránky dostupné i offline | `public/sw.js` (`SHELL_URLS`) |
| 2.5 | `robots`/metadata: stránky indexovatelné, mimo přihlášení | `src/app/(pravni)/layout.tsx` |

## 5. Fáze 3 – Napojení do aplikace

| # | Místo | Co | Soubory |
|---|---|---|---|
| 3.1 | **Registrace** | pole IČO (8 číslic, kontrolní součet + ověření v ARES přes vlastní API route), nepovinně firma; nezaškrtnutý checkbox „Jsem podnikatel a souhlasím s Podmínkami užívání včetně Zpracovatelské smlouvy“ + věta s odkazem na Zásady OÚ; bez zaškrtnutí nejde odeslat | `src/components/auth/LoginForm.tsx`, nový `src/app/api/ares/route.ts` |
| 3.2 | **Záznam souhlasu** | do `users/{uid}`: `legal.termsVersion`, `legal.acceptedAt` (serverový čas), IČO; povolit ve `firestore.rules` + test | `firestore.rules`, `tests/rules/` |
| 3.3 | **Stávající uživatelé** | po přihlášení modální okno „Aktualizovali jsme podmínky“ s odkazy a tlačítkem „Souhlasím“, dokud `termsVersion` neodpovídá aktuální | nový `src/components/legal/TermsGate.tsx`, `Dashboard.tsx` |
| 3.4 | **Patička** | na přihlašovací stránce a v menu uživatele: Podmínky · Ochrana osobních údajů · Zpracovatelská smlouva · Subzpracovatelé · Kontakt | `src/app/page.tsx`, `src/components/dashboard/UserMenu.tsx` |
| 3.5 | **AI asistent** | trvalé označení „AI asistent (Claude od Anthropic). Odpovědi mohou být nepřesné, změny vždy potvrzujete vy.“ + odkaz na D5; při prvním otevření jednorázové upozornění, že se do AI posílají data prodejny | `src/components/pos/AICopilotView.tsx` |
| 3.6 | **Jméno zákazníka** | u přepínače `customerNameEnabled` nápověda: zadávat jen křestní jméno/přezdívku, data spadají pod Zpracovatelskou smlouvu; automatické mazání jména po X dnech (**OVĚŘIT** lhůtu, návrh 30 dní) | `SettingsView.tsx`, cron |
| 3.7 | **E-maily s uzávěrkou** | do patičky e-mailu identifikace provozovatele a odkaz na Zásady OÚ | `src/lib/email.ts` |
| 3.8 | **Účet** | „Stáhnout moje data“ (export JSON/CSV prodejen, produktů, dokladů) a „Smazat účet“ (2 kroky, smaže Firestore data, EET tajemství, chaty a Auth uživatele; upozornění na archivační povinnosti uživatele u dokladů) | `UserSettingsModal.tsx`, nový `src/app/api/account/delete/route.ts`, `.../export/route.ts` |
| 3.9 | **Retence** | cron mazání neaktivních účtů (návrh 24 měsíců + e-mail 30 dní předem) a AI chatů (návrh 12 měsíců) – lhůty musí sedět se D2 | `vercel.json`, nové API route |
| 3.10 | **Změny podmínek** | e-mail všem uživatelům 30 dní před účinností nové verze (skript) | `scripts/notify-terms-change.ts` |

## 6. Fáze 4 – Ověření

- `npm test`, `npm run test:rules`, `next build`.
- Dev server: registrace bez checkboxu/IČO neprojde; se souhlasem se zapíše verze; starý účet uvidí `TermsGate`.
- Projít všechny právní stránky na mobilu a desktopu, světlý i tmavý režim, offline.
- `scan_live.py --browser` proti náhledu: žádné cizí skripty ani cookies mimo FAKTA §4.
- Ručně ověřit, že `/api/chat`, `/api/chats`, `/api/send-email` bez tokenu vrací 401.

## 7. Co musí provozovatel potvrdit / udělat ručně

1. Kontaktní e-mail provozovatele pro dokumenty (info@uctarna.fun, nebo jiný?).
2. Region Firestore (Firebase konzole → Firestore → Location). Pokud není EU, zvážit migraci; jinak uvést předání do USA.
3. Lhůty uchování: neaktivní účty, AI chaty, jména zákazníků (návrhy výše).
4. Zda chcete právo použít anonymizovaná data o prodejích (statistiky, vývoj) – musí být výslovně v D1.
5. V Anthropic Console ověřit, že API data nejsou používána k tréninku (výchozí stav) a nastavit retenci.
6. V Seznam.cz, Google Cloud a Vercel stáhnout/odsouhlasit jejich DPA (záznam pro doložení).
7. Vést interní záznamy o činnostech zpracování (čl. 30) – vygeneruji jako `pravni/ZAZNAMY-CINNOSTI.md`.
8. Před zpoplatněním: zapnout modul ceník a předplatné v D1, fakturační údaje, neplátce DPH na fakturách.

## 8. Pořadí a odhad

| Krok | Rozsah | Závisí na |
|---|---|---|
| Fáze 0 bezpečnost | střední (≈ 1 den) | – |
| Fáze 1 dokumenty | ≈ ½ dne | odpovědi z §7 bod 1–4 |
| Fáze 2 stránky | ≈ ½ dne | Fáze 1 |
| Fáze 3 napojení | ≈ 1–1,5 dne | Fáze 1, 2 |
| Fáze 4 ověření | ≈ ½ dne | vše |

Nasazení na produkci (Vercel deploy, e-mail uživatelům o nových podmínkách) až po vašem schválení.
