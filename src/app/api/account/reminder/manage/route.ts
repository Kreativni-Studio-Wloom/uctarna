import { manageReminder } from '@/lib/server/trialReminder';

function page(message: string, button?: string) {
  return new Response(`<!doctype html><html lang="cs"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Účtárna · Připomínka</title><body style="background:#5a189a;color:white;font:18px/1.5 system-ui;max-width:480px;margin:12vh auto;padding:24px">
    <h1>Účtárna</h1><p>${message}</p>
    ${button ? '<form method="post"><button style="background:#ffc83d;color:#24103a;font:inherit;border:0;border-radius:12px;padding:12px 20px">' + button + '</button></form>' : ''}
    </body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

// Mail scanners may prefetch links. Only a POST may change consent.
async function handle(request: Request) {
  const params = new URL(request.url).searchParams;
  const stop = params.has('stop');
  const token = params.get(stop ? 'stop' : 'confirm');
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return page('Odkaz není platný.');
  if (request.method === 'GET') return stop
    ? page('Chcete zrušit e-mailovou připomínku?', 'Odhlásit připomínku')
    : page('Pokud aktivaci nedokončíte, pošleme vám jednu obchodní připomínku e-mailem. Souhlas můžete kdykoli odvolat odkazem ve zprávě.', 'Potvrdit souhlas');
  const ok = await manageReminder(token, stop);
  return page(!ok ? 'Tento odkaz už není platný.' : stop ? 'Připomínka je odhlášená.' : 'Souhlas je potvrzený. Děkujeme.');
}

export { handle as GET, handle as POST };
