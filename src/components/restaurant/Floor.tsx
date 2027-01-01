'use client'

import { pinchZoomFactor, wheelZoomFactor, ZOOM_STEP } from './zoom'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Bell,
  ChevronRight,
  ArrowUpDown,
  Clock,
  CreditCard,
  Flame,
  Keyboard,
  LayoutGrid,
  List,
  Lock,
  Map as MapIcon,
  Maximize2,
  Search,
  Sparkles,
  UserCheck,
  Users,
  Utensils,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  cents,
  isTable,
  type Bill,
  type Fixture,
  type Line,
  type Room,
  type Live,
} from '@/lib/restaurant/model'
import {tableAttention} from '@/lib/restaurant/attention'
import styles from './Floor.module.css'

export interface FloorProps {
  state: Live
  selected: string
  onSelect: (id: string) => void
  children?: React.ReactNode
}

type TableStatus = 'free' | 'occupied' | 'preparing' | 'ready' | 'paying' | 'guest'
type FilterId = 'all' | TableStatus
type ViewMode = 'map' | 'tiles' | 'list'
type ListSort = 'priority' | 'name' | 'amount' | 'elapsed'

interface TableMeta {
  fixture: Fixture
  roomId: string
  roomName: string
  bills: Bill[]
  lines: Line[]
  totalCents: number
  guests: number
  created: number | null
  elapsedMinutes: number
  waitLabel: string
  reasons: ReturnType<typeof tableAttention>
  waitMinutes: number
  isWaitingWarning: boolean

  lockedByOther: boolean
  hasGuestPending: boolean
  hasPaying: boolean
  hasReady: boolean
  hasPreparing: boolean
  readyCount: number
  preparingCount: number
  isOccupied: boolean
  status: TableStatus
}

interface ChairPos {
  x: number
  y: number
  angle: number
}

interface Transform {
  scale: number
  x: number
  y: number
}

const ALL_ROOMS_ID = '__all__'
const VIEWBOX_W = 1200
const VIEWBOX_H = 800
const MIN_SCALE = 0.65
const MAX_SCALE = 3.2

const NATURAL_COLLATOR = new Intl.Collator('cs', {
  numeric: true,
  sensitivity: 'base',
})

const STATUS_PRIORITY: Record<TableStatus, number> = {
  guest: 0,
  paying: 1,
  ready: 2,
  preparing: 3,
  occupied: 4,
  free: 5,
}

const STATUS_CONFIG: Record<
  TableStatus,
  {
    label: string
    shortLabel: string
    fillVar: string
    strokeVar: string
    textVar: string
    subVar: string
    badgeVar: string
    cardClass: string
    pillClass: string
    dotClass: string
  }
> = {
  free: {
    label: 'Volný',
    shortLabel: 'Volný',
    fillVar: 'var(--st-free-fill)',
    strokeVar: 'var(--st-free-stroke)',
    textVar: 'var(--st-free-text)',
    subVar: 'var(--st-free-sub)',
    badgeVar: 'var(--st-free-badge)',
    cardClass:
      'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600',
    pillClass: 'bg-slate-100 text-slate-700 dark:bg-slate-700/80 dark:text-slate-200',
    dotClass: 'bg-slate-400',
  },
  occupied: {
    label: 'Obsazený',
    shortLabel: 'Obsazeno',
    fillVar: 'var(--st-occupied-fill)',
    strokeVar: 'var(--st-occupied-stroke)',
    textVar: 'var(--st-occupied-text)',
    subVar: 'var(--st-occupied-sub)',
    badgeVar: 'var(--st-occupied-badge)',
    cardClass:
      'bg-blue-500/5 dark:bg-blue-400/5 border-slate-200 dark:border-slate-700 hover:bg-blue-500/10',
    pillClass: 'bg-blue-500/10 text-blue-800 dark:bg-blue-400/10 dark:text-blue-200',
    dotClass: 'bg-blue-500',
  },
  preparing: {
    label: 'V přípravě',
    shortLabel: 'Příprava',
    fillVar: 'var(--st-preparing-fill)',
    strokeVar: 'var(--st-preparing-stroke)',
    textVar: 'var(--st-preparing-text)',
    subVar: 'var(--st-preparing-sub)',
    badgeVar: 'var(--st-preparing-badge)',
    cardClass:
      'bg-amber-500/5 dark:bg-amber-400/5 border-slate-200 dark:border-slate-700 hover:bg-amber-500/10',
    pillClass: 'bg-amber-500/10 text-amber-900 dark:bg-amber-400/10 dark:text-amber-200',
    dotClass: 'bg-amber-500',
  },
  ready: {
    label: 'K výdeji',
    shortLabel: 'K výdeji',
    fillVar: 'var(--st-ready-fill)',
    strokeVar: 'var(--st-ready-stroke)',
    textVar: 'var(--st-ready-text)',
    subVar: 'var(--st-ready-sub)',
    badgeVar: 'var(--st-ready-badge)',
    cardClass:
      'bg-emerald-500/5 dark:bg-emerald-400/5 border-slate-200 dark:border-slate-700 hover:bg-emerald-500/10',
    pillClass: 'bg-emerald-500/10 text-emerald-900 dark:bg-emerald-400/10 dark:text-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  paying: {
    label: 'K placení',
    shortLabel: 'K placení',
    fillVar: 'var(--st-paying-fill)',
    strokeVar: 'var(--st-paying-stroke)',
    textVar: 'var(--st-paying-text)',
    subVar: 'var(--st-paying-sub)',
    badgeVar: 'var(--st-paying-badge)',
    cardClass:
      'bg-rose-500/5 dark:bg-rose-400/5 border-slate-200 dark:border-slate-700 hover:bg-rose-500/10',
    pillClass: 'bg-rose-500/10 text-rose-900 dark:bg-rose-400/10 dark:text-rose-200',
    dotClass: 'bg-rose-500',
  },
  guest: {
    label: 'K potvrzení',
    shortLabel: 'Host čeká',
    fillVar: 'var(--st-guest-fill)',
    strokeVar: 'var(--st-guest-stroke)',
    textVar: 'var(--st-guest-text)',
    subVar: 'var(--st-guest-sub)',
    badgeVar: 'var(--st-guest-badge)',
    cardClass:
      'bg-violet-500/5 dark:bg-violet-400/5 border-slate-200 dark:border-slate-700 hover:bg-violet-500/10',
    pillClass: 'bg-violet-500/10 text-violet-900 dark:bg-violet-400/10 dark:text-violet-200',
    dotClass: 'bg-violet-500',
  },
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function formatCzk(totalCents: number): string {
  const crowns = totalCents / 100
  const hasDecimals = Math.abs(totalCents % 100) > 0
  return `${new Intl.NumberFormat('cs-CZ', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  }).format(crowns)} Kč`
}

function formatElapsed(minutes: number): string {
  if (minutes < 1) return '<1 min'
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m > 0 ? `${h} h ${m} min` : `${h} h`
}

function formatGuestsLabel(n: number): string {
  if (n === 1) return '1 host'
  if (n >= 2 && n <= 4) return `${n} hosté`
  return `${n} hostů`
}

function formatSeatsLabel(n: number): string {
  if (n === 1) return '1 místo'
  if (n >= 2 && n <= 4) return `${n} místa`
  return `${n} míst`
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

function computeTableMeta(
  fixture: Fixture,
  room: Room,
  bills: Bill[],
  payments: Live['payments'],
  waitLimitMinutes: number,
  now: number,
  prepaid: Line[],
): TableMeta {
  const lines = bills.flatMap((b) => b.lines).concat(prepaid)
  const totalCents = bills.reduce((sum, b) => sum + cents(b.lines), 0)
  const guests = bills.reduce((sum, b) => sum + Math.max(0, b.guests || 0), 0)
  const isOccupied = bills.length > 0 || prepaid.length > 0
  const created = isOccupied ? Math.min(...bills.map((b) => b.created || now), ...prepaid.map(l => l.at)) : null
  const elapsedMinutes = created != null ? Math.max(0, Math.floor((now - created) / 60000)) : 0

  const lockedByOther = bills.some((b) => Boolean(b.lock) && !payments?.[b.lock!])
  const hasGuestPending = bills.some((b) => Boolean(b.guest && !b.waiter))
  const hasPaying = bills.some((b) => Boolean(b.paying))

  let readyCount = 0
  let preparingCount = 0
  for (const line of lines) {
    if (line.status === 'ready') readyCount += 1
    if (line.status === 'preparing' || line.status === 'sent') preparingCount += 1
  }

  const hasReady = readyCount > 0
  const hasPreparing = preparingCount > 0

  let status: TableStatus = 'free'
  if (hasGuestPending) status = 'guest'
  else if (hasPaying) status = 'paying'
  else if (hasReady) status = 'ready'
  else if (hasPreparing) status = 'preparing'
  else if (isOccupied) status = 'occupied'

  const reasons = tableAttention(bills, now, waitLimitMinutes, prepaid)
  const waitMinutes = reasons[0]?.minutes ?? 0
  const waitLabel = reasons[0]?.time ?? ''
  const isWaitingWarning = reasons.some(reason => reason.late)

  return {
    fixture,
    roomId: room.id,
    roomName: room.name,
    bills,
    lines,
    totalCents,
    guests,
    created,
    elapsedMinutes,
    waitMinutes, waitLabel, reasons,
    isWaitingWarning,

    lockedByOther,
    hasGuestPending,
    hasPaying,
    hasReady,
    hasPreparing,
    readyCount,
    preparingCount,
    isOccupied,
    status,
  }
}

function matchesFilter(meta: TableMeta, filter: FilterId): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'free':
      return !meta.isOccupied
    case 'guest':
      return meta.hasGuestPending
    case 'preparing':
      return meta.hasPreparing
    case 'occupied':
      return meta.isOccupied
    case 'ready':
      return meta.hasReady
    case 'paying':
      return meta.hasPaying
  }
}

function searchRank(meta: TableMeta, normalizedQuery: string): number {
  if (!normalizedQuery) return 1
  const nameNorm = normalizeText(meta.fixture.name)
  const idNorm = normalizeText(meta.fixture.id)
  const digits: string[] = meta.fixture.name.match(/\d+/g) ?? []

  if (nameNorm === normalizedQuery || digits.includes(normalizedQuery)) return 4
  if (nameNorm.startsWith(normalizedQuery) || idNorm === normalizedQuery) return 3
  if (digits.some((d) => d.startsWith(normalizedQuery))) return 2
  if (nameNorm.includes(normalizedQuery) || idNorm.includes(normalizedQuery)) return 1
  return 0
}

