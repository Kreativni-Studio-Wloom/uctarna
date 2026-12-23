'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Flashlight, FlashlightOff, Keyboard, Minus, Plus, ScanBarcode, CameraOff, Check } from 'lucide-react';
import { useScannerCamera } from './useScannerCamera';
import { scanFeedback } from './feedback';

export type ScanOutcome =
  | { status: 'added'; productId: string; name: string; price: number }
  | { status: 'unknown'; code: string }
  /** Věrnostní karta: výsledek přijde ze serveru */
  | { status: 'card'; message: Promise<{ ok: boolean; title: string; detail?: string }> }
  | { status: 'done' };

export interface ScannerCartLine {
  itemId: string;
  productId: string;
  name: string;
  price: number;
  quantity: number;
}

export interface BarcodeScannerProps {
  /** cart = průběžné skenování do košíku; single = načte jeden kód a zavře se. */
  mode: 'cart' | 'single';
  onClose: () => void;
  onCode: (code: string) => ScanOutcome;
  title?: string;
  lines?: ScannerCartLine[];
  total?: number;
  onChangeQuantity?: (itemId: string, quantity: number) => void;
  /** Číst i QR kódy věrnostních karet */
  cards?: boolean;
  /** Zákazník přiřazený k nákupu */
  customer?: string | null;
}

type Toast = { id: number; kind: 'ok' | 'unknown'; title: string; detail?: string };

const formatKc = (n: number) =>
  `${n.toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} Kč`;

