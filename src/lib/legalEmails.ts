import { LEGAL_LINKS, OPERATOR, TERMS_VERSION, absoluteLegalUrl, RETENTION_YEARS } from '@/lib/legal';

/* Texty servisních e-mailů (čisté funkce, testovatelné). */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const wrap = (inner: string) =>
  `<!doctype html><html lang="cs"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#faf5ff;font:16px/1.6 Arial,sans-serif;color:#24103a">
<div style="margin:0 auto;max-width:520px;border:1px solid #e8e3ef;border-radius:20px;overflow:hidden;background:white">
<div style="padding:18px 26px;background:#5a189a;color:white;font-size:23px;font-weight:bold">Účtárna<span style="color:#ffc83d">.</span></div>
<div style="padding:12px 26px 20px">${inner}</div></div></body></html>`;

export function accountActionEmail(action: 'reset' | 'change', url: string) {
  const reset = action === 'reset';
  const subject = reset ? 'Obnova hesla do Účtárny' : 'Potvrďte novou adresu pro Účtárnu';
  const label = reset ? 'Nastavit nové heslo' : 'Potvrdit novou adresu';
  const message = reset
    ? 'Přišla nám žádost o obnovu hesla. Po otevření odkazu si zvolíte nové heslo.'
    : 'Tato adresa má nově sloužit k přihlášení do Účtárny. Změnu dokončíte potvrzením na následující stránce.';
  const warning = 'Odkaz je jednorázový. Nikomu ho nepřeposílejte. Pokud jste o změnu nežádali, zprávu ignorujte.';
  return {
    subject,
    html: wrap(`<h1 style="font-size:23px;line-height:1.2">${subject}</h1><p>${message}</p>
<p style="margin:24px 0"><a style="display:inline-block;background:#ffc83d;color:#24103a;padding:12px 20px;border-radius:24px;text-decoration:none;font-weight:bold" href="${esc(url)}">${label}</a></p>
<p style="font-size:14px">${warning}</p>`),
    text: `${message}\n\n${label}\n${url}\n\n${warning}`,
  };
}

export function securityEmail(message: string) {
  const subject = 'Zabezpečení vašeho účtu v Účtárně';
  const advice = 'Nepoznáváte tuto aktivitu? Otevřete ručně app.uctarna.eu, změňte si heslo a zkontrolujte přístupové klíče a přihlášená zařízení.';
  return {
    subject,
    html: wrap(`<h1 style="font-size:23px;line-height:1.2">${subject}</h1><p>${esc(message)}</p><p>${advice}</p>`),
    text: `${message}\n\n${advice}`,
  };
}

const link = (path: string, label: string) =>
  `<a href="${absoluteLegalUrl(path)}" style="color:#7e22ce">${esc(label)}</a>`;

const docLinksHtml = () =>
  `<ul>
<li>${link(LEGAL_LINKS.terms, 'Podmínky užívání služby')}</li>
<li>${link(LEGAL_LINKS.dpa, 'Zpracovatelská smlouva')} a ${link(LEGAL_LINKS.subprocessors, 'Seznam subzpracovatelů')}</li>
<li>${link(LEGAL_LINKS.privacy, 'Zásady ochrany osobních údajů')}</li>
</ul>`;

const docLinksText = () =>
  [
    `Podmínky užívání: ${absoluteLegalUrl(LEGAL_LINKS.terms)}`,
    `Zpracovatelská smlouva: ${absoluteLegalUrl(LEGAL_LINKS.dpa)}`,
    `Subzpracovatelé: ${absoluteLegalUrl(LEGAL_LINKS.subprocessors)}`,
    `Ochrana osobních údajů: ${absoluteLegalUrl(LEGAL_LINKS.privacy)}`,
  ].join('\n');

export function welcomeEmail(p: { ico: string; companyName: string | null; acceptedAt: Date }) {
  const when = p.acceptedAt.toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' });
  const who = p.companyName ? `${p.companyName} (IČO ${p.ico})` : `IČO ${p.ico}`;
  return {
    subject: 'Vítejte v Účtárně – potvrzení registrace',
    html: wrap(
      `<p>Dobrý den,</p>
<p>děkujeme za registraci do pokladní aplikace <strong>Účtárna</strong>. Účet je založen pro podnikatele ${esc(who)}.</p>
<p>Dne ${esc(when)} jste odsouhlasili <strong>Podmínky užívání služby ve verzi ${TERMS_VERSION}</strong> včetně Zpracovatelské smlouvy. Znění, které pro vás platí, najdete zde:</p>
${docLinksHtml()}
<p>Svá data si můžete kdykoli stáhnout nebo účet smazat v aplikaci v nabídce účtu → Nastavení uživatele.</p>
<p>S pozdravem<br>${esc(OPERATOR.name)}, Účtárna</p>`
    ),
    text: `Dobrý den,

děkujeme za registraci do pokladní aplikace Účtárna. Účet je založen pro podnikatele ${who}.

Dne ${when} jste odsouhlasili Podmínky užívání služby ve verzi ${TERMS_VERSION} včetně Zpracovatelské smlouvy:
${docLinksText()}

Svá data si můžete kdykoli stáhnout nebo účet smazat v aplikaci v nabídce účtu → Nastavení uživatele.

S pozdravem
${OPERATOR.name}, Účtárna`,
  };
}

