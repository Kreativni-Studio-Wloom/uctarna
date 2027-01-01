import type { Bill, Line, Ticket } from './model';

export function readyOrderCounts(tickets: Ticket[] = []) {
  const orders = { kitchen: new Set<string>(), bar: new Set<string>() };
  for (const { table, line } of tickets) {
    // Match the order groups on the station screen, including after a table move.
    if (line.status === 'ready') orders[line.station].add(JSON.stringify([table, line.round]));
  }
  return { kitchen: orders.kitchen.size, bar: orders.bar.size };
}

export function tableAttention(bills: Bill[], now: number, limit: number, prepaid: Line[] = []) {
  const lines = bills.flatMap((b) => b.lines).concat(prepaid);
  const reasons: { label: string; minutes: number; time: string; late: boolean }[] = [];
  function add(label: string, dates: (number | undefined)[], onlyLate = false) {
    if (!dates.length) return;
    const start = Math.min(...dates.filter((v): v is number => !!v && Number.isFinite(v)));
    const minutes = Math.max(0, Math.floor((now - start) / 60000));
    const late = limit > 0 && minutes >= limit;
    if (onlyLate && !late) return;
    const time = !Number.isFinite(start) ? '' : minutes ? minutes + ' min' : '< 1 min';
    reasons.push({ label, minutes, time, late });
  }
  add(
    'Potvrdit objednávku',
    bills.filter((b) => b.guest && !b.waiter).map((b) => b.created),
  );
  add(
    'Hosté chtějí zaplatit',
    bills.filter((b) => b.paying).map((b) => b.payingAt),
  );
  add(
    'Připraveno k výdeji',
    lines.filter((l) => l.status === 'ready').map((l) => l.changed),
  );
  add(
    'Čekání na přípravu',
    lines.filter((l) => l.status === 'sent' || l.status === 'preparing').map((l) => l.at),
    true,
  );
  return reasons.sort((a, b) => b.minutes - a.minutes);
}
