import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  buildSmoothAreaPath,
  buildSparklineGeometry,
  computeAgentCouncilChartStats,
  computeCumulativeDepthCurve,
  summarizeCapitalFlowInsight,
} from '../engine/realtimeCharts';
import { formatChartPrice } from '../engine/chartGeometry';
import { formatCompactUsd, getSmartPriceDecimals } from '../engine/symbolSearch';
import { formatCompactTransferUsd } from '../engine/whaleTransferMonitor';
import type {
  AgentState,
  MarketWideCapitalFlowSnapshot,
  OnChainWhaleTransfer,
  OrderBookLevel,
  TradingSignal,
  WhaleCapitalFlowSnapshot,
  WhaleTransferFlowBucket,
} from '../engine/types';
import { useI18n } from '../i18n/I18nContext';

function useContainerWidth(defaultWidth = 520): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(defaultWidth);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 40) setWidth(w);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(() => update());
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return [ref, width];
}

/* ============================================================================
 * 1. LiveSparkline — High-DPI inline trajectory sparkline for ticks & PnL
 * ========================================================================== */

interface LiveSparklineProps {
  values: number[];
  width?: number;
  height?: number;
  baseline?: number | null;
  tone?: 'auto' | 'emerald' | 'rose' | 'cyan';
  pulseLive?: boolean;
  ariaLabel?: string;
}

export const LiveSparkline: React.FC<LiveSparklineProps> = ({
  values,
  width = 88,
  height = 28,
  baseline = null,
  tone = 'auto',
  pulseLive = false,
  ariaLabel = 'Realtime price sparkline',
}) => {
  const gradId = useId();
  const geom = useMemo(
    () => buildSparklineGeometry(values, width, height, 3, baseline),
    [values, width, height, baseline],
  );

  if (!geom) {
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="shrink-0 overflow-visible"
        aria-hidden="true"
      >
        <line
          x1="2"
          y1={height / 2}
          x2={width - 2}
          y2={height / 2}
          stroke="#1e293b"
          strokeDasharray="2 2"
          strokeWidth="1"
        />
      </svg>
    );
  }

  const strokeColor =
    tone === 'cyan'
      ? '#38bdf8'
      : tone === 'emerald'
        ? '#10b981'
        : tone === 'rose'
          ? '#f43f5e'
          : geom.isPositive
            ? '#10b981'
            : '#f43f5e';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
      role="img"
      aria-label={ariaLabel}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
        </linearGradient>
      </defs>
      {geom.baselineY !== null && (
        <line
          x1="2"
          y1={geom.baselineY}
          x2={width - 2}
          y2={geom.baselineY}
          stroke="#475569"
          strokeDasharray="2 2"
          strokeWidth="0.9"
          opacity="0.7"
        />
      )}
      <path d={geom.areaPath} fill={`url(#${gradId})`} />
      <path d={geom.linePath} fill="none" stroke={strokeColor} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {pulseLive && (
        <circle cx={geom.lastX} cy={geom.lastY} r="3.6" fill={strokeColor} className="animate-live-ping" />
      )}
      <circle cx={geom.lastX} cy={geom.lastY} r="1.9" fill={strokeColor} />
    </svg>
  );
};

/* ============================================================================
 * 2. OrderBookDepthChart — Interactive Cumulative Bid/Ask Liquidity Wall
 * ========================================================================== */

interface OrderBookDepthChartProps {
  asks: OrderBookLevel[];
  bids: OrderBookLevel[];
  onSelectPrice?: (priceStr: string) => void;
}

