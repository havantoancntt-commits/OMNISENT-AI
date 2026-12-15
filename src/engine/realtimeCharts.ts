import type {
  AgentState,
  MarketWideCapitalFlowSnapshot,
  OrderBookLevel,
  TradingSignal,
} from './types';

export interface BollingerBandSeries {
  middle: number[];
  upper: number[];
  lower: number[];
}

export interface DepthCurvePoint {
  price: number;
  levelUsd: number;
  cumulativeUsd: number;
  pctFromMid: number;
}

export interface CumulativeDepthCurveResult {
  midPrice: number;
  maxCumulativeUsd: number;
  bids: DepthCurvePoint[];
  asks: DepthCurvePoint[];
}

export interface SparklineGeometry {
  linePath: string;
  areaPath: string;
  lastX: number;
  lastY: number;
  baselineY: number | null;
  min: number;
  max: number;
  deltaPct: number;
  isPositive: boolean;
}

export interface SmoothAreaPathResult {
  linePath: string;
  areaPath: string;
}

export interface VenueMeterSummary {
  exchange: string;
  volume24hUsd: number;
  sharePct: number;
  avgChange24hPct: number;
  flowBiasScore: number;
  isTraceShare: boolean;
}

export interface CapitalFlowInsightSummary {
  altDeltaPct: number;
  weightedFlowScore: number;
  rotationDirection: 'ALT_OUTPERFORM' | 'MAJOR_DOMINANCE' | 'BALANCED';
  flowBalanceDirection: 'INFLOW' | 'OUTFLOW' | 'BALANCED';
  spotBiasDirection: 'SPOT_LED' | 'PERP_LED' | 'BALANCED';
  dominantVenue: VenueMeterSummary | null;
  activeVenues: VenueMeterSummary[];
  traceVenues: VenueMeterSummary[];
}

export interface AgentDepartmentStat {
  category: AgentState['category'];
  total: number;
  online: number;
  avgHealthPct: number;
  totalEvals: number;
}

export interface AgentCouncilChartStats {
  departments: AgentDepartmentStat[];
  bullWeight: number;
  bearWeight: number;
  holdWeight: number;
  totalVotes: number;
  approvedVotes: number;
  vetoCount: number;
}

/**
 * Causal rolling Bollinger Bands (20, 2) without future look-ahead.
 */
export function computeBollingerSeries(
  closes: number[],
  period = 20,
  mult = 2,
): BollingerBandSeries {
  if (closes.length === 0) {
    return { middle: [], upper: [], lower: [] };
  }
  const win = Math.max(2, Math.floor(period));
  const middle: number[] = [];
  const upper: number[] = [];
  const lower: number[] = [];

  for (let i = 0; i < closes.length; i += 1) {
    const start = Math.max(0, i - win + 1);
    const sliceLen = i - start + 1;
    let sum = 0;
    for (let j = start; j <= i; j += 1) {
      sum += Number.isFinite(closes[j]) ? closes[j] : 0;
    }
    const mean = sum / sliceLen;
    let varianceSum = 0;
    for (let j = start; j <= i; j += 1) {
      const diff = (Number.isFinite(closes[j]) ? closes[j] : mean) - mean;
      varianceSum += diff * diff;
    }
    const std = Math.sqrt(varianceSum / sliceLen);
    middle.push(mean);
    upper.push(mean + mult * std);
    lower.push(Math.max(0, mean - mult * std));
  }

  return { middle, upper, lower };
}

/**
 * Causal Wilder-smoothed RSI series (0..100) aligned bar-for-bar.
 */
export function computeRsiSeries(closes: number[], period = 14): number[] {
  if (closes.length === 0) return [];
  const p = Math.max(2, Math.floor(period));
  const out: number[] = [50];
  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 1; i < closes.length; i += 1) {
    const prev = Number.isFinite(closes[i - 1]) ? closes[i - 1] : 0;
    const curr = Number.isFinite(closes[i]) ? closes[i] : prev;
    const delta = curr - prev;
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;

    if (i <= p) {
      avgGain += gain / p;
      avgLoss += loss / p;
      if (i < p) {
        const rs = avgLoss === 0 ? (avgGain > 0 ? 100 : 1) : avgGain / avgLoss;
        out.push(Number((100 - 100 / (1 + rs)).toFixed(2)));
        continue;
      }
    } else {
      avgGain = (avgGain * (p - 1) + gain) / p;
      avgLoss = (avgLoss * (p - 1) + loss) / p;
    }

    if (avgLoss === 0 && avgGain === 0) {
      out.push(50);
    } else if (avgLoss === 0) {
      out.push(100);
    } else {
      const rs = avgGain / avgLoss;
      out.push(Number((100 - 100 / (1 + rs)).toFixed(2)));
    }
  }

  return out;
}

