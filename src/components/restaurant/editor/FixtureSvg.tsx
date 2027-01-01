'use client';

import React from 'react';
import { isTable, type Fixture } from '@/lib/restaurant/model';
import { computeChairPositions } from './geometry';
import type { ResizeHandle } from './types';

interface FixtureSvgProps {
  fixture: Fixture;
  selected: boolean;
  singleSelected: boolean;
  colliding: boolean;
  previewMode: boolean;
  rotating?: boolean;
  onPointerDownFixture?: (e: React.PointerEvent, fixture: Fixture) => void;
  onDoubleClickFixture?: (e: React.MouseEvent, fixture: Fixture) => void;
  onPointerDownResize?: (e: React.PointerEvent, fixture: Fixture, handle: ResizeHandle) => void;
  onPointerDownRotate?: (e: React.PointerEvent, fixture: Fixture) => void;
}

const RESIZE_HANDLES: {
  id: ResizeHandle;
  fx: (w: number) => number;
  fy: (h: number) => number;
  cursor: string;
}[] = [
  { id: 'nw', fx: (w) => -w / 2, fy: (h) => -h / 2, cursor: 'nwse-resize' },
  { id: 'n', fx: () => 0, fy: (h) => -h / 2, cursor: 'ns-resize' },
  { id: 'ne', fx: (w) => w / 2, fy: (h) => -h / 2, cursor: 'nesw-resize' },
  { id: 'e', fx: (w) => w / 2, fy: () => 0, cursor: 'ew-resize' },
  { id: 'se', fx: (w) => w / 2, fy: (h) => h / 2, cursor: 'nwse-resize' },
  { id: 's', fx: () => 0, fy: (h) => h / 2, cursor: 'ns-resize' },
  { id: 'sw', fx: (w) => -w / 2, fy: (h) => h / 2, cursor: 'nesw-resize' },
  { id: 'w', fx: (w) => -w / 2, fy: () => 0, cursor: 'ew-resize' },
];

