import type { BomCategory, Currency, KeyboardProject } from '@keyforge/core-model';
import { getPlatformBridge, type SecretStore } from '@keyforge/platform';
import type { PriceFreshness, StockStatus, SupplierApiCredentials } from '@keyforge/pricing-engine';

export type BomInspectorTabId = 'sourcing' | 'apikeys' | 'export';

export type ChecklistStatus = 'to-buy' | 'ordered' | 'received';

export type BomChecklistMap = Record<string, ChecklistStatus>;

export const CHECKLIST_STORAGE_PREFIX = 'keyforge:bom-checklist:';

export const BOM_INSPECTOR_TABS: readonly { id: BomInspectorTabId; label: string }[] = [
  { id: 'sourcing', label: 'Sourcing' },
  { id: 'apikeys', label: 'API Keys' },
  { id: 'export', label: 'Export & Add' },
];

export const BOM_CATEGORY_LABELS: Record<BomCategory, string> = {
  controller: 'Microcontroller & Sockets',
  switches: 'Switches & Hotswap Sockets',
  diodes: 'Matrix Diodes',
  stabilizers: 'Stabilizers',
  keycaps: 'Keycaps',
  peripherals: 'Peripherals & RGB',
  power: 'Power, Battery & Charging',
  sbc: 'Integrated SBC & Cyberdeck',
  pcb: 'PCB Fabrication',
  plate: 'Switch Plate & Acoustic Foam',
  case: 'Case & Enclosure',
  fasteners: 'Fasteners & Hardware',
  other: 'Passives & Miscellaneous',
};

export const BOM_CATEGORY_OPTIONS: readonly { value: BomCategory | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'controller', label: 'MCU' },
  { value: 'switches', label: 'Switches' },
  { value: 'diodes', label: 'Diodes' },
  { value: 'stabilizers', label: 'Stabs' },
  { value: 'keycaps', label: 'Keycaps' },
  { value: 'peripherals', label: 'Periph.' },
  { value: 'power', label: 'Power' },
  { value: 'sbc', label: 'SBC' },
  { value: 'pcb', label: 'PCB' },
  { value: 'plate', label: 'Plate' },
  { value: 'case', label: 'Case' },
  { value: 'fasteners', label: 'Hardware' },
  { value: 'other', label: 'Other' },
];

export const SPARE_MARGIN_PRESETS: readonly number[] = [0, 5, 10, 15, 20];
export const PCB_QTY_PRESETS: readonly number[] = [5, 10, 20];

export const SECRET_KEY_MAP: Readonly<Record<keyof SupplierApiCredentials, string>> = {
  mouserApiKey: 'pricing:mouser_api_key',
  digikeyClientId: 'pricing:digikey_client_id',
  digikeyClientSecret: 'pricing:digikey_client_secret',
  tmeToken: 'pricing:tme_token',
  tmeSecret: 'pricing:tme_secret',
  nexarClientId: 'pricing:nexar_client_id',
  nexarClientSecret: 'pricing:nexar_client_secret',
};

