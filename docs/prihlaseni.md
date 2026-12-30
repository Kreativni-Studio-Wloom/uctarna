# Přihlášení obchodníků

## Konfigurace a provoz

- Firebase Identity Platform má zapnuté volitelné TOTP s tolerancí jednoho sousedního intervalu, ochranu proti zjišťování účtů a minimálně 12 znaků pro nová hesla. Staré heslo není nutné měnit při přihlášení. [Dokumentace Firebase](https://firebase.google.com/docs/auth/web/totp-mfa)
- Provozní poštu odesílá server z proměnných SMTP_HOST, SMTP_PORT (implicitně 465), SMTP_USER a SMTP_PASS. SMTP_FROM je volitelná. Resend lze aktivovat dvojicí RESEND_API_KEY a RESEND_FROM až po ověření domény a právních podmínek. Vypnout přepisování odkazů a sledování kliknutí. Změny prostředí Vercelu se projeví v dalším nasazení.
- Kód při registraci má šest číslic a platí 30 minut. Nejvýše pět pokusů, opakované zaslání za minutu. Potvrzení nové adresy a reset využívají jednorázové odkazy Firebase s cílem na app.uctarna.eu/ucet/potvrzeni. Kód je ve fragmentu odkazu. Otevření samo změnu neprovede. Odpověď 202 znamená přijetí žádosti, ne doručení. Po výpadku lze odeslání opakovat. Sledovat chyby account_action_delivery_failed a security_notice_delivery_failed.
- Passkey je vázán na app.uctarna.eu a aktuální sadu faktorů. Přidání vyžaduje čerstvé ověření heslem a případným TOTP. Samostatné přihlášení klíčem vyžaduje ověření uživatele přímo na zařízení. Po změně faktorů zkontrolovat označení starých klíčů a nahradit je.
- Po zapnutí TOTP vytvořit deset záložních kódů. Obnova z dialogu po zadání hesla vyžaduje záložní kód a osmimístný kód z ověřené schránky. Obnova zruší sadu, klíče a TOTP a odvolá obnovovací tokeny. Potom je nutné znovu nastavit ochranu. Podpora nesmí na základě prosté žádosti e-mailem odstraňovat ověření.
- Seznam přihlášení zachytí až 20 prohlížečů za posledních 90 dní při použití aplikace. Není zaručeným seznamem živých relací. Hromadné odhlášení odvolá obnovovací tokeny. Již vydané ID tokeny mohou zůstat platné až hodinu. Offline data z jiných zařízení nelze na dálku smazat.
- Seznam účtů v prohlížeči uchovává jen zvolené adresy, jména a čas. Starý seznam s hesly se odstraní při načtení nové aplikace na každém zařízení. Na dříve sdílených zařízeních doporučit změnu hesla.

## Před zveřejněním

Ověřit doručení kódu a obou odkazů, záložní obnovu, odebrání klíče na skutečném zařízení a přepnutí dvou účtů s odlišnými provozovnami. Ověřit naplánované spouštění /api/account/retention. Zkontrolovat znění a datum účinnosti podmínek a zásad 1.1. Před nasazením vyřešit oznámení stávajícím uživatelům podle čl. 12 podmínek. Skript scripts/notify-terms-change.ts bez --send nic neodesílá. Aplikace požádá o souhlas s novou verzí při příštím připojení.