export const FixtureSvg: React.FC<FixtureSvgProps> = React.memo(function FixtureSvg({
  fixture,
  selected,
  singleSelected,
  colliding,
  previewMode,
  rotating = false,
  onPointerDownFixture,
  onDoubleClickFixture,
  onPointerDownResize,
  onPointerDownRotate,
}) {
  const { x, y, w, h, angle, type, name, seats, uncertain } = fixture;
  const table = isTable(fixture);
  const chairs = computeChairPositions(fixture);

  const showUncertain = Boolean(uncertain) && !previewMode;
  const showCollision = colliding && !previewMode;
  const showSelected = selected && !previewMode;

  const baseStroke = showCollision
    ? '#ef4444'
    : showSelected
      ? 'rgb(var(--brand-600))'
      : showUncertain
        ? '#d97706'
        : undefined;

  const renderChairs = () => {
    if (!chairs.length) return null;
    return (
      <g className="pointer-events-none">
        {chairs.map((chair, idx) => (
          <g
            key={idx}
            transform={`translate(${chair.x} ${chair.y}) rotate(${chair.angle})`}
          >
            {/* Sedák */}
            <rect
              x={-chair.width / 2}
              y={-chair.depth / 2 + 2}
              width={chair.width}
              height={chair.depth - 2}
              rx={4}
              className="fill-slate-200 stroke-slate-400 dark:fill-slate-600 dark:stroke-slate-400"
              strokeWidth={1.2}
            />
            {/* Opěradlo směrem ven */}
            <rect
              x={-chair.width / 2 - 1}
              y={-chair.depth / 2 - 2}
              width={chair.width + 2}
              height={4.5}
              rx={2.2}
              className="fill-slate-400 dark:fill-slate-300"
            />
          </g>
        ))}
      </g>
    );
  };

  const renderShape = () => {
    switch (type) {
      case 'round':
        return (
          <>
            {renderChairs()}
            <ellipse
              cx={0}
              cy={0}
              rx={w / 2}
              ry={h / 2}
              className="fill-white stroke-slate-400 dark:fill-slate-700 dark:stroke-slate-400"
              style={baseStroke ? { stroke: baseStroke } : undefined}
              strokeWidth={showCollision || showSelected ? 2.6 : 1.8}
            />
            <ellipse
              cx={0}
              cy={0}
              rx={Math.max(4, w / 2 - 6)}
              ry={Math.max(4, h / 2 - 6)}
              fill="none"
              className="stroke-slate-200 dark:stroke-slate-500/40"
              strokeWidth={1}
            />
          </>
        );

      case 'oval':
        return (
          <>
            {renderChairs()}
            <ellipse
              cx={0}
              cy={0}
              rx={w / 2}
              ry={h / 2}
              className="fill-white stroke-slate-400 dark:fill-slate-700 dark:stroke-slate-400"
              style={baseStroke ? { stroke: baseStroke } : undefined}
              strokeWidth={showCollision || showSelected ? 2.6 : 1.8}
            />
            <ellipse
              cx={0}
              cy={0}
              rx={Math.max(6, w / 2 - 7)}
              ry={Math.max(4, h / 2 - 7)}
              fill="none"
              className="stroke-slate-200 dark:stroke-slate-500/40"
              strokeWidth={1}
            />
          </>
        );

      case 'square':
      case 'long':
        return (
          <>
            {renderChairs()}
            <rect
              x={-w / 2}
              y={-h / 2}
              width={w}
              height={h}
              rx={10}
              className="fill-white stroke-slate-400 dark:fill-slate-700 dark:stroke-slate-400"
              style={baseStroke ? { stroke: baseStroke } : undefined}
              strokeWidth={showCollision || showSelected ? 2.6 : 1.8}
            />
            <rect
              x={-w / 2 + 5}
              y={-h / 2 + 5}
              width={Math.max(4, w - 10)}
              height={Math.max(4, h - 10)}
              rx={6}
              fill="none"
              className="stroke-slate-200 dark:stroke-slate-500/40"
              strokeWidth={1}
            />
          </>
        );

      case 'seat': {
        const r = Math.min(w, h) / 2;
        return (
          <>
            <circle
              cx={0}
              cy={0}
              r={r}
              className="fill-white stroke-slate-400 dark:fill-slate-700 dark:stroke-slate-400"
              style={baseStroke ? { stroke: baseStroke } : undefined}
              strokeWidth={showCollision || showSelected ? 2.4 : 1.6}
            />
            {/* Oblouk opěradla barové židle */}
            <path
              d={`M ${-r * 0.72} ${-r * 0.45} A ${r * 0.9} ${r * 0.9} 0 0 1 ${r * 0.72} ${-r * 0.45}`}
              fill="none"
              className="stroke-slate-500 dark:stroke-slate-300"
              strokeWidth={3.2}
              strokeLinecap="round"
            />
          </>
        );
      }

      case 'wall':
        return (
          <rect
            x={-w / 2}
            y={-h / 2}
            width={w}
            height={h}
            rx={3}
            className="fill-slate-700 stroke-slate-900 dark:fill-slate-300 dark:stroke-slate-100"
            style={baseStroke ? { stroke: baseStroke } : undefined}
            strokeWidth={showCollision || showSelected ? 2.4 : 1.2}
          />
        );

      case 'door': {
        const swingR = Math.min(w * 0.85, 62);
        return (
          <g>
            {/* Práh / rám dveří */}
            <rect
              x={-w / 2}
              y={-h / 2}
              width={w}
              height={h}
              rx={2}
              className="fill-amber-100/80 stroke-amber-700 dark:fill-amber-900/40 dark:stroke-amber-400"
              style={baseStroke ? { stroke: baseStroke } : undefined}
              strokeWidth={showSelected ? 2.2 : 1.5}
            />
            {/* Křídlo dveří */}
            <line
              x1={-w / 2 + 2}
              y1={0}
              x2={-w / 2 + 2}
              y2={swingR}
              className="stroke-amber-800 dark:stroke-amber-300"
              strokeWidth={2.5}
              strokeLinecap="round"
            />
            {/* Oblouk otevírání */}
            <path
              d={`M ${-w / 2 + 2} ${swingR} A ${swingR} ${swingR} 0 0 0 ${-w / 2 + 2 + swingR} 0`}
              fill="none"
              className="stroke-amber-600/70 dark:stroke-amber-400/70"
              strokeWidth={1.3}
              strokeDasharray="4 3"
            />
          </g>
        );
      }

      case 'window':
        return (
          <g>
            <rect
              x={-w / 2}
              y={-h / 2}
              width={w}
              height={h}
              rx={2}
              className="fill-sky-100 stroke-sky-600 dark:fill-sky-900/60 dark:stroke-sky-400"
              style={baseStroke ? { stroke: baseStroke } : undefined}
              strokeWidth={showSelected ? 2.2 : 1.6}
            />
            <line
              x1={-w / 2 + 4}
              y1={0}
              x2={w / 2 - 4}
              y2={0}
              className="stroke-sky-500 dark:stroke-sky-300"
              strokeWidth={1.4}
            />
          </g>
        );

      case 'column':
        return (
          <g>
            <rect
              x={-w / 2}
              y={-h / 2}
              width={w}
              height={h}
              rx={4}
              className="fill-slate-400 stroke-slate-700 dark:fill-slate-500 dark:stroke-slate-200"
              style={baseStroke ? { stroke: baseStroke } : undefined}
              strokeWidth={showCollision || showSelected ? 2.4 : 1.8}
            />
            <line
              x1={-w / 2 + 5}
              y1={-h / 2 + 5}
              x2={w / 2 - 5}
              y2={h / 2 - 5}
              className="stroke-slate-600/60 dark:stroke-slate-300/60"
              strokeWidth={1.2}
            />
            <line
              x1={w / 2 - 5}
              y1={-h / 2 + 5}
              x2={-w / 2 + 5}
              y2={h / 2 - 5}
              className="stroke-slate-600/60 dark:stroke-slate-300/60"
              strokeWidth={1.2}
            />
          </g>
        );

      case 'bar':
        return (
          <g>
            <rect
              x={-w / 2}
              y={-h / 2}
              width={w}
              height={h}
              rx={8}
              className="fill-stone-200 stroke-stone-600 dark:fill-stone-700 dark:stroke-stone-400"
              style={baseStroke ? { stroke: baseStroke } : undefined}
              strokeWidth={showCollision || showSelected ? 2.6 : 1.8}
            />
            <rect
              x={-w / 2 + 6}
              y={-h / 2 + 6}
              width={Math.max(8, w - 12)}
              height={Math.max(6, Math.min(14, h * 0.28))}
              rx={4}
              className="fill-stone-400/50 dark:fill-stone-500/50"
            />
          </g>
        );

      case 'kitchen':
        return (
          <rect
            x={-w / 2}
            y={-h / 2}
            width={w}
            height={h}
            rx={10}
            className="fill-orange-50/90 stroke-orange-400 dark:fill-orange-950/50 dark:stroke-orange-500"
            style={baseStroke ? { stroke: baseStroke } : undefined}
            strokeWidth={showCollision || showSelected ? 2.5 : 1.6}
            strokeDasharray="7 4"
          />
        );

      case 'wc':
        return (
          <rect
            x={-w / 2}
            y={-h / 2}
            width={w}
            height={h}
            rx={10}
            className="fill-cyan-50/90 stroke-cyan-500 dark:fill-cyan-950/50 dark:stroke-cyan-400"
            style={baseStroke ? { stroke: baseStroke } : undefined}
            strokeWidth={showCollision || showSelected ? 2.5 : 1.6}
          />
        );

      case 'entrance':
        return (
          <g>
            <rect
              x={-w / 2}
              y={-h / 2}
              width={w}
              height={h}
              rx={8}
              className="fill-emerald-50/90 stroke-emerald-600 dark:fill-emerald-950/50 dark:stroke-emerald-400"
              style={baseStroke ? { stroke: baseStroke } : undefined}
              strokeWidth={showCollision || showSelected ? 2.5 : 1.6}
            />
            <path
              d={`M ${-8} ${-h / 2 + 6} L 0 ${-h / 2 + 13} L 8 ${-h / 2 + 6}`}
              fill="none"
              className="stroke-emerald-600 dark:stroke-emerald-400"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        );

      case 'text':
        return (
          <rect
            x={-w / 2}
            y={-h / 2}
            width={w}
            height={h}
            rx={6}
            fill="transparent"
            stroke={showSelected ? 'rgb(var(--brand-600))' : showUncertain ? '#d97706' : 'transparent'}
            strokeWidth={1.4}
            strokeDasharray="4 3"
          />
        );
    }
  };

  const showLabel = Boolean(name.trim());
  const showSeatSublabel = table && type !== 'seat' && seats > 0 && Math.min(w, h) >= 56;
  const fontSize =
    type === 'text'
      ? Math.max(13, Math.min(24, Math.round(h * 0.56)))
      : type === 'seat'
        ? 11
        : Math.max(12, Math.min(18, Math.round(Math.min(w, h) * 0.24)));

  return (
    <g
      data-fixture-id={fixture.id}
      className={previewMode ? '' : 'cursor-move'}
      onPointerDown={
        previewMode || !onPointerDownFixture
          ? undefined
          : (e) => {
              e.stopPropagation();
              onPointerDownFixture(e, fixture);
            }
      }
      onDoubleClick={
        previewMode || !onDoubleClickFixture
          ? undefined
          : (e) => {
              e.stopPropagation();
              onDoubleClickFixture(e, fixture);
            }
      }
    >
      {/* Otočená geometrie prvku (židle + tvar + selekční úchyty) */}
      <g transform={`translate(${x} ${y}) rotate(${angle})`}>
        {renderShape()}

        {/* Přerušovaný obrys pro nejistý AI návrh */}
        {showUncertain && (
          <rect
            x={-w / 2 - 5}
            y={-h / 2 - 5}
            width={w + 10}
            height={h + 10}
            rx={10}
            fill="rgba(245, 158, 11, 0.10)"
            stroke="#f59e0b"
            strokeWidth={2}
            strokeDasharray="6 4"
            className="pointer-events-none"
          />
        )}

        {/* Červený obrys při kolizi */}
        {showCollision && (
          <rect
            x={-w / 2 - 4}
            y={-h / 2 - 4}
            width={w + 8}
            height={h + 8}
            rx={10}
            fill="rgba(239, 68, 68, 0.12)"
            stroke="#ef4444"
            strokeWidth={2.2}
            className="pointer-events-none"
          />
        )}

        {/* Obrys výběru */}
        {showSelected && (
          <rect
            x={-w / 2 - 4}
            y={-h / 2 - 4}
            width={w + 8}
            height={h + 8}
            rx={8}
            fill="none"
            stroke="rgb(var(--brand-600))"
            strokeWidth={2}
            strokeDasharray={singleSelected ? undefined : '5 3'}
            className="pointer-events-none"
          />
        )}

        {/* Úchyty pro změnu velikosti a otočení 360° (jen pro 1 vybraný prvek v editaci) */}
        {singleSelected && !previewMode && (
          <g>
            {/* Stopka a kolečko pro otáčení */}
            <line
              x1={0}
              y1={-h / 2 - 4}
              x2={0}
              y2={-h / 2 - 30}
              stroke="rgb(var(--brand-600))"
              strokeWidth={1.8}
              className="pointer-events-none"
            />
            <g
              transform={`translate(0 ${-h / 2 - 34})`}
              style={{ cursor: 'grab' }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onPointerDownRotate?.(e, fixture);
              }}
            >
              {/* Velký dotykový cíl */}
              <circle cx={0} cy={0} r={18} fill="transparent" />
              <circle
                cx={0}
                cy={0}
                r={8.5}
                className="fill-white dark:fill-gray-900"
                stroke="rgb(var(--brand-600))"
                strokeWidth={2.2}
              />
              <circle cx={0} cy={0} r={2.8} fill="rgb(var(--brand-600))" />
            </g>

            {/* 8 úchytů velikosti */}
            {RESIZE_HANDLES.map((handle) => {
              const hx = handle.fx(w);
              const hy = handle.fy(h);
              return (
                <g
                  key={handle.id}
                  transform={`translate(${hx} ${hy})`}
                  style={{ cursor: handle.cursor }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onPointerDownResize?.(e, fixture, handle.id);
                  }}
                >
                  {/* Velká dotyková plocha pro prst */}
                  <rect x={-13} y={-13} width={26} height={26} fill="transparent" />
                  <rect
                    x={-5.5}
                    y={-5.5}
                    width={11}
                    height={11}
                    rx={2.5}
                    className="fill-white dark:fill-gray-900"
                    stroke="rgb(var(--brand-600))"
                    strokeWidth={2}
                  />
                </g>
              );
            })}
          </g>
        )}
      </g>

      {/* Vždy VODOROVNÝ popisek ve středu prvku (neotáčí se s objektem) */}
      {showLabel && (
        <g transform={`translate(${x} ${y})`} className="pointer-events-none select-none">
          <text
            x={0}
            y={showSeatSublabel ? -4 : 1}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={fontSize}
            fontWeight={type === 'text' ? 600 : 700}
            className={
              type === 'wall'
                ? 'fill-white dark:fill-slate-900'
                : 'fill-slate-800 dark:fill-slate-100'
            }
          >
            {name}
          </text>
          {showSeatSublabel && (
            <text
              x={0}
              y={Math.min(14, fontSize * 0.85)}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={10.5}
              fontWeight={500}
              className="fill-slate-500 dark:fill-slate-300"
            >
              {seats} {seats === 1 ? 'místo' : seats <= 4 ? 'místa' : 'míst'}
            </text>
          )}
        </g>
      )}

      {/* Odznak nejistoty (vždy vodorovný) */}
      {showUncertain && (
        <g
          transform={`translate(${x + Math.max(w, h) / 2 - 4} ${y - Math.max(w, h) / 2 + 4})`}
          className="pointer-events-none"
        >
          <circle cx={0} cy={0} r={9.5} fill="#f59e0b" stroke="#ffffff" strokeWidth={1.8} />
          <text
            x={0}
            y={0.5}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={11}
            fontWeight={800}
            fill="#ffffff"
          >
            ?
          </text>
        </g>
      )}

      {/* Odznak kolize (vždy vodorovný) */}
      {showCollision && (
        <g
          transform={`translate(${x - Math.max(w, h) / 2 + 4} ${y - Math.max(w, h) / 2 + 4})`}
          className="pointer-events-none"
        >
          <circle cx={0} cy={0} r={9.5} fill="#ef4444" stroke="#ffffff" strokeWidth={1.8} />
          <text
            x={0}
            y={0.5}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={11}
            fontWeight={800}
            fill="#ffffff"
          >
            !
          </text>
        </g>
      )}

      {/* Indikátor aktuálního úhlu během otáčení */}
      {rotating && singleSelected && !previewMode && (
        <g transform={`translate(${x} ${y - Math.max(w, h) / 2 - 52})`} className="pointer-events-none">
          <rect x={-24} y={-12} width={48} height={22} rx={6} fill="#111827" opacity={0.92} />
          <text
            x={0}
            y={-0.5}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={11}
            fontWeight={700}
            fill="#ffffff"
          >
            {angle}°
          </text>
        </g>
      )}
    </g>
  );
});