export function toPlainProjectForBom(project: KeyboardProject): KeyboardProject {
  const plainKeyMap: KeyboardProject['hardware']['matrix']['keyMap'] = {};
  for (const [id, coord] of Object.entries(project.hardware.matrix.keyMap)) {
    plainKeyMap[id] =
      coord.duplexHalf !== undefined
        ? { row: coord.row, col: coord.col, duplexHalf: coord.duplexHalf }
        : { row: coord.row, col: coord.col };
  }

  const plainOverrides: KeyboardProject['pcb']['placementOverrides'] = {};
  for (const [ref, ov] of Object.entries(project.pcb.placementOverrides ?? {})) {
    plainOverrides[ref] = {
      dxMm: ov.dxMm,
      dyMm: ov.dyMm,
      ...(ov.rotationDeg !== undefined ? { rotationDeg: ov.rotationDeg } : {}),
      ...(ov.side !== undefined ? { side: ov.side } : {}),
    };
  }

  return {
    ...project,
    layout: {
      meta: {
        ...project.layout.meta,
        background: project.layout.meta.background ? { ...project.layout.meta.background } : null,
      },
      keys: project.layout.keys.map((k) => ({
        ...k,
        labels: [...k.labels],
        textColor: [...k.textColor],
        textSize: [...k.textSize],
        matrix: k.matrix
          ? k.matrix.duplexHalf !== undefined
            ? { row: k.matrix.row, col: k.matrix.col, duplexHalf: k.matrix.duplexHalf }
            : { row: k.matrix.row, col: k.matrix.col }
          : null,
      })),
    },
    hardware: {
      ...project.hardware,
      power: {
        ...project.hardware.power,
        ...(project.hardware.power.batteryDimensionsMm
          ? { batteryDimensionsMm: { ...project.hardware.power.batteryDimensionsMm } }
          : {}),
      },
      peripherals: {
        ...project.hardware.peripherals,
        encoders: project.hardware.peripherals.encoders.map((enc) => ({ ...enc })),
        display: project.hardware.peripherals.display
          ? { ...project.hardware.peripherals.display }
          : null,
        trackpad: project.hardware.peripherals.trackpad
          ? { ...project.hardware.peripherals.trackpad }
          : null,
        trackball: project.hardware.peripherals.trackball
          ? { ...project.hardware.peripherals.trackball }
          : null,
      },
      sbc: {
        ...project.hardware.sbc,
        ...(project.hardware.sbc.customDimensions
          ? {
              customDimensions: {
                ...project.hardware.sbc.customDimensions,
                mountingHoleSpacingMm: {
                  ...project.hardware.sbc.customDimensions.mountingHoleSpacingMm,
                },
                ports: project.hardware.sbc.customDimensions.ports.map((p) => ({ ...p })),
              },
            }
          : {}),
      },
      matrix: {
        ...project.hardware.matrix,
        rowPins: [...project.hardware.matrix.rowPins],
        colPins: [...project.hardware.matrix.colPins],
        keyMap: plainKeyMap,
      },
    },
    plate: { ...project.plate },
    pcb: {
      ...project.pcb,
      routingRules: { ...project.pcb.routingRules },
      placementOverrides: plainOverrides,
    },
    case: { ...project.case },
    bomOverrides: project.bomOverrides.map((ov) => ({ ...ov })),
    sourcingPreferences: {
      ...project.sourcingPreferences,
      preferredSuppliers: [...project.sourcingPreferences.preferredSuppliers],
    },
  };
}

export function getChecklistStorageKey(projectId: string): string {
  const safeId = projectId.trim() || 'default';
  return `${CHECKLIST_STORAGE_PREFIX}${safeId}`;
}

