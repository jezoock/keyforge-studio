import {
  type BomCalculationResult,
  calculateBom,
  exportBomToCsv,
  exportBomToJlcpcbFiles,
  exportBomToJson,
  exportBomToMarkdown,
  SUPPLIER_DIRECTORY,
  type SupplierId,
} from '@keyforge/bom-engine';
import type { BomCategory, Currency, SourcingStrategy } from '@keyforge/core-model';
import { getPlatformBridge } from '@keyforge/platform';
import {
  applySourcingPlan,
  buildAllSupplierCartActions,
  clearPriceCache,
  DEFAULT_CACHE_TTL_MS,
  getPriceCacheStats,
  optimizeBomSourcing,
  type PricingSnapshotFile,
  type ResolvedBomLine,
  type ResolvedBomResult,
  resolveBomPricing,
  type SourcingOptimizationReport,
  type SupplierApiCredentials,
  type SupplierCartAction,
} from '@keyforge/pricing-engine';
import { Component, Host, h, State } from '@stencil/core';
import { state as appState } from '../../global/app-store';
import {
  clearBomOverrides,
  projectState,
  removeBomOverride,
  updateSourcingPreferences,
  upsertBomOverride,
} from '../../global/project-store';
import {
  BOM_CATEGORY_LABELS,
  BOM_CATEGORY_OPTIONS,
  BOM_INSPECTOR_TABS,
  type BomChecklistMap,
  type BomInspectorTabId,
  clearPricingCredentials,
  countChecklistPurchased,
  cycleChecklistStatus,
  formatMoney,
  formatRelativeTimestamp,
  formatUnitMoney,
  getChecklistBadgeType,
  getChecklistStatusLabel,
  getFreshnessBadgeInfo,
  getStockBadgeInfo,
  loadBomChecklist,
  loadPricingCredentials,
  PCB_QTY_PRESETS,
  readSelectValue,
  readToggleChecked,
  SPARE_MARGIN_PRESETS,
  saveBomChecklist,
  savePricingCredentials,
  slugifyCustomPartKey,
  toPlainProjectForBom,
} from './bom-studio-helpers';

interface StatusBanner {
  kind: 'success' | 'error' | 'info';
  text: string;
}

@Component({
  tag: 'kf-bom-studio',
  styleUrl: 'kf-bom-studio.scss',
  shadow: false,
})
export class KfBomStudio {
  @State() private activeTab: BomInspectorTabId = 'sourcing';
  @State() private includeOptionalFab = true;
  @State() private searchQuery = '';
  @State() private categoryFilter: BomCategory | 'all' = 'all';
  @State() private showKeycapBreakdown = false;
  @State() private showExcludedDrawer = false;

  @State() private checklist: BomChecklistMap = {};
  @State() private isRefreshing = false;
  @State() private statusBanner: StatusBanner | null = null;
  @State() private pricingVersion = 0;
  @State() private resolvedBom: ResolvedBomResult | null = null;

  @State() private apiCredentials: SupplierApiCredentials = {};
  @State() private credDraft: SupplierApiCredentials = {};
  @State() private credentialsLoaded = false;

  // Custom component form state
  @State() private customLabel = '';
  @State() private customCategory: BomCategory = 'other';
  @State() private customQty = '1';
  @State() private customUnitPrice = '0';
  @State() private customSupplier = '';
  @State() private customUrl = '';
  @State() private customNotes = '';

  private snapshotData: PricingSnapshotFile | undefined;
  private resolvedBomKey = '';
  private lastProjectId = '';
  private lastResolveKey = '';
  private refreshRunId = 0;
  private statusTimer?: ReturnType<typeof setTimeout>;
  private cachedBaseKey = '';
  private cachedBaseBom: BomCalculationResult | null = null;

  componentDidLoad(): void {
    this.lastProjectId = projectState.project.id;
    this.checklist = loadBomChecklist(this.lastProjectId);
    void this.initAsyncData();
  }

  componentDidUpdate(): void {
    if (projectState.project.id !== this.lastProjectId) {
      this.lastProjectId = projectState.project.id;
      this.checklist = loadBomChecklist(this.lastProjectId);
      this.lastResolveKey = '';
      this.resolvedBomKey = '';
    }

    const baseBom = this.computeBaseBom();
    const resolveKey = this.buildResolveKey(baseBom);
    if (resolveKey !== this.lastResolveKey && !this.isRefreshing) {
      this.lastResolveKey = resolveKey;
      void this.resolvePricing(baseBom, false);
    }
  }

