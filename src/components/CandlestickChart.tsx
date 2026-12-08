import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import {
  computeCandleVwapBands,
  computeCandleVwapSeries,
  computeChartPriceDomain,
  computeEmaSeries,
  computeOrderGeometrySummary,
  formatCandleAxisTime,
  formatChartPrice,
  formatCompactVolume,
  resolveAxisLabelsNonOverlapping,
  type AxisLabelItem,
} from '../engine/chartGeometry';
import {
  computeBollingerSeries,
  computeRsiSeries,
  formatBarCloseCountdown,
} from '../engine/realtimeCharts';
import type { Candle, TechnicalIndicators } from '../engine/types';
import { useI18n } from '../i18n/I18nContext';

interface CandlestickChartProps {
  candles: Candle[];
  indicators: TechnicalIndicators | null;
  interval?: string;
  livePrice?: number;
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  longLiqZone?: number | null;
  shortLiqZone?: number | null;
}

const ZOOM_STEPS = [24, 36, 52, 72, 96, 128];

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  indicators,
  interval = '1h',
  livePrice,
  entryPrice,
  stopLoss,
  takeProfit,
  longLiqZone,
  shortLiqZone,
}) => {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [containerWidth, setContainerWidth] = useState<number>(760);
  const [zoomIdx, setZoomIdx] = useState<number>(2); // default 52 bars for crystal-clear candle bodies
  const [panRightBars, setPanRightBars] = useState<number>(0);
  const [expanded, setExpanded] = useState<boolean>(false);

  const [showEma, setShowEma] = useState<boolean>(true);
  const [showVwap, setShowVwap] = useState<boolean>(true);
  const [showVwapBand, setShowVwapBand] = useState<boolean>(false);
  const [showBollinger, setShowBollinger] = useState<boolean>(false);
  const [showRsi, setShowRsi] = useState<boolean>(true);
  const [showVolume, setShowVolume] = useState<boolean>(true);
  const [showLiq, setShowLiq] = useState<boolean>(true);
  const [showLevels, setShowLevels] = useState<boolean>(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startPan: number } | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setContainerWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.round(entry.contentRect.width);
        if (w > 0) setContainerWidth(w);
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Clamp pan offset if total candles shrinks
  const requestedCount = ZOOM_STEPS[zoomIdx] ?? 52;
  const maxPan = Math.max(0, candles.length - Math.min(candles.length, requestedCount));
  const clampedPan = Math.min(panRightBars, maxPan);
  const endIndex = candles.length - clampedPan;
  const startIndex = Math.max(0, endIndex - requestedCount);
  const visible = useMemo(
    () => candles.slice(startIndex, endIndex),
    [candles, startIndex, endIndex],
  );

  // Compute EMA 9 / EMA 21 / VWAP / Bollinger(20,2) / RSI(14) across full candles then slice to visible for warmup accuracy
  const {
    visibleEma9,
    visibleEma21,
    visibleVwap,
    visibleVwapBandUpper,
    visibleVwapBandLower,
    visibleBbUpper,
    visibleBbLower,
    visibleRsi,
  } = useMemo(() => {
    if (candles.length === 0) {
      return {
        visibleEma9: [],
        visibleEma21: [],
        visibleVwap: [],
        visibleVwapBandUpper: [],
        visibleVwapBandLower: [],
        visibleBbUpper: [],
        visibleBbLower: [],
        visibleRsi: [],
      };
    }
    const closes = candles.map((c) => c.close);
    const e9 = computeEmaSeries(closes, 9);
    const e21 = computeEmaSeries(closes, 21);
    const vwBands = computeCandleVwapBands(candles, 20, 1.5);
    const bb = computeBollingerSeries(closes, 20, 2);
    const rsi = computeRsiSeries(closes, 14);
    return {
      visibleEma9: e9.slice(startIndex, endIndex),
      visibleEma21: e21.slice(startIndex, endIndex),
      visibleVwap: vwBands.vwap.slice(startIndex, endIndex),
      visibleVwapBandUpper: vwBands.upper.slice(startIndex, endIndex),
      visibleVwapBandLower: vwBands.lower.slice(startIndex, endIndex),
      visibleBbUpper: bb.upper.slice(startIndex, endIndex),
      visibleBbLower: bb.lower.slice(startIndex, endIndex),
      visibleRsi: rsi.slice(startIndex, endIndex),
    };
  }, [candles, startIndex, endIndex]);

  const domain = useMemo(
    () =>
      computeChartPriceDomain({
        candles: visible,
        livePrice: clampedPan === 0 ? livePrice : undefined,
        entryPrice,
        stopLoss,
        takeProfit,
        longLiqZone,
        shortLiqZone,
        includeLevels: showLevels,
        includeLiqZones: showLiq,
      }),
    [
      visible,
      clampedPan,
      livePrice,
      entryPrice,
      stopLoss,
      takeProfit,
      longLiqZone,
      shortLiqZone,
      showLevels,
      showLiq,
    ],
  );

  const orderSummary = useMemo(
    () =>
      computeOrderGeometrySummary({
        entryPrice,
        stopLoss,
        takeProfit,
        livePrice,
      }),
    [entryPrice, stopLoss, takeProfit, livePrice],
  );

  if (visible.length === 0) {
    return (
      <div
        ref={containerRef}
        className="flex h-72 items-center justify-center rounded-xl border border-slate-800 bg-[#080D16] text-xs text-slate-400"
      >
        {t('scanner.chart.loading')}
      </div>
    );
  }

  // Responsive pixel geometry matching actual rendered container width -> 1:1 sharp typography
  const svgWidth = Math.max(320, containerWidth);
  const isCompact = svgWidth < 540;
  const baseH = isCompact ? (expanded ? 420 : 310) : expanded ? 500 : 380;
  const rsiExtraH = showRsi ? (isCompact ? 56 : 64) : 0;
  const svgHeight = baseH + rsiExtraH;

  const padLeft = 8;
  const padRight = isCompact ? 86 : 108;
  const padTop = 14;
  const padBottom = 22;
  const plotLeft = padLeft;
  const plotRight = svgWidth - padRight;
  const chartW = Math.max(120, plotRight - plotLeft);
  const totalPlotH = svgHeight - padTop - padBottom;
  const rsiPaneH = showRsi ? (isCompact ? 48 : 56) : 0;
  const rsiGap = showRsi ? 8 : 0;
  const volPaneH = showVolume ? Math.max(34, Math.round(totalPlotH * 0.14)) : 0;
  const volGap = showVolume ? 8 : 0;
  const priceH = Math.max(120, totalPlotH - volPaneH - volGap - rsiPaneH - rsiGap);
  const priceBottomY = padTop + priceH;
  const volTopY = priceBottomY + volGap;
  const volBottomY = volTopY + volPaneH;
  const rsiTopY = (showVolume ? volBottomY : priceBottomY) + rsiGap;
  const rsiBottomY = rsiTopY + rsiPaneH;
  const gridBottomY = showRsi ? rsiBottomY : showVolume ? volBottomY : priceBottomY;

  const toY = (p: number) =>
    padTop + ((domain.yMax - p) / Math.max(1e-12, domain.yMax - domain.yMin)) * priceH;

  const stepX = chartW / visible.length;
  const candleW = Math.max(2.5, Math.min(13, stepX * 0.64));
  const volW = Math.max(2, Math.min(12, stepX * 0.62));

  const maxVol = Math.max(1e-9, ...visible.map((c) => c.volume || 0));

  // Period high/low markers
  let highIdx = 0;
  let lowIdx = 0;
  for (let i = 1; i < visible.length; i += 1) {
    if (visible[i].high > visible[highIdx].high) highIdx = i;
    if (visible[i].low < visible[lowIdx].low) lowIdx = i;
  }

  const activeIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visible.length
      ? hoverIdx
      : visible.length - 1;
  const inspectedCandle = visible[activeIdx];
  const inspectedChangePct =
    inspectedCandle.open > 0
      ? ((inspectedCandle.close - inspectedCandle.open) / inspectedCandle.open) * 100
      : 0;
  const inspectedBull = inspectedCandle.close >= inspectedCandle.open;
  const activeEma9 = visibleEma9[activeIdx] ?? inspectedCandle.close;
  const activeEma21 = visibleEma21[activeIdx] ?? inspectedCandle.close;
  const activeVwap = visibleVwap[activeIdx] ?? indicators?.vwap ?? inspectedCandle.close;
  const activeBbUpper = visibleBbUpper[activeIdx] ?? inspectedCandle.high;
  const activeBbLower = visibleBbLower[activeIdx] ?? inspectedCandle.low;
  const activeRsi = visibleRsi[activeIdx] ?? indicators?.rsi14 ?? 50;
  const closeCountdown = formatBarCloseCountdown(nowMs, interval);

  const buildPolyline = (series: number[]) =>
    series
      .map((val, i) => {
        const x = plotLeft + i * stepX + stepX / 2;
        const y = Math.max(padTop, Math.min(priceBottomY, toY(val)));
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  // Build right-axis level badges and resolve collisions cleanly
  const rightLevelCandidates: Omit<AxisLabelItem, 'resolvedY'>[] = [];
  const leftTagCandidates: Omit<AxisLabelItem, 'resolvedY'>[] = [];

  if (showLevels && entryPrice && entryPrice > 0 && entryPrice >= domain.yMin && entryPrice <= domain.yMax) {
    const anchorY = toY(entryPrice);
    rightLevelCandidates.push({
      id: 'entry',
      anchorY,
      priority: 90,
      text: formatChartPrice(entryPrice, domain.decimals),
      subText: 'ENT',
      color: '#67e8f9',
      bgColor: '#083344',
      borderColor: '#06b6d4',
    });
    leftTagCandidates.push({
      id: 'entry-left',
      anchorY,
      priority: 90,
      text: orderSummary.side ? `ENTRY · ${orderSummary.side}` : 'ENTRY',
      color: '#67e8f9',
      bgColor: '#082f49',
      borderColor: '#06b6d4',
    });
  }

  if (showLevels && stopLoss && stopLoss > 0 && stopLoss >= domain.yMin && stopLoss <= domain.yMax) {
    const anchorY = toY(stopLoss);
    const slSuffix =
      orderSummary.slPct !== null ? ` (-${orderSummary.slPct.toFixed(1)}%)` : '';
    rightLevelCandidates.push({
      id: 'sl',
      anchorY,
      priority: 85,
      text: formatChartPrice(stopLoss, domain.decimals),
      subText: 'SL',
      color: '#fda4af',
      bgColor: '#4c0519',
      borderColor: '#f43f5e',
    });
    leftTagCandidates.push({
      id: 'sl-left',
      anchorY,
      priority: 85,
      text: `SL${slSuffix}`,
      color: '#fda4af',
      bgColor: '#3f0717',
      borderColor: '#f43f5e',
    });
  }

  if (showLevels && takeProfit && takeProfit > 0 && takeProfit >= domain.yMin && takeProfit <= domain.yMax) {
    const anchorY = toY(takeProfit);
    const tpSuffix =
      orderSummary.tpPct !== null ? ` (+${orderSummary.tpPct.toFixed(1)}%)` : '';
    rightLevelCandidates.push({
      id: 'tp',
      anchorY,
      priority: 85,
      text: formatChartPrice(takeProfit, domain.decimals),
      subText: 'TP',
      color: '#6ee7b7',
      bgColor: '#064e3b',
      borderColor: '#10b981',
    });
    leftTagCandidates.push({
      id: 'tp-left',
      anchorY,
      priority: 85,
      text: `TP${tpSuffix}`,
      color: '#6ee7b7',
      bgColor: '#053b2c',
      borderColor: '#10b981',
    });
  }

  if (showLiq && domain.showShortLiq && shortLiqZone && shortLiqZone > 0) {
    const anchorY = toY(shortLiqZone);
    rightLevelCandidates.push({
      id: 'shortLiq',
      anchorY,
      priority: 65,
      text: formatChartPrice(shortLiqZone, domain.decimals),
      subText: 'S-LQ',
      color: '#d8b4fe',
      bgColor: '#2e1065',
      borderColor: '#a855f7',
    });
    if (!isCompact) {
      leftTagCandidates.push({
        id: 'shortLiq-left',
        anchorY,
        priority: 60,
        text: 'SHORT LIQ',
        color: '#d8b4fe',
        bgColor: '#1e103c',
        borderColor: '#a855f7',
      });
    }
  }

  if (showLiq && domain.showLongLiq && longLiqZone && longLiqZone > 0) {
    const anchorY = toY(longLiqZone);
    rightLevelCandidates.push({
      id: 'longLiq',
      anchorY,
      priority: 65,
      text: formatChartPrice(longLiqZone, domain.decimals),
      subText: 'L-LQ',
      color: '#fcd34d',
      bgColor: '#451a03',
      borderColor: '#f59e0b',
    });
    if (!isCompact) {
      leftTagCandidates.push({
        id: 'longLiq-left',
        anchorY,
        priority: 60,
        text: 'LONG LIQ',
        color: '#fcd34d',
        bgColor: '#2d1404',
        borderColor: '#f59e0b',
      });
    }
  }

  const lastBar = visible[visible.length - 1];
  const effectiveLive = livePrice && livePrice > 0 ? livePrice : lastBar.close;
  const liveIsBull = lastBar ? effectiveLive >= lastBar.open : true;
  if (effectiveLive >= domain.yMin && effectiveLive <= domain.yMax) {
    rightLevelCandidates.push({
      id: 'live',
      anchorY: toY(effectiveLive),
      priority: 100,
      text: formatChartPrice(effectiveLive, domain.decimals),
      subText: 'MARK',
      color: '#f8fafc',
      bgColor: liveIsBull ? '#047857' : '#be123c',
      borderColor: liveIsBull ? '#34d399' : '#fb7185',
    });
  }

  const solvedRightTags = resolveAxisLabelsNonOverlapping(
    rightLevelCandidates,
    padTop + 10,
    priceBottomY - 10,
    19,
  );
  const solvedLeftTags = resolveAxisLabelsNonOverlapping(
    leftTagCandidates,
    padTop + 10,
    priceBottomY - 10,
    17,
  );

  // X-axis evenly spaced time ticks (4 on compact mobile, 6 on desktop)
  const xTickCount = isCompact ? 4 : 6;
  const xTickIndices: number[] = [];
  if (visible.length >= 2) {
    for (let i = 0; i < xTickCount; i += 1) {
      const idx = Math.min(
        visible.length - 1,
        Math.round((i / (xTickCount - 1)) * (visible.length - 1)),
      );
      if (!xTickIndices.includes(idx)) xTickIndices.push(idx);
    }
  }

  const handlePointer = (clientX: number) => {
    if (dragRef.current?.active) {
      const dx = clientX - dragRef.current.startX;
      const barsDelta = Math.round(dx / Math.max(4, stepX));
      // Dragging right scrolls back into historical bars (increases panRightBars)
      const nextPan = Math.max(0, Math.min(maxPan, dragRef.current.startPan + barsDelta));
      if (nextPan !== panRightBars) {
        setPanRightBars(nextPan);
      }
    }
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const xSvg = ((clientX - rect.left) / rect.width) * svgWidth;
    if (xSvg < plotLeft || xSvg > plotRight) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.max(
      0,
      Math.min(visible.length - 1, Math.floor((xSvg - plotLeft) / stepX)),
    );
    setHoverIdx(idx);
  };

  // Range H/L across visible bars
  const visibleHigh = visible[highIdx].high;
  const visibleLow = visible[lowIdx].low;

  return (
    <div
      ref={containerRef}
      data-testid="candlestick-chart-container"
      className="w-full overflow-hidden rounded-xl border border-slate-800/90 bg-[#080D16]"
    >
      {/* Top Institutional OHLCV HUD + Controls Toolbar */}
      <div className="flex flex-col gap-2 border-b border-slate-800/80 px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          {/* OHLCV Live / Crosshair Telemetry */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
            <span className="text-slate-400">
              {hoverIdx !== null ? t('scanner.chart.hoverBar') : t('scanner.chart.liveBar')}{' '}
              <span className="text-slate-300">
                {formatCandleAxisTime(inspectedCandle.timestamp, interval)}
              </span>
            </span>
            <span className="text-slate-400">
              O{' '}
              <span className={inspectedBull ? 'text-emerald-400' : 'text-rose-400'}>
                {formatChartPrice(inspectedCandle.open, domain.decimals)}
              </span>
            </span>
            <span className="text-slate-400">
              H{' '}
              <span className={inspectedBull ? 'text-emerald-400' : 'text-rose-400'}>
                {formatChartPrice(inspectedCandle.high, domain.decimals)}
              </span>
            </span>
            <span className="text-slate-400">
              L{' '}
              <span className={inspectedBull ? 'text-emerald-400' : 'text-rose-400'}>
                {formatChartPrice(inspectedCandle.low, domain.decimals)}
              </span>
            </span>
            <span className="text-slate-400">
              C{' '}
              <span className={inspectedBull ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                {formatChartPrice(inspectedCandle.close, domain.decimals)}
              </span>
            </span>
            <span className={inspectedBull ? 'text-emerald-400' : 'text-rose-400'}>
              {inspectedChangePct >= 0 ? '+' : ''}
              {inspectedChangePct.toFixed(2)}%
            </span>
            <span className="text-slate-400">
              Vol <span className="text-slate-200">{formatCompactVolume(inspectedCandle.volume)}</span>
            </span>
          </div>

          {/* Setup Risk/Reward Summary when Entry/SL/TP staged or open */}
          {orderSummary.hasSetup && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] tabular-nums">
              {orderSummary.rrRatio !== null && (
                <span className="font-semibold text-cyan-300">
                  R:R 1:{orderSummary.rrRatio.toFixed(2)}
                </span>
              )}
              {orderSummary.tpPct !== null && (
                <span className="text-emerald-400">
                  TP +{orderSummary.tpPct.toFixed(2)}%
                </span>
              )}
              {orderSummary.slPct !== null && (
                <span className="text-rose-400">
                  SL -{orderSummary.slPct.toFixed(2)}%
                </span>
              )}
              {orderSummary.liveFromEntryPct !== null && (
                <span
                  className={
                    orderSummary.liveFromEntryPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                  }
                >
                  Mark {orderSummary.liveFromEntryPct >= 0 ? '+' : ''}
                  {orderSummary.liveFromEntryPct.toFixed(2)}%
                </span>
              )}
            </div>
          )}
        </div>

        {/* Indicator Toggles & Zoom/Pan Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setShowEma((v) => !v)}
              aria-pressed={showEma}
              className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-mono whitespace-nowrap transition-colors ${
                showEma
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {t('scanner.chart.toggleEma')}
            </button>
            <button
              type="button"
              onClick={() => setShowVwap((v) => !v)}
              aria-pressed={showVwap}
              className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-mono whitespace-nowrap transition-colors ${
                showVwap
                  ? 'bg-violet-500/20 text-violet-300 border border-violet-500/40'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {t('scanner.chart.toggleVwap')}
            </button>
            <button
              type="button"
              data-testid="toggle-vwap-band"
              onClick={() => setShowVwapBand((v) => !v)}
              aria-pressed={showVwapBand}
              className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-mono whitespace-nowrap transition-colors ${
                showVwapBand
                  ? 'bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {t('scanner.chart.toggleVwapBand')}
            </button>
            <button
              type="button"
              onClick={() => setShowBollinger((v) => !v)}
              aria-pressed={showBollinger}
              className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-mono whitespace-nowrap transition-colors ${
                showBollinger
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {t('scanner.chart.toggleBb')}
            </button>
            <button
              type="button"
              onClick={() => setShowRsi((v) => !v)}
              aria-pressed={showRsi}
              className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-mono whitespace-nowrap transition-colors ${
                showRsi
                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {t('scanner.chart.toggleRsi')}
            </button>
            <button
              type="button"
              onClick={() => setShowVolume((v) => !v)}
              aria-pressed={showVolume}
              className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-mono whitespace-nowrap transition-colors ${
                showVolume
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {t('scanner.chart.toggleVol')}
            </button>
            <button
              type="button"
              onClick={() => setShowLevels((v) => !v)}
              aria-pressed={showLevels}
              className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-mono whitespace-nowrap transition-colors ${
                showLevels
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {t('scanner.chart.toggleLevels')}
            </button>
            {(longLiqZone || shortLiqZone) && (
              <button
                type="button"
                onClick={() => setShowLiq((v) => !v)}
                aria-pressed={showLiq}
                className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-mono whitespace-nowrap transition-colors ${
                  showLiq
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200'
                }`}
              >
                {t('scanner.chart.toggleLiq')}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1">
            <span className="mr-1.5 font-mono text-[10px] tabular-nums text-cyan-300 whitespace-nowrap">
              {t('scanner.chart.closeIn')} {closeCountdown}
            </span>
            <span className="mr-1 font-mono text-[10px] tabular-nums text-slate-400 whitespace-nowrap">
              {t('scanner.chart.candlesCount', { count: visible.length })}
            </span>
            <button
              type="button"
              onClick={() => setPanRightBars((p) => Math.min(maxPan, p + 8))}
              disabled={clampedPan >= maxPan}
              aria-label={t('d3.panLeft')}
              title={t('d3.panLeft')}
              className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-md border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-700 hover:text-white disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPanRightBars((p) => Math.max(0, p - 8))}
              disabled={clampedPan <= 0}
              aria-label={t('d3.panRight')}
              title={t('d3.panRight')}
              className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-md border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-700 hover:text-white disabled:opacity-40"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
              disabled={zoomIdx <= 0}
              aria-label={t('scanner.chart.zoomIn')}
              title={t('scanner.chart.zoomIn')}
              className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-md border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-700 hover:text-white disabled:opacity-40"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
              disabled={zoomIdx >= ZOOM_STEPS.length - 1}
              aria-label={t('scanner.chart.zoomOut')}
              title={t('scanner.chart.zoomOut')}
              className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-md border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-700 hover:text-white disabled:opacity-40"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            {(zoomIdx !== 2 || clampedPan !== 0) && (
              <button
                type="button"
                onClick={() => {
                  setZoomIdx(2);
                  setPanRightBars(0);
                }}
                aria-label={t('scanner.chart.zoomReset')}
                title={t('scanner.chart.zoomReset')}
                className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-md border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-700 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              aria-label={expanded ? t('scanner.chart.collapse') : t('scanner.chart.expand')}
              title={expanded ? t('scanner.chart.collapse') : t('scanner.chart.expand')}
              className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-md border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-700 hover:text-white"
            >
              {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Responsive 1:1 Pixel SVG Canvas */}
      <svg
        ref={svgRef}
        data-testid="candlestick-chart-svg"
        width={svgWidth}
        height={svgHeight}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        className="block w-full select-none touch-pan-y cursor-crosshair active:cursor-grabbing"
        role="img"
        aria-label={t('scanner.chart.aria')}
        onPointerDown={(e) => {
          dragRef.current = { active: true, startX: e.clientX, startPan: clampedPan };
          handlePointer(e.clientX);
        }}
        onPointerMove={(e) => handlePointer(e.clientX)}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
        onPointerLeave={() => {
          dragRef.current = null;
          setHoverIdx(null);
        }}
        onDoubleClick={() => {
          setZoomIdx(2);
          setPanRightBars(0);
        }}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) < 4) return;
          if (e.deltaY < 0) {
            setZoomIdx((i) => Math.max(0, i - 1));
          } else {
            setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1));
          }
        }}
      >
        {/* Plot Area Background Grid & Vertical Time Hairlines */}
        {xTickIndices.map((idx, tickIdx) => {
          const cx = plotLeft + idx * stepX + stepX / 2;
          const isFirst = tickIdx === 0 && cx < plotLeft + 26;
          const isLast = tickIdx === xTickIndices.length - 1 && cx > plotRight - 26;
          const anchor = isFirst ? 'start' : isLast ? 'end' : 'middle';
          const textX = isFirst ? plotLeft + 2 : isLast ? plotRight - 2 : cx;
          return (
            <g key={`vgrid-${idx}`}>
              <line
                x1={cx}
                y1={padTop}
                x2={cx}
                y2={gridBottomY}
                stroke="#111927"
                strokeWidth="1"
              />
              <text
                x={textX}
                y={svgHeight - 6}
                textAnchor={anchor}
                fill="#94a3b8"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {formatCandleAxisTime(visible[idx].timestamp, interval)}
              </text>
            </g>
          );
        })}

        {/* Horizontal Nice Price Grid (auto-suppresses ticks that collide with active right badges) */}
        {domain.ticks.map((lvl, idx) => {
          const y = toY(lvl);
          if (y < padTop + 4 || y > priceBottomY - 4) return null;
          const collidesRightTag = solvedRightTags.some(
            (tag) => Math.abs(tag.resolvedY - y) < 15,
          );
          const label = formatChartPrice(lvl, domain.decimals);
          return (
            <g key={`hgrid-${idx}`}>
              <line
                x1={plotLeft}
                y1={y}
                x2={plotRight}
                y2={y}
                stroke="#131D2E"
                strokeWidth="1"
              />
              {!collidesRightTag && (
                <text
                  x={plotRight + 8}
                  y={y + 3.5}
                  fill="#94a3b8"
                  fontSize="10.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {label}
                </text>
              )}
            </g>
          );
        })}

        {/* Right Y-Axis Divider Hairline */}
        <line
          x1={plotRight}
          y1={padTop}
          x2={plotRight}
          y2={gridBottomY}
          stroke="#1E293B"
          strokeWidth="1"
        />

        {/* TradingView-style Risk & Reward Zone Shading */}
        {showLevels && entryPrice && entryPrice > 0 && takeProfit && takeProfit > 0 && (() => {
          const y1 = Math.max(padTop, Math.min(priceBottomY, toY(entryPrice)));
          const y2 = Math.max(padTop, Math.min(priceBottomY, toY(takeProfit)));
          const top = Math.min(y1, y2);
          const h = Math.abs(y2 - y1);
          if (h < 2) return null;
          return (
            <rect
              x={plotLeft}
              y={top}
              width={chartW}
              height={h}
              fill="#10b981"
              opacity="0.075"
            />
          );
        })()}
        {showLevels && entryPrice && entryPrice > 0 && stopLoss && stopLoss > 0 && (() => {
          const y1 = Math.max(padTop, Math.min(priceBottomY, toY(entryPrice)));
          const y2 = Math.max(padTop, Math.min(priceBottomY, toY(stopLoss)));
          const top = Math.min(y1, y2);
          const h = Math.abs(y2 - y1);
          if (h < 2) return null;
          return (
            <rect
              x={plotLeft}
              y={top}
              width={chartW}
              height={h}
              fill="#f43f5e"
              opacity="0.085"
            />
          );
        })()}

        {/* Volume Sub-Pane Divider & Histogram Bars */}
        {showVolume && (
          <g>
            <line
              x1={plotLeft}
              y1={volTopY - 4}
              x2={plotRight}
              y2={volTopY - 4}
              stroke="#172235"
              strokeWidth="1"
            />
            {visible.map((c, idx) => {
              const cx = plotLeft + idx * stepX + stepX / 2;
              const bull = c.close >= c.open;
              const barH = Math.max(1.5, ((c.volume || 0) / maxVol) * (volPaneH - 2));
              return (
                <rect
                  key={`vol-${c.timestamp}-${idx}`}
                  x={cx - volW / 2}
                  y={volBottomY - barH}
                  width={volW}
                  height={barH}
                  fill={bull ? '#10b981' : '#f43f5e'}
                  opacity={hoverIdx === idx ? 0.85 : 0.34}
                  rx="0.5"
                />
              );
            })}
          </g>
        )}

        {/* Bollinger Bands (20, 2) Envelope */}
        {showBollinger && visibleBbUpper.length > 1 && visibleBbLower.length > 1 && (
          <g>
            <polyline
              fill="none"
              stroke="#fbbf24"
              strokeWidth="1.05"
              strokeDasharray="3 3"
              opacity="0.6"
              points={buildPolyline(visibleBbUpper)}
            />
            <polyline
              fill="none"
              stroke="#fbbf24"
              strokeWidth="1.05"
              strokeDasharray="3 3"
              opacity="0.6"
              points={buildPolyline(visibleBbLower)}
            />
          </g>
        )}

        {/* Institutional VWAP +/- 1.5 sigma Value Area Band */}
        {showVwapBand && visibleVwapBandUpper.length > 1 && visibleVwapBandLower.length > 1 && (() => {
          const upperPts = visibleVwapBandUpper.map((val, i) => {
            const x = plotLeft + i * stepX + stepX / 2;
            const y = Math.max(padTop, Math.min(priceBottomY, toY(val)));
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          });
          const lowerPts = visibleVwapBandLower
            .map((val, i) => {
              const x = plotLeft + i * stepX + stepX / 2;
              const y = Math.max(padTop, Math.min(priceBottomY, toY(val)));
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .reverse();
          return (
            <g data-testid="vwap-band-overlay">
              <polygon
                points={[...upperPts, ...lowerPts].join(' ')}
                fill="#c084fc"
                opacity="0.08"
              />
              <polyline
                fill="none"
                stroke="#e879f9"
                strokeWidth="1"
                strokeDasharray="2 3"
                opacity="0.65"
                points={buildPolyline(visibleVwapBandUpper)}
              />
              <polyline
                fill="none"
                stroke="#e879f9"
                strokeWidth="1"
                strokeDasharray="2 3"
                opacity="0.65"
                points={buildPolyline(visibleVwapBandLower)}
              />
            </g>
          );
        })()}

        {/* VWAP & EMA 9 / EMA 21 Curves */}
        {showVwap && visibleVwap.length > 1 && (
          <polyline
            fill="none"
            stroke="#a78bfa"
            strokeWidth="1.35"
            strokeDasharray="4 3"
            opacity="0.88"
            points={buildPolyline(visibleVwap)}
          />
        )}
        {showEma && visibleEma21.length > 1 && (
          <polyline
            fill="none"
            stroke="#f59e0b"
            strokeWidth="1.4"
            opacity="0.9"
            points={buildPolyline(visibleEma21)}
          />
        )}
        {showEma && visibleEma9.length > 1 && (
          <polyline
            fill="none"
            stroke="#38bdf8"
            strokeWidth="1.5"
            opacity="0.95"
            points={buildPolyline(visibleEma9)}
          />
        )}

        {/* Wilder RSI(14) Sub-Oscillator Pane */}
        {showRsi && visibleRsi.length > 1 && (() => {
          const toRsiY = (val: number) =>
            rsiTopY + ((100 - Math.max(0, Math.min(100, val))) / 100) * rsiPaneH;
          const rsiPts = visibleRsi
            .map((val, i) => {
              const x = plotLeft + i * stepX + stepX / 2;
              return `${x.toFixed(1)},${toRsiY(val).toFixed(1)}`;
            })
            .join(' ');
          const y70 = toRsiY(70);
          const y30 = toRsiY(30);
          return (
            <g>
              <line
                x1={plotLeft}
                y1={rsiTopY - 4}
                x2={plotRight}
                y2={rsiTopY - 4}
                stroke="#172235"
                strokeWidth="1"
              />
              <rect
                x={plotLeft}
                y={y70}
                width={chartW}
                height={Math.max(1, y30 - y70)}
                fill="#6366f1"
                opacity="0.06"
              />
              <line x1={plotLeft} y1={y70} x2={plotRight} y2={y70} stroke="#4f46e5" strokeDasharray="3 3" strokeWidth="0.9" opacity="0.55" />
              <line x1={plotLeft} y1={y30} x2={plotRight} y2={y30} stroke="#4f46e5" strokeDasharray="3 3" strokeWidth="0.9" opacity="0.55" />
              <polyline
                fill="none"
                stroke="#818cf8"
                strokeWidth="1.45"
                points={rsiPts}
              />
              <text x={plotRight + 8} y={y70 + 3} fill="#64748b" fontSize="9" fontFamily="JetBrains Mono, monospace">
                70
              </text>
              <text x={plotRight + 8} y={y30 + 3} fill="#64748b" fontSize="9" fontFamily="JetBrains Mono, monospace">
                30
              </text>
              <text x={plotRight + 8} y={rsiTopY + rsiPaneH * 0.54} fill="#a5b4fc" fontSize="9.5" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                RSI {activeRsi.toFixed(0)}
              </text>
            </g>
          );
        })()}

        {/* Active Crosshair Candle Column Highlight */}
        {hoverIdx !== null && (
          <rect
            x={plotLeft + activeIdx * stepX}
            y={padTop}
            width={stepX}
            height={gridBottomY - padTop}
            fill="#38bdf8"
            opacity="0.06"
          />
        )}

        {/* Candlesticks */}
        {visible.map((c, idx) => {
          const cx = plotLeft + idx * stepX + stepX / 2;
          const bull = c.close >= c.open;
          const color = bull ? '#10b981' : '#f43f5e';
          const topY = toY(Math.max(c.open, c.close));
          const botY = toY(Math.min(c.open, c.close));
          const bodyH = Math.max(1.8, botY - topY);
          const isActive = hoverIdx === idx;

          return (
            <g key={`${c.timestamp}-${idx}`}>
              <line
                x1={cx}
                y1={toY(c.high)}
                x2={cx}
                y2={toY(c.low)}
                stroke={color}
                strokeWidth={isActive ? '1.8' : '1.25'}
              />
              <rect
                x={cx - candleW / 2}
                y={topY}
                width={candleW}
                height={bodyH}
                fill={color}
                stroke={isActive ? '#f8fafc' : 'none'}
                strokeWidth={isActive ? '0.8' : '0'}
                rx="0.75"
              />
            </g>
          );
        })}

        {/* Period High & Low Wick Price Callouts */}
        {(() => {
          const hiX = plotLeft + highIdx * stepX + stepX / 2;
          const hiY = toY(visibleHigh);
          const hiAnchorRight = hiX > plotLeft + chartW * 0.68;
          const loX = plotLeft + lowIdx * stepX + stepX / 2;
          const loY = toY(visibleLow);
          const loAnchorRight = loX > plotLeft + chartW * 0.68;
          return (
            <g>
              <text
                x={hiAnchorRight ? hiX - 5 : hiX + 5}
                y={Math.max(padTop + 10, hiY - 4)}
                textAnchor={hiAnchorRight ? 'end' : 'start'}
                fill="#cbd5e1"
                fontSize="9.5"
                fontFamily="JetBrains Mono, monospace"
              >
                H {formatChartPrice(visibleHigh, domain.decimals)}
              </text>
              <text
                x={loAnchorRight ? loX - 5 : loX + 5}
                y={Math.min(priceBottomY - 4, loY + 11)}
                textAnchor={loAnchorRight ? 'end' : 'start'}
                fill="#cbd5e1"
                fontSize="9.5"
                fontFamily="JetBrains Mono, monospace"
              >
                L {formatChartPrice(visibleLow, domain.decimals)}
              </text>
            </g>
          );
        })()}

        {/* Horizontal Reference Lines (Liq Zones + Entry/SL/TP + Live Mark) */}
        {showLiq && domain.showLongLiq && longLiqZone && longLiqZone > 0 && (
          <line
            x1={plotLeft}
            y1={toY(longLiqZone)}
            x2={plotRight}
            y2={toY(longLiqZone)}
            stroke="#f59e0b"
            strokeWidth="1"
            strokeDasharray="5 4"
            opacity="0.75"
          />
        )}
        {showLiq && domain.showShortLiq && shortLiqZone && shortLiqZone > 0 && (
          <line
            x1={plotLeft}
            y1={toY(shortLiqZone)}
            x2={plotRight}
            y2={toY(shortLiqZone)}
            stroke="#a855f7"
            strokeWidth="1"
            strokeDasharray="5 4"
            opacity="0.75"
          />
        )}
        {showLevels && entryPrice && entryPrice > 0 && entryPrice >= domain.yMin && entryPrice <= domain.yMax && (
          <line
            x1={plotLeft}
            y1={toY(entryPrice)}
            x2={plotRight}
            y2={toY(entryPrice)}
            stroke="#06b6d4"
            strokeWidth="1.25"
            strokeDasharray="4 3"
          />
        )}
        {showLevels && stopLoss && stopLoss > 0 && stopLoss >= domain.yMin && stopLoss <= domain.yMax && (
          <line
            x1={plotLeft}
            y1={toY(stopLoss)}
            x2={plotRight}
            y2={toY(stopLoss)}
            stroke="#f43f5e"
            strokeWidth="1.25"
            strokeDasharray="5 3"
          />
        )}
        {showLevels && takeProfit && takeProfit > 0 && takeProfit >= domain.yMin && takeProfit <= domain.yMax && (
          <line
            x1={plotLeft}
            y1={toY(takeProfit)}
            x2={plotRight}
            y2={toY(takeProfit)}
            stroke="#10b981"
            strokeWidth="1.25"
            strokeDasharray="5 3"
          />
        )}
        {effectiveLive >= domain.yMin && effectiveLive <= domain.yMax && (() => {
          const ly = toY(effectiveLive);
          const lastX = plotLeft + (visible.length - 1) * stepX + stepX / 2;
          const accent = liveIsBull ? '#34d399' : '#fb7185';
          return (
            <g>
              <line
                x1={plotLeft}
                y1={ly}
                x2={plotRight}
                y2={ly}
                stroke={accent}
                strokeWidth="1.15"
                strokeDasharray="4 4"
                className="animate-flow-dash"
                opacity="0.95"
              />
              {clampedPan === 0 && (
                <>
                  <circle
                    cx={lastX}
                    cy={ly}
                    r="5.5"
                    fill={accent}
                    className="animate-live-ping"
                  />
                  <circle cx={lastX} cy={ly} r="2.8" fill={accent} stroke="#080D16" strokeWidth="1" />
                </>
              )}
            </g>
          );
        })()}

        {/* De-conflicted Left Inline Semantic Badges (TP +4.2%, ENTRY, SL -1.9%, etc.) */}
        {solvedLeftTags.map((tag) => {
          const textW = Math.max(38, tag.text.length * 6.1 + 10);
          const x = plotLeft + 5;
          return (
            <g key={tag.id}>
              {Math.abs(tag.resolvedY - tag.anchorY) > 1.5 && (
                <line
                  x1={plotLeft}
                  y1={tag.anchorY}
                  x2={x}
                  y2={tag.resolvedY}
                  stroke={tag.borderColor}
                  strokeWidth="0.9"
                  opacity="0.7"
                />
              )}
              <rect
                x={x}
                y={tag.resolvedY - 8}
                width={textW}
                height="16"
                rx="3"
                fill={tag.bgColor}
                stroke={tag.borderColor}
                strokeWidth="0.8"
                opacity="0.94"
              />
              <text
                x={x + 5}
                y={tag.resolvedY + 3.5}
                fill={tag.color}
                fontSize="9.5"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                {tag.text}
              </text>
            </g>
          );
        })}

        {/* De-conflicted Right Y-Axis Price Pills (ZERO overlap guaranteed) */}
        {solvedRightTags.map((tag) => {
          const pillX = plotRight + 4;
          const pillW = padRight - 7;
          const isNudged = Math.abs(tag.resolvedY - tag.anchorY) > 1.5;
          const prefix = tag.subText && !isCompact ? `${tag.subText} ` : '';
          return (
            <g key={tag.id}>
              {isNudged && (
                <polyline
                  fill="none"
                  stroke={tag.borderColor}
                  strokeWidth="1"
                  opacity="0.75"
                  points={`${plotRight},${tag.anchorY.toFixed(1)} ${plotRight + 2},${tag.resolvedY.toFixed(1)} ${pillX},${tag.resolvedY.toFixed(1)}`}
                />
              )}
              <rect
                x={pillX}
                y={tag.resolvedY - 8.5}
                width={pillW}
                height="17"
                rx="3.5"
                fill={tag.bgColor}
                stroke={tag.borderColor}
                strokeWidth="0.9"
              />
              <text
                x={pillX + 5}
                y={tag.resolvedY + 3.5}
                fill={tag.color}
                fontSize={isCompact ? '9.5' : '10'}
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                {prefix}
                {tag.text}
              </text>
            </g>
          );
        })}

        {/* Interactive Crosshair Overlay */}
        {hoverIdx !== null && (() => {
          const cx = plotLeft + activeIdx * stepX + stepX / 2;
          const cy = Math.max(padTop, Math.min(priceBottomY, toY(inspectedCandle.close)));
          const timeText = formatCandleAxisTime(inspectedCandle.timestamp, interval);
          const timeW = Math.max(44, timeText.length * 6.5 + 12);
          const clampedTimeX = Math.max(plotLeft + timeW / 2, Math.min(plotRight - timeW / 2, cx));
          return (
            <g pointerEvents="none">
              <line
                x1={cx}
                y1={padTop}
                x2={cx}
                y2={gridBottomY}
                stroke="#94a3b8"
                strokeWidth="1"
                strokeDasharray="3 3"
                opacity="0.65"
              />
              <line
                x1={plotLeft}
                y1={cy}
                x2={plotRight}
                y2={cy}
                stroke="#94a3b8"
                strokeWidth="1"
                strokeDasharray="3 3"
                opacity="0.65"
              />
              <circle cx={cx} cy={cy} r="3" fill="#38bdf8" stroke="#080D16" strokeWidth="1.2" />
              {/* Crosshair Inner-Right Price Pill (never overlaps right-axis level badges) */}
              {(() => {
                const crossPriceText = formatChartPrice(inspectedCandle.close, domain.decimals);
                const pillW = Math.max(48, crossPriceText.length * 6.5 + 12);
                const pillX = plotRight - pillW - 4;
                return (
                  <>
                    <rect
                      x={pillX}
                      y={cy - 8.5}
                      width={pillW}
                      height="17"
                      rx="3"
                      fill="#0f172a"
                      stroke="#38bdf8"
                      strokeWidth="0.9"
                      opacity="0.96"
                    />
                    <text
                      x={pillX + pillW / 2}
                      y={cy + 3.5}
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize="10"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {crossPriceText}
                    </text>
                  </>
                );
              })()}
              {/* Crosshair Bottom Time Pill */}
              <rect
                x={clampedTimeX - timeW / 2}
                y={svgHeight - 19}
                width={timeW}
                height="16"
                rx="3"
                fill="#1e293b"
                stroke="#64748b"
                strokeWidth="0.9"
              />
              <text
                x={clampedTimeX}
                y={svgHeight - 7.5}
                textAnchor="middle"
                fill="#f8fafc"
                fontSize="9.5"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                {timeText}
              </text>
            </g>
          );
        })()}
      </svg>

      {/* Bottom Precision Telemetry Legend Strip (unboxed clean typography with tabular numerals) */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-800/80 bg-[#060A12] px-3 py-2 font-mono text-[11px] tabular-nums text-slate-400">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {showEma && (
            <>
              <span>
                <span className="text-sky-400">EMA9</span>{' '}
                <span className="text-slate-200">{formatChartPrice(activeEma9, domain.decimals)}</span>
              </span>
              <span>
                <span className="text-amber-400">EMA21</span>{' '}
                <span className="text-slate-200">{formatChartPrice(activeEma21, domain.decimals)}</span>
              </span>
            </>
          )}
          {showVwap && (
            <span>
              <span className="text-violet-400">VWAP</span>{' '}
              <span className="text-slate-200">{formatChartPrice(activeVwap, domain.decimals)}</span>
            </span>
          )}
          {showBollinger && (
            <span>
              <span className="text-amber-300">BB</span>{' '}
              <span className="text-slate-200">
                {formatChartPrice(activeBbUpper, domain.decimals)}/{formatChartPrice(activeBbLower, domain.decimals)}
              </span>
            </span>
          )}
          {showRsi && (
            <span>
              <span className="text-indigo-300">RSI14</span>{' '}
              <span className={activeRsi >= 70 ? 'text-rose-300' : activeRsi <= 30 ? 'text-emerald-300' : 'text-slate-200'}>
                {activeRsi.toFixed(1)}
              </span>
            </span>
          )}
          <span>
            {t('scanner.chart.rangeHl')}{' '}
            <span className="text-slate-200">
              {formatChartPrice(visibleHigh, domain.decimals)} / {formatChartPrice(visibleLow, domain.decimals)}
            </span>
          </span>
        </div>

        {/* Always-legible exact numerical summary of active levels (crucial for mobile clarity) */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {showLevels && entryPrice && entryPrice > 0 && (
            <span>
              <span className="text-cyan-400">ENTRY</span>{' '}
              <span className="text-slate-100">{formatChartPrice(entryPrice, domain.decimals)}</span>
            </span>
          )}
          {showLevels && stopLoss && stopLoss > 0 && (
            <span>
              <span className="text-rose-400">SL</span>{' '}
              <span className="text-slate-100">{formatChartPrice(stopLoss, domain.decimals)}</span>
            </span>
          )}
          {showLevels && takeProfit && takeProfit > 0 && (
            <span>
              <span className="text-emerald-400">TP</span>{' '}
              <span className="text-slate-100">{formatChartPrice(takeProfit, domain.decimals)}</span>
            </span>
          )}
          {showLiq && longLiqZone && longLiqZone > 0 && (
            <span>
              <span className="text-amber-300">L-LIQ</span>{' '}
              <span className="text-slate-200">{formatChartPrice(longLiqZone, domain.decimals)}</span>
            </span>
          )}
          {showLiq && shortLiqZone && shortLiqZone > 0 && (
            <span>
              <span className="text-purple-300">S-LIQ</span>{' '}
              <span className="text-slate-200">{formatChartPrice(shortLiqZone, domain.decimals)}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
