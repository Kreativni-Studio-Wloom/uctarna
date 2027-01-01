import type { Fixture, Room } from '@/lib/restaurant/model';

export const CANVAS_W = 1200;
export const CANVAS_H = 800;

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 3;
export const DEFAULT_GRID_STEP = 20;
export const GRID_STEPS = [10, 20, 40] as const;

export type FixtureType = Fixture['type'];

export interface FixturePreset {
  type: FixtureType;
  label: string;
  shortLabel: string;
  category: 'tables' | 'structure';
  defaultW: number;
  defaultH: number;
  minW: number;
  minH: number;
  defaultSeats: number;
  defaultName: string;
  resizableUniform?: boolean;
}

export const FIXTURE_PRESETS: FixturePreset[] = [
  {
    type: 'round',
    label: 'Kulatý stůl',
    shortLabel: 'Kulatý',
    category: 'tables',
    defaultW: 84,
    defaultH: 84,
    minW: 44,
    minH: 44,
    defaultSeats: 4,
    defaultName: '1',
    resizableUniform: true,
  },
  {
    type: 'oval',
    label: 'Oválný stůl',
    shortLabel: 'Oválný',
    category: 'tables',
    defaultW: 136,
    defaultH: 80,
    minW: 60,
    minH: 44,
    defaultSeats: 6,
    defaultName: '1',
  },
  {
    type: 'square',
    label: 'Čtvercový stůl',
    shortLabel: 'Čtvercový',
    category: 'tables',
    defaultW: 80,
    defaultH: 80,
    minW: 44,
    minH: 44,
    defaultSeats: 4,
    defaultName: '1',
  },
  {
    type: 'long',
    label: 'Dlouhý stůl',
    shortLabel: 'Dlouhý',
    category: 'tables',
    defaultW: 168,
    defaultH: 76,
    minW: 72,
    minH: 44,
    defaultSeats: 6,
    defaultName: '1',
  },
  {
    type: 'seat',
    label: 'Barové místo',
    shortLabel: 'Místo',
    category: 'tables',
    defaultW: 36,
    defaultH: 36,
    minW: 26,
    minH: 26,
    defaultSeats: 1,
    defaultName: 'B1',
    resizableUniform: true,
  },
  {
    type: 'wall',
    label: 'Zeď',
    shortLabel: 'Zeď',
    category: 'structure',
    defaultW: 240,
    defaultH: 14,
    minW: 24,
    minH: 8,
    defaultSeats: 0,
    defaultName: '',
  },
  {
    type: 'door',
    label: 'Dveře',
    shortLabel: 'Dveře',
    category: 'structure',
    defaultW: 64,
    defaultH: 18,
    minW: 36,
    minH: 12,
    defaultSeats: 0,
    defaultName: '',
  },
  {
    type: 'window',
    label: 'Okno',
    shortLabel: 'Okno',
    category: 'structure',
    defaultW: 100,
    defaultH: 12,
    minW: 36,
    minH: 8,
    defaultSeats: 0,
    defaultName: '',
  },
  {
    type: 'column',
    label: 'Sloup',
    shortLabel: 'Sloup',
    category: 'structure',
    defaultW: 36,
    defaultH: 36,
    minW: 20,
    minH: 20,
    defaultSeats: 0,
    defaultName: '',
  },
  {
    type: 'bar',
    label: 'Bar',
    shortLabel: 'Bar',
    category: 'structure',
    defaultW: 240,
    defaultH: 64,
    minW: 64,
    minH: 36,
    defaultSeats: 0,
    defaultName: 'Bar',
  },
  {
    type: 'kitchen',
    label: 'Kuchyně',
    shortLabel: 'Kuchyně',
    category: 'structure',
    defaultW: 220,
    defaultH: 130,
    minW: 80,
    minH: 60,
    defaultSeats: 0,
    defaultName: 'Kuchyně',
  },
  {
    type: 'wc',
    label: 'WC',
    shortLabel: 'WC',
    category: 'structure',
    defaultW: 110,
    defaultH: 90,
    minW: 54,
    minH: 54,
    defaultSeats: 0,
    defaultName: 'WC',
  },
  {
    type: 'entrance',
    label: 'Vstup',
    shortLabel: 'Vstup',
    category: 'structure',
    defaultW: 90,
    defaultH: 42,
    minW: 48,
    minH: 28,
    defaultSeats: 0,
    defaultName: 'Vstup',
  },
  {
    type: 'text',
    label: 'Popisek',
    shortLabel: 'Text',
    category: 'structure',
    defaultW: 140,
    defaultH: 36,
    minW: 48,
    minH: 24,
    defaultSeats: 0,
    defaultName: 'Zóna',
  },
];

export const PRESET_BY_TYPE: Record<FixtureType, FixturePreset> = Object.fromEntries(
  FIXTURE_PRESETS.map((preset) => [preset.type, preset]),
) as Record<FixtureType, FixturePreset>;

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';
export type DistributeAxis = 'horizontal' | 'vertical';

export interface GuideLine {
  orientation: 'v' | 'h';
  position: number;
  start: number;
  end: number;
}

export interface UnderlayState {
  url: string;
  fileName: string;
  visible: boolean;
  opacity: number;
}

export interface AiImportResult {
  perspective: boolean;
  rooms: Room[];
  notes: string;
  incomplete: boolean;
  uncertainCount: number;
}

export type AiImportApplyMode = 'new-rooms' | 'replace-room' | 'merge-room';

export interface RowGeneratorConfig {
  prefix: string;
  startNumber: number;
  rows: number;
  cols: number;
  type: 'round' | 'oval' | 'square' | 'long' | 'seat';
  seats: number;
  w: number;
  h: number;
  gapX: number;
  gapY: number;
  startX: number;
  startY: number;
  angle: number;
}
