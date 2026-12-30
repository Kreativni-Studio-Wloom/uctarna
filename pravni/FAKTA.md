# Fakta o provozu – Účtárna

Stav ke dni 19. 11. 2026. Z těchto faktů se píšou všechny právní dokumenty. Co je označeno
**OVĚŘIT**, je předpoklad, který musí provozovatel potvrdit.

## 1. Provozovatel

| Údaj | Hodnota | Zdroj |
|---|---|---|
| Jméno | Adam Grigar (fyzická osoba podnikající) | ARES, IČO 23007966 |
| IČO | 23007966 | sdělil provozovatel, ověřeno v ARES |
| Sídlo | Tyršova 843, 357 35 Chodov | ARES |
| Zápis | živnostenský rejstřík (RŽP aktivní), v obchodním rejstříku není | ARES `stavZdrojeRzp: AKTIVNI`, `stavZdrojeVr: NEEXISTUJICI` |
| Plátce DPH | ne (v registru DPH není) | ARES `stavZdrojeDph: NEEXISTUJICI` |
| Kontaktní e-mail | info@uctarna.eu (schránku a `SMTP_FROM` musí provozovatel zřídit, viz ZPRAVA.md) | sdělil provozovatel |
| Velikost | mikropodnik (předpoklad) | předpoklad; výjimka z přístupnosti platí i bez něj, služba je jen B2B |

## 2. Služba

| Fakt | Zdroj |
|---|---|
| Webová pokladní aplikace (POS) jako PWA na uctarna.eu (+ www, uctarna.vercel.app) | `src/lib/site.ts`, `public/manifest.json` |
| Registrace e-mailem a heslem (Firebase Auth); od 20. 11. 2026 povinné IČO (mod 11 + ARES) a souhlas s podmínkami a DPA | `src/components/auth/LoginForm.tsx`, `src/app/api/account/consent/route.ts` |
| Cílová skupina: podnikatelé (B2B), placené předplatné po 14denním zkušebním období zdarma s kartou (249 Kč/měs. nebo 2 490 Kč/rok, neplátce DPH) | aktualizováno 30. 12. 2026 |
| Jen podnikatelé (B2B), spotřebitelé ne | sdělil provozovatel |
| Živý web zobrazuje jen přihlašovací formulář, žádná veřejná stránka, patička ani právní texty (stav před nasazením této větve) | https://www.uctarna.eu (stav 19. 11. 2026) |
| Smazání účtu a export dat: Nastavení uživatele → Stáhnout moje data / Smazat účet | `src/components/dashboard/UserSettingsModal.tsx`, `src/app/api/account/*` |

### Funkce, které zpracovávají data
- Prodejny (název, typ, firma, IČO, DIČ, adresa, IBAN pro QR platby) – `src/types/index.ts:19–52`
- Produkty, ceny, nákladové ceny, prodeje/doklady, uzávěrky, reporty – `src/types/index.ts`
- **Jméno zákazníka u objednávky** (volitelné, bistro) – `Store.customerNameEnabled`, `Sale.customerName` (`src/types/index.ts:36, 205`)
- **EET 2.0**: šifrovaně uložený certifikát a heslo uživatele, odesílání tržeb Finanční správě – `src/lib/eet/*`, `firestore.rules`
- **Platby kartou přes SumUp** (přesměrování do aplikace SumUp, dohledání transakce) – `src/lib/sumup*.ts`, `src/app/api/sumup/*`
- QR platby (SPAYD s IBAN prodejny) – `src/components/pos/CheckoutModal.tsx`
- Tisk účtenek a PDF – `src/lib/receiptPrinter.ts`, `src/lib/pdfGenerator.ts`
- **E-maily s uzávěrkami** na libovolnou adresu přes SMTP Seznam.cz – `src/app/api/send-email/route.ts`, `src/lib/email.ts`
- **AI asistent** (Anthropic Claude Haiku 4.5) s přístupem k prodejům, produktům, nastavení; umí měnit produkty, nastavení (vč. IBAN) a mazat doklady; historie chatů se ukládá – `src/app/api/chat/route.ts:2006`, `src/lib/firebase-admin.ts` (`saveChat`)
- Ochrana zisku PINem – `src/lib/profit-pin.ts`, `src/app/api/profit-protection/route.ts`

