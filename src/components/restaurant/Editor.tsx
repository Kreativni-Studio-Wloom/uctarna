'use client';

import { pinchZoomFactor, wheelZoomFactor, ZOOM_STEP } from './zoom';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clipboard,
  Copy,
  Eye,
  EyeOff,
  Grid,
  Hand,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Magnet,
  Maximize2,
  MousePointer,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  Redo2,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { isTable, type Fixture, type Room } from '@/lib/restaurant/model';
import { AiImportPanel } from './editor/AiImportPanel';
import { FixtureSvg } from './editor/FixtureSvg';
import {
  aabbIntersectsRect,
  alignFixtures,
  clamp,
  collectFixtureIds,
  collectRoomIds,
  computeAlignmentSnap,
  createFixtureFromPreset,
  createStableId,
  detectCollisions,
  distributeFixtures,
  duplicateFixtures,
  ensureInitialRooms,
  generateNumberedRows,
  getFixtureAabb,
  nextTableLabel,
  normalizeAngle,
  normalizeRoomsForPublish,
  radToDeg,
  resizeRotatedFixture,
  snapValue,
} from './editor/geometry';
import { InspectorPanel } from './editor/InspectorPanel';
import { RowGeneratorModal } from './editor/RowGeneratorModal';
import {
  CANVAS_H,
  CANVAS_W,
  DEFAULT_GRID_STEP,
  FIXTURE_PRESETS,
  GRID_STEPS,
  MAX_ZOOM,
  MIN_ZOOM,
  type AiImportApplyMode,
  type AlignMode,
  type DistributeAxis,
  type FixtureType,
  type GuideLine,
  type ResizeHandle,
  type RowGeneratorConfig,
  type UnderlayState,
} from './editor/types';

export interface EditorProps {
  storeId: string;
  rooms: Room[];
  onPublish: (rooms: Room[]) => Promise<void>;
  onClose: () => void;
}

type InteractionState =
  | {
      kind: 'drag';
      pointerId: number;
      startSvg: { x: number; y: number };
      initialFixtures: Map<string, Fixture>;
      historyBase: Room[];
      moved: boolean;
    }
  | {
      kind: 'resize';
      pointerId: number;
      fixtureId: string;
      handle: ResizeHandle;
      startSvg: { x: number; y: number };
      initialFixture: Fixture;
      historyBase: Room[];
      moved: boolean;
    }
  | {
      kind: 'rotate';
      pointerId: number;
      fixtureId: string;
      initialFixture: Fixture;
      historyBase: Room[];
      moved: boolean;
    }
  | {
      kind: 'marquee';
      pointerId: number;
      startSvg: { x: number; y: number };
      additive: boolean;
      baseSelectedIds: Set<string>;
    }
  | {
      kind: 'pan';
      pointerId: number;
      startClient: { x: number; y: number };
      startPan: { x: number; y: number };
    };

const MAX_HISTORY = 80;

function cloneRooms(rooms: Room[]): Room[] {
  return rooms.map((r) => ({
    ...r,
    objects: r.objects.map((o) => ({ ...o })),
  }));
}

