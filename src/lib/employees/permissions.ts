import type { StoreType } from '@/types';

export type { StoreType };

export const STORE_TYPE_VALUES = ['prodejna', 'bistro', 'restaurant'] as const;

export const STORE_TYPE_LABELS: Record<StoreType, string> = {
  prodejna: 'Prodejna',
  bistro: 'Bistro',
  restaurant: 'Restaurace',
};

export function isStoreType(value: unknown): value is StoreType {
  return typeof value === 'string' && (STORE_TYPE_VALUES as readonly string[]).includes(value);
}

export function normalizeStoreType(value: unknown): StoreType {
  return isStoreType(value) ? value : 'prodejna';
}

export const RESTAURANT_PERMISSION_KEYS = [
  'restaurantMap',
  'restaurantServe',
  'restaurantOthers',
  'restaurantMove',
  'restaurantVoid',
  'restaurantPay',
  'restaurantKitchen',
  'restaurantBar',
  'restaurantQr',
  'restaurantSettings',
] as const;

export type RestaurantPermissionKey = (typeof RESTAURANT_PERMISSION_KEYS)[number];

export function isRestaurantPermissionKey(key: unknown): key is RestaurantPermissionKey {
  return typeof key === 'string' && (RESTAURANT_PERMISSION_KEYS as readonly string[]).includes(key);
}

const RESTAURANT_MAP_DEPENDENT_KEYS: readonly RestaurantPermissionKey[] = [
  'restaurantServe',
  'restaurantOthers',
  'restaurantMove',
  'restaurantVoid',
  'restaurantPay',
  'restaurantQr',
];

export const PERMISSION_KEYS = [
  'posSell',
  'posDiscount',
  'posRefund',
  'dispatchManage',
  'restaurantMap',
  'restaurantServe',
  'restaurantOthers',
  'restaurantMove',
  'restaurantVoid',
  'restaurantPay',
  'restaurantKitchen',
  'restaurantBar',
  'restaurantQr',
  'restaurantSettings',
  'receiptsView',
  'catalogView',
  'catalogManage',
  'catalogDelete',
  'reportsView',
  'reportsClose',
  'reportsProfit',
  'aiUse',
  'loyaltyManage',
  'settingsManage',
] as const;

export type StorePermissionKey = (typeof PERMISSION_KEYS)[number];
export type StorePermissions = Record<StorePermissionKey, boolean>;
export type AssignablePreset = 'employee' | 'temp' | 'manager' | 'accountant';
export type EmployeePreset = AssignablePreset | 'custom';
export type StoreRole = EmployeePreset | 'owner';

export const ASSIGNABLE_PRESETS = [
  'employee',
  'temp',
  'manager',
  'accountant',
] as const;

export const ALL_PERMISSIONS_FALSE: StorePermissions = {
  posSell: false,
  posDiscount: false,
  posRefund: false,
  dispatchManage: false,
  restaurantMap: false,
  restaurantServe: false,
  restaurantOthers: false,
  restaurantMove: false,
  restaurantVoid: false,
  restaurantPay: false,
  restaurantKitchen: false,
  restaurantBar: false,
  restaurantQr: false,
  restaurantSettings: false,
  receiptsView: false,
  catalogView: false,
  catalogManage: false,
  catalogDelete: false,
  reportsView: false,
  reportsClose: false,
  reportsProfit: false,
  aiUse: false,
  loyaltyManage: false,
  settingsManage: false,
};

export const ALL_PERMISSIONS_TRUE: StorePermissions = {
  posSell: true,
  posDiscount: true,
  posRefund: true,
  dispatchManage: true,
  restaurantMap: true,
  restaurantServe: true,
  restaurantOthers: true,
  restaurantMove: true,
  restaurantVoid: true,
  restaurantPay: true,
  restaurantKitchen: true,
  restaurantBar: true,
  restaurantQr: true,
  restaurantSettings: true,
  receiptsView: true,
  catalogView: true,
  catalogManage: true,
  catalogDelete: true,
  reportsView: true,
  reportsClose: true,
  reportsProfit: true,
  aiUse: true,
  loyaltyManage: true,
  settingsManage: true,
};

