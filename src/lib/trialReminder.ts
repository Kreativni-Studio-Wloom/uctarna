import { BILLING_PLANS, TRIAL_DAYS } from './billingPlan';

export const reminderConsent = 'Chci od Účtárny e-mailem jednu obchodní připomínku, pokud nedokončím aktivaci předplatného.';
export const day = 86_400_000;

export function reminderMessage(base: string, token: string, registered: boolean) {
  const { month, year } = BILLING_PLANS;
  const daily = (year.priceCzk / 365).toFixed(2).replace('.', ',');
  const url = base + (registered ? '/?login=1' : '/?registrace=1');
  const unsubscribeUrl = base + '/api/account/reminder/manage?stop=' + token;
  const title = 'Od první kávy po večerní uzávěrku';
  const lines = [
    'Ráno načtete kód telefonem, přijmete QR platbu a zákazníkovi přidáte razítko na věrnostní kartu v mobilu. Večer vidíte tržby podle způsobu platby.',
    '„Co se dnes prodávalo nejvíc?“ Zeptejte se AI agenta Claude přímo v pokladně. Přístup do prodejny řídíte vy a účet můžete chránit druhým faktorem.',
    'Vše v jednom za ' + daily + ' Kč denně při roční platbě ' + year.priceFormatted + '. Oproti měsíční platbě ' + month.priceFormatted + ' ušetříte za rok ' + (month.priceCzk * 12 - year.priceCzk) + ' Kč.',
    'Prvních ' + TRIAL_DAYS + ' dní máte zdarma. K aktivaci potřebujete kartu. Poté se předplatné automaticky obnoví podle zvolené platby. Když ho zrušíte před koncem zkoušky, nic neplatíte.',
  ];
  const label = registered ? 'Přihlásit se a pokračovat' : 'Pokračovat v registraci';
  const note = 'Obchodní sdělení na základě vašeho souhlasu při registraci do Účtárny.';
  return {
    subject: 'Účtárna • Připomínka na přání – ' + TRIAL_DAYS + ' dní na vyzkoušení',
    unsubscribeUrl,
    text: [title, ...lines, label + ' ' + url, note, 'Odhlásit připomínky ' + unsubscribeUrl].join('\n\n'),
    html: `<div style="max-width:540px;margin:auto;padding:26px;background:#5a189a;color:white;font:16px/1.5 Arial,sans-serif;border-radius:20px">
      <strong>Účtárna</strong><h1 style="color:#ffc83d;line-height:1.12">${title}</h1>
      ${lines.map(line => '<p>' + line + '</p>').join('')}
      <a style="display:inline-block;background:#ffc83d;color:#24103a;padding:12px 18px;border-radius:12px;font-weight:bold" href="${url}">${label}</a>
      <p style="font-size:13px">${note} <a style="color:white" href="${unsubscribeUrl}">Odhlásit připomínky</a></p></div>`,
  };
}
