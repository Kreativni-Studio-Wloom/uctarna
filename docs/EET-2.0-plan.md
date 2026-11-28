# EET 2.0 v Účtárně: analýza a plán implementace

Stav k 17. 10. 2026. Zdroje: všech 27 souborů z https://eet.gov.cz/cs/pro-vyvojare/dokumenty-ke-stazeni
(popis rozhraní v1.2, popis položek datové zprávy v1.0, XSD 4.1, WSDL, 3 ukázkové SOAP zprávy,
seminář pro vývojáře, přístupové a provozní informace pro playground i produkci, CZ i EN, dokumenty
CA EET (politika, žádost, instalace, nápověda), caeetapi_jwt.yml, testovací balík Playground s .p12
a kořenové/mezilehlé certifikáty pro playground/test/zkušební/produkci) + stránky „Kdo musí evidovat“,
„Co je vyjmuto“, „EET OFF“, „Harmonogram“.

Nic v aplikaci zatím změněno nebylo.

---

## 0. Požadavky uživatele (doplněno 17. 10. 2026) a izolace od běžící aplikace

### 0.1 Testovací prodeje (samostatná funkce, funguje i bez EET)
- **Nastavení prodejny → „Testovací režim“** (vypínač `store.testMode`). Dokud je zapnutý, je **každý** prodej
  testovací (`isTest: true`) a přes celý POS svítí pruh „TESTOVACÍ REŽIM – prodeje se nepočítají do tržeb
  ani neodesílají do EET“.
- **Reálný režim → v checkoutu tlačítko/přepínač „Testovací prodej“** (výchozí vypnuto). Zapnutím se ten
  jeden doklad uloží jako testovací. Testovací produkt (`isTestProduct`) přepínač zapne sám.
- **Uzávěrky** (`src/components/pos/ReportsView.tsx`: načtení prodejů ř. ~155, statistiky ř. ~299,
  generování ř. ~431, e-mail ř. ~487–513; obsah e-mailu `src/lib/email.ts` `buildEmailReportData` ř. 53):
  zaškrtávátko **„Zahrnout i testovací prodeje“** (výchozí vypnuto). Platí pro statistiky na obrazovce,
  PDF i **odeslání uzávěrky e-mailem**. Pokud jsou testovací zahrnuty, uzávěrka to výslovně uvede
  („včetně N testovacích prodejů za X Kč“) a testovací prodeje uvede zvlášť.
- AI asistent (`src/app/api/chat/route.ts`, nástroje `getClosures`/`sendClosure`): testovací prodeje
  ve výchozím stavu vynechá, parametr `includeTest`.
- Historie dokladů: štítek TEST, filtr; testovací doklad jde smazat (reálný po zapnutí EET jen stornovat).
- Staré doklady bez pole `isTest` = reálné (žádná migrace dat).

### 0.2 Izolace: nic se nesmí změnit v aplikaci, která teď běží, a vše musí jít vrátit
1. **Samostatná větev a pracovní kopie (git worktree).** Veškerý vývoj probíhá ve větvích `eet/faze-*`,
   každá navazuje na předchozí. `main` (a tedy produkce na Vercelu, která se nasazuje z `main`) zůstává
   beze změny, dokud uživatel výslovně neřekne „sloučit“. Vercel z ostatních větví dělá jen náhledové
   (preview) nasazení, takže se dá vše vyzkoušet na vlastní adrese.
2. **Nový kód v nových souborech**: `src/lib/eet/**`, `src/components/eet/**`, `src/app/api/eet/**`,
   `src/lib/testSales.ts`. Do existujících souborů jen malá napojení (pár řádků), vždy za podmínkou.
3. **Vypínače (feature flags)**: vše je za `store.eet?.enabled` a `store.testMode`/`testSalesEnabled`.
   Při vypnutých vypínačích se aplikace chová **přesně jako dnes**: stejná cesta uložení prodeje
   (`addDoc` v `CheckoutModal`), stejné `documentId`, stejné uzávěrky. Nová serverová cesta
   `/api/sales/finalize` a číselná řada se použijí **jen** u prodejny se zapnutým EET.
4. **Data jen přibývají**: nová pole jsou nepovinná, nic se nepřejmenovává ani nemaže.
5. **Firestore pravidla** (zpřísnění z fáze 2) jsou jediná změna, kterou nejde schovat za vypínač, proto
   jde jako **samostatný poslední krok** a nasadí se až po souhlasu uživatele.
6. **Návrat**: před sloučením stačí větev zahodit; po sloučení `git revert` slučovacího commitu, případně
   jen vypnout vypínače v nastavení prodejny.
7. Každá fáze končí zelenými testy a `npm run build`; **`main` se nikdy nemění bez souhlasu uživatele.**

### 0.3 Pořadí fází (každá ve vlastní session, každá ve vlastním worktree navazujícím na předchozí větev)
| fáze | větev | obsah | dotyk se stávajícím kódem |
|---|---|---|---|
| A | `eet/faze-a` | jádro EET `src/lib/eet` + Vitest + smoke test proti Playgroundu | žádný (jen nové soubory, `package.json`) |
| B | `eet/faze-b` | testovací prodeje: nastavení, tlačítko v checkoutu, uzávěrky + e-mail, historie, AI | malá napojení za vypínačem |
| C | `eet/faze-c` | datový model, šifrované certifikáty, API routy, fronta/cron, napojení plateb (vč. SumUp) | za `store.eet.enabled` |
| D | `eet/faze-d` | UI EET: nastavení, potvrzovací okno, štítky, storno, PDF | za `store.eet.enabled` |
| E | `eet/faze-e` | zpřísnění Firestore pravidel (po souhlasu), automatická obnova certifikátu (od 11/2026) | pravidla |

