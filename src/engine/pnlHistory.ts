import type { PnlHistoryPoint, PnlTimeWindow } from './types';

export interface PnlSeriesVisibility {
  realized: boolean;
  unrealized: boolean;
  net: boolean;
}

export interface PnlSeriesSummary {
  count: number;
  currentRealizedUsd: number;
  currentUnrealizedUsd: number;
  currentNetUsd: number;
  highNetUsd: number;
  lowNetUsd: number;
  peakRealizedUsd: number;
  peakUnrealizedUsd: number;
  minUnrealizedUsd: number;
}

const WINDOW_MS_MAP: Record<Exclude<PnlTimeWindow, 'ALL'>, number> = {
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '6h': 6 * 60 * 60_000,
  '24h': 24 * 60 * 60_000,
};

export function filterPnlHistoryByWindow(
  points: PnlHistoryPoint[],
  window: PnlTimeWindow,
  nowMs = Date.now(),
): PnlHistoryPoint[] {
  if (points.length === 0) return [];
  const sorted = [...points].sort((a, b) => a.timestampMs - b.timestampMs);
  if (window === 'ALL') return sorted;

  const cutoff = nowMs - WINDOW_MS_MAP[window];
  const filtered = sorted.filter((p) => p.timestampMs >= cutoff);
  if (filtered.length >= 2) return filtered;
  if (filtered.length === 1) {
    // Include one prior anchor point if available so a visible line segment forms cleanly
    const firstIdx = sorted.indexOf(filtered[0]);
    if (firstIdx > 0) {
      return [sorted[firstIdx - 1], ...filtered];
    }
    return filtered;
  }
  return sorted.slice(-Math.min(2, sorted.length));
}

export function appendPnlPoint(
  history: PnlHistoryPoint[],
  nextPoint: PnlHistoryPoint,
  maxPoints = 360,
): PnlHistoryPoint[] {
  if (history.length === 0) return [nextPoint];
  const last = history[history.length - 1];

  // Replace if within 1500ms of the previous point to prevent tight cluster jitter
  if (Math.abs(nextPoint.timestampMs - last.timestampMs) < 1500) {
    const merged = [...history.slice(0, -1), nextPoint];
    return merged.slice(-maxPoints);
  }

  const next = [...history, nextPoint];
  if (next.length > maxPoints) {
    return next.slice(next.length - maxPoints);
  }
  return next;
}

export function computePnlDomain(
  points: PnlHistoryPoint[],
  visibility: PnlSeriesVisibility,
): [number, number] {
  const values: number[] = [0];
  for (const p of points) {
    if (visibility.realized) values.push(p.realizedPnlUsd);
    if (visibility.unrealized) values.push(p.unrealizedPnlUsd);
    if (visibility.net) values.push(p.netPnlUsd);
  }

  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const rawSpan = maxVal - minVal;

  if (rawSpan < 1e-6) {
    return [-25, 25];
  }

  const pad = Math.max(2, rawSpan * 0.16);
  const lower = Math.min(0, minVal) - pad;
  const upper = Math.max(0, maxVal) + pad;
  return [Number(lower.toFixed(2)), Number(upper.toFixed(2))];
}

export function summarizePnlSeries(points: PnlHistoryPoint[]): PnlSeriesSummary {
  if (points.length === 0) {
    return {
      count: 0,
      currentRealizedUsd: 0,
      currentUnrealizedUsd: 0,
      currentNetUsd: 0,
      highNetUsd: 0,
      lowNetUsd: 0,
      peakRealizedUsd: 0,
      peakUnrealizedUsd: 0,
      minUnrealizedUsd: 0,
    };
  }

  const latest = points[points.length - 1];
  let highNet = latest.netPnlUsd;
  let lowNet = latest.netPnlUsd;
  let peakRealized = latest.realizedPnlUsd;
  let peakUnrealized = latest.unrealizedPnlUsd;
  let minUnrealized = latest.unrealizedPnlUsd;

  for (const p of points) {
    if (p.netPnlUsd > highNet) highNet = p.netPnlUsd;
    if (p.netPnlUsd < lowNet) lowNet = p.netPnlUsd;
    if (p.realizedPnlUsd > peakRealized) peakRealized = p.realizedPnlUsd;
    if (p.unrealizedPnlUsd > peakUnrealized) peakUnrealized = p.unrealizedPnlUsd;
    if (p.unrealizedPnlUsd < minUnrealized) minUnrealized = p.unrealizedPnlUsd;
  }

  return {
    count: points.length,
    currentRealizedUsd: latest.realizedPnlUsd,
    currentUnrealizedUsd: latest.unrealizedPnlUsd,
    currentNetUsd: latest.netPnlUsd,
    highNetUsd: highNet,
    lowNetUsd: lowNet,
    peakRealizedUsd: peakRealized,
    peakUnrealizedUsd: peakUnrealized,
    minUnrealizedUsd: minUnrealized,
  };
}