function computeChairs(f: Fixture): ChairPos[] {
  const count = Math.min(Math.max(0, Math.round(f.seats || 0)), 24)
  if (count === 0 || f.type === 'seat') return []

  const w = Math.max(f.w, 28)
  const h = Math.max(f.h, 28)
  const offset = 10

  if (f.type === 'round' || f.type === 'oval') {
    const rx = w / 2
    const ry = h / 2
    const result: ChairPos[] = []
    for (let i = 0; i < count; i += 1) {
      const theta = (i / count) * Math.PI * 2 - Math.PI / 2
      const cos = Math.cos(theta)
      const sin = Math.sin(theta)
      const x = cos * (rx + offset)
      const y = sin * (ry + offset)
      const nx = cos / Math.max(rx, 1)
      const ny = sin / Math.max(ry, 1)
      const normalDeg = (Math.atan2(ny, nx) * 180) / Math.PI
      result.push({ x, y, angle: normalDeg + 90 })
    }
    return result
  }

  // Rectangular / square / long table
  const ratio = w / Math.max(h, 1)
  let top = 0
  let bottom = 0
  let left = 0
  let right = 0

  if (ratio >= 0.72 && ratio <= 1.38) {
    // Square-ish: distribute evenly across all 4 sides
    const sides = [0, 0, 0, 0] // top, bottom, left, right
    for (let i = 0; i < count; i += 1) {
      sides[i % 4] += 1
    }
    ;[top, bottom, left, right] = sides
  } else if (ratio > 1.38) {
    // Wider horizontal table
    if (count <= 2) {
      top = 1
      bottom = count - 1
    } else if (h >= 50 && (count >= 6 || (count === 4 && ratio < 1.85))) {
      left = 1
      right = 1
      const rem = count - 2
      top = Math.ceil(rem / 2)
      bottom = Math.floor(rem / 2)
    } else {
      top = Math.ceil(count / 2)
      bottom = Math.floor(count / 2)
    }
  } else {
    // Taller vertical table
    if (count <= 2) {
      left = 1
      right = count - 1
    } else if (w >= 50 && (count >= 6 || (count === 4 && ratio > 0.54))) {
      top = 1
      bottom = 1
      const rem = count - 2
      left = Math.ceil(rem / 2)
      right = Math.floor(rem / 2)
    } else {
      left = Math.ceil(count / 2)
      right = Math.floor(count / 2)
    }
  }

  const chairs: ChairPos[] = []
  const spanX = Math.max(w - 18, w * 0.65)
  const spanY = Math.max(h - 18, h * 0.65)

  for (let i = 0; i < top; i += 1) {
    const x = ((i + 0.5) / top - 0.5) * spanX
    chairs.push({ x, y: -h / 2 - offset, angle: 0 })
  }
  for (let i = 0; i < right; i += 1) {
    const y = ((i + 0.5) / right - 0.5) * spanY
    chairs.push({ x: w / 2 + offset, y, angle: 90 })
  }
  for (let i = 0; i < bottom; i += 1) {
    const x = ((i + 0.5) / bottom - 0.5) * spanX
    chairs.push({ x, y: h / 2 + offset, angle: 180 })
  }
  for (let i = 0; i < left; i += 1) {
    const y = ((i + 0.5) / left - 0.5) * spanY
    chairs.push({ x: -w / 2 - offset, y, angle: 270 })
  }

  return chairs
}

function StatusIcon({ status, className = 'h-4 w-4' }: { status: TableStatus; className?: string }) {
  switch (status) {
    case 'guest':
      return <UserCheck className={className} aria-hidden="true" />
    case 'paying':
      return <CreditCard className={className} aria-hidden="true" />
    case 'ready':
      return <Bell className={className} aria-hidden="true" />
    case 'preparing':
      return <Flame className={className} aria-hidden="true" />
    case 'occupied':
      return <Utensils className={className} aria-hidden="true" />
    case 'free':
      return <Sparkles className={className} aria-hidden="true" />
  }
}

/** Crisp inline SVG status glyph (12x12 centered at 0,0) for floor map badges */
function SvgStatusGlyph({ status }: { status: TableStatus }) {
  switch (status) {
    case 'guest':
      return (
        <g stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="-1.5" cy="-2.2" r="2.2" />
          <path d="M-5 4.2c0-2 1.6-3.2 3.5-3.2 1.2 0 2.2.5 2.8 1.3" />
          <path d="M2.2 1.2l1.4 1.4 2.6-2.8" />
        </g>
      )
    case 'paying':
      return (
        <g stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <rect x="-5.2" y="-3.5" width="10.4" height="7" rx="1.2" />
          <line x1="-5.2" y1="-1" x2="5.2" y2="-1" />
          <line x1="-3" y1="1.6" x2="-1" y2="1.6" />
        </g>
      )
    case 'ready':
      return (
        <g stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M-3.5 2.2h7c-.7-.8-1-2-1-3.2a2.5 2.5 0 0 0-5 0c0 1.2-.3 2.4-1 3.2Z" />
          <path d="M-1.2 4.2a1.4 1.4 0 0 0 2.4 0" />
        </g>
      )
    case 'preparing':
      return (
        <g stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M0-4.6c2 2.2 3.4 3.8 3.4 5.6a3.4 3.4 0 1 1-6.8 0c0-1.2.6-2.3 1.4-3.3.1 1 .8 1.5 1.4 1.5.2-1.4.4-2.6.6-3.8Z" />
        </g>
      )
    case 'occupied':
      return (
        <g stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M-3-4.2v3.2a1.5 1.5 0 0 0 3 0v-3.2" />
          <line x1="-1.5" y1="-4.2" x2="-1.5" y2="4.2" />
          <path d="M3-4.2v8.4" />
          <path d="M3-4.2c1.4.6 1.8 2 1.8 3.2H3" />
        </g>
      )
    default:
      return null
  }
}

