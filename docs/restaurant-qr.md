# QR u stolu a Stripe Connect

## Co udělá majitel restaurace

Klíč ani webhook znovu nevytvářejte. Majitel restaurace nepotřebuje žádné vývojářské oprávnění Stripe. Připravte si údaje o firmě, doklad totožnosti a bankovní účet pro výplaty. Pro každou restauraci se propojení nastavuje zvlášť.

1. Přihlaste se jako majitel na [app.uctarna.eu](https://app.uctarna.eu) a otevřete provozovnu typu **Restaurace**. Pokud restauraci teprve zakládáte, zvolte při přidání nové provozovny typ **Restaurace**. Původní bistro nebo prodejnu ponechte beze změny. Pokud evidujete tržby, nejdřív zkontrolujte nastavení EET podle návodu níže.
2. V **Nastavení → Provoz restaurace → Upravit plán** přidejte místnost a první stůl. Vyberte **Uložit plán**. U hotového plánu stačí zkontrolovat označení stolů.
3. Ve stejné sekci otevřete **QR pro hosty → Režim QR**. Vyplňte obchodní firmu nebo jméno podnikatele, osmimístné IČO, sídlo, zápis v rejstříku, veřejný e-mail a telefon. Údaje uvidí hosté. Přečtěte si [dodatek k VOP a zpracování údajů](https://app.uctarna.eu/restaurace-podminky) i [podmínky pro hosty](https://app.uctarna.eu/restaurace-host). Pokud souhlasíte, zaškrtněte souhlas a stiskněte **Uložit a potvrdit podmínky**.
4. Vyberte **Jen platba**, pokud objednávky zadává obsluha. Pro objednávání telefonem zvolte **Objednání a platba**. V **Katalog → Jídelní lístek** zkontrolujte ceny, dostupnost, alergeny a doplňky. V **QR pro hosty → Nabídka** povolte položky včetně povinných doplňků a klikněte na **Uložit nabídku**.
5. Otevřete **Online platby → Spočítat poplatek**. Nastavte částku a druh karty. Uvidíte orientační poplatek a čistý příjem. Skutečné částky závisí na smlouvě restaurace se Stripe.
6. Zvolte **Propojit se Stripe**. V prostředí Stripe zkontrolujte firmu, její zástupce a účet pro výplaty. Doplňte požadované ověření. Doklady ani bankovní údaje neposílejte podpoře. Po návratu zkontrolujte stav **Platby** a **Výplaty**. Pokud údaje chybí, zvolte **Pokračovat v ověření**. Když Stripe ověření zpracovává, vraťte se později a klikněte na **Obnovit stav**.
7. V části **QR kódy** vyberte platnost a u jednoho stolu klikněte na **Vytvořit QR**. Výchozí platnost je 30 dní. Pro stálé karty můžete zvolit **Bez omezení**. Vytvořením nového kódu pro stejný stůl zneplatníte starý.
8. V **Režim QR** zapněte **QR pro hosty**. Jakmile Stripe povolí platby i výplaty, v **Online platby** zapněte **Povolit platby hostům**. Od tohoto okamžiku může host skutečně zaplatit. Než karty rozdáte, naskenujte první kód telefonem a zkontrolujte název, stůl, údaje, ceny a odkazy. V režimu **Jen platba** musí mít stůl otevřený účet.
9. Při prvním skutečném prodeji porovnejte částku a spropitné ve Stripe s jedním odpovídajícím dokladem v pokladně a zůstatkem stolu. U předplaceného jídla zkontrolujte výdej. Ve Stripe ověřte příjemce, poplatek a následně připsání výplaty na bankovní účet. Po kontrole prvního stolu vytvořte ostatní kódy a vyberte **Vytisknout aktivní kódy**. Neobnovujte přitom kód již vytištěného stolu.

Při nesrovnalosti vypněte online platby a před dalším inkasem ověřte původní platbu ve Stripe. Vratku proveďte v účtu Stripe dané restaurace a promítněte ji do evidence pokladny. Samotné storno v pokladně peníze na kartu nevrací. Obsluha může spravovat kódy s oprávněním pro QR objednávky. Dodatek, propojení se Stripe a povolení online plateb zůstávají na majiteli.

**Soukromí stolu**. Každý, kdo má platný QR odkaz, včetně fotografie karty, vidí názvy a zbývající ceny položek na všech otevřených účtech daného stolu a může je uhradit. Pro přístup nepotřebuje další kód. Veřejný přehled neobsahuje poznámky, jména, nákupní ceny ani odkazy na cizí platby. Při zneužití kartu zneplatněte. Již otevřený Stripe Checkout může ještě doběhnout.

## Nastavení EET pro restauraci

[Finanční správa řadí QR úhradu v provozovně mezi kontaktní platby](https://app.fs.gov.cz/dotazy-verejnosti/dotaz/jak-se-u-qr-plateb-rozlisuje-zda-se-jedna-pripadne-nejedna-o-kontaktni-platbu-podlehajici-evidenci-trzeb-5441). Tento modul je určený pro hosty přímo u stolu. Samotné použití Stripe není důvodem k výjimce.

1. Pokud evidujete tržby, připravte si v DIS+ evidenční jednotku a produkční pokladní certifikát s heslem. Máte-li již funkční produkční EET, použijte stávající nastavení.
2. V **Nastavení → EET** zkontrolujte **Produkce**, DIČ, číslo evidenční jednotky, označení pokladny, číselnou řadu a platnost certifikátu. Pokud certifikát chybí, použijte **Nahrát certifikát**. Změny potvrďte přes **Uložit nastavení EET**, klikněte na **Ověřit spojení** a zkontrolujte přepínač **EET zapnuto**. Ostré QR nelze spustit se zapnutým testovacím EET.
3. Volbu **Spropitné je příjem podniku** nastavte podle toho, komu peníze náleží. Při ceně 100 Kč a spropitném 15 Kč host zaplatí 115 Kč. Při příjmu podniku se eviduje 115 Kč, u spropitného pro zaměstnance 100 Kč. Poplatek Stripe tržbu nesnižuje.
4. Po potvrzení dodatku 1.1 v **QR pro hosty → Režim QR** zkontrolujte v **Online platby** informaci o EET. První skutečnou platbu ověřte také v části **Doklady** podle stavu **✓ EET** a potvrzení POK. Každý úspěšně zaplacený podíl má vlastní doklad. Zrušený a nezaplacený pokus se neeviduje.
5. Při chybě nejdřív zkontrolujte platbu ve Stripe. Pokud už host zaplatil, další platbu nežádejte. Dočasné výpadky obsluhuje fronta. Ve frontě lze ručně zvolit **Odeslat nyní**. Při trvalé chybě opravte nastavení a v detailu původního dokladu zvolte opakované odeslání. Před vypnutím EET nechte doběhnout již otevřená platební okna a odešlete frontu.

## Průběh platby

1. U nové objednávky se do potvrzení platby ukládá jen soukromý návrh. Během Checkoutu server rezervuje místo pro výdej a chrání stůl před odstraněním. Nezaplacená objednávka se nezobrazí obsluze ani na stanici.
2. U účtu od obsluhy si host vybere celý účet, položky s doplňky nebo částku v Kč. Tlačítka pro 2–5 osob spočítají jeden podíl z aktuálního zůstatku. Při dalším placení se zadává počet zbývajících osob. Tato volba používá stejný poměrný rozpis položek jako pokladna. Platba i případný zbytek musí činit alespoň 15 Kč před spropitným.
3. Spropitné je dobrovolné. Výchozí volba je bez spropitného. Server vypočítá 10, 15 nebo 20 % z placené části v haléřích a naúčtuje je samostatně. Na dokladu je v poli `tipAmount`. Neodečítá se ze zůstatku stolu.
4. Jeden účet může platit jeden host v daný okamžik. Ostatním se zůstatek automaticky obnovuje. Pokladna kontroluje stejný zámek. Při návratu přes Zrušit se zámek uvolní po ověření expirace u Stripe. Při zavření okna bez návratu může trvat až do expirace Checkoutu (35 minut) a zpracování webhooku.
5. Podepsaný webhook nebo kontrola po návratu načte stav ze Stripe na připojeném účtu. Po ověření platby, částky, měny, příjemce a zámku vznikne v jedné transakci doklad, aktualizují se prodané kusy a odečte se zaplacená část účtu. Předplacená objednávka se místo odečtu účtu pošle přímo na stanici. Obsluha vidí zaplacené položky do výdeje. Návratová URL sama úhradu nepotvrzuje.

## Uložení a obnova

Nastavení je v `private/restaurantGuest` pod prodejnou. Server používá privátní kolekce `restaurantGuestTokens`, `restaurantGuestOrders`, `restaurantGuestStripeAccounts`, `restaurantGuestWebhookEvents` a `restaurantGuestRate`. Pro opakovaný přístup k vlastní platbě slouží tajemství uložené v HttpOnly cookie a v relaci prohlížeče. V databázi je uložen jeho hash. Pokusy o vytvoření návrhu se stejným `requestId` a tokenem vrátí stejný návrh. Zámek je současně identifikátor dokladu a základ klíče pro Stripe. Při nejasném výsledku ověřte stávající platbu, než ji zopakujete. Denní úklid odstraňuje staré provozní záznamy po 30 dnech. Rozpracované platby se zámkem a nevyřízená oznámení zůstávají k vypořádání.

## Technická reference pro správce platformy při obnově konfigurace

Při aktivaci další restaurace tyto kroky neopakujte. Volba **Connected accounts → Read** se u této integrace nepoužívá. Pro stav připojeného účtu se používá Accounts v2.

Host platí [přímo provozovně](https://docs.stripe.com/connect/direct-charges). Každá provozovna má vlastní připojený účet s plným přístupem do Stripe Dashboardu. Stripe jí účtuje zpracování plateb a podle nastavení účtu nese odpovědnost za nevymahatelný záporný zůstatek. Účtárna nepřidává provizi. V nastavení platformy zkontrolujte, že žádné pravidlo Platform Pricing Tool nepřidává poplatek.

1. V [ostrém Stripe Účtárny](https://dashboard.stripe.com/connect/accounts/overview) dokončete aktivaci Connect, profil platformy, branding a ověření firmy. Ověřte možnost vytvářet české účty přes Accounts v2 a přijímat přímé platby kartou.
2. Na stránce [API keys](https://dashboard.stripe.com/apikeys) účtu Účtárna vyberte **Live → Create secret key → Building your own integration → Custom permissions**. V jiné verzi rozhraní může být volba **Create restricted key**. Zadejte název `Uctarna QR Connect`. Podle [přehledu oprávnění Stripe](https://docs.stripe.com/keys/permissions-reference) nastavte jen níže uvedená oprávnění. Když se název liší, vyhledejte cestu v poli **Search by resource or endpoint**.

| Kde | Oprávnění | Úroveň | Použití |
| --- | --- | --- | --- |
| Účet platformy | Merchant Configuration (`v2_account_merchant_write`) | Write | `POST /v2/core/accounts` a `POST /v2/core/account_links` |
| Účet platformy | Accounts v2 (`v2_account_read`) | Read | `GET /v2/core/accounts/{id}` |
| Připojené účty | Checkout Sessions (`checkout_session_write`) | Write | `POST /v1/checkout/sessions`, kontrola stavu a ukončení relace |

   Potvrďte **Create key** a případné ověření identity. Tajný klíč začíná `rk_live_` a celý ho Stripe ukáže jen při vytvoření. Uložte jej přímo do zabezpečeného pole. Není potřeba přístup k převodům, správě klíčů nebo předplatnému.

3. Ve [Workbench](https://dashboard.stripe.com/webhooks) vytvořte [Connect webhook](https://docs.stripe.com/connect/webhooks) pro **Connected accounts**, události **snapshot**. Ponechte stávající webhook pro předplatné beze změny. Cílem je `https://app.uctarna.eu/api/restaurant/guest/stripe/webhook`. Vyberte všech pět událostí z oddílu níže.
4. V projektu Vercel `uctarna` nastavte jen pro **Production** tyto čtyři serverové proměnné. Obě tajemství označte jako citlivá. Nekopírujte je do klienta ani repozitáře.

| Proměnná | Hodnota |
| --- | --- |
| `STRIPE_CONNECT_MODE` | `live` |
| `STRIPE_CONNECT_APP_URL` | `https://app.uctarna.eu` |
| `STRIPE_CONNECT_LIVE_KEY` | omezený produkční klíč `rk_live_…` |
| `STRIPE_CONNECT_LIVE_WEBHOOK_SECRET` | podpisové tajemství `whsec_…` nového Connect webhooku |

5. Nasaďte aplikaci a odpovídající pravidla Firestore. Server ověřuje produkční Vercel, adresu aplikace a projekt Firebase `prodejni-system-uctarna` včetně služby Admin. Produkce nesmí mít nastavený sandboxový klíč, emulátor ani sdílet podpisové tajemství s předplatným. Testovací účty do produkce nekopírujte.
6. Majitel otevře **Nastavení → Provoz restaurace → QR pro hosty → Online platby**, projde ověřením u Stripe a po návratu zkontroluje příjem plateb i výplaty. Propojení samo platby nezapne. Po zapnutí QR v záložce **Režim QR** majitel povolí platby a vytiskne kód pro první stůl. Před změnou EET musí doběhnout rozpracované platby.
7. Při prvním skutečném prodeji ověřte příjemce, částku v CZK, poplatek, úspěšné doručení webhooku (HTTP 200), právě jeden doklad, správný zůstatek stolu a výplatu. Do té doby nepovažujte ostrý provoz za ověřený. Při problému vypněte nové platby v provozovně. Ponechte klíč i webhook aktivní pro dokončení rozpracovaných plateb. Před opakováním zkontrolujte původní platbu ve Stripe.

### Poplatky pro majitele

Kalkulačka v Online platbách vychází ze [standardního českého ceníku Stripe](https://stripe.com/en-cz/pricing/local-payment-methods). Například při platbě 500 Kč standardní kartou z EHP je odhad poplatku 14 Kč a výnosu 486 Kč. Při dvou platbách po 250 Kč zbývá celkem 479,50 Kč. Poplatek se počítá i ze spropitného. Individuální smlouva nebo převod měny mohou výsledek změnit. Skutečné poplatky ověřte na připojeném účtu. Při změně sazeb upravte `src/lib/restaurant/guestFees.ts` a testy.

## Izolovaný sandbox

Lokálně s emulátorem nebo v projektu Firebase `uctarna-sandbox-7f29` nastavte samostatné hodnoty. Pro testy používejte jen testovací data a oddělený Connect webhook. Bez nastaveného režimu se použije sandbox.

```bash
STRIPE_CONNECT_MODE=sandbox
STRIPE_CONNECT_SANDBOX_KEY=rk_test_...
STRIPE_CONNECT_WEBHOOK_SECRET=whsec_...
# Pro lokální vývoj lze adresu vynechat.
STRIPE_CONNECT_APP_URL=https://uctarna-sandbox-7f29.vercel.app
```

### Události pro obě prostředí

V sandboxu použijte stejnou cestu na doméně sandboxu a samostatné tajemství. Pro každé prostředí vyberte **Connected accounts** a následující události.

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`
- `account.updated`

### Lokální testování se Stripe CLI

```bash
stripe listen \
  --forward-connect-to http://localhost:3000/api/restaurant/guest/stripe/webhook \
  --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,account.updated
```

---


## Ověření v izolovaném prostředí

Použijte emulátor Firestore nebo projekt `uctarna-sandbox-7f29` s vypnutým EET nebo testovacím EET Playground. Pro vytištěné karty použijte stejnou veřejnou HTTPS doménu jako pro návrat ze Stripe. Adresa localhost na kartě není z telefonu dostupná.

```bash
npx vitest run tests/restaurantFees.test.ts src/lib/restaurant/guest.test.ts tests/restaurant.test.ts tests/restaurantPayment.test.ts
FIRESTORE_EMULATOR_HOST=127.0.0.1:8099 NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-uctarna-sandbox FIREBASE_SERVICE_ACCOUNT_KEY='' npx vitest run tests/restaurantStripe.emu.test.ts
```

Při ručním testu načtěte kartu na dvou zařízeních. Zkontrolujte zrušení platby, změnu účtu při placení, postupnou úhradu položky a částky s různým spropitným a doplacení zbytku. V režimu s nabídkou ověřte předplacenou objednávku s doplňkem. Zkontrolujte jediný doklad a jediný výdej i při opakovaném doručení webhooku. Automatické testy používají simulované odpovědi Stripe.