## 3. Zpracovatelé a třetí strany

| Subjekt | Účel | Kde data leží | Zdroj |
|---|---|---|---|
| Google (Firebase Auth, Firestore, Storage, Functions) | účty, databáze, soubory | Firestore `eur3` (EU); Firebase Auth Google LLC (USA); Functions `us-central1` | `firebase.json`, `src/lib/firebase.ts` |
| Vercel Inc. | hosting aplikace a API, cron úlohy | region `fra1` (Frankfurt) | `vercel.json` |
| Anthropic PBC | AI asistent (obsah dotazů + data z prodejny) | USA | `src/app/api/chat/route.ts` |
| Seznam.cz, a.s. | odesílání e-mailů (SMTP) | ČR | README.md, `src/lib/smtp-config.ts` |
| SumUp | platby kartou – smluvní vztah má uživatel sám se SumUp; Účtárna čte stav transakce | EU | `src/lib/sumup-server.ts` |
| Finanční správa ČR (EET 2.0) | zákonná evidence tržeb uživatele (příjemce, ne zpracovatel) | ČR | `src/lib/eet/*` |
| Stripe Payments Europe, Ltd. / Stripe, Inc. | platby kartou, správa předplatného a fakturace Účtárny | EU (Irsko) a USA | předplatné Účtárny |

## 4. Úložiště v prohlížeči (cookies a obdobné)

Žádné analytické ani marketingové nástroje se nenačítají (`measurementId` je v konfiguraci, ale
`getAnalytics` se nevolá; živá stránka nenačítá žádné cizí skripty). Vše níže je technicky nezbytné
→ **cookie lišta se souhlasem není potřeba**, stačí informace.

| Název | Typ | Účel | Zdroj |
|---|---|---|---|
| Firebase Auth (IndexedDB `firebaseLocalStorageDb`) | IndexedDB | přihlášení | Firebase SDK |
| Firestore offline cache | IndexedDB | offline režim pokladny | `src/lib/firebase.ts` (`persistentLocalCache`) |
| Service worker cache `uctarna-shell-v4`, `uctarna-static-v4` | Cache Storage | offline PWA | `public/sw.js` |
| `uctarna_payment_data`, `uctarna_payment_result`, Bluefy klíče | localStorage | návrat z platby SumUp | `src/lib/sumup*.ts`, `src/lib/browserReturn.ts` |
| Účty pro rychlé přepínání `uctarna_account_emails_v2` (e-mail, jméno a čas) – jen při zaškrtnutí „Zapamatovat…“ | localStorage | přepínání účtů | `src/contexts/AuthContext.tsx`, `LoginForm.tsx` |
| Zvolený tarif `billingPlan` (`month` / `year`) | localStorage | přenos volby tarifu během registrace | `src/lib/billingPlan.ts`, `LoginForm.tsx`, `public/predstaveni/app.js` |

## 5. Bezpečnostní nálezy (GDPR čl. 32 – musí se opravit dřív, než zásady napíšou „přiměřené zabezpečení“)

| # | Nález | Kde |
|---|---|---|
| S1 | `/api/chat` věří `userId` z těla požadavku a přes Admin SDK čte, mění a maže data libovolného uživatele (vč. mazání dokladů a změny IBAN) | `src/app/api/chat/route.ts` |
| S2 | `/api/chats` a `/api/chats/[chatId]` vrací historii AI chatů podle `userId` z URL bez ověření tokenu | `src/app/api/chats/*` |
| S3 | `/api/send-email` je bez autentizace – kdokoli může přes SMTP provozovatele posílat e-maily komukoli (open relay, spam pod doménou) | `src/app/api/send-email/route.ts` |
| S4 | odstraněno – původní záznamy se smažou při načtení aplikace, nově se volitelně pamatuje jen e-mail, jméno a čas. |
| S5 | Ladicí stránky a endpointy dostupné v produkci | `src/app/debug`, `src/app/debug-sumup`, `src/app/sumup-data`, `src/app/api/debug-sumup`, `src/app/api/sumup/debug` |
| S6 | SMTP s `rejectUnauthorized: false` (nekontroluje certifikát serveru) | `src/app/api/send-email/route.ts:26` |