---

## 1. Verdikt

**Technicky to jde, a dobře.** EET 2.0 je oproti EET 1 výrazně jednodušší: žádné BKP/PKP, žádné DPH
položky, jedna SOAP operace `OdeslaniTrzby`, odpověď je synchronní a vrací **POK** (potvrzovací kód).
Účtárna běží na Next.js na Vercelu s Firebase Admin SDK, takže máme vše potřebné: serverové API
routy pro podpis (soukromý klíč nesmí do prohlížeče), Firestore pro frontu a stav, a hotový vzor
potvrzovacího okna (popup po SumUp platbě, `POSSystem.tsx:1599`).

**Právně ale část zadání v navržené podobě nejde a nedoporučuji ji stavět:**

| Požadavek | Lze? | Proč |
|---|---|---|
| Ruční odeslání tlačítkem v checkoutu | Ano, jako výchozí ZAPNUTO | Vypnout jen u dokladu označeného jako testovací. |
| Automaticky každý X. doklad | **Ne** (u reálných prodejů) | Zákon: evidovat se musí **každá** kontaktní platba, a to **nejpozději v okamžiku tržby** (§ 16 ZoET; Popis položek, str. 5). Výběr každého 5. by znamenal neevidovat 80 % reálných tržeb. |
| Filtr „jen hotovost“ / „jen karta“ | **Ne** | Evidují se hotovost **i** karta, QR, stravenky… pokud jde o kontaktní platbu (eet.gov.cz „Jaké platby musíte evidovat“, seminář s. 9). |
| Zapnout odesílání všech karetních dokladů | Ano | Je to podmnožina povinnosti, ale samotné nestačí, hotovost se musí posílat taky. |
| Okno „odesláno / neodesláno“ jako u karty | Ano | Viz kap. 6.3. |

**Důležité:** chápu, že vynechávat chceš jen testovací doklady a nechceš nic skrývat. Plán proto
tvůj záměr řeší **správně**: místo „každý X.“ zavedeme výslovné označení **„Testovací doklad“**.
Takový doklad se do EET neposílá, nepočítá se do tržeb, v PDF má vodotisk a zůstává v historii, aby
šlo doložit souvislost číselné řady (to finanční správa u nespojité řady výslovně vyžaduje, Popis
položek, str. 10). Všechny ostatní (reálné) doklady jdou do EET automaticky. To je přesně to, co
popisuješ („jediný reálný v ten moment“), jen to rozhoduje obsluha u konkrétního dokladu, ne počítadlo.

Další důležité body:
- **Netýká se tě to vůbec**, pokud jsi OSVČ v 1. pásmu paušálu s příjmy do 1 mil. Kč a přihlásíš se do
  **EET OFF** (přirážka 1 400 Kč/měs.). Na právnické osoby (s.r.o.) se EET OFF nevztahuje. Doporučuji
  si statut ověřit s účetní.
- Platby převodem/online bez osobního kontaktu se evidovat nemusí. QR platba **u pultu** je kontaktní,
  takže se eviduje.
- Termíny: certifikáty a evidenční jednotky v DIS+ od 1. 11. 2026, ostrý provoz od **1. 1. 2027**.
  Playground běží už teď (od 1. 7. 2026), takže můžeme začít vyvíjet hned.

---

## 2. Co přesně EET 2.0 vyžaduje (technicky)

### 2.1 Komunikace
- SOAP 1.1 přes HTTPS, TLS 1.2+, HTTP/1.1, bez klientského TLS certifikátu.
- `POST`, hlavičky `Content-Type: text/xml; charset=utf-8`, `SOAPAction: http://fs.gov.cz/eet/OdeslaniTrzby`.
- Endpointy:
  - Playground: `https://pg.trzbyeet.gov.cz/eet/services/EETServiceSOAP/v4`
  - Produkce: `https://trzbyeet.gov.cz/eet/services/EETServiceSOAP/v4`
- Volat přes DNS jméno, nikdy přes IP. IP se mění (DNS balancing, respektovat TTL).
- Max. velikost zprávy včetně obálky je **12 kB** (kritická chyba 7).
- CORS podporuje i volání z prohlížeče, ale my ho **nevyužijeme**: podpis musí proběhnout na serveru,
  protože soukromý klíč do klienta nepatří (§ 14 ZoET, kap. 7 Popisu položek).
- Hlavička odpovědi `X-Global-Transaction-Id` (max. 64 znaků) se ukládá kvůli dohledávání.
- Údržba obvykle ve čtvrtek 20:00–06:00, takže fronta pro opakování je nutnost.

### 2.2 Zpráva `<Trzba>` (XSD v4.1)
`Hlavicka`:
| atribut | hodnota u nás |
|---|---|
| `uuid_zpravy` | `crypto.randomUUID()` (v4), **nové pro každý pokus** |
| `dat_odesl` | okamžik odeslání, `YYYY-MM-DDTHH:mm:ss+01:00/+02:00` (Europe/Prague) |
| `prvni_zaslani` | `true` u 1. pokusu (i když selže), `false` u každého dalšího |
| `overeni` | `true` jen v režimu „ověření spojení“, jinak atribut vynechat |

