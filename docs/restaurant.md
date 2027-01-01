# Restaurace v Účtárně

## Lokální demo

S Node 22, Javou a Firebase CLI spusťte `bash scripts/restaurant-demo.sh`. Vytvoří izolovanou dočasnou kopii bez souborů .env, nainstaluje závislosti a spustí `npm run dev:sandbox`. Skript spustí Auth na 9099, Firestore na 8099 a aplikaci na [localhost:3000/store/restaurace](http://localhost:3000/store/restaurace). Přihlaste se jako `demo@example.com` s heslem `Restaurace123!`. Seed vytvoří dvě místnosti se 16 stoly a při opakovaném spuštění zachová existující plán a objednávky. Data emulátorů jsou dočasná.

## První provoz

1. V přehledu založte **Restauraci**. Pro novou verzi aplikace použijte i odpovídající pravidla z `firestore.rules`. Objednávky, platby a záznamy změn zapisuje pouze server.
2. Zvolte **Nastavení → Provoz restaurace → Upravit plán** a založte místnosti. Stoly přidejte jednotlivě, po řadách nebo z obrázku. Zkontrolujte rozmístění a kapacitu stolů, otevřete náhled a zvolte **Uložit plán**. Na telefonu najdete úpravy plánu i nastavení v nabídce **Další**. Přesun stolu v editoru zachová jeho identifikátor. Před odstraněním stolu uzavřete nebo přesuňte objednávky a dokončete výdej.
3. Pro AI import majitele nastavte na serveru `ANTHROPIC_API_KEY`, případně `RESTAURANT_IMPORT_MODEL` (výchozí `claude-sonnet-4-6`). Nahrajte půdorys, náčrt nebo fotku sálu zpoza baru. V návrhu z fotky je fotograf dole, vzdálené stoly nahoře. Zkontrolujte rozestupy, počet míst a zakryté stoly. Prohlížeč umí zmenšit obrázky do 25 MB a převést podporované mobilní formáty do JPG. Server přijímá JPG, PNG nebo PDF do 6 MB, u obrázků do 25 megapixelů. Hostitel může vynucovat menší limit. Při chybě výstupu nebo chybějících stolech může import provést druhý placený dotaz na AI, do denního limitu se počítá jeden import. Import odešle podklad poskytovateli AI, proto předem odstraňte osoby a citlivé údaje. Podklad se neukládá do Firestore.
4. V katalogu zadejte produkty, ceny, doplňky a sazby DPH. V části **Nastavení → Provoz restaurace** označte nápoje pro bar a nastavte upozornění na čekání. Ostatní položky jdou do kuchyně.
5. U zaměstnanců nastavte přístup k plánu a zvlášť obsluhu, práci s objednávkami jiné obsluhy, přesuny, storna, platby, kuchyň, bar, správu QR a úpravy plánu. Prodej bez stolu vyžaduje samostatné oprávnění k prodeji. Sleva a zobrazení nákladů mají vlastní oprávnění.
6. Na volném stole zvolte **Nová objednávka**. Další jídlo nebo nápoj přidáte přes **Přidat položky**. Pokud budou hosté platit zvlášť, můžete na stejném stole založit další objednávku přes **Nová samostatná objednávka**. Rozpracované položky zůstanou v prohlížeči až do odeslání nebo zahození. Po výpadku spojení zkontrolujte poslední odeslané položky. Počet hostů změníte tlačítky − a +.
7. **Kuchyně** a **Bar** seskupují objednávky podle stolu. U každé položky postupujte přes **Začít**, **Hotovo** a **Vydat**. Pokud jsou všechny položky jedné objednávky na daném pracovišti ve stejném stavu, můžete je označit najednou. Ikona tiskárny u času vytiskne příslušný bon. Zaplacení před výdejem bon nezruší.
8. Pro přesun, storno nebo úhradu části objednávky klepněte na řádky položek. Doplňky se vyberou automaticky. Bez výběru se operace vztahuje na celou objednávku. U částky v Kč se poslední dotčená položka poměrně rozdělí včetně množství. Při dělení mezi osoby vyberte počet zbývajících plátců a použijte tlačítko podílu. Každá platba vytvoří vlastní doklad. Zbytek zůstane otevřený.

## Nabídka a obsluha

V části **Katalog → Jídelní lístek** vyberte položku a upravte cenu, popis, alergeny a doplňky. V náhledu si vyzkoušíte výběr doplňků bez odeslání objednávky. Viditelnost pro hosty se nastavuje zvlášť v **QR pro hosty**. Zaměstnanci s oprávněním k nastavení restaurace bez přístupu ke katalogu najdou lístek dál v nastavení provozu.

Přes **Upravit sekce** přidáte, přejmenujete, seřadíte nebo odstraníte kategorie katalogu. Odebráním sekce se její položky přesunou mezi položky bez sekce. V záhlaví sekce zvolte **Uspořádat** pro řazení jídel a jejich přesun mezi sekcemi. Pořadí platí pro obsluhu i QR nabídku. V nastavení bodů vyberte kategorie nebo produkty, které se do útraty počítají. Po změně názvu kategorie aktualizujte také pravidla věrnostního programu.

Ve **Skupinách doplňků** vyberte doplňky z katalogu. Pro povinnou přílohu nastavte minimum i maximum na 1, pro volitelné omáčky například 0 a 3. U jídla vyberte příslušné skupiny, doplňte popis a známé alergeny. Pro hosty povolte příslušné doplňky také v nabídce QR. Úprava v košíku se týká jedné porce. Tlačítko + zopakuje celou porci včetně úprav.

Přehled **K vyřízení** počítá čas od žádosti o platbu, přijetí QR objednávky nebo dokončení přípravy. Rozpracovanou položku ukáže po překročení limitu čekání.

## Platby a obnova

- Platby u stolu vyžadují připojení a používají Kč. Při přerušení platby otevřete stejnou objednávku a zvolte **Pokračovat v platbě**. Nezakládejte další prodej pro již uhrazenou částku.
- Pro automatický návrat ze SumUp nastavte serverové `RESTAURANT_SUMUP_OWNER` na UID majitele a `RESTAURANT_SUMUP_STORE` na ID konkrétní provozovny. Použijte odpovídající `SUMUP_MERCHANT_CODE`, `SUMUP_SECRET_API_KEY` a klientský `NEXT_PUBLIC_SUMUP_AFFILIATE_KEY`. Stávající serverová konfigurace SumUp podporuje pro automatické ověření jednu dvojici majitele a provozovny v nasazení. Jinde obsluha potvrzuje platbu na terminálu ručně.
- U automatické platby návrat pouze vyvolá kontrolu stavu. Po návratu do pokladny lze použít i **Ověřit SumUp**. Nepotvrzená transakce nebo rozdíl částek ponechá objednávku uzamčenou. Při nedostupné transakci, změně částky na terminálu nebo neotevření aplikace je nutné ruční prověření u obchodníka. Do vyjasnění platbu neopakujte.
- [Nastavení QR a Stripe Connect](restaurant-qr.md) je dobrovolné. Testovací Stripe běží pouze v emulátoru nebo ve Firebase projektu `uctarna-sandbox-7f29`. Používejte výhradně testovací data, s vypnutou produkční evidencí EET.
- Provoz používá jeden transakční dokument na provozovnu a soukromý záznam každé změny. Limit pro odeslání položek obsluhou je 640 kB živého stavu, QR objednávky 650 kB. Při vysokém počtu souběžných stolů změřte před spuštěním odezvu na skutečném objemu dat.

## Kontroly

### Jednorázový test rozpoznání

`npm run restaurant:ai -- cesta/k/fotce.jpg` odešle jeden obrázek bez EXIF do Anthropic (Sonnet 4.6). Použijte JPG nebo PNG bez hostů a soukromých údajů. Skript zmenší obrázek na nejvýše 1280 × 960 px, povolí 1 600 výstupních tokenů a dotaz nikdy neopakuje. Vypíše rozpoznané stoly a spotřebu tokenů. U velmi členitého plánku nemusí limit stačit. Každé spuštění je samostatný placený test.

Skript načítá `ANTHROPIC_API_KEY` pouze ze souboru `~/.config/uctarna/restaurant-ai.env` s oprávněním `600`. Tento klíč aplikace ani běžné testy automaticky nenačítají.

### Ostatní kontroly

Použijte Node 22 a pro emulátory Javu s Firebase CLI. Spusťte `npm test`, `npm run test:rules`, `npx tsc --noEmit` a `npm run build`. V emulátorech Firestore a Storage spusťte i testy `*.emu.test.ts`. Před ostrým provozem ověřte fyzický tisk, návrat z terminálu, částky a doklady, příjem webhooku a vlastní podklady pro AI.
