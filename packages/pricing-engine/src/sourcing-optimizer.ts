import { getSupplierMeta, resolveSupplierByQuery, type SupplierId } from '@keyforge/bom-engine';
import type { SourcingStrategy } from '@keyforge/core-model';
import { resolvePriceForQuantity, roundMoney } from './currency.js';
import {
  applyQuoteToLine,
  computeSummariesAndTotals,
  getStockRank,
  isStockAvailable,
} from './price-resolver.js';
import type {
  ResolvedBomLine,
  ResolvedBomResult,
  SourcingOptimizationReport,
  StrategyEvaluation,
  StrategyLineAssignment,
  SupplierQuote,
} from './types.js';

export interface OptimizeSourcingOptions {
  includeShipping?: boolean;
  preferredSuppliers?: readonly string[];
  respectOverrides?: boolean;
}

function getOfferForSupplier(
  line: ResolvedBomLine,
  supplierId: SupplierId,
): SupplierQuote | undefined {
  return line.offers.find((o) => o.supplierId === supplierId);
}

function getOfferEffectiveEur(offer: SupplierQuote, qty: number): number {
  return resolvePriceForQuantity(offer.unitPriceEur, offer.unitPriceUsd, offer.priceBreaks, qty)
    .unitPriceEur;
}

function pickBestOfferLowestCost(
  line: ResolvedBomLine,
  preferredIds: ReadonlySet<SupplierId>,
): SupplierQuote | undefined {
  if (line.offers.length === 0) return undefined;

  const sorted = [...line.offers].sort((a, b) => {
    // 1. Prefer available stock (`in_stock` / `low_stock`) over `unknown`/`backorder`/`out_of_stock`.
    const availA = isStockAvailable(a.stockStatus) ? 0 : 1;
    const availB = isStockAvailable(b.stockStatus) ? 0 : 1;
    if (availA !== availB) return availA - availB;

    if (availA !== 0) {
      const rankDiff = getStockRank(a.stockStatus) - getStockRank(b.stockStatus);
      if (rankDiff !== 0) return rankDiff;
    }

    // 2. Compare resolved unit price after quantity price breaks.
    const priceA = getOfferEffectiveEur(a, line.orderQty);
    const priceB = getOfferEffectiveEur(b, line.orderQty);
    if (Math.abs(priceA - priceB) > 0.0001) return priceA - priceB;

    // 3. Break ties with preferred suppliers, then fresher quote, then deterministic ID.
    const prefA = preferredIds.has(a.supplierId) ? 0 : 1;
    const prefB = preferredIds.has(b.supplierId) ? 0 : 1;
    if (prefA !== prefB) return prefA - prefB;

    return a.supplierId.localeCompare(b.supplierId);
  });

  return sorted[0];
}

function evaluateAssignmentMap(
  resolved: ResolvedBomResult,
  assignmentQuotes: Map<string, SupplierQuote | undefined>,
  strategy: SourcingStrategy,
  label: string,
  description: string,
  includeShipping: boolean,
): StrategyEvaluation {
  const mappedLines = resolved.items.map((line) => {
    const chosen = assignmentQuotes.get(line.partKey);
    return applyQuoteToLine(line, chosen, line.offers, resolved.currency, resolved.eurToUsdRate);
  });

  const summaries = computeSummariesAndTotals(
    mappedLines,
    resolved.currency,
    includeShipping,
    resolved.eurToUsdRate,
  );

  const assignments: StrategyLineAssignment[] = mappedLines.map((line) => ({
    partKey: line.partKey,
    ...(line.selectedSupplierId ? { supplierId: line.selectedSupplierId } : {}),
    supplierName: line.selectedSupplier,
    sku: line.sku,
    unitPriceEur: line.unitPriceEur,
    unitPriceUsd: line.unitPriceUsd,
    lineTotalEur: line.lineTotalEur,
    lineTotalUsd: line.lineTotalUsd,
    stockStatus: line.stockStatus,
    freshness: line.freshness,
    overridden: line.overridden,
  }));

  return {
    strategy,
    label,
    description,
    partsSubtotalEur: summaries.totals.partsSubtotalEur,
    partsSubtotalUsd: summaries.totals.partsSubtotalUsd,
    shippingEur: summaries.totals.estimatedShippingEur,
    shippingUsd: summaries.totals.estimatedShippingUsd,
    totalEur: summaries.totals.grandTotalEur,
    totalUsd: summaries.totals.grandTotalUsd,
    vendorCount: summaries.uniqueSuppliers,
    inStockLineCount: summaries.stockSummary.inStockCount + summaries.stockSummary.lowStockCount,
    outOfStockLineCount: summaries.stockSummary.outOfStockCount,
    assignments,
    supplierSummaries: summaries.supplierSummaries,
    categorySummaries: summaries.categorySummaries,
  };
}

