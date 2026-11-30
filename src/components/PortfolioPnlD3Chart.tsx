import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { ChevronLeft, ChevronRight, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import {
  computeMaxZoomScale,
  computePnlDomain,
  computePnlTimeBounds,
  computeZoomTransformForRange,
  filterPnlHistoryByWindow,
  formatSignedUsd,
  formatZoomRangeLabel,
  slicePnlPointsInRange,
  summarizePnlSeries,
  type PnlSeriesVisibility,
} from '../engine/pnlHistory';
import type { PnlHistoryPoint, PnlTimeWindow } from '../engine/types';
import { useI18n } from '../i18n/I18nContext';

interface PortfolioPnlD3ChartProps {
  history: PnlHistoryPoint[];
  currentRealizedUsd: number;
  currentUnrealizedUsd: number;
  currentEquityUsd: number;
  openPositionsCount: number;
}

interface ZoomUiState {
  k: number;
  startMs: number;
  endMs: number;
  isZoomed: boolean;
}

export const PortfolioPnlD3Chart: React.FC<PortfolioPnlD3ChartProps> = ({
  history,
  currentRealizedUsd,
  currentUnrealizedUsd,
  currentEquityUsd,
  openPositionsCount,
}) => {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const interactionRectRef = useRef<SVGRectElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGRectElement, unknown> | null>(null);
  const currentTransformRef = useRef<d3.ZoomTransform>(d3.zoomIdentity);
  const inspectedRangeRef = useRef<[number, number] | null>(null);
  const isDraggingRef = useRef(false);
  const lastHoveredClientXRef = useRef<number | null>(null);
  const rafZoomSyncRef = useRef<number | null>(null);
  const innerWRef = useRef<number>(640);

  const timeWindows: Array<{ id: PnlTimeWindow; label: string }> = [
    { id: '15m', label: '15m' },
    { id: '1h', label: '1h' },
    { id: '6h', label: '6h' },
    { id: '24h', label: '24h' },
    { id: 'ALL', label: t('d3.winAll') },
  ];

  const [width, setWidth] = useState(760);
  const [timeWindow, setTimeWindow] = useState<PnlTimeWindow>('1h');
  const [visibility, setVisibility] = useState<PnlSeriesVisibility>({
    realized: true,
    unrealized: true,
    net: true,
  });
  const [hoveredPoint, setHoveredPoint] = useState<PnlHistoryPoint | null>(null);
  const [zoomUi, setZoomUi] = useState<ZoomUiState>(() => {
    const now = Date.now();
    return {
      k: 1,
      startMs: now - 60_000,
      endMs: now,
      isZoomed: false,
    };
  });

  // Measure container width responsively across Desktop & Mobile
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.max(280, Math.floor(el.getBoundingClientRect().width));
      setWidth(next);
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => updateWidth());
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Cleanup any pending animation frame on unmount
  useEffect(() => {
    return () => {
      if (rafZoomSyncRef.current !== null) {
        window.cancelAnimationFrame(rafZoomSyncRef.current);
      }
    };
  }, []);

  // Ensure live fallback point if parent portfolio updated ahead of history sync
  const effectiveHistory = useMemo(() => {
    if (history.length > 0) return history;
    const nowMs = Date.now();
    return [
      {
        timestampMs: nowMs,
        timestampUtc: new Date(nowMs).toISOString(),
        realizedPnlUsd: currentRealizedUsd,
        unrealizedPnlUsd: currentUnrealizedUsd,
        netPnlUsd: Number((currentRealizedUsd + currentUnrealizedUsd).toFixed(2)),
        totalEquityUsd: currentEquityUsd,
        openPositionsCount,
        eventTag: 'LIVE_ANCHOR',
      },
    ];
  }, [history, currentRealizedUsd, currentUnrealizedUsd, currentEquityUsd, openPositionsCount]);

  const visiblePoints = useMemo(
    () => filterPnlHistoryByWindow(effectiveHistory, timeWindow),
    [effectiveHistory, timeWindow],
  );

  // Reset zoom and hover cleanly whenever the user switches top-level timeframe tabs
  const handleSelectTimeWindow = useCallback((nextWin: PnlTimeWindow) => {
    inspectedRangeRef.current = null;
    currentTransformRef.current = d3.zoomIdentity;
    setHoveredPoint(null);
    setTimeWindow(nextWin);
  }, []);

  const inspectedSlice = useMemo(() => {
    if (!zoomUi.isZoomed) return visiblePoints;
    return slicePnlPointsInRange(visiblePoints, zoomUi.startMs, zoomUi.endMs).inspectedPoints;
  }, [visiblePoints, zoomUi.isZoomed, zoomUi.startMs, zoomUi.endMs]);

  const summary = useMemo(() => summarizePnlSeries(inspectedSlice), [inspectedSlice]);

  const activePoint =
    hoveredPoint ??
    inspectedSlice[inspectedSlice.length - 1] ??
    visiblePoints[visiblePoints.length - 1] ??
    null;

  // Render crisp D3.js SVG paths, scales, axes, gradients, interactive zoom/pan, and bisector crosshair
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || visiblePoints.length === 0) return;

    const isCompact = width < 520;
    const height = isCompact ? 224 : 264;
    const margin = {
      top: 16,
      right: isCompact ? 12 : 18,
      bottom: 28,
      left: isCompact ? 54 : 66,
    };
    const innerW = Math.max(120, width - margin.left - margin.right);
    const innerH = Math.max(100, height - margin.top - margin.bottom);
    innerWRef.current = innerW;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('height', height);

    const defs = svg.append('defs');

    const realizedGrad = defs
      .append('linearGradient')
      .attr('id', 'd3-realized-area')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    realizedGrad.append('stop').attr('offset', '0%').attr('stop-color', '#10b981').attr('stop-opacity', 0.22);
    realizedGrad.append('stop').attr('offset', '100%').attr('stop-color', '#10b981').attr('stop-opacity', 0.01);

    const unrealizedGrad = defs
      .append('linearGradient')
      .attr('id', 'd3-unrealized-area')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    unrealizedGrad.append('stop').attr('offset', '0%').attr('stop-color', '#38bdf8').attr('stop-opacity', 0.2);
    unrealizedGrad.append('stop').attr('offset', '100%').attr('stop-color', '#38bdf8').attr('stop-opacity', 0.01);

    defs
      .append('clipPath')
      .attr('id', 'd3-pnl-clip')
      .append('rect')
      .attr('width', innerW)
      .attr('height', innerH);

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const [baseMinTs, baseMaxTs] = computePnlTimeBounds(visiblePoints);
    const baseXScale = d3
      .scaleTime()
      .domain([new Date(baseMinTs), new Date(baseMaxTs)])
      .range([0, innerW]);

    const maxZoomScale = computeMaxZoomScale(baseMinTs, baseMaxTs);

    const gridLinesG = g.append('g').attr('class', 'grid-lines');
    const zeroBaselineLine = g
      .append('line')
      .attr('class', 'zero-baseline')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('stroke', '#475569')
      .attr('stroke-width', 1.25)
      .attr('stroke-dasharray', '4 4');

    const yAxisG = g.append('g').attr('class', 'y-axis');
    const xAxisG = g
      .append('g')
      .attr('class', 'x-axis')
      .attr('transform', `translate(0,${innerH})`);

    const plotArea = g.append('g').attr('clip-path', 'url(#d3-pnl-clip)');

    const realizedAreaPath = visibility.realized
      ? plotArea.append('path').attr('fill', 'url(#d3-realized-area)')
      : null;
    const realizedLinePath = visibility.realized
      ? plotArea
          .append('path')
          .attr('fill', 'none')
          .attr('stroke', '#10b981')
          .attr('stroke-width', 2.25)
      : null;

    const unrealizedAreaPath = visibility.unrealized
      ? plotArea.append('path').attr('fill', 'url(#d3-unrealized-area)')
      : null;
    const unrealizedLinePath = visibility.unrealized
      ? plotArea
          .append('path')
          .attr('fill', 'none')
          .attr('stroke', '#38bdf8')
          .attr('stroke-width', 2.1)
      : null;

    const netLinePath = visibility.net
      ? plotArea
          .append('path')
          .attr('fill', 'none')
          .attr('stroke', '#e2e8f0')
          .attr('stroke-width', 1.4)
          .attr('stroke-dasharray', '4 3')
          .attr('stroke-opacity', 0.85)
      : null;

    const endDotRealized = visibility.realized
      ? plotArea
          .append('circle')
          .attr('r', 3.5)
          .attr('fill', '#10b981')
          .attr('stroke', '#0E1522')
          .attr('stroke-width', 1.5)
      : null;
    const endDotUnrealized = visibility.unrealized
      ? plotArea
          .append('circle')
          .attr('r', 3.5)
          .attr('fill', '#38bdf8')
          .attr('stroke', '#0E1522')
          .attr('stroke-width', 1.5)
      : null;
    const endDotNet = visibility.net
      ? plotArea
          .append('circle')
          .attr('r', 3)
          .attr('fill', '#e2e8f0')
          .attr('stroke', '#0E1522')
          .attr('stroke-width', 1.5)
      : null;

    // Interactive Crosshair Layer
    const crosshairG = g.append('g').attr('class', 'crosshair-layer').style('display', 'none');
    const vLine = crosshairG
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#94a3b8')
      .attr('stroke-opacity', 0.75)
      .attr('stroke-width', 1.25)
      .attr('stroke-dasharray', '3 3');

    const dotRealized = crosshairG
      .append('circle')
      .attr('r', 4.5)
      .attr('fill', '#10b981')
      .attr('stroke', '#0B111D')
      .attr('stroke-width', 2);

    const dotUnrealized = crosshairG
      .append('circle')
      .attr('r', 4.5)
      .attr('fill', '#38bdf8')
      .attr('stroke', '#0B111D')
      .attr('stroke-width', 2);

    const dotNet = crosshairG
      .append('circle')
      .attr('r', 4)
      .attr('fill', '#e2e8f0')
      .attr('stroke', '#0B111D')
      .attr('stroke-width', 2);

    const bisectTs = d3.bisector<PnlHistoryPoint, number>((d) => d.timestampMs).center;

    let activeXScale = baseXScale;
    let activeYScale = d3.scaleLinear().domain(computePnlDomain(visiblePoints, visibility)).nice(5).range([innerH, 0]);
    let activeSliceForCrosshair: PnlHistoryPoint[] = visiblePoints;

    const updateCrosshair = (clientX: number) => {
      if (isDraggingRef.current || activeSliceForCrosshair.length === 0) return;
      lastHoveredClientXRef.current = clientX;
      const rect = svgEl.getBoundingClientRect();
      const relX = clientX - rect.left - margin.left;
      const clampedX = Math.max(0, Math.min(innerW, relX));
      const targetTs = activeXScale.invert(clampedX).getTime();
      const idx = bisectTs(activeSliceForCrosshair, targetTs);
      const pt =
        activeSliceForCrosshair[Math.max(0, Math.min(activeSliceForCrosshair.length - 1, idx))];
      if (!pt) return;

      const cx = activeXScale(new Date(pt.timestampMs));
      if (cx < -4 || cx > innerW + 4) {
        crosshairG.style('display', 'none');
        return;
      }

      crosshairG.style('display', 'inline');
      vLine.attr('x1', cx).attr('x2', cx);

      dotRealized
        .style('display', visibility.realized ? 'inline' : 'none')
        .attr('cx', cx)
        .attr('cy', activeYScale(pt.realizedPnlUsd));

      dotUnrealized
        .style('display', visibility.unrealized ? 'inline' : 'none')
        .attr('cx', cx)
        .attr('cy', activeYScale(pt.unrealizedPnlUsd));

      dotNet
        .style('display', visibility.net ? 'inline' : 'none')
        .attr('cx', cx)
        .attr('cy', activeYScale(pt.netPnlUsd));

      setHoveredPoint(pt);
    };

    const overlaySelection = g
      .append('rect')
      .attr('class', 'zoom-pan-overlay')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent');

    interactionRectRef.current = overlaySelection.node();

    const syncZoomUiState = (k: number, startMs: number, endMs: number, isZoomed: boolean) => {
      if (rafZoomSyncRef.current !== null) {
        window.cancelAnimationFrame(rafZoomSyncRef.current);
      }
      rafZoomSyncRef.current = window.requestAnimationFrame(() => {
        rafZoomSyncRef.current = null;
        setZoomUi({ k, startMs, endMs, isZoomed });
      });
    };

    const renderForTransform = (transform: d3.ZoomTransform) => {
      currentTransformRef.current = transform;
      const zx = transform.rescaleX(baseXScale);
      activeXScale = zx;

      const [domStartDt, domEndDt] = zx.domain();
      const startMs = domStartDt.getTime();
      const endMs = domEndDt.getTime();
      const isZoomed = transform.k > 1.01;

      inspectedRangeRef.current = isZoomed ? [startMs, endMs] : null;
      syncZoomUiState(transform.k, startMs, endMs, isZoomed);

      const { renderPoints, inspectedPoints } = isZoomed
        ? slicePnlPointsInRange(visiblePoints, startMs, endMs)
        : { renderPoints: visiblePoints, inspectedPoints: visiblePoints };

      activeSliceForCrosshair = inspectedPoints.length > 0 ? inspectedPoints : renderPoints;

      const yDomain = computePnlDomain(
        inspectedPoints.length > 0 ? inspectedPoints : renderPoints,
        visibility,
      );
      const yScale = d3.scaleLinear().domain(yDomain).nice(5).range([innerH, 0]);
      activeYScale = yScale;

      // Gridlines
      gridLinesG
        .selectAll('line')
        .data(yScale.ticks(5))
        .join('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', (d) => yScale(d))
        .attr('y2', (d) => yScale(d))
        .attr('stroke', '#1e293b')
        .attr('stroke-width', 1);

      // Zero Baseline
      const zeroY = yScale(0);
      if (zeroY >= 0 && zeroY <= innerH) {
        zeroBaselineLine.style('display', 'inline').attr('y1', zeroY).attr('y2', zeroY);
      } else {
        zeroBaselineLine.style('display', 'none');
      }

      // Y Axis
      const yAxis = d3
        .axisLeft(yScale)
        .ticks(5)
        .tickSize(0)
        .tickPadding(8)
        .tickFormat((d) => {
          const num = Number(d);
          const abs = Math.abs(num);
          const formatted =
            abs >= 1000
              ? `$${(abs / 1000).toFixed(1)}k`
              : `$${abs.toFixed(abs < 10 && abs !== 0 ? 1 : 0)}`;
          if (num > 0) return `+${formatted}`;
          if (num < 0) return `-${formatted}`;
          return '$0';
        });

      yAxisG.call(yAxis);
      yAxisG.select('.domain').remove();
      yAxisG
        .selectAll('text')
        .attr('fill', '#94a3b8')
        .attr('font-size', isCompact ? '10px' : '11px')
        .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .style('font-variant-numeric', 'tabular-nums');

      // X Axis (automatically enable :ss seconds when zoomed span < 20m, and cap tick count so labels never collide on mobile)
      const spanMs = Math.max(0, endMs - startMs);
      const useSeconds = timeWindow === '15m' || spanMs < 20 * 60_000;
      const maxXLabels = isCompact ? (useSeconds ? 3 : 4) : 6;
      const rawXTicks = zx.ticks(maxXLabels);
      const tickStep = Math.max(1, Math.ceil(rawXTicks.length / maxXLabels));
      const finalXTicks = rawXTicks.filter((_, idx) => idx % tickStep === 0);

      const xAxis = d3
        .axisBottom(zx)
        .tickValues(finalXTicks)
        .tickSize(0)
        .tickPadding(8)
        .tickFormat((d) => {
          const dt = d instanceof Date ? d : new Date(Number(d));
          const hh = String(dt.getHours()).padStart(2, '0');
          const mm = String(dt.getMinutes()).padStart(2, '0');
          const ss = String(dt.getSeconds()).padStart(2, '0');
          return useSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
        });

      xAxisG.call(xAxis);
      xAxisG.select('.domain').attr('stroke', '#1e293b');
      xAxisG
        .selectAll('text')
        .attr('fill', '#94a3b8')
        .attr('font-size', isCompact ? '10px' : '11px')
        .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .style('font-variant-numeric', 'tabular-nums');

      // Series 1: Realized PnL
      if (realizedAreaPath && realizedLinePath) {
        const realizedArea = d3
          .area<PnlHistoryPoint>()
          .x((d) => zx(new Date(d.timestampMs)))
          .y0(() => yScale(0))
          .y1((d) => yScale(d.realizedPnlUsd))
          .curve(d3.curveStepAfter);

        const realizedLine = d3
          .line<PnlHistoryPoint>()
          .x((d) => zx(new Date(d.timestampMs)))
          .y((d) => yScale(d.realizedPnlUsd))
          .curve(d3.curveStepAfter);

        realizedAreaPath.datum(renderPoints).attr('d', realizedArea);
        realizedLinePath.datum(renderPoints).attr('d', realizedLine);
      }

      // Series 2: Unrealized PnL
      if (unrealizedAreaPath && unrealizedLinePath) {
        const unrealizedArea = d3
          .area<PnlHistoryPoint>()
          .x((d) => zx(new Date(d.timestampMs)))
          .y0(() => yScale(0))
          .y1((d) => yScale(d.unrealizedPnlUsd))
          .curve(d3.curveMonotoneX);

        const unrealizedLine = d3
          .line<PnlHistoryPoint>()
          .x((d) => zx(new Date(d.timestampMs)))
          .y((d) => yScale(d.unrealizedPnlUsd))
          .curve(d3.curveMonotoneX);

        unrealizedAreaPath.datum(renderPoints).attr('d', unrealizedArea);
        unrealizedLinePath.datum(renderPoints).attr('d', unrealizedLine);
      }

      // Series 3: Net Total PnL
      if (netLinePath) {
        const netLine = d3
          .line<PnlHistoryPoint>()
          .x((d) => zx(new Date(d.timestampMs)))
          .y((d) => yScale(d.netPnlUsd))
          .curve(d3.curveMonotoneX);

        netLinePath.datum(renderPoints).attr('d', netLine);
      }

      // Latest Endpoint Markers
      const lastPt = visiblePoints[visiblePoints.length - 1];
      const lastX = zx(new Date(lastPt.timestampMs));
      if (endDotRealized) {
        endDotRealized.attr('cx', lastX).attr('cy', yScale(lastPt.realizedPnlUsd));
      }
      if (endDotUnrealized) {
        endDotUnrealized.attr('cx', lastX).attr('cy', yScale(lastPt.unrealizedPnlUsd));
      }
      if (endDotNet) {
        endDotNet.attr('cx', lastX).attr('cy', yScale(lastPt.netPnlUsd));
      }

      if (!isDraggingRef.current && lastHoveredClientXRef.current !== null) {
        updateCrosshair(lastHoveredClientXRef.current);
      }

      overlaySelection.style(
        'cursor',
        isDraggingRef.current && isZoomed ? 'grabbing' : isZoomed ? 'grab' : 'crosshair',
      );
    };

    const zoomBehavior = d3
      .zoom<SVGRectElement, unknown>()
      .scaleExtent([1, maxZoomScale])
      .extent([
        [0, 0],
        [innerW, innerH],
      ])
      .translateExtent([
        [0, 0],
        [innerW, innerH],
      ])
      .filter((event) => {
        if (event.type === 'wheel') return true;
        if (event.type.startsWith('touch')) {
          const touchEv = event as TouchEvent;
          // Allow 2-finger pinch anytime; allow 1-finger pan only when already zoomed in so page scroll works naturally at 1.0x
          return touchEv.touches.length >= 2 || currentTransformRef.current.k > 1.01;
        }
        return !event.ctrlKey && !event.button;
      })
      .on('start', (event) => {
        const srcType = event.sourceEvent?.type ?? '';
        if (srcType === 'mousedown' || srcType === 'touchstart') {
          isDraggingRef.current = true;
          if (currentTransformRef.current.k > 1.01) {
            crosshairG.style('display', 'none');
            overlaySelection.style('cursor', 'grabbing');
          }
        }
      })
      .on('zoom', (event) => {
        renderForTransform(event.transform);
      })
      .on('end', () => {
        isDraggingRef.current = false;
        overlaySelection.style(
          'cursor',
          currentTransformRef.current.k > 1.01 ? 'grab' : 'crosshair',
        );
      });

    zoomBehaviorRef.current = zoomBehavior;

    // Restore pinned inspected range if live points arrived while zoomed
    let initialTransform = d3.zoomIdentity;
    if (inspectedRangeRef.current) {
      const [pinnedStart, pinnedEnd] = inspectedRangeRef.current;
      const mapped = computeZoomTransformForRange(
        baseMinTs,
        baseMaxTs,
        pinnedStart,
        pinnedEnd,
        innerW,
        maxZoomScale,
      );
      if (mapped.k > 1.001) {
        initialTransform = d3.zoomIdentity.translate(mapped.tx, 0).scale(mapped.k);
      } else {
        inspectedRangeRef.current = null;
      }
    }

    overlaySelection
      .call(zoomBehavior)
      .call(zoomBehavior.transform, initialTransform)
      .on('dblclick.zoom', null)
      .on('dblclick', () => {
        inspectedRangeRef.current = null;
        overlaySelection
          .transition()
          .duration(200)
          .call(zoomBehavior.transform, d3.zoomIdentity);
      })
      .on('mousemove', (event: MouseEvent) => {
        if (!isDraggingRef.current) {
          updateCrosshair(event.clientX);
        }
      })
      .on('touchstart.inspect', (event: TouchEvent) => {
        if (event.touches.length === 1 && event.touches[0]) {
          updateCrosshair(event.touches[0].clientX);
        }
      })
      .on('touchmove.inspect', (event: TouchEvent) => {
        if (event.touches.length === 1 && !isDraggingRef.current && event.touches[0]) {
          updateCrosshair(event.touches[0].clientX);
        }
      })
      .on('mouseleave', () => {
        lastHoveredClientXRef.current = null;
        crosshairG.style('display', 'none');
        setHoveredPoint(null);
      });
  }, [visiblePoints, width, visibility, timeWindow]);

  const handleZoomBy = useCallback((factor: number) => {
    const rectEl = interactionRectRef.current;
    const zoom = zoomBehaviorRef.current;
    if (!rectEl || !zoom) return;
    d3.select(rectEl).transition().duration(180).call(zoom.scaleBy, factor);
  }, []);

  const handlePanBy = useCallback((direction: -1 | 1) => {
    const rectEl = interactionRectRef.current;
    const zoom = zoomBehaviorRef.current;
    if (!rectEl || !zoom) return;
    const k = Math.max(1, currentTransformRef.current.k);
    if (k <= 1.01) return;
    const stepPx = (-direction * innerWRef.current * 0.24) / k;
    d3.select(rectEl).transition().duration(180).call(zoom.translateBy, stepPx, 0);
  }, []);

  const handleResetZoom = useCallback(() => {
    inspectedRangeRef.current = null;
    const rectEl = interactionRectRef.current;
    const zoom = zoomBehaviorRef.current;
    if (!rectEl || !zoom) return;
    d3.select(rectEl).transition().duration(200).call(zoom.transform, d3.zoomIdentity);
  }, []);

  const toggleSeries = (key: keyof PnlSeriesVisibility) => {
    setVisibility((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (!next.realized && !next.unrealized && !next.net) {
        return prev;
      }
      return next;
    });
  };

  const displayRealized = activePoint ? activePoint.realizedPnlUsd : summary.currentRealizedUsd;
  const displayUnrealized = activePoint ? activePoint.unrealizedPnlUsd : summary.currentUnrealizedUsd;
  const displayNet = activePoint ? activePoint.netPnlUsd : summary.currentNetUsd;
  const displayEquity = activePoint ? activePoint.totalEquityUsd : currentEquityUsd;

  const isBaselineOnly =
    effectiveHistory.length <= 1 &&
    summary.currentRealizedUsd === 0 &&
    summary.currentUnrealizedUsd === 0;

  return (
    <section
      aria-label={t('d3.aria')}
      className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 sm:p-5"
    >
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
            <span className="whitespace-nowrap">{t('d3.eyebrow')}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">D3.js Multi-Series</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums whitespace-nowrap text-slate-300">
              {t('d3.pointsCount', { count: inspectedSlice.length })}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-semibold text-slate-50 sm:text-lg">
              {t('d3.title')}
            </h2>
            {zoomUi.isZoomed && (
              <span
                data-testid="pnl-zoom-range"
                className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[11px] tabular-nums text-cyan-300"
              >
                {t('d3.inspectedRange')}: {formatZoomRangeLabel(zoomUi.startMs, zoomUi.endMs)}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 xl:flex-nowrap xl:shrink-0">
          {/* Interactive Series Toggles */}
          <div className="flex items-center gap-0.5 rounded-lg border border-slate-800 bg-[#070B12] p-1">
            <button
              type="button"
              onClick={() => toggleSeries('realized')}
              aria-pressed={visibility.realized}
              className={`flex min-h-[34px] items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                visibility.realized
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
              <span>Realized</span>
            </button>
            <button
              type="button"
              onClick={() => toggleSeries('unrealized')}
              aria-pressed={visibility.unrealized}
              className={`flex min-h-[34px] items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                visibility.unrealized
                  ? 'bg-sky-500/15 text-sky-300'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-sky-400" aria-hidden="true" />
              <span>Unrealized</span>
            </button>
            <button
              type="button"
              onClick={() => toggleSeries('net')}
              aria-pressed={visibility.net}
              className={`flex min-h-[34px] items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                visibility.net
                  ? 'bg-slate-700/60 text-slate-100'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              <span className="h-0.5 w-2.5 bg-slate-200" aria-hidden="true" />
              <span>Net PnL</span>
            </button>
          </div>

          {/* Interactive D3 Zoom & Pan Controls */}
          <div
            data-testid="pnl-zoom-controls"
            className="flex items-center gap-0.5 rounded-lg border border-slate-800 bg-[#070B12] p-1"
          >
            <button
              type="button"
              data-testid="pnl-zoom-out"
              onClick={() => handleZoomBy(0.65)}
              disabled={!zoomUi.isZoomed}
              aria-label={t('d3.zoomOut')}
              title={t('d3.zoomOut')}
              className="flex min-h-[34px] min-w-[32px] items-center justify-center rounded-md px-1.5 text-slate-300 transition-colors hover:bg-slate-800/80 hover:text-cyan-300 disabled:cursor-not-allowed disabled:text-slate-600 disabled:hover:bg-transparent"
            >
              <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <span
              data-testid="pnl-zoom-level"
              className={`px-1.5 font-mono text-[11px] font-semibold tabular-nums ${
                zoomUi.isZoomed ? 'text-cyan-300' : 'text-slate-400'
              }`}
            >
              {zoomUi.k.toFixed(1)}x
            </span>

            <button
              type="button"
              data-testid="pnl-zoom-in"
              onClick={() => handleZoomBy(1.6)}
              aria-label={t('d3.zoomIn')}
              title={t('d3.zoomIn')}
              className="flex min-h-[34px] min-w-[32px] items-center justify-center rounded-md px-1.5 text-slate-300 transition-colors hover:bg-slate-800/80 hover:text-cyan-300"
            >
              <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <span className="mx-0.5 h-4 w-px bg-slate-800" aria-hidden="true" />

            <button
              type="button"
              data-testid="pnl-pan-left"
              onClick={() => handlePanBy(-1)}
              disabled={!zoomUi.isZoomed}
              aria-label={t('d3.panLeft')}
              title={t('d3.panLeft')}
              className="flex min-h-[34px] min-w-[30px] items-center justify-center rounded-md px-1 text-slate-300 transition-colors hover:bg-slate-800/80 hover:text-cyan-300 disabled:cursor-not-allowed disabled:text-slate-600 disabled:hover:bg-transparent"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="pnl-pan-right"
              onClick={() => handlePanBy(1)}
              disabled={!zoomUi.isZoomed}
              aria-label={t('d3.panRight')}
              title={t('d3.panRight')}
              className="flex min-h-[34px] min-w-[30px] items-center justify-center rounded-md px-1 text-slate-300 transition-colors hover:bg-slate-800/80 hover:text-cyan-300 disabled:cursor-not-allowed disabled:text-slate-600 disabled:hover:bg-transparent"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="pnl-zoom-reset"
              onClick={handleResetZoom}
              disabled={!zoomUi.isZoomed}
              aria-label={t('d3.resetZoom')}
              title={t('d3.resetZoom')}
              className={`flex min-h-[34px] items-center gap-1 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                zoomUi.isZoomed
                  ? 'bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25'
                  : 'cursor-not-allowed text-slate-600'
              }`}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{t('d3.resetBtnLabel')}</span>
            </button>
          </div>

          {/* Timeframe Selector */}
          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#070B12] p-1">
            {timeWindows.map((win) => (
              <button
                key={win.id}
                type="button"
                onClick={() => handleSelectTimeWindow(win.id)}
                className={`min-h-[34px] rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  timeWindow === win.id
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {win.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive Crosshair / Live Readout Strip */}
      <div className="mt-4 grid grid-cols-2 gap-3 border-y border-slate-800/80 py-3 font-mono tabular-nums sm:grid-cols-4">
        <div>
          <p className="font-sans text-[11px] text-slate-400">
            Realized PnL {hoveredPoint ? t('d3.realizedAtHover') : t('d3.realizedCurrent')}
          </p>
          <p
            className={`mt-0.5 text-sm font-semibold sm:text-base ${
              displayRealized >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatSignedUsd(displayRealized)}
          </p>
        </div>

        <div>
          <p className="font-sans text-[11px] text-slate-400">Unrealized PnL (Mark-to-Market)</p>
          <p
            className={`mt-0.5 text-sm font-semibold sm:text-base ${
              displayUnrealized > 0
                ? 'text-sky-400'
                : displayUnrealized < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
            }`}
          >
            {formatSignedUsd(displayUnrealized)}
          </p>
        </div>

        <div>
          <p className="font-sans text-[11px] text-slate-400">Net PnL · Equity</p>
          <p
            className={`mt-0.5 text-sm font-semibold sm:text-base ${
              displayNet >= 0 ? 'text-slate-100' : 'text-rose-400'
            }`}
          >
            {formatSignedUsd(displayNet)}
          </p>
          <p className="text-[11px] text-slate-400">
            ${displayEquity.toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </p>
        </div>

        <div>
          <p className="font-sans text-[11px] text-slate-400">
            {t('d3.rangeNet', {
              window: zoomUi.isZoomed ? `${zoomUi.k.toFixed(1)}x` : timeWindow,
            })}
          </p>
          <p className="mt-0.5 text-xs font-semibold text-slate-200 sm:text-sm">
            {formatSignedUsd(summary.lowNetUsd)} / {formatSignedUsd(summary.highNetUsd)}
          </p>
          <p className="text-[11px] text-slate-400">
            {activePoint
              ? `${activePoint.timestampUtc.slice(11, 19)} UTC`
              : '--:--:-- UTC'}
          </p>
        </div>
      </div>

      {/* D3.js SVG Canvas */}
      <div ref={containerRef} className="mt-3 w-full overflow-hidden">
        <svg
          ref={svgRef}
          data-testid="portfolio-pnl-d3-chart"
          data-zoomed={zoomUi.isZoomed ? 'true' : 'false'}
          data-zoom-k={zoomUi.k.toFixed(2)}
          role="img"
          aria-label={t('d3.svgAria')}
          className={`block w-full select-none ${zoomUi.isZoomed ? 'touch-none' : 'touch-pan-y'}`}
        />
      </div>

      {/* Contextual Footer Explanation */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span>
          {isBaselineOnly ? t('d3.footerBaseline') : t('d3.footerInteractive')}
        </span>
        <span className="font-mono tabular-nums text-slate-500">
          {t('d3.footerOpenPos', { count: openPositionsCount })}
        </span>
      </div>
    </section>
  );
};