export const PRESET_PERMISSIONS: Record<AssignablePreset, StorePermissions> = {
  employee: {
    posSell: true,
    posDiscount: true,
    posRefund: false,
    dispatchManage: true,
    restaurantMap: true,
    restaurantServe: true,
    restaurantOthers: true,
    restaurantMove: true,
    restaurantVoid: false,
    restaurantPay: true,
    restaurantKitchen: true,
    restaurantBar: true,
    restaurantQr: true,
    restaurantSettings: false,
    receiptsView: true,
    catalogView: true,
    catalogManage: false,
    catalogDelete: false,
    reportsView: false,
    reportsClose: false,
    reportsProfit: false,
    aiUse: false,
    loyaltyManage: false,
    settingsManage: false,
  },
  temp: {
    posSell: true,
    posDiscount: false,
    posRefund: false,
    dispatchManage: true,
    restaurantMap: true,
    restaurantServe: true,
    restaurantOthers: false,
    restaurantMove: false,
    restaurantVoid: false,
    restaurantPay: true,
    restaurantKitchen: true,
    restaurantBar: true,
    restaurantQr: false,
    restaurantSettings: false,
    receiptsView: false,
    catalogView: true,
    catalogManage: false,
    catalogDelete: false,
    reportsView: false,
    reportsClose: false,
    reportsProfit: false,
    aiUse: false,
    loyaltyManage: false,
    settingsManage: false,
  },
  manager: {
    posSell: true,
    posDiscount: true,
    posRefund: true,
    dispatchManage: true,
    restaurantMap: true,
    restaurantServe: true,
    restaurantOthers: true,
    restaurantMove: true,
    restaurantVoid: true,
    restaurantPay: true,
    restaurantKitchen: true,
    restaurantBar: true,
    restaurantQr: true,
    restaurantSettings: true,
    receiptsView: true,
    catalogView: true,
    catalogManage: true,
    catalogDelete: true,
    reportsView: true,
    reportsClose: true,
    reportsProfit: true,
    aiUse: true,
    loyaltyManage: true,
    settingsManage: true,
  },
  accountant: {
    posSell: false,
    posDiscount: false,
    posRefund: false,
    dispatchManage: false,
    restaurantMap: false,
    restaurantServe: false,
    restaurantOthers: false,
    restaurantMove: false,
    restaurantVoid: false,
    restaurantPay: false,
    restaurantKitchen: false,
    restaurantBar: false,
    restaurantQr: false,
    restaurantSettings: false,
    receiptsView: true,
    catalogView: true,
    catalogManage: false,
    catalogDelete: false,
    reportsView: true,
    reportsClose: true,
    reportsProfit: true,
    aiUse: false,
    loyaltyManage: false,
    settingsManage: false,
  },
};

export interface PresetMeta {
  id: AssignablePreset;
  label: string;
  shortDescription: string;
}

export const PRESET_META: Record<AssignablePreset, PresetMeta> = {
  employee: {
    id: 'employee',
    label: 'Zaměstnanec',
    shortDescription: 'Pokladna, slevy, výdej, doklady a náhled katalogu. Bez vratek, uzávěrek a zisku.',
  },
  temp: {
    id: 'temp',
    label: 'Brigádník',
    shortDescription: 'Základní markování na pokladně a výdej. Bez slev, vratek, historie dokladů a uzávěrek.',
  },
  manager: {
    id: 'manager',
    label: 'Vedoucí',
    shortDescription: 'Plný provoz prodejny včetně katalogu, vratek, uzávěrek, zisku, věrnosti a nastavení. Bez správy týmu.',
  },
  accountant: {
    id: 'accountant',
    label: 'Účetní',
    shortDescription: 'Jen čtení dokladů, uzávěrek, nákladů a zisku včetně exportu. Bez pokladny a úprav.',
  },
};

const RESTAURANT_PRESET_DESCRIPTIONS: Record<AssignablePreset, string> = {
  employee:
    'Obsluha a účtování stolů, přesuny, kuchyně, bar, QR objednávky, pokladna, slevy a doklady. Bez storen, nastavení a zisku.',
  temp:
    'Základní obsluha a účtování vlastních stolů, kuchyně, bar a pokladna. Bez cizích stolů, slev, storen a historie.',
  manager:
    'Plný provoz restaurace včetně storen, nastavení plánku, katalogu, uzávěrek, zisku a věrnosti. Bez správy týmu.',
  accountant:
    'Jen čtení dokladů, uzávěrek, nákladů a zisku včetně exportu. Bez obsluhy stolů, pokladny a úprav.',
};