function totalLandedCostEur(
  resolved: ResolvedBomResult,
  assignmentQuotes: Map<string, SupplierQuote | undefined>,
  includeShipping: boolean,
): { totalEur: number; vendorCount: number } {
  const subtotalBySupplier = new Map<string, { supplierId?: SupplierId; subtotalEur: number }>();
  let partsTotalEur = 0;

  for (const line of resolved.items) {
    if (line.orderQty <= 0) continue;
    const chosen = assignmentQuotes.get(line.partKey);
    const lineEur =
      chosen && !line.custom
        ? roundMoney(getOfferEffectiveEur(chosen, line.orderQty) * line.orderQty)
        : line.lineTotalEur;
    partsTotalEur = roundMoney(partsTotalEur + lineEur);

    const supKey =
      chosen?.supplierId ?? line.selectedSupplierId ?? `custom:${line.selectedSupplier}`;
    const supId = chosen?.supplierId ?? line.selectedSupplierId;
    const existing = subtotalBySupplier.get(supKey);
    if (existing) {
      existing.subtotalEur = roundMoney(existing.subtotalEur + lineEur);
    } else {
      subtotalBySupplier.set(supKey, {
        ...(supId ? { supplierId: supId } : {}),
        subtotalEur: lineEur,
      });
    }
  }

  let shippingEur = 0;
  if (includeShipping) {
    for (const entry of subtotalBySupplier.values()) {
      if (!entry.supplierId || entry.subtotalEur <= 0) continue;
      const meta = getSupplierMeta(entry.supplierId);
      const isFree =
        meta.freeShippingThresholdEur !== undefined &&
        entry.subtotalEur >= meta.freeShippingThresholdEur;
      shippingEur = roundMoney(shippingEur + (isFree ? 0 : meta.estimatedShippingEur));
    }
  }

  return {
    totalEur: roundMoney(partsTotalEur + shippingEur),
    vendorCount: subtotalBySupplier.size,
  };
}

function buildLowestCostMap(
  resolved: ResolvedBomResult,
  preferredIds: ReadonlySet<SupplierId>,
  respectOverrides: boolean,
): Map<string, SupplierQuote | undefined> {
  const map = new Map<string, SupplierQuote | undefined>();
  for (const line of resolved.items) {
    if (line.custom || (respectOverrides && line.overridden)) {
      map.set(line.partKey, line.selectedQuote);
      continue;
    }
    const best = pickBestOfferLowestCost(line, preferredIds);
    map.set(line.partKey, best ?? line.selectedQuote);
  }
  return map;
}

