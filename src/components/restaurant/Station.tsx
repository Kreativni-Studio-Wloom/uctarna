'use client';

import React, { useEffect, useState } from 'react';
import { Check, CheckCheck, Clock, Utensils, Play, Printer } from 'lucide-react';
import type { Line, Live } from '@/lib/restaurant/model';

const stages = {
  sent: {
    label: 'Čeká na přípravu',
    action: 'Začít',
    next: 'preparing',
    icon: Play,
    color: 'text-blue-700 dark:text-blue-300',
    dot: 'bg-blue-500',
    button: 'bg-blue-50 text-blue-800 hover:bg-blue-100 dark:bg-blue-400/15 dark:text-blue-200',
  },
  preparing: {
    label: 'V přípravě',
    action: 'Hotovo',
    next: 'ready',
    icon: Check,
    color: 'text-amber-800 dark:text-amber-300',
    dot: 'bg-amber-500',
    button: 'bg-amber-100 text-amber-900 hover:bg-amber-200 dark:bg-amber-400/15 dark:text-amber-200',
  },
  ready: {
    label: 'K výdeji',
    action: 'Vydat',
    next: 'served',
    icon: Utensils,
    color: 'text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-500',
    button: 'bg-emerald-700 text-white hover:bg-emerald-800 dark:bg-emerald-400/20 dark:text-emerald-200',
  },
} as const;
type Stage = keyof typeof stages;
type WorkItem = Line & { status: Stage };
type Filter = Stage | 'all';

function printOrder(button: HTMLButtonElement) {
  const section = button.closest('section')!;
  section.classList.add('restaurant-print');
  try {
    window.print();
  } finally {
    section.classList.remove('restaurant-print');
  }
}

