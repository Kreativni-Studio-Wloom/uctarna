# Závěrečná zpráva – právní úprava Účtárny

Stav k 19. 11. 2026, větev `pravni-dokumenty`, **nic není commitnuto ani nasazeno**.
Legislativa podle referencí skillu ke dni 19. 11. 2026 (ověřování přeskočeno, reference jsou z dnešního dne).

## 1. Dokumenty a adresy

Zdroj pravdy: `pravni/dokumenty/*.md` (verze 1.0, účinnost 20. 11. 2026). Stránky se generují staticky při buildu.

| Dokument | URL |
|---|---|
| Podmínky užívání služby Účtárna | `/podminky` |
| Zásady ochrany osobních údajů (vč. úložiště v prohlížeči) | `/ochrana-osobnich-udaju` |
| Zpracovatelská smlouva (příloha 1) | `/zpracovatelska-smlouva` |
| Seznam subzpracovatelů (příloha 2) | `/subzpracovatele` |
| Provozovatel a kontakt | `/provozovatel` |
| Archiv verzí | `/pravni/archiv`, jednotlivé verze `/pravni/archiv/<slug>-<verze>` |

Podklady a kontrola: [FAKTA.md](FAKTA.md), [PLAN.md](PLAN.md), [KONTROLA.md](KONTROLA.md).

## 2. Změny v kódu

**Nové soubory**

- `src/lib/legal.ts` – údaje provozovatele, `TERMS_VERSION`, `LEGAL_LINKS`, `withLegalEmailFooter`, kontrola IČO
- `src/lib/legalDocs.ts` – čtení Markdownu, verze z „**Verze:**“, kotvy, archiv
- `src/lib/legalEmails.ts` – uvítací e-mail, upozornění před smazáním neaktivního účtu, oznámení změny podmínek
- `src/lib/mailer.ts` – servisní e-maily přes SMTP (s právní patičkou)
- `src/lib/ares.ts` – best-effort dotaz do ARES
- `src/lib/consentClient.ts` – odeslání souhlasu z klienta
- `src/lib/accountData.ts` – export (bez `private/*`) a smazání dat účtu
- `src/lib/retention.ts` – rozhodování retence (čisté funkce)
- `src/components/legal/LegalPage.tsx`, `LegalFooter.tsx`, `TermsGate.tsx`
- `src/app/(pravni)/…` – layout a 7 stránek (force-static, metadata, canonical)
- `src/app/api/account/consent|export|delete|retention/route.ts`
- `scripts/notify-terms-change.ts` (nespuštěno)
- `tests/legal.test.ts`, test `legalConsents` v `tests/rules/firestore.rules.spec.ts`
- `pravni/dokumenty/archiv/README.md`, `.claude/launch.json` (dev server pro náhled)

**Upravené soubory**

- `src/components/auth/LoginForm.tsx` – IČO, souhlas, „Zapamatovat pro rychlé přepínání účtů na tomto zařízení“ (výchozí zapnuto; bez zaškrtnutí se heslo neukládá)
- `src/contexts/AuthContext.tsx` – `forgetAccountSession` (po smazání účtu)
- `src/app/page.tsx`, `src/components/dashboard/Dashboard.tsx` – patička, `TermsGate`
- `src/components/dashboard/UserMenu.tsx` – odkazy na dokumenty
- `src/components/dashboard/UserSettingsModal.tsx` – „Stáhnout moje data“, „Smazat účet“ (2 kroky: rozbalení s varováním, pak heslo + „SMAZAT“)
- `src/components/pos/AICopilotView.tsx` – označení „AI asistent“, upozornění s odkazem na čl. 7
- `src/app/api/chat/route.ts` – e-mail uzávěrky s právní patičkou a ověřením certifikátu SMTP
- `firestore.rules` – `legalConsents/{uid}`: čtení vlastníkem, zápis zakázán
- `vercel.json` – denní cron `/api/account/retention` (4:45 UTC)
- dříve v této větvi: ověřování tokenu v `/api/chat`, `/api/chats*`, `/api/send-email`, `/api/sumup/transaction`; debug SumUp v produkci 404

## 3. Nalezené a opravené problémy

