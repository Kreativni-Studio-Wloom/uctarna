# Kontrola právních dokumentů a nasazení – Účtárna

Stav k 19. 11. 2026, větev `pravni-dokumenty`. Typ: **SaaS + B2B + AI + zpracovatel (DPA)**, zdarma.
Podklady: [FAKTA.md](FAKTA.md), checklist `references/matice-dokumentu.md` a `references/eshop-vop.md` kap. 8–10 skillu.

## 1. Automatická kontrola

`check_docs.py pravni/dokumenty --typ saas` → **0 chyb, 1 varování** (chybí samostatné zásady cookies).
Varování je v pořádku: služba používá jen technicky nezbytné úložiště (FAKTA §4), proto stačí
kapitola 8 zásad OÚ a cookie lišta není potřeba.

Jednotkové testy `tests/legal.test.ts` (součást `npm test`) hlídají: shodu verze ve všech dokumentech
s `TERMS_VERSION`, že interní odkazy v dokumentech a v patičce vedou na existující stránky, kotvu
`#7-ai-asistent`, formát souborů v archivu, kontrolu IČO, právní patičku e-mailů a pravidla retence.

## 2. Povinné dokumenty a prvky (matice)

| Položka | Splněno | Důkaz |
|---|---|---|
| Podmínky užívání (B2B) | ✔ | `pravni/dokumenty/podminky.md` → `/podminky` |
| Zásady ochrany osobních údajů (vč. úložiště v prohlížeči) | ✔ | `ochrana-osobnich-udaju.md` → `/ochrana-osobnich-udaju`, čl. 8 |
| Zpracovatelská smlouva čl. 28 GDPR | ✔ | `zpracovatelska-smlouva.md` → `/zpracovatelska-smlouva` |
| Seznam subzpracovatelů | ✔ | `subzpracovatele.md` → `/subzpracovatele` |
| Identifikace provozovatele | ✔ | `provozovatel.md` → `/provozovatel`, patička všude |
| Informace o AI (čl. 50 AI Act) | ✔ | podmínky čl. 7; v chatu nadpis „AI asistent“, podtitul „Umělá inteligence (Claude od Anthropic)“ a upozornění pod polem zprávy s odkazem na čl. 7 (`AICopilotView.tsx`) |
| Patička s odkazy na všechny dokumenty | ✔ | `LegalFooter` na přihlášení (`src/app/page.tsx`), v Dashboardu a na právních stránkách; odkazy i v `UserMenu` |
| „Nastavení cookies“ v patičce | – | není potřeba, nepoužívají se volitelné cookies |
| Registrace: souhlas s podmínkami + odkaz na zásady OÚ | ✔ | `LoginForm.tsx`: nezaškrtnutý checkbox „Jsem podnikatel a souhlasím s Podmínkami užívání včetně Zpracovatelské smlouvy“, věta s odkazem na zásady OÚ |
| B2B: ověřené IČO | ✔ | pole IČO, kontrola mod 11 na klientovi i serveru, ARES v `/api/account/consent` (odmítne jen jasné 404) |
| Doklad o souhlasu | ✔ | `legalConsents/{uid}`: verze, `acceptedAt` (serverový čas), IČO, firma z ARES, historie; zapisuje jen server, klient jen čte (`firestore.rules` + test) |
| Potvrzení registrace na trvalém nosiči | ✔ | uvítací e-mail s verzí a odkazy (`welcomeEmail`, podmínky čl. 3.1) |
| Stávající uživatelé odsouhlasí novou verzi | ✔ | `TermsGate` v Dashboardu (blokuje jen podle odpovědi serveru, offline pokladnu nezablokuje) |
| Smazání účtu | ✔ | Nastavení uživatele → Smazat účet (heslo + „SMAZAT“), `/api/account/delete` vyžaduje přihlášení mladší 10 min |
| Export dat (čl. 15, 20 GDPR) | ✔ | Nastavení uživatele → Stáhnout moje data, `/api/account/export` (JSON, bez `private/*` EET tajemství) |
| Retence podle zásad | ✔ | cron `/api/account/retention` (5 let neaktivity, e-mail 30 dní předem; chaty 5 let; souhlasy 5 let po smazání účtu) |
| Změna podmínek s 30denním oznámením | ✔ | `scripts/notify-terms-change.ts` (nespuštěno) + `TermsGate` |
| Archiv verzí | ✔ | `/pravni/archiv`, `/pravni/archiv/<slug>-<verze>` ze složky `pravni/dokumenty/archiv/` |
| Identifikace v e-mailech | ✔ | `withLegalEmailFooter` v `/api/send-email`, v uzávěrce z AI asistenta (`sendClosure`) a ve všech servisních e-mailech |
| Odstoupení, reklamační řád, ADR, tlačítko §1830a | – | jen B2B, nevztahuje se |
| Prohlášení o přístupnosti | – | jen B2B a mikropodnik |
| Cookie lišta | – | jen nezbytné úložiště |