export function Editor({ storeId, rooms: initialRoomsProp, onPublish, onClose }: EditorProps) {
  const [rooms, setRooms] = useState<Room[]>(() => ensureInitialRooms(initialRoomsProp));
  const [activeRoomId, setActiveRoomId] = useState<string>(() => ensureInitialRooms(initialRoomsProp)[0].id);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [clipboard, setClipboard] = useState<Fixture[]>([]);

  // Historie (zpět / znovu)
  const [past, setPast] = useState<Room[][]>([]);
  const [future, setFuture] = useState<Room[][]>([]);
  const [dirty, setDirty] = useState(false);

  // Režimy a nástroje plátna
  const [previewMode, setPreviewMode] = useState(false);
  const [toolMode, setToolMode] = useState<'select' | 'pan'>('select');
  const [showGrid, setShowGrid] = useState(true);
  const [snapGrid, setSnapGrid] = useState(true);
  const [gridStep, setGridStep] = useState<number>(DEFAULT_GRID_STEP);
  const [showGuides, setShowGuides] = useState(true);
  const [activeGuides, setActiveGuides] = useState<GuideLine[]>([]);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);

  // Viewport zoom & pan
  const [zoom, setZoom] = useState(0.85);
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const [spacePressed, setSpacePressed] = useState(false);

  // Postranní panely & modaly
  const [showPalette, setShowPalette] = useState(true);
  const [showInspector, setShowInspector] = useState(true);
  const [showGenerator, setShowGenerator] = useState(false);
  const [showAiImport, setShowAiImport] = useState(false);
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [editingRoomName, setEditingRoomName] = useState('');

  // Lokální průsvitné podklady per místnost (nikdy se neukládají na server)
  const [underlays, setUnderlays] = useState<Record<string, UnderlayState>>({});
  const underlaysRef = useRef(underlays);
  underlaysRef.current = underlays;

  // Publikování a potvrzení
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [confirmPublishModal, setConfirmPublishModal] = useState<{
    collisions: number;
    uncertain: number;
  } | null>(null);
  const [confirmCloseModal, setConfirmCloseModal] = useState(false);

  // Refs pro plynulou interakci bez zbytečných re-bindů
  const viewportRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const interactionRef = useRef<InteractionState | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    panX: number;
    panY: number;
  } | null>(null);
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const activeRoomIdRef = useRef(activeRoomId);
  activeRoomIdRef.current = activeRoomId;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const addStaggerRef = useRef(0);

  // Uvolnění všech lokálních blob URL podkladů při zavření editoru
  useEffect(() => {
    return () => {
      for (const u of Object.values(underlaysRef.current)) {
        if (u?.url) URL.revokeObjectURL(u.url);
      }
    };
  }, []);

  // Automatické skrytí toastu
  useEffect(() => {
    if (!statusToast) return;
    const t = window.setTimeout(() => setStatusToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [statusToast]);

  // Na menších obrazovkách výchozí zavřené boční panely pro více místa pro plánek
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setShowPalette(false);
      setShowInspector(false);
    }
  }, []);

  // Zajistíme, že activeRoomId vždy ukazuje na existující místnost
  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? rooms[0],
    [rooms, activeRoomId],
  );

  useEffect(() => {
    if (activeRoom && activeRoom.id !== activeRoomId) {
      setActiveRoomId(activeRoom.id);
    }
  }, [activeRoom, activeRoomId]);

  const activeUnderlay = activeRoom ? underlays[activeRoom.id] ?? null : null;

  // Kolize v aktivní místnosti i napříč všemi místnostmi
  const activeCollisions = useMemo(
    () => detectCollisions(activeRoom?.objects ?? []),
    [activeRoom],
  );

  const selectedFixtures = useMemo(
    () => (activeRoom?.objects ?? []).filter((o) => selectedIds.has(o.id)),
    [activeRoom, selectedIds],
  );

  const activeUncertainIds = useMemo(
    () => (activeRoom?.objects ?? []).filter((o) => o.uncertain).map((o) => o.id),
    [activeRoom],
  );

  const totalStats = useMemo(() => {
    let tables = 0;
    let seats = 0;
    let collisions = 0;
    let uncertain = 0;
    for (const r of rooms) {
      collisions += detectCollisions(r.objects).pairs.length;
      for (const o of r.objects) {
        if (isTable(o)) {
          tables += 1;
          seats += o.seats || 0;
        }
        if (o.uncertain) uncertain += 1;
      }
    }
    return { tables, seats, collisions, uncertain };
  }, [rooms]);

  // Přizpůsobení plátna do viewportu
  const fitCanvasToViewport = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    const pad = rect.width < 640 ? 12 : 28;
    const scaleX = (rect.width - pad * 2) / CANVAS_W;
    const scaleY = (rect.height - pad * 2) / CANVAS_H;
    const nextZoom = clamp(Math.min(scaleX, scaleY), MIN_ZOOM, 1.4);
    const nextPanX = Math.round((rect.width - CANVAS_W * nextZoom) / 2);
    const nextPanY = Math.round((rect.height - CANVAS_H * nextZoom) / 2);
    setZoom(nextZoom);
    setPan({ x: nextPanX, y: nextPanY });
  }, []);

  useEffect(() => {
    const id = window.requestAnimationFrame(fitCanvasToViewport);
    return () => window.cancelAnimationFrame(id);
  }, [fitCanvasToViewport, previewMode, showPalette, showInspector]);

  useEffect(() => {
    window.addEventListener('resize', fitCanvasToViewport);
    return () => window.removeEventListener('resize', fitCanvasToViewport);
  }, [fitCanvasToViewport]);

  // Převod klientských souřadnic na SVG 1200×800
  const clientToSvg = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: CANVAS_W / 2, y: CANVAS_H / 2 };
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * CANVAS_W;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * CANVAS_H;
    return { x, y };
  }, []);

  /* ───────────────────── Historie & mutace ───────────────────── */

  const commitRooms = useCallback((updater: (prev: Room[]) => Room[]) => {
    setRooms((prev) => {
      const next = updater(prev);
      if (next === prev) return prev;
      setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), cloneRooms(prev)]);
      setFuture([]);
      setDirty(true);
      return next;
    });
  }, []);

  const updateActiveRoomObjects = useCallback(
    (updater: (objects: Fixture[]) => Fixture[], recordHistory = true) => {
      const targetId = activeRoomIdRef.current;
      const apply = (prev: Room[]) =>
        prev.map((r) => (r.id === targetId ? { ...r, objects: updater(r.objects) } : r));

      if (recordHistory) {
        commitRooms(apply);
      } else {
        setRooms(apply);
        setDirty(true);
      }
    },
    [commitRooms],
  );

  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (!prevPast.length) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setFuture((f) => [cloneRooms(roomsRef.current), ...f.slice(0, MAX_HISTORY - 1)]);
      setRooms(previous);
      setSelectedIds(new Set());
      setDirty(true);
      return prevPast.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (!prevFuture.length) return prevFuture;
      const [next, ...rest] = prevFuture;
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), cloneRooms(roomsRef.current)]);
      setRooms(next);
      setSelectedIds(new Set());
      setDirty(true);
      return rest;
    });
  }, []);

  /* ───────────────────── Správa místností ───────────────────── */

  const handleAddRoom = () => {
    const existingIds = collectRoomIds(rooms);
    const id = createStableId('room', existingIds);
    const name = `Místnost ${rooms.length + 1}`;
    commitRooms((prev) => [...prev, { id, name, objects: [] }]);
    setActiveRoomId(id);
    setSelectedIds(new Set());
    setEditingRoomId(id);
    setEditingRoomName(name);
  };

  const handleStartRenameRoom = (room: Room) => {
    setEditingRoomId(room.id);
    setEditingRoomName(room.name);
  };

  const handleCommitRenameRoom = () => {
    if (!editingRoomId) return;
    const trimmed = editingRoomName.trim();
    if (trimmed) {
      commitRooms((prev) =>
        prev.map((r) => (r.id === editingRoomId ? { ...r, name: trimmed.slice(0, 48) } : r)),
      );
    }
    setEditingRoomId(null);
  };

  const handleDuplicateRoom = (room: Room) => {
    const newRoomId = createStableId('room', collectRoomIds(rooms));
    const takenFixtureIds = collectFixtureIds(rooms);
    const clonedObjects = room.objects.map((o) => {
      const fxId = createStableId('fx', takenFixtureIds);
      takenFixtureIds.add(fxId);
      return { ...o, id: fxId };
    });
    const newRoom: Room = {
      id: newRoomId,
      name: `${room.name} (kopie)`.slice(0, 48),
      objects: clonedObjects,
    };
    commitRooms((prev) => [...prev, newRoom]);
    setActiveRoomId(newRoomId);
    setSelectedIds(new Set());
  };

  const handleDeleteRoom = (room: Room) => {
    if (rooms.length <= 1) return;
    if (
      room.objects.length > 0 &&
      typeof window !== 'undefined' &&
      !window.confirm(`Smazat místnost „${room.name}“ včetně ${room.objects.length} prvků?`)
    ) {
      return;
    }
    commitRooms((prev) => prev.filter((r) => r.id !== room.id));
    setUnderlays((prev) => {
      const u = prev[room.id];
      if (u?.url) URL.revokeObjectURL(u.url);
      const copy = { ...prev };
      delete copy[room.id];
      return copy;
    });
    setSelectedIds(new Set());
  };

  /* ───────────────────── Operace s prvky ───────────────────── */

  const addFixtureToActiveRoom = useCallback(
    (type: FixtureType, position?: { x: number; y: number }) => {
      if (!activeRoom) return;
      const offset = (addStaggerRef.current % 6) * 26;
      addStaggerRef.current += 1;

      const x = snapValue(position ? position.x : CANVAS_W / 2 + offset - 65, gridStep, snapGrid);
      const y = snapValue(position ? position.y : CANVAS_H / 2 + offset - 65, gridStep, snapGrid);

      const fixture = createFixtureFromPreset(
        type,
        x,
        y,
        activeRoom.objects,
        collectFixtureIds(roomsRef.current),
      );
      updateActiveRoomObjects((objs) => [...objs, fixture]);
      setSelectedIds(new Set([fixture.id]));
    },
    [activeRoom, gridStep, snapGrid, updateActiveRoomObjects],
  );

  const handleUpdateFixture = useCallback(
    (id: string, patch: Partial<Fixture>) => {
      updateActiveRoomObjects((objs) =>
        objs.map((o) => {
          if (o.id !== id) return o;
          const merged: Fixture = {
            ...o,
            ...patch,
            x: patch.x !== undefined ? Math.round(clamp(patch.x, 12, CANVAS_W - 12)) : o.x,
            y: patch.y !== undefined ? Math.round(clamp(patch.y, 12, CANVAS_H - 12)) : o.y,
            angle: patch.angle !== undefined ? normalizeAngle(patch.angle) : o.angle,
          };
          if (patch.uncertain === false) {
            delete merged.uncertain;
          }
          return merged;
        }),
      );
    },
    [updateActiveRoomObjects],
  );

  const handleBatchUpdate = useCallback(
    (ids: string[], updater: (f: Fixture) => Partial<Fixture>) => {
      const idSet = new Set(ids);
      updateActiveRoomObjects((objs) =>
        objs.map((o) => {
          if (!idSet.has(o.id)) return o;
          const patch = updater(o);
          const merged: Fixture = {
            ...o,
            ...patch,
            angle: patch.angle !== undefined ? normalizeAngle(patch.angle) : o.angle,
          };
          if (patch.uncertain === false) delete merged.uncertain;
          return merged;
        }),
      );
    },
    [updateActiveRoomObjects],
  );

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedFixtures.length) return;
    const copies = duplicateFixtures(selectedFixtures, collectFixtureIds(roomsRef.current), 28);
    updateActiveRoomObjects((objs) => [...objs, ...copies]);
    setSelectedIds(new Set(copies.map((c) => c.id)));
  }, [selectedFixtures, updateActiveRoomObjects]);

  const handleCopySelected = useCallback(() => {
    if (!selectedFixtures.length) return;
    setClipboard(selectedFixtures.map((f) => ({ ...f })));
    setStatusToast(
      `Zkopírováno ${selectedFixtures.length} ${selectedFixtures.length === 1 ? 'prvek' : 'prvků'}`,
    );
  }, [selectedFixtures]);

  const handlePasteClipboard = useCallback(() => {
    if (!clipboard.length) return;
    const copies = duplicateFixtures(clipboard, collectFixtureIds(roomsRef.current), 32);
    updateActiveRoomObjects((objs) => [...objs, ...copies]);
    setSelectedIds(new Set(copies.map((c) => c.id)));
  }, [clipboard, updateActiveRoomObjects]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedIds.size) return;
    const toRemove = new Set(selectedIds);
    updateActiveRoomObjects((objs) => objs.filter((o) => !toRemove.has(o.id)));
    setSelectedIds(new Set());
  }, [selectedIds, updateActiveRoomObjects]);

  const handleAlign = useCallback(
    (mode: AlignMode) => {
      updateActiveRoomObjects((objs) => alignFixtures(objs, selectedIds, mode));
    },
    [selectedIds, updateActiveRoomObjects],
  );

  const handleDistribute = useCallback(
    (axis: DistributeAxis) => {
      updateActiveRoomObjects((objs) => distributeFixtures(objs, selectedIds, axis));
    },
    [selectedIds, updateActiveRoomObjects],
  );

  const handleReorderSelected = useCallback(
    (direction: 'front' | 'back') => {
      if (!selectedIds.size) return;
      updateActiveRoomObjects((objs) => {
        const picked = objs.filter((o) => selectedIds.has(o.id));
        const rest = objs.filter((o) => !selectedIds.has(o.id));
        return direction === 'front' ? [...rest, ...picked] : [...picked, ...rest];
      });
    },
    [selectedIds, updateActiveRoomObjects],
  );

  const handleGenerateRows = useCallback(
    (config: RowGeneratorConfig) => {
      const created = generateNumberedRows(config, collectFixtureIds(roomsRef.current));
      updateActiveRoomObjects((objs) => [...objs, ...created]);
      setSelectedIds(new Set(created.map((c) => c.id)));
      setShowGenerator(false);
      setStatusToast(`Přidáno ${created.length} číslovaných prvků`);
    },
    [updateActiveRoomObjects],
  );

  const handleClearRoom = useCallback(() => {
    if (!activeRoom || activeRoom.objects.length === 0) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Opravdu odstranit všech ${activeRoom.objects.length} prvků z místnosti „${activeRoom.name}“?`)
    ) {
      return;
    }
    updateActiveRoomObjects(() => []);
    setSelectedIds(new Set());
  }, [activeRoom, updateActiveRoomObjects]);

  const handleFocusNextUncertain = useCallback(() => {
    if (!activeUncertainIds.length) return;
    const currentIdx = activeUncertainIds.findIndex((id) => selectedIds.has(id));
    const nextId = activeUncertainIds[(currentIdx + 1) % activeUncertainIds.length];
    setSelectedIds(new Set([nextId]));
    if (window.innerWidth < 1024) setShowPalette(false);
    setShowInspector(true);
  }, [activeUncertainIds, selectedIds]);

  const handleFocusNextCollision = useCallback(() => {
    const ids = Array.from(activeCollisions.collidingIds);
    if (!ids.length) return;
    const currentIdx = ids.findIndex((id) => selectedIds.has(id));
    const nextId = ids[(currentIdx + 1) % ids.length];
    setSelectedIds(new Set([nextId]));
    if (window.innerWidth < 1024) setShowPalette(false);
    setShowInspector(true);
  }, [activeCollisions, selectedIds]);

  /* ───────────────────── Načíst plán s AI potvrzení ───────────────────── */

  const handleConfirmAiImport = useCallback(
    ({
      rooms: importedRooms,
      mode,
      underlay,
    }: {
      rooms: Room[];
      mode: AiImportApplyMode;
      underlay: UnderlayState | null;
    }) => {
      const takenRoomIds = collectRoomIds(roomsRef.current);
      const takenFixtureIds = collectFixtureIds(roomsRef.current);

      const preparedRooms: Room[] = importedRooms.map((r) => {
        const roomId = createStableId('room', takenRoomIds);
        takenRoomIds.add(roomId);
        const objects = r.objects.map((o) => {
          const fxId = createStableId('fx', takenFixtureIds);
          takenFixtureIds.add(fxId);
          return { ...o, id: fxId };
        });
        return { id: roomId, name: r.name, objects };
      });

      let targetRoomIdForUnderlay = activeRoomIdRef.current;

      if (mode === 'new-rooms') {
        commitRooms((prev) => [...prev, ...preparedRooms]);
        targetRoomIdForUnderlay = preparedRooms[0].id;
        setActiveRoomId(preparedRooms[0].id);
        setSelectedIds(new Set(preparedRooms[0].objects.map((o) => o.id)));
      } else if (mode === 'replace-room') {
        const first = preparedRooms[0];
        const extras = preparedRooms.slice(1);
        const currentId = activeRoomIdRef.current;
        commitRooms((prev) => [
          ...prev.map((r) =>
            r.id === currentId
              ? { ...r, name: first.name || r.name, objects: first.objects }
              : r,
          ),
          ...extras,
        ]);
        targetRoomIdForUnderlay = currentId;
        setSelectedIds(new Set(first.objects.map((o) => o.id)));
      } else {
        const mergedObjects = preparedRooms.flatMap((r) => r.objects);
        updateActiveRoomObjects((objs) => [...objs, ...mergedObjects]);
        setSelectedIds(new Set(mergedObjects.map((o) => o.id)));
      }

      if (underlay) {
        setUnderlays((prev) => {
          const old = prev[targetRoomIdForUnderlay];
          if (old?.url && old.url !== underlay.url) URL.revokeObjectURL(old.url);
          return { ...prev, [targetRoomIdForUnderlay]: underlay };
        });
      }

      setShowAiImport(false);
      setStatusToast('Plán je načtený. Zkontrolujte zvýrazněné prvky.');
    },
    [commitRooms, updateActiveRoomObjects],
  );

  /* ───────────────────── Zoom & ovládání plátna ───────────────────── */

  const zoomAt = useCallback((nextZoomRaw: number, clientX?: number, clientY?: number) => {
    const el = viewportRef.current;
    const prevZoom = zoomRef.current;
    const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
    if (!el || nextZoom === prevZoom) {
      setZoom(nextZoom);
      return;
    }
    const rect = el.getBoundingClientRect();
    const cx = clientX !== undefined ? clientX - rect.left : rect.width / 2;
    const cy = clientY !== undefined ? clientY - rect.top : rect.height / 2;
    const prevPan = panRef.current;
    const worldX = (cx - prevPan.x) / prevZoom;
    const worldY = (cy - prevPan.y) / prevZoom;
    const nextPan = { x: cx - worldX * nextZoom, y: cy - worldY * nextZoom };
    zoomRef.current = nextZoom;
    panRef.current = nextPan;
    setZoom(nextZoom);
    setPan(nextPan);
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      zoomAt(zoomRef.current * wheelZoomFactor(event), event.clientX, event.clientY);
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  /* ───────────────────── PointerEvents (myš + dotyk) ───────────────────── */

  const handlePointerDownFixture = useCallback(
    (e: React.PointerEvent, fixture: Fixture) => {
      if (previewMode) return;
      if (e.button === 1 || spacePressed || toolMode === 'pan') {
        // Necháme propadnout na pan
        return;
      }
      if (activePointersRef.current.size >= 1) return; // probíhá pinch

      const svg = svgRef.current;
      svg?.setPointerCapture?.(e.pointerId);
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      let nextSelection = new Set(selectedIds);
      if (e.shiftKey) {
        if (nextSelection.has(fixture.id)) {
          nextSelection.delete(fixture.id);
        } else {
          nextSelection.add(fixture.id);
        }
        setSelectedIds(nextSelection);
        if (!nextSelection.has(fixture.id)) return;
      } else if (!nextSelection.has(fixture.id)) {
        nextSelection = new Set([fixture.id]);
        setSelectedIds(nextSelection);
      }

      const currentRoom = roomsRef.current.find((r) => r.id === activeRoomIdRef.current);
      if (!currentRoom) return;
      const initialFixtures = new Map<string, Fixture>();
      for (const obj of currentRoom.objects) {
        if (nextSelection.has(obj.id)) {
          initialFixtures.set(obj.id, { ...obj });
        }
      }

      interactionRef.current = {
        kind: 'drag',
        pointerId: e.pointerId,
        startSvg: clientToSvg(e.clientX, e.clientY),
        initialFixtures,
        historyBase: cloneRooms(roomsRef.current),
        moved: false,
      };
    },
    [clientToSvg, previewMode, selectedIds, spacePressed, toolMode],
  );

  const handlePointerDownResize = useCallback(
    (e: React.PointerEvent, fixture: Fixture, handle: ResizeHandle) => {
      if (previewMode) return;
      svgRef.current?.setPointerCapture?.(e.pointerId);
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      interactionRef.current = {
        kind: 'resize',
        pointerId: e.pointerId,
        fixtureId: fixture.id,
        handle,
        startSvg: clientToSvg(e.clientX, e.clientY),
        initialFixture: { ...fixture },
        historyBase: cloneRooms(roomsRef.current),
        moved: false,
      };
    },
    [clientToSvg, previewMode],
  );

  const handlePointerDownRotate = useCallback(
    (e: React.PointerEvent, fixture: Fixture) => {
      if (previewMode) return;
      svgRef.current?.setPointerCapture?.(e.pointerId);
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      setRotatingId(fixture.id);
      interactionRef.current = {
        kind: 'rotate',
        pointerId: e.pointerId,
        fixtureId: fixture.id,
        initialFixture: { ...fixture },
        historyBase: cloneRooms(roomsRef.current),
        moved: false,
      };
    },
    [previewMode],
  );

  const handleViewportPointerDown = useCallback(
    (e: React.PointerEvent) => {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      // Dva prsty -> pinch-to-zoom a posun
      if (activePointersRef.current.size === 2) {
        interactionRef.current = null;
        setMarquee(null);
        setActiveGuides([]);
        setRotatingId(null);
        const pts = Array.from(activePointersRef.current.values());
        pinchStartRef.current = {
          dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
          zoom: zoomRef.current,
          panX: panRef.current.x,
          panY: panRef.current.y,
        };
        return;
      }

      if (interactionRef.current) return;

      // Panování (nástroj Ruka, prostřední tlačítko, Space nebo režim Náhled)
      if (previewMode || toolMode === 'pan' || spacePressed || e.button === 1) {
        viewportRef.current?.setPointerCapture?.(e.pointerId);
        interactionRef.current = {
          kind: 'pan',
          pointerId: e.pointerId,
          startClient: { x: e.clientX, y: e.clientY },
          startPan: { ...panRef.current },
        };
        return;
      }

      // Obdélníkový výběr (marquee) na prázdném plátně
      svgRef.current?.setPointerCapture?.(e.pointerId);
      const startSvg = clientToSvg(e.clientX, e.clientY);
      const baseSelected = e.shiftKey ? new Set(selectedIds) : new Set<string>();
      if (!e.shiftKey) setSelectedIds(new Set());
      setMarquee({ x1: startSvg.x, y1: startSvg.y, x2: startSvg.x, y2: startSvg.y });
      interactionRef.current = {
        kind: 'marquee',
        pointerId: e.pointerId,
        startSvg,
        additive: e.shiftKey,
        baseSelectedIds: baseSelected,
      };
    },
    [clientToSvg, previewMode, selectedIds, spacePressed, toolMode],
  );

  const handleViewportPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // Pinch zoom dvěma prsty
      if (activePointersRef.current.size === 2 && pinchStartRef.current) {
        const pts = Array.from(activePointersRef.current.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const start = pinchStartRef.current;
        const ratio = pinchZoomFactor(dist / Math.max(1, start.dist));
        const nextZoom = clamp(start.zoom * ratio, MIN_ZOOM, MAX_ZOOM);
        const el = viewportRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          const startLocalX = start.midX - rect.left;
          const startLocalY = start.midY - rect.top;
          const worldX = (startLocalX - start.panX) / start.zoom;
          const worldY = (startLocalY - start.panY) / start.zoom;
          setZoom(nextZoom);
          setPan({
            x: Math.round(midX - rect.left - worldX * nextZoom),
            y: Math.round(midY - rect.top - worldY * nextZoom),
          });
        }
        return;
      }

      const interaction = interactionRef.current;
      if (!interaction || interaction.pointerId !== e.pointerId) return;

      if (interaction.kind === 'pan') {
        setPan({
          x: Math.round(interaction.startPan.x + (e.clientX - interaction.startClient.x)),
          y: Math.round(interaction.startPan.y + (e.clientY - interaction.startClient.y)),
        });
        return;
      }

      const curSvg = clientToSvg(e.clientX, e.clientY);

      if (interaction.kind === 'marquee') {
        const rect = {
          x1: interaction.startSvg.x,
          y1: interaction.startSvg.y,
          x2: curSvg.x,
          y2: curSvg.y,
        };
        setMarquee(rect);
        const currentRoom = roomsRef.current.find((r) => r.id === activeRoomIdRef.current);
        if (!currentRoom) return;
        const nextSelected = new Set(interaction.baseSelectedIds);
        for (const obj of currentRoom.objects) {
          if (aabbIntersectsRect(getFixtureAabb(obj), rect)) {
            nextSelected.add(obj.id);
          }
        }
        setSelectedIds(nextSelected);
        return;
      }

      if (interaction.kind === 'drag') {
        const rawDx = curSvg.x - interaction.startSvg.x;
        const rawDy = curSvg.y - interaction.startSvg.y;
        if (!interaction.moved && Math.hypot(rawDx, rawDy) < 2) return;
        interaction.moved = true;

        // Základní posun (s mřížkou pokud je zapnutá)
        let dx = snapGrid ? Math.round(rawDx / gridStep) * gridStep : rawDx;
        let dy = snapGrid ? Math.round(rawDy / gridStep) * gridStep : rawDy;

        // Chytrá zarovnávací vodítka proti nepohyblivým prvkům
        let guides: GuideLine[] = [];
        if (showGuides) {
          const currentRoom = roomsRef.current.find((r) => r.id === activeRoomIdRef.current);
          const staticObjs = (currentRoom?.objects ?? []).filter(
            (o) => !interaction.initialFixtures.has(o.id),
          );
          const movingBoxes = Array.from(interaction.initialFixtures.values()).map((orig) =>
            getFixtureAabb({ ...orig, x: orig.x + dx, y: orig.y + dy }),
          );
          const smart = computeAlignmentSnap(movingBoxes, staticObjs, 7);
          dx += smart.dx;
          dy += smart.dy;
          guides = smart.guides;
        }
        setActiveGuides(guides);

        updateActiveRoomObjects(
          (objs) =>
            objs.map((o) => {
              const orig = interaction.initialFixtures.get(o.id);
              if (!orig) return o;
              return {
                ...o,
                x: Math.round(clamp(orig.x + dx, 14, CANVAS_W - 14)),
                y: Math.round(clamp(orig.y + dy, 14, CANVAS_H - 14)),
              };
            }),
          false,
        );
        return;
      }

      if (interaction.kind === 'resize') {
        const dx = curSvg.x - interaction.startSvg.x;
        const dy = curSvg.y - interaction.startSvg.y;
        interaction.moved = true;
        const nextGeom = resizeRotatedFixture(
          interaction.initialFixture,
          interaction.handle,
          dx,
          dy,
          gridStep,
          snapGrid,
          e.shiftKey,
        );
        updateActiveRoomObjects(
          (objs) => objs.map((o) => (o.id === interaction.fixtureId ? { ...o, ...nextGeom } : o)),
          false,
        );
        return;
      }

      if (interaction.kind === 'rotate') {
        const fx = interaction.initialFixture;
        const rawAngle = radToDeg(Math.atan2(curSvg.y - fx.y, curSvg.x - fx.x)) + 90;
        const snappedAngle = e.shiftKey ? Math.round(rawAngle / 15) * 15 : rawAngle;
        const angle = normalizeAngle(snappedAngle);
        interaction.moved = true;
        updateActiveRoomObjects(
          (objs) => objs.map((o) => (o.id === interaction.fixtureId ? { ...o, angle } : o)),
          false,
        );
      }
    },
    [clientToSvg, gridStep, showGuides, snapGrid, updateActiveRoomObjects],
  );

  const handleViewportPointerUp = useCallback((e: React.PointerEvent) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }

    const interaction = interactionRef.current;
    if (!interaction || interaction.pointerId !== e.pointerId) return;

    if (
      (interaction.kind === 'drag' ||
        interaction.kind === 'resize' ||
        interaction.kind === 'rotate') &&
      interaction.moved
    ) {
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), interaction.historyBase]);
      setFuture([]);
      setDirty(true);
    }

    interactionRef.current = null;
    setActiveGuides([]);
    setMarquee(null);
    setRotatingId(null);
  }, []);

  /* ───────────────────── Drag & drop z palety na plátno ───────────────────── */

  const handleCanvasDragOver = (e: React.DragEvent) => {
    if (previewMode) return;
    if (e.dataTransfer.types.includes('application/x-restaurant-fixture')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleCanvasDrop = (e: React.DragEvent) => {
    if (previewMode) return;
    const type = e.dataTransfer.getData('application/x-restaurant-fixture') as FixtureType;
    if (!type) return;
    e.preventDefault();
    const pt = clientToSvg(e.clientX, e.clientY);
    addFixtureToActiveRoom(type, pt);
  };

  /* ───────────────────── Klávesové zkratky ───────────────────── */

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (e.key === 'Escape') {
        if (previewMode) {
          setPreviewMode(false);
        } else {
          setSelectedIds(new Set());
        }
        return;
      }

      if (previewMode) return;

      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopySelected();
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handlePasteClipboard();
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const cur = roomsRef.current.find((r) => r.id === activeRoomIdRef.current);
        if (cur) setSelectedIds(new Set(cur.objects.map((o) => o.id)));
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.size > 0) {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }

      if (e.key.toLowerCase() === 'r' && selectedIds.size > 0) {
        e.preventDefault();
        const delta = e.shiftKey ? 45 : 15;
        handleBatchUpdate(Array.from(selectedIds), (f) => ({ angle: normalizeAngle(f.angle + delta) }));
        return;
      }

      if (
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) &&
        selectedIds.size > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? Math.max(20, gridStep * 2) : snapGrid ? gridStep : 2;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        handleBatchUpdate(Array.from(selectedIds), (f) => ({
          x: Math.round(clamp(f.x + dx, 12, CANVAS_W - 12)),
          y: Math.round(clamp(f.y + dy, 12, CANVAS_H - 12)),
        }));
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    gridStep,
    handleBatchUpdate,
    handleCopySelected,
    handleDeleteSelected,
    handleDuplicateSelected,
    handlePasteClipboard,
    handleRedo,
    handleUndo,
    previewMode,
    selectedIds,
    snapGrid,
  ]);

  /* ───────────────────── Publikování se stabilními ID ───────────────────── */

  const executePublish = async () => {
    setConfirmPublishModal(null);
    setPublishError(null);
    setPublishing(true);
    try {
      const normalized = normalizeRoomsForPublish(rooms, false);
      await onPublish(normalized);
      setRooms(normalized);
      setDirty(false);

    } catch (err) {
      setPublishError(
        err instanceof Error ? err.message : 'Plán se nepodařilo uložit. Zkuste to prosím znovu.',
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleClickPublish = () => {
    if (publishing) return;
    if (totalStats.collisions > 0 || totalStats.uncertain > 0) {
      setConfirmPublishModal({
        collisions: totalStats.collisions,
        uncertain: totalStats.uncertain,
      });
      return;
    }
    void executePublish();
  };

  const handleRequestClose = () => {
    if (dirty && !publishing) {
      setConfirmCloseModal(true);
      return;
    }
    onClose();
  };

  const nextStartNumberForGenerator = useMemo(() => {
    const label = nextTableLabel(activeRoom?.objects ?? []);
    const parsed = Number.parseInt(label, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  }, [activeRoom]);

  const tablePresets = useMemo(() => FIXTURE_PRESETS.filter((p) => p.category === 'tables'), []);
  const structurePresets = useMemo(() => FIXTURE_PRESETS.filter((p) => p.category === 'structure'), []);

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-gray-50 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      {/* 1. Horní hlavička */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-white px-3 py-2 dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Zavřít editor" onClick={handleRequestClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <X className="h-4 w-4" />
            <span className="hidden sm:inline">Zavřít</span>
          </button>
          <div className="hidden h-5 w-px bg-gray-200 sm:block dark:bg-gray-700" />
          <div>
            <h1 className="text-sm font-bold leading-tight text-gray-900 sm:text-base dark:text-white">
              Plán restaurace
            </h1>
            <p className="hidden text-[11px] text-gray-500 md:block dark:text-gray-400">
              {rooms.length} {rooms.length === 1 ? 'místnost' : rooms.length <= 4 ? 'místnosti' : 'místností'} ·{' '}
              Stoly {totalStats.tables} · Kapacita {totalStats.seats}
              {dirty ? ' · Neuložené změny' : ''}
            </p>
          </div>
        </div>

        {/* Hlavní akce */}
        <div className="order-last flex w-full max-w-full items-center justify-between gap-1.5 overflow-x-auto whitespace-nowrap md:order-none md:ml-auto md:w-auto [&>*]:shrink-0">
          {!previewMode && (
            <>
              <div className="inline-flex items-center rounded-lg border border-gray-200 bg-gray-50 p-0.5 dark:border-gray-700 dark:bg-gray-800">
                <button
                  type="button"
                  title="Zpět (Ctrl+Z)"
                  disabled={!past.length}
                  onClick={handleUndo}
                  className="grid place-items-center rounded-md p-1.5 text-gray-700 hover:bg-white disabled:opacity-35 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  title="Znovu (Ctrl+Shift+Z)"
                  disabled={!future.length}
                  onClick={handleRedo}
                  className="grid place-items-center rounded-md p-1.5 text-gray-700 hover:bg-white disabled:opacity-35 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                aria-label="Přidat řady stolů" onClick={() => setShowGenerator(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-800 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
              >
                <LayoutGrid className="h-4 w-4 text-brand-600" />
                <span className="hidden md:inline">Přidat řady stolů</span>
              </button>

              <button
                type="button"
                aria-label="Načíst plán s AI" onClick={() => setShowAiImport(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100 dark:border-brand-800 dark:bg-brand-900/50 dark:text-brand-300 dark:hover:bg-brand-900/50"
              >
                <Sparkles className="h-4 w-4" />
                <span className="hidden sm:inline">Načíst plán s AI</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              setPreviewMode((p) => !p);
              setSelectedIds(new Set());
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              previewMode
                ? 'border-brand-600 bg-brand-600 text-white'
                : 'border-gray-200 bg-white text-gray-800 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700'
            }`}
          >
            {previewMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            <span className="sr-only sm:not-sr-only">{previewMode ? 'Ukončit náhled' : 'Náhled'}</span>
          </button>

        </div>
          <button
            type="button"
            disabled={publishing}
            onClick={handleClickPublish}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-2 sm:px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50"
          >
            {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            <span>{publishing ? 'Ukládám…' : 'Uložit plán'}</span>
          </button>
      </header>

      {/* 2. Lišta místností + nástrojů plátna */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-gray-50 px-3 py-1.5 dark:border-gray-800 dark:bg-gray-900/80">
        {/* Záložky místností */}
        <div className="flex max-w-full items-center gap-1.5 overflow-x-auto whitespace-nowrap [&>*]:shrink-0">
          {rooms.map((room) => {
            const isActive = room.id === activeRoom?.id;
            const isEditing = editingRoomId === room.id;
            const roomCollisions = detectCollisions(room.objects).pairs.length;
            const roomUncertain = room.objects.filter((o) => o.uncertain).length;
            return (
              <div
                key={room.id}
                className={`group inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? 'border-brand-600 bg-white text-brand-700 shadow-sm dark:border-brand-500 dark:bg-gray-800 dark:text-brand-300'
                    : 'border-gray-200 bg-white/70 text-gray-700 hover:bg-white dark:border-gray-700 dark:bg-gray-800/50 dark:text-gray-300 dark:hover:bg-gray-800'
                }`}
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleCommitRenameRoom();
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      autoFocus
                      type="text"
                      value={editingRoomName}
                      maxLength={48}
                      onChange={(e) => setEditingRoomName(e.target.value)}
                      onBlur={handleCommitRenameRoom}
                      className="w-28 rounded border border-brand-500 bg-white px-1.5 py-0.5 text-xs text-gray-900 focus:outline-none dark:bg-gray-900 dark:text-white"
                    />
                    <button type="submit" aria-label="Potvrdit název" className="text-brand-600">
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveRoomId(room.id);
                        setSelectedIds(new Set());
                      }}
                      onDoubleClick={() => {
                        if (!previewMode) handleStartRenameRoom(room);
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <span>{room.name}</span>
                      <span className="rounded bg-gray-100 px-1 text-[10px] text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                        {room.objects.filter(isTable).length}
                      </span>
                      {roomCollisions > 0 && !previewMode && (
                        <span
                          title={`Překrytí ${roomCollisions}`}
                          className="h-2 w-2 rounded-full bg-red-500"
                        />
                      )}
                      {roomUncertain > 0 && !previewMode && (
                        <span
                          title={`Ke kontrole ${roomUncertain}`}
                          className="h-2 w-2 rounded-full bg-amber-500"
                        />
                      )}
                    </button>
                    {isActive && !previewMode && (
                      <div className="ml-0.5 flex items-center gap-0.5 border-l border-gray-200 pl-1 dark:border-gray-700">
                        <button
                          type="button"
                          title="Přejmenovat místnost"
                          onClick={() => handleStartRenameRoom(room)}
                          className="grid place-items-center rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Duplikovat místnost"
                          onClick={() => handleDuplicateRoom(room)}
                          className="grid place-items-center rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        {rooms.length > 1 && (
                          <button
                            type="button"
                            title="Smazat místnost"
                            onClick={() => handleDeleteRoom(room)}
                            className="grid place-items-center rounded p-0.5 text-gray-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}

          {!previewMode && (
            <button
              type="button"
              onClick={handleAddRoom}
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-600 hover:border-brand-500 hover:text-brand-600 dark:border-gray-600 dark:text-gray-300"
            >
              <Plus className="h-3.5 w-3.5" />
              Místnost
            </button>
          )}
        </div>

        {/* Nástroje plátna: výběr/posun, mřížka, přichytávání, vodítka, zoom */}
        <div className="flex max-w-full items-center gap-1.5 overflow-x-auto whitespace-nowrap [&>*]:shrink-0">
          {!previewMode && (
            <>
              <button
                type="button"
                title="Paleta prvků"
                onClick={() => {
                  if (window.innerWidth < 1024) setShowInspector(false);
                  setShowPalette((v) => !v);
                }}
                className={`grid place-items-center rounded-lg border p-1.5 text-xs ${
                  showPalette
                    ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300'
                    : 'border-gray-200 bg-white text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
                }`}
              >
                <PanelLeft className="h-4 w-4" />
              </button>

              <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 dark:border-gray-700 dark:bg-gray-800">
                <button
                  type="button"
                  title="Nástroj výběru a přesunu"
                  onClick={() => setToolMode('select')}
                  className={`grid place-items-center rounded-md p-1 ${
                    toolMode === 'select'
                      ? 'bg-brand-600 text-white'
                      : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'
                  }`}
                >
                  <MousePointer className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Posun plátna (nebo držte Mezerník)"
                  onClick={() => setToolMode('pan')}
                  className={`grid place-items-center rounded-md p-1 ${
                    toolMode === 'pan'
                      ? 'bg-brand-600 text-white'
                      : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'
                  }`}
                >
                  <Hand className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="inline-flex items-center gap-0.5 rounded-lg border border-gray-200 bg-white p-0.5 dark:border-gray-700 dark:bg-gray-800">
                <button
                  type="button"
                  title="Zobrazit/skrýt mřížku"
                  onClick={() => setShowGrid((v) => !v)}
                  className={`grid place-items-center rounded-md p-1 ${
                    showGrid ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300' : 'text-gray-500'
                  }`}
                >
                  <Grid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Přichytávat k mřížce"
                  onClick={() => setSnapGrid((v) => !v)}
                  className={`grid place-items-center rounded-md p-1 ${
                    snapGrid ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300' : 'text-gray-500'
                  }`}
                >
                  <Magnet className="h-3.5 w-3.5" />
                </button>
                <select
                  aria-label="Krok mřížky"
                  value={gridStep}
                  onChange={(e) => setGridStep(Number(e.target.value))}
                  className="bg-transparent px-1 text-[11px] font-medium text-gray-700 focus:outline-none dark:text-gray-200"
                >
                  {GRID_STEPS.map((s) => (
                    <option key={s} value={s} className="bg-white dark:bg-gray-900">
                      {s}px
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => setShowGuides((v) => !v)}
                className={`hidden items-center rounded-lg border px-2 py-1 text-[11px] font-medium sm:inline-flex ${
                  showGuides
                    ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300'
                    : 'border-gray-200 bg-white text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
                }`}
              >
                Vodítka
              </button>

              {clipboard.length > 0 && (
                <button
                  type="button"
                  title="Vložit zkopírované (Ctrl+V)"
                  onClick={handlePasteClipboard}
                  className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  Vložit ({clipboard.length})
                </button>
              )}

              {/* Ovládání průsvitného podkladu pro aktuální místnost */}
              {activeUnderlay && activeRoom && (
                <div className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50/70 px-2 py-1 text-[11px] dark:border-brand-800 dark:bg-brand-900/40">
                  <ImageIcon className="h-3.5 w-3.5 text-brand-600" />
                  <button
                    type="button"
                    onClick={() =>
                      setUnderlays((prev) => ({
                        ...prev,
                        [activeRoom.id]: {
                          ...prev[activeRoom.id],
                          visible: !prev[activeRoom.id].visible,
                        },
                      }))
                    }
                    className="font-medium text-brand-800 hover:underline dark:text-brand-200"
                  >
                    {activeUnderlay.visible ? 'Skrýt podklad' : 'Zobrazit podklad'}
                  </button>
                  {activeUnderlay.visible && (
                    <input
                      type="range"
                      aria-label="Průhlednost podkladu"
                      min={10}
                      max={85}
                      value={Math.round(activeUnderlay.opacity * 100)}
                      onChange={(e) =>
                        setUnderlays((prev) => ({
                          ...prev,
                          [activeRoom.id]: {
                            ...prev[activeRoom.id],
                            opacity: Number(e.target.value) / 100,
                          },
                        }))
                      }
                      className="w-16 accent-brand-600"
                    />
                  )}
                  <button
                    type="button"
                    title="Odebrat podklad"
                    onClick={() =>
                      setUnderlays((prev) => {
                        const u = prev[activeRoom.id];
                        if (u?.url) URL.revokeObjectURL(u.url);
                        const copy = { ...prev };
                        delete copy[activeRoom.id];
                        return copy;
                      })
                    }
                    className="grid place-items-center rounded p-0.5 text-gray-500 hover:bg-white hover:text-red-600 dark:hover:bg-gray-800"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              {activeCollisions.collidingIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleFocusNextCollision}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-100 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-200 dark:bg-red-950/60 dark:text-red-300"
                >
                  <AlertCircle className="h-3.5 w-3.5" />
                  Překrytí {activeCollisions.pairs.length}
                </button>
              )}

              {activeUncertainIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleFocusNextUncertain}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-200 dark:bg-amber-950/60 dark:text-amber-300"
                >
                  <AlertCircle className="h-3.5 w-3.5" />
                  Nejisté: {activeUncertainIds.length}
                </button>
              )}
            </>
          )}

          {/* Zoom */}
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-gray-200 bg-white p-0.5 dark:border-gray-700 dark:bg-gray-800">
            <button
              type="button"
              title="Oddálit"
              onClick={() => zoomAt(zoom / ZOOM_STEP)}
              className="grid place-items-center rounded-md p-1 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="100 %"
              onClick={() => zoomAt(1)}
              className="min-w-[44px] rounded-md px-1 py-0.5 text-center text-[11px] font-semibold text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700"
            >
              {Math.round(zoom * 100)} %
            </button>
            <button
              type="button"
              title="Přiblížit"
              onClick={() => zoomAt(zoom * ZOOM_STEP)}
              className="grid place-items-center rounded-md p-1 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Přizpůsobit oknu"
              onClick={fitCanvasToViewport}
              className="grid place-items-center rounded-md p-1 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {!previewMode && (
            <button
              type="button"
              title="Vlastnosti prvku"
              onClick={() => {
                if (window.innerWidth < 1024) setShowPalette(false);
                setShowInspector((v) => !v);
              }}
              className={`grid place-items-center rounded-lg border p-1.5 text-xs ${
                showInspector
                  ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300'
                  : 'border-gray-200 bg-white text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
              }`}
            >
              <PanelRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Chyba publikování / Stavová hláška */}
      {publishError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 bg-red-600 px-4 py-2 text-xs font-medium text-white"
        >
          <span>{publishError}</span>
          <button type="button" onClick={() => setPublishError(null)} aria-label="Zavřít chybu">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 3. Hlavní pracovní plocha: Levá paleta | SVG plátno | Pravý inspektor */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Levá paleta prvků */}
        {!previewMode && showPalette && (
          <aside className="absolute inset-y-0 left-0 lg:static z-20 flex w-60 shrink-0 flex-col overflow-y-auto border-r border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
            <div className="mb-2 flex items-center justify-between">
              <button className="grid h-12 w-12 place-items-center lg:hidden" aria-label="Skrýt paletu" onClick={() => setShowPalette(false)}><X size={18}/></button>
              <span className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                Stoly a sezení
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {tablePresets.map((preset) => (
                <button
                  key={preset.type}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-restaurant-fixture', preset.type);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => addFixtureToActiveRoom(preset.type)}
                  className="flex items-center justify-between rounded-xl bg-white px-2 py-2 text-left text-sm font-medium text-gray-800 transition-colors hover:border-brand-400 hover:bg-brand-50/60 dark:border-gray-700 dark:bg-gray-800/70 dark:text-gray-200 dark:hover:border-brand-500 dark:hover:bg-brand-950/30"
                >
                  <span className="flex items-center gap-2.5">
                    <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-lg bg-brand-50 dark:bg-brand-400/10">
                      <span className={'border-2 border-brand-600 dark:border-brand-300 ' +
                        (preset.type === 'round' ? 'h-5 w-5 rounded-full' : preset.type === 'seat' ? 'h-3 w-3 rounded-full' :
                          preset.type === 'oval' ? 'h-4 w-6 rounded-full' : preset.type === 'long' ? 'h-3 w-6 rounded-sm' : 'h-5 w-5 rounded')} />
                    </span>
                    {preset.label}
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {preset.defaultSeats} {preset.defaultSeats === 1 ? 'místo' : preset.defaultSeats <= 4 ? 'místa' : 'míst'}
                  </span>
                </button>
              ))}
            </div>

            <div className="mb-2 mt-4 flex items-center justify-between">
              <span className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                Vybavení a prostory
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {structurePresets.map((preset) => (
                <button
                  key={preset.type}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-restaurant-fixture', preset.type);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => addFixtureToActiveRoom(preset.type)}
                  className="rounded-lg border border-gray-200 bg-gray-50/70 px-1 py-2 text-center text-xs font-medium text-gray-800 transition-colors hover:border-brand-400 hover:bg-brand-50/60 dark:border-gray-700 dark:bg-gray-800/70 dark:text-gray-200 dark:hover:border-brand-500 dark:hover:bg-brand-950/30"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <p className="mt-4 text-[11px] leading-snug text-gray-400">
              Klepnutím přidáte prvek doprostřed plánu. Můžete ho také přetáhnout na vybrané místo.
            </p>
          </aside>
        )}

        {/* Interaktivní SVG plátno */}
        <div
          ref={viewportRef}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
          onDragOver={handleCanvasDragOver}
          onDrop={handleCanvasDrop}
          style={{ touchAction: 'none' }}
          className={`relative flex-1 overflow-hidden bg-gray-100 dark:bg-gray-950 ${
            previewMode || toolMode === 'pan' || spacePressed ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
          }`}
        >
          {/* Režim náhledu — jemný štítek */}
          {previewMode && (
            <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-full bg-gray-900/85 px-4 py-1.5 text-xs font-medium text-white shadow-lg">
              Náhled · {activeRoom?.name} · Stoly {activeRoom?.objects.filter(isTable).length ?? 0}
            </div>
          )}

          {/* Toast notifikace */}
          {statusToast && (
            <div
              role="status"
              className="pointer-events-none absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-gray-900 px-4 py-2 text-xs font-medium text-white shadow-lg dark:bg-gray-100 dark:text-gray-900"
            >
              <CheckCircle2 className="h-4 w-4 text-emerald-400 dark:text-emerald-600" />
              {statusToast}
            </div>
          )}

          {/* Transformovaný kontejner SVG 1200x800 */}
          <div
            style={{
              width: CANVAS_W,
              height: CANVAS_H,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
            }}
            className="absolute left-0 top-0"
          >
            <svg
              ref={svgRef}
              viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
              width={CANVAS_W}
              height={CANVAS_H}
              className="block rounded-lg bg-white shadow-sm ring-1 ring-gray-200 dark:bg-slate-900 dark:ring-gray-700"
            >
              <defs>
                <pattern
                  id="editor-grid-minor"
                  width={gridStep}
                  height={gridStep}
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`}
                    fill="none"
                    className="stroke-gray-200/80 dark:stroke-slate-800"
                    strokeWidth={1}
                  />
                </pattern>
                <pattern
                  id="editor-grid-major"
                  width={gridStep * 5}
                  height={gridStep * 5}
                  patternUnits="userSpaceOnUse"
                >
                  <rect width={gridStep * 5} height={gridStep * 5} fill="url(#editor-grid-minor)" />
                  <path
                    d={`M ${gridStep * 5} 0 L 0 0 0 ${gridStep * 5}`}
                    fill="none"
                    className="stroke-gray-300/75 dark:stroke-slate-700/80"
                    strokeWidth={1.2}
                  />
                </pattern>
              </defs>

              {/* Mřížka (jen v editačním režimu) */}
              {showGrid && !previewMode && (
                <rect
                  x={0}
                  y={0}
                  width={CANVAS_W}
                  height={CANVAS_H}
                  fill="url(#editor-grid-major)"
                  className="pointer-events-none"
                />
              )}

              {/* Průsvitný skrývatelný podklad z Načíst plán s AIu */}
              {!previewMode && activeUnderlay?.visible && (
                <image
                  href={activeUnderlay.url}
                  x={0}
                  y={0}
                  width={CANVAS_W}
                  height={CANVAS_H}
                  preserveAspectRatio="xMidYMid meet"
                  opacity={activeUnderlay.opacity}
                  className="pointer-events-none"
                />
              )}

              {/* Prázdný stav pro prázdnou místnost */}
              {activeRoom && activeRoom.objects.length === 0 && !activeUnderlay?.visible && (
                <g className="pointer-events-none select-none">
                  <text
                    x={CANVAS_W / 2}
                    y={CANVAS_H / 2 - 12}
                    textAnchor="middle"
                    fontSize={22}
                    fontWeight={600}
                    className="fill-gray-400 dark:fill-slate-600"
                  >
                    Prázdná místnost „{activeRoom.name}“
                  </text>
                  <text
                    x={CANVAS_W / 2}
                    y={CANVAS_H / 2 + 18}
                    textAnchor="middle"
                    fontSize={14}
                    className="fill-gray-400 dark:fill-slate-600"
                  >
                    Přidejte stůl, celou řadu nebo načtěte plán z fotky či PDF.
                  </text>
                </g>
              )}

              {/* Všechny objekty aktivní místnosti */}
              {(activeRoom?.objects ?? []).map((fixture) => {
                const isSelected = selectedIds.has(fixture.id);
                return (
                  <FixtureSvg
                    key={fixture.id}
                    fixture={fixture}
                    selected={isSelected}
                    singleSelected={isSelected && selectedIds.size === 1}
                    colliding={activeCollisions.collidingIds.has(fixture.id)}
                    previewMode={previewMode}
                    rotating={rotatingId === fixture.id}
                    onPointerDownFixture={handlePointerDownFixture}
                    onDoubleClickFixture={(_e, fx) => {
                      setSelectedIds(new Set([fx.id]));
                      if (window.innerWidth < 1024) setShowPalette(false);
                      setShowInspector(true);
                    }}
                    onPointerDownResize={handlePointerDownResize}
                    onPointerDownRotate={handlePointerDownRotate}
                  />
                );
              })}

              {/* Chytrá zarovnávací vodítka */}
              {!previewMode &&
                activeGuides.map((g, idx) =>
                  g.orientation === 'v' ? (
                    <line
                      key={idx}
                      x1={g.position}
                      y1={g.start}
                      x2={g.position}
                      y2={g.end}
                      stroke="rgb(var(--brand-500))"
                      strokeWidth={1.5}
                      strokeDasharray="5 4"
                      className="pointer-events-none"
                    />
                  ) : (
                    <line
                      key={idx}
                      x1={g.start}
                      y1={g.position}
                      x2={g.end}
                      y2={g.position}
                      stroke="rgb(var(--brand-500))"
                      strokeWidth={1.5}
                      strokeDasharray="5 4"
                      className="pointer-events-none"
                    />
                  ),
                )}

              {/* Obdélník hromadného výběru (marquee) */}
              {marquee && !previewMode && (
                <rect
                  x={Math.min(marquee.x1, marquee.x2)}
                  y={Math.min(marquee.y1, marquee.y2)}
                  width={Math.abs(marquee.x2 - marquee.x1)}
                  height={Math.abs(marquee.y2 - marquee.y1)}
                  fill="rgb(var(--brand-500) / 0.14)"
                  stroke="rgb(var(--brand-600))"
                  strokeWidth={1.5}
                  strokeDasharray="5 3"
                  className="pointer-events-none"
                />
              )}
            </svg>
          </div>
        </div>

        {/* Pravý panel vlastností */}
        {!previewMode && showInspector && activeRoom && (
          <aside className="absolute inset-y-0 right-0 lg:static z-20 w-72 shrink-0 overflow-y-auto border-l border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
            <button className="grid h-12 w-12 place-items-center lg:hidden" aria-label="Skrýt vlastnosti" onClick={() => setShowInspector(false)}><X size={18}/></button>
            <InspectorPanel
              room={activeRoom}
              selectedFixtures={selectedFixtures}
              collidingIds={activeCollisions.collidingIds}
              onUpdateFixture={handleUpdateFixture}
              onBatchUpdate={handleBatchUpdate}
              onAlign={handleAlign}
              onDistribute={handleDistribute}
              onDuplicateSelected={handleDuplicateSelected}
              onDeleteSelected={handleDeleteSelected}
              onReorderSelected={handleReorderSelected}
              onOpenGenerator={() => setShowGenerator(true)}
              onOpenAiImport={() => setShowAiImport(true)}
              onClearRoom={handleClearRoom}
              onFocusNextUncertain={handleFocusNextUncertain}
              onFocusNextCollision={handleFocusNextCollision}
            />
          </aside>
        )}
      </div>

      {/* Modaly */}
      {showGenerator && (
        <RowGeneratorModal
          defaultStartNumber={nextStartNumberForGenerator}
          onGenerate={handleGenerateRows}
          onClose={() => setShowGenerator(false)}
        />
      )}

      {showAiImport && activeRoom && (
        <AiImportPanel
          storeId={storeId}
          activeRoomName={activeRoom.name}
          activeRoomHasObjects={activeRoom.objects.length > 0}
          onConfirmImport={handleConfirmAiImport}
          onClose={() => setShowAiImport(false)}
        />
      )}

      {/* Potvrzení publikování při kolizích nebo nejistých prvcích */}
      {confirmPublishModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Potvrdit uložení plánu"
        >
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl dark:border-gray-700 dark:bg-gray-900">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                  Před uložením zkontrolujte plán
                </h2>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-gray-600 dark:text-gray-300">
                  {confirmPublishModal.collisions > 0 && (
                    <li>
                      Počet překrytí <strong>{confirmPublishModal.collisions}</strong>
                    </li>
                  )}
                  {confirmPublishModal.uncertain > 0 && (
                    <li>
                      Neověřené prvky z Načíst plán s AIu: <strong>{confirmPublishModal.uncertain}</strong>
                    </li>
                  )}
                </ul>
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                  Všechna existující ID místností a stolů zůstanou zachována.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmPublishModal(null)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
              >
                Zpět k úpravám
              </button>
              <button
                type="button"
                onClick={() => void executePublish()}
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
              >
                Přesto uložit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Potvrzení zavření s neuloženými změnami */}
      {confirmCloseModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Neuložené změny"
        >
          <div className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl dark:border-gray-700 dark:bg-gray-900">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">
              Zahodit změny v plánu?
            </h2>
            <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-300">
              Pokud editor zavřete, zůstane v provozu poslední uložený plán.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCloseModal(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
              >
                Zůstat v editoru
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmCloseModal(false);
                  onClose();
                }}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
              >
                Zahodit a zavřít
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Editor;