| Problém | Oprava |
|---|---|
| API AI chatu věřilo `userId` z požadavku (čtení, změny a mazání cizích dat) | ověření Firebase ID tokenu, kontrola vlastníka chatu |
| `/api/send-email` byl otevřený relay | jen přihlášení, limit příjemců a velikosti |
| SMTP bez ověření certifikátu | `rejectUnauthorized: true` (send-email i uzávěrka z AI) |
| Debug endpointy v produkci | 404 mimo vývoj |
| Registrace bez souhlasu, bez IČO, B2B nevynucené | IČO + ARES + nezaškrtnutý souhlas + záznam souhlasu |
| Žádné právní texty ani patička na webu | 5 dokumentů, patička, archiv |
| Chybělo smazání účtu a export dat | doplněno do Nastavení uživatele |
| Retence slíbená v dokumentech nebyla vynucená | denní cron |
| Hesla v localStorage vždy | jen při volbě uživatele (podmínky čl. 3.4); úplné odstranění zůstává doporučením |

## 4. Ověření

| Kontrola | Výsledek |
|---|---|
| `npx tsc --noEmit` | bez chyb |
| `npm test` | 22 souborů / 309 testů prošlo (z toho 14 nových v `tests/legal.test.ts`) |
| `npm run build` | prošel; právní stránky jsou statické (○) |
| `check_docs.py --typ saas` | 0 chyb, 1 varování (samostatné zásady cookies – není potřeba) |
| Dev server, bez tokenu | `/api/chat`, `/api/chats`, `/api/chats/[id]`, `/api/send-email`, `/api/sumup/transaction`, `/api/account/consent|export|delete` → **401**; `/api/account/retention` bez `CRON_SECRET` → 503 |
| Prohlížeč | registrace (pole IČO, oba checkboxy, chyba neplatného IČO), právní stránky na desktopu (tmavý režim) a mobilu (světlý režim, bez vodorovného posunu stránky, tabulky se posouvají uvnitř), archiv včetně archivní verze (na dočasném souboru) |

**Neověřeno:**

- `npm run test:rules` – na tomto počítači chybí Java pro emulator Firestore. Spusťte po instalaci Javy.
- Skutečná registrace, zápis souhlasu, uvítací e-mail, `TermsGate`, export a smazání účtu proti Firebase – vyžaduje vytvoření a smazání testovacího účtu v produkčním projektu Firebase; neprovedeno bez vašeho souhlasu.
- Export velmi velkého účtu na Vercelu – odpověď se streamuje, ale limit velikosti odpovědi funkcí ověřte na účtu s mnoha doklady.

## 5. Ruční úkoly provozovatele

1. **MFA** zapnout na účtech Google/Firebase (Google účet s přístupem ke konzoli), Vercel a Anthropic Console. Bez toho neplatí slib „přístup k produkčním datům jen pro provozovatele“ (zásady čl. 10).
2. **DPA s poskytovateli** stáhnout a uložit (doklad pro ÚOOÚ):
   - Google: Firebase konzole → Project settings → Privacy → Data Processing and Security Terms (přijmout, pokud nejsou).
   - Vercel: Team Settings → Legal / DPA (vercel.com/legal/dpa).
   - Anthropic: Commercial Terms + DPA (anthropic.com/legal), přijímají se s API účtem.
   - Seznam.cz: smluvní podmínky e-mailové služby / zpracovatelské podmínky v administraci domény.
