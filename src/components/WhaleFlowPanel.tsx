import React, { useEffect, useState } from 'react';
import { Activity, AlertTriangle, ShieldAlert, Waves } from 'lucide-react';
import { appendRealtimeSample } from '../engine/realtimeCharts';
import { formatCompactUsd } from '../engine/symbolSearch';
import type { WhaleCapitalFlowSnapshot, WhaleFlowPhase } from '../engine/types';
import { useI18n } from '../i18n/I18nContext';
import { WhalePressureChart, type WhalePressureSample } from './RealtimeCharts';

interface WhaleFlowPanelProps {
  whaleFlow: WhaleCapitalFlowSnapshot;
  symbol: string;
  exchange: string;
}

export function getWhalePhaseTone(phase: WhaleFlowPhase): string {
  switch (phase) {
    case 'EARLY_IGNITION_PUMP':
    case 'SHARK_ACCUMULATION':
    case 'STOP_HUNT_FLUSH':
      return 'text-emerald-400';
    case 'SPOOF_PUMP_TRAP':
    case 'COORDINATED_DUMP':
      return 'text-rose-400';
    case 'WHALE_DISTRIBUTION':
    case 'RETAIL_FOMO_CHASE':
      return 'text-amber-300';
    default:
      return 'text-slate-200';
  }
}