export function verificationEmail(p: { code: string }) {
  return {
    subject: `${p.code} je váš ověřovací kód do Účtárny`,
    html: wrap(
      `<p>Dobrý den,</p>
<p>pro potvrzení e-mailu zadejte v Účtárně tento kód:</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:4px;text-align:center;background:#faf5ff;color:#5a189a;padding:14px;border-radius:12px">${esc(p.code)}</p>
<p>Platí 30 minut. Pokud jste si účet nezakládali, zprávu ignorujte.</p>`
    ),
    text: `Dobrý den,

pro potvrzení e-mailu zadejte v Účtárně tento kód: ${p.code}

Platí 30 minut. Pokud jste si účet nezakládali, zprávu ignorujte.`,
  };
}

export function inactivityWarningEmail(p: { deleteOn: Date }) {
  const date = p.deleteOn.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' });
  return {
    subject: 'Váš neaktivní účet v Účtárně bude smazán',
    html: wrap(
      `<p>Dobrý den,</p>
<p>k vašemu účtu v pokladní aplikaci <strong>Účtárna</strong> se nikdo nepřihlásil ${RETENTION_YEARS} let. Podle čl. 3.6 Podmínek užívání ho <strong>${esc(date)}</strong> i se všemi daty smažeme.</p>
<p>Pokud chcete účet zachovat, stačí se do té doby <a href="${OPERATOR.web}" style="color:#7e22ce">přihlásit</a>. Pokud ho nepotřebujete, nemusíte nic dělat. Před smazáním si můžete data stáhnout v nabídce účtu → Nastavení uživatele → Stáhnout moje data.</p>
<p>S pozdravem<br>${esc(OPERATOR.name)}, Účtárna</p>`
    ),
    text: `Dobrý den,

k vašemu účtu v pokladní aplikaci Účtárna se nikdo nepřihlásil ${RETENTION_YEARS} let. Podle čl. 3.6 Podmínek užívání ho ${date} i se všemi daty smažeme.

Pokud chcete účet zachovat, stačí se do té doby přihlásit na ${OPERATOR.web}. Před smazáním si můžete data stáhnout v nabídce účtu → Nastavení uživatele → Stáhnout moje data.

S pozdravem
${OPERATOR.name}, Účtárna`,
  };
}

export function termsChangeEmail(p: { newVersion: string; effectiveFrom: string; summary: string[] }) {
  const items = p.summary.map((s) => `<li>${esc(s)}</li>`).join('');
  return {
    subject: `Změna podmínek Účtárny od ${p.effectiveFrom}`,
    html: wrap(
      `<p>Dobrý den,</p>
<p>od <strong>${esc(p.effectiveFrom)}</strong> platí nová verze ${esc(p.newVersion)} Podmínek užívání služby Účtárna a souvisejících dokumentů. Hlavní změny:</p>
<ul>${items}</ul>
${docLinksHtml()}
<p>Pokud se změnou nesouhlasíte, můžete smlouvu do dne účinnosti bez sankce vypovědět smazáním účtu nebo e-mailem na <a href="mailto:${OPERATOR.email}">${OPERATOR.email}</a> (čl. 12.2 podmínek). Předchozí znění najdete v ${link(LEGAL_LINKS.archive, 'archivu verzí')}.</p>
<p>S pozdravem<br>${esc(OPERATOR.name)}, Účtárna</p>`
    ),
    text: `Dobrý den,

od ${p.effectiveFrom} platí nová verze ${p.newVersion} Podmínek užívání služby Účtárna a souvisejících dokumentů. Hlavní změny:
${p.summary.map((s) => `- ${s}`).join('\n')}

${docLinksText()}

Pokud se změnou nesouhlasíte, můžete smlouvu do dne účinnosti bez sankce vypovědět smazáním účtu nebo e-mailem na ${OPERATOR.email} (čl. 12.2 podmínek). Předchozí znění: ${absoluteLegalUrl(LEGAL_LINKS.archive)}

S pozdravem
${OPERATOR.name}, Účtárna`,
  };
}