export function loadBomChecklist(
  projectId: string,
  storage: Storage | null = getSafeLocalStorage(),
): BomChecklistMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(getChecklistStorageKey(projectId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: BomChecklistMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value === 'to-buy' || value === 'ordered' || value === 'received') {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveBomChecklist(
  projectId: string,
  checklist: BomChecklistMap,
  storage: Storage | null = getSafeLocalStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(getChecklistStorageKey(projectId), JSON.stringify(checklist));
  } catch {
    // Ignore storage quota or security errors cleanly.
  }
}

export function cycleChecklistStatus(current: ChecklistStatus | undefined): ChecklistStatus {
  if (current === 'ordered') return 'received';
  if (current === 'received') return 'to-buy';
  return 'ordered';
}

export function getChecklistStatusLabel(status: ChecklistStatus): string {
  switch (status) {
    case 'ordered':
      return 'Ordered';
    case 'received':
      return 'Received';
    default:
      return 'To Buy';
  }
}

export function getChecklistBadgeType(status: ChecklistStatus): 'neutral' | 'info' | 'success' {
  switch (status) {
    case 'ordered':
      return 'info';
    case 'received':
      return 'success';
    default:
      return 'neutral';
  }
}

export function countChecklistPurchased(
  partKeys: readonly string[],
  checklist: BomChecklistMap,
): { bought: number; received: number; total: number } {
  let bought = 0;
  let received = 0;
  for (const key of partKeys) {
    const status = checklist[key] ?? 'to-buy';
    if (status === 'ordered') {
      bought += 1;
    } else if (status === 'received') {
      bought += 1;
      received += 1;
    }
  }
  return { bought, received, total: partKeys.length };
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export async function loadPricingCredentials(
  secretStore: SecretStore = getPlatformBridge().secretStore,
): Promise<SupplierApiCredentials> {
  const credentials: SupplierApiCredentials = {};
  const entries = Object.entries(SECRET_KEY_MAP) as Array<[keyof SupplierApiCredentials, string]>;
  await Promise.all(
    entries.map(async ([field, storageKey]) => {
      const value = await secretStore.get(storageKey);
      if (value && value.trim().length > 0) {
        credentials[field] = value.trim();
      }
    }),
  );
  return credentials;
}

export async function savePricingCredentials(
  credentials: SupplierApiCredentials,
  secretStore: SecretStore = getPlatformBridge().secretStore,
): Promise<void> {
  const entries = Object.entries(SECRET_KEY_MAP) as Array<[keyof SupplierApiCredentials, string]>;
  await Promise.all(
    entries.map(async ([field, storageKey]) => {
      const raw = credentials[field]?.trim() ?? '';
      if (raw.length > 0) {
        await secretStore.set(storageKey, raw);
      } else {
        await secretStore.remove(storageKey);
      }
    }),
  );
}

export async function clearPricingCredentials(
  secretStore: SecretStore = getPlatformBridge().secretStore,
): Promise<void> {
  const keys = Object.values(SECRET_KEY_MAP);
  await Promise.all(keys.map((storageKey) => secretStore.remove(storageKey)));
}

export function formatMoney(amount: number, currency: Currency): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  return `${symbol}${amount.toFixed(2)}`;
}

export function formatUnitMoney(amount: number, currency: Currency): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  const decimals = amount > 0 && amount < 0.05 ? 4 : 2;
  return `${symbol}${amount.toFixed(decimals)}`;
}

export function getStockBadgeInfo(
  status: StockStatus,
  qty?: number,
): { label: string; type: 'success' | 'warning' | 'error' | 'info' | 'neutral' } {
  switch (status) {
    case 'in_stock':
      return {
        label: qty !== undefined ? `In Stock (${qty})` : 'In Stock',
        type: 'success',
      };
    case 'low_stock':
      return {
        label: qty !== undefined ? `Low (${qty})` : 'Low Stock',
        type: 'warning',
      };
    case 'out_of_stock':
      return { label: 'Out', type: 'error' };
    case 'backorder':
      return { label: 'Backorder', type: 'info' };
    default:
      return { label: 'Unknown', type: 'neutral' };
  }
}

export function getFreshnessBadgeInfo(freshness: PriceFreshness): {
  label: string;
  type: 'success' | 'info' | 'neutral';
} {
  switch (freshness) {
    case 'live':
      return { label: 'Live', type: 'success' };
    case 'snapshot':
      return { label: 'Snapshot', type: 'info' };
    default:
      return { label: 'Est.', type: 'neutral' };
  }
}

export function readSelectValue(event: CustomEvent): string {
  const detail = event.detail as { selectedOption?: HTMLOptionElement } | undefined;
  return detail?.selectedOption?.value ?? '';
}

export function readToggleChecked(event: Event): boolean {
  if ('detail' in event && event.detail && typeof event.detail === 'object') {
    const detail = event.detail as { checked?: boolean };
    return Boolean(detail.checked);
  }
  return false;
}

export function slugifyCustomPartKey(label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `custom:${slug || 'item'}`;
}

export function formatRelativeTimestamp(iso: string | undefined): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toISOString().slice(0, 10);
}