### Stav nálezů k 19. 11. 2026 (větev `pravni-dokumenty`)

| # | Stav |
|---|---|
| S1 | opraveno – `/api/chat` bere `uid` z ověřeného Firebase ID tokenu (`authenticate()`), `saveChat` kontroluje vlastníka |
| S2 | opraveno – `/api/chats*` ověřuje token a vrací jen vlastní chaty |
| S3 | opraveno – `/api/send-email` jen pro přihlášené, max. 5 příjemců, limit velikosti, právní patička |
| S4 | odstraněno – původní záznamy se smažou při načtení aplikace, nově se volitelně pamatuje jen e-mail, jméno a čas. |
| S5 | opraveno – debug SumUp API v produkci 404 |
| S6 | opraveno – SMTP s `rejectUnauthorized: true` i v e-mailu uzávěrky z AI asistenta |

## 6. Rozhodnutí provozovatele (19. 11. 2026)

| Fakt | Hodnota |
|---|---|
| Služba | B2B, placené předplatné (14 dní zdarma s kartou, poté 249 Kč/měs. nebo 2 490 Kč/rok) |
| Retence | neaktivní účty, AI chaty a záznamy souhlasu 5 let (cron `/api/account/retention`) |
| Anonymizované statistiky | ano (podmínky čl. 4.2, zásady čl. 2.7) |
| Verze a účinnost | 1.0, od 20. 11. 2026 |

## 7. Věrnostní karty (doplněno 23. 12. 2026)

| Fakt | Hodnota | Kde |
|---|---|---|
| Role | podnik je správce údajů svých členů, provozovatel Účtárny zpracovatel; u zákaznického účtu (přihlášení, seznam karet) je správcem provozovatel | `pravni/dokumenty/vernostni-karty-podminky.md` čl. 4, `vernostni-karty-ucet.md` |
| Údaje člena | jméno, e-mail (povinný; telefon jen u dříve založených karet), volitelně den a měsíc narození, číslo karty, body, nákupy s kartou | `src/lib/loyalty/server/core.ts` (`CardDoc`) |
| Souhlas s podmínkami programu | nezaškrtnuté políčko, verze a čas, 5 let po konci členství | `loyaltyConsents` |
| Marketingový souhlas | samostatné nepovinné políčko, posílá se jen se souhlasem a ověřeným e-mailem; odhlášení odkazem i hlavičkou List-Unsubscribe | `server/campaigns.ts`, `api/loyalty/unsubscribe` |
| Retence | 12–120 měsíců neaktivity (výchozí 36), upozornění 30 dní předem, pak anonymizace | `server/cron.ts` |
| Cookie | jen `uct_karta` (přihlášení zákazníka), nezbytná | `server/customers.ts` |
| Zpracovatelé | beze změny: Google (Firestore), Vercel, SMTP provozovatele; upozornění v telefonu doručuje služba výrobce prohlížeče | `server/notify.ts` |
| Otisk po smazané kartě (24. 12. 2026) | klíčovaný otisk (HMAC) e-mailu + vyčerpané jednorázové bonusy a slevy, blokace a mínus; bez jména, čitelného e-mailu a nákupů; 12 měsíců, pak ho maže cron. Jiná data se po smazání neobnovují | `server/footprint.ts` |
| Otisk: posouzení oprávněného zájmu | zájem: aby nešlo jednorázovou slevu čerpat opakovaně smazáním a novou registrací. Nezbytnost: bez otisku to poznat nejde, ukládá se jen u karet, které něco vyčerpaly. Vyvážení: údaj není čitelný, následkem je jen neposkytnutí druhé slevy, doba je omezená a člen se o tom dozví ze zásad i podmínek programu (čl. 6 odst. 1 písm. f a čl. 17 odst. 1 písm. c GDPR) | `terms.ts`, `vernostni-karty-podminky.md` čl. 4.3 |
| Neověřený e-mail na pokladně | sleva bez předchozího nákupu čeká na potvrzení kódem; obsluha ji může povolit ručně, zapíše se do historie karty | `server/cards.ts` (`sale.unverified`) |
| Smazání účtu podniku | smaže program i údaje členů, členovi zůstane jeho účet a karty jiných obchodů | `server/erase.ts` |