function buildMinSuppliersMap(
  resolved: ResolvedBomResult,
  lowestCostMap: Map<string, SupplierQuote | undefined>,
  preferredIds: ReadonlySet<SupplierId>,
  includeShipping: boolean,
  respectOverrides: boolean,
): Map<string, SupplierQuote | undefined> {
  // Candidate 1: Consolidate from lowest-cost plan onto fewer suppliers whenever landed cost improves or stays equal.
  const consolidated = new Map<string, SupplierQuote | undefined>(lowestCostMap);
  const unlockedLines = resolved.items.filter(
    (line) => !line.custom && !(respectOverrides && line.overridden) && line.offers.length > 0,
  );

  // Collect all candidate suppliers present across unlocked lines.
  const candidateSuppliers = new Set<SupplierId>();
  for (const line of unlockedLines) {
    for (const offer of line.offers) {
      candidateSuppliers.add(offer.supplierId);
    }
  }

  // Iterative vendor absorption pass.
  let improved = true;
  let guard = 0;
  while (improved && guard < 12) {
    improved = false;
    guard += 1;

    const currentCost = totalLandedCostEur(resolved, consolidated, includeShipping);

    // Try moving every eligible line that is in-stock (or fallback) at supplier S onto S.
    for (const supId of candidateSuppliers) {
      const trial = new Map<string, SupplierQuote | undefined>(consolidated);
      let changed = false;
      for (const line of unlockedLines) {
        const currentQuote = trial.get(line.partKey);
        if (currentQuote?.supplierId === supId) continue;
        const candidateOffer = getOfferForSupplier(line, supId);
        if (!candidateOffer) continue;
        // Avoid replacing an in-stock offer with an out-of-stock offer during consolidation.
        if (
          currentQuote &&
          isStockAvailable(currentQuote.stockStatus) &&
          !isStockAvailable(candidateOffer.stockStatus)
        ) {
          continue;
        }
        trial.set(line.partKey, candidateOffer);
        changed = true;
      }
      if (!changed) continue;
      const trialCost = totalLandedCostEur(resolved, trial, includeShipping);
      if (
        trialCost.vendorCount < currentCost.vendorCount &&
        trialCost.totalEur <= currentCost.totalEur + 0.01
      ) {
        for (const [k, v] of trial.entries()) consolidated.set(k, v);
        improved = true;
        break;
      }
      if (
        trialCost.vendorCount <= currentCost.vendorCount &&
        trialCost.totalEur < currentCost.totalEur - 0.01
      ) {
        for (const [k, v] of trial.entries()) consolidated.set(k, v);
        improved = true;
        break;
      }
    }

    if (improved) continue;

    // Also try eliminating any single active supplier by migrating all of its unlocked lines to other active vendors.
    const activeSuppliers = new Set<SupplierId>();
    for (const q of consolidated.values()) {
      if (q?.supplierId) activeSuppliers.add(q.supplierId);
    }

    for (const dropSup of activeSuppliers) {
      const lockedToDrop = resolved.items.some(
        (l) =>
          (l.custom || (respectOverrides && l.overridden)) &&
          consolidated.get(l.partKey)?.supplierId === dropSup,
      );
      if (lockedToDrop) continue;

      const linesOnDrop = unlockedLines.filter(
        (l) => consolidated.get(l.partKey)?.supplierId === dropSup,
      );
      if (linesOnDrop.length === 0) continue;

      const trial = new Map<string, SupplierQuote | undefined>(consolidated);
      let canMoveAll = true;

      for (const line of linesOnDrop) {
        const altOffers = line.offers.filter(
          (o) =>
            o.supplierId !== dropSup &&
            activeSuppliers.has(o.supplierId) &&
            isStockAvailable(o.stockStatus),
        );
        const fallbackAlt =
          altOffers.length > 0
            ? altOffers
            : line.offers.filter(
                (o) => o.supplierId !== dropSup && activeSuppliers.has(o.supplierId),
              );
        if (fallbackAlt.length === 0) {
          canMoveAll = false;
          break;
        }
        fallbackAlt.sort(
          (a, b) => getOfferEffectiveEur(a, line.orderQty) - getOfferEffectiveEur(b, line.orderQty),
        );
        trial.set(line.partKey, fallbackAlt[0]);
      }

      if (!canMoveAll) continue;
      const trialCost = totalLandedCostEur(resolved, trial, includeShipping);
      if (
        trialCost.vendorCount < currentCost.vendorCount &&
        trialCost.totalEur <= currentCost.totalEur + 0.01
      ) {
        for (const [k, v] of trial.entries()) consolidated.set(k, v);
        improved = true;
        break;
      }
    }
  }

  // Candidate 2: Pure greedy set-cover starting with pinned vendors, then covering max remaining lines.
  const setCover = new Map<string, SupplierQuote | undefined>();
  const coveredSuppliers = new Set<SupplierId>();
  const uncovered = new Set<string>();

  for (const line of resolved.items) {
    if (line.custom || (respectOverrides && line.overridden) || line.offers.length === 0) {
      setCover.set(line.partKey, line.selectedQuote);
      if (line.selectedQuote?.supplierId) coveredSuppliers.add(line.selectedQuote.supplierId);
      else if (line.selectedSupplierId) coveredSuppliers.add(line.selectedSupplierId);
    } else {
      uncovered.add(line.partKey);
    }
  }

  const lineByKey = new Map(resolved.items.map((l) => [l.partKey, l]));

  // First cover any unlocked line that is available in-stock from an already-pinned supplier.
  for (const key of [...uncovered]) {
    const line = lineByKey.get(key);
    if (!line) continue;
    const pinnedInStock = line.offers.filter(
      (o) => coveredSuppliers.has(o.supplierId) && isStockAvailable(o.stockStatus),
    );
    if (pinnedInStock.length > 0) {
      pinnedInStock.sort(
        (a, b) => getOfferEffectiveEur(a, line.orderQty) - getOfferEffectiveEur(b, line.orderQty),
      );
      setCover.set(key, pinnedInStock[0]);
      uncovered.delete(key);
    }
  }

  // Greedy set-cover loop.
  while (uncovered.size > 0) {
    let bestSupplier: SupplierId | null = null;
    let bestCoveredKeys: string[] = [];
    let bestScore = Number.POSITIVE_INFINITY;

    for (const supId of candidateSuppliers) {
      const coveredKeys: string[] = [];
      let sumPartsEur = 0;

      for (const key of uncovered) {
        const line = lineByKey.get(key);
        if (!line) continue;
        const offer = getOfferForSupplier(line, supId);
        if (!offer) continue;
        // Require in-stock if any uncovered line has an in-stock alternative somewhere.
        const hasAnyInStock = line.offers.some((o) => isStockAvailable(o.stockStatus));
        if (hasAnyInStock && !isStockAvailable(offer.stockStatus)) continue;
        coveredKeys.push(key);
        sumPartsEur += getOfferEffectiveEur(offer, line.orderQty) * line.orderQty;
      }

      if (coveredKeys.length === 0) continue;
      const meta = getSupplierMeta(supId);
      const shippingPenalty =
        includeShipping && !coveredSuppliers.has(supId) ? meta.estimatedShippingEur : 0;
      const prefDiscount = preferredIds.has(supId) ? 0.5 : 0;
      // Minimize effective cost per covered line while strongly rewarding covering more lines.
      const score =
        (sumPartsEur + shippingPenalty - prefDiscount) / coveredKeys.length -
        coveredKeys.length * 100;

      if (score < bestScore) {
        bestScore = score;
        bestSupplier = supId;
        bestCoveredKeys = coveredKeys;
      }
    }

    if (!bestSupplier || bestCoveredKeys.length === 0) {
      // Fallback remaining lines to lowest-cost offer.
      for (const key of [...uncovered]) {
        setCover.set(key, lowestCostMap.get(key));
        uncovered.delete(key);
      }
      break;
    }

    coveredSuppliers.add(bestSupplier);
    for (const key of bestCoveredKeys) {
      const line = lineByKey.get(key);
      const offer = line ? getOfferForSupplier(line, bestSupplier) : undefined;
      setCover.set(key, offer ?? lowestCostMap.get(key));
      uncovered.delete(key);
    }
  }

  const consolidatedScore = totalLandedCostEur(resolved, consolidated, includeShipping);
  const setCoverScore = totalLandedCostEur(resolved, setCover, includeShipping);

  if (setCoverScore.totalEur < consolidatedScore.totalEur - 0.01) {
    return setCover;
  }
  if (
    Math.abs(setCoverScore.totalEur - consolidatedScore.totalEur) <= 0.01 &&
    setCoverScore.vendorCount < consolidatedScore.vendorCount
  ) {
    return setCover;
  }
  if (
    setCoverScore.vendorCount < consolidatedScore.vendorCount &&
    consolidatedScore.vendorCount > setCoverScore.vendorCount
  ) {
    // Only prefer setCover when it genuinely lowers total landed cost OR ties within €0.01.
    // Otherwise consolidated already represents the best shipping-aware vendor count.
    return consolidated;
  }
  return consolidated;
}

