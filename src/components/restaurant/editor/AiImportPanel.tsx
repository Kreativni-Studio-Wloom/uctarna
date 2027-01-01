'use client';

import ImagePreview from 'next/image';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '@/lib/firebase';
import { useStoreOwnerUid } from '@/contexts/StoreContext';
import { isTable, type Fixture, type Room } from '@/lib/restaurant/model';
import { FixtureSvg } from './FixtureSvg';
import {
  CANVAS_H,
  CANVAS_W,
  FIXTURE_PRESETS,
  type AiImportApplyMode,
  type AiImportResult,
  type FixtureType,
  type UnderlayState,
} from './types';

interface AiImportPanelProps {
  storeId: string;
  activeRoomName: string;
  activeRoomHasObjects: boolean;
  onConfirmImport: (payload: {
    rooms: Room[];
    mode: AiImportApplyMode;
    underlay: UnderlayState | null;
  }) => void;
  onClose: () => void;
}

interface EditableRoom {
  id: string;
  name: string;
  included: boolean;
  objects: (Fixture & { included: boolean })[];
}

const PHOTO_TYPES = 'image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif';

async function prepareUpload(file: File): Promise<Blob> {
  if (!file.size) throw new Error('Vybraný soubor je prázdný.');
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > 6 * 1024 * 1024)
      throw new Error('PDF je větší než 6 MB. Nahrajte jen stránku s plánkem.');
    return file.slice(0, file.size, 'application/pdf');
  }
  if (!PHOTO_TYPES.split(',').includes(file.type) && !/\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name)) {
    throw new Error('Vyberte fotku, obrázek plánku nebo PDF.');
  }
  if (file.size > 25 * 1024 * 1024) throw new Error('Obrázek je větší než 25 MB. Zmenšete ho prosím.');

  // Fotky z telefonu zmenšíme ještě před odesláním, aby prošly i limitem hostingu.
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (file.size <= 4_000_000 && w * h <= 25_000_000 && ['image/jpeg', 'image/png'].includes(file.type)) {
      return file;
    }
    const scale = Math.min(1, 2000 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject()), 'image/jpeg', 0.9),
    );
  } catch {
    throw new Error('Prohlížeč fotku nedokáže otevřít. Zkuste ji uložit jako JPG nebo PNG.');
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

const fieldCls =
  'w-full min-w-0 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-2 py-1.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500';

export const AiImportPanel: React.FC<AiImportPanelProps> = ({
  storeId,
  activeRoomName,
  activeRoomHasObjects,
  onConfirmImport,
  onClose,
}) => {
  const ownerUid = useStoreOwnerUid();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [proposal, setProposal] = useState<{
    rooms: EditableRoom[];
    notes: string;
    incomplete: boolean;
    fileName: string;
    isImage: boolean;
    perspective: boolean;
  } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [useUnderlay, setUseUnderlay] = useState(true);
  const [applyMode, setApplyMode] = useState<AiImportApplyMode>('new-rooms');
  const [activeProposalRoomIdx, setActiveProposalRoomIdx] = useState(0);

  const previewUrlRef = useRef<string | null>(null);
  const handedOffUrlRef = useRef(false);
  previewUrlRef.current = previewUrl;

  useEffect(() => {
    return () => {
      // Pokud nebyl lokální podklad předán do editoru, ihned ho z paměti uvolníme.
      if (previewUrlRef.current && !handedOffUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const resetProposal = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setProposal(null);
    setError(null);
    setActiveProposalRoomIdx(0);
  };

  const processFile = async (file: File) => {
    setError(null);
    const user = auth.currentUser;
    if (!user) {
      setError('Přihlaste se znovu.');
      return;
    }

    setBusy(true);
    try {
      const upload = await prepareUpload(file);
      const token = await user.getIdToken();
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        'Content-Type': upload.type,
        'X-Store-Id': storeId,
      };
      if (ownerUid) {
        headers['X-Store-Owner'] = ownerUid;
      }

      const response = await fetch('/api/restaurant/import', {
        method: 'POST',
        headers,
        body: upload,
      });
      const data = (await response.json().catch(() => ({}))) as Partial<AiImportResult> & {
        error?: string;
      };
      if (!response.ok) {
        if (data.error) throw new Error(data.error);
        if (response.status === 413)
          throw new Error('Soubor je pro server příliš velký. Zkuste menší obrázek nebo jednu stránku PDF.');
        if (response.status === 504)
          throw new Error('Vypršel čas na zpracování. Zkuste nahrát jednu místnost.');
        throw new Error('Server import nedokončil. Zkuste to za chvíli znovu.');
      }
      if (!Array.isArray(data.rooms) || data.rooms.length === 0) {
        throw new Error('AI nevrátila žádnou místnost. Zkuste čitelnější náčrt.');
      }

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const isImage = upload.type !== 'application/pdf';
      const localUrl = isImage ? URL.createObjectURL(upload) : null;
      setPreviewUrl(localUrl);
      setUseUnderlay(isImage && !data.perspective);

      const editableRooms: EditableRoom[] = data.rooms.map((room) => ({
        id: room.id,
        name: room.name,
        included: true,
        objects: room.objects.map((o) => ({ ...o, included: true })),
      }));

      setProposal({
        rooms: editableRooms,
        notes: data.notes ?? '',
        incomplete: Boolean(data.incomplete),
        fileName: file.name,
        isImage,
        perspective: Boolean(data.perspective),
      });
      setActiveProposalRoomIdx(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Plánek se nepodařilo zpracovat.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void processFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    if (busy) return;
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  };

  const stats = useMemo(() => {
    if (!proposal) return { roomsCount: 0, objectsCount: 0, tablesCount: 0, uncertainCount: 0 };
    const includedRooms = proposal.rooms.filter((r) => r.included);
    let objectsCount = 0;
    let tablesCount = 0;
    let uncertainCount = 0;
    for (const r of includedRooms) {
      for (const o of r.objects) {
        if (!o.included) continue;
        objectsCount += 1;
        if (isTable(o)) tablesCount += 1;
        if (o.uncertain) uncertainCount += 1;
      }
    }
    return { roomsCount: includedRooms.length, objectsCount, tablesCount, uncertainCount };
  }, [proposal]);

  const updateRoom = (roomIdx: number, updater: (r: EditableRoom) => EditableRoom) => {
    setProposal((prev) =>
      prev
        ? {
            ...prev,
            rooms: prev.rooms.map((r, i) => (i === roomIdx ? updater(r) : r)),
          }
        : prev,
    );
  };

  const updateProposedFixture = (
    roomIdx: number,
    objIdx: number,
    patch: Partial<Fixture & { included: boolean }>,
  ) => {
    updateRoom(roomIdx, (r) => ({
      ...r,
      objects: r.objects.map((o, j) => (j === objIdx ? { ...o, ...patch } : o)),
    }));
  };

  const removeProposedFixture = (roomIdx: number, objIdx: number) => {
    updateRoom(roomIdx, (r) => ({
      ...r,
      objects: r.objects.filter((_, j) => j !== objIdx),
    }));
  };

  const handleConfirm = () => {
    if (!proposal || stats.roomsCount === 0 || stats.objectsCount === 0) return;

    const finalRooms: Room[] = proposal.rooms
      .filter((r) => r.included)
      .map((r) => ({
        id: r.id,
        name: r.name.trim() || 'Importovaná místnost',
        objects: r.objects.flatMap(({ included, ...fx }) => (included ? [fx] : [])),
      }))
      .filter((r) => r.objects.length > 0);

    if (!finalRooms.length) return;

    let underlay: UnderlayState | null = null;
    if (proposal.isImage && previewUrl && useUnderlay) {
      handedOffUrlRef.current = true;
      underlay = {
        url: previewUrl,
        fileName: proposal.fileName,
        visible: true,
        opacity: 0.35,
      };
    }

    onConfirmImport({
      rooms: finalRooms,
      mode: applyMode,
      underlay,
    });
  };

  const currentProposalRoom = proposal?.rooms[activeProposalRoomIdx];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Načíst plán s AI"
    >
      <div className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-900">
        {/* Hlavička */}
        <header className="flex items-center justify-between border-b border-gray-200 px-5 py-4 dark:border-gray-700">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-100 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                Načíst plán restaurace s AI
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Stačí půdorys, ruční náčrt nebo fotka sálu zpoza baru.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Zavřít"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-xl text-gray-500 hover:bg-gray-100 disabled:opacity-40 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Obsah */}
        <div className="flex-1 overflow-y-auto p-5">
          {!proposal ? (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
                  dragActive
                    ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/30'
                    : 'border-gray-300 bg-gray-50 dark:border-gray-700 dark:bg-gray-800/50'
                }`}
              >
                {busy ? (
                  <div className="flex flex-col items-center gap-3">
                    <Loader2 className="h-10 w-10 animate-spin text-brand-600" />
                    <div className="text-sm font-semibold text-gray-900 dark:text-white">
                      Rozpoznávám stoly, zdi a místnosti…
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      U složitějších fotek může zpracování trvat až dvě minuty.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-sm dark:bg-gray-800">
                      <Upload className="h-6 w-6 text-brand-600" />
                    </div>
                    <div className="text-sm font-semibold text-gray-900 dark:text-white">
                      Přetáhněte sem fotku, náčrt nebo PDF
                    </div>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      Vyfoťte i vzdálenější stoly a židle. Fotka do 25 MB nebo PDF do 6 MB.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-brand-700">
                        <Upload className="h-4 w-4" />
                        Vybrat soubor
                        <input
                          type="file"
                          accept={`${PHOTO_TYPES},application/pdf`}
                          className="sr-only"
                          onChange={handleFileInput}
                        />
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-800 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700">
                        <Camera className="h-4 w-4" />
                        Vyfotit sál nebo náčrt
                        <input
                          type="file"
                          accept={PHOTO_TYPES}
                          capture="environment"
                          className="sr-only"
                          onChange={handleFileInput}
                        />
                      </label>
                    </div>
                  </>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex items-start gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-300">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="space-y-1">
                  <div className="font-semibold text-gray-900 dark:text-white">
                    Soukromí a kontrola před uložením
                  </div>
                  <p>
                    Podklad odešleme ke zpracování službě Anthropic. Foťte bez hostů a citlivých údajů.
                    Účtárna soubor neukládá. Návrh si před vložením můžete upravit.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Horní lišta návrhu */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/60">
                <div className="flex items-center gap-2.5 text-xs">
                  {proposal.isImage ? (
                    <ImageIcon className="h-4 w-4 text-brand-600" />
                  ) : (
                    <FileText className="h-4 w-4 text-brand-600" />
                  )}
                  <div>
                    <div className="font-semibold text-gray-900 dark:text-white">{proposal.fileName}</div>
                    <div className="text-gray-500 dark:text-gray-400">
                      Rozpoznáno {stats.roomsCount}{' '}
                      {stats.roomsCount === 1
                        ? 'místnost'
                        : stats.roomsCount <= 4
                          ? 'místnosti'
                          : 'místností'}{' '}
                      • {stats.objectsCount} prvků ({stats.tablesCount} stolů/míst)
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={resetProposal}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  Nahrát jiný soubor
                </button>
              </div>

              {proposal.incomplete && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <span className="font-semibold">
                      {proposal.perspective ? 'Odhad z fotky.' : 'Rozpoznání nemusí být úplné.'}
                    </span>{' '}
                    {proposal.notes || 'Zkontrolujte prosím návrh a případně jej dolaďte v editoru.'}
                  </div>
                </div>
              )}

              {!proposal.incomplete && proposal.notes && (
                <p className="rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800/40 dark:text-gray-300">
                  Poznámka AI: {proposal.notes}
                </p>
              )}

              {stats.uncertainCount > 0 && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>
                    Nejistých prvků ke kontrole: <strong>{stats.uncertainCount}</strong>. Zůstanou zvýrazněny
                    i na plátně, dokud je neověříte.
                  </span>
                </div>
              )}

              {/* Výběr místnosti v návrhu */}
              {proposal.rooms.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {proposal.rooms.map((r, idx) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setActiveProposalRoomIdx(idx)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        idx === activeProposalRoomIdx
                          ? 'border-brand-600 bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300'
                          : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
                      }`}
                    >
                      {r.name} ({r.objects.filter((o) => o.included).length})
                    </button>
                  ))}
                </div>
              )}

              {/* Úprava aktivní navržené místnosti */}
              {currentProposalRoom && (
                <div className="space-y-3 rounded-xl border border-gray-200 p-3.5 dark:border-gray-700">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-200">
                      <input
                        type="checkbox"
                        checked={currentProposalRoom.included}
                        onChange={(e) =>
                          updateRoom(activeProposalRoomIdx, (r) => ({
                            ...r,
                            included: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 accent-brand-600"
                      />
                      Zahrnout místnost
                    </label>
                    <input
                      type="text"
                      value={currentProposalRoom.name}
                      maxLength={48}
                      onChange={(e) =>
                        updateRoom(activeProposalRoomIdx, (r) => ({ ...r, name: e.target.value }))
                      }
                      placeholder="Název místnosti"
                      className="min-w-[180px] flex-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                    />
                  </div>

                  <div className={previewUrl ? 'grid gap-3 sm:grid-cols-2' : ''}>
                    {previewUrl && (
                      <ImagePreview
                        unoptimized
                        width={600}
                        height={400}
                        src={previewUrl}
                        alt="Nahraný podklad"
                        className="h-36 w-full rounded-lg bg-gray-100 object-contain dark:bg-gray-800 sm:h-56"
                      />
                    )}
                    <svg
                      viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
                      role="img"
                      aria-label={`Návrh shora – ${currentProposalRoom.name}`}
                      className="h-48 w-full rounded-lg bg-gray-50 dark:bg-gray-800 sm:h-56"
                    >
                      {currentProposalRoom.objects
                        .filter((o) => o.included)
                        .map((o) => (
                          <FixtureSvg
                            key={o.id}
                            fixture={o}
                            selected={false}
                            singleSelected={false}
                            colliding={false}
                            previewMode
                          />
                        ))}
                    </svg>
                  </div>
                  {proposal.perspective && (
                    <p className="text-xs text-gray-600 dark:text-gray-300">
                      Na plánku stojíte dole a díváte se nahoru. Rozestupy jsou odhadnuté z fotky.
                      Zkontrolujte hlavně vzdálené a částečně zakryté stoly.
                    </p>
                  )}

                  {/* Seznam navržených prvků */}
                  <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                    {currentProposalRoom.objects.map((obj, objIdx) => {
                      const table = isTable(obj);
                      return (
                        <div
                          key={obj.id}
                          className={`grid grid-cols-[auto_minmax(0,1fr)_60px_auto] sm:grid-cols-[auto_1fr_130px_68px_auto_auto] items-center gap-2 rounded-lg border px-2.5 py-2 ${
                            obj.uncertain && obj.included
                              ? 'border-amber-300 bg-amber-50/70 dark:border-amber-700 dark:bg-amber-950/30'
                              : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800/50'
                          } ${obj.included ? '' : 'opacity-45'}`}
                        >
                          <input
                            type="checkbox"
                            checked={obj.included}
                            aria-label={`Zahrnout ${obj.name || obj.type}`}
                            onChange={(e) =>
                              updateProposedFixture(activeProposalRoomIdx, objIdx, {
                                included: e.target.checked,
                              })
                            }
                            className="h-4 w-4 accent-brand-600"
                          />
                          <input
                            type="text"
                            value={obj.name}
                            maxLength={40}
                            placeholder="Název"
                            onChange={(e) =>
                              updateProposedFixture(activeProposalRoomIdx, objIdx, {
                                name: e.target.value,
                              })
                            }
                            className={fieldCls}
                          />
                          <select
                            value={obj.type}
                            onChange={(e) => {
                              const nextType = e.target.value as FixtureType;
                              const nextTable = isTable({ ...obj, type: nextType });
                              updateProposedFixture(activeProposalRoomIdx, objIdx, {
                                type: nextType,
                                seats: nextType === 'seat' ? 1 : nextTable ? Math.max(1, obj.seats || 4) : 0,
                              });
                            }}
                            className={`${fieldCls} col-span-2 sm:col-span-1`}
                          >
                            {FIXTURE_PRESETS.map((p) => (
                              <option key={p.type} value={p.type}>
                                {p.label}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={0}
                            max={24}
                            disabled={!table || obj.type === 'seat'}
                            value={table ? obj.seats : 0}
                            title="Počet míst"
                            onChange={(e) =>
                              updateProposedFixture(activeProposalRoomIdx, objIdx, {
                                seats: Math.min(24, Math.max(1, Number(e.target.value) || 1)),
                              })
                            }
                            className={`${fieldCls} col-span-2 text-center disabled:opacity-40 sm:col-span-1`}
                          />
                          <button
                            type="button"
                            title={obj.uncertain ? 'Označit jako ověřené' : 'Označit jako nejisté'}
                            onClick={() =>
                              updateProposedFixture(activeProposalRoomIdx, objIdx, {
                                uncertain: !obj.uncertain,
                              })
                            }
                            className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                              obj.uncertain
                                ? 'bg-amber-500 text-white hover:bg-amber-600'
                                : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300'
                            }`}
                          >
                            {obj.uncertain ? 'Nejisté' : 'OK'}
                          </button>
                          <button
                            type="button"
                            aria-label="Odebrat prvek"
                            onClick={() => removeProposedFixture(activeProposalRoomIdx, objIdx)}
                            className="rounded-md p-1 text-gray-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Způsob vložení + podklad */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                  <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                    Kam návrh vložit
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
                    <input
                      type="radio"
                      name="aiApplyMode"
                      checked={applyMode === 'new-rooms'}
                      onChange={() => setApplyMode('new-rooms')}
                      className="accent-brand-600"
                    />
                    Přidat jako novou místnost (doporučeno)
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
                    <input
                      type="radio"
                      name="aiApplyMode"
                      checked={applyMode === 'merge-room'}
                      onChange={() => setApplyMode('merge-room')}
                      className="accent-brand-600"
                    />
                    Přidat prvky do místnosti „{activeRoomName}“
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
                    <input
                      type="radio"
                      name="aiApplyMode"
                      checked={applyMode === 'replace-room'}
                      onChange={() => setApplyMode('replace-room')}
                      className="accent-brand-600"
                    />
                    <span>
                      Nahradit místnost „{activeRoomName}“
                      {activeRoomHasObjects && (
                        <span className="ml-1 text-red-600 dark:text-red-400">(přepíše stávající)</span>
                      )}
                    </span>
                  </label>
                </div>

                <div className="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                  <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                    Průsvitný podklad v editoru
                  </div>
                  {proposal.isImage && previewUrl ? (
                    <label className="flex cursor-pointer items-start gap-2 text-xs text-gray-700 dark:text-gray-300">
                      <input
                        type="checkbox"
                        checked={useUnderlay}
                        onChange={(e) => setUseUnderlay(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-brand-600"
                      />
                      <span>
                        Zobrazit fotku jako průsvitný skrývatelný podklad pro snadné doladění pozic (jen
                        lokálně v prohlížeči, neukládá se).
                      </span>
                    </label>
                  ) : (
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      U PDF souborů se vloží přímo rozpoznané prvky bez obrázkového podkladu. Všechny prvky
                      můžete libovolně posouvat a upravovat v editoru.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Patička */}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 px-5 py-3.5 dark:border-gray-700">
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {proposal
              ? 'Po potvrzení můžete návrh volně upravovat a teprve potom uložit.'
              : 'Import může spustit jen majitel prodejny.'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              Zavřít
            </button>
            {proposal && (
              <button
                type="button"
                disabled={stats.roomsCount === 0 || stats.objectsCount === 0}
                onClick={handleConfirm}
                className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-40"
              >
                <CheckCircle2 className="h-4 w-4" />
                Potvrdit a vložit ({stats.objectsCount})
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
};