export default function Station({
  state,
  station,
  busy,
  change,
}: {
  state: Live;
  station: Line['station'];
  busy: boolean;
  change: (action: string, data: object) => Promise<void>;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const places = new Map(
    state.rooms.flatMap((room) =>
      room.objects.map((f) => [f.id, { room: room.name, name: f.name }] as const),
    ),
  );
  const counts = { all: 0, sent: 0, preparing: 0, ready: 0 };
  const tables = new Map<string, Map<string, WorkItem[]>>();
  // Keep the original print batches within each table, even after moving part of an order.
  for (const { table, line } of (state.tickets ?? [])
    .filter((t) => t.line.station === station)
    .sort((a, b) => a.line.at - b.line.at)) {
    if (line.status === 'served' || line.status === 'pending') continue;
    const orders = tables.get(table) ?? new Map<string, WorkItem[]>();
    const items = orders.get(line.round) ?? [];
    if (
      !line.parentItemId ||
      !items.some((l) => l.itemId === line.parentItemId && l.status === line.status)
    ) {
      counts.all++;
      counts[line.status]++;
    }
    items.push({ ...line, status: line.status });
    orders.set(line.round, items);
    tables.set(table, orders);
  }

  const advance = (items: WorkItem[]) =>
    change('stage', {
      ...(items.length === 1 ? { item: items[0].itemId } : { selected: items.map((item) => item.itemId) }),
      stage: stages[items[0].status].next,
    });
  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h2 className="sr-only text-xl font-bold tracking-tight sm:not-sr-only sm:text-xl">
          {station === 'bar' ? 'Bar' : 'Kuchyně'}
        </h2>
        <div
          role="group"
          aria-label="Stav položek"
          className="grid w-full grid-cols-2 gap-1 sm:flex sm:w-auto sm:flex-wrap"
        >
          {(['all', 'sent', 'preparing', 'ready'] as const).map((id) => (
            <button
              key={id}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className="flex items-center justify-center gap-2 rounded-xl px-1 text-xs font-medium text-gray-600 hover:bg-gray-100 aria-pressed:bg-brand-100 aria-pressed:text-brand-800 sm:px-3 sm:text-sm dark:text-gray-300 dark:hover:bg-gray-800 dark:aria-pressed:bg-brand-400/15 dark:aria-pressed:text-brand-200"
            >
              {id !== 'all' && <span className={'h-2 w-2 rounded-full ' + stages[id].dot} />}
              {id === 'all' ? 'Vše' : stages[id].label}
              <span className="tabular-nums opacity-80">{counts[id]}</span>
            </button>
          ))}
        </div>
      </div>
      {!counts[filter] && (
        <div className="flex min-h-[40dvh] flex-col items-center justify-center gap-3 text-center">
          <CheckCheck size={36} className="text-emerald-600" />
          <h3 className="text-lg font-semibold">
            {counts.all ? 'V tomto stavu nejsou žádné položky' : 'Vše je vydáno'}
          </h3>
          {counts.all ? (
            <button
              onClick={() => setFilter('all')}
              className="font-medium text-brand-700 dark:text-brand-300"
            >
              Zobrazit vše
            </button>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Nové objednávky se tu zobrazí automaticky.
            </p>
          )}
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] items-start gap-4">
        {[...tables].map(([table, orders]) => {
          const place = places.get(table);
          const visible = [...orders].filter(
            ([, items]) => filter === 'all' || items.some((l) => l.status === filter),
          );
          if (!visible.length) return null;
          return (
            <article
              key={table}
              className="min-w-0 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900"
            >
              <header className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-3">
                <h3 className="break-words text-xl font-bold">{place?.name ?? 'Stůl'}</h3>
                <span className="text-sm text-gray-500 dark:text-gray-400">{place?.room}</span>
              </header>
              {visible.map(([round, items]) => {
                const at = items[0].at;
                const minutes = Math.max(0, Math.floor((now - at) / 60000));
                const BatchIcon = stages[items[0].status].icon;
                const dishes = items.filter(
                  (i) => !i.parentItemId || !items.some((p) => p.itemId === i.parentItemId),
                ).length;
                const together = dishes > 1 && items.every((l) => l.status === items[0].status);
                return (
                  <section key={round} className="border-t border-gray-100 dark:border-gray-800">
                    <h3 className="hidden print:block">
                      {place?.name} · {place?.room}
                    </h3>
                    <div className="flex items-center gap-2 bg-gray-50 pl-4 pr-1 text-sm tabular-nums dark:bg-gray-800">
                      <Clock size={15} className="text-gray-500 dark:text-gray-400" />
                      <time className="font-semibold">
                        {new Date(at).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}
                      </time>
                      <span
                        className={
                          minutes >= state.wait
                            ? 'font-semibold text-red-700 dark:text-red-300'
                            : 'text-gray-500 dark:text-gray-400'
                        }
                      >
                        · {minutes ? minutes + ' min' : 'Právě teď'}
                      </span>
                      <button
                        className="ml-auto grid place-items-center rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 print:hidden"
                        aria-label="Vytisknout objednávku"
                        title="Vytisknout objednávku"
                        onClick={(e) => printOrder(e.currentTarget)}
                      >
                        <Printer size={17} />
                      </button>
                    </div>
                    <ul className="divide-y divide-gray-100 px-4 dark:divide-gray-800">
                      {items.map((item) => {
                        const step = stages[item.status];
                        const Icon = step.icon;
                        const hidden = filter !== 'all' && item.status !== filter;
                        const parent = item.parentItemId && items.find((l) => l.itemId === item.parentItemId);
                        if (parent && parent.status === item.status) return null;
                        const sides = items.filter(
                          (l) => l.parentItemId === item.itemId && l.status === item.status,
                        );
                        return (
                          <li
                            key={item.itemId}
                            className={(hidden ? 'hidden print:flex' : 'flex') + ' items-center gap-2 py-3'}
                          >
                            <div className="min-w-0 flex-1">
                              <p className="break-words font-semibold leading-snug">
                                {item.parentItemId ? '+ ' : ''}
                                {item.quantity.toLocaleString('cs-CZ')}× {item.productName}
                              </p>
                              {parent && (
                                <p className="break-words text-xs text-gray-500 dark:text-gray-400">
                                  K položce „{parent.productName}“
                                </p>
                              )}
                              {sides.map((side) => (
                                <p
                                  key={side.itemId}
                                  className="mt-1 break-words pl-2 text-sm font-medium text-brand-700 dark:text-brand-300"
                                >
                                  + {side.quantity}× {side.productName}
                                </p>
                              ))}
                              {item.note && (
                                <p className="my-1 break-words border-l-2 border-amber-400 pl-2 text-sm font-medium text-amber-900 dark:text-amber-200">
                                  {item.note}
                                </p>
                              )}
                              <p
                                className={'mt-1 flex items-center gap-1.5 text-xs font-medium ' + step.color}
                              >
                                <span className={'h-2 w-2 rounded-full ' + step.dot} />
                                {step.label}
                              </p>
                            </div>
                            <button
                              disabled={busy}
                              onClick={() => advance([item, ...sides])}
                              aria-label={step.action + ' · ' + item.productName}
                              className={
                                'flex min-w-24 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold disabled:opacity-50 print:hidden ' +
                                step.button
                              }
                            >
                              <Icon size={16} />
                              {step.action}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {together && (
                      <div className="px-4 pb-4 print:hidden">
                        <button
                          disabled={busy}
                          onClick={() => advance(items)}
                          className="flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:hover:bg-gray-800"
                        >
                          <BatchIcon size={16} />
                          {
                            {
                              sent: 'Začít připravovat vše',
                              preparing: 'Vše připraveno',
                              ready: 'Vydat vše',
                            }[items[0].status]
                          }{' '}
                          ({dishes})
                        </button>
                      </div>
                    )}
                  </section>
                );
              })}
            </article>
          );
        })}
      </div>
      <style>
        {
          '@media print{body:has(.restaurant-print) *{visibility:hidden}.restaurant-print,.restaurant-print *{visibility:visible!important}.restaurant-print{position:absolute;top:0;left:0;width:100%}}'
        }
      </style>
    </div>
  );
}
