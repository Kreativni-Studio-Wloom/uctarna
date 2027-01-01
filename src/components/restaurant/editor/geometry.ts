import { isTable, type Fixture, type Room } from '@/lib/restaurant/model';
import {
  CANVAS_H,
  CANVAS_W,
  PRESET_BY_TYPE,
  type AlignMode,
  type DistributeAxis,
  type FixtureType,
  type GuideLine,
  type ResizeHandle,
  type RowGeneratorConfig,
} from './types';

let idSequence = 0;

/** Vygeneruje stabilní unikátní ID bez kolize s existujícími ID. */
export function createStableId(prefix: 'room' | 'fx', existingIds?: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    idSequence += 1;
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}${idSequence.toString(36)}`;
    const id = `${prefix}_${rand}`;
    if (!existingIds || !existingIds.has(id)) return id;
  }
  return `${prefix}_${Date.now().toString(36)}_${++idSequence}`;
}

export function collectRoomIds(rooms: Room[]): Set<string> {
  return new Set(rooms.map((r) => r.id));
}

export function collectFixtureIds(rooms: Room[]): Set<string> {
  const ids = new Set<string>();
  for (const room of rooms) {
    for (const obj of room.objects) ids.add(obj.id);
  }
  return ids;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function normalizeAngle(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const mod = Math.round(deg) % 360;
  return mod < 0 ? mod + 360 : mod;
}

export function snapValue(value: number, step: number, enabled: boolean): number {
  if (!enabled || step <= 1) return Math.round(value);
  return Math.round(value / step) * step;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Získá další volné číslo stolu pro místnost (např. 1, 2, 3…). */
export function nextTableLabel(objects: Fixture[], prefix = ''): string {
  const used = new Set(objects.map((o) => o.name.trim().toLowerCase()));
  let num = 1;
  while (used.has(`${prefix}${num}`.trim().toLowerCase())) {
    num += 1;
  }
  return `${prefix}${num}`;
}

/** Vytvoří nový prvek podle presetu se stabilním ID. */
export function createFixtureFromPreset(
  type: FixtureType,
  x: number,
  y: number,
  existingObjects: Fixture[],
  allFixtureIds: ReadonlySet<string>,
): Fixture {
  const preset = PRESET_BY_TYPE[type];
  const name = isTable({
    id: '',
    name: '',
    type,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    angle: 0,
    seats: 0,
  })
    ? nextTableLabel(existingObjects, type === 'seat' ? 'B' : '')
    : preset.defaultName;

  return {
    id: createStableId('fx', allFixtureIds),
    name,
    type,
    x: Math.round(clamp(x, preset.defaultW / 2 + 8, CANVAS_W - preset.defaultW / 2 - 8)),
    y: Math.round(clamp(y, preset.defaultH / 2 + 8, CANVAS_H - preset.defaultH / 2 - 8)),
    w: preset.defaultW,
    h: preset.defaultH,
    angle: 0,
    seats: preset.defaultSeats,
  };
}

/** Zajistí výchozí prázdnou místnost, pokud uživatel začíná od nuly. */
export function ensureInitialRooms(input: Room[]): Room[] {
  if (!input || input.length === 0) {
    return [{ id: createStableId('room'), name: 'Hlavní sál', objects: [] }];
  }
  return normalizeRoomsForPublish(input, false);
}

/**
 * Normalizuje místnosti před publikováním:
 * - zachovává stávající stabilní ID místností i prvků
 * - doplní unikátní ID jen tam, kde chybí nebo jsou duplicitní
 * - uhladí souřadnice, úhly a počty míst
 * - při `stripUncertain = true` odstraní příznak nejistoty po finálním publikování? (necháme ho jen pokud je stále true, nebo podle volby)
 */
export function normalizeRoomsForPublish(rooms: Room[], stripUncertain = false): Room[] {
  const seenRoomIds = new Set<string>();
  const seenFixtureIds = new Set<string>();

  return rooms.map((room, roomIdx) => {
    let roomId = typeof room.id === 'string' && room.id.trim() ? room.id.trim() : '';
    if (!roomId || seenRoomIds.has(roomId)) {
      roomId = createStableId('room', seenRoomIds);
    }
    seenRoomIds.add(roomId);

    const roomName = (room.name || '').trim() || `Místnost ${roomIdx + 1}`;
    const objects = (room.objects || []).map((obj) => {
      let fxId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
      if (!fxId || seenFixtureIds.has(fxId)) {
        fxId = createStableId('fx', seenFixtureIds);
      }
      seenFixtureIds.add(fxId);

      const preset = PRESET_BY_TYPE[obj.type] ?? PRESET_BY_TYPE.square;
      const w = Math.round(clamp(obj.w, preset.minW, CANVAS_W - 20));
      const h = Math.round(clamp(obj.h, preset.minH, CANVAS_H - 20));
      const x = Math.round(clamp(obj.x, 12, CANVAS_W - 12));
      const y = Math.round(clamp(obj.y, 12, CANVAS_H - 12));
      const angle = normalizeAngle(obj.angle);
      const seats =
        obj.type === 'seat'
          ? 1
          : isTable(obj)
            ? Math.round(clamp(obj.seats || preset.defaultSeats, 1, 24))
            : 0;

      const next: Fixture = {
        id: fxId,
        name: (obj.name ?? '').trim().slice(0, 48),
        type: obj.type,
        x,
        y,
        w,
        h,
        angle,
        seats,
      };
      if (obj.uncertain && !stripUncertain) {
        next.uncertain = true;
      }
      return next;
    });

    return { id: roomId, name: roomName, objects };
  });
}

/* ───────────────────── Geometrie, OBB & kolize ───────────────────── */

export interface Point2D {
  x: number;
  y: number;
}

export interface Aabb {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  cy: number;
}

/** Čtyři rohy otočeného obdélníku prvku (ve světových souřadnicích SVG). */
export function getFixtureCorners(f: Fixture, pad = 0): [Point2D, Point2D, Point2D, Point2D] {
  const hw = Math.max(2, f.w / 2 - pad);
  const hh = Math.max(2, f.h / 2 - pad);
  const rad = degToRad(f.angle);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rotate = (lx: number, ly: number): Point2D => ({
    x: f.x + lx * cos - ly * sin,
    y: f.y + lx * sin + ly * cos,
  });

  return [rotate(-hw, -hh), rotate(hw, -hh), rotate(hw, hh), rotate(-hw, hh)];
}

/** Osa-zarovnaný ohraničující obdélník prvku (včetně otočení). */
export function getFixtureAabb(f: Fixture): Aabb {
  const corners = getFixtureCorners(f);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

function projectPolygon(corners: Point2D[], axis: Point2D): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const p of corners) {
    const dot = p.x * axis.x + p.y * axis.y;
    if (dot < min) min = dot;
    if (dot > max) max = dot;
  }
  return { min, max };
}

function obbIntersects(a: Fixture, b: Fixture): boolean {
  // Mírná tolerance 2 px, aby těsně přiložené objekty (např. zeď ke zdi) nehlásily falešnou kolizi.
  const cornersA = getFixtureCorners(a, 2);
  const cornersB = getFixtureCorners(b, 2);

  const axes: Point2D[] = [
    { x: cornersA[1].x - cornersA[0].x, y: cornersA[1].y - cornersA[0].y },
    { x: cornersA[3].x - cornersA[0].x, y: cornersA[3].y - cornersA[0].y },
    { x: cornersB[1].x - cornersB[0].x, y: cornersB[1].y - cornersB[0].y },
    { x: cornersB[3].x - cornersB[0].x, y: cornersB[3].y - cornersB[0].y },
  ];

  for (const axis of axes) {
    const len = Math.hypot(axis.x, axis.y);
    if (len < 1e-6) continue;
    const norm = { x: axis.x / len, y: axis.y / len };
    const projA = projectPolygon(cornersA, norm);
    const projB = projectPolygon(cornersB, norm);
    if (projA.max <= projB.min || projB.max <= projA.min) {
      return false;
    }
  }
  return true;
}

function pairIgnoredForCollision(a: Fixture, b: Fixture): boolean {
  // Popisky nikdy nekolidují.
  if (a.type === 'text' || b.type === 'text') return true;
  // Dveře, okna a vstup přirozeně sedí ve zdi.
  const openingTypes: FixtureType[] = ['door', 'window', 'entrance'];
  if (a.type === 'wall' && (b.type === 'wall' || openingTypes.includes(b.type))) return true;
  if (b.type === 'wall' && openingTypes.includes(a.type)) return true;
  return false;
}

/** Zjistí, zda dva prvky kolidují (včetně otočení a kruhových tvarů). */
export function fixturesCollide(a: Fixture, b: Fixture): boolean {
  if (a.id === b.id || pairIgnoredForCollision(a, b)) return false;

  // Rychlý AABB filtr
  const boxA = getFixtureAabb(a);
  const boxB = getFixtureAabb(b);
  if (boxA.maxX <= boxB.minX + 2 || boxB.maxX <= boxA.minX + 2) return false;
  if (boxA.maxY <= boxB.minY + 2 || boxB.maxY <= boxA.minY + 2) return false;

  // Kruh vs kruh (round / seat)
  const isCircleA = (a.type === 'round' || a.type === 'seat') && Math.abs(a.w - a.h) <= 4;
  const isCircleB = (b.type === 'round' || b.type === 'seat') && Math.abs(b.w - b.h) <= 4;
  if (isCircleA && isCircleB) {
    const rA = Math.max(2, a.w / 2 - 2);
    const rB = Math.max(2, b.w / 2 - 2);
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    return dist < rA + rB;
  }

  return obbIntersects(a, b);
}

export interface CollisionReport {
  collidingIds: Set<string>;
  pairs: [string, string][];
}

/** Spočítá všechny kolizní dvojice v jedné místnosti. */
export function detectCollisions(objects: Fixture[]): CollisionReport {
  const collidingIds = new Set<string>();
  const pairs: [string, string][] = [];

  for (let i = 0; i < objects.length; i++) {
    for (let j = i + 1; j < objects.length; j++) {
      if (fixturesCollide(objects[i], objects[j])) {
        collidingIds.add(objects[i].id);
        collidingIds.add(objects[j].id);
        pairs.push([objects[i].id, objects[j].id]);
      }
    }
  }
  return { collidingIds, pairs };
}

/* ───────────────────── Židle kolem stolů ───────────────────── */

export interface ChairPlacement {
  x: number;
  y: number;
  /** Úhel židle v lokálním prostoru stolu (ve stupních; 0 = opěradlo nahoře, sedí směrem dolů). */
  angle: number;
  width: number;
  depth: number;
}

/**
 * Vypočítá pozice židlí v lokálním souřadnicovém systému stolu (střed 0,0).
 * Funguje pro `round`, `oval`, `square` a `long`.
 */
export function computeChairPositions(f: Fixture): ChairPlacement[] {
  const seats = Math.max(0, Math.min(24, Math.round(f.seats || 0)));
  if (seats === 0) return [];
  if (f.type !== 'round' && f.type !== 'oval' && f.type !== 'square' && f.type !== 'long') {
    return [];
  }

  const chairW = 20;
  const chairD = 12;
  const gap = 9;
  const hw = f.w / 2;
  const hh = f.h / 2;

  if (f.type === 'round' || f.type === 'oval') {
    const rx = hw + gap;
    const ry = hh + gap;
    const chairs: ChairPlacement[] = [];
    for (let i = 0; i < seats; i++) {
      const theta = -Math.PI / 2 + (i * 2 * Math.PI) / seats;
      const x = rx * Math.cos(theta);
      const y = ry * Math.sin(theta);
      // Normála elipsy směrem ven -> opěradlo ven
      const nx = Math.cos(theta) / Math.max(1, rx);
      const ny = Math.sin(theta) / Math.max(1, ry);
      const outwardDeg = radToDeg(Math.atan2(ny, nx));
      chairs.push({
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        angle: Math.round((outwardDeg + 90) * 10) / 10,
        width: chairW,
        depth: chairD,
      });
    }
    return chairs;
  }

  // Obdélníkový / čtvercový / dlouhý stůl: rozložení podél stran proporcionálně k délce hran.
  const chairs: ChairPlacement[] = [];
  let top = 0;
  let bottom = 0;
  let left = 0;
  let right = 0;

  if (seats === 1) {
    bottom = 1;
  } else if (seats === 2) {
    if (f.w >= f.h) {
      top = 1;
      bottom = 1;
    } else {
      left = 1;
      right = 1;
    }
  } else if (seats === 3) {
    if (f.w >= f.h) {
      top = 1;
      bottom = 1;
      right = 1;
    } else {
      left = 1;
      right = 1;
      bottom = 1;
    }
  } else if (seats === 4 && Math.abs(f.w - f.h) <= 28) {
    top = 1;
    bottom = 1;
    left = 1;
    right = 1;
  } else {
    // Pro podlouhlé stoly (nebo >4 míst) dáme 0 nebo 1 židli na čela a zbytek rovnoměrně na dlouhé strany.
    const horizontal = f.w >= f.h;
    const endSeats = seats >= 6 && (horizontal ? f.h >= 54 : f.w >= 54) ? 2 : 0;
    const longSideSeats = seats - endSeats;
    const sideA = Math.ceil(longSideSeats / 2);
    const sideB = Math.floor(longSideSeats / 2);
    if (horizontal) {
      top = sideA;
      bottom = sideB;
      left = endSeats > 0 ? 1 : 0;
      right = endSeats > 1 ? 1 : 0;
    } else {
      left = sideA;
      right = sideB;
      top = endSeats > 0 ? 1 : 0;
      bottom = endSeats > 1 ? 1 : 0;
    }
  }

  const placeAlongHorizontal = (count: number, yPos: number, angle: number) => {
    for (let i = 0; i < count; i++) {
      const t = (i + 1) / (count + 1);
      chairs.push({
        x: Math.round((-hw + t * f.w) * 10) / 10,
        y: yPos,
        angle,
        width: chairW,
        depth: chairD,
      });
    }
  };

  const placeAlongVertical = (count: number, xPos: number, angle: number) => {
    for (let i = 0; i < count; i++) {
      const t = (i + 1) / (count + 1);
      chairs.push({
        x: xPos,
        y: Math.round((-hh + t * f.h) * 10) / 10,
        angle,
        width: chairW,
        depth: chairD,
      });
    }
  };

  placeAlongHorizontal(top, -(hh + gap), 0);
  placeAlongHorizontal(bottom, hh + gap, 180);
  placeAlongVertical(left, -(hw + gap), 270);
  placeAlongVertical(right, hw + gap, 90);

  return chairs;
}

/* ───────────────────── Smart zarovnávací vodítka ───────────────────── */

export interface SmartSnapResult {
  dx: number;
  dy: number;
  guides: GuideLine[];
}

/**
 * Spočítá chytré přichycení (zarovnání na středy a hrany okolních prvků i střed plátna).
 */
export function computeAlignmentSnap(
  movingBoxes: Aabb[],
  staticObjects: Fixture[],
  threshold = 7,
): SmartSnapResult {
  if (!movingBoxes.length) return { dx: 0, dy: 0, guides: [] };

  // Spojený AABB všech právě přesouvaných prvků
  const group: Aabb = {
    minX: Math.min(...movingBoxes.map((b) => b.minX)),
    maxX: Math.max(...movingBoxes.map((b) => b.maxX)),
    minY: Math.min(...movingBoxes.map((b) => b.minY)),
    maxY: Math.max(...movingBoxes.map((b) => b.maxY)),
    cx: 0,
    cy: 0,
  };
  group.cx = (group.minX + group.maxX) / 2;
  group.cy = (group.minY + group.maxY) / 2;

  const targetX: { val: number; minY: number; maxY: number }[] = [
    { val: CANVAS_W / 2, minY: 0, maxY: CANVAS_H },
  ];
  const targetY: { val: number; minX: number; maxX: number }[] = [
    { val: CANVAS_H / 2, minX: 0, maxX: CANVAS_W },
  ];

  for (const obj of staticObjects) {
    const b = getFixtureAabb(obj);
    targetX.push(
      { val: b.minX, minY: b.minY, maxY: b.maxY },
      { val: b.cx, minY: b.minY, maxY: b.maxY },
      { val: b.maxX, minY: b.minY, maxY: b.maxY },
    );
    targetY.push(
      { val: b.minY, minX: b.minX, maxX: b.maxX },
      { val: b.cy, minX: b.minX, maxX: b.maxX },
      { val: b.maxY, minX: b.minX, maxX: b.maxX },
    );
  }

  const movingXs = [group.minX, group.cx, group.maxX];
  const movingYs = [group.minY, group.cy, group.maxY];

  let bestDx = 0;
  let bestDistX = threshold + 0.01;
  let bestGuideX: GuideLine | null = null;

  for (const mx of movingXs) {
    for (const tx of targetX) {
      const diff = tx.val - mx;
      const abs = Math.abs(diff);
      if (abs < bestDistX) {
        bestDistX = abs;
        bestDx = diff;
        bestGuideX = {
          orientation: 'v',
          position: tx.val,
          start: Math.min(group.minY, tx.minY) - 16,
          end: Math.max(group.maxY, tx.maxY) + 16,
        };
      }
    }
  }

  let bestDy = 0;
  let bestDistY = threshold + 0.01;
  let bestGuideY: GuideLine | null = null;

  for (const my of movingYs) {
    for (const ty of targetY) {
      const diff = ty.val - my;
      const abs = Math.abs(diff);
      if (abs < bestDistY) {
        bestDistY = abs;
        bestDy = diff;
        bestGuideY = {
          orientation: 'h',
          position: ty.val,
          start: Math.min(group.minX, ty.minX) - 16,
          end: Math.max(group.maxX, ty.maxX) + 16,
        };
      }
    }
  }

  const guides: GuideLine[] = [];
  if (bestGuideX) guides.push(bestGuideX);
  if (bestGuideY) guides.push(bestGuideY);

  return { dx: bestDx, dy: bestDy, guides };
}

/* ───────────────────── Změna velikosti otočeného prvku ───────────────────── */

/**
 * Přepočítá střed (x, y) a rozměry (w, h) při tažení úchytu na otočeném objektu,
 * tak aby protější hrana/roh zůstaly ukotvené na místě.
 */
export function resizeRotatedFixture(
  initial: Fixture,
  handle: ResizeHandle,
  worldDeltaX: number,
  worldDeltaY: number,
  snapStep: number,
  snapEnabled: boolean,
  keepAspect: boolean,
): Pick<Fixture, 'x' | 'y' | 'w' | 'h'> {
  const preset = PRESET_BY_TYPE[initial.type];
  const rad = degToRad(initial.angle);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Převedeme posun ze světa do lokálních os prvku
  const localDx = worldDeltaX * cos + worldDeltaY * sin;
  const localDy = -worldDeltaX * sin + worldDeltaY * cos;

  const signX = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const signY = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;

  let nextW = initial.w + signX * localDx;
  let nextH = initial.h + signY * localDy;

  if (snapEnabled && snapStep > 1) {
    if (signX !== 0) nextW = Math.round(nextW / snapStep) * snapStep;
    if (signY !== 0) nextH = Math.round(nextH / snapStep) * snapStep;
  }

  if (keepAspect && signX !== 0 && signY !== 0) {
    const ratio = initial.w / Math.max(1, initial.h);
    const size = Math.max(nextW, nextH * ratio);
    nextW = size;
    nextH = size / ratio;
  } else if (preset.resizableUniform && (signX !== 0 || signY !== 0)) {
    const chosen = signX !== 0 && signY !== 0 ? Math.max(nextW, nextH) : signX !== 0 ? nextW : nextH;
    nextW = chosen;
    nextH = chosen;
  }

  nextW = Math.round(clamp(nextW, preset.minW, CANVAS_W - 20));
  nextH = Math.round(clamp(nextH, preset.minH, CANVAS_H - 20));

  const appliedDw = nextW - initial.w;
  const appliedDh = nextH - initial.h;

  // Posun středu v lokální soustavě, aby protější hrana zůstala na místě
  const shiftLocalX = signX !== 0 ? (signX * appliedDw) / 2 : 0;
  const shiftLocalY = signY !== 0 ? (signY * appliedDh) / 2 : 0;

  const shiftWorldX = shiftLocalX * cos - shiftLocalY * sin;
  const shiftWorldY = shiftLocalX * sin + shiftLocalY * cos;

  return {
    x: Math.round(clamp(initial.x + shiftWorldX, 16, CANVAS_W - 16)),
    y: Math.round(clamp(initial.y + shiftWorldY, 16, CANVAS_H - 16)),
    w: nextW,
    h: nextH,
  };
}

/* ───────────────────── Zarovnání a rozložení výběru ───────────────────── */

export function alignFixtures(objects: Fixture[], selectedIds: ReadonlySet<string>, mode: AlignMode): Fixture[] {
  const selected = objects.filter((o) => selectedIds.has(o.id));
  if (selected.length < 2) return objects;

  const boxes = new Map(selected.map((o) => [o.id, getFixtureAabb(o)]));
  const minX = Math.min(...selected.map((o) => boxes.get(o.id)!.minX));
  const maxX = Math.max(...selected.map((o) => boxes.get(o.id)!.maxX));
  const minY = Math.min(...selected.map((o) => boxes.get(o.id)!.minY));
  const maxY = Math.max(...selected.map((o) => boxes.get(o.id)!.maxY));
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  return objects.map((obj) => {
    const b = boxes.get(obj.id);
    if (!b) return obj;
    let dx = 0;
    let dy = 0;
    switch (mode) {
      case 'left':
        dx = minX - b.minX;
        break;
      case 'centerX':
        dx = centerX - b.cx;
        break;
      case 'right':
        dx = maxX - b.maxX;
        break;
      case 'top':
        dy = minY - b.minY;
        break;
      case 'centerY':
        dy = centerY - b.cy;
        break;
      case 'bottom':
        dy = maxY - b.maxY;
        break;
    }
    return {
      ...obj,
      x: Math.round(clamp(obj.x + dx, 12, CANVAS_W - 12)),
      y: Math.round(clamp(obj.y + dy, 12, CANVAS_H - 12)),
    };
  });
}

export function distributeFixtures(
  objects: Fixture[],
  selectedIds: ReadonlySet<string>,
  axis: DistributeAxis,
): Fixture[] {
  const selected = objects.filter((o) => selectedIds.has(o.id));
  if (selected.length < 3) return objects;

  const sorted = [...selected].sort((a, b) => (axis === 'horizontal' ? a.x - b.x : a.y - b.y));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const start = axis === 'horizontal' ? first.x : first.y;
  const end = axis === 'horizontal' ? last.x : last.y;
  const step = (end - start) / (sorted.length - 1);

  const updates = new Map<string, number>();
  sorted.forEach((item, index) => {
    updates.set(item.id, Math.round(start + index * step));
  });

  return objects.map((obj) => {
    const nextPos = updates.get(obj.id);
    if (nextPos === undefined) return obj;
    return axis === 'horizontal'
      ? { ...obj, x: clamp(nextPos, 12, CANVAS_W - 12) }
      : { ...obj, y: clamp(nextPos, 12, CANVAS_H - 12) };
  });
}

/* ───────────────────── Generátor číslovaných řad ───────────────────── */

export function generateNumberedRows(
  config: RowGeneratorConfig,
  allFixtureIds: ReadonlySet<string>,
): Fixture[] {
  const rows = clamp(Math.round(config.rows), 1, 15);
  const cols = clamp(Math.round(config.cols), 1, 20);
  const w = clamp(Math.round(config.w), 26, 400);
  const h = clamp(Math.round(config.h), 26, 400);
  const gapX = clamp(Math.round(config.gapX), 0, 300);
  const gapY = clamp(Math.round(config.gapY), 0, 300);
  const seats = config.type === 'seat' ? 1 : clamp(Math.round(config.seats), 1, 24);
  const angle = normalizeAngle(config.angle);
  const prefix = config.prefix ?? '';

  const takenIds = new Set(allFixtureIds);
  const generated: Fixture[] = [];
  let currentNumber = Math.max(1, Math.round(config.startNumber));

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = createStableId('fx', takenIds);
      takenIds.add(id);

      const x = Math.round(clamp(config.startX + c * (w + gapX), w / 2 + 12, CANVAS_W - w / 2 - 12));
      const y = Math.round(clamp(config.startY + r * (h + gapY), h / 2 + 12, CANVAS_H - h / 2 - 12));

      generated.push({
        id,
        name: `${prefix}${currentNumber}`.trim(),
        type: config.type,
        x,
        y,
        w,
        h,
        angle,
        seats,
      });
      currentNumber += 1;
    }
  }

  return generated;
}

/** Duplikuje vybrané prvky s posunem a novými stabilními ID. */
export function duplicateFixtures(
  source: Fixture[],
  allFixtureIds: ReadonlySet<string>,
  offset = 28,
): Fixture[] {
  const takenIds = new Set(allFixtureIds);
  return source.map((item) => {
    const id = createStableId('fx', takenIds);
    takenIds.add(id);
    return {
      ...item,
      id,
      x: Math.round(clamp(item.x + offset, 20, CANVAS_W - 20)),
      y: Math.round(clamp(item.y + offset, 20, CANVAS_H - 20)),
    };
  });
}

/** Zkontroluje, zda obdélník výběru (marquee) zasahuje do AABB prvku. */
export function aabbIntersectsRect(
  box: Aabb,
  rect: { x1: number; y1: number; x2: number; y2: number },
): boolean {
  const minX = Math.min(rect.x1, rect.x2);
  const maxX = Math.max(rect.x1, rect.x2);
  const minY = Math.min(rect.y1, rect.y2);
  const maxY = Math.max(rect.y1, rect.y2);
  return !(box.maxX < minX || box.minX > maxX || box.maxY < minY || box.minY > maxY);
}