export default function BarcodeScanner({
  mode,
  onClose,
  onCode,
  title,
  lines = [],
  total = 0,
  onChangeQuantity,
  cards = false,
  customer = null,
}: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [flash, setFlash] = useState<'ok' | 'unknown' | null>(null);
  const [lastProductId, setLastProductId] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const toastTimer = useRef<number | null>(null);
  const flashTimer = useRef<number | null>(null);
  const toastId = useRef(0);
  const doneRef = useRef(false);

  const notify = useCallback((kind: Toast['kind'], title: string, detail: string | undefined, ms: number) => {
    scanFeedback(kind);
    setFlash(kind);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 350);
    setToast({ id: ++toastId.current, kind, title, detail });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  const handleCode = useCallback(
    (code: string) => {
      if (doneRef.current) return;
      const outcome = onCode(code);
      if (outcome.status === 'card') {
        void outcome.message.then((m) => notify(m.ok ? 'ok' : 'unknown', m.title, m.detail, 2600));
        return;
      }
      if (outcome.status === 'done') {
        doneRef.current = true;
        scanFeedback('ok');
        onClose();
        return;
      }
      const kind = outcome.status === 'added' ? 'ok' : 'unknown';
      notify(
        kind,
        outcome.status === 'added' ? `+1 ${outcome.name}` : 'Neznámý kód',
        outcome.status === 'added' ? formatKc(outcome.price) : `${outcome.code} – žádný produkt s tímto EAN`,
        outcome.status === 'added' ? 1400 : 2600
      );
      if (outcome.status === 'added') setLastProductId(outcome.productId);
    },
    [onCode, onClose, notify]
  );

  const { status, torchSupported, torchOn, toggleTorch } = useScannerCamera({
    videoRef,
    frameRef,
    onCode: handleCode,
    paused: manualOpen,
    qr: cards,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    };
  }, [onClose]);

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const code = manualCode.trim();
    if (!code) return;
    setManualCode('');
    setManualOpen(false);
    handleCode(code);
  };

  // Naposledy načtený produkt nahoře, ať je hned vidět, co přibylo.
  const orderedLines = lastProductId
    ? [...lines].sort((a, b) => Number(b.productId === lastProductId) - Number(a.productId === lastProductId))
    : lines;
  const itemCount = lines.reduce((s, l) => s + Math.abs(l.quantity), 0);

  const frameColor =
    flash === 'ok' ? 'border-emerald-400' : flash === 'unknown' ? 'border-red-400' : 'border-white';

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="fixed inset-0 z-[80] flex flex-col bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? 'Čtečka čárových kódů'}
    >
      {/* Kamera */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full object-cover"
          playsInline
          muted
          autoPlay
        />

        {/* Rámeček se ztmaveným okolím */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div
            ref={frameRef}
            className="relative w-[82%] max-w-md aspect-[2.1/1] rounded-2xl"
            style={{ boxShadow: '0 0 0 100vmax rgba(0,0,0,0.5)' }}
          >
            {(['top-0 left-0 border-t-4 border-l-4 rounded-tl-2xl',
              'top-0 right-0 border-t-4 border-r-4 rounded-tr-2xl',
              'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-2xl',
              'bottom-0 right-0 border-b-4 border-r-4 rounded-br-2xl'] as const).map((pos) => (
              <span key={pos} className={`absolute h-8 w-8 transition-colors duration-150 ${frameColor} ${pos}`} />
            ))}
            {status === 'running' && !manualOpen && (
              <motion.span
                className="absolute left-4 right-4 h-0.5 rounded-full bg-red-500 shadow-[0_0_12px_2px_rgba(239,68,68,0.7)]"
                initial={{ top: '12%' }}
                animate={{ top: ['12%', '88%', '12%'] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
              />
            )}
            <AnimatePresence>
              {flash && (
                <motion.span
                  key={flash}
                  initial={{ opacity: 0.55 }}
                  animate={{ opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.35 }}
                  className={`absolute inset-0 rounded-2xl ${flash === 'ok' ? 'bg-emerald-400' : 'bg-red-500'}`}
                />
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Horní lišta */}
        <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-6 bg-gradient-to-b from-black/70 to-transparent">
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-md hover:bg-white/25 active:scale-95 transition"
            aria-label="Zavřít čtečku"
          >
            <X className="h-5 w-5" />
          </button>
          <div className="min-w-0 text-center">
            <p className="text-sm font-semibold truncate">{title ?? 'Skenování'}</p>
            <p className="text-[11px] text-white/70">
              {status === 'starting' && 'Spouštím kameru…'}
              {status === 'running' && (mode === 'cart' ? (cards ? 'Namiřte na zboží nebo na kartu zákazníka' : 'Namiřte na čárový kód – můžete skenovat dál') : 'Namiřte na čárový kód')}
            </p>
          </div>
          {torchSupported ? (
            <button
              type="button"
              onClick={toggleTorch}
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md active:scale-95 transition ${
                torchOn ? 'bg-amber-300 text-black' : 'bg-white/15 hover:bg-white/25'
              }`}
              aria-label={torchOn ? 'Vypnout svítilnu' : 'Zapnout svítilnu'}
            >
              {torchOn ? <FlashlightOff className="h-5 w-5" /> : <Flashlight className="h-5 w-5" />}
            </button>
          ) : (
            <span className="h-11 w-11" />
          )}
        </div>

        {/* Stav kamery */}
        {status === 'starting' && (
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/30 border-t-white" />
          </div>
        )}
        {(status === 'denied' || status === 'unavailable' || status === 'error') && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 px-8 text-center">
            <CameraOff className="h-10 w-10 text-white/80" />
            <p className="text-base font-semibold">
              {status === 'denied' ? 'Přístup ke kameře je zakázaný' : 'Kameru se nepodařilo spustit'}
            </p>
            <p className="text-sm text-white/70">
              {status === 'denied'
                ? 'Povolte kameru pro tuto stránku v nastavení prohlížeče. Kód můžete zatím zadat ručně.'
                : 'Zařízení nemá dostupnou kameru, nebo ji používá jiná aplikace. Kód můžete zadat ručně.'}
            </p>
            <button
              type="button"
              onClick={() => setManualOpen(true)}
              className="mt-1 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-gray-900"
            >
              Zadat kód ručně
            </button>
          </div>
        )}

        {/* Oznámení o načtení */}
        <div className="pointer-events-none absolute inset-x-0 bottom-10 flex justify-center px-4">
          <AnimatePresence mode="popLayout">
            {toast && (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, y: 8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                transition={{ type: 'spring', stiffness: 500, damping: 32 }}
                className={`flex max-w-sm items-center gap-3 rounded-2xl px-4 py-3 shadow-2xl backdrop-blur-md ${
                  toast.kind === 'ok' ? 'bg-emerald-500/95' : 'bg-red-600/95'
                }`}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/20">
                  {toast.kind === 'ok' ? <Check className="h-5 w-5" /> : <X className="h-5 w-5" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{toast.title}</p>
                  {toast.detail && <p className="truncate text-xs text-white/85">{toast.detail}</p>}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Spodní panel */}
      <div className="relative z-10 -mt-4 w-full sm:mx-auto sm:max-w-lg rounded-t-3xl bg-white text-gray-900 shadow-[0_-8px_30px_rgba(0,0,0,0.35)] dark:bg-gray-900 dark:text-gray-100 pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-gray-300 dark:bg-gray-700" />

        {manualOpen && (
          <form onSubmit={submitManual} className="flex gap-2 px-4 pt-3">
            <input
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              inputMode="numeric"
              autoFocus
              placeholder="EAN nebo kód"
              className="min-w-0 flex-1 rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-base text-gray-900 focus:border-transparent focus:ring-2 focus:ring-brand-500 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
            />
            <button type="submit" className="rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
              Přidat
            </button>
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              className="rounded-xl px-3 text-sm text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              Zrušit
            </button>
          </form>
        )}

        {mode === 'cart' && (
          <>
            <div className="flex items-baseline justify-between px-4 pt-3">
              <p className="text-sm font-semibold">
                V košíku <span className="text-gray-500 dark:text-gray-400">({itemCount})</span>
                {customer && <span className="ml-2 font-medium text-brand-700 dark:text-brand-300">{customer}</span>}
              </p>
              <p className="text-base font-bold">{formatKc(total)}</p>
            </div>
            <div className="max-h-[32vh] overflow-y-auto overscroll-contain px-3 py-2">
              {orderedLines.length === 0 ? (
                <div className="flex items-center gap-3 rounded-2xl border border-dashed border-gray-300 px-4 py-5 text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400">
                  <ScanBarcode className="h-6 w-6 shrink-0" />
                  Naskenované zboží se objeví tady a rovnou v košíku.
                </div>
              ) : (
                <ul className="space-y-1.5">
                  <AnimatePresence initial={false}>
                    {orderedLines.map((line) => {
                      const isLast = line.productId === lastProductId;
                      return (
                        <motion.li
                          key={line.itemId}
                          layout
                          initial={{ opacity: 0, y: -6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.18 }}
                          className={`flex items-center gap-3 rounded-2xl px-3 py-2 transition-colors ${
                            isLast ? 'bg-brand-50 ring-1 ring-brand-200 dark:bg-brand-900/20 dark:ring-brand-800' : 'bg-gray-50 dark:bg-gray-800/70'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{line.name}</p>
                            <p className={`text-xs ${line.quantity < 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}>
                              {formatKc(line.price * line.quantity)}
                            </p>
                          </div>
                          {onChangeQuantity && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onChangeQuantity(line.itemId, line.quantity - 1)}
                                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-gray-700 shadow-sm ring-1 ring-gray-200 active:scale-95 dark:bg-gray-700 dark:text-gray-100 dark:ring-gray-600"
                                aria-label={`Ubrat ${line.name}`}
                              >
                                <Minus className="h-4 w-4" />
                              </button>
                              <motion.span
                                key={line.quantity}
                                initial={{ scale: 1.35 }}
                                animate={{ scale: 1 }}
                                className="w-8 text-center text-sm font-semibold tabular-nums"
                              >
                                {line.quantity}
                              </motion.span>
                              <button
                                type="button"
                                onClick={() => onChangeQuantity(line.itemId, line.quantity + 1)}
                                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-gray-700 shadow-sm ring-1 ring-gray-200 active:scale-95 dark:bg-gray-700 dark:text-gray-100 dark:ring-gray-600"
                                aria-label={`Přidat ${line.name}`}
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </motion.li>
                      );
                    })}
                  </AnimatePresence>
                </ul>
              )}
            </div>
          </>
        )}

        <div className="flex gap-2 px-4 pb-4 pt-2">
          {!manualOpen && (
            <button
              type="button"
              onClick={() => setManualOpen(true)}
              className="flex items-center justify-center gap-2 rounded-xl border border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              <Keyboard className="h-4 w-4" />
              Ručně
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl bg-gradient-to-r from-brand-500 to-brand-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:from-brand-600 hover:to-brand-800 active:scale-[0.99]"
          >
            {mode === 'cart' ? 'Hotovo' : 'Zavřít'}
          </button>
        </div>
      </div>
    </motion.div>
  );
}