`Data`:
| atribut | hodnota u nás |
|---|---|
| `eic_popl` | EIČ (= DIČ, `^CZ[0-9]{8,10}$`), z nastavení prodejny |
| `id_jednotky` | číslo evidenční jednotky z DIS+ (1–999999999), z nastavení prodejny |
| `id_pokl` | označení pokladny, např. `WEB1` (1–20 znaků `[0-9a-zA-Z.,:;/#\-_ ]`) |
| `porad_cis` | **nové pořadové číslo dokladu** (1–25 znaků), viz 5.2 |
| `dat_trzby` | okamžik přijetí platby (u karty okamžik zadání platby), s časovou zónou |
| `celk_trzba` | skutečně přijatá částka v **CZK**, právě 2 desetinná místa, `-0.00` zakázáno |
| `eic_poverujiciho`, `povereni_vice_popl`, `urceno_cerp_zuct`, `cerp_zuct` | nepoužijeme (prázdné atributy jsou zakázané, takže je vynecháme) |

Pravidla pro částku (Popis položek, kap. 12; seminář s. 59–62):
- hotovost zaokrouhlená na koruny se eviduje zaokrouhlená (co reálně přišlo), karta přesně;
- sleva: eviduje se částka po slevě (`finalAmount`);
- spropitné: eviduje se, pokud je příjmem podniku (nastavení prodejny „spropitné je příjem podniku“);
- platba v EUR: přepočet na CZK kurzem z dokladu (`originalAmountCZK` / `eurRate`);
- kombinovaná platba (část hotově, část kartou) se posílá jako jedna zpráva s celkovou částkou;
- vratka: samostatná zpráva se **zápornou** částkou, vlastním pořadovým číslem a časem vrácení.
  Vratka bezhotovostně (na účet) se evidovat nemusí.

### 2.3 Podpis (WS-Security, ověřeno na ukázce `CZ683555118.eet.v4.req.xml`)
- Podepisuje se **jen** `<soapenv:Body wsu:Id="id-…">`.
- Kanonizace: Exclusive C14N (`http://www.w3.org/2001/10/xml-exc-c14n#`), v ukázce
  `InclusiveNamespaces PrefixList="v4"` pro Reference a `"soapenv v4"` pro SignedInfo.
- Digest SHA-256, podpis RSA-SHA256.
- Certifikát v `wsse:BinarySecurityToken` (X509v3, Base64Binary), na něj vede odkaz z `ds:KeyInfo` přes
  `wsse:SecurityTokenReference`.
- Žádný Timestamp ani WS-Addressing (jinak hrozí odmítnutí jako útok).

### 2.4 Odpověď
- **Potvrzení**: `<Potvrzeni pok="…-xx">` (39 znaků) + 0–10× `<Varovani kod_varov>`; na playgroundu
  POK končí `-ff` a má `test="true"`.
- **Chyba**: `<Chyba kod="…">text</Chyba>`. Kódy: `-1` dočasná chyba (opakovat), `0` ověřovací mód OK,
  `2` kódování, `3` XSD, `4` podpis, `6` struktura EIČ, `7` moc velká, `8` technická chyba / chyba dat.
- Varování (tržba **je** přijata): `1` EIČ ≠ certifikát, `2` formát EIČ pověřujícího, `4` datum tržby
  v budoucnosti (>2 h), `5` datum tržby moc staré (>2 roky), `6` špatný formát id_jednotky, `7` EIČ
  pověřujícího = EIČ poplatníka.
- Při podezření na útok server **neodpoví vůbec**, takže timeout je normální stav.

### 2.5 Časové limity (§ 19–20 ZoET, Popis položek, kap. 6)
- První pokus musí proběhnout nejpozději v okamžiku tržby.
- Mezní doba odezvy musí být **nejméně 2 s**. Navrhuji 4 s.
- Při překročení nebo výpadku se zpráva posílá znovu bezodkladně, **nejpozději do 48 h**, a povinnost
  trvá i potom. Nové UUID, nový `dat_odesl`, `prvni_zaslani=false`, sekce `Data` beze změny.
- Prodej se kvůli výpadku EET **neblokuje**, pokračuje se a doklad čeká ve frontě.

