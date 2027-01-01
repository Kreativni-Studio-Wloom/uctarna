'use client';

import React from 'react';
import {
  AlertCircle,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  LayoutGrid,
  Minus,
  Plus,
  RotateCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { isTable, type Fixture, type Room } from '@/lib/restaurant/model';
import {
  CANVAS_H,
  CANVAS_W,
  FIXTURE_PRESETS,
  PRESET_BY_TYPE,
  type AlignMode,
  type DistributeAxis,
  type FixtureType,
} from './types';

interface InspectorPanelProps {
  room: Room;
  selectedFixtures: Fixture[];
  collidingIds: ReadonlySet<string>;
  onUpdateFixture: (id: string, patch: Partial<Fixture>) => void;
  onBatchUpdate: (ids: string[], updater: (f: Fixture) => Partial<Fixture>) => void;
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: DistributeAxis) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onReorderSelected: (direction: 'front' | 'back') => void;
  onOpenGenerator: () => void;
  onOpenAiImport: () => void;
  onClearRoom: () => void;
  onFocusNextUncertain: () => void;
  onFocusNextCollision: () => void;
}

const inputCls =
  'w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-2.5 py-1.5 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500';
const labelCls = 'block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1';
const iconBtnCls =
  'inline-flex items-center justify-center rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-2 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-40';

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  room,
  selectedFixtures,
  collidingIds,
  onUpdateFixture,
  onBatchUpdate,
  onAlign,
  onDistribute,
  onDuplicateSelected,
  onDeleteSelected,
  onReorderSelected,
  onOpenGenerator,
  onOpenAiImport,
  onClearRoom,
  onFocusNextUncertain,
  onFocusNextCollision,
}) => {
  const tableCount = room.objects.filter(isTable).length;
  const totalSeats = room.objects.reduce((sum, o) => sum + (isTable(o) ? o.seats || 0 : 0), 0);
  const uncertainCount = room.objects.filter((o) => o.uncertain).length;
  const collisionCount = collidingIds.size;

  // Prázdný výběr -> přehled místnosti a rychlé akce
  if (selectedFixtures.length === 0) {
    return (
      <div className="space-y-4 p-4">
        <div>
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{room.name}</h3>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Vyberte prvek v plánu a upravte jeho polohu, velikost nebo název.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/70">
            <div className="text-xs text-gray-500 dark:text-gray-400">Stoly a sezení</div>
            <div className="mt-0.5 text-lg font-bold text-gray-900 dark:text-white">{tableCount}</div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/70">
            <div className="text-xs text-gray-500 dark:text-gray-400">Kapacita</div>
            <div className="mt-0.5 text-lg font-bold text-gray-900 dark:text-white">
              {totalSeats}
            </div>
          </div>
        </div>

        {collisionCount > 0 && (
          <button
            type="button"
            onClick={onFocusNextCollision}
            className="flex w-full items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-left text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>Zkontrolovat překrytí ({collisionCount})</span>
          </button>
        )}

        {uncertainCount > 0 && (
          <button
            type="button"
            onClick={onFocusNextUncertain}
            className="flex w-full items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-left text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>Zkontrolovat rozpoznané prvky ({uncertainCount})</span>
          </button>
        )}

        <div className="space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700">
          <div className="text-xs font-semibold uppercase tracking-wide text-gray-400">
            Rychlé nástroje
          </div>
          <button
            type="button"
            onClick={onOpenGenerator}
            className="flex w-full items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            <LayoutGrid className="h-4 w-4 text-brand-600" />
            Přidat řady stolů
          </button>
          <button
            type="button"
            onClick={onOpenAiImport}
            className="flex w-full items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-100 dark:border-brand-800 dark:bg-brand-950/40 dark:text-brand-300 dark:hover:bg-brand-900/40"
          >
            <Sparkles className="h-4 w-4" />
            Načíst plán s AI
          </button>
          {room.objects.length > 0 && (
            <button
              type="button"
              onClick={onClearRoom}
              className="flex w-full items-center gap-2 rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-4 w-4" />
              Vyprázdnit místnost
            </button>
          )}
        </div>

        <div className="rounded-xl bg-gray-50 p-3 text-[11px] leading-relaxed text-gray-500 dark:bg-gray-800/60 dark:text-gray-400">
          <div className="font-semibold text-gray-700 dark:text-gray-300">Zkratky</div>
          <p>Shift + klik / tažení: hromadný výběr</p>
          <p>Ctrl+C / V / D: kopírovat, vložit, duplikovat</p>
          <p>Ctrl+Z / Shift+Z: zpět / znovu</p>
          <p>Šipky: jemný posun • R: otočit o 15° • Delete: smazat</p>
        </div>
      </div>
    );
  }

  // Hromadný výběr (2+ prvků)
  if (selectedFixtures.length > 1) {
    const selectedIds = selectedFixtures.map((f) => f.id);
    const hasUncertain = selectedFixtures.some((f) => f.uncertain);
    return (
      <div className="space-y-4 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
            Vybráno: {selectedFixtures.length} prvků
          </h3>
        </div>

        <div>
          <span className={labelCls}>Zarovnání výběru</span>
          <div className="grid grid-cols-6 gap-1.5">
            <button type="button" title="Zarovnat vlevo" onClick={() => onAlign('left')} className={iconBtnCls}>
              <AlignStartVertical className="h-4 w-4" />
            </button>
            <button type="button" title="Zarovnat na vodorovný střed" onClick={() => onAlign('centerX')} className={iconBtnCls}>
              <AlignCenterVertical className="h-4 w-4" />
            </button>
            <button type="button" title="Zarovnat vpravo" onClick={() => onAlign('right')} className={iconBtnCls}>
              <AlignEndVertical className="h-4 w-4" />
            </button>
            <button type="button" title="Zarovnat nahoru" onClick={() => onAlign('top')} className={iconBtnCls}>
              <AlignStartHorizontal className="h-4 w-4" />
            </button>
            <button type="button" title="Zarovnat na svislý střed" onClick={() => onAlign('centerY')} className={iconBtnCls}>
              <AlignCenterHorizontal className="h-4 w-4" />
            </button>
            <button type="button" title="Zarovnat dolů" onClick={() => onAlign('bottom')} className={iconBtnCls}>
              <AlignEndHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div>
          <span className={labelCls}>Rovnoměrné rozložení (3+ prvků)</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={selectedFixtures.length < 3}
              onClick={() => onDistribute('horizontal')}
              className={`${iconBtnCls} gap-1.5 text-xs font-medium`}
            >
              <AlignHorizontalSpaceAround className="h-4 w-4" />
              Vodorovně
            </button>
            <button
              type="button"
              disabled={selectedFixtures.length < 3}
              onClick={() => onDistribute('vertical')}
              className={`${iconBtnCls} gap-1.5 text-xs font-medium`}
            >
              <AlignVerticalSpaceAround className="h-4 w-4" />
              Svisle
            </button>
          </div>
        </div>

        <div>
          <span className={labelCls}>Hromadné otočení</span>
          <div className="grid grid-cols-4 gap-1.5">
            {[0, 90, 180, 270].map((deg) => (
              <button
                key={deg}
                type="button"
                onClick={() => onBatchUpdate(selectedIds, () => ({ angle: deg }))}
                className={`${iconBtnCls} text-xs font-medium`}
              >
                {deg}°
              </button>
            ))}
          </div>
        </div>

        {hasUncertain && (
          <button
            type="button"
            onClick={() => onBatchUpdate(selectedIds, () => ({ uncertain: false }))}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-600"
          >
            <CheckCircle2 className="h-4 w-4" />
            Ověřit všechny označené prvky
          </button>
        )}

        <div className="grid grid-cols-2 gap-2 border-t border-gray-200 pt-3 dark:border-gray-700">
          <button
            type="button"
            onClick={onDuplicateSelected}
            className={`${iconBtnCls} gap-1.5 text-xs font-medium`}
          >
            <Copy className="h-4 w-4" />
            Duplikovat
          </button>
          <button
            type="button"
            onClick={onDeleteSelected}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
          >
            <Trash2 className="h-4 w-4" />
            Smazat vše
          </button>
        </div>
      </div>
    );
  }

  // Detail jednoho vybraného prvku
  const fx = selectedFixtures[0];
  const preset = PRESET_BY_TYPE[fx.type];
  const table = isTable(fx);
  const isColliding = collidingIds.has(fx.id);

  const handleTypeChange = (nextType: FixtureType) => {
    const nextPreset = PRESET_BY_TYPE[nextType];
    const nextIsTable = isTable({ ...fx, type: nextType });
    onUpdateFixture(fx.id, {
      type: nextType,
      seats: nextType === 'seat' ? 1 : nextIsTable ? Math.max(1, fx.seats || nextPreset.defaultSeats) : 0,
      w: Math.max(nextPreset.minW, fx.w),
      h: Math.max(nextPreset.minH, fx.h),
    });
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="truncate text-sm font-semibold text-gray-900 dark:text-white">
          {preset.label}
        </h3>
        <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] text-gray-500 dark:bg-gray-800 dark:text-gray-400">
          {fx.id.slice(0, 12)}
        </span>
      </div>

      {fx.uncertain && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200">
          <div className="font-semibold">Zkontrolujte rozpoznaný prvek</div>
          <p className="mt-0.5 opacity-90">
            Zkontrolujte název, tvar, polohu a počet míst, poté označení potvrďte.
          </p>
          <button
            type="button"
            onClick={() => onUpdateFixture(fx.id, { uncertain: false })}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Potvrdit jako ověřené
          </button>
        </div>
      )}

      {isColliding && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          Prvek se překrývá s jiným objektem.
        </div>
      )}

      <div className="space-y-3">
        <label className="block">
          <span className={labelCls}>Název nebo číslo</span>
          <input
            type="text"
            maxLength={48}
            value={fx.name}
            placeholder={table ? 'např. 12' : 'volitelný popisek'}
            onChange={(e) => onUpdateFixture(fx.id, { name: e.target.value })}
            className={inputCls}
          />
        </label>

        <label className="block">
          <span className={labelCls}>Typ prvku</span>
          <select
            value={fx.type}
            onChange={(e) => handleTypeChange(e.target.value as FixtureType)}
            className={inputCls}
          >
            <optgroup label="Stoly a sezení">
              {FIXTURE_PRESETS.filter((p) => p.category === 'tables').map((p) => (
                <option key={p.type} value={p.type}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Stavba a zóny">
              {FIXTURE_PRESETS.filter((p) => p.category === 'structure').map((p) => (
                <option key={p.type} value={p.type}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        {/* Počet míst / židlí */}
        {table && fx.type !== 'seat' && (
          <div>
            <span className={labelCls}>Počet míst</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Ubrat místo"
                disabled={fx.seats <= 1}
                onClick={() => onUpdateFixture(fx.id, { seats: Math.max(1, fx.seats - 1) })}
                className={iconBtnCls}
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                type="number"
                min={1}
                max={24}
                value={fx.seats}
                onChange={(e) =>
                  onUpdateFixture(fx.id, {
                    seats: Math.min(24, Math.max(1, Number(e.target.value) || 1)),
                  })
                }
                className={`${inputCls} text-center font-semibold`}
              />
              <button
                type="button"
                aria-label="Přidat místo"
                disabled={fx.seats >= 24}
                onClick={() => onUpdateFixture(fx.id, { seats: Math.min(24, fx.seats + 1) })}
                className={iconBtnCls}
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Pozice a rozměry */}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={labelCls}>Střed X</span>
            <input
              type="number"
              min={12}
              max={CANVAS_W - 12}
              value={Math.round(fx.x)}
              onChange={(e) => onUpdateFixture(fx.id, { x: Number(e.target.value) || 0 })}
              className={inputCls}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Střed Y</span>
            <input
              type="number"
              min={12}
              max={CANVAS_H - 12}
              value={Math.round(fx.y)}
              onChange={(e) => onUpdateFixture(fx.id, { y: Number(e.target.value) || 0 })}
              className={inputCls}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Šířka</span>
            <input
              type="number"
              min={preset.minW}
              max={CANVAS_W - 20}
              value={Math.round(fx.w)}
              onChange={(e) => {
                const val = Math.max(preset.minW, Number(e.target.value) || preset.minW);
                onUpdateFixture(fx.id, preset.resizableUniform ? { w: val, h: val } : { w: val });
              }}
              className={inputCls}
            />
          </label>
          <label className="block">
            <span className={labelCls}>Výška</span>
            <input
              type="number"
              min={preset.minH}
              max={CANVAS_H - 20}
              value={Math.round(fx.h)}
              onChange={(e) => {
                const val = Math.max(preset.minH, Number(e.target.value) || preset.minH);
                onUpdateFixture(fx.id, preset.resizableUniform ? { w: val, h: val } : { h: val });
              }}
              className={inputCls}
            />
          </label>
        </div>

        {/* Otočení 360° */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
              Otočení (0–360°)
            </span>
            <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">
              {fx.angle}°
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={359}
              value={fx.angle}
              onChange={(e) => onUpdateFixture(fx.id, { angle: Number(e.target.value) })}
              className="w-full accent-brand-600"
            />
            <button
              type="button"
              title="Otočit o +15°"
              onClick={() => onUpdateFixture(fx.id, { angle: (fx.angle + 15) % 360 })}
              className={iconBtnCls}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-1.5 grid grid-cols-4 gap-1">
            {[0, 45, 90, 180].map((deg) => (
              <button
                key={deg}
                type="button"
                onClick={() => onUpdateFixture(fx.id, { angle: deg })}
                className={`rounded-md border py-1 text-[11px] font-medium ${
                  fx.angle === deg
                    ? 'border-brand-600 bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800'
                }`}
              >
                {deg}°
              </button>
            ))}
          </div>
        </div>

        {/* Pořadí vrstvy */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onReorderSelected('front')}
            className={`${iconBtnCls} gap-1 text-xs font-medium`}
          >
            <ArrowUp className="h-3.5 w-3.5" />
            Do popředí
          </button>
          <button
            type="button"
            onClick={() => onReorderSelected('back')}
            className={`${iconBtnCls} gap-1 text-xs font-medium`}
          >
            <ArrowDown className="h-3.5 w-3.5" />
            Do pozadí
          </button>
        </div>

        {/* Duplikovat / Smazat */}
        <div className="grid grid-cols-2 gap-2 border-t border-gray-200 pt-3 dark:border-gray-700">
          <button
            type="button"
            onClick={onDuplicateSelected}
            className={`${iconBtnCls} gap-1.5 text-xs font-medium`}
          >
            <Copy className="h-4 w-4" />
            Duplikovat
          </button>
          <button
            type="button"
            onClick={onDeleteSelected}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
          >
            <Trash2 className="h-4 w-4" />
            Smazat
          </button>
        </div>
      </div>
    </div>
  );
};
