import React from 'react';
import { ShieldAlert, Sparkles, Target } from 'lucide-react';
import { formatAssetPrice } from '../engine/symbolSearch';
import type {
  CrossAssetRelativeAlpha,
  InstitutionalEdgeMatrix,
  MarketType,
  OptimalAiTradePlan,
} from '../engine/types';
import { useI18n } from '../i18n/I18nContext';

interface InstitutionalEdgeCockpitProps {
  symbol: string;
  marketType: MarketType;
  edgeMatrix: InstitutionalEdgeMatrix;
  crossAssetAlpha?: CrossAssetRelativeAlpha;
  onApplyOptimalPlan: (plan: OptimalAiTradePlan) => void;
  planAppliedHint?: boolean;
}

export const InstitutionalEdgeCockpit: React.FC<InstitutionalEdgeCockpitProps> = ({
  symbol,
  marketType,
  edgeMatrix,
  crossAssetAlpha,
  onApplyOptimalPlan,
  planAppliedHint = false,
}) => {
  const { t } = useI18n();
  const plan = edgeMatrix.optimalTradePlan;

  const convictionColor =
    edgeMatrix.recommendedSide === 'LONG'
      ? 'text-emerald-400'
      : edgeMatrix.recommendedSide === 'SHORT'
        ? 'text-rose-400'
        : 'text-slate-200';

  const urgencyColor =
    edgeMatrix.executionUrgency === 'IMMEDIATE'
      ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
      : edgeMatrix.executionUrgency === 'DEFENSIVE_WAIT'
        ? 'text-amber-300 border-amber-500/40 bg-amber-500/10'
        : 'text-cyan-300 border-cyan-500/40 bg-cyan-500/10';

  const spilloverTone =
    crossAssetAlpha?.spilloverVerdict === 'DECOUPLED_ALPHA_LEADER' ||
    crossAssetAlpha?.spilloverVerdict === 'BTC_TAILWIND_ALIGNED'
      ? 'text-emerald-400'
      : crossAssetAlpha?.spilloverVerdict === 'BTC_HEADWIND_TRAP'
        ? 'text-rose-400'
        : 'text-cyan-300';

  // SVG Diverging Bar Chart Geometry (crystal clear crisp vector rendering)
  const svgW = 560;
  const rowH = 26;
  const padTop = 10;
  const labelW = 166;
  const scoreColW = 50;
  const trackLeft = labelW;
  const trackRight = svgW - scoreColW;
  const trackW = trackRight - trackLeft;
  const midX = trackLeft + trackW / 2;
  const svgH = padTop * 2 + edgeMatrix.pillars.length * rowH;

  return (
    <div
      data-testid="institutional-edge-cockpit"
      className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-100">
            {t('edgeCockpit.title')}
          </h3>
          <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-400">
            {symbol} · {marketType} · {edgeMatrix.recommendedHorizon}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="text-right font-mono tabular-nums">
            <span className="block text-[10px] uppercase tracking-wider text-slate-400 whitespace-nowrap">
              {t('edgeCockpit.netConviction')}
            </span>
            <span className={`block text-sm font-semibold whitespace-nowrap ${convictionColor}`}>
              {edgeMatrix.recommendedSide}{' '}
              {edgeMatrix.netConvictionScore >= 0 ? '+' : ''}
              {edgeMatrix.netConvictionScore} · {t('edgeCockpit.agreement')}{' '}
              {edgeMatrix.pillarAgreementPct}%
            </span>
          </div>

          <span
            className={`rounded border px-2 py-1 font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 ${urgencyColor}`}
          >
            {t(`edgeCockpit.urgency.${edgeMatrix.executionUrgency}`)}
          </span>

          {plan && (
            <button
              type="button"
              data-testid="apply-optimal-ai-plan-btn"
              onClick={() => onApplyOptimalPlan(plan)}
              className="btn-tactile flex min-h-[34px] items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 px-3 text-xs font-bold text-slate-950 whitespace-nowrap hover:opacity-95"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {planAppliedHint
                  ? t('edgeCockpit.appliedPlanNote')
                  : t('edgeCockpit.applyPlanBtn')}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Synthesis */}
      <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Bidirectional 8-Pillar Conviction SVG Matrix */}
        <div className="rounded-lg bg-[#090F1A] p-3 lg:col-span-7">
          <svg
            data-testid="edge-matrix-svg"
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="block h-auto w-full"
            role="img"
            aria-label={t('edgeCockpit.svgAria')}
          >
            {/* Zero baseline */}
            <line
              x1={midX}
              y1={padTop - 2}
              x2={midX}
              y2={svgH - padTop + 2}
              stroke="#334155"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            {edgeMatrix.pillars.map((pillar, idx) => {
              const cy = padTop + idx * rowH + rowH / 2;
              const barH = 10;
              const halfMaxW = trackW / 2 - 4;
              const magW = Math.max(
                pillar.score === 0 ? 0 : 3,
                (Math.abs(pillar.score) / 100) * halfMaxW,
              );
              const barX = pillar.score >= 0 ? midX : midX - magW;
              const barColor =
                pillar.status === 'BULLISH'
                  ? '#10b981'
                  : pillar.status === 'BEARISH'
                    ? '#f43f5e'
                    : '#64748b';
              const textScoreColor =
                pillar.status === 'BULLISH'
                  ? '#34d399'
                  : pillar.status === 'BEARISH'
                    ? '#fb7185'
                    : '#94a3b8';

              return (
                <g key={pillar.id}>
                  {/* Track backdrop */}
                  <rect
                    x={trackLeft}
                    y={cy - barH / 2}
                    width={trackW}
                    height={barH}
                    rx="2"
                    fill="#111927"
                  />
                  {/* Directional Conviction Bar */}
                  {magW > 0 && (
                    <rect
                      x={barX}
                      y={cy - barH / 2}
                      width={magW}
                      height={barH}
                      rx="2"
                      fill={barColor}
                      opacity="0.88"
                    />
                  )}
                  <text
                    x={4}
                    y={cy + 3.5}
                    fill="#cbd5e1"
                    fontSize="10.5"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    {t(`edgeCockpit.pillar.${pillar.id}`)} ({pillar.weightPct}%)
                  </text>
                  <text
                    x={svgW - 4}
                    y={cy + 3.5}
                    textAnchor="end"
                    fill={textScoreColor}
                    fontSize="10.5"
                    fontWeight="600"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {pillar.score >= 0 ? '+' : ''}
                    {pillar.score}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Right: Cross-Asset BTC Beta/Alpha + Optimal Execution Setup + Warnings */}
        <div className="flex flex-col justify-between gap-3 rounded-lg bg-[#090F1A] p-3 lg:col-span-5">
          {crossAssetAlpha && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-400">
                  {t('edgeCockpit.btcAlphaTitle')}
                </span>
                <span className={`font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 ${spilloverTone}`}>
                  {t(`edgeCockpit.spillover.${crossAssetAlpha.spilloverVerdict}`)}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-4 gap-2 font-mono text-xs tabular-nums">
                <div>
                  <span className="block text-[10px] text-slate-500">Beta (β)</span>
                  <span className="text-slate-100">
                    {crossAssetAlpha.betaToBtc !== null
                      ? crossAssetAlpha.betaToBtc.toFixed(2)
                      : '--'}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-500">Alpha (α)</span>
                  <span
                    className={
                      (crossAssetAlpha.idiosyncraticAlphaPct ?? 0) >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }
                  >
                    {crossAssetAlpha.idiosyncraticAlphaPct !== null
                      ? `${crossAssetAlpha.idiosyncraticAlphaPct >= 0 ? '+' : ''}${crossAssetAlpha.idiosyncraticAlphaPct.toFixed(1)}%`
                      : '--'}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-500">Corr (ρ)</span>
                  <span className="text-slate-200">
                    {crossAssetAlpha.correlationToBtc !== null
                      ? crossAssetAlpha.correlationToBtc.toFixed(2)
                      : '--'}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-500">RS vs BTC</span>
                  <span
                    className={
                      (crossAssetAlpha.relativeStrengthBps ?? 0) >= 0
                        ? 'text-cyan-300'
                        : 'text-amber-300'
                    }
                  >
                    {crossAssetAlpha.relativeStrengthBps !== null
                      ? `${crossAssetAlpha.relativeStrengthBps >= 0 ? '+' : ''}${crossAssetAlpha.relativeStrengthBps}`
                      : '--'}
                  </span>
                </div>
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-slate-400">
                {crossAssetAlpha.summary}
              </p>
            </div>
          )}

          {plan && (
            <div className="border-t border-slate-800/80 pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                  <Target className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                  <span>{t('edgeCockpit.planTitle')}</span>
                </span>
                <span
                  className={`font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                    plan.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {plan.side} · {plan.orderType} · {plan.recommendedLeverage}x
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                <div>
                  <span className="block text-[10px] text-slate-500">Entry</span>
                  <span className="text-cyan-300">{formatAssetPrice(plan.entryPrice)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-500">Stop Loss</span>
                  <span className="text-rose-400">{formatAssetPrice(plan.stopLoss)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-500">Take Profit</span>
                  <span className="text-emerald-400">{formatAssetPrice(plan.takeProfit)}</span>
                </div>
              </div>
              <p className="mt-1.5 font-mono text-[10px] tabular-nums text-slate-400">
                R:R 1:{plan.riskReward.toFixed(2)} · Route {plan.executionRoute}
                {plan.zeroStopHuntApplied ? ` · ${t('edgeCockpit.zeroStopHuntTag')}` : ''}
              </p>
            </div>
          )}

          {edgeMatrix.riskWarnings.length > 0 && (
            <div className="border-t border-slate-800/80 pt-2 text-[11px] text-amber-300">
              <div className="flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>{t('edgeCockpit.warningsTitle')}</span>
              </div>
              <p className="mt-0.5 leading-snug text-amber-200/90">
                {edgeMatrix.riskWarnings[0]}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