export function presetDescription(preset: AssignablePreset, storeType?: StoreType): string {
  if (storeType === 'restaurant') return RESTAURANT_PRESET_DESCRIPTIONS[preset];
  return PRESET_META[preset].shortDescription;
}

export const ROLE_LABELS: Record<StoreRole, string> = {
  owner: 'Majitel',
  employee: 'Zaměstnanec',
  temp: 'Brigádník',
  manager: 'Vedoucí',
  accountant: 'Účetní',
  custom: 'Vlastní oprávnění',
};

export interface PermissionMeta {
  key: StorePermissionKey;
  group: 'pos' | 'restaurant' | 'catalog' | 'reports' | 'admin';
  label: string;
  description: string;
}

export const PERMISSION_GROUPS: { id: PermissionMeta['group']; label: string }[] = [
  { id: 'pos', label: 'Pokladna a výdej' },
  { id: 'restaurant', label: 'Restaurace' },
  { id: 'catalog', label: 'Doklady a katalog' },
  { id: 'reports', label: 'Uzávěrky a zisk' },
  { id: 'admin', label: 'AI, věrnost a nastavení' },
];

export const PERMISSION_META: PermissionMeta[] = [
  {
    key: 'posSell',
    group: 'pos',
    label: 'Pokladna a prodej',
    description: 'Markování, košík, odložené nákupy, platby a věrnostní karta na pokladně.',
  },
  {
    key: 'posDiscount',
    group: 'pos',
    label: 'Poskytování slev',
    description: 'Zadávání ručních slev na nákup v pokladně.',
  },
  {
    key: 'posRefund',
    group: 'pos',
    label: 'Vratky, storna a mazání dokladů',
    description: 'Vystavování vratek v pokladně, storno EET dokladů a mazání dokladů.',
  },
  {
    key: 'dispatchManage',
    group: 'pos',
    label: 'Výdej objednávek',
    description: 'Odbavování objednávek v bistru (Připraveno / Vydáno).',
  },
  {
    key: 'restaurantMap',
    group: 'restaurant',
    label: 'Mapa stolů',
    description: 'Zobrazení plánku stolů, zón a přehledu otevřených účtů.',
  },
  {
    key: 'restaurantServe',
    group: 'restaurant',
    label: 'Obsluha a objednávky',
    description: 'Otevírání stolů, přidávání položek a odesílání objednávek do kuchyně a na bar.',
  },
  {
    key: 'restaurantOthers',
    group: 'restaurant',
    label: 'Přístup k cizím stolům',
    description: 'Úprava, doplňování a odbavování stolů otevřených jinou obsluhou.',
  },
  {
    key: 'restaurantMove',
    group: 'restaurant',
    label: 'Přesun a rozdělení stolů',
    description: 'Přesouvání účtů mezi stoly, spojování a dělení objednávek.',
  },
  {
    key: 'restaurantVoid',
    group: 'restaurant',
    label: 'Storno odeslaných položek',
    description: 'Rušení položek už odeslaných k přípravě v kuchyni nebo na baru.',
  },
  {
    key: 'restaurantPay',
    group: 'restaurant',
    label: 'Účtování a placení stolů',
    description: 'Uzavírání stolů, rozdělení účtu a přijímání plateb za stoly.',
  },
  {
    key: 'restaurantKitchen',
    group: 'restaurant',
    label: 'Kuchyňský displej',
    description: 'Příjem a odbavování objednávek na kuchyňském displeji (KDS).',
  },
  {
    key: 'restaurantBar',
    group: 'restaurant',
    label: 'Barový displej',
    description: 'Příjem a odbavování nápojových objednávek na barovém displeji.',
  },
  {
    key: 'restaurantQr',
    group: 'restaurant',
    label: 'QR objednávky ze stolů',
    description: 'Správa a potvrzování objednávek z QR menu u stolů.',
  },
  {
    key: 'restaurantSettings',
    group: 'restaurant',
    label: 'Nastavení restaurace',
    description: 'Úprava plánku stolů, zón, přípravných stanic a nastavení restaurace.',
  },
  {
    key: 'receiptsView',
    group: 'catalog',
    label: 'Zobrazení dokladů',
    description: 'Prohlížení historie dokladů, tisk a stahování PDF účtenek.',
  },
  {
    key: 'catalogView',
    group: 'catalog',
    label: 'Prohlížení katalogu',
    description: 'Náhled produktů, cen a doplňků bez možnosti úprav.',
  },
  {
    key: 'catalogManage',
    group: 'catalog',
    label: 'Správa katalogu',
    description: 'Přidávání, úprava a import produktů, doplňků a připnutých položek.',
  },
  { key: 'catalogDelete', group: 'catalog', label: 'Mazání produktů', description: 'Odstranění položek z katalogu prodejny.' },
  {
    key: 'reportsView',
    group: 'reports',
    label: 'Uzávěrky a tržby',
    description: 'Prohlížení tržeb a dosavadních uzávěrek.',
  },
  { key: 'reportsClose', group: 'reports', label: 'Vytváření a odesílání uzávěrek', description: 'Vygenerování a odeslání uzávěrky e-mailem.' },
  {
    key: 'reportsProfit',
    group: 'reports',
    label: 'Zobrazení zisku a nákladů',
    description: 'Viditelnost nákupních cen, marží a zisku v uzávěrkách, katalogu a AI.',
  },
  {
    key: 'aiUse',
    group: 'admin',
    label: 'AI asistent',
    description: 'Používání AI chatu (nástroje vždy respektují ostatní udělená oprávnění).',
  },
  {
    key: 'loyaltyManage',
    group: 'admin',
    label: 'Správa věrnostních karet',
    description: 'Úprava pravidel, vzhledu, zákazníků a zpráv věrnostního programu.',
  },
  {
    key: 'settingsManage',
    group: 'admin',
    label: 'Nastavení prodejny',
    description: 'Úprava údajů prodejny, plateb, tisku, testovacího režimu a EET.',
  },
];