export function getIntervalDurationMs(interval: string): number {
  switch (interval) {
    case '1m':
      return 60_000;
    case '5m':
      return 5 * 60_000;
    case '15m':
      return 15 * 60_000;
    case '1h':
      return 60 * 60_000;
    case '4h':
      return 4 * 60 * 60_000;
    case '1d':
      return 24 * 60 * 60_000;
    default:
      return 60 * 60_000;
  }
}

export function formatBarCloseCountdown(nowMs: number, interval: string): string {
  const stepMs = getIntervalDurationMs(interval);
  const remainingMs = Math.max(0, stepMs - (nowMs % stepMs));
  const totalSec = Math.floor(remainingMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

/**
 * Computes sorted cumulative L2 order book depth curves around mid-price.
 * Bids are returned sorted ascending in price (outermost left -> best bid near center).
 * Asks are returned sorted ascending in price (best ask near center -> outermost right).
 */
export function computeCumulativeDepthCurve(
  asks: OrderBookLevel[],
  bids: OrderBookLevel[],
  maxLevels = 12,
): CumulativeDepthCurveResult {
  const cleanBids = bids
    .filter((b) => Number.isFinite(b.price) && b.price > 0 && Number.isFinite(b.totalUsd) && b.totalUsd >= 0)
    .slice()
    .sort((a, b) => b.price - a.price)
    .slice(0, maxLevels);

  const cleanAsks = asks
    .filter((a) => Number.isFinite(a.price) && a.price > 0 && Number.isFinite(a.totalUsd) && a.totalUsd >= 0)
    .slice()
    .sort((a, b) => a.price - b.price)
    .slice(0, maxLevels);

  const bestBid = cleanBids[0]?.price ?? 0;
  const bestAsk = cleanAsks[0]?.price ?? 0;
  const midPrice =
    bestBid > 0 && bestAsk > 0
      ? (bestBid + bestAsk) / 2
      : bestBid > 0
        ? bestBid
        : bestAsk > 0
          ? bestAsk
          : 0;

  let bidCum = 0;
  const bidPointsDesc: DepthCurvePoint[] = cleanBids.map((b) => {
    bidCum += b.totalUsd;
    const pctFromMid = midPrice > 0 ? ((b.price - midPrice) / midPrice) * 100 : 0;
    return {
      price: b.price,
      levelUsd: b.totalUsd,
      cumulativeUsd: Number(bidCum.toFixed(2)),
      pctFromMid: Number(pctFromMid.toFixed(3)),
    };
  });

  let askCum = 0;
  const askPointsAsc: DepthCurvePoint[] = cleanAsks.map((a) => {
    askCum += a.totalUsd;
    const pctFromMid = midPrice > 0 ? ((a.price - midPrice) / midPrice) * 100 : 0;
    return {
      price: a.price,
      levelUsd: a.totalUsd,
      cumulativeUsd: Number(askCum.toFixed(2)),
      pctFromMid: Number(pctFromMid.toFixed(3)),
    };
  });

  return {
    midPrice,
    maxCumulativeUsd: Math.max(1, bidCum, askCum),
    bids: bidPointsDesc.reverse(),
    asks: askPointsAsc,
  };
}

/**
 * Immutable throttled ring-buffer helper for live WebSocket samples.
 */
export function appendRealtimeSample<T extends { timestampMs: number }>(
  series: T[],
  sample: T,
  maxPoints = 48,
  minStepMs = 1000,
): T[] {
  if (!Number.isFinite(sample.timestampMs) || sample.timestampMs <= 0) {
    return series;
  }
  const cap = Math.max(2, maxPoints);
  if (series.length === 0) {
    return [sample];
  }
  const last = series[series.length - 1];
  if (sample.timestampMs - last.timestampMs < minStepMs) {
    const updated = series.slice(0, -1);
    updated.push(sample);
    return updated;
  }
  const next = [...series, sample];
  if (next.length > cap) {
    return next.slice(next.length - cap);
  }
  return next;
}

export function buildSparklineGeometry(
  values: number[],
  width: number,
  height: number,
  pad = 3,
  baselineValue?: number | null,
): SparklineGeometry | null {
  const valid = values.filter((v) => Number.isFinite(v));
  if (valid.length === 0 || width <= pad * 2 || height <= pad * 2) {
    return null;
  }

  const pts = valid.length === 1 ? [valid[0], valid[0]] : valid;
  const includeBaseline =
    baselineValue !== undefined && baselineValue !== null && Number.isFinite(baselineValue);
  const allVals = includeBaseline ? [...pts, baselineValue!] : pts;
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const span = Math.max(rawMax - rawMin, Math.abs(rawMax) * 0.0005, 1e-9);
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;

  const toX = (i: number) => pad + (i / (pts.length - 1)) * innerW;
  const toY = (v: number) => pad + ((rawMax - v) / span) * innerH;

  const coords = pts.map((v, i) => ({ x: toX(i), y: toY(v) }));
  const linePath = coords
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(' ');
  const bottomY = (height - pad).toFixed(1);
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${bottomY} L${coords[0].x.toFixed(1)},${bottomY} Z`;

  const first = pts[0];
  const last = pts[pts.length - 1];
  const ref = includeBaseline && baselineValue! !== 0 ? baselineValue! : first;
  const deltaPct = ref !== 0 ? ((last - ref) / Math.abs(ref)) * 100 : 0;

  return {
    linePath,
    areaPath,
    lastX: coords[coords.length - 1].x,
    lastY: coords[coords.length - 1].y,
    baselineY: includeBaseline ? toY(baselineValue!) : null,
    min: rawMin,
    max: rawMax,
    deltaPct,
    isPositive: last >= ref,
  };
}

/**
 * Generates smooth monotone-friendly cubic spline line & area paths for SVG time-series.
 * Avoids overshoot across flat plateaus and anchors area fills cleanly to `baselineY`.
 */
export function buildSmoothAreaPath(
  points: ReadonlyArray<{ x: number; y: number }>,
  baselineY: number,
  tension = 0.22,
): SmoothAreaPathResult {
  const valid = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (valid.length === 0) {
    return { linePath: '', areaPath: '' };
  }
  if (valid.length === 1) {
    const p = valid[0];
    const linePath = `M${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    const areaPath = `${linePath} L${p.x.toFixed(1)},${baselineY.toFixed(1)} Z`;
    return { linePath, areaPath };
  }

  let linePath = `M${valid[0].x.toFixed(1)},${valid[0].y.toFixed(1)}`;
  const t = Math.max(0, Math.min(0.4, tension));

  for (let i = 0; i < valid.length - 1; i += 1) {
    const p0 = valid[Math.max(0, i - 1)];
    const p1 = valid[i];
    const p2 = valid[i + 1];
    const p3 = valid[Math.min(valid.length - 1, i + 2)];

    const dx1 = (p2.x - p0.x) * t;
    const dy1 = (p2.y - p0.y) * t;
    const dx2 = (p3.x - p1.x) * t;
    const dy2 = (p3.y - p1.y) * t;

    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    const cp1x = Math.min(p2.x, Math.max(p1.x, p1.x + dx1));
    const cp1y = Math.min(maxY, Math.max(minY, p1.y + dy1));
    const cp2x = Math.min(p2.x, Math.max(p1.x, p2.x - dx2));
    const cp2y = Math.min(maxY, Math.max(minY, p2.y - dy2));

    linePath += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }

  const first = valid[0];
  const last = valid[valid.length - 1];
  const areaPath = `${linePath} L${last.x.toFixed(1)},${baselineY.toFixed(1)} L${first.x.toFixed(1)},${baselineY.toFixed(1)} Z`;
  return { linePath, areaPath };
}

/**
 * Distills market-wide capital flow telemetry into plain-language direction signals
 * and clean active vs trace liquidity venue buckets.
 */
export function summarizeCapitalFlowInsight(
  snapshot: Pick<
    MarketWideCapitalFlowSnapshot,
    | 'majorsNetFlowBiasPct'
    | 'altcoinsNetFlowBiasPct'
    | 'spotLeadBiasPct'
    | 'venueFlows'
  > & { spotVolumeSharePct?: number },
): CapitalFlowInsightSummary {
  const altDeltaPct = Number(
    (snapshot.altcoinsNetFlowBiasPct - snapshot.majorsNetFlowBiasPct).toFixed(2),
  );

  const sortedVenues: VenueMeterSummary[] = [...snapshot.venueFlows]
    .filter((v) => Number.isFinite(v.sharePct) && Number.isFinite(v.flowBiasScore))
    .sort((a, b) => b.sharePct - a.sharePct || b.volume24hUsd - a.volume24hUsd)
    .map((v) => ({
      exchange: v.exchange,
      volume24hUsd: v.volume24hUsd,
      sharePct: Math.max(0, v.sharePct),
      avgChange24hPct: v.avgChange24hPct,
      flowBiasScore: Math.max(-100, Math.min(100, v.flowBiasScore)),
      isTraceShare: v.sharePct < 0.2,
    }));

  const activeVenues = sortedVenues.filter((v) => !v.isTraceShare);
  const traceVenues = sortedVenues.filter((v) => v.isTraceShare);
  const totalShare = sortedVenues.reduce((s, v) => s + v.sharePct, 0);
  const weightedFlowScore =
    totalShare > 0
      ? Math.round(
          sortedVenues.reduce((s, v) => s + v.flowBiasScore * v.sharePct, 0) / totalShare,
        )
      : sortedVenues.length > 0
        ? Math.round(
            sortedVenues.reduce((s, v) => s + v.flowBiasScore, 0) / sortedVenues.length,
          )
        : 0;

  const rotationDirection: CapitalFlowInsightSummary['rotationDirection'] =
    altDeltaPct >= 0.75
      ? 'ALT_OUTPERFORM'
      : altDeltaPct <= -0.75
        ? 'MAJOR_DOMINANCE'
        : 'BALANCED';

  const flowBalanceDirection: CapitalFlowInsightSummary['flowBalanceDirection'] =
    weightedFlowScore >= 8
      ? 'INFLOW'
      : weightedFlowScore <= -8
        ? 'OUTFLOW'
        : 'BALANCED';

  const hasMeaningfulSpot =
    snapshot.spotVolumeSharePct === undefined || snapshot.spotVolumeSharePct >= 1;
  const spotBiasDirection: CapitalFlowInsightSummary['spotBiasDirection'] = !hasMeaningfulSpot
    ? 'PERP_LED'
    : snapshot.spotLeadBiasPct >= 0.35
      ? 'SPOT_LED'
      : snapshot.spotLeadBiasPct <= -0.35
        ? 'PERP_LED'
        : 'BALANCED';

  return {
    altDeltaPct,
    weightedFlowScore,
    rotationDirection,
    flowBalanceDirection,
    spotBiasDirection,
    dominantVenue: sortedVenues[0] ?? null,
    activeVenues,
    traceVenues,
  };
}

export function computeAgentCouncilChartStats(
  agents: AgentState[],
  latestSignal: TradingSignal | null,
): AgentCouncilChartStats {
  const order: AgentState['category'][] = [
    'ORCHESTRATION',
    'DATA',
    'ANALYSIS',
    'STRATEGY',
    'RISK',
    'EXECUTION',
    'SECURITY',
  ];

  const departments: AgentDepartmentStat[] = order.map((cat) => {
    const group = agents.filter((a) => a.category === cat);
    const total = group.length;
    const online = group.filter((a) => a.status === 'ONLINE' && a.enabled).length;
    const avgHealthPct =
      total > 0
        ? Number((group.reduce((s, a) => s + a.healthPct, 0) / total).toFixed(1))
        : 0;
    const totalEvals = group.reduce((s, a) => s + Math.max(0, a.evalCount), 0);
    return {
      category: cat,
      total,
      online,
      avgHealthPct,
      totalEvals,
    };
  });

  const votes = latestSignal?.agentVotes ?? [];
  const metaWeightByAgent = new Map(
    (latestSignal?.councilMeta?.effectiveWeights ?? []).map((w) => [w.agentId, w.effectiveWeight]),
  );

  let bullWeight = 0;
  let bearWeight = 0;
  let holdWeight = 0;
  let approvedVotes = 0;
  let vetoCount = 0;

  for (const v of votes) {
    const metaW = metaWeightByAgent.get(v.agentId) ?? 1;
    const scoreFactor = Math.max(0.05, Math.min(1, (v.score || 0) / 100));
    const w = metaW * scoreFactor;
    if (v.stance === 'BULLISH') {
      bullWeight += w;
      approvedVotes += 1;
    } else if (v.stance === 'BEARISH') {
      bearWeight += w;
      approvedVotes += 1;
    } else if (v.stance === 'VETO') {
      holdWeight += w;
      vetoCount += 1;
    } else {
      holdWeight += w;
    }
  }

  return {
    departments,
    bullWeight: Number(bullWeight.toFixed(2)),
    bearWeight: Number(bearWeight.toFixed(2)),
    holdWeight: Number(holdWeight.toFixed(2)),
    totalVotes: votes.length,
    approvedVotes,
    vetoCount,
  };
}

/**
 * Deterministic cubic ease-out curve (clamped 0..1) for smooth telemetry roll-ups.
 */
export function easeOutCubicProgress(progress: number): number {
  const t = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 1;
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Computes smoothly interpolated numeric readout + live tick direction without NaN propagation.
 */
export function interpolateNumericStep(
  from: number,
  to: number,
  progress: number,
): number {
  if (!Number.isFinite(to)) return Number.isFinite(from) ? from : 0;
  if (!Number.isFinite(from) || progress >= 1) return to;
  if (progress <= 0) return from;
  const eased = easeOutCubicProgress(progress);
  return from + (to - from) * eased;
}