  disconnectedCallback(): void {
    this.refreshRunId += 1;
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = undefined;
    }
  }

  private async initAsyncData(): Promise<void> {
    const creds = await loadPricingCredentials();
    this.apiCredentials = creds;
    this.credDraft = { ...creds };
    this.credentialsLoaded = true;

    const baseBom = this.computeBaseBom();
    this.lastResolveKey = this.buildResolveKey(baseBom);
    await this.resolvePricing(baseBom, false);
  }

  private setBanner(kind: StatusBanner['kind'], text: string): void {
    this.statusBanner = { kind, text };
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
    }
    this.statusTimer = setTimeout(() => {
      this.statusBanner = null;
      this.statusTimer = undefined;
    }, 4500);
  }

  private computeBaseBom(): BomCalculationResult {
    const plain = toPlainProjectForBom(projectState.project);
    const key = [
      plain.id,
      plain.updatedAt,
      plain.sourcingPreferences.currency,
      plain.sourcingPreferences.strategy,
      plain.sourcingPreferences.spareMarginPercent,
      plain.sourcingPreferences.pcbQuantity,
      plain.sourcingPreferences.includeShippingEstimate,
      plain.sourcingPreferences.preferredSuppliers.join(','),
      this.includeOptionalFab,
      JSON.stringify(plain.bomOverrides),
    ].join('|');

    if (this.cachedBaseBom && this.cachedBaseKey === key) {
      return this.cachedBaseBom;
    }

    const computed = calculateBom(plain, {
      includeOptionalFab: this.includeOptionalFab,
      spareMarginPercent: plain.sourcingPreferences.spareMarginPercent,
      pcbQuantity: plain.sourcingPreferences.pcbQuantity,
      currency: plain.sourcingPreferences.currency,
      includeShippingEstimate: plain.sourcingPreferences.includeShippingEstimate,
      preferredSuppliers: plain.sourcingPreferences.preferredSuppliers,
    });
    this.cachedBaseKey = key;
    this.cachedBaseBom = computed;
    return computed;
  }

  private buildResolveKey(bom: BomCalculationResult): string {
    const itemSig = bom.items
      .map(
        (item) =>
          `${item.partKey}:${item.orderQty}:${item.selectedSupplierId ?? item.selectedSupplier}:${item.unitPriceEur}:${item.overridden ? 1 : 0}`,
      )
      .join(';');
    const excludedSig = bom.excludedItems.map((i) => i.partKey).join(',');
    return `${bom.projectId}|${bom.currency}|${bom.includeShippingEstimate}|${this.pricingVersion}|${itemSig}|ex:${excludedSig}`;
  }

  private async resolvePricing(bom: BomCalculationResult, forceRefresh: boolean): Promise<void> {
    const runId = ++this.refreshRunId;
    if (forceRefresh) {
      this.isRefreshing = true;
    }

    const snapshotUrl = this.getSnapshotAssetUrl();
    const strategy = projectState.project.sourcingPreferences.strategy;
    const resolveKey = this.buildResolveKey(bom);

    try {
      const resolved = await resolveBomPricing(bom, {
        credentials: this.apiCredentials,
        forceRefresh,
        strategy,
        runtime: appState.runtime,
        ...(this.snapshotData ? { snapshotData: this.snapshotData } : {}),
        ...(snapshotUrl ? { snapshotUrl } : {}),
      });

      if (runId !== this.refreshRunId) {
        return;
      }

      this.resolvedBomKey = resolveKey;
      this.lastResolveKey = resolveKey;
      this.resolvedBom = resolved;

      if (forceRefresh) {
        const { liveCount, snapshotCount } = resolved.freshnessSummary;
        this.setBanner(
          liveCount > 0 ? 'success' : 'info',
          liveCount > 0
            ? `Refreshed ${liveCount} live quote(s) and ${snapshotCount} snapshot quote(s).`
            : appState.runtime === 'web'
              ? 'Static web mode refreshed snapshot quotes. Use Desktop Tauri for live CORS-free vendor scraping.'
              : 'No live vendor responses returned; using snapshot and catalog estimates.',
        );
      }
    } catch (err) {
      if (runId !== this.refreshRunId) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.setBanner('error', `Pricing refresh failed: ${message}`);
    } finally {
      if (runId === this.refreshRunId && forceRefresh) {
        this.isRefreshing = false;
      }
    }
  }

  private getSnapshotAssetUrl(): string | undefined {
    if (typeof document !== 'undefined' && document.baseURI) {
      try {
        return new URL('assets/pricing-snapshot.json', document.baseURI).href;
      } catch {
        return undefined;
      }
    }
    return undefined;
  }

  private getActiveView(): {
    baseBom: BomCalculationResult;
    resolved: ResolvedBomResult;
    optimization: SourcingOptimizationReport;
    cartActions: SupplierCartAction[];
  } {
    const baseBom = this.computeBaseBom();
    const strategy = projectState.project.sourcingPreferences.strategy;
    const preferredSuppliers = projectState.project.sourcingPreferences.preferredSuppliers;
    const resolveKey = this.buildResolveKey(baseBom);

    let workingResolved: ResolvedBomResult;
    if (this.resolvedBom && this.resolvedBomKey === resolveKey) {
      workingResolved = {
        ...this.resolvedBom,
        strategy,
      };
    } else {
      const prevByPart = new Map<string, ResolvedBomLine>();
      if (this.resolvedBom) {
        for (const prev of this.resolvedBom.items) {
          prevByPart.set(prev.partKey, prev);
        }
        for (const prev of this.resolvedBom.excludedItems) {
          prevByPart.set(prev.partKey, prev);
        }
      }

      const fallbackNow = new Date().toISOString();
      const mapLine = (item: BomCalculationResult['items'][number]): ResolvedBomLine => {
        const prev = prevByPart.get(item.partKey);
        const matchingOffer =
          prev && item.selectedSupplierId
            ? prev.offers.find((o) => o.supplierId === item.selectedSupplierId)
            : undefined;
        return {
          ...item,
          stockStatus: matchingOffer?.stockStatus ?? 'unknown',
          ...(matchingOffer?.stockQty !== undefined ? { stockQty: matchingOffer.stockQty } : {}),
          freshness: matchingOffer?.freshness ?? 'estimated',
          fetchedAt: matchingOffer?.fetchedAt ?? fallbackNow,
          providerName: matchingOffer?.providerName ?? 'KeyForge Catalog',
          ...(matchingOffer ? { selectedQuote: matchingOffer } : {}),
          offers: prev ? prev.offers : [],
        };
      };

      const mappedItems = baseBom.items.map(mapLine);
      const mappedExcluded = baseBom.excludedItems.map(mapLine);
      const liveCount = mappedItems.filter((i) => i.freshness === 'live').length;
      const snapshotCount = mappedItems.filter((i) => i.freshness === 'snapshot').length;
      const estimatedCount = mappedItems.length - liveCount - snapshotCount;

      workingResolved = {
        ...baseBom,
        items: mappedItems,
        excludedItems: mappedExcluded,
        strategy,
        eurToUsdRate: this.resolvedBom?.eurToUsdRate ?? 1.08,
        freshnessSummary: {
          liveCount,
          snapshotCount,
          estimatedCount,
          overallFreshness: liveCount > 0 ? 'live' : snapshotCount > 0 ? 'snapshot' : 'estimated',
          lastUpdatedAt: this.resolvedBom?.freshnessSummary.lastUpdatedAt ?? fallbackNow,
        },
        stockSummary: {
          inStockCount: mappedItems.filter((i) => i.stockStatus === 'in_stock').length,
          lowStockCount: mappedItems.filter((i) => i.stockStatus === 'low_stock').length,
          outOfStockCount: mappedItems.filter((i) => i.stockStatus === 'out_of_stock').length,
          backorderCount: mappedItems.filter((i) => i.stockStatus === 'backorder').length,
          unknownCount: mappedItems.filter((i) => i.stockStatus === 'unknown').length,
        },
        providerErrors: this.resolvedBom?.providerErrors ?? [],
        cacheHitCount: this.resolvedBom?.cacheHitCount ?? 0,
        cacheMissCount: this.resolvedBom?.cacheMissCount ?? 0,
      };
    }

    const optOptions = {
      includeShipping: baseBom.includeShippingEstimate,
      preferredSuppliers,
      respectOverrides: true,
    };
    const optimization = optimizeBomSourcing(workingResolved, optOptions);
    const activeResolved = applySourcingPlan(workingResolved, strategy, optOptions);
    const cartActions = buildAllSupplierCartActions(activeResolved);
    return { baseBom, resolved: activeResolved, optimization, cartActions };
  }

  private handleRefreshPrices = (): void => {
    const baseBom = this.computeBaseBom();
    void this.resolvePricing(baseBom, true);
  };

  private handleToggleChecklist = (partKey: string): void => {
    const current = this.checklist[partKey] ?? 'to-buy';
    const next = cycleChecklistStatus(current);
    const updated: BomChecklistMap = {
      ...this.checklist,
      [partKey]: next,
    };
    this.checklist = updated;
    saveBomChecklist(projectState.project.id, updated);
  };

  private handleAdjustQty = (line: ResolvedBomLine, delta: number): void => {
    const nextQty = Math.max(0, line.orderQty + delta);
    upsertBomOverride({
      partKey: line.partKey,
      quantity: nextQty,
    });
  };

  private handleSupplierChange = (line: ResolvedBomLine, supplierIdStr: string): void => {
    if (!supplierIdStr || supplierIdStr === line.selectedSupplierId) return;
    const matchListing = line.availableListings.find((l) => l.supplier === supplierIdStr);
    upsertBomOverride({
      partKey: line.partKey,
      supplier: supplierIdStr,
      ...(matchListing ? { sku: matchListing.sku, url: matchListing.productUrl } : {}),
    });
  };

  private handleExcludeLine = (partKey: string): void => {
    upsertBomOverride({
      partKey,
      excluded: true,
    });
    this.setBanner('info', `Excluded "${partKey}" from active BOM.`);
  };

  private handleRestoreLine = (partKey: string): void => {
    const existing = projectState.project.bomOverrides.find((ov) => ov.partKey === partKey);
    if (existing && !existing.label && !existing.supplier && existing.quantity === undefined) {
      removeBomOverride(partKey);
    } else {
      upsertBomOverride({ partKey, excluded: false });
    }
    this.setBanner('success', `Restored "${partKey}" to active BOM.`);
  };

  private handleApplyStrategy = (
    strategy: SourcingStrategy,
    optimization: SourcingOptimizationReport,
  ): void => {
    updateSourcingPreferences({ strategy });
    const plan =
      strategy === 'min-suppliers' ? optimization.minSuppliersPlan : optimization.lowestCostPlan;
    this.setBanner(
      'success',
      strategy === 'min-suppliers'
        ? `Applied Min Suppliers consolidation (${plan.vendorCount} vendor(s)).`
        : `Applied Lowest Unit Cost plan (${plan.vendorCount} vendor(s)).`,
    );
  };

  private handleCartAction = async (action: SupplierCartAction): Promise<void> => {
    if (action.kind === 'shopify-cart-url' && action.url) {
      if (typeof window !== 'undefined') {
        window.open(action.url, '_blank', 'noopener,noreferrer');
      }
      this.setBanner('info', `Opened ${action.supplierName} cart link.`);
      return;
    }

    if (action.kind === 'csv-import' && action.csvContent && action.csvFilename) {
      await this.downloadFile(
        action.csvFilename,
        action.csvContent,
        action.csvMimeType ?? 'text/csv;charset=utf-8',
      );
      return;
    }

    if (action.shoppingListText) {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(action.shoppingListText);
          this.setBanner('success', `Copied ${action.supplierName} shopping list to clipboard.`);
          return;
        } catch {
          // Fall back to downloading text file.
        }
      }
      await this.downloadFile(
        `${action.supplierId ?? 'supplier'}-shopping-list.txt`,
        action.shoppingListText,
        'text/plain;charset=utf-8',
      );
    }
  };

  private async downloadFile(filename: string, content: string, mimeType: string): Promise<void> {
    try {
      const bridge = getPlatformBridge();
      const result = await bridge.saveFile({ filename, content, mimeType });
      if (result.saved) {
        this.setBanner('success', `Exported ${filename}.`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setBanner('error', `Export failed: ${message}`);
    }
  }

  private handleExportFullCsv = (resolved: ResolvedBomResult): void => {
    const slug = resolved.projectSlug || 'keyforge-bom';
    void this.downloadFile(`${slug}-bom.csv`, exportBomToCsv(resolved), 'text/csv;charset=utf-8');
  };

  private handleExportJlcpcbBom = (): void => {
    const plain = toPlainProjectForBom(projectState.project);
    const files = exportBomToJlcpcbFiles(plain);
    void this.downloadFile(
      `${plain.slug || 'keyforge'}-jlcpcb-bom.csv`,
      files.bomCsv,
      'text/csv;charset=utf-8',
    );
  };

  private handleExportJlcpcbCpl = (): void => {
    const plain = toPlainProjectForBom(projectState.project);
    const files = exportBomToJlcpcbFiles(plain);
    void this.downloadFile(
      `${plain.slug || 'keyforge'}-jlcpcb-cpl.csv`,
      files.cplCsv,
      'text/csv;charset=utf-8',
    );
  };

  private handleExportMarkdown = (resolved: ResolvedBomResult): void => {
    const slug = resolved.projectSlug || 'keyforge-bom';
    void this.downloadFile(
      `${slug}-bom.md`,
      exportBomToMarkdown(resolved),
      'text/markdown;charset=utf-8',
    );
  };

  private handleExportJson = (resolved: ResolvedBomResult): void => {
    const slug = resolved.projectSlug || 'keyforge-bom';
    void this.downloadFile(
      `${slug}-bom.json`,
      exportBomToJson(resolved),
      'application/json;charset=utf-8',
    );
  };

  private handleSaveCredentials = async (event: Event): Promise<void> => {
    event.preventDefault();
    const cleaned: SupplierApiCredentials = { ...this.credDraft };
    await savePricingCredentials(cleaned);
    this.apiCredentials = cleaned;
    clearPriceCache();
    this.pricingVersion += 1;
    this.setBanner('success', 'Saved API credentials securely.');
  };

  private handleClearCredentials = async (): Promise<void> => {
    await clearPricingCredentials();
    this.apiCredentials = {};
    this.credDraft = {};
    clearPriceCache();
    this.pricingVersion += 1;
    this.setBanner('info', 'Cleared saved API credentials.');
  };

  private handleClearCache = (): void => {
    clearPriceCache();
    this.pricingVersion += 1;
    this.setBanner('info', 'Cleared in-memory pricing cache.');
  };

  private handleAddCustomComponent = (event: Event): void => {
    event.preventDefault();
    const label = this.customLabel.trim();
    if (!label) {
      this.setBanner('error', 'Enter a component name before adding.');
      return;
    }
    const qty = Math.max(1, Math.round(Number.parseFloat(this.customQty) || 1));
    const unitPrice = Math.max(0, Number.parseFloat(this.customUnitPrice) || 0);
    const urlTrimmed = this.customUrl.trim();
    const validUrl =
      urlTrimmed.startsWith('https://') || urlTrimmed.startsWith('http://')
        ? urlTrimmed
        : undefined;

    upsertBomOverride({
      partKey: slugifyCustomPartKey(label),
      category: this.customCategory,
      label,
      quantity: qty,
      unitPrice,
      currency: projectState.project.sourcingPreferences.currency,
      ...(this.customSupplier.trim() ? { supplier: this.customSupplier.trim() } : {}),
      ...(validUrl ? { url: validUrl } : {}),
      notes: this.customNotes.trim(),
    });

    this.customLabel = '';
    this.customQty = '1';
    this.customUnitPrice = '0';
    this.customSupplier = '';
    this.customUrl = '';
    this.customNotes = '';
    this.setBanner('success', `Added custom component "${label}".`);
  };

  private handleResetOverrides = (): void => {
    clearBomOverrides();
    this.pricingVersion += 1;
    this.setBanner('info', 'Reset all BOM overrides.');
  };

  private filterLines(lines: readonly ResolvedBomLine[]): ResolvedBomLine[] {
    const query = this.searchQuery.trim().toLowerCase();
    return lines.filter((line) => {
      if (this.categoryFilter !== 'all' && line.category !== this.categoryFilter) {
        return false;
      }
      if (!query) return true;
      return (
        line.name.toLowerCase().includes(query) ||
        line.partKey.toLowerCase().includes(query) ||
        (line.mpn?.toLowerCase().includes(query) ?? false) ||
        (line.lcsc?.toLowerCase().includes(query) ?? false) ||
        line.sku.toLowerCase().includes(query) ||
        line.selectedSupplier.toLowerCase().includes(query)
      );
    });
  }

  private renderHeaderStrip(resolved: ResolvedBomResult) {
    const currency = resolved.currency;
    const checklistStats = countChecklistPurchased(
      resolved.items.map((item) => item.partKey),
      this.checklist,
    );
    const freshnessBadge = getFreshnessBadgeInfo(resolved.freshnessSummary.overallFreshness);

    return (
      <div class="kf-bom-header">
        <div class="kf-bom-header__stats">
          <div class="kf-bom-stat">
            <span class="kf-bom-stat__label">Lines</span>
            <strong>{`${resolved.stats.activeLineItems} / ${resolved.stats.totalOrderUnits} u`}</strong>
          </div>
          <div class="kf-bom-stat">
            <span class="kf-bom-stat__label">Parts</span>
            <strong>{formatMoney(resolved.totals.partsSubtotal, currency)}</strong>
          </div>
          <div class="kf-bom-stat">
            <span class="kf-bom-stat__label">Shipping</span>
            <strong>
              {resolved.includeShippingEstimate
                ? formatMoney(resolved.totals.estimatedShipping, currency)
                : 'Off'}
            </strong>
          </div>
          <div class="kf-bom-stat">
            <span class="kf-bom-stat__label">Grand Total</span>
            <strong class="kf-bom-stat__accent">
              {formatMoney(resolved.totals.grandTotal, currency)}
            </strong>
          </div>
          <div class="kf-bom-stat">
            <span class="kf-bom-stat__label">Vendors</span>
            <strong>{String(resolved.stats.uniqueSuppliers)}</strong>
          </div>
          <div class="kf-bom-stat">
            <span class="kf-bom-stat__label">Checklist</span>
            <strong>{`${checklistStats.bought}/${checklistStats.total} bought`}</strong>
          </div>
          <div class="kf-bom-stat">
            <span class="kf-bom-stat__label">Freshness</span>
            <div class="kf-bom-stat__val-row">
              <ds-badge type={freshnessBadge.type}>{freshnessBadge.label}</ds-badge>
            </div>
          </div>
        </div>

        <div class="kf-bom-header__actions">
          <div class="kf-bom-action-btns">
            <ds-trigger
              type="button"
              mods="xs,stl-1"
              disabled={this.isRefreshing}
              onClick={this.handleRefreshPrices}
            >
              <ds-icon type={this.isRefreshing ? 'loading' : 'refresh'} />
              {this.isRefreshing ? 'Refreshing...' : 'Refresh Live Prices'}
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => this.handleExportFullCsv(resolved)}
            >
              CSV
            </ds-trigger>
            <ds-trigger type="button" mods="xs,stl-2" onClick={this.handleExportJlcpcbBom}>
              JLCPCB
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => this.handleExportMarkdown(resolved)}
            >
              Markdown
            </ds-trigger>
          </div>
        </div>
      </div>
    );
  }

  private renderSidebar(
    resolved: ResolvedBomResult,
    optimization: SourcingOptimizationReport,
    cartActions: readonly SupplierCartAction[],
  ) {
    const prefs = projectState.project.sourcingPreferences;
    const currency = prefs.currency;
    const actionBySupplierKey = new Map(
      cartActions.map((act) => [act.supplierId ?? act.supplierName, act]),
    );
    const savingsText =
      currency === 'EUR'
        ? formatMoney(optimization.estimatedSavingsEur, 'EUR')
        : formatMoney(optimization.estimatedSavingsUsd, 'USD');

    return (
      <aside class="kf-bom-sidebar" aria-label="BOM parameters and supplier budgets">
        <div class="kf-bom-panel-head">
          <span>Sourcing &amp; Budget</span>
          <span class="kf-bom-panel-head__sub">{currency}</span>
        </div>

        <div class="kf-bom-sidebar__scroll">
          <div class="kf-bom-group">
            <div class="kf-bom-group__head">
              <h4>Strategy</h4>
              {optimization.estimatedSavingsEur > 0.01 && (
                <ds-badge type="success">{`Save ${savingsText}`}</ds-badge>
              )}
            </div>
            <div class="kf-bom-chip-grid">
              <button
                type="button"
                class={{
                  'kf-bom-chip': true,
                  '--active': prefs.strategy === 'lowest-unit-cost',
                }}
                onClick={() => this.handleApplyStrategy('lowest-unit-cost', optimization)}
              >
                Lowest Cost
              </button>
              <button
                type="button"
                class={{
                  'kf-bom-chip': true,
                  '--active': prefs.strategy === 'min-suppliers',
                }}
                onClick={() => this.handleApplyStrategy('min-suppliers', optimization)}
              >
                Min Suppliers
              </button>
            </div>
          </div>

          <div class="kf-bom-group">
            <h4>Parameters</h4>
            <div class="kf-bom-field-row">
              <span class="kf-bom-field-lbl">Currency</span>
              <div class="kf-bom-chip-grid">
                {(['EUR', 'USD'] as readonly Currency[]).map((curr) => (
                  <button
                    key={`curr-${curr}`}
                    type="button"
                    class={{
                      'kf-bom-chip': true,
                      '--active': prefs.currency === curr,
                    }}
                    onClick={() => updateSourcingPreferences({ currency: curr })}
                  >
                    {curr === 'EUR' ? 'EUR €' : 'USD $'}
                  </button>
                ))}
              </div>
            </div>

            <div class="kf-bom-field-row">
              <span class="kf-bom-field-lbl">Spare Margin</span>
              <div class="kf-bom-chip-grid">
                {SPARE_MARGIN_PRESETS.map((pct) => (
                  <button
                    key={`spare-${pct}`}
                    type="button"
                    class={{
                      'kf-bom-chip': true,
                      '--active': prefs.spareMarginPercent === pct,
                    }}
                    onClick={() => updateSourcingPreferences({ spareMarginPercent: pct })}
                  >
                    {`${pct}%`}
                  </button>
                ))}
              </div>
            </div>

            <div class="kf-bom-field-row">
              <span class="kf-bom-field-lbl">PCB Qty</span>
              <div class="kf-bom-chip-grid">
                {PCB_QTY_PRESETS.map((qty) => (
                  <button
                    key={`pcb-qty-${qty}`}
                    type="button"
                    class={{
                      'kf-bom-chip': true,
                      '--active': prefs.pcbQuantity === qty,
                    }}
                    onClick={() => updateSourcingPreferences({ pcbQuantity: qty })}
                  >
                    {String(qty)}
                  </button>
                ))}
              </div>
            </div>

            <div class="kf-bom-toggle-row">
              <span>Include Shipping</span>
              <ds-toggle
                type="switch"
                name="bom-shipping"
                label="Include shipping estimates"
                checked={prefs.includeShippingEstimate}
                onToggle={(e) => {
                  updateSourcingPreferences({ includeShippingEstimate: readToggleChecked(e) });
                }}
              />
            </div>

            <div class="kf-bom-toggle-row">
              <span>Include Fab Services</span>
              <ds-toggle
                type="switch"
                name="bom-fab"
                label="Include PCB, plate, foam, and case fabrication"
                checked={this.includeOptionalFab}
                onToggle={(e) => {
                  this.includeOptionalFab = readToggleChecked(e);
                }}
              />
            </div>
          </div>

          <div class="kf-bom-group">
            <h4>Filter</h4>
            <div class="kf-bom-search-wrap">
              <ds-icon type="search" />
              <input
                type="search"
                class="kf-input kf-bom-search-input"
                aria-label="Search BOM components"
                placeholder="Search part, MPN, LCSC..."
                value={this.searchQuery}
                onInput={(e) => {
                  this.searchQuery = (e.target as HTMLInputElement).value;
                }}
              />
            </div>
            <div class="kf-bom-chip-grid">
              {BOM_CATEGORY_OPTIONS.map((cat) => (
                <button
                  key={`cat-filter-${cat.value}`}
                  type="button"
                  class={{
                    'kf-bom-chip': true,
                    '--active': this.categoryFilter === cat.value,
                  }}
                  onClick={() => {
                    this.categoryFilter = cat.value;
                  }}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          <div class="kf-bom-group">
            <h4>Budget by Supplier</h4>
            <div class="kf-bom-vendor-list">
              {resolved.supplierSummaries.map((sup) => {
                const subAmt = currency === 'EUR' ? sup.subtotalEur : sup.subtotalUsd;
                const shipAmt =
                  currency === 'EUR' ? sup.estimatedShippingEur : sup.estimatedShippingUsd;
                const action = actionBySupplierKey.get(sup.supplierId ?? sup.supplierName);
                return (
                  <div
                    key={`vendor-${sup.supplierId ?? sup.supplierName}`}
                    class="kf-bom-vendor-card"
                  >
                    <div class="kf-bom-vendor-card__top">
                      <strong>{sup.supplierName}</strong>
                      {action && (
                        <ds-trigger
                          type="button"
                          mods="xs,stl-2"
                          label={`Order from ${sup.supplierName}`}
                          onClick={() => void this.handleCartAction(action)}
                        >
                          <ds-icon type="cart" />
                        </ds-trigger>
                      )}
                    </div>
                    <div class="kf-bom-vendor-card__meta">
                      <span>{`${sup.itemCount} lines · ${sup.totalUnits} u`}</span>
                      <strong>{formatMoney(subAmt, currency)}</strong>
                    </div>
                    <div class="kf-bom-vendor-card__ship">
                      {sup.freeShippingApplied ? (
                        <ds-badge type="success">Free Ship</ds-badge>
                      ) : resolved.includeShippingEstimate ? (
                        <span>{`Ship est. ${formatMoney(shipAmt, currency)}`}</span>
                      ) : (
                        <span>Shipping excluded</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </aside>
    );
  }

  private renderMainTable(resolved: ResolvedBomResult) {
    const currency = resolved.currency;
    const filtered = this.filterLines(resolved.items);

    const grouped = new Map<BomCategory, ResolvedBomLine[]>();
    for (const line of filtered) {
      const list = grouped.get(line.category) ?? [];
      list.push(line);
      grouped.set(line.category, list);
    }

    const orderedCategories = resolved.categorySummaries
      .map((s) => s.category)
      .filter((cat) => (grouped.get(cat)?.length ?? 0) > 0);

    return (
      <section class="kf-bom-main" aria-label="Bill of Materials table">
        <div class="kf-bom-main__scroll">
          {resolved.warnings.length > 0 && (
            <div class="kf-bom-warnings">
              {resolved.warnings.map((warn) => (
                <ds-alert
                  key={`warn-${warn.code}-${warn.partKey ?? 'g'}`}
                  type={
                    warn.severity === 'error'
                      ? 'error'
                      : warn.severity === 'warning'
                        ? 'warning'
                        : 'info'
                  }
                  mods="kf-bom-alert"
                >
                  <p class="kf-bom-alert__msg">{warn.message}</p>
                </ds-alert>
              ))}
            </div>
          )}

          {orderedCategories.length === 0 ? (
            <div class="kf-bom-empty">
              <p>No active BOM components match the current search or category filter.</p>
              <ds-trigger
                type="button"
                mods="xs,stl-2"
                onClick={() => {
                  this.searchQuery = '';
                  this.categoryFilter = 'all';
                }}
              >
                Clear Filters
              </ds-trigger>
            </div>
          ) : (
            orderedCategories.map((category) => {
              const lines = grouped.get(category) ?? [];
              const catSummary = resolved.categorySummaries.find((s) => s.category === category);
              return (
                <div key={`cat-section-${category}`} class="kf-bom-cat-section">
                  <div class="kf-bom-cat-head">
                    <h3>{BOM_CATEGORY_LABELS[category]}</h3>
                    <span>
                      {`${lines.length} line(s) · ${catSummary ? formatMoney(catSummary.subtotal, currency) : ''}`}
                    </span>
                  </div>
                  <div class="kf-bom-table-wrap">
                    <table class="kf-bom-table">
                      <thead>
                        <tr>
                          <th class="col-check">Check</th>
                          <th class="col-part">Component</th>
                          <th class="col-qty">Qty</th>
                          <th class="col-supplier">Supplier &amp; Live Stock</th>
                          <th class="col-price">Unit / Total</th>
                          <th class="col-actions">Act</th>
                        </tr>
                      </thead>
                      <tbody>{lines.map((line) => this.renderLineRow(line, currency))}</tbody>
                    </table>
                  </div>
                </div>
              );
            })
          )}

          {/* Collapsible Keycap Width Breakdown */}
          {resolved.keycapBreakdown.length > 0 && (
            <div class="kf-bom-drawer">
              <button
                type="button"
                class="kf-bom-drawer__toggle"
                aria-expanded={String(this.showKeycapBreakdown)}
                onClick={() => {
                  this.showKeycapBreakdown = !this.showKeycapBreakdown;
                }}
              >
                <ds-icon type={this.showKeycapBreakdown ? 'down' : 'right'} />
                <span>{`Keycap Width Breakdown (${resolved.keycapBreakdown.length} profiles)`}</span>
              </button>
              {this.showKeycapBreakdown && (
                <div key="keycap-breakdown-table" class="kf-bom-table-wrap">
                  <table class="kf-bom-table kf-bom-table--compact">
                    <thead>
                      <tr>
                        <th>Width</th>
                        <th>Label</th>
                        <th>Qty</th>
                        <th>Stabilized</th>
                        <th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resolved.keycapBreakdown.map((entry) => (
                        <tr key={`kc-${entry.label}-${entry.stabilized ? 's' : 'n'}`}>
                          <td>{`${entry.widthU}u`}</td>
                          <td>{entry.label}</td>
                          <td>{String(entry.quantity)}</td>
                          <td>{entry.stabilized ? 'Yes' : 'No'}</td>
                          <td>{entry.notes ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Collapsible Excluded Items Drawer */}
          <div class="kf-bom-drawer">
            <button
              type="button"
              class="kf-bom-drawer__toggle"
              aria-expanded={String(this.showExcludedDrawer)}
              onClick={() => {
                this.showExcludedDrawer = !this.showExcludedDrawer;
              }}
            >
              <ds-icon type={this.showExcludedDrawer ? 'down' : 'right'} />
              <span>{`Excluded Items (${resolved.excludedItems.length})`}</span>
            </button>
            {this.showExcludedDrawer && (
              <div key="excluded-items-panel" class="kf-bom-excluded-list">
                {resolved.excludedItems.length === 0 ? (
                  <p class="kf-bom-muted">No excluded items.</p>
                ) : (
                  resolved.excludedItems.map((item) => (
                    <div key={`ex-${item.partKey}`} class="kf-bom-excluded-row">
                      <div>
                        <strong>{item.name}</strong>
                        <span>{`${item.partKey} · qty ${item.orderQty}`}</span>
                      </div>
                      <ds-trigger
                        type="button"
                        mods="xs,stl-2"
                        onClick={() => this.handleRestoreLine(item.partKey)}
                      >
                        Restore
                      </ds-trigger>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  private renderLineRow(line: ResolvedBomLine, currency: Currency) {
    const checkStatus = this.checklist[line.partKey] ?? 'to-buy';
    const stockInfo = getStockBadgeInfo(line.stockStatus, line.stockQty);
    const freshnessInfo = getFreshnessBadgeInfo(line.freshness);
    const designatorPreview =
      line.designators.length > 0
        ? line.designators.length > 4
          ? `${line.designators.slice(0, 4).join(', ')} +${line.designators.length - 4}`
          : line.designators.join(', ')
        : '';

    return (
      <tr
        key={`row-${line.partKey}`}
        class={{ '--custom': line.custom, '--overridden': line.overridden }}
      >
        <td class="col-check">
          <button
            type="button"
            class="kf-bom-check-btn"
            aria-label={`Cycle purchase status for ${line.name}`}
            onClick={() => this.handleToggleChecklist(line.partKey)}
          >
            <ds-badge type={getChecklistBadgeType(checkStatus)}>
              {getChecklistStatusLabel(checkStatus)}
            </ds-badge>
          </button>
        </td>

        <td class="col-part">
          <div class="kf-bom-part-name">
            <strong>{line.name}</strong>
            {line.custom && <ds-badge type="info">Custom</ds-badge>}
            {line.overridden && !line.custom && <ds-badge type="neutral">Override</ds-badge>}
          </div>
          <div class="kf-bom-part-meta">
            {line.mpn && <code class="kf-bom-pill">{line.mpn}</code>}
            {line.lcsc && <code class="kf-bom-pill kf-bom-pill--lcsc">{line.lcsc}</code>}
            {designatorPreview && <span class="kf-bom-designators">{designatorPreview}</span>}
          </div>
        </td>

        <td class="col-qty">
          <div class="kf-bom-qty-summary">
            <span class="kf-bom-qty-sub">{`${line.requiredQty} + ${line.spareQty} =`}</span>
            <strong>{String(line.orderQty)}</strong>
          </div>
          <div class="kf-bom-qty-btns">
            <button
              type="button"
              class="kf-bom-mini-btn"
              aria-label={`Decrease quantity for ${line.name}`}
              disabled={line.orderQty <= 0}
              onClick={() => this.handleAdjustQty(line, -1)}
            >
              <ds-icon type="minus" />
            </button>
            <button
              type="button"
              class="kf-bom-mini-btn"
              aria-label={`Increase quantity for ${line.name}`}
              onClick={() => this.handleAdjustQty(line, 1)}
            >
              <ds-icon type="plus" />
            </button>
          </div>
        </td>

        <td class="col-supplier">
          <div class="kf-bom-supplier-top">
            {line.availableListings.length > 1 ? (
              <ds-select
                key={`sup-${line.partKey}-${line.selectedSupplierId ?? ''}`}
                label={`Supplier for ${line.name}`}
                mods="kf-bom-sup-select"
                defaultValue={line.selectedSupplierId ?? ''}
                onValueChange={(e) => this.handleSupplierChange(line, readSelectValue(e))}
              >
                {line.availableListings.map((listing) => {
                  const supMeta = SUPPLIER_DIRECTORY.find((s) => s.id === listing.supplier);
                  return (
                    <option
                      key={`${line.partKey}-${listing.supplier}`}
                      value={listing.supplier}
                      selected={listing.supplier === line.selectedSupplierId}
                    >
                      {supMeta?.name ?? listing.supplier}
                    </option>
                  );
                })}
              </ds-select>
            ) : (
              <span class="kf-bom-supplier-text">{line.selectedSupplier}</span>
            )}
            {line.productUrl && (
              <a
                href={line.productUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="kf-bom-ext-link"
                aria-label={`Open ${line.selectedSupplier} product page`}
              >
                <ds-icon type="arrow-up" />
              </a>
            )}
          </div>
          <div class="kf-bom-supplier-badges">
            <ds-badge type={stockInfo.type}>{stockInfo.label}</ds-badge>
            <ds-badge type={freshnessInfo.type}>{freshnessInfo.label}</ds-badge>
          </div>
        </td>

        <td class="col-price">
          <div class="kf-bom-unit-price">{formatUnitMoney(line.unitPrice, currency)}</div>
          <strong class="kf-bom-line-total">{formatMoney(line.lineTotal, currency)}</strong>
        </td>

        <td class="col-actions">
          <ds-trigger
            type="button"
            mods="xs,stl-2"
            label={`Exclude ${line.name}`}
            onClick={() => this.handleExcludeLine(line.partKey)}
          >
            <ds-icon type="cancel" />
          </ds-trigger>
        </td>
      </tr>
    );
  }

  private renderSourcingTab(
    resolved: ResolvedBomResult,
    optimization: SourcingOptimizationReport,
    cartActions: readonly SupplierCartAction[],
  ) {
    const currency = resolved.currency;
    const activeStrategy = projectState.project.sourcingPreferences.strategy;
    const plans = [optimization.lowestCostPlan, optimization.minSuppliersPlan];

    return (
      <div key="bom-tab-sourcing" class="kf-bom-inspector-body">
        <div class="kf-bom-group">
          <h4>Strategy Comparison</h4>
          <div class="kf-bom-plan-stack">
            {plans.map((plan) => {
              const isRecommended = optimization.recommendedStrategy === plan.strategy;
              const isActive = activeStrategy === plan.strategy;
              const partsAmt = currency === 'EUR' ? plan.partsSubtotalEur : plan.partsSubtotalUsd;
              const shipAmt = currency === 'EUR' ? plan.shippingEur : plan.shippingUsd;
              const totalAmt = currency === 'EUR' ? plan.totalEur : plan.totalUsd;
              return (
                <div
                  key={`plan-${plan.strategy}`}
                  class={{
                    'kf-bom-plan-card': true,
                    '--active': isActive,
                    '--recommended': isRecommended,
                  }}
                >
                  <div class="kf-bom-plan-card__head">
                    <strong>{plan.label}</strong>
                    {isRecommended && <ds-badge type="success">Best</ds-badge>}
                  </div>
                  <p class="kf-bom-muted">{plan.description}</p>
                  <dl class="kf-bom-plan-metrics">
                    <div>
                      <dt>Parts</dt>
                      <dd>{formatMoney(partsAmt, currency)}</dd>
                    </div>
                    <div>
                      <dt>Shipping</dt>
                      <dd>{formatMoney(shipAmt, currency)}</dd>
                    </div>
                    <div>
                      <dt>Total</dt>
                      <dd class="kf-bom-stat__accent">{formatMoney(totalAmt, currency)}</dd>
                    </div>
                    <div>
                      <dt>Vendors</dt>
                      <dd>{String(plan.vendorCount)}</dd>
                    </div>
                  </dl>
                  <ds-trigger
                    type="button"
                    mods={isActive ? 'xs,stl-2' : 'xs,stl-1'}
                    disabled={isActive}
                    onClick={() => this.handleApplyStrategy(plan.strategy, optimization)}
                  >
                    {isActive ? 'Active Strategy' : 'Apply Strategy'}
                  </ds-trigger>
                </div>
              );
            })}
          </div>
          {optimization.estimatedSavingsEur > 0.01 && (
            <p class="kf-bom-savings-note">
              {`Consolidating saves ${formatMoney(currency === 'EUR' ? optimization.estimatedSavingsEur : optimization.estimatedSavingsUsd, currency)} across ${optimization.vendorReduction} fewer vendor(s).`}
            </p>
          )}
        </div>

        <div class="kf-bom-group">
          <h4>1-Click Cart &amp; BOM Import</h4>
          <div class="kf-bom-cart-list">
            {cartActions.map((action) => {
              const subtotal = currency === 'EUR' ? action.subtotalEur : action.subtotalUsd;
              return (
                <div
                  key={`cart-${action.supplierId ?? action.supplierName}`}
                  class="kf-bom-cart-card"
                >
                  <div class="kf-bom-cart-card__top">
                    <strong>{action.supplierName}</strong>
                    <span>{formatMoney(subtotal, currency)}</span>
                  </div>
                  <div class="kf-bom-cart-card__meta">
                    <span>{`${action.itemCount} line(s) · ${action.totalUnits} u`}</span>
                    <ds-badge type={action.kind === 'shopify-cart-url' ? 'success' : 'info'}>
                      {action.kind === 'shopify-cart-url'
                        ? 'Shopify'
                        : action.kind === 'csv-import'
                          ? 'CSV'
                          : 'List'}
                    </ds-badge>
                  </div>
                  <ds-trigger
                    type="button"
                    mods="xs,stl-2"
                    onClick={() => void this.handleCartAction(action)}
                  >
                    <ds-icon type="cart" />
                    {action.actionLabel}
                  </ds-trigger>
                  {action.warnings.length > 0 && (
                    <p class="kf-bom-cart-warn">{action.warnings[0]}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  private renderApiKeysTab(resolved: ResolvedBomResult) {
    const cacheStats = getPriceCacheStats();
    const isDesktop = appState.runtime === 'tauri';
    const ttlMinutes = Math.round(DEFAULT_CACHE_TTL_MS / 60_000);

    return (
      <div key="bom-tab-apikeys" class="kf-bom-inspector-body">
        <ds-alert type={isDesktop ? 'success' : 'info'} mods="kf-bom-alert">
          <p class="kf-bom-alert__msg">
            {isDesktop
              ? 'Desktop Tauri stores credentials in your OS Keyring and queries suppliers via CORS-free Rust HTTP.'
              : 'Web mode stores credentials in browser storage and serves static snapshots without CORS errors.'}
          </p>
        </ds-alert>

        <form class="kf-bom-form" onSubmit={this.handleSaveCredentials}>
          <div class="kf-bom-group">
            <h4>Distributor API Credentials</h4>

            <label class="kf-bom-form-field">
              <span>Mouser API Key</span>
              <input
                type="password"
                class="kf-input"
                autocomplete="off"
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx"
                value={this.credDraft.mouserApiKey ?? ''}
                onInput={(e) => {
                  this.credDraft = {
                    ...this.credDraft,
                    mouserApiKey: (e.target as HTMLInputElement).value,
                  };
                }}
              />
            </label>

            <label class="kf-bom-form-field">
              <span>DigiKey Client ID</span>
              <input
                type="password"
                class="kf-input"
                autocomplete="off"
                value={this.credDraft.digikeyClientId ?? ''}
                onInput={(e) => {
                  this.credDraft = {
                    ...this.credDraft,
                    digikeyClientId: (e.target as HTMLInputElement).value,
                  };
                }}
              />
            </label>

            <label class="kf-bom-form-field">
              <span>DigiKey Client Secret</span>
              <input
                type="password"
                class="kf-input"
                autocomplete="off"
                value={this.credDraft.digikeyClientSecret ?? ''}
                onInput={(e) => {
                  this.credDraft = {
                    ...this.credDraft,
                    digikeyClientSecret: (e.target as HTMLInputElement).value,
                  };
                }}
              />
            </label>

            <label class="kf-bom-form-field">
              <span>TME Token</span>
              <input
                type="password"
                class="kf-input"
                autocomplete="off"
                value={this.credDraft.tmeToken ?? ''}
                onInput={(e) => {
                  this.credDraft = {
                    ...this.credDraft,
                    tmeToken: (e.target as HTMLInputElement).value,
                  };
                }}
              />
            </label>

            <label class="kf-bom-form-field">
              <span>TME Secret</span>
              <input
                type="password"
                class="kf-input"
                autocomplete="off"
                value={this.credDraft.tmeSecret ?? ''}
                onInput={(e) => {
                  this.credDraft = {
                    ...this.credDraft,
                    tmeSecret: (e.target as HTMLInputElement).value,
                  };
                }}
              />
            </label>

            <label class="kf-bom-form-field">
              <span>Nexar Client ID</span>
              <input
                type="password"
                class="kf-input"
                autocomplete="off"
                value={this.credDraft.nexarClientId ?? ''}
                onInput={(e) => {
                  this.credDraft = {
                    ...this.credDraft,
                    nexarClientId: (e.target as HTMLInputElement).value,
                  };
                }}
              />
            </label>

            <label class="kf-bom-form-field">
              <span>Nexar Client Secret</span>
              <input
                type="password"
                class="kf-input"
                autocomplete="off"
                value={this.credDraft.nexarClientSecret ?? ''}
                onInput={(e) => {
                  this.credDraft = {
                    ...this.credDraft,
                    nexarClientSecret: (e.target as HTMLInputElement).value,
                  };
                }}
              />
            </label>

            <div class="kf-bom-btn-row">
              <button type="submit" class="ds-button --xs --stl-1 kf-bom-native-btn">
                Save Keys
              </button>
              <ds-trigger
                type="button"
                mods="xs,stl-2"
                disabled={!this.credentialsLoaded}
                onClick={() => void this.handleClearCredentials()}
              >
                Clear
              </ds-trigger>
            </div>
          </div>
        </form>

        <div class="kf-bom-group">
          <h4>Cache Status</h4>
          <dl class="kf-bom-plan-metrics">
            <div>
              <dt>TTL</dt>
              <dd>{`${ttlMinutes} min`}</dd>
            </div>
            <div>
              <dt>Cached</dt>
              <dd>{String(cacheStats.entries)}</dd>
            </div>
            <div>
              <dt>Live</dt>
              <dd>{String(cacheStats.liveEntries)}</dd>
            </div>
            <div>
              <dt>Updated</dt>
              <dd>{formatRelativeTimestamp(resolved.freshnessSummary.lastUpdatedAt)}</dd>
            </div>
          </dl>
          <ds-trigger type="button" mods="xs,stl-2" onClick={this.handleClearCache}>
            <ds-icon type="delete" />
            Clear Cache
          </ds-trigger>
        </div>
      </div>
    );
  }

  private renderExportTab(resolved: ResolvedBomResult) {
    return (
      <div key="bom-tab-export" class="kf-bom-inspector-body">
        <div class="kf-bom-group">
          <h4>Exports</h4>
          <div class="kf-bom-export-stack">
            <ds-trigger
              type="button"
              mods="sm,stl-2"
              onClick={() => this.handleExportFullCsv(resolved)}
            >
              Full BOM CSV
            </ds-trigger>
            <ds-trigger type="button" mods="sm,stl-2" onClick={this.handleExportJlcpcbBom}>
              JLCPCB SMT BOM
            </ds-trigger>
            <ds-trigger type="button" mods="sm,stl-2" onClick={this.handleExportJlcpcbCpl}>
              JLCPCB CPL Pick &amp; Place
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="sm,stl-2"
              onClick={() => this.handleExportMarkdown(resolved)}
            >
              Markdown Shopping List
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="sm,stl-2"
              onClick={() => this.handleExportJson(resolved)}
            >
              BOM JSON Snapshot
            </ds-trigger>
          </div>
        </div>

        <form class="kf-bom-form" onSubmit={this.handleAddCustomComponent}>
          <div class="kf-bom-group">
            <h4>Add Custom Component</h4>

            <label class="kf-bom-form-field">
              <span>Label</span>
              <input
                type="text"
                class="kf-input"
                required
                placeholder="Coiled Aviator USB Cable"
                value={this.customLabel}
                onInput={(e) => {
                  this.customLabel = (e.target as HTMLInputElement).value;
                }}
              />
            </label>

            <div class="kf-bom-form-field">
              <span>Category</span>
              <ds-select
                key={`custom-cat-${this.customCategory}`}
                label="Custom component category"
                defaultValue={this.customCategory}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as BomCategory;
                  if (val) this.customCategory = val;
                }}
              >
                {BOM_CATEGORY_OPTIONS.filter((c) => c.value !== 'all').map((cat) => (
                  <option
                    key={`cc-${cat.value}`}
                    value={cat.value}
                    selected={cat.value === this.customCategory}
                  >
                    {cat.label}
                  </option>
                ))}
              </ds-select>
            </div>

            <div class="kf-bom-two-col">
              <label class="kf-bom-form-field">
                <span>Qty</span>
                <input
                  type="number"
                  class="kf-input"
                  min="1"
                  step="1"
                  value={this.customQty}
                  onInput={(e) => {
                    this.customQty = (e.target as HTMLInputElement).value;
                  }}
                />
              </label>

              <label class="kf-bom-form-field">
                <span>{`Unit Price (${resolved.currency})`}</span>
                <input
                  type="number"
                  class="kf-input"
                  min="0"
                  step="0.01"
                  value={this.customUnitPrice}
                  onInput={(e) => {
                    this.customUnitPrice = (e.target as HTMLInputElement).value;
                  }}
                />
              </label>
            </div>

            <label class="kf-bom-form-field">
              <span>Supplier</span>
              <input
                type="text"
                class="kf-input"
                placeholder="keygem, splitkb, Custom..."
                value={this.customSupplier}
                onInput={(e) => {
                  this.customSupplier = (e.target as HTMLInputElement).value;
                }}
              />
            </label>

            <label class="kf-bom-form-field">
              <span>Product URL</span>
              <input
                type="url"
                class="kf-input"
                placeholder="https://..."
                value={this.customUrl}
                onInput={(e) => {
                  this.customUrl = (e.target as HTMLInputElement).value;
                }}
              />
            </label>

            <label class="kf-bom-form-field">
              <span>Notes</span>
              <textarea
                class="kf-textarea"
                rows={2}
                placeholder="Color, specs, vendor note..."
                value={this.customNotes}
                onInput={(e) => {
                  this.customNotes = (e.target as HTMLTextAreaElement).value;
                }}
              />
            </label>

            <button type="submit" class="ds-button --sm --stl-1 kf-bom-native-btn">
              Add Component
            </button>
          </div>
        </form>

        <div class="kf-bom-group">
          <h4>Overrides</h4>
          <p class="kf-bom-muted">
            {`${projectState.project.bomOverrides.length} active override(s) saved in project.`}
          </p>
          <ds-trigger
            type="button"
            mods="xs,stl-2"
            disabled={projectState.project.bomOverrides.length === 0}
            onClick={this.handleResetOverrides}
          >
            <ds-icon type="delete" />
            Reset All Overrides
          </ds-trigger>
        </div>
      </div>
    );
  }

  private renderInspector(
    resolved: ResolvedBomResult,
    optimization: SourcingOptimizationReport,
    cartActions: readonly SupplierCartAction[],
  ) {
    return (
      <aside class="kf-bom-inspector" aria-label="BOM sourcing inspector">
        <div class="kf-bom-tabs" role="tablist" aria-label="Inspector sections">
          {BOM_INSPECTOR_TABS.map((tab, idx) => {
            const active = this.activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={String(active)}
                class={{
                  'kf-bom-tab': true,
                  '--active': active,
                }}
                onClick={() => {
                  this.activeTab = tab.id;
                }}
              >
                <span class="kf-bom-tab__num">{idx + 1}</span>
                <span class="kf-bom-tab__lbl">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div class="kf-bom-inspector__scroll">
          {this.activeTab === 'sourcing'
            ? this.renderSourcingTab(resolved, optimization, cartActions)
            : this.activeTab === 'apikeys'
              ? this.renderApiKeysTab(resolved)
              : this.renderExportTab(resolved)}
        </div>
      </aside>
    );
  }

  render() {
    const { resolved, optimization, cartActions } = this.getActiveView();

    return (
      <Host class="kf-bom-studio">
        {this.renderHeaderStrip(resolved)}
        {this.statusBanner && (
          <div
            key="bom-status-bar"
            class={{
              'kf-bom-status-bar': true,
              '--error': this.statusBanner.kind === 'error',
              '--info': this.statusBanner.kind === 'info',
              '--success': this.statusBanner.kind === 'success',
            }}
            role="status"
            aria-live="polite"
          >
            <ds-badge
              type={
                this.statusBanner.kind === 'error'
                  ? 'error'
                  : this.statusBanner.kind === 'info'
                    ? 'info'
                    : 'success'
              }
            >
              {this.statusBanner.kind === 'error'
                ? 'Error'
                : this.statusBanner.kind === 'info'
                  ? 'Info'
                  : 'Updated'}
            </ds-badge>
            <span class="kf-bom-status-bar__text">{this.statusBanner.text}</span>
            <button
              type="button"
              class="kf-bom-status-bar__close"
              aria-label="Dismiss status message"
              onClick={() => {
                this.statusBanner = null;
              }}
            >
              <ds-icon type="cancel" />
            </button>
          </div>
        )}
        <div class="kf-bom-workspace">
          {this.renderSidebar(resolved, optimization, cartActions)}
          {this.renderMainTable(resolved)}
          {this.renderInspector(resolved, optimization, cartActions)}
        </div>
      </Host>
    );
  }
}