function formatSignedCompactUsd(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return 'N/A';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}${formatCompactUsd(Math.abs(val))}`;
}

export const WhaleFlowPanel: React.FC<WhaleFlowPanelProps> = ({
  whaleFlow,
  symbol,
  exchange,
}) => {
  const { t } = useI18n();
  const [whaleHistoryByPair, setWhaleHistoryByPair] = useState<
    Record<string, WhalePressureSample[]>
  >({});

  const pairKey = `${symbol}|${exchange}`;

  useEffect(() => {
    const sample: WhalePressureSample = {
      timestampMs: Date.now(),
      smartScore: whaleFlow.smartMoneyScore,
      riskScore: whaleFlow.manipulationRiskScore,
    };
    setWhaleHistoryByPair((prev) => {
      const existing = prev[pairKey] ?? [];
      const nextSeries = appendRealtimeSample(existing, sample, 48, 800);
      return {
        ...prev,
        [pairKey]: nextSeries,
      };
    });
  }, [
    pairKey,
    whaleFlow.smartMoneyScore,
    whaleFlow.manipulationRiskScore,
    whaleFlow.phase,
    whaleFlow.totalTapeTrades,
    whaleFlow.whaleNetFlowUsd,
  ]);

  const whaleHistory = whaleHistoryByPair[pairKey] ?? [
    {
      timestampMs: Date.now(),
      smartScore: whaleFlow.smartMoneyScore,
      riskScore: whaleFlow.manipulationRiskScore,
    },
  ];

  const phaseCls = getWhalePhaseTone(whaleFlow.phase);
  const isTrapOrDump =
    whaleFlow.phase === 'SPOOF_PUMP_TRAP' ||
    whaleFlow.phase === 'COORDINATED_DUMP' ||
    whaleFlow.phase === 'WHALE_DISTRIBUTION' ||
    whaleFlow.phase === 'RETAIL_FOMO_CHASE';

  const urgencyCls =
    whaleFlow.earlyDetectionUrgency === 'CRITICAL_EARLY'
      ? isTrapOrDump
        ? 'text-rose-300'
        : 'text-emerald-300'
      : whaleFlow.earlyDetectionUrgency === 'ELEVATED'
        ? 'text-amber-300'
        : 'text-slate-400';

  const smartBarPct = Math.max(0, Math.min(100, whaleFlow.smartMoneyScore));
  const riskBarPct = Math.max(0, Math.min(100, whaleFlow.manipulationRiskScore));

  return (
    <section
      aria-label={t('whaleFlow.title')}
      data-testid="whale-flow-panel"
      className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            {isTrapOrDump && whaleFlow.manipulationRiskScore >= 55 ? (
              <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
            ) : whaleFlow.earlyDetectionUrgency === 'CRITICAL_EARLY' ? (
              <Waves className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <Activity className="h-4 w-4 shrink-0 text-cyan-400" />
            )}
            <h3 className="font-display text-sm font-semibold text-slate-100">
              {t('whaleFlow.title')}
            </h3>
            <span className="font-mono text-xs text-slate-400">
              {symbol} · {exchange}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{t('whaleFlow.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] shrink-0">
          <span className={`font-semibold ${phaseCls}`}>
            {t(`whaleFlow.phase.${whaleFlow.phase}`)}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className={urgencyCls}>
            {t(`whaleFlow.urgency.${whaleFlow.earlyDetectionUrgency}`)}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span
            className={
              whaleFlow.tapeDataStatus === 'LIVE_TRADES'
                ? 'text-cyan-300'
                : 'text-amber-300'
            }
          >
            {t(`whaleFlow.tape.${whaleFlow.tapeDataStatus}`)}
          </span>
        </div>
      </div>

      {/* 4-Column Quantitative Whale & Manipulation Strip */}
      <div className="mt-3 grid grid-cols-1 gap-4 border-t border-slate-800/80 pt-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
        {/* Col 1: Smart Money vs Manipulation Risk */}
        <div>
          <p className="text-slate-400">{t('whaleFlow.col.smartRisk')}</p>
          <div className="mt-1 flex items-baseline gap-2 font-mono text-sm font-semibold tabular-nums">
            <span className={whaleFlow.smartMoneyScore >= 62 ? 'text-emerald-400' : 'text-slate-100'}>
              {t('whaleFlow.smartScore', { score: whaleFlow.smartMoneyScore })}
            </span>
            <span aria-hidden="true" className="text-slate-600">/</span>
            <span
              className={
                whaleFlow.manipulationRiskScore >= 60
                  ? 'text-rose-400'
                  : whaleFlow.manipulationRiskScore >= 40
                    ? 'text-amber-300'
                    : 'text-slate-300'
              }
            >
              {t('whaleFlow.spoofRisk', { score: whaleFlow.manipulationRiskScore })}
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5">
            <svg className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
              <rect x="0" y="0" width={smartBarPct} height="4" className="fill-emerald-400" />
            </svg>
            <svg className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
              <rect x="0" y="0" width={riskBarPct} height="4" className="fill-rose-400" />
            </svg>
          </div>
          <p className="mt-1 font-mono text-[10px] tabular-nums text-slate-400">
            {t('whaleFlow.levCap', {
              mult: whaleFlow.leverageCapMultiplier.toFixed(2),
              adj: `${whaleFlow.confidenceAdjustment >= 0 ? '+' : ''}${whaleFlow.confidenceAdjustment}`,
            })}
          </p>
        </div>

        {/* Col 2: Whale vs Retail Net Flow (Live Tape Only) */}
        <div>
          <p className="text-slate-400">{t('whaleFlow.col.netFlow')}</p>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 font-mono text-sm font-semibold tabular-nums">
            <span
              className={
                whaleFlow.whaleNetFlowUsd === null
                  ? 'text-slate-400'
                  : whaleFlow.whaleNetFlowUsd >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
              }
            >
              {t('whaleFlow.whaleNet')} {formatSignedCompactUsd(whaleFlow.whaleNetFlowUsd)}
            </span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span
              className={`text-xs ${
                whaleFlow.retailNetFlowUsd === null
                  ? 'text-slate-400'
                  : whaleFlow.retailNetFlowUsd >= 0
                    ? 'text-cyan-300'
                    : 'text-amber-300'
              }`}
            >
              {t('whaleFlow.retailNet')} {formatSignedCompactUsd(whaleFlow.retailNetFlowUsd)}
            </span>
          </div>
          <p className="mt-1.5 font-mono text-[10px] tabular-nums text-slate-400">
            {t('whaleFlow.thresholdNote', {
              threshold: formatCompactUsd(whaleFlow.whaleThresholdUsd),
              whales: whaleFlow.whaleTradeCount,
              total: whaleFlow.totalTapeTrades,
            })}
          </p>
        </div>

        {/* Col 3: Tape Velocity & Taker Aggression */}
        <div>
          <p className="text-slate-400">{t('whaleFlow.col.tapeVelocity')}</p>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 font-mono text-sm font-semibold tabular-nums">
            <span
              className={
                whaleFlow.takerBuyPct === null
                  ? 'text-slate-400'
                  : whaleFlow.takerBuyPct >= 56
                    ? 'text-emerald-400'
                    : whaleFlow.takerBuyPct <= 44
                      ? 'text-rose-400'
                      : 'text-slate-200'
              }
            >
              {t('whaleFlow.takerBuy', {
                pct: whaleFlow.takerBuyPct !== null ? whaleFlow.takerBuyPct.toFixed(1) : 'N/A',
              })}
            </span>
          </div>
          <p className="mt-1.5 font-mono text-[10px] tabular-nums text-slate-400">
            {t('whaleFlow.velocity', {
              vel:
                whaleFlow.tradeVelocityRatio !== null
                  ? whaleFlow.tradeVelocityRatio.toFixed(2)
                  : 'N/A',
            })}
            {whaleFlow.whaleBuyVolumeUsd !== null && whaleFlow.whaleSellVolumeUsd !== null
              ? ` · B ${formatCompactUsd(whaleFlow.whaleBuyVolumeUsd)} / S ${formatCompactUsd(whaleFlow.whaleSellVolumeUsd)}`
              : ''}
          </p>
        </div>

        {/* Col 4: Top Trader Positioning & L2 Spoof Walls */}
        <div>
          <p className="text-slate-400">{t('whaleFlow.col.positioningSpoof')}</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-100">
            {t('whaleFlow.topVsGlobal', {
              top:
                whaleFlow.topTraderLongShortRatio !== null
                  ? whaleFlow.topTraderLongShortRatio.toFixed(2)
                  : 'N/A',
              global:
                whaleFlow.globalLongShortRatio !== null
                  ? whaleFlow.globalLongShortRatio.toFixed(2)
                  : 'N/A',
            })}
          </p>
          <p
            className={`mt-1.5 font-mono text-[10px] tabular-nums ${
              whaleFlow.spoofAnalysis.dominantWallAction === 'BID_SPOOF_PULL' ||
              whaleFlow.spoofAnalysis.dominantWallAction === 'ASK_SPOOF_PULL'
                ? 'text-rose-300'
                : 'text-slate-400'
            }`}
          >
            {t(`whaleFlow.wallAction.${whaleFlow.spoofAnalysis.dominantWallAction}`)} ·{' '}
            {t('whaleFlow.l2Pulls', {
              bid: whaleFlow.spoofAnalysis.bidWallPullCount,
              ask: whaleFlow.spoofAnalysis.askWallPullCount,
            })}
          </p>
          {whaleFlow.smartVsRetailSpread !== null && (
            <p className="mt-0.5 font-mono text-[10px] tabular-nums text-cyan-300">
              {t('whaleFlow.spreadLs', {
                spread: `${whaleFlow.smartVsRetailSpread >= 0 ? '+' : ''}${whaleFlow.smartVsRetailSpread.toFixed(2)}`,
              })}
            </p>
          )}
        </div>
      </div>

      {/* Real-Time Whale Pressure Trajectory & CVD Divergence */}
      <WhalePressureChart whaleFlow={whaleFlow} history={whaleHistory} />

      {/* Early Triggers & Deterministic Rationale */}
      <div className="mt-3 border-t border-slate-800/80 pt-2.5 text-xs">
        <p className="leading-relaxed text-slate-300">{whaleFlow.rationale}</p>
        {whaleFlow.earlySignals.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-cyan-300/90">
            <span className="inline-flex items-center gap-1 font-sans font-medium text-slate-400">
              <AlertTriangle className="h-3 w-3 text-amber-300" />
              {t('whaleFlow.earlySignalsLabel')}:
            </span>
            {whaleFlow.earlySignals.map((sig, idx) => (
              <React.Fragment key={`${sig}-${idx}`}>
                {idx > 0 && (
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                )}
                <span>{sig}</span>
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