export const OrderBookDepthChart: React.FC<OrderBookDepthChartProps> = ({
  asks,
  bids,
  onSelectPrice,
}) => {
  const { t } = useI18n();
  const [containerRef, width] = useContainerWidth(380);
  const [hoverSide, setHoverSide] = useState<'BID' | 'ASK' | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const curve = useMemo(
    () => computeCumulativeDepthCurve(asks, bids, 12),
    [asks, bids],
  );

  if (curve.bids.length === 0 || curve.asks.length === 0 || curve.midPrice <= 0) {
    return null;
  }

  const svgW = Math.max(260, width);
  const svgH = 224;
  const padL = 8;
  const padR = 8;
  const padTop = 26;
  const padBot = 24;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padTop - padBot;
  const bottomY = padTop + plotH;

  const allPoints = [...curve.bids, ...curve.asks];
  const minP = allPoints[0].price;
  const maxP = allPoints[allPoints.length - 1].price;
  const spanP = Math.max(maxP - minP, curve.midPrice * 0.0005, 1e-9);
  const decimals = getSmartPriceDecimals(curve.midPrice);

  const toX = (p: number) => padL + ((p - minP) / spanP) * plotW;
  const toY = (cumUsd: number) =>
    padTop + ((curve.maxCumulativeUsd - cumUsd) / curve.maxCumulativeUsd) * plotH;

  // Step-like area path for authentic orderbook depth walls
  const buildBidPath = () => {
    const pts = curve.bids;
    let d = '';
    for (let i = 0; i < pts.length; i += 1) {
      const x = toX(pts[i].price);
      const y = toY(pts[i].cumulativeUsd);
      if (i === 0) {
        d += `M${x.toFixed(1)},${y.toFixed(1)}`;
      } else {
        const prevY = toY(pts[i - 1].cumulativeUsd);
        d += ` L${x.toFixed(1)},${prevY.toFixed(1)} L${x.toFixed(1)},${y.toFixed(1)}`;
      }
    }
    const lastX = toX(pts[pts.length - 1].price);
    const firstX = toX(pts[0].price);
    const lineD = d;
    const areaD = `${d} L${lastX.toFixed(1)},${bottomY.toFixed(1)} L${firstX.toFixed(1)},${bottomY.toFixed(1)} Z`;
    return { lineD, areaD };
  };

  const buildAskPath = () => {
    const pts = curve.asks;
    let d = '';
    for (let i = 0; i < pts.length; i += 1) {
      const x = toX(pts[i].price);
      const y = toY(pts[i].cumulativeUsd);
      if (i === 0) {
        d += `M${x.toFixed(1)},${y.toFixed(1)}`;
      } else {
        const prevY = toY(pts[i - 1].cumulativeUsd);
        d += ` L${x.toFixed(1)},${prevY.toFixed(1)} L${x.toFixed(1)},${y.toFixed(1)}`;
      }
    }
    const lastX = toX(pts[pts.length - 1].price);
    const firstX = toX(pts[0].price);
    const lineD = d;
    const areaD = `${d} L${lastX.toFixed(1)},${bottomY.toFixed(1)} L${firstX.toFixed(1)},${bottomY.toFixed(1)} Z`;
    return { lineD, areaD };
  };

  const bidSvg = buildBidPath();
  const askSvg = buildAskPath();
  const midX = toX(curve.midPrice);

  const inspected =
    hoverSide === 'BID' && hoverIndex !== null
      ? curve.bids[hoverIndex] ?? null
      : hoverSide === 'ASK' && hoverIndex !== null
        ? curve.asks[hoverIndex] ?? null
        : null;

  const handleMove = (clientX: number, rect: DOMRect) => {
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * svgW;
    let bestSide: 'BID' | 'ASK' = 'BID';
    let bestIdx = 0;
    let bestDist = Infinity;
    curve.bids.forEach((b, idx) => {
      const d = Math.abs(toX(b.price) - x);
      if (d < bestDist) {
        bestDist = d;
        bestSide = 'BID';
        bestIdx = idx;
      }
    });
    curve.asks.forEach((a, idx) => {
      const d = Math.abs(toX(a.price) - x);
      if (d < bestDist) {
        bestDist = d;
        bestSide = 'ASK';
        bestIdx = idx;
      }
    });
    setHoverSide(bestSide);
    setHoverIndex(bestIdx);
  };

  return (
    <div ref={containerRef} data-testid="orderbook-depth-chart" className="mt-2">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] tabular-nums">
        <span className="text-slate-400">
          {inspected ? (
            <>
              <span className={hoverSide === 'BID' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                {hoverSide}
              </span>{' '}
              {formatChartPrice(inspected.price, decimals)} ({inspected.pctFromMid >= 0 ? '+' : ''}
              {inspected.pctFromMid.toFixed(2)}%) · Cum {formatCompactUsd(inspected.cumulativeUsd)}
            </>
          ) : (
            t('scanner.ob.clickToLimit')
          )}
        </span>
        <span className="text-cyan-300">
          {t('scanner.ob.midLabel', { price: formatChartPrice(curve.midPrice, decimals) })}
        </span>
      </div>

      <svg
        width={svgW}
        height={svgH}
        viewBox={`0 0 ${svgW} ${svgH}`}
        role="img"
        aria-label={t('scanner.ob.depthAria')}
        className="block w-full cursor-crosshair select-none rounded-lg border border-slate-800/70 bg-[#070B12]"
        onPointerMove={(e) => handleMove(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => {
          setHoverSide(null);
          setHoverIndex(null);
        }}
        onClick={() => {
          if (inspected && onSelectPrice) {
            onSelectPrice(inspected.price.toFixed(decimals));
          }
        }}
      >
        <defs>
          <linearGradient id="bidDepthFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.03" />
          </linearGradient>
          <linearGradient id="askDepthFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {/* Horizontal Liquidity Guides */}
        {[0.25, 0.5, 0.75].map((ratio) => {
          const y = padTop + plotH * ratio;
          const usdVal = curve.maxCumulativeUsd * (1 - ratio);
          return (
            <g key={ratio}>
              <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#131D2E" strokeWidth="1" />
              <text
                x={padL + 3}
                y={y - 3}
                fill="#64748b"
                fontSize="9"
                fontFamily="JetBrains Mono, monospace"
              >
                {formatCompactUsd(usdVal)}
              </text>
            </g>
          );
        })}

        {/* Mid Price Reference Line */}
        <line
          x1={midX}
          y1={padTop - 4}
          x2={midX}
          y2={bottomY}
          stroke="#22d3ee"
          strokeDasharray="4 4"
          strokeWidth="1"
          className="animate-flow-dash"
          opacity="0.75"
        />

        <path d={bidSvg.areaD} fill="url(#bidDepthFill)" />
        <path d={bidSvg.lineD} fill="none" stroke="#10b981" strokeWidth="1.75" />

        <path d={askSvg.areaD} fill="url(#askDepthFill)" />
        <path d={askSvg.lineD} fill="none" stroke="#f43f5e" strokeWidth="1.75" />

        {/* Interactive hover dot & vertical line */}
        {inspected && (
          <g pointerEvents="none">
            <line
              x1={toX(inspected.price)}
              y1={padTop}
              x2={toX(inspected.price)}
              y2={bottomY}
              stroke="#94a3b8"
              strokeDasharray="2 2"
              strokeWidth="1"
            />
            <circle
              cx={toX(inspected.price)}
              cy={toY(inspected.cumulativeUsd)}
              r="3.8"
              fill={hoverSide === 'BID' ? '#10b981' : '#f43f5e'}
              stroke="#f8fafc"
              strokeWidth="1.2"
            />
          </g>
        )}

        {/* X-Axis Labels */}
        <text
          x={padL + 2}
          y={svgH - 7}
          fill="#94a3b8"
          fontSize="9.5"
          fontFamily="JetBrains Mono, monospace"
        >
          {formatChartPrice(minP, decimals)}
        </text>
        {midX > padL + 76 && midX < svgW - padR - 76 && (
          <text
            x={midX}
            y={svgH - 7}
            textAnchor="middle"
            fill="#22d3ee"
            fontSize="9.5"
            fontFamily="JetBrains Mono, monospace"
          >
            {formatChartPrice(curve.midPrice, decimals)}
          </text>
        )}
        <text
          x={svgW - padR - 2}
          y={svgH - 7}
          textAnchor="end"
          fill="#94a3b8"
          fontSize="9.5"
          fontFamily="JetBrains Mono, monospace"
        >
          {formatChartPrice(maxP, decimals)}
        </text>
      </svg>
    </div>
  );
};

/* ============================================================================
 * 3. CapitalFlowRealtimeChart — Smart Rotation Trajectory & Bipolar Venue Flow
 * ========================================================================== */

export interface CapitalFlowHistorySample {
  timestampMs: number;
  spotSharePct: number;
  altMinusMajorPct: number;
  spotLeadPct: number;
}

interface CapitalFlowRealtimeChartProps {
  venueFlows: MarketWideCapitalFlowSnapshot['venueFlows'];
  history: CapitalFlowHistorySample[];
  snapshot?: MarketWideCapitalFlowSnapshot | null;
}

const VENUE_ALLOCATION_COLORS = ['#22d3ee', '#38bdf8', '#818cf8', '#a78bfa', '#f59e0b'];

function getVenueBiasCueKey(score: number): string {
  if (score >= 25) return 'chart.flowVenueInflowStrong';
  if (score >= 8) return 'chart.flowVenueInflowMild';
  if (score <= -25) return 'chart.flowVenueOutflowStrong';
  if (score <= -8) return 'chart.flowVenueOutflowMild';
  return 'chart.flowVenueNeutral';
}

export const CapitalFlowRealtimeChart: React.FC<CapitalFlowRealtimeChartProps> = ({
  venueFlows,
  history,
  snapshot = null,
}) => {
  const { t } = useI18n();
  const [containerRef, width] = useContainerWidth(640);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<'FLOW' | 'STRUCTURE'>('FLOW');
  const [showDeltaSeries, setShowDeltaSeries] = useState(true);
  const [showSpotSeries, setShowSpotSeries] = useState(true);
  const [focusedVenue, setFocusedVenue] = useState<string | null>(null);

  const uid = useId().replace(/:/g, '');
  const altPosGradId = `capAltPos-${uid}`;
  const altNegGradId = `capAltNeg-${uid}`;
  const spotAreaGradId = `capSpotArea-${uid}`;

  const pts = useMemo(
    () => (history.length >= 2 ? history : history.length === 1 ? [history[0], history[0]] : []),
    [history],
  );
  const isInitialWarmup = history.length <= 2;

  const activeIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < pts.length ? hoverIdx : pts.length - 1;
  const activePt = pts[activeIdx] ?? null;

  const insight = useMemo(() => {
    const majorsBias = snapshot?.majorsNetFlowBiasPct ?? 0;
    const altsBias =
      snapshot?.altcoinsNetFlowBiasPct ??
      (activePt ? majorsBias + activePt.altMinusMajorPct : 0);
    const spotLead = snapshot?.spotLeadBiasPct ?? activePt?.spotLeadPct ?? 0;
    const spotShare = snapshot?.spotVolumeSharePct ?? activePt?.spotSharePct;
    return summarizeCapitalFlowInsight({
      majorsNetFlowBiasPct: majorsBias,
      altcoinsNetFlowBiasPct: altsBias,
      spotLeadBiasPct: spotLead,
      spotVolumeSharePct: spotShare,
      venueFlows,
    });
  }, [snapshot, venueFlows, activePt]);

  const spotShareLive = snapshot?.spotVolumeSharePct ?? activePt?.spotSharePct ?? 0;
  const perpShareLive =
    snapshot?.perpVolumeSharePct ?? Math.max(0, Math.min(100, 100 - spotShareLive));
  const deltaLive = activePt?.altMinusMajorPct ?? insight.altDeltaPct;

  const svgW = Math.max(280, width);
  const isCompact = svgW < 540;
  const streamW = isCompact ? svgW - 16 : Math.floor((svgW - 24) * 0.57);
  const streamH = isCompact ? 172 : 182;
  const padL = 38;
  const padR = 38;
  const padTop = 18;
  const padBot = 24;
  const innerW = Math.max(90, streamW - padL - padR);
  const innerH = streamH - padTop - padBot;

  const deltas = pts.map((p) => p.altMinusMajorPct);
  const peakObservedDelta = Math.max(...deltas.map((d) => Math.abs(d)), Math.abs(deltaLive), 1);
  const absPeakDelta = Math.max(8, Math.ceil(peakObservedDelta * 1.38));
  const minD = -absPeakDelta;
  const maxD = absPeakDelta;
  const spanD = Math.max(2, maxD - minD);

  const toX = (i: number) => padL + (i / Math.max(1, pts.length - 1)) * innerW;
  const toYDelta = (d: number) => padTop + ((maxD - d) / spanD) * innerH;
  const toYSpot = (pct: number) =>
    padTop + ((100 - Math.max(0, Math.min(100, pct))) / 100) * innerH;

  const zeroY = toYDelta(0);
  const bottomY = padTop + innerH;

  const deltaCoords = pts.map((p, i) => ({
    x: toX(i),
    y: toYDelta(p.altMinusMajorPct),
  }));
  const spotCoords = pts.map((p, i) => ({
    x: toX(i),
    y: toYSpot(p.spotSharePct),
  }));

  const deltaGeom = buildSmoothAreaPath(deltaCoords, zeroY, 0.24);
  const spotGeom = buildSmoothAreaPath(spotCoords, bottomY, 0.24);
  const deltaPositiveTone = (activePt?.altMinusMajorPct ?? deltaLive) >= 0;
  const deltaStroke = deltaPositiveTone ? '#10b981' : '#f43f5e';

  const activeTimeStr = activePt
    ? new Date(activePt.timestampMs).toISOString().slice(11, 19) + ' UTC'
    : '--:--:--';

  const deltaFmt = `${deltaLive >= 0 ? '+' : ''}${deltaLive.toFixed(2)}%`;
  const weightedScoreFmt = `${insight.weightedFlowScore >= 0 ? '+' : ''}${insight.weightedFlowScore}`;

  const toggleSeries = (target: 'DELTA' | 'SPOT') => {
    if (target === 'DELTA') {
      if (showDeltaSeries && !showSpotSeries) return;
      setShowDeltaSeries((prev) => !prev);
    } else {
      if (showSpotSeries && !showDeltaSeries) return;
      setShowSpotSeries((prev) => !prev);
    }
  };

  const handleSvgPointer = (clientX: number, rect: DOMRect) => {
    if (pts.length < 2) return;
    const xSvg = ((clientX - rect.left) / Math.max(1, rect.width)) * streamW;
    const rel = Math.max(0, Math.min(1, (xSvg - padL) / Math.max(1, innerW)));
    setHoverIdx(Math.round(rel * (pts.length - 1)));
  };

  return (
    <div
      ref={containerRef}
      data-testid="capital-flow-realtime-chart"
      className="rounded-xl border border-slate-800/80 bg-[#070B12] p-3.5 sm:p-4"
    >
      {/* Top Header & Interactive Mode Switcher */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-100">
            {t('chart.flowStreamTitle')}
          </h3>
          {activePt && (
            <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-400">
              {t('chart.flowSamplesMeta', {
                count: history.length,
                time: activeTimeStr,
              })}
            </p>
          )}
        </div>

        <div className="inline-flex self-start rounded-lg border border-slate-800 bg-[#0E1522] p-0.5 sm:self-auto">
          <button
            type="button"
            onClick={() => setViewMode('FLOW')}
            data-testid="capital-flow-tab-trajectory"
            className={`min-h-[34px] rounded-md px-3 text-xs font-medium transition-colors ${
              viewMode === 'FLOW'
                ? 'bg-cyan-500/20 text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t('chart.flowTabTrajectory')}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('STRUCTURE')}
            data-testid="capital-flow-tab-structure"
            className={`min-h-[34px] rounded-md px-3 text-xs font-medium transition-colors ${
              viewMode === 'STRUCTURE'
                ? 'bg-cyan-500/20 text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t('chart.flowTabStructure')}
          </button>
        </div>
      </div>

      {/* Plain-Language Smart AI Synthesis */}
      <p
        data-testid="capital-flow-insight-summary"
        className="mt-2.5 border-l-2 border-cyan-400/70 pl-3 text-xs leading-relaxed text-slate-200"
      >
        {t(`chart.flowInsight.${insight.rotationDirection}` as Parameters<typeof t>[0], {
          delta: deltaFmt,
        })}
        {' — '}
        <span
          className={
            insight.flowBalanceDirection === 'INFLOW'
              ? 'font-medium text-emerald-400'
              : insight.flowBalanceDirection === 'OUTFLOW'
                ? 'font-medium text-rose-400'
                : 'font-medium text-amber-300'
          }
        >
          {t(`chart.flowInsightFlow.${insight.flowBalanceDirection}` as Parameters<typeof t>[0], {
            score: weightedScoreFmt,
          })}
        </span>
        {' · '}
        <span className="text-cyan-300">
          {t(`chart.flowInsightSpot.${insight.spotBiasDirection}` as Parameters<typeof t>[0], {
            spot: spotShareLive.toFixed(1),
          })}
        </span>
      </p>

      {viewMode === 'FLOW' ? (
        <div className="mt-3.5 grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
          {/* LEFT: Dual-Axis Smooth Rotation & Spot Trajectory */}
          <div className="lg:col-span-7">
            {/* Interactive Legend Controls */}
            <div className="mb-2 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] sm:text-[11px] tabular-nums">
              <button
                type="button"
                onClick={() => toggleSeries('DELTA')}
                aria-pressed={showDeltaSeries}
                className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-md border px-2 py-1 transition-colors ${
                  showDeltaSeries
                    ? 'border-slate-700 bg-[#0E1522] text-slate-100'
                    : 'border-slate-800/70 bg-transparent text-slate-500 opacity-60'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: deltaStroke }}
                />
                <span>{t('chart.flowAltDelta')}</span>
                <span className={deltaPositiveTone ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
                  {deltaFmt}
                </span>
              </button>

              <button
                type="button"
                onClick={() => toggleSeries('SPOT')}
                aria-pressed={showSpotSeries}
                className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-md border px-2 py-1 transition-colors ${
                  showSpotSeries
                    ? 'border-slate-700 bg-[#0E1522] text-slate-100'
                    : 'border-slate-800/70 bg-transparent text-slate-500 opacity-60'
                }`}
              >
                <span className="h-0.5 w-3 border-b-2 border-dashed border-cyan-400" />
                <span>{t('chart.flowSpotShare')}</span>
                <span className="font-semibold text-cyan-300">
                  {(activePt?.spotSharePct ?? spotShareLive).toFixed(1)}%
                </span>
              </button>
            </div>

            {pts.length >= 2 && (
              <svg
                width={streamW}
                height={streamH}
                viewBox={`0 0 ${streamW} ${streamH}`}
                role="img"
                aria-label={t('chart.flowStreamTitle')}
                className="block w-full touch-pan-y cursor-crosshair select-none rounded-lg border border-slate-800/70 bg-[#050910]"
                onPointerDown={(e) => handleSvgPointer(e.clientX, e.currentTarget.getBoundingClientRect())}
                onPointerMove={(e) => handleSvgPointer(e.clientX, e.currentTarget.getBoundingClientRect())}
                onPointerLeave={() => setHoverIdx(null)}
              >
                <defs>
                  <linearGradient id={altPosGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
                  </linearGradient>
                  <linearGradient id={altNegGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.03" />
                    <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.28" />
                  </linearGradient>
                  <linearGradient id={spotAreaGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.16" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {/* Semantic Zones above / below 0% Delta */}
                <rect
                  x={padL}
                  y={padTop}
                  width={innerW}
                  height={Math.max(0, zeroY - padTop)}
                  fill="#10b981"
                  opacity="0.04"
                />
                <rect
                  x={padL}
                  y={zeroY}
                  width={innerW}
                  height={Math.max(0, bottomY - zeroY)}
                  fill="#f43f5e"
                  opacity="0.04"
                />

                {/* Horizontal Grid & Left Delta Labels */}
                <line x1={padL} y1={padTop} x2={streamW - padR} y2={padTop} stroke="#131D2E" strokeWidth="1" />
                <line x1={padL} y1={zeroY} x2={streamW - padR} y2={zeroY} stroke="#334155" strokeDasharray="3 3" strokeWidth="1" />
                <line x1={padL} y1={bottomY} x2={streamW - padR} y2={bottomY} stroke="#131D2E" strokeWidth="1" />

                <text x={padL - 4} y={padTop + 7} textAnchor="end" fill="#10b981" fontSize="9" fontFamily="JetBrains Mono, monospace">
                  +{maxD}%
                </text>
                <text x={padL - 4} y={zeroY + 3} textAnchor="end" fill="#94a3b8" fontSize="9" fontFamily="JetBrains Mono, monospace">
                  0%
                </text>
                <text x={padL - 4} y={bottomY - 1} textAnchor="end" fill="#f43f5e" fontSize="9" fontFamily="JetBrains Mono, monospace">
                  {minD}%
                </text>

                {/* Dedicated Right-Hand Axis for Spot Share % (0% -> 100%) */}
                <text x={streamW - padR + 4} y={padTop + 7} fill="#22d3ee" fontSize="8.5" fontFamily="JetBrains Mono, monospace" opacity="0.85">
                  100%
                </text>
                <text x={streamW - padR + 4} y={zeroY + 3} fill="#22d3ee" fontSize="8.5" fontFamily="JetBrains Mono, monospace" opacity="0.65">
                  50%
                </text>
                <text x={streamW - padR + 4} y={bottomY - 1} fill="#22d3ee" fontSize="8.5" fontFamily="JetBrains Mono, monospace" opacity="0.85">
                  0%
                </text>

                {/* Zone Micro-Context cleanly placed without curve collision */}
                <text x={padL + 6} y={padTop + 10} fill="#34d399" fontSize="8.5" fontFamily="Inter, sans-serif" opacity="0.72">
                  {t('chart.flowZoneAlt')}
                </text>
                <text x={padL + 6} y={zeroY + 12} fill="#fb7185" fontSize="8.5" fontFamily="Inter, sans-serif" opacity="0.68">
                  {t('chart.flowZoneMajor')}
                </text>

                {/* Spot Share % Trajectory (Dedicated 0..100% Right Axis) */}
                {showSpotSeries && (
                  <>
                    <path d={spotGeom.areaPath} fill={`url(#${spotAreaGradId})`} />
                    <path
                      d={spotGeom.linePath}
                      fill="none"
                      stroke="#22d3ee"
                      strokeWidth="1.6"
                      strokeDasharray="4 4"
                      className="animate-flow-dash"
                      opacity="0.9"
                    />
                  </>
                )}

                {/* Δ Alt-Major Trajectory (Left Symmetric Axis) */}
                {showDeltaSeries && (
                  <>
                    <path
                      d={deltaGeom.areaPath}
                      fill={`url(#${deltaPositiveTone ? altPosGradId : altNegGradId})`}
                    />
                    <path
                      d={deltaGeom.linePath}
                      fill="none"
                      stroke={deltaStroke}
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                )}

                {/* Baseline Anchor Ring & Live Interactive Focus */}
                {activePt && (
                  <>
                    <line
                      x1={toX(activeIdx)}
                      y1={padTop}
                      x2={toX(activeIdx)}
                      y2={bottomY}
                      stroke="#64748b"
                      strokeDasharray="2 2"
                      strokeWidth="1"
                    />
                    {showDeltaSeries && (
                      <>
                        <circle
                          cx={toX(0)}
                          cy={toYDelta(pts[0].altMinusMajorPct)}
                          r="2.8"
                          fill="#050910"
                          stroke={deltaStroke}
                          strokeWidth="1.4"
                          opacity="0.8"
                        />
                        {hoverIdx === null && (
                          <circle
                            cx={toX(activeIdx)}
                            cy={toYDelta(activePt.altMinusMajorPct)}
                            r="6"
                            fill={deltaStroke}
                            className="animate-live-ping"
                          />
                        )}
                        <circle
                          cx={toX(activeIdx)}
                          cy={toYDelta(activePt.altMinusMajorPct)}
                          r="3.8"
                          fill={deltaStroke}
                          stroke="#f8fafc"
                          strokeWidth="1.2"
                        />
                      </>
                    )}
                    {showSpotSeries && (
                      <circle
                        cx={toX(activeIdx)}
                        cy={toYSpot(activePt.spotSharePct)}
                        r="3.2"
                        fill="#22d3ee"
                        stroke="#050910"
                        strokeWidth="1.2"
                      />
                    )}
                  </>
                )}

                {/* Bottom Timeline Markers */}
                <text x={padL} y={streamH - 6} fill="#64748b" fontSize="9" fontFamily="JetBrains Mono, monospace">
                  {pts[0] ? new Date(pts[0].timestampMs).toISOString().slice(11, 19) : ''}
                </text>
                <text x={streamW - padR} y={streamH - 6} textAnchor="end" fill="#94a3b8" fontSize="9" fontFamily="JetBrains Mono, monospace">
                  {activeTimeStr}
                </text>
              </svg>
            )}

            {isInitialWarmup && (
              <p className="mt-1.5 text-[11px] text-slate-400">
                {t('chart.flowBaselineNote')}
              </p>
            )}
          </div>

          {/* RIGHT: Proportional Liquidity Allocation + Bipolar Flow Gauges */}
          <div className="space-y-3 lg:col-span-5">
            {/* Stacked Proportional Market Share Bar */}
            {insight.activeVenues.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-300">
                    {t('chart.flowVenueShareTitle')}
                  </span>
                  {snapshot && (
                    <span className="font-mono tabular-nums text-cyan-300">
                      {formatCompactUsd(snapshot.totalVolume24hUsd)}
                    </span>
                  )}
                </div>

                <div
                  className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-900"
                  role="img"
                  aria-label={t('chart.flowVenueShareTitle')}
                >
                  {insight.activeVenues.map((v, idx) => {
                    const color = VENUE_ALLOCATION_COLORS[idx % VENUE_ALLOCATION_COLORS.length];
                    const dim = focusedVenue !== null && focusedVenue !== v.exchange;
                    return (
                      <button
                        key={v.exchange}
                        type="button"
                        onMouseEnter={() => setFocusedVenue(v.exchange)}
                        onMouseLeave={() => setFocusedVenue(null)}
                        onClick={() =>
                          setFocusedVenue((prev) => (prev === v.exchange ? null : v.exchange))
                        }
                        title={`${v.exchange}: ${v.sharePct.toFixed(1)}%`}
                        style={{
                          width: `${Math.max(2, v.sharePct)}%`,
                          backgroundColor: color,
                          opacity: dim ? 0.35 : 0.92,
                        }}
                        className="h-full transition-opacity"
                      />
                    );
                  })}
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] tabular-nums text-slate-400">
                  {insight.activeVenues.slice(0, 4).map((v, idx) => {
                    const color = VENUE_ALLOCATION_COLORS[idx % VENUE_ALLOCATION_COLORS.length];
                    return (
                      <button
                        key={v.exchange}
                        type="button"
                        onMouseEnter={() => setFocusedVenue(v.exchange)}
                        onMouseLeave={() => setFocusedVenue(null)}
                        onClick={() =>
                          setFocusedVenue((prev) => (prev === v.exchange ? null : v.exchange))
                        }
                        className={`inline-flex items-center gap-1 transition-colors ${
                          focusedVenue === v.exchange ? 'text-slate-100' : 'hover:text-slate-200'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-xs"
                          style={{ backgroundColor: color }}
                        />
                        <span className="font-sans">{v.exchange}</span>
                        <span>{v.sharePct.toFixed(1)}%</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Two-Column Header for Disambiguating Share % vs Flow Bias */}
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-1 text-[10px] text-slate-400">
              <span>{t('chart.flowVenueColLeft')}</span>
              <span>{t('chart.flowVenueColRight')}</span>
            </div>

            {/* Active Venues with Zero-Centered Bipolar Flow Meter */}
            <div className="space-y-2.5">
              {insight.activeVenues.map((v) => {
                const bull = v.flowBiasScore >= 0;
                const halfW = Math.min(48, (Math.abs(v.flowBiasScore) / 100) * 48);
                const barX = bull ? 50 : 50 - halfW;
                const isFocused = focusedVenue === v.exchange;
                const dim = focusedVenue !== null && !isFocused;

                return (
                  <div
                    key={v.exchange}
                    onMouseEnter={() => setFocusedVenue(v.exchange)}
                    onMouseLeave={() => setFocusedVenue(null)}
                    className={`rounded-md px-1.5 py-1 transition-colors ${
                      isFocused ? 'bg-slate-800/45' : ''
                    } ${dim ? 'opacity-55' : ''}`}
                  >
                    <div className="flex items-baseline justify-between gap-2 text-[11px]">
                      <div className="min-w-0 truncate">
                        <span className="font-semibold text-slate-100">{v.exchange}</span>
                        <span className="ml-1.5 font-mono text-[10px] tabular-nums text-slate-400">
                          {formatCompactUsd(v.volume24hUsd)} · {v.sharePct.toFixed(1)}%
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-[11px] font-semibold tabular-nums ${
                          bull ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {v.flowBiasScore >= 0 ? '+' : ''}
                        {v.flowBiasScore.toFixed(0)} · {t(getVenueBiasCueKey(v.flowBiasScore) as Parameters<typeof t>[0])}
                      </span>
                    </div>

                    {/* Zero-Centered Bipolar Gauge (-100 <- 0 -> +100) */}
                    <svg
                      className="mt-1 h-2 w-full overflow-hidden rounded bg-slate-900"
                      viewBox="0 0 100 6"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <line x1="50" y1="0" x2="50" y2="6" stroke="#475569" strokeWidth="1.2" />
                      <rect
                        x={barX}
                        y="0.6"
                        width={Math.max(1.5, halfW)}
                        height="4.8"
                        rx="1.2"
                        className={bull ? 'fill-emerald-400' : 'fill-rose-400'}
                      />
                    </svg>
                  </div>
                );
              })}
            </div>

            {/* Trace-Share Venues (<0.2%) listed cleanly without misleading stub bars */}
            {insight.traceVenues.length > 0 && (
              <div className="border-t border-slate-800/70 pt-2 text-[10px] text-slate-400">
                <p className="mb-1 text-slate-500">{t('chart.flowTraceVenues')}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
                  {insight.traceVenues.map((v) => (
                    <span key={v.exchange}>
                      <span className="font-sans text-slate-300">{v.exchange}</span>{' '}
                      <span className={v.flowBiasScore >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {v.flowBiasScore >= 0 ? '+' : ''}
                        {v.flowBiasScore.toFixed(0)}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* STRUCTURE TAB: Direct Spot vs Perp & Majors vs Altcoins Comparative Visuals */
        <div
          data-testid="capital-flow-structure-view"
          className="mt-3.5 grid grid-cols-1 gap-4 md:grid-cols-2"
        >
          {/* Spot vs Perpetual Volume & Premium */}
          <div className="rounded-lg border border-slate-800/75 bg-[#050910] p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">
                {t('chart.flowStructSpotPerp')}
              </span>
              <span className="font-mono tabular-nums text-cyan-300">
                Spot {spotShareLive.toFixed(1)}% · Perp {perpShareLive.toFixed(1)}%
              </span>
            </div>

            <div className="mt-2.5 flex h-3 w-full overflow-hidden rounded-full bg-slate-900">
              <div
                style={{ width: `${Math.max(1.5, Math.min(98.5, spotShareLive))}%` }}
                className="h-full bg-cyan-400"
              />
              <div
                style={{ width: `${Math.max(1.5, Math.min(98.5, perpShareLive))}%` }}
                className="h-full bg-indigo-500/80"
              />
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-slate-800/70 pt-2.5 text-xs">
              <span className="text-slate-400">{t('chart.flowStructSpotLead')}</span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  (snapshot?.spotLeadBiasPct ?? activePt?.spotLeadPct ?? 0) >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {(snapshot?.spotLeadBiasPct ?? activePt?.spotLeadPct ?? 0) >= 0 ? '+' : ''}
                {(snapshot?.spotLeadBiasPct ?? activePt?.spotLeadPct ?? 0).toFixed(2)}%
              </span>
            </div>
          </div>

          {/* Majors vs Altcoins Side-by-Side Bipolar Performance */}
          <div className="rounded-lg border border-slate-800/75 bg-[#050910] p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">
                {t('chart.flowStructMajorsAlts')}
              </span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  deltaLive >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {t('chart.flowAltDelta')} {deltaFmt}
              </span>
            </div>

            <div className="mt-2.5 space-y-2.5 font-mono text-[11px] tabular-nums">
              {[
                {
                  label: t('marketFlow.majorsLabel'),
                  val: snapshot?.majorsNetFlowBiasPct ?? 0,
                },
                {
                  label: t('marketFlow.altsLabel'),
                  val: snapshot?.altcoinsNetFlowBiasPct ?? deltaLive,
                },
              ].map((item) => {
                const pos = item.val >= 0;
                const halfW = Math.min(48, (Math.abs(item.val) / 12) * 48);
                const xPos = pos ? 50 : 50 - halfW;
                return (
                  <div key={item.label}>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-sans text-slate-300">{item.label}</span>
                      <span className={pos ? 'text-emerald-400' : 'text-rose-400'}>
                        {pos ? '+' : ''}
                        {item.val.toFixed(2)}%
                      </span>
                    </div>
                    <svg className="h-2 w-full overflow-hidden rounded bg-slate-900" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                      <line x1="50" y1="0" x2="50" y2="6" stroke="#475569" strokeWidth="1.2" />
                      <rect
                        x={xPos}
                        y="0.5"
                        width={Math.max(1.5, halfW)}
                        height="5"
                        rx="1.2"
                        className={pos ? 'fill-emerald-400' : 'fill-rose-400'}
                      />
                    </svg>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 4. WhalePressureChart — Live Smart Money / Spoof Risk & CVD Divergence
 * ========================================================================== */

export interface WhalePressureSample {
  timestampMs: number;
  smartScore: number;
  riskScore: number;
}

interface WhalePressureChartProps {
  whaleFlow: WhaleCapitalFlowSnapshot;
  history: WhalePressureSample[];
}

export const WhalePressureChart: React.FC<WhalePressureChartProps> = ({
  whaleFlow,
  history,
}) => {
  const { t } = useI18n();
  const [containerRef, width] = useContainerWidth(540);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const uid = useId().replace(/:/g, '');
  const smartAreaId = `whaleSmartArea-${uid}`;
  const riskAreaId = `whaleRiskArea-${uid}`;

  const svgW = Math.max(240, Math.floor(width > 560 ? width * 0.56 : width));
  const svgH = 136;
  const padL = 28;
  const padR = 10;
  const padTop = 14;
  const padBot = 20;
  const innerW = Math.max(80, svgW - padL - padR);
  const innerH = svgH - padTop - padBot;

  const pts = history.length >= 2 ? history : history.length === 1 ? [history[0], history[0]] : [];
  const activeIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < pts.length ? hoverIdx : pts.length - 1;
  const activePt = pts[activeIdx] ?? null;

  const toX = (i: number) => padL + (i / Math.max(1, pts.length - 1)) * innerW;
  const toY = (score: number) => padTop + ((100 - Math.max(0, Math.min(100, score))) / 100) * innerH;
  const bottomY = padTop + innerH;

  const smartGeom = buildSmoothAreaPath(
    pts.map((p, i) => ({ x: toX(i), y: toY(p.smartScore) })),
    bottomY,
    0.22,
  );
  const riskGeom = buildSmoothAreaPath(
    pts.map((p, i) => ({ x: toX(i), y: toY(p.riskScore) })),
    bottomY,
    0.22,
  );

  const takerBiasVal = whaleFlow.takerBuyPct !== null ? (whaleFlow.takerBuyPct - 50) * 2 : 0;
  const smartSpreadVal =
    whaleFlow.smartVsRetailSpread !== null
      ? Math.max(-100, Math.min(100, whaleFlow.smartVsRetailSpread * 40))
      : 0;
  const wallImbPct = whaleFlow.spoofAnalysis.wallImbalanceRatio * 100;
  const maxAbsPressure = 100;

  return (
    <div
      ref={containerRef}
      data-testid="whale-pressure-chart"
      className="mt-3 rounded-lg border border-slate-800/80 bg-[#070B12] p-3"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-slate-200">{t('chart.whaleStreamTitle')}</span>
        {activePt && (
          <div className="flex items-center gap-3 font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              {t('chart.whaleSmartLine')} {activePt.smartScore}/100
            </span>
            <span className="inline-flex items-center gap-1.5 text-rose-400">
              <span className="h-2 w-2 rounded-full bg-rose-400" />
              {t('chart.whaleRiskLine')} {activePt.riskScore}/100
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-center">
        {/* Live Smart Money vs Spoof Risk Trajectory */}
        <div className="md:col-span-7">
          {pts.length >= 2 && (
            <svg
              width={svgW}
              height={svgH}
              viewBox={`0 0 ${svgW} ${svgH}`}
              role="img"
              aria-label={t('chart.whaleStreamTitle')}
              className="block w-full cursor-crosshair select-none rounded-md border border-slate-800/60 bg-[#050910]"
              onPointerMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const xSvg = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
                const rel = Math.max(0, Math.min(1, (xSvg - padL) / Math.max(1, innerW)));
                setHoverIdx(Math.round(rel * (pts.length - 1)));
              }}
              onPointerLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id={smartAreaId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity="0.26" />
                  <stop offset="100%" stopColor="#10b981" stopOpacity="0.01" />
                </linearGradient>
                <linearGradient id={riskAreaId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.2" />
                  <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {[25, 50, 75].map((lvl) => {
                const y = toY(lvl);
                return (
                  <g key={lvl}>
                    <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#131D2E" strokeDasharray="2 3" strokeWidth="1" />
                    <text x="3" y={y + 3} fill="#64748b" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
                      {lvl}
                    </text>
                  </g>
                );
              })}

              <path d={riskGeom.areaPath} fill={`url(#${riskAreaId})`} />
              <path d={riskGeom.linePath} fill="none" stroke="#f43f5e" strokeWidth="1.65" opacity="0.9" />
              <path d={smartGeom.areaPath} fill={`url(#${smartAreaId})`} />
              <path d={smartGeom.linePath} fill="none" stroke="#10b981" strokeWidth="2.1" />

              {activePt && (
                <>
                  <line
                    x1={toX(activeIdx)}
                    y1={padTop}
                    x2={toX(activeIdx)}
                    y2={bottomY}
                    stroke="#64748b"
                    strokeDasharray="2 2"
                    strokeWidth="1"
                  />
                  {hoverIdx === null && (
                    <circle cx={toX(activeIdx)} cy={toY(activePt.smartScore)} r="5" fill="#10b981" className="animate-live-ping" />
                  )}
                  <circle cx={toX(activeIdx)} cy={toY(activePt.smartScore)} r="3.4" fill="#10b981" stroke="#f8fafc" strokeWidth="1" />
                  <circle cx={toX(activeIdx)} cy={toY(activePt.riskScore)} r="3.2" fill="#f43f5e" stroke="#070B12" strokeWidth="1" />
                </>
              )}

              <text x={padL} y={svgH - 5} fill="#64748b" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
                {pts[0] ? new Date(pts[0].timestampMs).toISOString().slice(11, 19) : ''}
              </text>
              <text x={svgW - padR} y={svgH - 5} textAnchor="end" fill="#94a3b8" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
                {activePt ? `${new Date(activePt.timestampMs).toISOString().slice(11, 19)} UTC` : ''}
              </text>
            </svg>
          )}
        </div>

        {/* Diverging Taker Aggression, Top/Retail L/S Spread & L2 Wall Pressure Bars */}
        <div className="space-y-2.5 md:col-span-5">
          {[
            {
              label: t('chart.whaleTakerBuy'),
              val: takerBiasVal,
              rawText: whaleFlow.takerBuyPct !== null ? `${whaleFlow.takerBuyPct.toFixed(1)}%` : 'N/A',
              color: takerBiasVal >= 0 ? 'fill-emerald-400' : 'fill-rose-400',
              textCls: takerBiasVal >= 0 ? 'text-emerald-400' : 'text-rose-400',
            },
            {
              label: t('chart.whaleSmartRetail'),
              val: smartSpreadVal,
              rawText:
                whaleFlow.smartVsRetailSpread !== null
                  ? `${whaleFlow.smartVsRetailSpread >= 0 ? '+' : ''}${whaleFlow.smartVsRetailSpread.toFixed(2)}`
                  : 'N/A',
              color: smartSpreadVal >= 0 ? 'fill-cyan-400' : 'fill-amber-400',
              textCls: smartSpreadVal >= 0 ? 'text-cyan-300' : 'text-amber-300',
            },
            {
              label: t('chart.whaleWallBalance'),
              val: wallImbPct,
              rawText: `${wallImbPct >= 0 ? '+' : ''}${wallImbPct.toFixed(1)}%`,
              color: wallImbPct >= 0 ? 'fill-emerald-400' : 'fill-rose-400',
              textCls: wallImbPct >= 0 ? 'text-emerald-400' : 'text-rose-400',
            },
          ].map((row) => {
            const pctWidth = Math.min(48, (Math.abs(row.val) / maxAbsPressure) * 48);
            const xPos = row.val >= 0 ? 50 : 50 - pctWidth;
            return (
              <div key={row.label} className="font-mono text-[11px] tabular-nums">
                <div className="mb-0.5 flex items-center justify-between gap-2">
                  <span className="truncate font-sans text-slate-300">{row.label}</span>
                  <span className={`shrink-0 font-semibold ${row.textCls}`}>{row.rawText}</span>
                </div>
                <svg className="h-2 w-full overflow-hidden rounded bg-slate-900" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                  <line x1="50" y1="0" x2="50" y2="6" stroke="#475569" strokeWidth="1.1" />
                  <rect x={xPos} y="0.5" width={Math.max(1.5, pctWidth)} height="5" rx="1.2" className={row.color} />
                </svg>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 5. AgentCouncilVotesChart — 19-Agent Consensus & Department Performance
 * ========================================================================== */

interface AgentCouncilVotesChartProps {
  agents: AgentState[];
  latestSignal: TradingSignal | null;
}

export const AgentCouncilVotesChart: React.FC<AgentCouncilVotesChartProps> = ({
  agents,
  latestSignal,
}) => {
  const { t } = useI18n();
  const stats = useMemo(
    () => computeAgentCouncilChartStats(agents, latestSignal),
    [agents, latestSignal],
  );

  const totalW = Math.max(0.01, stats.bullWeight + stats.bearWeight + stats.holdWeight);
  const bullPct = (stats.bullWeight / totalW) * 100;
  const bearPct = (stats.bearWeight / totalW) * 100;
  const holdPct = Math.max(0, 100 - bullPct - bearPct);

  return (
    <div
      data-testid="agent-council-chart"
      className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
        <h3 className="font-display text-sm font-semibold text-slate-100">
          {t('chart.councilTitle')}
        </h3>
        {stats.totalVotes > 0 && (
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
            <span className="text-emerald-400">
              {t('chart.councilBull')} {bullPct.toFixed(0)}%
            </span>
            <span className="text-rose-400">
              {t('chart.councilBear')} {bearPct.toFixed(0)}%
            </span>
            <span className="text-slate-400">
              {t('chart.councilHold')} {holdPct.toFixed(0)}%
            </span>
          </div>
        )}
      </div>

      {/* Weighted Stance Stacked Meter */}
      {stats.totalVotes > 0 && (
        <div className="mt-3">
          <svg className="h-3 w-full overflow-hidden rounded-full bg-slate-900" viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label={t('chart.councilTitle')}>
            <rect x="0" y="0" width={bullPct} height="6" className="fill-emerald-500" />
            <rect x={bullPct} y="0" width={holdPct} height="6" className="fill-slate-600" />
            <rect x={bullPct + holdPct} y="0" width={bearPct} height="6" className="fill-rose-500" />
          </svg>
        </div>
      )}

      {/* 7-Department Agent Win-Rate & Readiness Chart */}
      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
        {stats.departments.map((dept) => {
          const onlinePct = dept.total > 0 ? (dept.online / dept.total) * 100 : 0;
          const deptLabel = t(`agents.cat.${dept.category}` as Parameters<typeof t>[0]) || dept.category;
          return (
            <div
              key={dept.category}
              className="rounded-lg border border-slate-800/75 bg-[#070B12] p-2.5 tabular-nums"
            >
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <span className="truncate font-medium text-slate-200">{deptLabel}</span>
                <span className="shrink-0 font-mono text-[10px] font-semibold text-cyan-300">
                  {dept.online}/{dept.total}
                </span>
              </div>
              <p className="mt-1 font-mono text-xs font-semibold text-emerald-400">
                {dept.avgHealthPct.toFixed(0)}%
              </p>
              <svg className="mt-1.5 h-1.5 w-full overflow-hidden rounded bg-slate-800" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                <rect x="0" y="0" width={dept.avgHealthPct} height="4" className="fill-cyan-400" />
                <rect x="0" y="0" width={onlinePct} height="1.5" className="fill-emerald-400" />
              </svg>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ============================================================================
 * 6. WhaleTransferFlowChart — Real-Time On-Chain Inflow/Outflow & Bubble Map
 * ========================================================================== */

interface WhaleTransferFlowChartProps {
  buckets: WhaleTransferFlowBucket[];
  transfers: OnChainWhaleTransfer[];
  mode: 'FLOW' | 'SCATTER';
  onChangeMode: (mode: 'FLOW' | 'SCATTER') => void;
  onSelectTransfer?: (transfer: OnChainWhaleTransfer) => void;
}

export const WhaleTransferFlowChart: React.FC<WhaleTransferFlowChartProps> = ({
  buckets,
  transfers,
  mode,
  onChangeMode,
  onSelectTransfer,
}) => {
  const { t } = useI18n();
  const [containerRef, width] = useContainerWidth(680);
  const [hoverBucketIdx, setHoverBucketIdx] = useState<number | null>(null);
  const [hoverTxId, setHoverTxId] = useState<string | null>(null);

  const svgW = Math.max(300, width - 24);
  const svgH = 196;
  const padL = 48;
  const padR = 14;
  const padTop = 16;
  const padBot = 24;
  const innerW = Math.max(120, svgW - padL - padR);
  const innerH = svgH - padTop - padBot;

  const hasFlowData = buckets.some(
    (b) => b.bullishFlowUsd > 0 || b.bearishFlowUsd > 0 || b.neutralMoveUsd > 0,
  );

  // Diverging flow bar scale
  const maxBarUsd = useMemo(() => {
    let peak = 100_000;
    for (const b of buckets) {
      peak = Math.max(peak, b.bullishFlowUsd, b.bearishFlowUsd, b.neutralMoveUsd * 0.65);
    }
    return peak * 1.15;
  }, [buckets]);

  const cumulativeNetSeries = useMemo(() => {
    let running = 0;
    return buckets.map((b) => {
      running += b.netPressureUsd;
      return running;
    });
  }, [buckets]);

  const maxAbsCum = useMemo(() => {
    let peak = maxBarUsd * 0.5;
    for (const v of cumulativeNetSeries) {
      peak = Math.max(peak, Math.abs(v));
    }
    return peak * 1.15;
  }, [cumulativeNetSeries, maxBarUsd]);

  const zeroY = padTop + innerH / 2;
  const halfH = innerH / 2 - 4;
  const bucketStep = innerW / Math.max(1, buckets.length);
  const barW = Math.max(6, Math.min(26, bucketStep * 0.54));

  const cumLineD = useMemo(() => {
    if (buckets.length === 0) return '';
    return buckets
      .map((_, i) => {
        const cx = padL + (i + 0.5) * bucketStep;
        const val = cumulativeNetSeries[i] ?? 0;
        const cy = zeroY - (val / Math.max(1, maxAbsCum)) * halfH;
        return `${i === 0 ? 'M' : 'L'}${cx.toFixed(1)},${cy.toFixed(1)}`;
      })
      .join(' ');
  }, [buckets, bucketStep, cumulativeNetSeries, maxAbsCum, zeroY, halfH, padL]);

  const activeBucketIdx =
    hoverBucketIdx !== null && hoverBucketIdx >= 0 && hoverBucketIdx < buckets.length
      ? hoverBucketIdx
      : buckets.length - 1;
  const activeBucket = buckets[activeBucketIdx] ?? null;

  // Scatter geometry (log10 USD from $50K to $50M)
  const scatterPoints = useMemo(() => {
    const visible = transfers.slice(0, 60);
    if (visible.length === 0) return [];
    const timestamps = visible.map((tr) => tr.timestampMs);
    const minT = Math.min(...timestamps);
    const maxT = Math.max(...timestamps);
    const timeSpan = Math.max(60_000, maxT - minT);
    const logMin = Math.log10(45_000);
    const logMax = Math.log10(50_000_000);

    return visible.map((tr) => {
      const xNorm = maxT === minT ? 0.5 : (tr.timestampMs - minT) / timeSpan;
      const logVal = Math.max(logMin, Math.min(logMax, Math.log10(Math.max(45_000, tr.amountUsd))));
      const yNorm = (logVal - logMin) / (logMax - logMin);
      const r = 4.5 + yNorm * 8.5;
      const cx = padL + 8 + xNorm * Math.max(20, innerW - 16);
      const cy = padTop + innerH - 8 - yNorm * Math.max(20, innerH - 16);
      return { tr, cx, cy, r };
    });
  }, [transfers, innerW, innerH, padL, padTop]);

  const hoveredScatter =
    scatterPoints.find((p) => p.tr.id === hoverTxId) ?? scatterPoints[0] ?? null;

  return (
    <div
      ref={containerRef}
      data-testid="whale-transfer-flow-chart"
      className="rounded-lg border border-slate-800/80 bg-[#070B12] p-3"
    >
      {/* Header + Mode Switcher */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-md border border-slate-800 bg-[#0E1522] p-0.5">
            <button
              type="button"
              onClick={() => onChangeMode('FLOW')}
              data-testid="whale-tx-chart-tab-flow"
              className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                mode === 'FLOW'
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t('whaleTx.chart.tabFlow')}
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('SCATTER')}
              data-testid="whale-tx-chart-tab-scatter"
              className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                mode === 'SCATTER'
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t('whaleTx.chart.tabScatter')}
            </button>
          </div>

          {mode === 'FLOW' ? (
            <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-emerald-400" />
                {t('whaleTx.chart.bullLabel')}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-rose-400" />
                {t('whaleTx.chart.bearLabel')}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-3 bg-cyan-400" />
                {t('whaleTx.chart.netLine')}
              </span>
            </div>
          ) : (
            <span className="text-[10px] text-slate-400">{t('whaleTx.chart.scatterHint')}</span>
          )}
        </div>

        {/* Live Hovered Inspection Readout */}
        {mode === 'FLOW' && activeBucket && (
          <div className="flex flex-wrap items-center gap-2.5 font-mono tabular-nums text-[11px]">
            <span className="text-slate-400">{activeBucket.label} UTC</span>
            <span className="text-emerald-400">+{formatCompactTransferUsd(activeBucket.bullishFlowUsd)}</span>
            <span className="text-rose-400">-{formatCompactTransferUsd(activeBucket.bearishFlowUsd)}</span>
            <span className={activeBucket.netPressureUsd >= 0 ? 'text-cyan-300 font-semibold' : 'text-amber-300 font-semibold'}>
              Net {activeBucket.netPressureUsd >= 0 ? '+' : '-'}
              {formatCompactTransferUsd(Math.abs(activeBucket.netPressureUsd))}
            </span>
          </div>
        )}

        {mode === 'SCATTER' && hoveredScatter && (
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-[11px]">
            <span className="font-semibold text-slate-100">
              {hoveredScatter.tr.amountAsset.toLocaleString('en-US', {
                maximumFractionDigits: hoveredScatter.tr.amountAsset >= 100 ? 0 : 2,
              })}{' '}
              {hoveredScatter.tr.asset} ({formatCompactTransferUsd(hoveredScatter.tr.amountUsd)})
            </span>
            <span className="text-slate-400">
              {hoveredScatter.tr.fromVenue ?? hoveredScatter.tr.fromLabel} →{' '}
              {hoveredScatter.tr.toVenue ?? hoveredScatter.tr.toLabel}
            </span>
          </div>
        )}
      </div>

      {/* Main Chart Body */}
      {mode === 'FLOW' ? (
        !hasFlowData ? (
          <div className="flex h-[196px] items-center justify-center text-xs text-slate-400">
            {t('whaleTx.chart.empty')}
          </div>
        ) : (
          <svg
            width={svgW}
            height={svgH}
            viewBox={`0 0 ${svgW} ${svgH}`}
            role="img"
            aria-label={t('whaleTx.chart.tabFlow')}
            className="block w-full cursor-crosshair select-none"
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const xSvg = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
              const idx = Math.floor((xSvg - padL) / Math.max(1, bucketStep));
              if (idx >= 0 && idx < buckets.length) setHoverBucketIdx(idx);
            }}
            onPointerLeave={() => setHoverBucketIdx(null)}
          >
            {/* Reference Lines */}
            <line x1={padL} y1={padTop + 4} x2={svgW - padR} y2={padTop + 4} stroke="#131D2E" strokeWidth="1" />
            <line x1={padL} y1={zeroY} x2={svgW - padR} y2={zeroY} stroke="#334155" strokeDasharray="3 3" strokeWidth="1" />
            <line x1={padL} y1={padTop + innerH - 4} x2={svgW - padR} y2={padTop + innerH - 4} stroke="#131D2E" strokeWidth="1" />

            <text x="2" y={padTop + 9} fill="#10b981" fontSize="9" fontFamily="JetBrains Mono, monospace">
              +{formatCompactTransferUsd(maxBarUsd)}
            </text>
            <text x="2" y={zeroY + 3} fill="#64748b" fontSize="9" fontFamily="JetBrains Mono, monospace">
              $0
            </text>
            <text x="2" y={padTop + innerH - 1} fill="#f43f5e" fontSize="9" fontFamily="JetBrains Mono, monospace">
              -{formatCompactTransferUsd(maxBarUsd)}
            </text>

            {/* Diverging Bars + Neutral Move Activity Backdrop */}
            {buckets.map((b, i) => {
              const cx = padL + (i + 0.5) * bucketStep;
              const bullH = Math.max(b.bullishFlowUsd > 0 ? 3 : 0, (b.bullishFlowUsd / Math.max(1, maxBarUsd)) * halfH);
              const bearH = Math.max(b.bearishFlowUsd > 0 ? 3 : 0, (b.bearishFlowUsd / Math.max(1, maxBarUsd)) * halfH);
              const neutralH = Math.max(
                b.neutralMoveUsd > 0 ? 4 : 0,
                (b.neutralMoveUsd * 0.65 / Math.max(1, maxBarUsd)) * halfH,
              );
              const isSelected = i === activeBucketIdx;

              return (
                <g key={b.bucketStartMs}>
                  {isSelected && (
                    <rect
                      x={padL + i * bucketStep + 1}
                      y={padTop}
                      width={Math.max(4, bucketStep - 2)}
                      height={innerH}
                      fill="#1e293b"
                      opacity="0.35"
                      rx="3"
                    />
                  )}
                  {neutralH > 0 && (
                    <rect
                      x={cx - (barW * 0.7) / 2}
                      y={zeroY - neutralH / 2}
                      width={Math.max(3, barW * 0.7)}
                      height={neutralH}
                      rx="2"
                      fill="#38bdf8"
                      opacity={isSelected ? 0.42 : 0.24}
                    />
                  )}
                  {bullH > 0 && (
                    <rect
                      x={cx - barW / 2}
                      y={zeroY - bullH}
                      width={barW}
                      height={bullH}
                      rx="2"
                      fill={isSelected ? '#34d399' : '#10b981'}
                      opacity={isSelected ? 0.95 : 0.78}
                    />
                  )}
                  {bearH > 0 && (
                    <rect
                      x={cx - barW / 2}
                      y={zeroY}
                      width={barW}
                      height={bearH}
                      rx="2"
                      fill={isSelected ? '#fb7185' : '#f43f5e'}
                      opacity={isSelected ? 0.95 : 0.78}
                    />
                  )}
                  {(i === 0 || i === buckets.length - 1 || i % 3 === 0) && (
                    <text
                      x={cx}
                      y={svgH - 6}
                      textAnchor="middle"
                      fill={isSelected ? '#e2e8f0' : '#64748b'}
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {b.label}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Cumulative Net Smart Pressure Polyline */}
            {cumLineD && (
              <path
                d={cumLineD}
                fill="none"
                stroke="#22d3ee"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {activeBucket && (
              <>
                {hoverBucketIdx === null && (
                  <circle
                    cx={padL + (activeBucketIdx + 0.5) * bucketStep}
                    cy={
                      zeroY -
                      ((cumulativeNetSeries[activeBucketIdx] ?? 0) / Math.max(1, maxAbsCum)) * halfH
                    }
                    r="5.5"
                    fill="#22d3ee"
                    className="animate-live-ping"
                  />
                )}
                <circle
                  cx={padL + (activeBucketIdx + 0.5) * bucketStep}
                  cy={
                    zeroY -
                    ((cumulativeNetSeries[activeBucketIdx] ?? 0) / Math.max(1, maxAbsCum)) * halfH
                  }
                  r="3.8"
                  fill="#22d3ee"
                  stroke="#070B12"
                  strokeWidth="1.4"
                />
              </>
            )}
          </svg>
        )
      ) : scatterPoints.length === 0 ? (
        <div className="flex h-[196px] items-center justify-center text-xs text-slate-400">
          {t('whaleTx.chart.empty')}
        </div>
      ) : (
        <svg
          width={svgW}
          height={svgH}
          viewBox={`0 0 ${svgW} ${svgH}`}
          role="img"
          aria-label={t('whaleTx.chart.tabScatter')}
          className="block w-full select-none"
        >
          {[
            { usd: '$10M', val: 10_000_000 },
            { usd: '$1M', val: 1_000_000 },
            { usd: '$100K', val: 100_000 },
          ].map((lvl) => {
            const logMin = Math.log10(45_000);
            const logMax = Math.log10(50_000_000);
            const yNorm = (Math.log10(lvl.val) - logMin) / (logMax - logMin);
            const y = padTop + innerH - 8 - yNorm * Math.max(20, innerH - 16);
            return (
              <g key={lvl.usd}>
                <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#131D2E" strokeDasharray="2 3" strokeWidth="1" />
                <text x="2" y={y + 3} fill="#64748b" fontSize="9" fontFamily="JetBrains Mono, monospace">
                  {lvl.usd}
                </text>
              </g>
            );
          })}

          {scatterPoints.map(({ tr, cx, cy, r }) => {
            const isBear =
              tr.impact === 'BEARISH_SELL_PRESSURE' || tr.impact === 'BEARISH_LIQUIDITY_DRAIN';
            const isBull =
              tr.impact === 'BULLISH_COLD_ACCUMULATION' || tr.impact === 'BULLISH_BUYING_POWER';
            const fill = isBear ? '#f43f5e' : isBull ? '#10b981' : '#38bdf8';
            const isHovered = hoveredScatter?.tr.id === tr.id;
            return (
              <g
                key={tr.id}
                className="cursor-pointer"
                onMouseEnter={() => setHoverTxId(tr.id)}
                onClick={() => onSelectTransfer?.(tr)}
              >
                {tr.confirmations === 0 && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r + 3}
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                  />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={isHovered ? r + 1.5 : r}
                  fill={fill}
                  fillOpacity={isHovered ? 0.92 : 0.62}
                  stroke={isHovered ? '#f8fafc' : fill}
                  strokeWidth={isHovered ? 1.5 : 1}
                />
              </g>
            );
          })}

          <text x={padL} y={svgH - 6} fill="#64748b" fontSize="9" fontFamily="JetBrains Mono, monospace">
            {scatterPoints.length > 0
              ? new Date(Math.min(...scatterPoints.map((p) => p.tr.timestampMs)))
                  .toISOString()
                  .slice(11, 19) + ' UTC'
              : ''}
          </text>
          <text x={svgW - padR} y={svgH - 6} textAnchor="end" fill="#94a3b8" fontSize="9" fontFamily="JetBrains Mono, monospace">
            {scatterPoints.length > 0
              ? new Date(Math.max(...scatterPoints.map((p) => p.tr.timestampMs)))
                  .toISOString()
                  .slice(11, 19) + ' UTC'
              : ''}
          </text>
        </svg>
      )}
    </div>
  );
};