### 2.6 Certifikát
- Vydává CA EET v DIS+ (od 1. 11. 2026). Soubor `.p12` (PKCS#12, legacy 3DES) + 8znakové heslo,
  RSA 2048, platnost 366 dní, CN = EIČ. Počet certifikátů není omezen, jeden může sloužit více pokladnám.
- Obnova přes API CA EET (`caeetapi_jwt.yml`), viz fáze 8: `POST /request/renew` → `GET /request/{id}/status`
  → `POST /request/{id}/claim-download` → `POST /request/{id}/ack-download`. Ověření JWT RS256
  podepsaným obnovovaným certifikátem, hlavička `x5t#S256`, `exp` max. 5 min od `iat`. Obnovovat
  2–3 týdny před expirací; expirovaný certifikát už obnovit nejde.
- Playground: 3 sdílené testovací certifikáty (CZ00000019, CZ683555118, CZ8551015704) jsou ve staženém
  balíku `CAEET_Playground_2026_v1.zip`.

---

## 3. Současný stav aplikace (ověřeno v kódu)

| Oblast | Kde | Dopad na EET |
|---|---|---|
| Uložení prodeje (hotovost/karta bez přesměrování/QR) | `CheckoutModal.tsx:246` `handlePayment`, `addDoc` na `:281` a `:379` | Sem napojit odeslání |
| Karta přes SumUp přesměrování | `src/app/api/sumup-callback/route.ts` (transakce Admin SDK), `POSSystem.tsx:230` `finishSumUpCheckout`, záloha `payment/success/page.tsx:254` | Odeslat na serveru v callbacku |
| Popup úspěšné platby | `POSSystem.tsx:1599–1640` | Vzor pro okno EET |
| Neúspěšná platba | `payment/fail/page.tsx`, v POS se `PAYMENT_FAIL` nezpracovává | Okno pro chybu chybí |
| Způsob platby | `types/index.ts:91` `'cash' \| 'card' \| 'qr'` | OK |
| Číslo dokladu | `lib/sumup.ts:192` `generateDocumentId()`: **náhodných 10 znaků** | **Nevyhovuje** jako `porad_cis` (chybí logická řada) |
| Model prodeje | `types/index.ts:85` `Sale` | Přidat `receiptNo`, `isTest`, `eet` |
| Nastavení per prodejna | `SettingsView.tsx:77–106` → `users/{uid}/stores/{storeId}` | Přidat sekci EET |
| IČO | `Store.ico` (`types/index.ts:23`), DIČ chybí | Přidat EIČ/DIČ |
| Vratky | `isRefund`, `CheckoutModal.tsx:67`, karta vratky neumí | Záporná tržba |
| **Mazání dokladů natvrdo** | `ReceiptsView.tsx:436` `deleteDoc`, `DuplicateSalesCleaner.tsx:243`, AI `chat/route.ts:1366` | **Po zapnutí EET zakázat**, nahradit stornem |
| Firestore pravidla | `firestore.rules:22–31`: nepřihlášený klient smí založit kartový prodej; prodeje přepisovatelné | Zpřísnit (callback používá Admin SDK, výjimku nepotřebuje) |
| Offline | `lib/firebase.ts:18` persistentní cache, `public/sw.js` | Fronta EET musí být serverová |
| Hosting | Vercel (DEPLOYMENT.md), Node 22 | Node runtime pro routy, Vercel Cron pro frontu |
| Testy | žádný testovací framework | Přidat Vitest |

Vedlejší nálezy mimo EET (doporučuji opravit zvlášť): **SMTP heslo natvrdo v kódu jako fallback**
(`src/app/api/send-email/route.ts:21`, `src/app/api/chat/route.ts:1788`), heslo je potřeba
odstranit a změnit; fallback `NEXT_PUBLIC_SUMUP_ACCESS_TOKEN` (`src/lib/sumup-server.ts:33`)
vystavuje token v klientském bundlu.

---

## 4. Architektura řešení

```
Checkout (klient)                              Server (Next.js API, runtime nodejs)              EET (FS ČR)
─────────────────                              ────────────────────────────────────              ───────────
handlePayment
  └─ POST /api/sales/finalize  ──ID token──▶  1. ověř Firebase ID token
     {draft prodeje, eetSend, isTest}          2. Firestore transakce:
                                                  counter++ → receiptNo/porad_cis
                                                  zapiš sale (eet.status = 'pending' | 'test')
                                               3. pokud se má odeslat:
                                                  registerSale() ─ build XML ─ sign ─ POST ─────▶ OdeslaniTrzby
                                                  (timeout 4 s)                    ◀──────────── POK | Chyba | nic
                                               4. ulož výsledek do sale.eet
  ◀── {sale, eet: {status, pok, error}} ─────
EetResultModal (zelené / červené)

SumUp callback ─────────────────────────────▶  stejné kroky 2–4 v existující transakci/po ní
POS poslouchá sales/{id} (onSnapshot) ──────▶  okno se ukáže, jakmile se eet.status změní

Vercel Cron (každé 2 min) ─────────────────▶  /api/eet/retry: najdi eet.status in ('queued','failed_retryable')
                                               → opakuj s prvni_zaslani=false, nové UUID
```

Klíčová rozhodnutí:
1. **Podpis jen na serveru.** `.p12` + heslo uložené šifrovaně ve Firestore, dešifrují se jen na serveru.
2. **Číslo dokladu přiděluje server v transakci.** Tím vznikne spojitá logická řada (vyžaduje
   § 17 a Popis položek, kap. 10) bez kolizí mezi zařízeními.
3. **Jedna funkce `registerSale()`** pro všechny cesty (hotovost, QR, karta ručně, SumUp callback,
   storno, opakování).
4. **Výsledek EET je stav na dokladu** (`sale.eet`), ne jen odpověď API. UI i fronta čtou stejný zdroj.
5. **Výpadek EET neblokuje prodej.** Prodej se uloží, doklad se zařadí do fronty a obsluha uvidí červené okno.

---

## 5. Datový model

### 5.1 Prodejna: `users/{uid}/stores/{storeId}`, nové pole `eet`
```ts
interface StoreEetSettings {
  enabled: boolean;                 // hlavní vypínač EET pro prodejnu
  environment: 'playground' | 'production';
  eic: string;                      // CZ + 8–10 číslic (DIČ)
  unitId: number;                   // číslo evidenční jednotky z DIS+
  registerId: string;               // id_pokl, výchozí 'WEB1'
  tipsAreBusinessIncome: boolean;   // zda zahrnout spropitné do celk_trzba
  sendTimeoutMs: number;            // min 2000, výchozí 4000
  showResultModal: 'always' | 'errorsOnly';
  autoCloseSuccessSec: number;      // 3
  certificate?: {                   // jen metadata, žádná tajná data
    subjectEic: string; serial: string; validFrom: Timestamp; validTo: Timestamp;
    uploadedAt: Timestamp; env: 'playground' | 'production';
  };
  receiptSeries: { prefix: string; resetYearly: boolean };  // např. prefix '2027-'
}
```

### 5.2 Číselná řada: `users/{uid}/stores/{storeId}/counters/receipts`
```ts
{ year: 2027, last: 1234 }
```
`porad_cis = "${prefix}${String(n).padStart(6,'0')}"`, např. `2027-001235`. Přiděluje výhradně
server v transakci. **Testovací doklady čísla dostávají taky** (stejná řada) a v DB zůstávají
s `isTest: true`, takže je souvislost řady vždy doložitelná.

### 5.3 Tajná data: `users/{uid}/stores/{storeId}/private/eet`
```ts
{ p12Enc: string; passEnc: string; iv: string; tag: string; keyVersion: number }
```
- AES-256-GCM, klíč v env `EET_MASTER_KEY` (Vercel, 32 B base64), `keyVersion` kvůli rotaci.
- Firestore rules: `allow read, write: if false;` (přístup jen přes Admin SDK).

### 5.4 Prodej: rozšíření `Sale`
```ts
receiptNo?: string;            // = porad_cis
isTest?: boolean;              // testovací doklad: neposílá se, nepočítá se do tržeb
eet?: {
  status: 'test' | 'not_required' | 'pending' | 'sent' | 'queued' | 'failed_permanent';
  env: 'playground' | 'production';
  verify?: boolean;            // ověřovací mód
  data: { eic: string; unitId: number; registerId: string; porad_cis: string;
          dat_trzby: string; celk_trzba: string };   // zmrazeno při 1. pokusu, při opakování se nemění
  pok?: string;
  receivedAt?: string;         // dat_prij
  warnings?: { code: number; text: string }[];
  attempts: { uuid: string; sentAt: string; first: boolean; result: 'ok'|'error'|'timeout'|'network';
              code?: number; text?: string; xGlobalTransactionId?: string; ms: number }[];
  nextRetryAt?: Timestamp;
  firstAttemptAt: Timestamp;   // kvůli lhůtě 48 h
  reason?: string;             // u 'not_required' (např. „bezkontaktní platba převodem“)
};
stornoOf?: string;             // u záporného dokladu id původního (jen interně, EET vazbu nezná)
storno?: { by: string; at: Timestamp; saleId: string };  // u původního dokladu
```
Index Firestore (collection group `sales`): `eet.status ASC, eet.nextRetryAt ASC`.

---

## 6. Uživatelské chování

### 6.1 Nastavení → nová sekce „EET 2.0“ (`SettingsView.tsx`)
1. **EET zapnuto** (vypínač). Vypnuto znamená, že se nic neposílá a v checkoutu se nic nezobrazuje.
2. **Prostředí**: Playground (test) / Produkce. U Produkce potvrzovací dialog.
3. **DIČ / EIČ**, **číslo evidenční jednotky** (validace dle XSD; varování, pokud poslední číslice
   není 1–4, viz propustná kontrola 6), **označení pokladny**.
4. **Certifikát**: nahrát `.p12` + heslo. Server ho rozbalí, zkontroluje, že CN odpovídá EIČ, ukáže
   platnost a sériové číslo. Tlačítko „Odstranit“. Upozornění 30/14/7 dní před expirací.
5. **Ověřit spojení**: odešle zprávu s `overeni="true"` (nic se neeviduje). Očekávaná odpověď je kód 0.
6. **Spropitné je příjem podniku** (ano/ne).
7. **Okno s výsledkem**: vždy / jen při chybě; automatické zavření po N s.
8. **Číselná řada**: prefix, roční reset (náhled dalšího čísla).
9. Informační box: „Do EET se odesílají všechny kontaktní platby (hotovost, karta, QR u pultu).
   Neodesílají se jen doklady označené jako testovací.“

Místo tebou navrženého „každý X. doklad / jen hotovost / jen karta“ tam bude:
- **Režim školení / testování prodejny** (vypínač, barevný pruh přes celý POS „TESTOVACÍ REŽIM:
  doklady se neevidují“). Všechny doklady v tomto režimu mají `isTest: true`. Hodí se pro zaučování
  nebo zkoušku nového menu.

### 6.2 Checkout (`CheckoutModal.tsx`)
- Nad tlačítkem „Zaplatit“ řádek **„Evidovat v EET“** se zaškrtávátkem, **výchozí stav ZAPNUTO**.
- Odškrtnutí se musí potvrdit volbou důvodu:
  - **Testovací doklad** (nejde o reálný prodej) → `isTest: true`, neeviduje se, nepočítá do tržeb;
  - **Platba nepodléhá evidenci** (např. převod na účet bez osobního kontaktu) → `eet.status = 'not_required'`
    a důvod. Tržba se počítá, jen se neposílá (zákonná výjimka).
- Pokud je zapnutý režim školení, je řádek uzamčen v poloze „Testovací doklad“.
- **Testovací produkt**: produkt s příznakem `isTestProduct` (v editaci produktu). Pokud doklad obsahuje **jen** takové produkty, přepínač se sám nastaví na „Testovací doklad“. Je to jediná povolená automatika, protože vychází z obsahu dokladu, ne z pořadí. Automatické „každý X. doklad“ ani filtry „jen hotovost/karta“ se **nestaví** (viz kap. 1).
- Pokud EET není nastavené (chybí certifikát), řádek se nezobrazí a v nastavení svítí upozornění.

### 6.3 Potvrzovací okno (`EetResultModal.tsx`, styl podle `POSSystem.tsx:1599`)
- **Úspěch** (zelená fajfka, jako „Platba byla úspěšná“): „Tržba zaevidována v EET“, částka, číslo
  dokladu, POK (zkrácený, celý po rozkliknutí), u playgroundu štítek „TEST – POK neplatný“. Při
  varováních žlutý pruh s textem varování. Samo se zavře po N s.
- **Chyba** (červený křížek): „Tržbu se nepodařilo odeslat do EET“ + důvod v češtině (mapování
  kódů z kap. 2.4) + „Doklad je uložen a odešle se automaticky znovu (do 48 h)“. Tlačítka
  „Zkusit znovu“ a „Zavřít“. U trvalé chyby (3, 4, 6, 7) navíc „Zkontrolujte nastavení EET“.
- **Timeout** (oranžová): „EET neodpovědělo do 4 s, doklad čeká ve frontě.“
- U kombinace se SumUp: nejdřív se ukáže výsledek platby, hned po něm (nebo v témže okně druhým
  řádkem) výsledek EET. Navrhuji **jedno okno se dvěma řádky stavu** („Platba ✓“, „EET ✓/✗“).

### 6.4 Historie dokladů (`ReceiptsView.tsx`)
- Sloupec/štítek EET: ✓ POK / ⏳ ve frontě / ✗ chyba / TEST / neeviduje se.
- Detail dokladu: POK, pokusy, `X-Global-Transaction-Id`, varování, tlačítko „Odeslat znovu“.
- **„Smazat“ se po zapnutí EET mění na „Stornovat“**: vznikne nový doklad se zápornou částkou a novým
  číslem, který se odešle do EET (u hotovostní vratky). Původní doklad zůstane s odkazem na storno.
  Mazání půjde jen u testovacích dokladů.
- Filtr „jen chyby EET“ a banner nahoře „X dokladů čeká na odeslání do EET (nejstarší před N h)“,
  po 24 h oranžový, po 48 h červený.

### 6.5 PDF účtenka (`pdfGenerator.ts`)
- Číslo dokladu `receiptNo` místo náhodného `documentId`, DIČ, provozovna (evidenční jednotka), POK.
  Tisk POK zákon podle dokumentace výslovně nevyžaduje (v podkladech jsem povinnost nenašel), ale
  zákazníkovi i kontrole pomůže.
- Testovací doklad: vodotisk „TESTOVACÍ DOKLAD – NEPLATNÝ“.

### 6.6 Reporty
- Denní/měsíční tržby a zisk vynechávají `isTest`. Přibude řádek „z toho zaevidováno v EET“ a počet
  nevyřízených.

---

## 7. Implementace po souborech

### Fáze 0: Příprava (bez kódu)
1. Ověřit s účetní, zda nespadáš do EET OFF.
2. Od 1. 11. 2026: v DIS+ aktivovat evidenci, založit evidenční jednotku pro každou prodejnu,
   vygenerovat pokladní certifikát (zadat e-mail pro upozornění), uložit heslo.
3. Vercel env: `EET_MASTER_KEY` (32 B base64), `CRON_SECRET`.
4. Stažené testovací materiály (balík Playground) jsou v
   `scratchpad/eet/` této session. Do repa je přeneseme do `tests/fixtures/eet/` jen s playground
   certifikáty (ty jsou veřejné a určené pro testování).

### Fáze 1: Jádro EET `src/lib/eet/` (server only, `import 'server-only'`)
| soubor | obsah |
|---|---|
| `types.ts` | `EetEnvironment`, `EetTrzbaData`, `EetHeader`, `EetResult` (union `ok`/`error`/`timeout`/`network`), `EetWarning` |
| `constants.ts` | endpointy, `SOAP_ACTION`, namespace `http://fs.gov.cz/eet/schema/v4`, limit 12 288 B, mapa chybových a varovných kódů → české texty |
| `format.ts` | `formatAmount(n)`: haléře přes `Math.round(n*100)`, 2 desetinná místa, nikdy `-0.00`; `formatDateTimePrague(date)` přes `Intl.DateTimeFormat` + výpočet offsetu (+01:00/+02:00); `validate*()` podle regexů z XSD (EIČ, id_pokl, porad_cis, id_jednotky, UUID) |
| `xml.ts` | `buildBody(header, data, bodyId)` → kanonický řetězec `<soapenv:Body …>` s deterministickým pořadím atributů dle exc-c14n (deklarace NS, pak atributy abecedně dle NS URI a jména), escapování `& < " >`; `buildEnvelope(signedParts)` |
| `sign.ts` | `loadP12(buf, pass)` přes `node-forge` (umí legacy 3DES) → `{ privateKeyPem, certDerB64, subjectCN, serial, notBefore, notAfter }`; `signBody(bodyC14n, bodyId, key, certB64)`: SHA-256 digest → sestavit `ds:SignedInfo` (kanonicky) → `crypto.sign('RSA-SHA256')` → hlavička `wsse:Security` jako v ukázce |
| `client.ts` | `sendTrzba({env, xml, timeoutMs})`: `fetch` + `AbortController`, `cache:'no-store'`, čte `X-Global-Transaction-Id`; rozliší timeout / síť / HTTP 5xx / SOAP Fault |
| `parse.ts` | parsování odpovědi (`fast-xml-parser`, namespace-agnostic): `Potvrzeni.pok`, `test`, `Hlavicka.uuid_zpravy/dat_prij/dat_odmit`, `Chyba.kod`+text, `Varovani[]`; kontrola, že `uuid_zpravy` sedí, a že POK z produkce nekončí `-ff` |
| `secrets.ts` | `encrypt/decrypt` AES-256-GCM s `EET_MASTER_KEY`; `getStoreCredentials(uid, storeId)` s krátkou in-memory cache (5 min) |
| `register.ts` | `registerSale(uid, storeId, saleId, {retry?: boolean, verify?: boolean})`: načte sale + store + credentials; zmrazí `eet.data` při 1. pokusu; postaví, podepíše, odešle; zapíše pokus a výsledek; spočítá `nextRetryAt` (backoff 1, 2, 5, 10, 20, 30 min, pak každých 30 min); `-1`/timeout/síť → `queued`; `3,4,6,7` → `failed_permanent` + notifikace; `8` → 3× opakovat, pak permanent |
| `amount.ts` | `computeEetAmountCZK(sale, store)`: `finalAmount ?? totalAmount`, ± spropitné, EUR → CZK, u hotovosti skutečně přijatá zaokrouhlená částka |

Ověření podpisu odpovědi (I.CA certifikát, O = GFŘ) je **volitelné**, zařadím ho do fáze 9. Bez něj
se spoléháme na TLS (EV certifikát DigiCert).

Závislosti: `node-forge` (+ `@types/node-forge`), `fast-xml-parser`. Jen pro testy `xml-crypto`
(nezávislé ověření našeho podpisu) a `vitest`.

### Fáze 2: Datový model a pravidla
- `src/types/index.ts`: `StoreEetSettings`, rozšíření `Store` a `Sale` (kap. 5).
- `firestore.rules`:
  - `private/{doc}`: `allow read, write: if false;`
  - `counters/{doc}`: zápis jen serverem (`if false` pro klienty);
  - `sales`: **odstranit** výjimku pro nepřihlášené (`request.auth == null`). Callback používá Admin SDK,
    výjimku tedy nepotřebuje; ověřit, že `payment/success/page.tsx` fallback zápis pak projde s přihlášením;
  - zakázat klientovi měnit pole `eet`, `receiptNo` a mazat doklady, které nejsou testovací:
    `allow delete: if … && resource.data.isTest == true;`
  - `products`: odstranit výjimku pro nepřihlášené úpravy `soldCount`.
- `firestore.indexes.json`: index pro frontu.

### Fáze 3: API routy (`export const runtime = 'nodejs'`, ověření `Authorization: Bearer <Firebase ID token>` přes `adminAuth.verifyIdToken`)
| route | účel |
|---|---|
| `POST /api/sales/finalize` | atomicky: číslo dokladu + zápis prodeje (+ `soldCount` increment) → `registerSale` (pokud se má odeslat) → vrátí sale + výsledek EET. Zod validace vstupu (stejná pole jako dnešní `addDoc`). |
| `POST /api/eet/certificate` | multipart: `.p12` + heslo → `loadP12` → kontrola CN=EIČ, platnost, prostředí podle policy OID (`…10.4.102…` playground / `…10.1.102…` produkce) → zašifrovat → `private/eet` + metadata do `store.eet.certificate` |
| `DELETE /api/eet/certificate` | smazat tajná data |
| `POST /api/eet/verify` | ověřovací mód (`overeni=true`) s fiktivní tržbou 1.00 Kč, nic se neukládá |
| `POST /api/eet/send/{saleId}` | ruční „Odeslat znovu“ |
| `POST /api/sales/{saleId}/storno` | vytvoří záporný doklad (nové číslo, aktuální čas) → `registerSale` |
| `GET /api/eet/retry` | Vercel Cron, chráněno `CRON_SECRET`; collection-group dotaz na `queued` s `nextRetryAt <= now`, dávka max. 50, souběžnost 5 |

`vercel.json`: `{"crons":[{"path":"/api/eet/retry","schedule":"*/2 * * * *"}]}`. Pozor: na tarifu
Hobby je cron jen 1× denně. Na Pro každé 2 min; alternativa je Firebase scheduled function (máme
`functions/`), nebo opakování při každém otevření POS (klient zavolá `/api/eet/retry-mine`).
Navrhuji kombinaci: cron + opakování z klienta.

### Fáze 4: Napojení platebních cest
- `CheckoutModal.tsx` `handlePayment`:
  - větve hotovost (`:341–379`), QR (`:251–281`) a karta bez přesměrování nahradit voláním
    `/api/sales/finalize`. Draft obsahuje `eetSend`, `isTest`, `nonEvidenceReason`;
  - offline (není `navigator.onLine` nebo selže fetch): uložit jako dnes přes `addDoc` s
    `eet.status='queued'`, `receiptNo` zatím prázdné a `pendingNumber: true`. Server při retry číslo
    přidělí a jako `dat_trzby` použije původní `createdAt`. Tím zůstane řada logická a čas tržby pravdivý.
- `sumup-callback/route.ts`: v transakci (`:266–278`) přidělit číslo z counteru, po commitu zavolat
  `registerSale`. `finishSumUpCheckout` (`POSSystem.tsx:230`) a záloha v `payment/success/page.tsx:254`
  musí respektovat, že číslo a EET řeší server (idempotence podle `sales/{documentId}` už existuje).
- `dat_trzby` u karty = čas potvrzení platby (callback), u hotovosti = čas stisku „Zaplatit“.
- Vratky (`isRefund`): hotovostní vratka → záporná tržba do EET. Karetní vratka dnes neexistuje.

### Fáze 5: UI
- `src/components/pos/EetResultModal.tsx` (nový, framer-motion podle `POSSystem.tsx:1599`).
- `POSSystem.tsx`: stav `eetResult`, zobrazení po `finalize` nebo z `onSnapshot` u SumUp dokladu; banner
  fronty; pruh „TESTOVACÍ REŽIM“.
- `CheckoutModal.tsx`: řádek „Evidovat v EET“ + dialog důvodu.
- `SettingsView.tsx`: sekce EET (kap. 6.1), komponenta `EetCertificateUpload.tsx`.
- `ReceiptsView.tsx`: štítky, detail, „Stornovat“ místo „Smazat“, filtr chyb.
- `DuplicateSalesCleaner.tsx` a AI nástroj pro mazání v `chat/route.ts:1366`: pro netestovací doklady
  s EET zakázat mazání (nabídnout storno).
- `pdfGenerator.ts`: číslo dokladu, DIČ, POK, vodotisk testu.
- Reporty (`DailyReport`, statistiky, AI asistent): vynechat `isTest`.

### Fáze 6: Testy (Vitest)
1. `format.test.ts`: částky (`0.00`, `-0.01`, `81.60`, 99 999 999.99, zakázané tvary), časové zóny
   na přechodu letního času (29. 3. 2026 / 25. 10. 2026), UUID v4.
2. `xml.test.ts`: výstup projde regexy z XSD; zpráva < 12 kB; prázdné nepovinné atributy chybí.
3. `sign.test.ts`: podpis testovacím `.p12` (CZ00000019) → ověřit nezávisle přes `xml-crypto`;
   kontrola struktury proti ukázce `CZ00000019.eet.v4.req.xml` (stejné algoritmy a PrefixList).
4. `parse.test.ts`: potvrzení, potvrzení s varováními, chyby `-1`, `0`, `3`, `7`, SOAP Fault, prázdná odpověď.
5. `register.test.ts` (mock fetch + Firestore emulator): 1. pokus OK; timeout → queued → retry s
   `prvni_zaslani=false` a novým UUID a stejnými `Data`; trvalá chyba; idempotence (dvojí callback
   neodešle dvakrát).
6. **Integrační proti Playgroundu** (ručně spouštěný skript `scripts/eet-playground-smoke.ts`): všechny
   3 testovací EIČ, ostrý i ověřovací mód, záporná částka, EUR přepočet, vynucená chyba (špatný podpis
   → kód 4), velká zpráva → kód 7. Očekávané POK končí `-ff`.

### Fáze 7: Spuštění
| kdy | co |
|---|---|
| ihned | fáze 1–6 proti Playgroundu (`environment: 'playground'`) |
| od 1. 11. 2026 | produkční certifikát z DIS+, nahrát, **ověřovací mód** (`overeni=true`) do produkce → kód 0 |
| 1. 11.–31. 12. 2026 | produkce přijímá tržby od 1. 11. 2026 (přechodné období), lze dobrovolně ostře zkoušet na reálných prodejích |
| 1. 1. 2027 | povinný ostrý provoz, v lednu pilotní režim FS |

### Fáze 8: Automatická obnova certifikátu
- `src/lib/eet/caApi.ts`: JWT RS256 (`node:crypto`, hlavička `{alg:'RS256',typ:'JWT','x5t#S256':…}`,
  payload `{iat, exp: iat+240}`), endpointy dle `caeetapi_jwt.yml` (`https://ca.caeet.gov.cz/api`).
- Denní cron: pokud do expirace zbývá ≤ 21 dní → `renew` → polling `status` (`pollAfterSeconds`) →
  `claim-download` → zašifrovat a uložit → `ack-download` → aktualizovat metadata. Odpověď nikdy nelogovat.
- Fallback: e-mail/banner „certifikát vyprší za N dní, nahrajte nový“.

### Fáze 9: Volitelná vylepšení
- Ověření podpisu potvrzovací zprávy (I.CA, O = Generální finanční ředitelství).
- Export CSV „doklady + POK“ pro porovnání s výpisem v DIS+ (DIS+ nabízí CSV včetně POK).
- Více pokladen v jedné prodejně (vlastní `registerId` per zařízení).

---

## 8. Rizika a otevřené otázky

1. **Kanonizace podpisu** je nejčastější zdroj chyb (kód 4). Řešení: deterministická šablona + test
   přes `xml-crypto` + Playground hned v první fázi.
2. **Latence checkoutu**: +0,3–4 s. Prodej se uloží před odesláním, takže timeout nic neztratí.
3. **Vercel Cron na Hobby tarifu** běží jen 1× denně → doplnit opakováním z klienta nebo Firebase
   scheduled function.
4. **Offline prodeje**: číslo dokladu se přidělí až po připojení (`pendingNumber`). Je to v souladu
   s „logickou řadou“, ale je potřeba to zmínit v interní dokumentaci pro případ kontroly.
5. **Mazání dokladů** po zapnutí EET musí skončit (storno). Jinak nastane nesoulad s FS.
6. **Více prodejen = více evidenčních jednotek**, každá prodejna musí mít vlastní `unitId`. Certifikát
   může být jeden pro všechny (stejné EIČ).
7. Zákon k 17. 10. 2026 ještě nebyl vyhlášen ve Sbírce (seminář: vyhlášení konec října/listopad
   2026). Technická specifikace se může drobně změnit (verze 4.x). Hlídat „Aktuality pro vývojáře“.

## 9. Odhad práce
| fáze | odhad |
|---|---|
| 1 jádro + 6 unit testy + Playground smoke | 1,5–2 dny |
| 2 model + pravidla | 0,5 dne |
| 3 API routy + cron | 1 den |
| 4 napojení platebních cest (vč. SumUp) | 1 den |
| 5 UI (checkout, okno, nastavení, historie, PDF, reporty) | 1,5–2 dny |
| 8 obnova certifikátu | 0,5–1 den |
| celkem | cca 6–8 pracovních dní |
