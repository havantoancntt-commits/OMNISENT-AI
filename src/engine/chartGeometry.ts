import { getSmartPriceDecimals } from './symbolSearch';
import type { Candle } from './types';

export interface AxisLabelItem {
  id: string;
  anchorY: number;
  resolvedY: number;
  priority: number;
  text: string;
  subText?: string;
  color: string;
  bgColor: string;
  borderColor: string;
}

export interface ChartDomainResult {
  yMin: number;
  yMax: number;
  ticks: number[];
  decimals: number;
  showLongLiq: boolean;
  showShortLiq: boolean;
}

export interface OrderGeometrySummary {
  hasSetup: boolean;
  side: 'LONG' | 'SHORT' | null;
  slPct: number | null;
  tpPct: number | null;
  rrRatio: number | null;
  liveFromEntryPct: number | null;
}

export function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const p = Math.max(1, Math.floor(period));
  const k = 2 / (p + 1);
  const out: number[] = [values[0]];
  let ema = values[0];
  for (let i = 1; i < values.length; i += 1) {
    ema = values[i] * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

export function computeCandleVwapSeries(candles: Candle[], window = 20): number[] {
  if (candles.length === 0) return [];
  const win = Math.max(2, Math.floor(window));
  return candles.map((_, idx) => {
    const start = Math.max(0, idx - win + 1);
    let cumPv = 0;
    let cumVol = 0;
    for (let j = start; j <= idx; j += 1) {
      const c = candles[j];
      const typical = (c.high + c.low + c.close) / 3;
      const vol = Math.max(c.volume || 0, 1e-9);
      cumPv += typical * vol;
      cumVol += vol;
    }
    const last = candles[idx];
    return cumVol > 0 ? cumPv / cumVol : (last.high + last.low + last.close) / 3;
  });
}

export function computeCandleVwapBands(
  candles: Candle[],
  window = 20,
  sigmaMult = 1.5,
): { vwap: number[]; upper: number[]; lower: number[] } {
  if (candles.length === 0) return { vwap: [], upper: [], lower: [] };
  const vwap = computeCandleVwapSeries(candles, window);
  const win = Math.max(2, Math.floor(window));
  const upper: number[] = [];
  const lower: number[] = [];

  for (let idx = 0; idx < candles.length; idx += 1) {
    const start = Math.max(0, idx - win + 1);
    let cumVol = 0;
    let cumVar = 0;
    const meanVw = vwap[idx];
    for (let j = start; j <= idx; j += 1) {
      const c = candles[j];
      const typical = (c.high + c.low + c.close) / 3;
      const vol = Math.max(c.volume || 0, 1e-9);
      cumVar += vol * (typical - meanVw) ** 2;
      cumVol += vol;
    }
    const std = cumVol > 0 ? Math.sqrt(cumVar / cumVol) : 0;
    upper.push(meanVw + std * sigmaMult);
    lower.push(Math.max(0, meanVw - std * sigmaMult));
  }

  return { vwap, upper, lower };
}

export function computeNicePriceTicks(
  minVal: number,
  maxVal: number,
  targetCount = 6,
): number[] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= minVal) {
    return [];
  }
  const count = Math.max(4, Math.min(9, targetCount));
  const roughStep = (maxVal - minVal) / (count - 1);
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const candidates = [0.5, 1, 1.5, 2, 2.5, 4, 5, 7.5, 10];

  let bestTicks: number[] = [];
  for (const factor of candidates) {
    const step = factor * magnitude;
    const start = Math.ceil(minVal / step) * step;
    const ticks: number[] = [];
    for (let v = start; v <= maxVal + step * 1e-6; v += step) {
      const rounded = Number(v.toFixed(10));
      if (rounded >= minVal - step * 1e-6 && rounded <= maxVal + step * 1e-6) {
        ticks.push(rounded);
      }
      if (ticks.length >= 12) break;
    }
    if (ticks.length >= 4 && ticks.length <= 8) {
      bestTicks = ticks;
      if (ticks.length <= count + 1) break;
    }
    if (bestTicks.length === 0 && ticks.length >= 2) {
      bestTicks = ticks;
    }
  }

  if (bestTicks.length < 3) {
    return [0.2, 0.4, 0.6, 0.8].map((f) => minVal + (maxVal - minVal) * f);
  }
  return bestTicks;
}

