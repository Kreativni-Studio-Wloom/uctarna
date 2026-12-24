import type { PrinterStatus } from '@/lib/receiptPrinter';

export type TourView = 'pos' | 'receipts' | 'dispatch' | 'katalog' | 'reports' | 'settings';
export type TourSettingsTab = 'prodejna' | 'platby' | 'tisk' | 'eet';

export type StepId =
  | 'vitejte' | 'katalog' | 'pripnuti' | 'markovani' | 'platba' | 'vydej' | 'udaje' | 'qr' | 'sumup'
  | 'tisk' | 'eet' | 'vernost' | 'doklady' | 'uzaverky' | 'hotovo';

export interface TourStep {
  id: StepId;
  title: string;
  text: string;
  /** Kde v nastavení nebo menu věc najde (malý řádek pod textem). */
  where?: string;
  /** Pohled prodejny, který průvodce otevře. Bez něj zůstává ten předchozí. */
  view?: TourView;
  tab?: TourSettingsTab;
  /** Hodnota `data-tour` prvku, na který se posvítí. */
  target?: string;
  /** Vyzkoušení na místě: průvodce se schová a prvek se klepne / dostane kurzor. */
  tryIt?: { label: string; act: 'click' | 'focus' | 'none' };
  bistroOnly?: boolean;
}

const STEPS: TourStep[] = [
  {
    id: 'vitejte',
    title: 'Vítejte za pultem',
    text: 'Projdeme spolu pokladnu od prvního zboží po večerní uzávěrku. Cokoli můžete přeskočit.',
    view: 'pos',
  },
  {
    id: 'katalog',
    title: 'Začněte zbožím',
    text: 'Zadejte název, cenu a náklady. Z nákladů pak pokladna počítá zisk. Čárový kód můžete načíst fotoaparátem.',
    where: 'Katalog → Nový produkt',
    view: 'katalog',
    target: 'novy-produkt',
    tryIt: { label: 'Přidat produkt', act: 'click' },
  },
  {
    id: 'pripnuti',
    title: 'Oblíbené si připněte',
    text: 'Co prodáváte nejčastěji, mějte jako dlaždice hned na obrazovce. Podržením dlaždice změníte pořadí.',
    where: 'Prodej → Menu → Připnuté položky',
    view: 'pos',
    target: 'pos-menu',
    tryIt: { label: 'Otevřít menu', act: 'click' },
  },
  {
    id: 'markovani',
    title: 'Markujete klepnutím',
    text: 'Klepněte na dlaždici, najděte zboží podle názvu, nebo naskenujte jeho kód. Košík počítá za vás.',
    where: 'Slevu, vratku a odložení nákupu najdete v Menu',
    view: 'pos',
    target: 'pos-hledani',
  },
  {
    id: 'platba',
    title: 'A zaplatit',
    text: 'Hotově, kartou, v eurech nebo QR kódem. Nanečisto si to zkusíte v testovacím režimu, do tržeb se nepočítá.',
    where: 'Nastavení → Pokročilé → Testovací režim',
    view: 'pos',
    target: 'pos-zaplatit',
  },
  {
    id: 'vydej',
    title: 'Objednávky na výdeji',
    text: 'Každá zaplacená objednávka se tu hned objeví. Označíte ji jako připravenou a pak jako vydanou.',
    view: 'dispatch',
    target: 'vydej',
    bistroOnly: true,
  },
  {
    id: 'udaje',
    title: 'Kdo je na účtence',
    text: 'Doplňte jméno firmy, IČO a sídlo, tisknou se na každý doklad. Plátci DPH si níže zapnou sazby.',
    where: 'Nastavení → Prodejna',
    view: 'settings',
    tab: 'prodejna',
    target: 'udaje-dokladu',
    tryIt: { label: 'Vyplnit údaje', act: 'focus' },
  },
  {
    id: 'qr',
    title: 'QR platba za minutu',
    text: 'Vložte svůj IBAN a uložte. V pokladně přibude QR kód, ve kterém má zákazník částku i účet předvyplněné.',
    where: 'Nastavení → Platby',
    view: 'settings',
    tab: 'platby',
    target: 'qr-platba',
    tryIt: { label: 'Vyplnit IBAN', act: 'focus' },
  },
  {
    id: 'sumup',
    title: 'Karty přes SumUp',
    text: 'Do telefonu nebo tabletu si dejte aplikaci SumUp a přihlaste se. Pokladna jí předá částku a po zaplacení se vrátí. Máte jiný terminál? Přepínač vypněte.',
    where: 'Nastavení → Platby',
    view: 'settings',
    tab: 'platby',
    target: 'sumup',
  },
  {
    id: 'tisk',
    title: 'Účtenka se vytiskne sama',
    text: '',
    where: 'Nastavení → Tisk',
    view: 'settings',
    tab: 'tisk',
    target: 'automaticky-tisk',
    tryIt: { label: 'Nastavit tisk', act: 'none' },
  },
  {
    id: 'eet',
    title: 'EET běží na pozadí',
    text: 'Evidujete tržby? Nahrajte certifikát, doplňte údaje provozovny a zapněte EET. Bez internetu doklad počká a odešle se později.',
    where: 'Nastavení → EET',
    view: 'settings',
    tab: 'eet',
    target: 'eet',
  },
  {
    id: 'vernost',
    title: 'Ať se zákazníci vracejí',
    text: 'Založte kartičku s razítky nebo body za útratu. Zákazník ji má v mobilu a vy ji načtete při placení.',
    where: 'Nastavení → Věrnostní karty',
    view: 'settings',
    tab: 'prodejna',
    target: 'vernostni-karty',
    tryIt: { label: 'Založit karty', act: 'click' },
  },
  {
    id: 'doklady',
    title: 'Každý prodej na jednom místě',
    text: 'Doklad tu najdete podle čísla nebo dne, otevřete ho v PDF a chybný zrušíte.',
    view: 'receipts',
    target: 'doklady',
  },
  {
    id: 'uzaverky',
    title: 'Večer víte, na čem jste',
    text: 'Tržba, zisk a nejprodávanější zboží za den, měsíc i vlastní období. Uzávěrku si jedním klepnutím pošlete na e-mail.',
    where: 'Na čísla se můžete zeptat i v AI Chatu',
    view: 'reports',
    target: 'uzaverky',
  },
  {
    id: 'hotovo',
    title: 'Hotovo, můžete otevřít',
    text: 'Teď už jen přidat zboží a namarkovat první nákup. Průvodce si kdykoli přehrajete znovu v Nastavení.',
    view: 'pos',
  },
];

export const tourSteps = (storeType: string | undefined): TourStep[] =>
  STEPS.filter((s) => !s.bistroOnly || storeType === 'bistro');

/** Text kroku o tisku podle toho, jestli tenhle prohlížeč umí Bluetooth. */
export function printStepText(printer: Pick<PrinterStatus, 'supported'>): string {
  const how = 'Stačí Bluetooth tiskárna a zapnutý automatický tisk.';
  return printer.supported
    ? `${how} Tenhle prohlížeč to umí. Na iPhonu a iPadu je potřeba aplikace Bluefy.`
    : `${how} Tenhle prohlížeč to ale neumí: na iPhonu a iPadu otevřete Účtárnu v aplikaci Bluefy, jinde v Chromu.`;
}
