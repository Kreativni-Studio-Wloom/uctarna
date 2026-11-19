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

export async function sendServiceEmail(msg: { to: string; subject: string; html: string; text: string }) {
  const smtp = getSmtpConfig();
  await getTransporter().sendMail({
    from: smtp.from,
    to: msg.to,
    subject: msg.subject,
    ...withLegalEmailFooter({ html: msg.html, text: msg.text }),
  });
}
