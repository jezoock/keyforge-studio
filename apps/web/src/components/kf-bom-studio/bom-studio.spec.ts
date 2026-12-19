import { calculateBom } from '@keyforge/bom-engine';
import type { SecretStore } from '@keyforge/platform';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearBomOverrides,
  projectState,
  removeBomOverride,
  resetProjectStore,
  updateSourcingPreferences,
  upsertBomOverride,
} from '../../global/project-store';
import {
  clearPricingCredentials,
  countChecklistPurchased,
  cycleChecklistStatus,
  formatMoney,
  formatUnitMoney,
  getFreshnessBadgeInfo,
  getStockBadgeInfo,
  loadBomChecklist,
  loadPricingCredentials,
  saveBomChecklist,
  savePricingCredentials,
  slugifyCustomPartKey,
  toPlainProjectForBom,
} from './bom-studio-helpers';

function createMemorySecretStore(): SecretStore {
  const map = new Map<string, string>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async set(key, value) {
      map.set(key, value);
    },
    async remove(key) {
      map.delete(key);
    },
  };
}

describe('BOM Studio helpers & project store actions', () => {
  beforeEach(() => {
    localStorage.clear();
    resetProjectStore();
  });

  it('updates sourcing preferences with safe clamping', () => {
    updateSourcingPreferences({
      currency: 'USD',
      strategy: 'min-suppliers',
      spareMarginPercent: 150,
      pcbQuantity: 0,
      includeShippingEstimate: false,
    });

    expect(projectState.project.sourcingPreferences.currency).toBe('USD');
    expect(projectState.project.sourcingPreferences.strategy).toBe('min-suppliers');
    expect(projectState.project.sourcingPreferences.spareMarginPercent).toBe(100);
    expect(projectState.project.sourcingPreferences.pcbQuantity).toBe(1);
    expect(projectState.project.sourcingPreferences.includeShippingEstimate).toBe(false);
    expect(projectState.activePresetId).toBe('custom');
  });

  it('upserts, merges, removes, and clears BOM overrides cleanly', () => {
    const first = upsertBomOverride({
      partKey: 'mcu:nicenano-v2',
      supplier: 'keycapsss',
      quantity: 2,
    });
    expect(first.id).toBe('ov-mcu-nicenano-v2');
    expect(projectState.project.bomOverrides).toHaveLength(1);

    const merged = upsertBomOverride({
      partKey: 'mcu:nicenano-v2',
      excluded: true,
    });
    expect(merged.id).toBe('ov-mcu-nicenano-v2');
    expect(merged.supplier).toBe('keycapsss');
    expect(merged.quantity).toBe(2);
    expect(merged.excluded).toBe(true);
    expect(projectState.project.bomOverrides).toHaveLength(1);

    upsertBomOverride({
      partKey: slugifyCustomPartKey('Aviator Cable'),
      category: 'other',
      label: 'Aviator Cable',
      quantity: 1,
      unitPrice: 28,
    });
    expect(projectState.project.bomOverrides).toHaveLength(2);

    removeBomOverride('mcu:nicenano-v2');
    expect(projectState.project.bomOverrides).toHaveLength(1);
    expect(projectState.project.bomOverrides[0]?.partKey).toBe('custom:aviator-cable');

    clearBomOverrides();
    expect(projectState.project.bomOverrides).toHaveLength(0);
  });

  it('persists and cycles 3-state purchase checklist items in localStorage', () => {
    expect(cycleChecklistStatus(undefined)).toBe('ordered');
    expect(cycleChecklistStatus('to-buy')).toBe('ordered');
    expect(cycleChecklistStatus('ordered')).toBe('received');
    expect(cycleChecklistStatus('received')).toBe('to-buy');

    const checklist = {
      'mcu:nicenano-v2': 'ordered' as const,
      'switch:mx-mechanical': 'received' as const,
      'diode:1n4148w-sod123': 'to-buy' as const,
    };
    saveBomChecklist('proj-alpha', checklist);
    expect(loadBomChecklist('proj-alpha')).toEqual(checklist);
    expect(loadBomChecklist('other-project')).toEqual({});

    expect(
      countChecklistPurchased(
        ['mcu:nicenano-v2', 'switch:mx-mechanical', 'diode:1n4148w-sod123'],
        checklist,
      ),
    ).toEqual({ bought: 2, received: 1, total: 3 });
  });

  it('saves, loads, and clears supplier API credentials through SecretStore', async () => {
    const store = createMemorySecretStore();
    await savePricingCredentials(
      {
        mouserApiKey: '  mouser-123  ',
        digikeyClientId: 'dk-id',
        digikeyClientSecret: 'dk-sec',
        tmeToken: '',
      },
      store,
    );

    const loaded = await loadPricingCredentials(store);
    expect(loaded).toEqual({
      mouserApiKey: 'mouser-123',
      digikeyClientId: 'dk-id',
      digikeyClientSecret: 'dk-sec',
    });

    await clearPricingCredentials(store);
    expect(await loadPricingCredentials(store)).toEqual({});
  });

  it('clones reactive project Proxy safely for calculateBom and formats currency/badges', () => {
    const plain = toPlainProjectForBom(projectState.project);
    const bom = calculateBom(plain);
    expect(bom.items.length).toBeGreaterThan(5);
    expect(structuredClone(plain).id).toBe(projectState.project.id);

    expect(formatMoney(12.5, 'EUR')).toBe('€12.50');
    expect(formatMoney(12.5, 'USD')).toBe('$12.50');
    expect(formatUnitMoney(0.0216, 'USD')).toBe('$0.0216');
    expect(getStockBadgeInfo('in_stock', 50)).toEqual({ label: 'In Stock (50)', type: 'success' });
    expect(getStockBadgeInfo('out_of_stock')).toEqual({ label: 'Out', type: 'error' });
    expect(getFreshnessBadgeInfo('live')).toEqual({ label: 'Live', type: 'success' });
    expect(getFreshnessBadgeInfo('snapshot')).toEqual({ label: 'Snapshot', type: 'info' });
    expect(getFreshnessBadgeInfo('estimated')).toEqual({ label: 'Est.', type: 'neutral' });
  });
});
