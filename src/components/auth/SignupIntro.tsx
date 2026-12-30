import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BadgePercent, BarChart3, HelpCircle, ScanBarcode, ShieldCheck, Sparkles, Store, X } from 'lucide-react';
import { reminderConsent } from '@/lib/trialReminder';
import { BILLING_PLANS, billingPending, TRIAL_DAYS } from '@/lib/billingPlan';

const items = [
  [ScanBarcode, 'Pokladna v telefonu', 'Načtete kód, přijmete hotovost, QR platbu nebo kartu přes SumUp.'],
  [BadgePercent, 'Věrnostní karty', 'Zákazníci sbírají razítka v mobilu bez instalace aplikace.'],
  [BarChart3, 'Tržby a uzávěrky', 'Na konci směny vidíte tržby podle způsobu platby.'],
  [Sparkles, 'AI agent Claude', '„Co se dnes prodávalo nejvíc?“ Zeptáte se přímo v pokladně. Až 100 zpráv denně.'],
  [ShieldCheck, 'Ochrana dat', 'Sami určíte, kdo má přístup do prodejny. Účet můžete chránit druhým faktorem.'],
] as const;

const { year, month } = BILLING_PLANS;
const daily = (year.priceCzk / 365).toFixed(2).replace('.', ',');

interface Props {
  email: string;
  onEmail: (email: string) => void;
  onContinue: () => void;
  onLogin: () => void;
}

export function SignupIntro({ email, onEmail, onContinue, onLogin }: Props) {
  const [marketing, setMarketing] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const help = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (helpOpen) help.current?.scrollIntoView({ block: 'nearest' });
  }, [helpOpen]);

  return (
    <div className="uc-access uc-entry uc-offer">
      <div className="uc-pitch">
        <a href="/predstaveni" className="uc-logo"><Store size={32} aria-hidden />Účtárna</a>
        <h1 className="uc-signup-title">Celá prodejna za <em>{daily}&nbsp;Kč denně.</em></h1>
        <p className="uc-signup-lead">
          Od prvního pípnutí po večerní uzávěrku. Pokladnu, věrnostní program i AI máte v jednom předplatném.
        </p>
        <p className="uc-rate">
          Při roční platbě {year.priceFormatted} ušetříte <strong>{month.priceCzk * 12 - year.priceCzk} Kč</strong> oproti {month.priceCzk} Kč měsíčně.
        </p>
        <a className="uc-primary uc-jump" href="#trial-email">Zkusit {TRIAL_DAYS} dní zdarma <ArrowRight size={18} aria-hidden /></a>
      </div>
      <section className="uc-receipt" aria-label="Co získáte v předplatném">
        <h2>Vše v ceně</h2>
        <ul>
          {items.map(([Icon, name, detail]) => (
            <li key={name}>
              <Icon size={22} aria-hidden />
              <div><strong>{name}</strong><p>{detail}</p></div>
            </li>
          ))}
        </ul>
        <div className="uc-total"><span>Prvních {TRIAL_DAYS} dní</span><strong>0 Kč</strong></div>
        <small>Poplatky za platby kartou účtuje SumUp zvlášť.</small>
      </section>
      <div className="uc-start">
        <form onSubmit={event => {
          event.preventDefault();
          if (marketing) {
            void fetch('/api/account/reminder', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: email.trim(), consent: true }),
              keepalive: true,
            }).catch(() => undefined);
          }
          onContinue();
         }}>
          <label htmlFor="trial-email">Váš e-mail</label>
          <div>
            <input id="trial-email" type="email" autoComplete="email" required placeholder="vas@email.cz"
              value={email} onChange={event => onEmail(event.target.value)} />
            <button type="submit" className="uc-primary">Zkusit {TRIAL_DAYS} dní zdarma <ArrowRight size={18} aria-hidden /></button>
          </div>
          {!billingPending && <label className="uc-reminder">
            <input type="checkbox" checked={marketing} onChange={event => setMarketing(event.target.checked)} />
            <span>{reminderConsent} Souhlas potvrdím a můžu odvolat odkazem v e-mailu.{' '}
              <a href="/ochrana-osobnich-udaju" target="_blank" rel="noopener noreferrer">Ochrana údajů</a>
            </span>
          </label>}
        </form>
        <p>K registraci potřebujete IČO. {billingPending ? <>Platby zatím nejsou spuštěné. Kartu nepotřebujete a bez objednávky nic nezaplatíte.</> : <>Po ověření e-mailu vyberete období a zadáte kartu. Po {TRIAL_DAYS} dnech se předplatné automaticky obnoví. Když ho zrušíte dřív, nic neplatíte.</>}</p>
        <div className="uc-help" ref={help}>
          <button type="button" onClick={onLogin}>Už mám účet</button>
          <button
            type="button"
            className="uc-help-toggle"
            aria-expanded={helpOpen}
            aria-controls="trial-help"
            onClick={() => setHelpOpen(open => !open)}
          >
            {helpOpen ? <X size={17} aria-hidden /> : <HelpCircle size={17} aria-hidden />}
            Pomoc a podpora
          </button>
          <div id="trial-help" className="uc-help-panel" hidden={!helpOpen}>
            <p><strong>Potřebuji novou pokladnu?</strong> Stačí telefon, tablet nebo počítač s prohlížečem.</p>
            <p><strong>Kde zruším předplatné?</strong> V nastavení účtu v části Předplatné.</p>
            <a href="mailto:info@uctarna.eu">Napsat podpoře</a>
          </div>
        </div>
      </div>
    </div>
  );
}