export function formatSignedUsd(value: number, decimals = 2): string {
  const absFormatted = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (value > 0) return `+$${absFormatted}`;
  if (value < 0) return `-$${absFormatted}`;
  return `$${absFormatted}`;
}

export function computePnlTimeBounds(points: PnlHistoryPoint[]): [number, number] {
  if (points.length === 0) {
    const now = Date.now();
    return [now - 60_000, now + 60_000];
  }
  const minTs = points[0].timestampMs;
  const maxTs = points[points.length - 1].timestampMs;
  if (maxTs > minTs) {
    return [minTs, maxTs];
  }
  return [minTs - 60_000, minTs + 60_000];
}

export interface PnlRangeSlice {
  /** Points including immediate boundary anchors for seamless edge-to-edge SVG curves */
  renderPoints: PnlHistoryPoint[];
  /** Points strictly inside [startMs, endMs] (falling back to nearest anchors if none fall inside) */
  inspectedPoints: PnlHistoryPoint[];
}

export function slicePnlPointsInRange(
  points: PnlHistoryPoint[],
  startMs: number,
  endMs: number,
): PnlRangeSlice {
  if (points.length === 0) {
    return { renderPoints: [], inspectedPoints: [] };
  }
  const lo = Math.min(startMs, endMs);
  const hi = Math.max(startMs, endMs);

  let leftAnchor: PnlHistoryPoint | null = null;
  let rightAnchor: PnlHistoryPoint | null = null;
  const interior: PnlHistoryPoint[] = [];

  for (const pt of points) {
    if (pt.timestampMs < lo) {
      leftAnchor = pt;
    } else if (pt.timestampMs <= hi) {
      interior.push(pt);
    } else if (!rightAnchor) {
      rightAnchor = pt;
    }
  }

  const renderPoints: PnlHistoryPoint[] = [];
  if (leftAnchor) renderPoints.push(leftAnchor);
  renderPoints.push(...interior);
  if (rightAnchor) renderPoints.push(rightAnchor);

  let inspectedPoints = interior;
  if (inspectedPoints.length === 0) {
    const fallback: PnlHistoryPoint[] = [];
    if (leftAnchor) fallback.push(leftAnchor);
    if (rightAnchor) fallback.push(rightAnchor);
    inspectedPoints = fallback.length > 0 ? fallback : [points[points.length - 1]];
  }

  return {
    renderPoints: renderPoints.length > 0 ? renderPoints : inspectedPoints,
    inspectedPoints,
  };
}

export function computeMaxZoomScale(
  minTs: number,
  maxTs: number,
  minInspectSpanMs = 15_000,
): number {
  const span = Math.max(1, maxTs - minTs);
  return Math.max(8, Math.min(120, Math.round(span / Math.max(1_000, minInspectSpanMs))));
}

export function computeZoomTransformForRange(
  baseStartMs: number,
  baseEndMs: number,
  targetStartMs: number,
  targetEndMs: number,
  plotWidthPx: number,
  maxZoomScale = 120,
): { k: number; tx: number } {
  const baseSpan = baseEndMs - baseStartMs;
  const targetSpan = targetEndMs - targetStartMs;
  if (baseSpan <= 0 || targetSpan <= 0 || plotWidthPx <= 0) {
    return { k: 1, tx: 0 };
  }

  const clampedStart = Math.max(baseStartMs, Math.min(baseEndMs, targetStartMs));
  const clampedEnd = Math.max(clampedStart + 1, Math.min(baseEndMs, targetEndMs));
  const clampedSpan = clampedEnd - clampedStart;

  const rawK = baseSpan / clampedSpan;
  const k = Math.max(1, Math.min(maxZoomScale, rawK));
  if (k <= 1.001) {
    return { k: 1, tx: 0 };
  }

  const x0 = plotWidthPx * ((clampedStart - baseStartMs) / baseSpan);
  const rawTx = -k * x0;
  const minTx = -plotWidthPx * (k - 1);
  const tx = Math.max(minTx, Math.min(0, rawTx));
  return { k, tx };
}

export function formatZoomRangeLabel(startMs: number, endMs: number): string {
  const lo = Math.min(startMs, endMs);
  const hi = Math.max(startMs, endMs);
  const startDt = new Date(lo);
  const endDt = new Date(hi);

  const sameUtcDay =
    startDt.getUTCFullYear() === endDt.getUTCFullYear() &&
    startDt.getUTCMonth() === endDt.getUTCMonth() &&
    startDt.getUTCDate() === endDt.getUTCDate();

  const fmtTime = (dt: Date) =>
    `${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}:${String(dt.getUTCSeconds()).padStart(2, '0')}`;

  if (sameUtcDay && hi - lo < 24 * 60 * 60_000) {
    return `${fmtTime(startDt)} → ${fmtTime(endDt)} UTC`;
  }

  const fmtDateTime = (dt: Date) =>
    `${String(dt.getUTCMonth() + 1).padStart(2, '0')}/${String(dt.getUTCDate()).padStart(2, '0')} ${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}`;

  return `${fmtDateTime(startDt)} → ${fmtDateTime(endDt)} UTC`;
}