export function isAssignablePreset(value: unknown): value is AssignablePreset {
  return typeof value === 'string' && (ASSIGNABLE_PRESETS as readonly string[]).includes(value);
}

export function isEmployeePreset(value: unknown): value is EmployeePreset {
  return value === 'custom' || isAssignablePreset(value);
}

export function isPermissionApplicableToStoreType(
  key: StorePermissionKey,
  storeType?: StoreType
): boolean {
  if (!storeType) return true;
  if (key === 'dispatchManage') return storeType === 'bistro';
  if (isRestaurantPermissionKey(key)) return storeType === 'restaurant';
  return true;
}

export function sanitizePermissionsForStoreType(
  perms: StorePermissions,
  storeType?: StoreType
): StorePermissions {
  const out = { ...perms };
  if (!storeType) return out;
  for (const key of PERMISSION_KEYS) {
    if (!isPermissionApplicableToStoreType(key, storeType)) {
      out[key] = false;
    }
  }
  return out;
}

export function clonePresetPermissions(preset: AssignablePreset, storeType?: StoreType): StorePermissions {
  return sanitizePermissionsForStoreType({ ...PRESET_PERMISSIONS[preset] }, storeType);
}

export function normalizePermissions(raw: unknown): StorePermissions {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = { ...ALL_PERMISSIONS_FALSE };
  for (const key of PERMISSION_KEYS) {
    out[key] = input[key] === true;
  }
  return out;
}

export function visiblePermissionMeta(storeType?: StoreType): PermissionMeta[] {
  if (!storeType) return PERMISSION_META;
  return PERMISSION_META.filter((m) => isPermissionApplicableToStoreType(m.key, storeType));
}

