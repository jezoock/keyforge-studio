import type { PriceBreak } from '@keyforge/bom-engine';
import type { Currency } from '@keyforge/core-model';

export const DEFAULT_EUR_TO_USD_RATE = 1.08;

export function normalizeExchangeRate(rate?: number): number {
  if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) {
    return rate;
  }
  return DEFAULT_EUR_TO_USD_RATE;
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function roundUnitPrice(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10000) / 10000;
}

export function convertEurToUsd(amountEur: number, rate: number = DEFAULT_EUR_TO_USD_RATE): number {
  return roundUnitPrice(amountEur * normalizeExchangeRate(rate));
}

export function convertUsdToEur(amountUsd: number, rate: number = DEFAULT_EUR_TO_USD_RATE): number {
  return roundUnitPrice(amountUsd / normalizeExchangeRate(rate));
}

export function convertMoneyPair(
  amount: number,
  sourceCurrency: Currency,
  rate: number = DEFAULT_EUR_TO_USD_RATE,
): { eur: number; usd: number } {
  const safeAmount = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  if (sourceCurrency === 'EUR') {
    return {
      eur: roundUnitPrice(safeAmount),
      usd: convertEurToUsd(safeAmount, rate),
    };
  }
  return {
    eur: convertUsdToEur(safeAmount, rate),
    usd: roundUnitPrice(safeAmount),
  };
}

export interface ResolvedUnitPrice {
  unitPriceEur: number;
  unitPriceUsd: number;
  appliedPriceBreak?: PriceBreak;
}

export function resolvePriceForQuantity(
  unitEur: number,
  unitUsd: number,
  priceBreaks: readonly PriceBreak[],
  qty: number,
): ResolvedUnitPrice {
  if (qty > 0 && priceBreaks.length > 0) {
    const sorted = [...priceBreaks].sort((a, b) => b.minQty - a.minQty);
    const match = sorted.find((pb) => qty >= pb.minQty && pb.unitPriceEur >= 0);
    if (match) {
      return {
        unitPriceEur: roundUnitPrice(match.unitPriceEur),
        unitPriceUsd: roundUnitPrice(match.unitPriceUsd),
        appliedPriceBreak: match,
      };
    }
  }
  return {
    unitPriceEur: roundUnitPrice(unitEur),
    unitPriceUsd: roundUnitPrice(unitUsd),
  };
}

export function formatCurrencyAmount(amount: number, currency: Currency): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  return `${symbol}${roundMoney(amount).toFixed(2)}`;
}

export function formatUnitCurrencyAmount(amount: number, currency: Currency): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  const decimals = amount > 0 && amount < 0.05 ? 4 : 2;
  return `${symbol}${amount.toFixed(decimals)}`;
}