function SvgNonTableFixture({ fixture }: { fixture: Fixture }) {
  const w = Math.max(fixture.w, 8)
  const h = Math.max(fixture.h, 8)
  const hw = w / 2
  const hh = h / 2
  const rot = fixture.angle ? `rotate(${fixture.angle})` : undefined

  const renderLabel = (fallback: string, fontSize = 13) => {
    const label = fixture.name?.trim() || fallback
    if (!label) return null
    return (
      <text
        x={0}
        y={1}
        textAnchor="middle"
        dominantBaseline="central"
        fill="var(--fl-fixture-text)"
        fontSize={fontSize}
        fontWeight={650}
        letterSpacing="0.04em"
        style={{ pointerEvents: 'none' }}
      >
        {label}
      </text>
    )
  }

  switch (fixture.type) {
    case 'wall':
      return (
        <g transform={`translate(${fixture.x}, ${fixture.y})`}>
          <g transform={rot}>
            <rect
              x={-hw}
              y={-hh}
              width={w}
              height={h}
              rx={Math.min(3, w / 2, h / 2)}
              fill="var(--fl-wall-fill)"
              stroke="var(--fl-wall-stroke)"
              strokeWidth={1}
            />
          </g>
          {fixture.name ? <title>{fixture.name}</title> : null}
        </g>
      )

    case 'column': {
      const isSquare = Math.abs(w - h) < 4
      return (
        <g transform={`translate(${fixture.x}, ${fixture.y})`}>
          <g transform={rot}>
            {isSquare && w <= 42 ? (
              <circle
                cx={0}
                cy={0}
                r={Math.min(hw, hh)}
                fill="var(--fl-column-fill)"
                stroke="var(--fl-column-stroke)"
                strokeWidth={1.8}
              />
            ) : (
              <rect
                x={-hw}
                y={-hh}
                width={w}
                height={h}
                rx={4}
                fill="var(--fl-column-fill)"
                stroke="var(--fl-column-stroke)"
                strokeWidth={1.8}
              />
            )}
            <line
              x1={-hw * 0.48}
              y1={-hh * 0.48}
              x2={hw * 0.48}
              y2={hh * 0.48}
              stroke="var(--fl-plate-bg)"
              strokeOpacity={0.35}
              strokeWidth={1.3}
            />
            <line
              x1={hw * 0.48}
              y1={-hh * 0.48}
              x2={-hw * 0.48}
              y2={hh * 0.48}
              stroke="var(--fl-plate-bg)"
              strokeOpacity={0.35}
              strokeWidth={1.3}
            />
          </g>
          {fixture.name ? <title>{fixture.name}</title> : null}
        </g>
      )
    }

    case 'window':
      return (
        <g transform={`translate(${fixture.x}, ${fixture.y})`}>
          <g transform={rot}>
            <rect
              x={-hw}
              y={-hh}
              width={w}
              height={h}
              rx={2}
              fill="var(--fl-window-fill)"
              stroke="var(--fl-window-stroke)"
              strokeWidth={1.5}
            />
            {w >= h ? (
              <>
                <line
                  x1={-hw + 3}
                  y1={-hh * 0.25}
                  x2={hw - 3}
                  y2={-hh * 0.25}
                  stroke="var(--fl-window-stroke)"
                  strokeWidth={1}
                  strokeOpacity={0.85}
                />
                <line
                  x1={-hw + 3}
                  y1={hh * 0.25}
                  x2={hw - 3}
                  y2={hh * 0.25}
                  stroke="var(--fl-window-stroke)"
                  strokeWidth={1}
                  strokeOpacity={0.85}
                />
              </>
            ) : (
              <>
                <line
                  x1={-hw * 0.25}
                  y1={-hh + 3}
                  x2={-hw * 0.25}
                  y2={hh - 3}
                  stroke="var(--fl-window-stroke)"
                  strokeWidth={1}
                  strokeOpacity={0.85}
                />
                <line
                  x1={hw * 0.25}
                  y1={-hh + 3}
                  x2={hw * 0.25}
                  y2={hh - 3}
                  stroke="var(--fl-window-stroke)"
                  strokeWidth={1}
                  strokeOpacity={0.85}
                />
              </>
            )}
          </g>
          {fixture.name ? <title>{fixture.name}</title> : null}
        </g>
      )

    case 'door': {
      const span = Math.max(w, h, 24)
      const swingR = Math.min(span, 44)
      return (
        <g transform={`translate(${fixture.x}, ${fixture.y})`}>
          <g transform={rot}>
            {/* Wall jambs */}
            <rect
              x={-hw}
              y={-Math.max(hh, 3)}
              width={4}
              height={Math.max(h, 6)}
              fill="var(--fl-wall-fill)"
            />
            <rect
              x={hw - 4}
              y={-Math.max(hh, 3)}
              width={4}
              height={Math.max(h, 6)}
              fill="var(--fl-wall-fill)"
            />
            {/* Swing arc */}
            <path
              d={`M ${-hw + 2} 0 L ${-hw + 2} ${swingR} A ${swingR} ${swingR} 0 0 0 ${-hw + 2 + swingR} 0`}
              fill="none"
              stroke="var(--fl-door-arc)"
              strokeWidth={1.3}
              strokeDasharray="3 3"
            />
            {/* Door leaf */}
            <line
              x1={-hw + 2}
              y1={0}
              x2={-hw + 2}
              y2={swingR}
              stroke="var(--fl-door-stroke)"
              strokeWidth={2.5}
              strokeLinecap="round"
            />
          </g>
          {fixture.name ? <title>{fixture.name}</title> : null}
        </g>
      )
    }

    case 'bar':
      return (
        <g transform={`translate(${fixture.x}, ${fixture.y})`}>
          <g transform={rot}>
            <rect
              x={-hw}
              y={-hh}
              width={w}
              height={h}
              rx={8}
              fill="var(--fl-bar-fill)"
              stroke="var(--fl-bar-stroke)"
              strokeWidth={2}
            />
            <rect
              x={-hw + 5}
              y={-hh + 5}
              width={Math.max(0, w - 10)}
              height={Math.max(0, h - 10)}
              rx={5}
              fill="none"
              stroke="var(--fl-bar-rail)"
              strokeWidth={1.2}
              strokeDasharray="6 4"
            />
          </g>
          {renderLabel('BAR', Math.min(15, Math.max(11, Math.min(w, h) * 0.28)))}
        </g>
      )

    case 'kitchen':
      return (
        <g transform={`translate(${fixture.x}, ${fixture.y})`}>
          <g transform={rot}>
            <rect
              x={-hw}
              y={-hh}
              width={w}
              height={h}
              rx={8}
              fill="var(--fl-kitchen-fill)"
              stroke="var(--fl-kitchen-stroke)"
              strokeWidth={2}
              strokeDasharray={fixture.uncertain ? '6 4' : undefined}
            />
            <line
              x1={-hw + 8}
              y1={hh - 8}
              x2={hw - 8}
              y2={hh - 8}
              stroke="var(--fl-kitchen-stroke)"
              strokeWidth={1.5}
              strokeOpacity={0.5}
            />
          </g>
          {renderLabel('KUCHYNĚ', Math.min(14, Math.max(11, Math.min(w, h) * 0.24)))}
        </g>
      )

    case 'wc':
      return (
        <g transform={`translate(${fixture.x}, ${fixture.y})`}>
          <g transform={rot}>
            <rect
              x={-hw}
              y={-hh}
              width={w}
              height={h}
              rx={8}
              fill="var(--fl-wc-fill)"
              stroke="var(--fl-wc-stroke)"
              strokeWidth={1.8}
            />
          </g>
          {renderLabel('WC', 13)}
        </g>
      )

    case 'entrance':
      return (
        <g transform={`translate(${fixture.x}, ${fixture.y})`}>
          <g transform={rot}>
            <rect
              x={-hw}
              y={-hh}
              width={w}
              height={h}
              rx={8}
              fill="var(--fl-entrance-fill)"
              stroke="var(--fl-entrance-stroke)"
              strokeWidth={1.8}
              strokeDasharray="5 3"
            />
          </g>
          {renderLabel('VSTUP', 12)}
        </g>
      )

    case 'text':
      return (
        <g transform={`translate(${fixture.x}, ${fixture.y})`}>
          <text
            x={0}
            y={0}
            textAnchor="middle"
            dominantBaseline="central"
            fill="var(--fl-text-subtle)"
            fontSize={Math.max(12, Math.min(24, h * 0.65 || 15))}
            fontWeight={600}
            letterSpacing="0.03em"
            style={{ pointerEvents: 'none' }}
          >
            {fixture.name}
          </text>
        </g>
      )

    default:
      return null
  }
}

interface SvgTableProps {
  meta: TableMeta
  isSelected: boolean
  isDimmed: boolean
  waitLimit: number
  onSelectTable: (id: string) => void
}

const SvgTable = React.memo(function SvgTable({
  meta,
  isSelected,
  isDimmed,
  waitLimit,
  onSelectTable,
}: SvgTableProps) {
  const { fixture, status, isOccupied, totalCents, guests, elapsedMinutes, isWaitingWarning } = meta
  const cfg = STATUS_CONFIG[status]
  const w = Math.max(fixture.w, 34)
  const h = Math.max(fixture.h, 34)
  const hw = w / 2
  const hh = h / 2
  const minDim = Math.min(w, h)
  const isCompact = fixture.type === 'seat' || minDim < 58
  const isLarge = minDim >= 92 && w >= 92
  const rot = fixture.angle ? `rotate(${fixture.angle})` : undefined
  const chairs = useMemo(() => computeChairs(fixture), [fixture])

  const ariaParts = [fixture.name, cfg.label]
  if (isOccupied) {
    if (totalCents > 0) ariaParts.push(formatCzk(totalCents))
    if (guests > 0) ariaParts.push(formatGuestsLabel(guests))
    ariaParts.push(formatElapsed(elapsedMinutes))
    if (isWaitingWarning) {
      ariaParts.push(`Upozornění: čeká ${meta.waitMinutes} min (limit ${waitLimit} min)`)
    }
  } else if (fixture.seats > 0) {
    ariaParts.push(formatSeatsLabel(fixture.seats))
  }
  const ariaLabel = ariaParts.join(', ')

  const maxNameChars = Math.max(5, Math.floor(w / (isCompact ? 7.5 : 8.5)))
  const displayName = truncateText(fixture.name, maxNameChars)

  const handleKeyDown = (e: React.KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelectTable(fixture.id)
    }
  }

  const renderShape = (extraPad: number, props: React.SVGAttributes<SVGElement>) => {
    const sw = w + extraPad * 2
    const sh = h + extraPad * 2
    if (fixture.type === 'round') {
      return <ellipse cx={0} cy={0} rx={sw / 2} ry={sh / 2} {...props} />
    }
    if (fixture.type === 'oval') {
      return (
        <rect
          x={-sw / 2}
          y={-sh / 2}
          width={sw}
          height={sh}
          rx={Math.min(sw, sh) / 2}
          ry={Math.min(sw, sh) / 2}
          {...props}
        />
      )
    }
    if (fixture.type === 'seat') {
      return <circle cx={0} cy={0} r={Math.min(sw, sh) / 2} {...props} />
    }
    return (
      <rect
        x={-sw / 2}
        y={-sh / 2}
        width={sw}
        height={sh}
        rx={Math.min(12, sw / 5, sh / 5)}
        {...props}
      />
    )
  }

  // Compute upright corner anchor offsets (using bounding circle estimate for rotated shapes)
  const rad = ((fixture.angle || 0) * Math.PI) / 180
  const absCos = Math.abs(Math.cos(rad))
  const absSin = Math.abs(Math.sin(rad))
  const bboxHalfW = hw * absCos + hh * absSin
  const bboxHalfH = hw * absSin + hh * absCos

  return (
    <g
      transform={`translate(${fixture.x}, ${fixture.y})`}
      className={`${styles.tableGroup} ${isDimmed ? styles.tableDimmed : ''}`}
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-pressed={isSelected}
      data-table-id={fixture.id}
      onClick={(e) => {
        e.stopPropagation()
        onSelectTable(fixture.id)
      }}
      onKeyDown={handleKeyDown}
    >
      <title>{ariaLabel}</title>

      {/* Rotated physical table + chairs */}
      <g transform={rot}>
        {/* Chairs around table */}
        {chairs.map((ch, idx) => {
          const occupiedSeat = isOccupied && idx < guests
          return (
            <g
              key={idx}
              transform={`translate(${ch.x.toFixed(1)}, ${ch.y.toFixed(1)}) rotate(${ch.angle.toFixed(1)})`}
            >
              {/* Backrest */}
              <rect
                x={-8}
                y={-5}
                width={16}
                height={4}
                rx={2}
                fill={occupiedSeat ? cfg.strokeVar : 'var(--fl-chair-empty-stroke)'}
                opacity={occupiedSeat ? 0.9 : 0.72}
              />
              {/* Seat cushion */}
              <rect
                x={-7}
                y={-1}
                width={14}
                height={5.5}
                rx={2}
                fill={occupiedSeat ? cfg.fillVar : 'var(--fl-chair-empty-fill)'}
                stroke={occupiedSeat ? cfg.strokeVar : 'var(--fl-chair-empty-stroke)'}
                strokeWidth={1.1}
              />
            </g>
          )
        })}

        {/* Bar stool outer rim detail for seat type */}
        {fixture.type === 'seat' && (
          <circle
            cx={0}
            cy={0}
            r={Math.min(hw, hh) + 3.5}
            fill="none"
            stroke={cfg.strokeVar}
            strokeOpacity={0.32}
            strokeWidth={1.5}
            strokeDasharray="10 6"
          />
        )}

        {/* Keyboard focus ring */}
        {renderShape(8, {
          className: styles.tableFocus,
          fill: 'none',
          stroke: 'var(--st-select-ring)',
          strokeWidth: 2.5,
          strokeDasharray: '4 3',
        })}

        {/* Main table body */}
        {renderShape(0, {
          className: styles.tableBody,
          fill: cfg.fillVar,
          stroke: isSelected ? 'var(--st-select-ring)' : cfg.strokeVar,
          strokeWidth: isSelected ? 3 : 1.5,
          strokeDasharray: fixture.uncertain ? '5 3' : undefined,
        })}
      </g>

      {/* HORIZONTAL (upright) Labels & Operational Info */}
      <g style={{ pointerEvents: 'none' }}>
        {isCompact ? (
          <>
            <text
              x={0}
              y={isOccupied && totalCents > 0 ? -5 : 1}
              textAnchor="middle"
              dominantBaseline="central"
              fill={cfg.textVar}
              fontSize={12.5}
              fontWeight={750}
            >
              {displayName}
            </text>
            {isOccupied && (
              <text
                x={0}
                y={9}
                textAnchor="middle"
                dominantBaseline="central"
                fill={cfg.subVar}
                fontSize={10}
                fontWeight={650}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {totalCents > 0 ? formatCzk(totalCents) : formatElapsed(elapsedMinutes)}
              </text>
            )}
          </>
        ) : (
          <>
            {/* Table name */}
            <text
              x={0}
              y={isOccupied ? (isLarge ? -20 : -15) : -5}
              textAnchor="middle"
              dominantBaseline="central"
              fill={cfg.textVar}
              fontSize={isLarge ? 15 : 13.5}
              fontWeight={750}
            >
              {displayName}
            </text>

            {isOccupied ? (
              <>
                {/* Amount (or status if 0 Kč) */}
                <text
                  x={0}
                  y={isLarge ? 1 : 2}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill={cfg.textVar}
                  fontSize={isLarge ? 15 : 13}
                  fontWeight={800}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {totalCents > 0 ? formatCzk(totalCents) : cfg.shortLabel}
                </text>

                {/* Guests & Elapsed */}
                <text
                  x={0}
                  y={isLarge ? 21 : 17}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill={cfg.subVar}
                  fontSize={isLarge ? 11.5 : 10.5}
                  fontWeight={600}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {`${guests > 0 ? `${guests} os.` : '—'} · ${formatElapsed(elapsedMinutes)}`}
                </text>
              </>
            ) : (
              <text
                x={0}
                y={12}
                textAnchor="middle"
                dominantBaseline="central"
                fill={cfg.subVar}
                fontSize={11}
                fontWeight={500}
              >
                {fixture.seats > 0 ? formatSeatsLabel(fixture.seats) : 'Volný'}
              </text>
            )}
          </>
        )}

        {/* Top-left Status Icon Badge (for all non-free states) */}
        {isOccupied && (
          <g transform={`translate(${(-bboxHalfW + 8).toFixed(1)}, ${(-bboxHalfH + 6).toFixed(1)})`}>
            <circle
              cx={0}
              cy={0}
              r={10.5}
              fill={cfg.badgeVar}
              stroke="var(--fl-plate-bg)"
              strokeWidth={2}
            />
            <SvgStatusGlyph status={status} />
          </g>
        )}

        {/* Secondary Ready indicator if primary status is guest or paying */}
        {(status === 'guest' || status === 'paying') && meta.hasReady && (
          <g transform={`translate(${(-bboxHalfW + 27).toFixed(1)}, ${(-bboxHalfH + 6).toFixed(1)})`}>
            <circle
              cx={0}
              cy={0}
              r={8.5}
              fill="var(--st-ready-badge)"
              stroke="var(--fl-plate-bg)"
              strokeWidth={1.8}
            />
            <text
              x={0}
              y={0.5}
              textAnchor="middle"
              dominantBaseline="central"
              fill="#ffffff"
              fontSize={9.5}
              fontWeight={800}
            >
              {meta.readyCount}
            </text>
          </g>
        )}

        {/* Top-right Waiting Warning Badge (state.wait threshold exceeded) */}
        {(isWaitingWarning || meta.hasReady || meta.hasPaying || meta.hasGuestPending) && (
          <g transform={`translate(${(bboxHalfW - 8).toFixed(1)}, ${(-bboxHalfH + 6).toFixed(1)})`}>
            <rect
              x={-28}
              y={-10}
              width={56}
              height={20}
              rx={10}
              fill="var(--st-warn-bg)"
              stroke="var(--st-warn-stroke)"
              strokeWidth={1.8}
            />
            <circle cx={-19} cy={0} r={4} fill="none" stroke="var(--st-warn-text)" />
            <path d="M-19 -2V0L-17 1" stroke="var(--st-warn-text)" fill="none" />
            <text
              x={7}
              y={0.5}
              textAnchor="middle"
              dominantBaseline="central"
              fill="var(--st-warn-text)"
              fontSize={9.5}
              fontWeight={800}
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {meta.waitLabel || 'Platba'}
            </text>
          </g>
        )}

        {/* Payment lock */}
        {meta.lockedByOther && (
          <g transform={`translate(${(bboxHalfW - 8).toFixed(1)}, ${(bboxHalfH - 6).toFixed(1)})`}>
            <circle cx={0} cy={0} r={8.5} fill="#475569" stroke="var(--fl-plate-bg)" strokeWidth={1.8} />
            <g stroke="#ffffff" strokeWidth={1.4} fill="none" strokeLinecap="round">
              <rect x={-3.2} y={-0.6} width={6.4} height={4.4} rx={1} />
              <path d="M-2 -0.6V-2.2a2 2 0 0 1 4 0v1.6" />
            </g>
          </g>
        )}
      </g>
    </g>
  )
})