export function togglePermission(
  permissions: StorePermissions,
  key: StorePermissionKey,
  value: boolean
): StorePermissions {
  const next: StorePermissions = { ...permissions, [key]: value };
  if (key === 'posDiscount' && value) next.posSell = true;
  if (key === 'posSell' && !value) next.posDiscount = false;
  if (value && (RESTAURANT_MAP_DEPENDENT_KEYS as readonly string[]).includes(key)) {
    next.restaurantMap = true;
  }
  if (key === 'restaurantMap' && !value) {
    for (const dep of RESTAURANT_MAP_DEPENDENT_KEYS) {
      next[dep] = false;
    }
  }
  if (key === 'catalogManage' && value) next.catalogView = true;
  if (key === 'catalogDelete' && value) {
    next.catalogManage = true;
    next.catalogView = true;
  }
  if (key === 'catalogManage' && !value) next.catalogDelete = false;
  if (key === 'catalogView' && !value) {
    next.catalogManage = false;
    next.catalogDelete = false;
  }
  if (key === 'reportsClose' && value) next.reportsView = true;
  if (key === 'reportsView' && !value) next.reportsClose = false;
  return next;
}

export function hasAnyPermission(
  perms: StorePermissions,
  opts?: { storeType?: StoreType }
): boolean {
  return visiblePermissionMeta(opts?.storeType).some((m) => perms[m.key] === true);
}

export function permissionsEqual(
  a: StorePermissions,
  b: StorePermissions,
  opts?: { storeType?: StoreType }
): boolean {
  return visiblePermissionMeta(opts?.storeType).every((m) => a[m.key] === b[m.key]);
}

export function detectPreset(
  perms: StorePermissions,
  opts?: { storeType?: StoreType }
): EmployeePreset {
  for (const preset of ASSIGNABLE_PRESETS) {
    if (permissionsEqual(perms, PRESET_PERMISSIONS[preset], opts)) return preset;
  }
  return 'custom';
}

export function resolvePresetAndPermissions(input: {
  preset?: unknown;
  permissions?: unknown;
  storeType?: StoreType;
}): { preset: EmployeePreset; permissions: StorePermissions } {
  if (input.permissions && typeof input.permissions === 'object') {
    const permissions = sanitizePermissionsForStoreType(normalizePermissions(input.permissions), input.storeType);
    return { preset: detectPreset(permissions, { storeType: input.storeType }), permissions };
  }
  if (isAssignablePreset(input.preset)) {
    return { preset: input.preset, permissions: clonePresetPermissions(input.preset, input.storeType) };
  }
  return { preset: 'employee', permissions: clonePresetPermissions('employee', input.storeType) };
}

export type StoreViewId =
  | 'pos'
  | 'receipts'
  | 'dispatch'
  | 'katalog'
  | 'aichat'
  | 'reports'
  | 'vernost'
  | 'settings';

export function canAccessStoreView(
  view: StoreViewId,
  opts: { isOwner: boolean; permissions: StorePermissions; storeType?: StoreType; hasLoyalty?: boolean }
): boolean {
  if (view === 'dispatch' && opts.storeType !== 'bistro') return false;
  if (opts.isOwner) return true;
  const p = opts.permissions;
  switch (view) {
    case 'pos':
      return p.posSell || (opts.storeType === 'restaurant' && (p.restaurantMap || p.restaurantServe || p.restaurantKitchen || p.restaurantBar));
    case 'receipts':
      return p.receiptsView;
    case 'dispatch':
      return p.dispatchManage;
    case 'katalog':
      return p.catalogView || p.catalogManage;
    case 'aichat':
      return p.aiUse;
    case 'reports':
      return p.reportsView;
    case 'vernost':
      return p.loyaltyManage;
    case 'settings':
      return p.settingsManage || (opts.storeType === 'restaurant' && (p.restaurantSettings || p.restaurantQr));
  }
}

export function defaultViewForAccess(opts: {
  isOwner: boolean;
  permissions: StorePermissions;
  storeType?: StoreType;
  hasLoyalty?: boolean;
}): StoreViewId {
  if (opts.isOwner) return 'pos';
  const order: StoreViewId[] = ['pos', 'dispatch', 'reports', 'receipts', 'katalog', 'aichat', 'vernost', 'settings'];
  for (const view of order) {
    if (view === 'vernost' && !opts.hasLoyalty) continue;
    if (canAccessStoreView(view, opts)) return view;
  }
  return 'pos';
}

export function enabledPermissionLabels(
  perms: StorePermissions,
  opts?: { storeType?: StoreType }
): string[] {
  return visiblePermissionMeta(opts?.storeType)
    .filter((m) => perms[m.key])
    .map((m) => m.label);
}