export function computeChartPriceDomain(params: {
  candles: Candle[];
  livePrice?: number;
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  longLiqZone?: number | null;
  shortLiqZone?: number | null;
  includeLevels?: boolean;
  includeLiqZones?: boolean;
}): ChartDomainResult {
  const {
    candles,
    livePrice,
    entryPrice,
    stopLoss,
    takeProfit,
    longLiqZone,
    shortLiqZone,
    includeLevels = true,
    includeLiqZones = true,
  } = params;

  if (candles.length === 0) {
    return {
      yMin: 0,
      yMax: 1,
      ticks: [],
      decimals: 2,
      showLongLiq: false,
      showShortLiq: false,
    };
  }

  const lows = candles.map((c) => c.low);
  const highs = candles.map((c) => c.high);

  if (livePrice && livePrice > 0) {
    lows.push(livePrice);
    highs.push(livePrice);
  }

  const baseMin = Math.min(...lows);
  const baseMax = Math.max(...highs);
  const baseSpan = Math.max(baseMax - baseMin, baseMax * 0.002);

  if (includeLevels) {
    if (entryPrice && entryPrice > 0) {
      lows.push(entryPrice);
      highs.push(entryPrice);
    }
    if (stopLoss && stopLoss > 0 && stopLoss >= baseMin - baseSpan * 1.4 && stopLoss <= baseMax + baseSpan * 1.4) {
      lows.push(stopLoss);
      highs.push(stopLoss);
    }
    if (takeProfit && takeProfit > 0 && takeProfit >= baseMin - baseSpan * 1.4 && takeProfit <= baseMax + baseSpan * 1.4) {
      lows.push(takeProfit);
      highs.push(takeProfit);
    }
  }

  const rawMin = Math.min(...lows);
  const rawMax = Math.max(...highs);
  const rawSpan = Math.max(rawMax - rawMin, rawMax * 0.002);

  const showLongLiq = Boolean(
    includeLiqZones &&
      longLiqZone &&
      longLiqZone > 0 &&
      longLiqZone >= rawMin - rawSpan * 0.4 &&
      longLiqZone <= rawMax + rawSpan * 0.25,
  );
  const showShortLiq = Boolean(
    includeLiqZones &&
      shortLiqZone &&
      shortLiqZone > 0 &&
      shortLiqZone <= rawMax + rawSpan * 0.4 &&
      shortLiqZone >= rawMin - rawSpan * 0.25,
  );

  if (showLongLiq && longLiqZone) {
    lows.push(longLiqZone);
    highs.push(longLiqZone);
  }
  if (showShortLiq && shortLiqZone) {
    lows.push(shortLiqZone);
    highs.push(shortLiqZone);
  }

  const minPrice = Math.min(...lows);
  const maxPrice = Math.max(...highs);
  const span = Math.max(maxPrice - minPrice, maxPrice * 0.002);
  const yMin = minPrice - span * 0.1;
  const yMax = maxPrice + span * 0.1;
  const midPrice = (yMin + yMax) / 2;
  const decimals = getSmartPriceDecimals(midPrice);
  const ticks = computeNicePriceTicks(yMin, yMax, 6);

  return {
    yMin,
    yMax,
    ticks,
    decimals,
    showLongLiq,
    showShortLiq,
  };
}

/**
 * Deterministic 1D label collision solver.
 * Guarantees minimum vertical separation `minGapPx` between adjacent labels
 * inside [minY, maxY] while keeping labels near their true anchor Y.
 */
export function resolveAxisLabelsNonOverlapping(
  items: Omit<AxisLabelItem, 'resolvedY'>[],
  minY: number,
  maxY: number,
  minGapPx = 19,
): AxisLabelItem[] {
  if (items.length === 0) return [];
  const usableSpan = Math.max(0, maxY - minY);
  const effectiveGap =
    items.length > 1 ? Math.min(minGapPx, usableSpan / (items.length - 1)) : minGapPx;

  const sorted = items
    .map((item) => ({
      ...item,
      resolvedY: Math.max(minY, Math.min(maxY, item.anchorY)),
    }))
    .sort((a, b) => a.resolvedY - b.resolvedY || b.priority - a.priority);

  // Forward pass: push overlapping labels downward
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.resolvedY - prev.resolvedY < effectiveGap) {
      curr.resolvedY = prev.resolvedY + effectiveGap;
    }
  }

  // Clamp bottom and backward pass upward
  const last = sorted[sorted.length - 1];
  if (last.resolvedY > maxY) {
    last.resolvedY = maxY;
  }
  for (let i = sorted.length - 2; i >= 0; i -= 1) {
    const next = sorted[i + 1];
    const curr = sorted[i];
    if (next.resolvedY - curr.resolvedY < effectiveGap) {
      curr.resolvedY = next.resolvedY - effectiveGap;
    }
    if (curr.resolvedY < minY) {
      curr.resolvedY = minY;
    }
  }

  return sorted;
}