export function optimizeBomSourcing(
  resolved: ResolvedBomResult,
  options: OptimizeSourcingOptions = {},
): SourcingOptimizationReport {
  const includeShipping = options.includeShipping ?? resolved.includeShippingEstimate;
  const respectOverrides = options.respectOverrides ?? true;

  const preferredIds = new Set<SupplierId>();
  for (const pref of options.preferredSuppliers ?? []) {
    const meta = resolveSupplierByQuery(pref);
    if (meta) preferredIds.add(meta.id);
  }

  const lowestCostMap = buildLowestCostMap(resolved, preferredIds, respectOverrides);
  const minSuppliersMap = buildMinSuppliersMap(
    resolved,
    lowestCostMap,
    preferredIds,
    includeShipping,
    respectOverrides,
  );

  const lowestCostPlan = evaluateAssignmentMap(
    resolved,
    lowestCostMap,
    'lowest-unit-cost',
    'Lowest Unit Cost',
    'Selects the cheapest in-stock supplier per line item after volume price breaks.',
    includeShipping,
  );

  const minSuppliersPlan = evaluateAssignmentMap(
    resolved,
    minSuppliersMap,
    'min-suppliers',
    'Min Suppliers (Consolidated)',
    'Consolidates compatible parts onto fewer vendors to minimize shipping fees and hit free-shipping thresholds.',
    includeShipping,
  );

  const recommendedStrategy: SourcingStrategy = !includeShipping
    ? 'lowest-unit-cost'
    : minSuppliersPlan.totalEur < lowestCostPlan.totalEur - 0.01
      ? 'min-suppliers'
      : Math.abs(minSuppliersPlan.totalEur - lowestCostPlan.totalEur) <= 0.01 &&
          minSuppliersPlan.vendorCount < lowestCostPlan.vendorCount
        ? 'min-suppliers'
        : 'lowest-unit-cost';

  const estimatedSavingsEur = roundMoney(
    Math.abs(lowestCostPlan.totalEur - minSuppliersPlan.totalEur),
  );
  const estimatedSavingsUsd = roundMoney(
    Math.abs(lowestCostPlan.totalUsd - minSuppliersPlan.totalUsd),
  );

  return {
    lowestCostPlan,
    minSuppliersPlan,
    recommendedStrategy,
    estimatedSavingsEur,
    estimatedSavingsUsd,
    vendorReduction: Math.max(0, lowestCostPlan.vendorCount - minSuppliersPlan.vendorCount),
    includeShipping,
  };
}

