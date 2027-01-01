'use client';

import React, { useMemo, useState } from 'react';
import { LayoutGrid, X } from 'lucide-react';
import { CANVAS_H, CANVAS_W, PRESET_BY_TYPE, type RowGeneratorConfig } from './types';

interface RowGeneratorModalProps {
  defaultStartNumber: number;
  onGenerate: (config: RowGeneratorConfig) => void;
  onClose: () => void;
}

const TABLE_TYPES: RowGeneratorConfig['type'][] = ['square', 'round', 'long', 'oval', 'seat'];

const inputCls =
  'w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500';
const labelCls = 'block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1';

export const RowGeneratorModal: React.FC<RowGeneratorModalProps> = ({
  defaultStartNumber,
  onGenerate,
  onClose,
}) => {
  const [config, setConfig] = useState<RowGeneratorConfig>({
    prefix: '',
    startNumber: defaultStartNumber,
    rows: 2,
    cols: 4,
    type: 'square',
    seats: 4,
    w: PRESET_BY_TYPE.square.defaultW,
    h: PRESET_BY_TYPE.square.defaultH,
    gapX: 56,
    gapY: 56,
    startX: 160,
    startY: 160,
    angle: 0,
  });

  const handleTypeChange = (nextType: RowGeneratorConfig['type']) => {
    const preset = PRESET_BY_TYPE[nextType];
    setConfig((prev) => ({
      ...prev,
      type: nextType,
      w: preset.defaultW,
      h: preset.defaultH,
      seats: preset.defaultSeats,
      gapX: nextType === 'seat' ? 18 : 56,
      gapY: nextType === 'seat' ? 24 : 56,
    }));
  };

  const summary = useMemo(() => {
    const totalTables = config.rows * config.cols;
    const totalSeats = totalTables * (config.type === 'seat' ? 1 : config.seats);
    const maxX = config.startX + (config.cols - 1) * (config.w + config.gapX) + config.w / 2;
    const maxY = config.startY + (config.rows - 1) * (config.h + config.gapY) + config.h / 2;
    const overflows = maxX > CANVAS_W - 12 || maxY > CANVAS_H - 12;
    const firstLabel = `${config.prefix}${config.startNumber}`.trim();
    const lastLabel = `${config.prefix}${config.startNumber + totalTables - 1}`.trim();
    return { totalTables, totalSeats, overflows, firstLabel, lastLabel };
  }, [config]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onGenerate(config);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Přidat řady stolů"
    >
      <div className="flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-900">
        <header className="flex items-center justify-between border-b border-gray-200 px-5 py-4 dark:border-gray-700">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-100 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
              <LayoutGrid className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                Přidat řady stolů
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Stoly a barová místa se očíslují automaticky.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavřít"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-xl text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="min-h-0 space-y-4 overflow-y-auto p-5">
          {/* Typ */}
          <div>
            <span className={labelCls}>Typ prvku</span>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {TABLE_TYPES.map((t) => {
                const active = config.type === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handleTypeChange(t)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                      active
                        ? 'border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-900/30 dark:text-brand-300'
                        : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
                    }`}
                  >
                    {PRESET_BY_TYPE[t].shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Číslování */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className={labelCls}>Prefix názvu (volitelné)</span>
              <input
                type="text"
                maxLength={16}
                placeholder="např. Stůl , T, Z"
                value={config.prefix}
                onChange={(e) => setConfig((p) => ({ ...p, prefix: e.target.value }))}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className={labelCls}>Začít od čísla</span>
              <input
                type="number"
                min={1}
                max={999}
                value={config.startNumber}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, startNumber: Math.max(1, Number(e.target.value) || 1) }))
                }
                className={inputCls}
              />
            </label>
          </div>

          {/* Mřížka a místa */}
          <div className="grid grid-cols-3 gap-3">
            <label className="block">
              <span className={labelCls}>Počet řad</span>
              <input
                type="number"
                min={1}
                max={12}
                value={config.rows}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, rows: Math.min(12, Math.max(1, Number(e.target.value) || 1)) }))
                }
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className={labelCls}>Ve řadě (sloupce)</span>
              <input
                type="number"
                min={1}
                max={16}
                value={config.cols}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, cols: Math.min(16, Math.max(1, Number(e.target.value) || 1)) }))
                }
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className={labelCls}>Míst u stolu</span>
              <input
                type="number"
                min={1}
                max={24}
                disabled={config.type === 'seat'}
                value={config.type === 'seat' ? 1 : config.seats}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, seats: Math.min(24, Math.max(1, Number(e.target.value) || 1)) }))
                }
                className={`${inputCls} disabled:opacity-50`}
              />
            </label>
          </div>

          {/* Rozměry a rozestupy */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="block">
              <span className={labelCls}>Šířka (px)</span>
              <input
                type="number"
                min={26}
                max={320}
                value={config.w}
                onChange={(e) => setConfig((p) => ({ ...p, w: Math.max(26, Number(e.target.value) || 26) }))}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className={labelCls}>Výška (px)</span>
              <input
                type="number"
                min={26}
                max={320}
                value={config.h}
                onChange={(e) => setConfig((p) => ({ ...p, h: Math.max(26, Number(e.target.value) || 26) }))}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className={labelCls}>Mezera X</span>
              <input
                type="number"
                min={0}
                max={240}
                value={config.gapX}
                onChange={(e) => setConfig((p) => ({ ...p, gapX: Math.max(0, Number(e.target.value) || 0) }))}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className={labelCls}>Mezera Y</span>
              <input
                type="number"
                min={0}
                max={240}
                value={config.gapY}
                onChange={(e) => setConfig((p) => ({ ...p, gapY: Math.max(0, Number(e.target.value) || 0) }))}
                className={inputCls}
              />
            </label>
          </div>

          {/* Počáteční pozice a úhel */}
          <div className="grid grid-cols-3 gap-3">
            <label className="block">
              <span className={labelCls}>Začátek X</span>
              <input
                type="number"
                min={40}
                max={CANVAS_W - 40}
                value={config.startX}
                onChange={(e) => setConfig((p) => ({ ...p, startX: Number(e.target.value) || 120 }))}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className={labelCls}>Začátek Y</span>
              <input
                type="number"
                min={40}
                max={CANVAS_H - 40}
                value={config.startY}
                onChange={(e) => setConfig((p) => ({ ...p, startY: Number(e.target.value) || 120 }))}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className={labelCls}>Otočení (°)</span>
              <input
                type="number"
                min={0}
                max={359}
                value={config.angle}
                onChange={(e) => setConfig((p) => ({ ...p, angle: Number(e.target.value) || 0 }))}
                className={inputCls}
              />
            </label>
          </div>

          {/* Souhrn */}
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700 dark:border-gray-700 dark:bg-gray-800/70 dark:text-gray-300">
            <div className="font-medium text-gray-900 dark:text-white">
              Do plánu přidáte {summary.totalTables}{' '}
              {summary.totalTables === 1 ? 'prvek' : summary.totalTables <= 4 ? 'prvky' : 'prvků'} (
              {summary.firstLabel} až {summary.lastLabel}) · Kapacita {summary.totalSeats}
            </div>
            {summary.overflows && (
              <p className="mt-1 text-amber-700 dark:text-amber-400">
                Upozornění: Část mřížky přesahuje rozměr plátna ({CANVAS_W}×{CANVAS_H}) a bude zarovnána k okraji.
                Zmenšete rozestupy nebo počet sloupců.
              </p>
            )}
          </div>

          <footer className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              Zrušit
            </button>
            <button
              type="submit"
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-700"
            >
              Přidat do plánu ({summary.totalTables})
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
};