export function computeOrderGeometrySummary(params: {
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  livePrice?: number;
}): OrderGeometrySummary {
  const { entryPrice, stopLoss, takeProfit, livePrice } = params;
  const entry = entryPrice && entryPrice > 0 ? entryPrice : livePrice && livePrice > 0 ? livePrice : 0;
  if (entry <= 0) {
    return {
      hasSetup: false,
      side: null,
      slPct: null,
      tpPct: null,
      rrRatio: null,
      liveFromEntryPct: null,
    };
  }

  const hasSl = Boolean(stopLoss && stopLoss > 0);
  const hasTp = Boolean(takeProfit && takeProfit > 0);
  if (!hasSl && !hasTp && !(entryPrice && entryPrice > 0)) {
    return {
      hasSetup: false,
      side: null,
      slPct: null,
      tpPct: null,
      rrRatio: null,
      liveFromEntryPct: null,
    };
  }

  let side: 'LONG' | 'SHORT' | null = null;
  if (hasTp && takeProfit! > entry) side = 'LONG';
  else if (hasTp && takeProfit! < entry) side = 'SHORT';
  else if (hasSl && stopLoss! < entry) side = 'LONG';
  else if (hasSl && stopLoss! > entry) side = 'SHORT';

  const slDist = hasSl ? Math.abs(entry - stopLoss!) : 0;
  const tpDist = hasTp ? Math.abs(takeProfit! - entry) : 0;
  const slPct = hasSl ? (slDist / entry) * 100 : null;
  const tpPct = hasTp ? (tpDist / entry) * 100 : null;
  const rrRatio = hasSl && hasTp && slDist > 0 ? tpDist / slDist : null;

  let liveFromEntryPct: number | null = null;
  if (entryPrice && entryPrice > 0 && livePrice && livePrice > 0) {
    const rawPct = ((livePrice - entryPrice) / entryPrice) * 100;
    liveFromEntryPct = side === 'SHORT' ? -rawPct : rawPct;
  }

  return {
    hasSetup: true,
    side,
    slPct,
    tpPct,
    rrRatio,
    liveFromEntryPct,
  };
}

export function formatChartPrice(price: number, decimals: number): string {
  if (!Number.isFinite(price)) return '--';
  if (price >= 1000) {
    return price.toLocaleString('en-US', {
      minimumFractionDigits: Math.min(2, decimals),
      maximumFractionDigits: Math.min(2, decimals),
    });
  }
  return price.toFixed(decimals);
}

export function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(1)}K`;
  if (vol >= 1) return vol.toFixed(1);
  return vol.toFixed(3);
}

export function formatCandleAxisTime(timestampMs: number, interval = '1h'): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '--';
  const d = new Date(timestampMs);
  if (Number.isNaN(d.getTime())) return '--';
  const pad = (n: number) => String(n).padStart(2, '0');
  if (interval === '1d') {
    return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}`;
  }
  if (interval === '4h') {
    return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:00`;
  }
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export interface DepthLevelRow {
  price: number;
  quantity: number;
  totalUsd: number;
  cumulativeUsd: number;
  depthPct: number;
}

export function computeOrderBookDepthLevels(
  asks: Array<{ price: number; quantity: number; totalUsd: number }>,
  bids: Array<{ price: number; quantity: number; totalUsd: number }>,
  maxRows = 6,
): { asks: DepthLevelRow[]; bids: DepthLevelRow[]; maxCumulativeUsd: number } {
  const slicedAsks = asks.slice(0, maxRows);
  const slicedBids = bids.slice(0, maxRows);

  let askCum = 0;
  const askCumList = slicedAsks.map((a) => {
    askCum += Math.max(0, a.totalUsd || 0);
    return { ...a, cumulativeUsd: askCum };
  });

  let bidCum = 0;
  const bidCumList = slicedBids.map((b) => {
    bidCum += Math.max(0, b.totalUsd || 0);
    return { ...b, cumulativeUsd: bidCum };
  });

  const maxCumulativeUsd = Math.max(1e-9, askCum, bidCum);

  return {
    // Reverse asks so lowest best ask sits right above the mid-spread bar
    asks: askCumList
      .map((a) => ({
        ...a,
        depthPct: Math.min(100, Math.max(4, (a.cumulativeUsd / maxCumulativeUsd) * 100)),
      }))
      .reverse(),
    bids: bidCumList.map((b) => ({
      ...b,
      depthPct: Math.min(100, Math.max(4, (b.cumulativeUsd / maxCumulativeUsd) * 100)),
    })),
    maxCumulativeUsd,
  };
}

export function computeRMultipleTpPrice(params: {
  entryPrice: number;
  stopLoss: number;
  side: 'LONG' | 'SHORT';
  rrMultiplier: number;
}): number | null {
  const { entryPrice, stopLoss, side, rrMultiplier } = params;
  if (
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(stopLoss) ||
    !Number.isFinite(rrMultiplier) ||
    entryPrice <= 0 ||
    stopLoss <= 0 ||
    rrMultiplier <= 0
  ) {
    return null;
  }
  const risk = side === 'LONG' ? entryPrice - stopLoss : stopLoss - entryPrice;
  if (risk <= 0) return null;
  const tp = side === 'LONG' ? entryPrice + risk * rrMultiplier : entryPrice - risk * rrMultiplier;
  if (!Number.isFinite(tp) || tp <= 0) return null;
  const decimals = getSmartPriceDecimals(entryPrice);
  return Number(tp.toFixed(decimals));
}