export function applySourcingPlan(
  resolved: ResolvedBomResult,
  strategy: SourcingStrategy,
  options: OptimizeSourcingOptions = {},
): ResolvedBomResult {
  const report = optimizeBomSourcing(resolved, options);
  const plan = strategy === 'min-suppliers' ? report.minSuppliersPlan : report.lowestCostPlan;
  const assignmentByKey = new Map(plan.assignments.map((a) => [a.partKey, a]));

  const nextItems = resolved.items.map((line) => {
    const assignment = assignmentByKey.get(line.partKey);
    if (!assignment?.supplierId) {
      return line;
    }
    const chosenQuote = getOfferForSupplier(line, assignment.supplierId);
    if (!chosenQuote) {
      return line;
    }
    return applyQuoteToLine(
      line,
      chosenQuote,
      line.offers,
      resolved.currency,
      resolved.eurToUsdRate,
    );
  });

  const summaries = computeSummariesAndTotals(
    nextItems,
    resolved.currency,
    options.includeShipping ?? resolved.includeShippingEstimate,
    resolved.eurToUsdRate,
  );

  return {
    ...resolved,
    strategy,
    items: nextItems,
    categorySummaries: summaries.categorySummaries,
    supplierSummaries: summaries.supplierSummaries,
    stats: {
      ...resolved.stats,
      uniqueSuppliers: summaries.uniqueSuppliers,
    },
    totals: summaries.totals,
    freshnessSummary: {
      ...summaries.freshnessSummary,
      ...(resolved.freshnessSummary.snapshotGeneratedAt
        ? { snapshotGeneratedAt: resolved.freshnessSummary.snapshotGeneratedAt }
        : {}),
    },
    stockSummary: summaries.stockSummary,
  };
}
