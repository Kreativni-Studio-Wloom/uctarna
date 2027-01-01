/**
 * Lehký náhled prodejny (název, typ, barva) předaný z dashboardu na stránku prodejny.
 * Díky tomu hlavička při otevření prodejny ukáže správný název a barvu hned,
 * ještě než dorazí dokument z Firestore. Drží se jen v paměti a v sessionStorage.
 */
import { resolveBrandColor, type ColorSchemeId } from '@/lib/colorScheme';
import type { StoreType } from '@/types';

export interface StorePreview {
  name: string;
  type?: StoreType;
  /** Už vyhodnocená barva (včetně legacy colorScheme). */
  brandHue: number;
  brandShade: number;
}

const KEY = 'uctarna_store_preview_';
const memory = new Map<string, StorePreview>();

export function rememberStorePreview(
  id: string,
  store: { name: string; type?: StoreType; brandHue?: number; brandShade?: number; colorScheme?: ColorSchemeId | null }
): void {
  const brand = resolveBrandColor(store);
  const preview: StorePreview = { name: store.name, type: store.type, brandHue: brand.hue, brandShade: brand.shade };
  memory.set(id, preview);
  try {
    sessionStorage.setItem(KEY + id, JSON.stringify(preview));
  } catch {
    // sessionStorage nemusí být dostupné (privátní režim) – stačí paměť
  }
}

export function getStorePreview(id: string): StorePreview | null {
  const cached = memory.get(id);
  if (cached) return cached;
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(KEY + id);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StorePreview;
    if (typeof parsed?.name !== 'string') return null;
    memory.set(id, parsed);
    return parsed;
  } catch {
    return null;
  }
}
