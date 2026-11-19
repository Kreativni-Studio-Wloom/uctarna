/*
 * Oznámení změny podmínek všem uživatelům (Podmínky čl. 12.1: nejméně 30 dní před účinností).
 * NESPOUŠTĚT bez rozhodnutí provozovatele. Výchozí režim je zkušební (nic neodešle):
 *
 *   npx tsx --conditions=react-server scripts/notify-terms-change.ts \
 *     --version 1.1 --effective "1. 3. 2027" --summary "Zavádíme placený tarif|Nový subzpracovatel X"
 *
 * Skutečné odeslání: přidat `--send`. Potřebuje FIREBASE_SERVICE_ACCOUNT_KEY a SMTP_* v prostředí
 * (např. `vercel env pull .env.local` a `set -a; source .env.local; set +a`).
 * Odeslané adresy zapisuje do termsNotifications/{verze}_{uid}, opakované spuštění je nepošle znovu.
 */
import { parseArgs } from 'node:util';
import { Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '../src/lib/firebase-admin';
import { sendServiceEmail } from '../src/lib/mailer';
import { termsChangeEmail } from '../src/lib/legalEmails';

const { values } = parseArgs({
  options: {
    version: { type: 'string' },
    effective: { type: 'string' },
    summary: { type: 'string' },
    send: { type: 'boolean', default: false },
    limit: { type: 'string' },
  },
});

if (!values.version || !values.effective || !values.summary) {
  console.error('Použití: --version <x.y> --effective "<d. m. rrrr>" --summary "změna 1|změna 2" [--send] [--limit N]');
  process.exit(1);
}

const summary = values.summary.split('|').map((s) => s.trim()).filter(Boolean);
const limit = values.limit ? Number(values.limit) : Infinity;
const mail = termsChangeEmail({ newVersion: values.version, effectiveFrom: values.effective, summary });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log(`Předmět: ${mail.subject}\n\n${mail.text}\n`);
  let total = 0;
  let sent = 0;
  let skipped = 0;
  let pageToken: string | undefined;
  do {
    const page = await adminAuth.listUsers(1000, pageToken);
    pageToken = page.pageToken;
    for (const u of page.users) {
      if (!u.email || u.disabled) continue;
      total++;
      if (sent >= limit) continue;
      const logRef = adminDb.collection('termsNotifications').doc(`${values.version}_${u.uid}`);
      if ((await logRef.get()).exists) {
        skipped++;
        continue;
      }
      if (!values.send) continue;
      try {
        await sendServiceEmail({ to: u.email, ...mail });
        await logRef.set({ uid: u.uid, email: u.email, version: values.version, sentAt: Timestamp.now() });
        sent++;
        await sleep(1000); // šetrně k SMTP Seznam.cz
      } catch (e) {
        console.error('Nepodařilo se odeslat', u.email, e instanceof Error ? e.message : e);
      }
    }
  } while (pageToken);

  console.log(values.send ? `Odesláno ${sent}, už dříve ${skipped}, uživatelů s e-mailem ${total}.` : `ZKUŠEBNÍ REŽIM: odeslalo by se ${total - skipped} e-mailů (bez --send nic neodesláno).`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