3. **Retence u Anthropicu:** v Anthropic Console ověřit, že API data se nepoužívají k tréninku (výchozí stav pro API) a jaká je doba uchování logů; případně požádat o zkrácení. Musí sedět se zásadami čl. 2.3.
4. **Schránka info@uctarna.eu a `SMTP_FROM`:** zřídit schránku na doméně uctarna.eu, v nastavení SMTP (Seznam) povolit odesílání z této adresy a ve Vercelu nastavit `SMTP_FROM="Účtárna <info@uctarna.eu>"` (nebo přejít s `SMTP_USER` na tuto schránku). Nastavit SPF/DKIM pro doménu.
5. **`CRON_SECRET`:** ve Vercelu (Settings → Environment Variables, Production) nastavit náhodný řetězec, např. `openssl rand -base64 32`. Bez něj cron retence (i EET crony) vrací 503. Vercel Cron pak posílá hlavičku sám.
6. **Datum účinnosti:** pokud nasadíte později než 20. 11. 2026, změňte datum ve všech pěti dokumentech (řádek „Účinné od/Aktualizováno“, podmínky čl. 14.4) a `TERMS_EFFECTIVE_FROM` v `src/lib/legal.ts`. Verze 1.0 zůstává.
7. **Po nasazení:** všichni stávající uživatelé uvidí v Dashboardu okno se souhlasem (IČO + souhlas). Prvotní zavedení podmínek není změnou podle čl. 12, oznamovací e-mail proto není povinný; chcete-li ho přesto poslat, použijte skript (bod 6.2) – jen po vašem pokynu.
8. **Pravidla Firestore nasadit** spolu s aplikací: `firebase deploy --only firestore:rules` (jinak `TermsGate` nepřečte souhlas a okno se nezavře).
9. **Doporučené:** odstranit ukládání hesel do localStorage (PLAN 0.4), automatické mazání jmen zákazníků (PLAN 3.6), záznamy o činnostech zpracování (`pravni/ZAZNAMY-CINNOSTI.md`, čl. 30 GDPR).

## 6. Archivace verzí a změna podmínek

### 6.1 Nová verze (např. 1.1)

1. Zkopírujte aktuální znění **každého měněného** dokumentu do archivu: `cp pravni/dokumenty/podminky.md pravni/dokumenty/archiv/podminky-1.0.md` (název `<slug>-<stará verze>.md`). Archivní soubor už nikdy neupravujte.
2. V `pravni/dokumenty/<slug>.md` upravte text, zvyšte „**Verze:**“ a datum „Účinné od“ (nejméně 30 dní dopředu, podmínky čl. 12.1).
3. Mění-li se podmínky, DPA nebo subzpracovatelé: zvyšte `TERMS_VERSION` a `TERMS_EFFECTIVE_FROM` v `src/lib/legal.ts`. Test `tests/legal.test.ts` hlídá, že verze ve všech dokumentech sedí s `TERMS_VERSION` – u dokumentů, které se nemění, verzi také zvyšte (nebo test upravte).
4. `npm test && npm run build`, nasazení.

### 6.2 Oznámení uživatelům (nejméně 30 dní předem)

```bash
npx tsx --conditions=react-server scripts/notify-terms-change.ts --version 1.1 --effective "1. 3. 2027" --summary "změna 1|změna 2"
```

Bez `--send` jen vypíše text a počet příjemců. S `--send` odešle (1 e-mail/s) a zapíše odeslané do `termsNotifications`.

Pozor na pořadí: `TermsGate` vyžaduje souhlas s `TERMS_VERSION` ihned po nasazení. Pokud má nová verze platit až za 30 dní, nasaďte zvýšení `TERMS_VERSION` až v den účinnosti; do té doby může nové znění viset jen jako oznámení v e-mailu.

## 7. Kdy dokumenty revidovat

- nový zpracovatel nebo služba (analytika, platební brána, jiný AI model) → subzpracovatelé, zásady čl. 5–6, u analytiky **cookie lišta**;
- zpoplatnění → modul ceníku a předplatného v podmínkách, fakturace (neplátce DPH);
- změna retence, nové funkce s osobními údaji;
- změny práva: AI Act (čl. 50 od 2. 8. 2026), EET 2.0, výklad předávání do USA (DPF).

Dokumenty jsou připraveny podle aktuální legislativy a praxe velkých českých e-shopů a SaaS služeb; protože Účtárna zpracovává data o tržbách a napojuje se na EET, doporučuji před ostrým zpoplatněním krátkou revizi advokátem.

## 8. Doplnění: věrnostní karty (23. 12. 2026)

- Hlavní podmínky zůstaly ve verzi 1.0. Věrnostní karty mají **vlastní přílohu**, kterou podnik odsouhlasí při prvním publikování programu, takže není potřeba nový souhlas všech uživatelů ani 30denní oznámení.
- Nové stránky: `/vernostni-karty-podminky` (podniky, zpracování údajů, marketing) a `/vernostni-karty-ucet` (zákazníci).
- Podniky odpovídají za obsah svých zpráv; systém je pustí jen k zákazníkům se souhlasem.
- Ručně: po vyhlášení zákona o digitální ekonomice ve Sbírce ověřit účinnost a odkaz na § 7 zák. 480/2004 Sb.
