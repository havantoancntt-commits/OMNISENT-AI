import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BacktestResult, EquityPoint } from '../engine/types';
import { useI18n } from '../i18n/I18nContext';

interface EquityChartProps {
  points: EquityPoint[];
  initialCapital: number;
  monteCarlo?: BacktestResult['monteCarlo'] | null;
}

export const EquityChart: React.FC<EquityChartProps> = ({
  points,
  initialCapital,
  monteCarlo = null,
}) => {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerW, setContainerW] = useState(720);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 60) setContainerW(w);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(() => update());
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const summary = useMemo(() => {
    if (points.length === 0) return null;
    const last = points[points.length - 1];
    const peak = Math.max(...points.map((p) => p.equityUsd), initialCapital);
    const maxDd = Math.max(0, ...points.map((p) => p.drawdownPct));
    return { last, peak, maxDd };
  }, [points, initialCapital]);

  if (points.length < 2 || !summary) {
    return (
      <div
        ref={containerRef}
        className="flex h-52 items-center justify-center rounded-xl border border-slate-800 bg-[#0A101B] text-xs text-slate-400"
      >
        {t('equity.empty')}
      </div>
    );
  }

  const svgW = Math.max(300, containerW - 24);
  const isCompact = svgW < 500;
  const svgH = isCompact ? 210 : 250;
  const padL = 12;
  const padR = isCompact ? 58 : 74;
  const padTop = 16;
  const padBot = 24;
  const plotW = Math.max(120, svgW - padL - padR);
  const plotH = svgH - padTop - padBot;

  const eqValues = points.map((p) => p.equityUsd);
  if (monteCarlo) {
    eqValues.push(monteCarlo.p5FinalEquityUsd, monteCarlo.p95FinalEquityUsd);
  }
  const minEq = Math.min(...eqValues, initialCapital * 0.97);
  const maxEq = Math.max(...eqValues, initialCapital * 1.03);
  const span = Math.max(1, maxEq - minEq);

  const toX = (i: number) => padL + (i / (points.length - 1)) * plotW;
  const toY = (eq: number) => padTop + ((maxEq - eq) / span) * plotH;

  const eqPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(p.equityUsd).toFixed(1)}`)
    .join(' ');
  const areaPath = `${eqPath} L${(padL + plotW).toFixed(1)},${(padTop + plotH).toFixed(1)} L${padL.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`;

  const maxDd = Math.max(3, ...points.map((p) => p.drawdownPct));
  const ddPath = points
    .map((p, i) => {
      const y = padTop + plotH - (p.drawdownPct / maxDd) * (plotH * 0.3);
      return `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const baselineY = toY(initialCapital);
  const lastEquity = summary.last.equityUsd;
  const isGain = lastEquity >= initialCapital;
  const strokeColor = isGain ? '#10b981' : '#f43f5e';

  const activeIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length
      ? hoverIdx
      : points.length - 1;
  const inspected = points[activeIdx];
  const inspectedRetPct =
    initialCapital > 0 ? ((inspected.equityUsd - initialCapital) / initialCapital) * 100 : 0;

  return (
    <div
      ref={containerRef}
      data-testid="interactive-equity-chart"
      className="w-full overflow-hidden rounded-xl border border-slate-800 bg-[#0A101B] p-3"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div>
          <span className="font-medium text-slate-200">
            {t('equity.title', { capital: initialCapital.toLocaleString('en-US') })}
          </span>
          <p className="mt-0.5 text-[11px] text-slate-400">{t('equity.interactiveHint')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums">
          <span className="text-slate-400">
            {t('equity.tradeIdx', { idx: activeIdx })}
          </span>
          <span className={inspected.equityUsd >= initialCapital ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
            ${inspected.equityUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })} (
            {inspectedRetPct >= 0 ? '+' : ''}
            {inspectedRetPct.toFixed(2)}%)
          </span>
          <span className="text-amber-300">
            {t('equity.drawdownTag', { pct: inspected.drawdownPct.toFixed(2) })}
          </span>
        </div>
      </div>

      <svg
        width={svgW}
        height={svgH}
        viewBox={`0 0 ${svgW} ${svgH}`}
        className="block w-full cursor-crosshair select-none"
        role="img"
        aria-label={t('equity.aria')}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const xSvg = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
          const rel = Math.max(0, Math.min(1, (xSvg - padL) / Math.max(1, plotW)));
          setHoverIdx(Math.round(rel * (points.length - 1)));
        }}
        onPointerLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.30" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal Equity Grid Lines */}
        {[0, 0.33, 0.66, 1].map((frac) => {
          const eqVal = maxEq - frac * span;
          const y = padTop + frac * plotH;
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="#131D2E" strokeWidth="1" />
              <text
                x={padL + plotW + 6}
                y={y + 3.5}
                fill="#94a3b8"
                fontSize="9.5"
                fontFamily="JetBrains Mono, monospace"
              >
                ${Math.round(eqVal).toLocaleString('en-US')}
              </text>
            </g>
          );
        })}

        {/* Monte Carlo P5 - P95 Confidence Fan (right-edge projection) */}
        {monteCarlo && (() => {
          const lastX = toX(points.length - 1);
          const lastY = toY(lastEquity);
          const p95Y = toY(monteCarlo.p95FinalEquityUsd);
          const p50Y = toY(monteCarlo.p50FinalEquityUsd);
          const p5Y = toY(monteCarlo.p5FinalEquityUsd);
          const startFanX = Math.max(padL, lastX - plotW * 0.14);
          const startFanY = toY(points[Math.max(0, points.length - Math.max(2, Math.round(points.length * 0.14)))].equityUsd);
          return (
            <g opacity="0.85">
              <polygon
                points={`${startFanX.toFixed(1)},${startFanY.toFixed(1)} ${lastX.toFixed(1)},${p95Y.toFixed(1)} ${lastX.toFixed(1)},${p5Y.toFixed(1)}`}
                fill="#22d3ee"
                opacity="0.11"
              />
              <line x1={startFanX} y1={startFanY} x2={lastX} y2={p50Y} stroke="#22d3ee" strokeDasharray="3 3" strokeWidth="1.2" opacity="0.7" />
              <circle cx={lastX} cy={lastY} r="2.8" fill={strokeColor} />
            </g>
          );
        })()}

        {/* Initial Capital Baseline */}
        <line
          x1={padL}
          y1={baselineY}
          x2={padL + plotW}
          y2={baselineY}
          stroke="#475569"
          strokeDasharray="4 4"
          strokeWidth="1"
        />

        <path d={areaPath} fill={`url(#${gradId})`} />
        <path d={eqPath} fill="none" stroke={strokeColor} strokeWidth="2" strokeLinejoin="round" />
        <path d={ddPath} fill="none" stroke="#f59e0b" strokeWidth="1.25" opacity="0.75" />

        {/* Interactive Crosshair */}
        <g pointerEvents="none">
          <line
            x1={toX(activeIdx)}
            y1={padTop}
            x2={toX(activeIdx)}
            y2={padTop + plotH}
            stroke="#94a3b8"
            strokeDasharray="3 3"
            strokeWidth="1"
            opacity="0.7"
          />
          <circle
            cx={toX(activeIdx)}
            cy={toY(inspected.equityUsd)}
            r="4"
            fill={strokeColor}
            stroke="#f8fafc"
            strokeWidth="1.4"
          />
        </g>

        {/* Bottom Axis Bar Index Readouts */}
        <text x={padL} y={svgH - 6} fill="#64748b" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
          #0
        </text>
        <text
          x={padL + plotW / 2}
          y={svgH - 6}
          textAnchor="middle"
          fill="#64748b"
          fontSize="9.5"
          fontFamily="JetBrains Mono, monospace"
        >
          #{Math.floor(points.length / 2)}
        </text>
        <text
          x={padL + plotW}
          y={svgH - 6}
          textAnchor="end"
          fill="#94a3b8"
          fontSize="9.5"
          fontFamily="JetBrains Mono, monospace"
        >
          #{points.length - 1}
        </text>
      </svg>

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2 font-mono text-[11px] tabular-nums text-slate-400">
        <span className={isGain ? 'text-emerald-400' : 'text-rose-400'}>
          {t('equity.final', {
            equity: lastEquity.toLocaleString('en-US', { maximumFractionDigits: 2 }),
          })}
        </span>
        {monteCarlo && (
          <span className="text-cyan-300">
            {t('equity.mcBand', {
              p5: Math.round(monteCarlo.p5FinalEquityUsd).toLocaleString('en-US'),
              p95: Math.round(monteCarlo.p95FinalEquityUsd).toLocaleString('en-US'),
            })}
          </span>
        )}
      </div>
    </div>
  );
};