## 3. Nezákonná a rizikově formulovaná ujednání (kap. 8–10)

| Kontrola | Výsledek |
|---|---|
| Vyloučení odpovědnosti za úmysl a hrubou nedbalost / újmu na přirozených právech (§2898 OZ) | nevylučuje se, výslovný carve-out v čl. 9.2 |
| Jednostranná změna podmínek (§1752 OZ) | důležitý důvod, 30 dní předem, právo vypovědět bez sankce (čl. 12) |
| Výpověď ze strany provozovatele | 3 měsíce, okamžitě jen při podstatném porušení s možností vyjádření (čl. 11) |
| Spotřebitelská ochrana | nepoužije se, služba jen podnikatelům; ochrana technicky (IČO + ARES) i smluvně (čl. 1.2) |
| ODR platforma | neuvádí se (zrušena 20. 7. 2025) |
| Klamavé tvrzení o zabezpečení | zásady čl. 10 odpovídají stavu po opravách S1–S6 (FAKTA §5); u S4 jde o volbu uživatele popsanou v čl. 3.4 podmínek a čl. 8 zásad |

## 4. „Útok oponenta“

- **ÚOOÚ:** předání do USA (Google Auth, Vercel, Anthropic) je popsáno s mechanismem (DPF/SCC). Doklad o DPA s poskytovateli musí provozovatel stáhnout (ZPRAVA, ruční úkoly). Retence z dokumentů je nyní vynucená kódem.
- **Uživatel–podnikatel ve sporu:** souhlas je doložitelný (serverový čas, verze, IČO, historie), znění verze je trvale v archivu a uživatel dostal potvrzení e-mailem.
- **Zákazník prodejny (subjekt údajů):** zásady čl. 9 – žádost se předá uživateli jako správci; DPA upravuje součinnost.
- **Zbývající riziko:** uložení hesla v localStorage při volbě „Zapamatovat…“ (S4). Je dobrovolné a popsané, ale lepší je ho do budoucna odstranit (PLAN 0.4).

## 5. Věrnostní karty a marketingová sdělení (23. 12. 2026)

| Kontrola | Výsledek | Důkaz |
|---|---|---|
| Podmínky pro podniky včetně zpracovatelské doložky (čl. 28 GDPR) | ✔ | `/vernostni-karty-podminky`, odsouhlasení při prvním publikování, uložená verze a čas |
| Podmínky a zásady zákaznického účtu | ✔ | `/vernostni-karty-ucet` |
| Podmínky a zásady každého programu | ✔ | skládají se z nastavení (`src/lib/loyalty/terms.ts`), stránky `/{obchod}/podminky` a `/{obchod}/ochrana-udaju` |
| Souhlas s podmínkami oddělený od marketingu, nic předem zaškrtnuté | ✔ | registrace zákazníka |
| Obchodní sdělení jen se souhlasem (§ 7 zák. 480/2004 Sb.) | ✔ | server jiným příjemcům neodešle, ani přes MCP |
| Odhlášení v každé zprávě, odesílatel označen | ✔ | `server/notify.ts` |
| Práva členů v aplikaci (přístup, oprava, export, výmaz) | ✔ | sekce Účet |
| Zákon o digitální ekonomice (tisk 69) | sledovat | při poslední kontrole podepsán, účinnost se čeká v lednu 2027; rozesílka jen se souhlasem vyhoví oběma úpravám |
