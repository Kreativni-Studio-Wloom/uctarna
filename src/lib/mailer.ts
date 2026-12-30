import 'server-only';
import nodemailer, { type Transporter } from 'nodemailer';
import { getSmtpConfig } from '@/lib/smtp-config';
import { withLegalEmailFooter } from '@/lib/legal';

/* Servisní e-maily provozovatele (registrace, retence, změna podmínek). */

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!transporter) {
    const smtp = getSmtpConfig();
    transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: true,
      pool: true,
      maxConnections: 1,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
      auth: { user: smtp.user, pass: smtp.pass },
      tls: { rejectUnauthorized: true },
    });
  }
  return transporter;
}

export async function sendServiceEmail(msg: { to: string; subject: string; html: string; text: string; unsubscribeUrl?: string }) {
  const content = {
    to: msg.to,
    subject: msg.subject,
    ...(msg.unsubscribeUrl ? { headers: {
      'List-Unsubscribe': '<' + msg.unsubscribeUrl + '>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    } } : {}),
    ...withLegalEmailFooter({ html: msg.html, text: msg.text }),
  };
  // Nikdy nevypisovat původní chybu poskytovatele, může obsahovat adresu a odkaz.
  try {
    if (process.env.RESEND_API_KEY) {
      const from = process.env.RESEND_FROM?.trim();
      if (!from) throw new Error();
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, ...content }),
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error();
      return;
    }
    await getTransporter().sendMail({ from: getSmtpConfig().from, ...content });
  } catch {
    throw new Error('Doručení servisního e-mailu se nezdařilo.');
  }
}

/**
 * E-mail zákazníkovi věrnostního programu: odesílatelem je obchod „přes Účtárnu“, odpověď míří do obchodu.
 * Patičku (kdo píše, odhlášení) si skládá volající, proto se nepřidává patička provozovatele.
 */
export async function sendCustomerEmail(msg: { to: string; subject: string; html: string; text: string; fromName: string; replyTo?: string; unsubscribeUrl?: string }) {
  const smtp = getSmtpConfig();
  const address = /<([^>]+)>/.exec(smtp.from)?.[1] ?? smtp.from;
  // Jméno obchodu píše podnik; odstranit znaky, které by rozbily hlavičku.
  const name = msg.fromName.replace(/[\r\n"<>\\]/g, ' ').trim().slice(0, 60);
  await getTransporter().sendMail({
    from: { name, address },
    to: msg.to,
    ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
    subject: msg.subject.replace(/[\r\n]/g, ' ').slice(0, 200),
    html: msg.html,
    text: msg.text,
    ...(msg.unsubscribeUrl ? { headers: { 'List-Unsubscribe': `<${msg.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}),
  });
}
