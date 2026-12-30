export const PERMISSION_KEYS = [
  'posSell',
  'posDiscount',
  'posRefund',
  'dispatchManage',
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
  group: 'pos' | 'catalog' | 'reports' | 'admin';
  label: string;
  description: string;
}

export const PERMISSION_GROUPS: { id: PermissionMeta['group']; label: string }[] = [
  { id: 'pos', label: 'Pokladna a výdej' },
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

export function clonePresetPermissions(preset: AssignablePreset): StorePermissions {
  return { ...PRESET_PERMISSIONS[preset] };
}

export function normalizePermissions(raw: unknown): StorePermissions {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = { ...ALL_PERMISSIONS_FALSE };
  for (const key of PERMISSION_KEYS) {
    out[key] = input[key] === true;
  }
  return out;
}

export type StoreType = 'prodejna' | 'bistro';

export function visiblePermissionMeta(storeType?: StoreType): PermissionMeta[] {
  if (storeType === 'prodejna') {
    return PERMISSION_META.filter((m) => m.key !== 'dispatchManage');
  }
  return PERMISSION_META;
}

export function togglePermission(
  permissions: StorePermissions,
  key: StorePermissionKey,
  value: boolean
): StorePermissions {
  const next: StorePermissions = { ...permissions, [key]: value };
  if (key === 'posDiscount' && value) next.posSell = true;
  if (key === 'posSell' && !value) next.posDiscount = false;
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
}): { preset: EmployeePreset; permissions: StorePermissions } {
  if (input.permissions && typeof input.permissions === 'object') {
    const permissions = normalizePermissions(input.permissions);
    return { preset: detectPreset(permissions), permissions };
  }
  if (isAssignablePreset(input.preset)) {
    return { preset: input.preset, permissions: clonePresetPermissions(input.preset) };
  }
  return { preset: 'employee', permissions: clonePresetPermissions('employee') };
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
  opts: { isOwner: boolean; permissions: StorePermissions; storeType?: 'prodejna' | 'bistro'; hasLoyalty?: boolean }
): boolean {
  if (view === 'dispatch' && opts.storeType !== 'bistro') return false;
  if (opts.isOwner) return true;
  const p = opts.permissions;
  switch (view) {
    case 'pos':
      return p.posSell;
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
      return p.settingsManage;
  }
}

export function defaultViewForAccess(opts: {
  isOwner: boolean;
  permissions: StorePermissions;
  storeType?: 'prodejna' | 'bistro';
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
