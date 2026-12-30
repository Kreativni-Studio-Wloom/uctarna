# Účtárna v sandboxu

Web běží na https://uctarna-sandbox-7f29.vercel.app. Ochrana v next.config.ts a vercel.json brání publikování této revize do produkčního projektu. Cloud Storage je pro klienty uzavřený.

Tato verze přijímá jen testovací klíč. Ceny i portál patří účtu Účtárna sandbox. Nepoužívat produkční Firebase ani nenasazovat pravidla samostatně. Bez záznamu předplatného přestanou majitelům fungovat prodejny. Před spuštěním je potřeba dohodnout přechod stávajících účtů a informovat je o nových podmínkách. Bez výslovné objednávky jim nic neúčtovat.

1. Spusťte `npm run dev:sandbox` s Firebase CLI a Javou. Použije localhost:3000 a oddělené emulátory Auth (9099) a Firestore (8099) s dočasnými daty. Na webu API ověřuje vyhrazený Firebase projekt uctarna-sandbox-7f29 a sandboxovou doménu. Lokálně vyžaduje emulátor Firestore. Testovací e-maily směrujte do zachytávací schránky. E-mail, AI, SumUp a EET nemají vlastní emulátor, používejte jen testovací údaje.
2. Nastavte STRIPE_SECRET_KEY, STRIPE_APP_URL a STRIPE_WEBHOOK_SECRET na serveru. V sandboxu připojte HTTPS adresu /api/billing/webhook pro checkout.session.completed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, invoice.paid a invoice.payment_failed. Lokálně lze použít Stripe CLI s přeposláním na localhost a podpisovým tajemstvím pro daný běh.
3. V Billing zapněte upozornění na konec zkoušky 7 dní předem, potvrzení plateb a upozornění na neúspěšnou platbu. Ověřte údaje dodavatele, DPH, měnu, fakturační adresu a dostupnost zrušení v českém rozhraní. Ověřte konečné tlačítko objednávky a obsah potvrzovacího e-mailu včetně podmínek.
4. V testovacích hodinách ověřte oba tarify, opakované otevření Checkout, návrat bez karty, úspěch s ověřením, zrušení před první platbou, nezaplacení, obnovu a návrat po zrušení bez další zkoušky. Zkontrolujte první fakturu 0 Kč a další za 249 nebo 2 490 Kč. Přehrajte starý webhook po zrušení. Ověřte zablokování přímých zápisů i MCP, zachování exportu a odstranění účtu.
5. Ověřte provoz bez sítě a synchronizaci rozpracovaných dokladů při expiraci. Zkouška se eviduje podle účtu Firebase. Nová identita může získat další zkoušku. Před veřejným provozem vyhodnoťte omezení zneužití, dobu uchování a právní základ dalších identifikátorů.

## Podklady k návrhu

- [MYOB](https://www.appcues.com/customer-stories/how-myob-increased-new-user-activation-by-21-with-thoughtful-personalized-onboarding) přizpůsobuje první kroky zaměření uživatele. V Účtárně má po výběru prodejny nebo bistra následovat první testovací prodej.
- [Stripe](https://docs.stripe.com/billing/subscriptions/trials) popisuje přechod ze zkoušky, připomínky a požadavky karetních asociací.
- [ČOI](https://coi.gov.cz/tlacitko/) vysvětluje povinnosti pro spotřebitelské objednávky. Před veřejným prodejem rozhodnout, zda je služba výhradně pro podnikatele, a podle toho nechat ověřit smluvní dokumentaci, fakturaci a odstoupení.

## Kontrola synchronizace dokladů v sandboxu

- Při výpadku spojení má zaměstnanecký prodej bez EET stejné ID jako pokus přes API. Pokladna čeká na potvrzení zápisu Firestore. Při nejistém výsledku před opakováním zkontrolujte doklady a stav platby.
- Nákupní cenu doplňuje server z katalogu při synchronizaci. Pokud se cena během výpadku změnila, použije se cena platná v okamžiku synchronizace. Smazané produkty a volné částky nemají katalogový záznam.
- U dokladů čekajících na synchronizaci je nastaveno `catalogSyncPending`. Server v jedné transakci doplní nákupní ceny, upraví počty kusů a příznak vypne. Po zavření pokladny zůstává jako záloha denní úloha `/api/eet/retry` s limitem 50 dokladů bez EET na běh. Vyžaduje index skupiny kolekcí `sales` pro `catalogSyncPending`. Doklady s EET se zpracují při očíslování.