export default function Floor({ state, selected, onSelect, children }: FloorProps) {
  const workspaceRef = useRef<HTMLDivElement>(null)
  const [overview, setOverview] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const mapViewportRef = useRef<HTMLDivElement>(null)

  // Live clock tick every 15s for elapsed & waiting warning updates
  const [now, setNow] = useState<number>(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(id)
  }, [])

  // Active room & view mode
  const [activeRoomId, setActiveRoomId] = useState<string>(() => state.rooms[0]?.id ?? '')
  const [viewMode, setViewMode] = useState<ViewMode>('map')
  const userPickedViewRef = useRef(false)
  const [filter, setFilter] = useState<FilterId>('all')
  const [search, setSearch] = useState('')
  const [listSort, setListSort] = useState<ListSort>('priority')
  const [quickDigits, setQuickDigits] = useState('')
  const quickDigitsTimerRef = useRef<number | null>(null)

  // Zoom & pan state for interactive SVG floor map
  const [transform, setTransform] = useState<Transform>({ scale: 1, x: 0, y: 0 })
  const transformRef = useRef<Transform>(transform)
  transformRef.current = transform
  const [isDragging, setIsDragging] = useState(false)

  // Pointer gesture tracking (unified mouse drag + 2-finger pinch zoom)
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const gestureRef = useRef<{
    mode: 'idle' | 'pan' | 'pinch'
    startX: number
    startY: number
    startTx: number
    startTy: number
    moved: boolean
    prevDist: number
    prevMidX: number
    prevMidY: number
  }>({
    mode: 'idle',
    startX: 0,
    startY: 0,
    startTx: 0,
    startTy: 0,
    moved: false,
    prevDist: 0,
    prevMidX: 0,
    prevMidY: 0,
  })
  const suppressNextClickRef = useRef(false)

  // Default to big tiles on phone (< 640px), map on tablet/PC
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)')
    const syncDefaultView = (matches: boolean) => {
      if (!userPickedViewRef.current) {
        setViewMode(matches ? 'tiles' : 'map')
      }
    }
    syncDefaultView(mq.matches)
    const onChange = (e: MediaQueryListEvent) => syncDefaultView(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // Keep activeRoomId valid if rooms list changes
  useEffect(() => {
    if (state.rooms.length === 0) return
    if (activeRoomId === ALL_ROOMS_ID && viewMode !== 'map') return
    if (!state.rooms.some((r) => r.id === activeRoomId)) {
      setActiveRoomId(state.rooms[0].id)
    }
  }, [state.rooms, activeRoomId, viewMode])

  // Switch back to a real room when entering map mode from "All rooms"
  const lastConcreteRoomRef = useRef<string>(state.rooms[0]?.id ?? '')
  useEffect(() => {
    if (activeRoomId && activeRoomId !== ALL_ROOMS_ID) {
      lastConcreteRoomRef.current = activeRoomId
    }
  }, [activeRoomId])

  const handleSetViewMode = useCallback(
    (next: ViewMode) => {
      userPickedViewRef.current = true
      setViewMode(next)
      if (next === 'map' && activeRoomId === ALL_ROOMS_ID) {
        const fallback =
          state.rooms.find((r) => r.id === lastConcreteRoomRef.current)?.id ?? state.rooms[0]?.id ?? ''
        setActiveRoomId(fallback)
      }
    },
    [activeRoomId, state.rooms],
  )

  // Group bills by table id
  const billsByTable = useMemo(() => {
    const map = new Map<string, Bill[]>()
    for (const bill of state.bills) {
      const arr = map.get(bill.table)
      if (arr) arr.push(bill)
      else map.set(bill.table, [bill])
    }
    return map
  }, [state.bills])

  // Compute metadata for every table across all rooms
  const { allTables, tableMetaById, roomStats } = useMemo(() => {
    const all: TableMeta[] = []
    const byId = new Map<string, TableMeta>()
    const stats = new Map<
      string,
      {
        total: number
        occupied: number
        urgent: number
        warning: number
        ready: number
        paying: number
        guest: number
      }
    >()

    for (const room of state.rooms) {
      const st = {
        total: 0,
        occupied: 0,
        urgent: 0,
        warning: 0,
        ready: 0,
        paying: 0,
        guest: 0,
      }
      for (const f of room.objects) {
        if (!isTable(f)) continue
        const meta = computeTableMeta(
          f,
          room,
          billsByTable.get(f.id) ?? [],
          state.payments,
          state.wait,
          now,
          (state.prepaidTickets ?? []).filter(t => t.table === f.id).map(t => t.line),
        )
        all.push(meta)
        byId.set(f.id, meta)
        st.total += 1
        if (meta.isOccupied) st.occupied += 1
        if (meta.hasReady) st.ready += 1
        if (meta.hasPaying) st.paying += 1
        if (meta.hasGuestPending) st.guest += 1
        if (meta.isWaitingWarning) st.warning += 1
        if (meta.hasGuestPending || meta.hasPaying || meta.hasReady || meta.isWaitingWarning) {
          st.urgent += 1
        }
      }
      stats.set(room.id, st)
    }

    return { allTables: all, tableMetaById: byId, roomStats: stats }
  }, [state.rooms, state.wait, billsByTable, state.payments, state.prepaidTickets, now])

  // Auto-switch room if `selected` belongs to a different concrete room
  useEffect(() => {
    if (!selected) return
    const meta = tableMetaById.get(selected)
    if (!meta) return
    if (activeRoomId !== ALL_ROOMS_ID && activeRoomId !== meta.roomId) {
      setActiveRoomId(meta.roomId)
    }
  }, [selected, tableMetaById, activeRoomId])

  const activeRoom: Room | null = useMemo(() => {
    if (activeRoomId === ALL_ROOMS_ID) return null
    return state.rooms.find((r) => r.id === activeRoomId) ?? state.rooms[0] ?? null
  }, [state.rooms, activeRoomId])

  const scopeTables = useMemo(() => {
    if (activeRoomId === ALL_ROOMS_ID) return allTables
    if (!activeRoom) return []
    return allTables.filter((t) => t.roomId === activeRoom.id)
  }, [allTables, activeRoom, activeRoomId])

  // Filter counts for current scope
  const filterCounts = useMemo(() => {
    const counts: Record<FilterId, number> = {
      all: scopeTables.length,

      free: 0,
      preparing: 0,
      guest: 0,
      occupied: 0,
      ready: 0,
      paying: 0,
    }
    for (const t of scopeTables) {
      if (t.isOccupied) counts.occupied += 1
      else counts.free += 1
      if (t.hasGuestPending) counts.guest += 1
      if (t.hasPreparing) counts.preparing += 1
      if (t.hasReady) counts.ready += 1
      if (t.hasPaying) counts.paying += 1
    }
    return counts
  }, [scopeTables])

  const normalizedSearch = useMemo(() => normalizeText(search), [search])

  // Tables matching both active filter and search query (in current scope)
  const matchingIds = useMemo(() => {
    const set = new Set<string>()
    for (const t of scopeTables) {
      if (!matchesFilter(t, filter)) continue
      if (normalizedSearch && searchRank(t, normalizedSearch) === 0) continue
      set.add(t.fixture.id)
    }
    return set
  }, [scopeTables, filter, normalizedSearch])

  // Cross-room search hits when searching in a single room
  const otherRoomSearchHits = useMemo(() => {
    if (!normalizedSearch || activeRoomId === ALL_ROOMS_ID) return []
    return allTables
      .filter((t) => t.roomId !== activeRoom?.id)
      .map((t) => ({ meta: t, rank: searchRank(t, normalizedSearch) }))
      .filter((x) => x.rank > 0)
      .sort(
        (a, b) => b.rank - a.rank || NATURAL_COLLATOR.compare(a.meta.fixture.name, b.meta.fixture.name),
      )
      .slice(0, 5)
      .map((x) => x.meta)
  }, [allTables, activeRoom?.id, activeRoomId, normalizedSearch])

  // Sorted list of visible tables for Tiles and List views
  const visibleTables = useMemo(() => {
    const filtered = scopeTables.filter((t) => matchingIds.has(t.fixture.id))
    return [...filtered].sort((a, b) => {
      if (normalizedSearch) {
        const rankDiff = searchRank(b, normalizedSearch) - searchRank(a, normalizedSearch)
        if (rankDiff !== 0) return rankDiff
      }
      if (listSort === 'name') {
        return NATURAL_COLLATOR.compare(a.fixture.name, b.fixture.name)
      }
      if (listSort === 'amount') {
        return b.totalCents - a.totalCents || NATURAL_COLLATOR.compare(a.fixture.name, b.fixture.name)
      }
      if (listSort === 'elapsed') {
        return (
          b.elapsedMinutes - a.elapsedMinutes || NATURAL_COLLATOR.compare(a.fixture.name, b.fixture.name)
        )
      }
      // Priority sort (default)
      const pDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]
      if (pDiff !== 0) return pDiff
      if (a.isWaitingWarning !== b.isWaitingWarning) {
        return a.isWaitingWarning ? -1 : 1
      }
      return NATURAL_COLLATOR.compare(a.fixture.name, b.fixture.name)
    })
  }, [scopeTables, matchingIds, listSort, normalizedSearch])

  // Show urgent tables across all rooms.
  const urgentTables = useMemo(() => {
    return allTables
      .filter((t) => t.hasGuestPending || t.hasPaying || t.hasReady || t.isWaitingWarning)
      .sort((a, b) => {
        const pDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]
        if (pDiff !== 0) return pDiff
        if (a.isWaitingWarning !== b.isWaitingWarning) {
          return a.isWaitingWarning ? -1 : 1
        }
        return b.waitMinutes - a.waitMinutes
      })
  }, [allTables])

  const globalSummary = useMemo(() => {
    let occupied = 0
    let guests = 0
    let totalCents = 0
    for (const t of allTables) {
      if (t.isOccupied) {
        occupied += 1
        guests += t.guests
        totalCents += t.totalCents
      }
    }
    return {
      totalTables: allTables.length,
      occupied,
      guests,
      totalCents,
    }
  }, [allTables])

  const selectedMeta = selected ? (tableMetaById.get(selected) ?? null) : null

  const clampPan = useCallback((x: number, y: number, scale: number): Transform => {
    const el = mapViewportRef.current
    if (!el) return { scale, x, y }
    const rect = el.getBoundingClientRect()
    const maxX = Math.max(120, rect.width * 0.65 * scale)
    const maxY = Math.max(120, rect.height * 0.65 * scale)
    return {
      scale,
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    }
  }, [])

  const fitMap = useCallback(() => {
    setTransform({ scale: 1, x: 0, y: 0 })
  }, [])

  // Reset zoom when switching rooms
  useEffect(() => {
    setTransform({ scale: 1, x: 0, y: 0 })
  }, [activeRoom?.id])

  const zoomBy = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      const el = mapViewportRef.current
      const prev = transformRef.current
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor))
      if (nextScale === prev.scale) return

      if (el && clientX != null && clientY != null) {
        const rect = el.getBoundingClientRect()
        const px = clientX - rect.left - rect.width / 2
        const py = clientY - rect.top - rect.height / 2
        const ux = (px - prev.x) / prev.scale
        const uy = (py - prev.y) / prev.scale
        const nx = px - ux * nextScale
        const ny = py - uy * nextScale
        transformRef.current = clampPan(nx, ny, nextScale)
        setTransform(transformRef.current)
      } else {
        const ratio = nextScale / prev.scale
        transformRef.current = clampPan(prev.x * ratio, prev.y * ratio, nextScale)
        setTransform(transformRef.current)
      }
    },
    [clampPan],
  )

  // Non-passive wheel zoom listener on map viewport
  useEffect(() => {
    const el = mapViewportRef.current
    if (!el || viewMode !== 'map') return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const factor = wheelZoomFactor(e)
      zoomBy(factor, e.clientX, e.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [viewMode, zoomBy])

  // Select table helper (also switches room if needed)
  const selectTable = useCallback(
    (id: string) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false
        return
      }
      const meta = tableMetaById.get(id)
      if (meta && activeRoomId !== ALL_ROOMS_ID && activeRoomId !== meta.roomId) {
        setActiveRoomId(meta.roomId)
      }
      onSelect(id)
    },
    [tableMetaById, activeRoomId, onSelect],
  )

  // Find best table matching a text/digit query
  const findBestMatch = useCallback(
    (query: string): TableMeta | null => {
      const norm = normalizeText(query)
      if (!norm) return null
      let best: { meta: TableMeta; score: number } | null = null
      for (const t of allTables) {
        const rank = searchRank(t, norm)
        if (rank === 0) continue
        // Slight preference for active room on equal rank
        const score = rank * 10 + (t.roomId === activeRoom?.id ? 1 : 0)
        if (
          !best ||
          score > best.score ||
          (score === best.score && NATURAL_COLLATOR.compare(t.fixture.name, best.meta.fixture.name) < 0)
        ) {
          best = { meta: t, score }
        }
      }
      return best?.meta ?? null
    },
    [allTables, activeRoom?.id],
  )

  // Keyboard shortcuts for PC operational speed
  useEffect(() => {
    const clearQuickDigitsLater = () => {
      if (quickDigitsTimerRef.current) {
        window.clearTimeout(quickDigitsTimerRef.current)
      }
      quickDigitsTimerRef.current = window.setTimeout(() => {
        setQuickDigits('')
      }, 2000)
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (!workspaceRef.current?.getClientRects().length) return
      if (e.key === 'Escape' && overview) { setOverview(false); return }
      const inSearch = document.activeElement === searchInputRef.current

      if (e.key === 'Escape') {
        if (quickDigits) {
          e.preventDefault()
          setQuickDigits('')
          return
        }
        if (inSearch) {
          e.preventDefault()
          if (search) setSearch('')
          searchInputRef.current?.blur()
          return
        }
        if (!isEditableElement(e.target) && selected) {
          e.preventDefault()
          onSelect('')
        }
        return
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }

      if (isEditableElement(e.target)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return

      if (e.key === '/') {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }

      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault()
        setQuickDigits((prev) => `${prev}${e.key}`.slice(0, 6))
        clearQuickDigitsLater()
        return
      }

      if (quickDigits && e.key === 'Backspace') {
        e.preventDefault()
        setQuickDigits((prev) => prev.slice(0, -1))
        clearQuickDigitsLater()
        return
      }

      if (quickDigits && e.key === 'Enter') {
        e.preventDefault()
        const match = findBestMatch(quickDigits)
        setQuickDigits('')
        if (match) {
          if (activeRoomId !== ALL_ROOMS_ID && match.roomId !== activeRoomId) {
            setActiveRoomId(match.roomId)
          }
          onSelect(match.fixture.id)
        }
        return
      }

      if (viewMode === 'map') {
        if (e.key === '+' || e.key === '=') {
          e.preventDefault()
          zoomBy(ZOOM_STEP)
          return
        }
        if (e.key === '-') {
          e.preventDefault()
          zoomBy(1 / ZOOM_STEP)
          return
        }
        if (e.key === 'f' || e.key === 'F') {
          e.preventDefault()
          fitMap()
          return
        }
      }

      if ((e.key === '[' || e.key === ']') && state.rooms.length > 1) {
        e.preventDefault()
        const idx = state.rooms.findIndex((r) => r.id === activeRoom?.id)
        const base = idx >= 0 ? idx : 0
        const nextIdx = (base + (e.key === ']' ? 1 : -1) + state.rooms.length) % state.rooms.length
        setActiveRoomId(state.rooms[nextIdx].id)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      if (quickDigitsTimerRef.current) {
        window.clearTimeout(quickDigitsTimerRef.current)
      }
    }
  }, [
    quickDigits,
    search,
    selected, overview,
    onSelect,
    findBestMatch,
    activeRoomId,
    activeRoom?.id,
    viewMode,
    zoomBy,
    fitMap,
    state.rooms,
  ])

  const quickMatchPreview = useMemo(
    () => (quickDigits ? findBestMatch(quickDigits) : null),
    [quickDigits, findBestMatch],
  )

  // Map pointer gesture handlers (mouse drag pan + touch pan + 2-finger pinch zoom)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const el = mapViewportRef.current
    if (!el) return

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = Array.from(pointersRef.current.values())

    if (pts.length === 1) {
      gestureRef.current = {
        mode: 'pan',
        startX: pts[0].x,
        startY: pts[0].y,
        startTx: transformRef.current.x,
        startTy: transformRef.current.y,
        moved: false,
        prevDist: 0,
        prevMidX: pts[0].x,
        prevMidY: pts[0].y,
      }
    } else if (pts.length === 2) {
      const dx = pts[1].x - pts[0].x
      const dy = pts[1].y - pts[0].y
      gestureRef.current = {
        mode: 'pinch',
        startX: 0,
        startY: 0,
        startTx: transformRef.current.x,
        startTy: transformRef.current.y,
        moved: true,
        prevDist: Math.hypot(dx, dy) || 1,
        prevMidX: (pts[0].x + pts[1].x) / 2,
        prevMidY: (pts[0].y + pts[1].y) / 2,
      }
      suppressNextClickRef.current = true
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = Array.from(pointersRef.current.values())
    const g = gestureRef.current

    if (pts.length === 1 && g.mode === 'pan') {
      const dx = pts[0].x - g.startX
      const dy = pts[0].y - g.startY
      if (!g.moved && Math.hypot(dx, dy) > 7) {
        g.moved = true
        suppressNextClickRef.current = true
        setIsDragging(true)
        try {
          mapViewportRef.current?.setPointerCapture(e.pointerId)
        } catch {
          // Ignore if capture is unavailable
        }
      }
      if (g.moved) {
        const cur = transformRef.current
        setTransform(clampPan(g.startTx + dx, g.startTy + dy, cur.scale))
      }
    } else if (pts.length >= 2) {
      const p0 = pts[0]
      const p1 = pts[1]
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1
      const midX = (p0.x + p1.x) / 2
      const midY = (p0.y + p1.y) / 2

      if (g.mode !== 'pinch') {
        g.mode = 'pinch'
        g.prevDist = dist
        g.prevMidX = midX
        g.prevMidY = midY
        g.moved = true
        suppressNextClickRef.current = true
        return
      }

      const el = mapViewportRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const cur = transformRef.current
      const nextScale = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, cur.scale * pinchZoomFactor(dist / Math.max(g.prevDist, 1))),
      )

      const prevRelX = g.prevMidX - rect.left - rect.width / 2
      const prevRelY = g.prevMidY - rect.top - rect.height / 2
      const nextRelX = midX - rect.left - rect.width / 2
      const nextRelY = midY - rect.top - rect.height / 2

      const ux = (prevRelX - cur.x) / cur.scale
      const uy = (prevRelY - cur.y) / cur.scale
      const nx = nextRelX - ux * nextScale
      const ny = nextRelY - uy * nextScale

      g.prevDist = dist
      g.prevMidX = midX
      g.prevMidY = midY
      transformRef.current = clampPan(nx, ny, nextScale)
      setTransform(transformRef.current)
    }
  }

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId)
    const remaining = Array.from(pointersRef.current.values())
    if (remaining.length === 1) {
      gestureRef.current = {
        mode: 'pan',
        startX: remaining[0].x,
        startY: remaining[0].y,
        startTx: transformRef.current.x,
        startTy: transformRef.current.y,
        moved: true,
        prevDist: 0,
        prevMidX: remaining[0].x,
        prevMidY: remaining[0].y,
      }
    } else if (remaining.length === 0) {
      const wasMoved = gestureRef.current.moved
      gestureRef.current.mode = 'idle'
      gestureRef.current.moved = false
      setIsDragging(false)
      if (wasMoved) {
        window.setTimeout(() => {
          suppressNextClickRef.current = false
        }, 60)
      }
    }
  }

  const handleCanvasBackgroundClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false
      return
    }
    if (selected) onSelect('')
  }

  // Layer non-table fixtures cleanly behind tables in the active room SVG
  const { zoneFixtures, structFixtures, textFixtures, roomTables } = useMemo(() => {
    if (!activeRoom) {
      return {
        zoneFixtures: [] as Fixture[],
        structFixtures: [] as Fixture[],
        textFixtures: [] as Fixture[],
        roomTables: [] as TableMeta[],
      }
    }
    const zones: Fixture[] = []
    const structs: Fixture[] = []
    const texts: Fixture[] = []
    const tables: TableMeta[] = []

    for (const f of activeRoom.objects) {
      if (isTable(f)) {
        const meta = tableMetaById.get(f.id)
        if (meta) tables.push(meta)
      } else if (f.type === 'bar' || f.type === 'kitchen' || f.type === 'wc' || f.type === 'entrance') {
        zones.push(f)
      } else if (f.type === 'text') {
        texts.push(f)
      } else {
        structs.push(f)
      }
    }
    return {
      zoneFixtures: zones,
      structFixtures: structs,
      textFixtures: texts,
      roomTables: tables,
    }
  }, [activeRoom, tableMetaById])

  // Fit the objects, including rotated furniture and chairs, without changing the saved plan.
  const viewBox = useMemo(() => {
    if (!activeRoom?.objects.length) return `0 0 ${VIEWBOX_W} ${VIEWBOX_H}`
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (const f of activeRoom.objects) {
      const angle = (f.angle * Math.PI) / 180
      const cos = Math.abs(Math.cos(angle)),
        sin = Math.abs(Math.sin(angle))
      const dx = (f.w * cos + f.h * sin) / 2
      const dy = (f.h * cos + f.w * sin) / 2
      left = Math.min(left, f.x - dx)
      right = Math.max(right, f.x + dx)
      top = Math.min(top, f.y - dy)
      bottom = Math.max(bottom, f.y + dy)
    }
    const width = Math.max(560, right - left + 90)
    const height = Math.max(350, bottom - top + 90)
    return `${(right + left - width) / 2} ${(bottom + top - height) / 2} ${width} ${height}`
  }, [activeRoom])

  // The navigation, notices and room controls can wrap independently.
  useLayoutEffect(() => {
    const el = workspaceRef.current
    if (!el || viewMode !== 'map') return
    const resize = () => {
      const offset = el.getBoundingClientRect().top + window.scrollY
      el.style.setProperty('--floor-offset', Math.round(offset) + 'px')
    }
    resize()
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(resize)
    })
    observer.observe(el.closest('section') ?? el)
    const shell = el.closest('main')?.parentElement
    if (shell) observer.observe(shell)
    window.addEventListener('resize', resize)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', resize)
    }
  }, [viewMode])

  const filters: { id: FilterId; label: string; accent?: string }[] = [
    { id: 'all', label: 'Vše' },
    { id: 'free', label: 'Volné', accent: 'bg-slate-400' },
    { id: 'occupied', label: 'Obsazené', accent: 'bg-blue-500' },
    { id: 'preparing', label: 'V přípravě', accent: 'bg-amber-500' },
    { id: 'ready', label: 'K výdeji', accent: 'bg-emerald-500' },
    { id: 'paying', label: 'K placení', accent: 'bg-rose-500' },
    { id: 'guest', label: 'K potvrzení', accent: 'bg-violet-500' },
  ]

  const sortOptions = [
    { id: 'priority', label: 'Podle stavu' },
    { id: 'name', label: 'Podle názvu' },
    { id: 'amount', label: 'Podle částky' },
    { id: 'elapsed', label: 'Podle času' },
  ] as const
  const hasRooms = state.rooms.length > 0
  const isFiltering = filter !== 'all' || normalizedSearch.length > 0

  return (
    <div className={styles.root}>
      <header className="relative pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <select
            aria-label="Místnost"
            className="h-11 min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-2 text-sm font-semibold sm:hidden dark:border-gray-700 dark:bg-gray-800"
            value={activeRoomId}
            onChange={(event) => {
              onSelect('')
              setActiveRoomId(event.target.value)
            }}
          >
            {viewMode !== 'map' && state.rooms.length > 1 && (
              <option value={ALL_ROOMS_ID}>Všechny místnosti</option>
            )}
            {state.rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
          <div
            role="group"
            aria-label="Místnosti"
            className="hidden min-w-0 max-w-full items-center gap-1 overflow-x-auto sm:flex sm:flex-1"
          >
            {viewMode !== 'map' && state.rooms.length > 1 && (
              <button
                type="button"
                aria-pressed={activeRoomId === ALL_ROOMS_ID}
                onClick={() => setActiveRoomId(ALL_ROOMS_ID)}
                className={styles.room}
              >
                Všechny místnosti
              </button>
            )}
            {state.rooms.map((room) => {
              const stats = roomStats.get(room.id)
              const active = activeRoom?.id === room.id
              return (
                <button
                  key={room.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    if (!active) onSelect('')
                    setActiveRoomId(room.id)
                  }}
                  className={styles.room}
                >
                  {room.name}
                  {stats && (
                    <span
                      className="text-xs font-medium tabular-nums"
                      title="Obsazené stoly z celkového počtu"
                    >
                      {stats.occupied}/{stats.total}
                    </span>
                  )}
                  {!!stats?.urgent && !active && (
                    <Bell size={14} aria-label="Stoly čekající na obsluhu" />
                  )}
                </button>
              )
            })}
          </div>

          {/* Search input + View switcher */}
          <div className="contents sm:flex sm:items-center sm:gap-2">
            <div className="relative order-1 w-full min-w-0 sm:order-none sm:w-44 lg:w-56">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    const best = findBestMatch(search)
                    if (best) {
                      if (activeRoomId !== ALL_ROOMS_ID && best.roomId !== activeRoomId) {
                        setActiveRoomId(best.roomId)
                      }
                      onSelect(best.fixture.id)
                      searchInputRef.current?.blur()
                    }
                  }
                }}
                placeholder="Hledat stůl"
                aria-label="Hledat stůl podle čísla nebo názvu"
                className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-8 pr-8 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/25 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-800"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Vymazat hledání"
                  className={`${styles.compactBtn} absolute right-0.5 top-1/2 inline-flex -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200`}
                >
                  <X className="h-4 w-4" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-400 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-500 lg:inline-block">
                  /
                </kbd>
              )}
            </div>

            {/* View mode switcher: Map / Tiles / List */}
            <div
              role="group"
              aria-label="Zobrazení stolů"
              className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
            >
              {(
                [
                  { id: 'map', label: 'Plán', icon: MapIcon },
                  { id: 'tiles', label: 'Karty', icon: LayoutGrid },
                  { id: 'list', label: 'Seznam', icon: List },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const active = viewMode === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSetViewMode(id)}
                    aria-pressed={active}
                    aria-label={label}
                    title={label}
                    className={`${styles.chipBtn} inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all sm:text-sm ${
                      active
                        ? 'bg-white text-brand-700 shadow-sm dark:bg-slate-700 dark:text-brand-300'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden lg:inline">{label}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <select
            aria-label="Filtrovat stoly"
            className="h-11 min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-2 text-sm font-medium lg:hidden dark:border-gray-700 dark:bg-gray-800"
            value={filter}
            onChange={(e) => setFilter(e.target.value as FilterId)}
          >
            {filters.map((f) => (
              <option value={f.id} key={f.id}>
                {f.id === 'all' ? 'Všechny stoly' : f.label} ({filterCounts[f.id]})
              </option>
            ))}
          </select>
          <div
            role="group"
            aria-label="Filtry stolů"
            className="hidden min-w-0 items-center gap-1 overflow-x-auto lg:flex"
          >
            {filters.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className={`${styles.chipBtn} inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-slate-600 hover:bg-gray-100 aria-pressed:bg-gray-200/80 aria-pressed:text-gray-950 dark:text-slate-300 dark:hover:bg-gray-800 dark:aria-pressed:bg-gray-700 dark:aria-pressed:text-white`}
              >
                {f.accent && <span className={'h-2 w-2 rounded-full ' + f.accent} aria-hidden="true" />}
                {f.label}
                <span className="text-xs tabular-nums opacity-80">{filterCounts[f.id]}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label={`K vyřízení (${urgentTables.length})`}
            aria-expanded={overview}
            onClick={() => setOverview(!overview)}
            className={`${styles.chipBtn} ml-auto inline-flex items-center gap-2 rounded-lg px-2 text-sm font-medium text-slate-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-gray-800`}
          >
            <Bell
              size={16}
              className={urgentTables.length ? 'text-brand-600 dark:text-brand-300' : ''}
            />
            <span className="hidden sm:inline">K vyřízení</span>({urgentTables.length})
            <ChevronRight className={overview ? '-rotate-90' : 'rotate-90'} size={15} />
          </button>
          {viewMode !== 'map' && (
            <label className="relative flex h-11 items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-700 focus-within:ring-2 focus-within:ring-brand-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200">
              <ArrowUpDown size={16} />
              <span className="hidden sm:inline">
                {sortOptions.find((o) => o.id === listSort)?.label}
              </span>
              <select
                aria-label="Řadit stoly"
                value={listSort}
                onChange={(e) => setListSort(e.target.value as ListSort)}
                className="absolute inset-0 w-full cursor-pointer opacity-0"
              >
                {sortOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {overview && (
          <>
          <button aria-label="Zavřít přehled" className="fixed inset-0 z-30" onClick={() => setOverview(false)} />
          <div className="absolute right-0 top-full z-[31] max-h-[60dvh] w-full max-w-xl overflow-auto space-y-3 rounded-2xl border border-gray-200 bg-white p-4 text-sm shadow-xl dark:border-gray-700 dark:bg-gray-900">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <strong>Celá restaurace</strong>
              <span>
                Obsazené stoly {globalSummary.occupied}/{globalSummary.totalTables}
              </span>
              <span>{formatGuestsLabel(globalSummary.guests)}</span>
              <span>K úhradě {formatCzk(globalSummary.totalCents)}</span>
            </div>
            {urgentTables.length ? (
              <div className="flex flex-wrap gap-2">
                {urgentTables.map((t) => (
                  <button
                    key={t.fixture.id}
                    onClick={() => {
                      selectTable(t.fixture.id)
                      setOverview(false)
                    }}
                    className={`rounded-lg border px-3 py-2 text-left ${STATUS_CONFIG[t.status].cardClass}`}
                  >
                    <strong>{t.fixture.name}</strong> · {t.roomName}
                    {t.reasons.map(reason => (
                      <span key={reason.label} className={`block text-xs ${reason.late ? 'font-bold' : ''}`}>
                        {reason.label}{reason.time && ' · ' + reason.time}
                      </span>
                    ))}
                  </button>
                ))}
              </div>
            ) : (
              <p>Vše je vyřízeno.</p>
            )}
            <p className="text-xs text-gray-500 dark:text-gray-400">Čas od objednání zobrazíme po {state.wait} min. U hotových jídel, žádostí o platbu a nových QR objednávek běží čas od dané události.</p>
            <p className="hidden text-xs text-gray-500 dark:text-gray-400 md:block">
              Číslo a Enter vyberou stůl · / vyhledávání · + a − přiblížení · F celý plán · [ a ] změna
              místnosti
            </p>
          </div></>
        )}
        {/* Cross-room search results quick jump */}
        {otherRoomSearchHits.length > 0 && (
          <div
            aria-live="polite"
            className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs dark:bg-slate-800/90"
          >
            <span className="font-medium text-slate-500 dark:text-slate-400">V jiných místnostech:</span>
            {otherRoomSearchHits.map((t) => (
              <button
                key={t.fixture.id}
                type="button"
                onClick={() => {
                  setActiveRoomId(t.roomId)
                  onSelect(t.fixture.id)
                }}
                className={`${styles.chipBtn} inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 font-semibold text-slate-800 shadow-sm hover:bg-brand-50 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${STATUS_CONFIG[t.status].dotClass}`}
                  aria-hidden="true"
                />
                <span>{t.fixture.name}</span>
                <span className="font-normal text-slate-500 dark:text-slate-400">({t.roomName})</span>
              </button>
            ))}
          </div>
        )}
      </header>

      {/* MAIN WORKSPACE: Stage (Map / Tiles / List) + Responsive Detail Panel */}
      <div ref={workspaceRef} className={styles.workspace} data-map={viewMode === 'map'}>
        <div className={styles.stage}>
          {!hasRooms ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <MapIcon className="mb-3 h-12 w-12 text-slate-400" />
              <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100">
                Žádné místnosti v plánku
              </h2>
              <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
                Přidejte místnost a stoly v nastavení restaurace, poté se zde zobrazí provozní mapa.
              </p>
            </div>
          ) : viewMode === 'map' && activeRoom ? (
            /* INTERACTIVE SVG FLOOR MAP */
            <div
              ref={mapViewportRef}
              className={`${styles.mapViewport} ${isDragging ? styles.mapViewportDragging : ''}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
              onClick={handleCanvasBackgroundClick}
              onDoubleClick={(e) => {
                if ((e.target as Element)?.closest('[data-table-id]')) return
                fitMap()
              }}
            >
              <div
                className={styles.mapTransform}
                style={{
                  transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
                }}
              >
                <svg
                  viewBox={viewBox}
                  preserveAspectRatio="xMidYMid meet"
                  className={styles.mapSvg}
                  role="img"
                  aria-label={`Plán místnosti ${activeRoom.name}`}
                >
                  {/* Layer 1: Functional zones (bar, kitchen, wc, entrance) */}
                  <g>
                    {zoneFixtures.map((f) => (
                      <SvgNonTableFixture key={f.id} fixture={f} />
                    ))}
                  </g>

                  {/* Layer 2: Structural fixtures (wall, window, door, column) */}
                  <g>
                    {structFixtures.map((f) => (
                      <SvgNonTableFixture key={f.id} fixture={f} />
                    ))}
                  </g>

                  {/* Layer 3: Text annotations */}
                  <g>
                    {textFixtures.map((f) => (
                      <SvgNonTableFixture key={f.id} fixture={f} />
                    ))}
                  </g>

                  {/* Layer 4: Interactive Tables */}
                  <g>
                    {roomTables.map((meta) => (
                      <SvgTable
                        key={meta.fixture.id}
                        meta={meta}
                        isSelected={selected === meta.fixture.id}
                        isDimmed={isFiltering && !matchingIds.has(meta.fixture.id)}
                        waitLimit={state.wait}
                        onSelectTable={selectTable}
                      />
                    ))}
                  </g>
                </svg>
              </div>

              {/* Direct-digit quick jump HUD pill */}
              {quickDigits && (
                <div
                  aria-live="polite"
                  className="pointer-events-none absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-brand-500/40 bg-slate-900/95 px-4 py-2 text-sm text-white shadow-xl backdrop-blur"
                >
                  <Keyboard className="h-4 w-4 text-brand-400" />
                  <span className="font-bold tabular-nums">{quickDigits}</span>
                  {quickMatchPreview ? (
                    <span className="text-slate-300">
                      → <strong className="text-white">{quickMatchPreview.fixture.name}</strong> (
                      {quickMatchPreview.roomName}) · Enter
                    </span>
                  ) : (
                    <span className="text-rose-300">Nenalezeno</span>
                  )}
                </div>
              )}

              {/* Zoom & Fit Controls (bottom-right) */}
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-3 right-1 z-10 flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1 shadow-sm backdrop-blur-md dark:border-slate-700 dark:bg-slate-900/95"
                role="group"
                aria-label="Ovládání přiblížení plánu"
              >
                <button
                  type="button"
                  onClick={() => zoomBy(1 / ZOOM_STEP)}
                  aria-label="Oddálit plán"
                  title="Oddálit (-)"
                  className={`${styles.compactBtn} inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800`}
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={fitMap}
                  aria-label="Přizpůsobit plán obrazovce"
                  title="Přizpůsobit obrazovce (F)"
                  className={`${styles.chipBtn} inline-flex items-center gap-1 rounded-lg px-2 text-xs font-semibold tabular-nums text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800`}
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span>{Math.round(transform.scale * 100)}%</span>
                </button>
                <button
                  type="button"
                  onClick={() => zoomBy(ZOOM_STEP)}
                  aria-label="Přiblížit plán"
                  title="Přiblížit (+)"
                  className={`${styles.compactBtn} inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800`}
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : viewMode === 'tiles' ? (
            /* BIG TILES VIEW (Phone default 2-3 cols, also tablet & PC) */
            <div className="flex-1 pb-6">
              {visibleTables.length === 0 ? (
                <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center">
                  <p className="text-base font-semibold text-slate-700 dark:text-slate-200">
                    Žádné stoly neodpovídají filtru
                  </p>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Zkuste změnit filtr nebo hledaný výraz.
                  </p>
                  {isFiltering && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilter('all')
                        setSearch('')
                      }}
                      className="mt-3 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
                    >
                      Zobrazit všechny stoly
                    </button>
                  )}
                </div>
              ) : (
                <div className={styles.tilesGrid}>
                  {visibleTables.map((meta) => {
                    const cfg = STATUS_CONFIG[meta.status]
                    const isSel = selected === meta.fixture.id
                    return (
                      <button
                        key={meta.fixture.id}
                        type="button"
                        onClick={() => selectTable(meta.fixture.id)}
                        aria-pressed={isSel}
                        className={`relative flex min-h-[124px] flex-col justify-between rounded-2xl border p-2.5 shadow-sm sm:p-4 text-left transition-all active:scale-[0.98] ${
                          isSel ? '' : cfg.cardClass
                        } ${isSel ? 'bg-brand-50 dark:bg-brand-400/10 border-transparent' : ''}`}
                      >
                        {/* Top row: Name + Status Icon */}
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <div className="truncate text-base font-bold leading-tight text-slate-900 dark:text-white sm:text-lg">
                              {meta.fixture.name}
                            </div>
                            {activeRoomId === ALL_ROOMS_ID && (
                              <div className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {meta.roomName}
                              </div>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {meta.lockedByOther && (
                              <span
                                title="Probíhá platba"
                                className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                              >
                                <Lock className="h-3.5 w-3.5" />
                              </span>
                            )}
                            <span
                              className={`inline-flex h-7 w-7 items-center justify-center rounded-full ${cfg.pillClass}`}
                              title={cfg.label}
                            >
                              <StatusIcon status={meta.status} className="h-4 w-4" />
                            </span>
                          </div>
                        </div>

                        {/* Middle: Amount + Status Badge + Warning */}
                        <div className="my-2">
                          {meta.isOccupied ? (
                            <div className="text-lg font-bold tracking-tight tabular-nums text-slate-900 dark:text-white sm:text-xl">
                              {formatCzk(meta.totalCents)}
                            </div>
                          ) : (
                            <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                              Volný
                            </div>
                          )}

                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {meta.isOccupied && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${cfg.pillClass}`}
                              >
                                {cfg.label}
                              </span>
                            )}
                            {(meta.status === 'guest' || meta.status === 'paying') && meta.hasReady && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-200">
                                <Bell className="h-3 w-3" />
                                {meta.readyCount}
                              </span>
                            )}
                            {meta.isWaitingWarning && (
                              <span
                                className={`inline-flex items-center gap-0.5 rounded-md bg-red-500/10 px-1.5 py-0.5 text-[11px] font-bold text-red-700 dark:text-red-300`}
                                title={`Čeká déle než ${state.wait} min`}
                              >
                                <AlertCircle className="h-3 w-3" />
                                {meta.waitMinutes} min
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Bottom: Guests + Elapsed */}
                        <div className="flex flex-wrap items-center justify-between gap-1 border-t border-slate-200/70 pt-2 text-xs font-medium text-slate-600 dark:border-slate-700/70 dark:text-slate-300">
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Users className="h-3.5 w-3.5 opacity-75" />
                            {meta.isOccupied
                              ? meta.fixture.seats > 0
                                ? `${meta.guests}/${meta.fixture.seats}`
                                : meta.guests
                              : meta.fixture.seats > 0
                                ? formatSeatsLabel(meta.fixture.seats)
                                : '—'}
                          </span>
                          {meta.isOccupied && (
                            <span
                              className={`inline-flex items-center gap-1 tabular-nums ${
                                meta.isWaitingWarning ? 'font-bold text-red-600 dark:text-red-400' : ''
                              }`}
                            >
                              <Clock className="h-3.5 w-3.5 opacity-75" />
                              {formatElapsed(meta.elapsedMinutes)}
                            </span>
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          ) : (
            /* OPERATIONAL LIST VIEW (all screen sizes) */
            <div className="flex-1 pb-6">
              {visibleTables.length === 0 ? (
                <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center">
                  <p className="text-base font-semibold text-slate-700 dark:text-slate-200">
                    Žádné stoly neodpovídají filtru
                  </p>
                  {isFiltering && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilter('all')
                        setSearch('')
                      }}
                      className="mt-3 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
                    >
                      Zobrazit všechny stoly
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {visibleTables.map((meta) => {
                    const cfg = STATUS_CONFIG[meta.status]
                    const isSel = selected === meta.fixture.id
                    return (
                      <button
                        key={meta.fixture.id}
                        type="button"
                        onClick={() => selectTable(meta.fixture.id)}
                        aria-pressed={isSel}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all ${
                          isSel ? '' : cfg.cardClass
                        } ${isSel ? 'bg-brand-50 dark:bg-brand-400/10 border-transparent' : ''}`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${cfg.pillClass}`}
                          >
                            <StatusIcon status={meta.status} className="h-5 w-5" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-base font-bold text-slate-900 dark:text-white">
                                {meta.fixture.name}
                              </span>
                              {activeRoomId === ALL_ROOMS_ID && (
                                <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                                  {meta.roomName}
                                </span>
                              )}
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-xs font-medium ${cfg.pillClass}`}
                              >
                                {cfg.label}
                              </span>

                              {meta.lockedByOther && (
                                <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                                  <Lock className="h-3 w-3" />
                                  Probíhá platba
                                </span>
                              )}
                              {meta.isWaitingWarning && (
                                <span
                                  className={`inline-flex items-center gap-0.5 rounded-md bg-red-500/10 px-1.5 py-0.5 text-[11px] font-bold text-red-700 dark:text-red-300`}
                                >
                                  <AlertCircle className="h-3 w-3" />
                                  Čeká {meta.waitMinutes} min
                                </span>
                              )}
                            </div>

                            <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Users className="h-3.5 w-3.5" />
                                {meta.isOccupied
                                  ? meta.fixture.seats > 0
                                    ? `${meta.guests} / ${meta.fixture.seats}`
                                    : formatGuestsLabel(meta.guests)
                                  : meta.fixture.seats > 0
                                    ? formatSeatsLabel(meta.fixture.seats)
                                    : 'Volný'}
                              </span>
                              {meta.isOccupied && (
                                <span className="inline-flex items-center gap-1 tabular-nums">
                                  <Clock className="h-3.5 w-3.5" />
                                  {formatElapsed(meta.elapsedMinutes)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <div className="text-right">
                            {meta.isOccupied ? (
                              <div className="text-base font-extrabold tabular-nums text-slate-900 dark:text-white">
                                {formatCzk(meta.totalCents)}
                              </div>
                            ) : (
                              <div className="text-xs font-medium text-slate-400">—</div>
                            )}
                          </div>
                          <ChevronRight className="h-4 w-4 text-slate-400" />
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Backdrop for mobile / tablet overlays */}
        <div
          className={`${styles.backdrop} ${selected ? styles.backdropVisible : ''}`}
          onClick={() => onSelect('')}
          aria-hidden="true"
        />

        <aside
          aria-label={`Detail stolu ${selectedMeta?.fixture.name ?? ''}`}
          className={`${styles.detailPanel} ${selected ? styles.detailOpen : ''}`}
        >
          {selected && (
            <div className="flex h-full min-h-0 flex-col">
              {/* Grab bar visual cue on bottom-sheet layouts */}
              <div className="flex justify-center pt-2 lg:hidden" aria-hidden="true">
                <div className="h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
              </div>

              {/* Sticky selected table header with Close -> onSelect('') */}
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
                <div className="flex min-w-0 items-center gap-2.5">
                  {selectedMeta && (
                    <span
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        STATUS_CONFIG[selectedMeta.status].pillClass
                      }`}
                    >
                      <StatusIcon status={selectedMeta.status} className="h-4 w-4" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h2 className="truncate text-base font-bold text-slate-900 dark:text-white">
                        {selectedMeta?.fixture.name ?? selected}
                      </h2>
                      {selectedMeta && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-xs font-medium ${
                            STATUS_CONFIG[selectedMeta.status].pillClass
                          }`}
                        >
                          {STATUS_CONFIG[selectedMeta.status].label}
                        </span>
                      )}
                    </div>
                    {selectedMeta && (
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>{selectedMeta.roomName}</span>
                        {selectedMeta.isOccupied && (
                          <>
                            <span>·</span>
                            <span className="tabular-nums">
                              {formatElapsed(selectedMeta.elapsedMinutes)}
                            </span>
                            {selectedMeta.isWaitingWarning && (
                              <span className="inline-flex items-center gap-0.5 font-semibold text-red-600 dark:text-red-400">
                                <AlertCircle className="h-3 w-3" />
                                {selectedMeta.waitMinutes} min
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onSelect('')}
                  aria-label="Zavřít detail stolu"
                  title="Zavřít (Esc)"
                  className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white`}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {selectedMeta && selectedMeta.reasons.length > 0 && (
                <div className="shrink-0 space-y-1 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
                  {selectedMeta.reasons.map(reason=>(
                    <div className="flex items-center justify-between gap-2" key={reason.label}>
                      <span>{reason.label}</span><strong className="tabular-nums">{reason.time}</strong>
                    </div>
                  ))}
                </div>
              )}
              {/* Caller-supplied table detail content */}
              <div
                key={selected}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-slate-50 p-3 dark:bg-slate-950 sm:p-4"
              >
                {children}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
