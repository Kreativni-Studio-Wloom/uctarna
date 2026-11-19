import { NextRequest, NextResponse } from 'next/server';
import nodemailer, { type Transporter } from 'nodemailer';
import { getSmtpConfig, SmtpConfigError } from '@/lib/smtp-config';
import { authenticate } from '@/lib/eet/http';
import { withLegalEmailFooter } from '@/lib/legal';

const MAX_RECIPIENTS = 5;
const MAX_BODY_CHARS = 2_000_000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const runtime = 'nodejs';

let transporter: Transporter | null = null;

function getTransporter() {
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
      auth: {
        user: smtp.user,
        pass: smtp.pass,
      },
      tls: {
        rejectUnauthorized: true,
      },
    });
  }

  return transporter;
}

// Endpoint pouze předá hotový HTML/text e-mail přes SMTP – bez Firestore dotazů.
export async function POST(request: NextRequest) {
  try {
    // Jen přihlášený uživatel – jinak by šlo přes náš SMTP posílat cokoli komukoli.
    const uid = await authenticate(request);
    if (!uid) {
      return NextResponse.json({ error: 'Přihlaste se znovu' }, { status: 401 });
    }

    const body = await request.json();
    const { to, subject, html, text } = body;

    const recipients = String(to ?? '')
      .split(/[,;]/)
      .map((r) => r.trim())
      .filter(Boolean);
    if (
      recipients.length > MAX_RECIPIENTS ||
      recipients.some((r) => !EMAIL_RE.test(r)) ||
      String(subject ?? '').length > 300 ||
      String(html ?? '').length + String(text ?? '').length > MAX_BODY_CHARS
    ) {
      return NextResponse.json({ error: 'Neplatní příjemci nebo příliš velký e-mail' }, { status: 400 });
    }

    if (!to || !subject || (!html && !text)) {
      return NextResponse.json(
        { error: 'Chybí povinné parametry: to, subject, html nebo text' },
        { status: 400 }
      );
    }

    const smtp = getSmtpConfig();
    const userInfo = await getTransporter().sendMail({
      from: smtp.from,
      to: recipients,
      subject,
      ...withLegalEmailFooter({ html, text }),
    });

    return NextResponse.json({
      success: true,
      message: 'Email byl úspěšně odeslán přes SMTP server',
      messageId: userInfo.messageId,
    });
  } catch (error) {
    if (error instanceof SmtpConfigError) {
      console.error('❌ send-email API: SMTP není nakonfigurováno, chybí:', error.missing.join(', '));
      return NextResponse.json(
        { error: 'Odesílání e-mailů není na serveru nakonfigurováno. Kontaktujte správce.' },
        { status: 500 }
      );
    }

    console.error('❌ Error in send-email API:', error);

    const message = error instanceof Error ? error.message : 'Neznámá chyba';
    return NextResponse.json(
      { error: `Chyba při odesílání emailu přes SMTP: ${message}` },
      { status: 500 }
    );
  }
}
