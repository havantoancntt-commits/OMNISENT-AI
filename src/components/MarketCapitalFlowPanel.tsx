import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, RefreshCw, Radar, Waves } from 'lucide-react';
import { formatAssetPrice, formatCompactUsd } from '../engine/symbolSearch';
import type {
  MarketCapitalFlowPairSignal,
  MarketRotationRegime,
  MarketType,
  MarketWideCapitalFlowSnapshot,
} from '../engine/types';
import { useI18n } from '../i18n/I18nContext';
import { apiFetch } from '../lib/apiClient';
import { appendRealtimeSample } from '../engine/realtimeCharts';
import {
  CapitalFlowRealtimeChart,
  type CapitalFlowHistorySample,
} from './RealtimeCharts';
import { getWhalePhaseTone } from './WhaleFlowPanel';

interface MarketCapitalFlowPanelProps {
  externalMarketFlow?: MarketWideCapitalFlowSnapshot | null;
  compact?: boolean;
  onSelectPair?: (symbol: string, marketType: MarketType, exchange: string) => void;
}

function getRotationTone(regime: MarketRotationRegime): string {
  switch (regime) {
    case 'BROAD_INFLOW':
    case 'RISK_ON_ALT_ROTATION':
      return 'text-emerald-400';
    case 'BTC_DOMINANCE_SIPHON':
      return 'text-cyan-300';
    case 'RISK_OFF_OUTFLOW':
      return 'text-rose-400';
    default:
      return 'text-amber-300';
  }
}

export const MarketCapitalFlowPanel: React.FC<MarketCapitalFlowPanelProps> = ({
  externalMarketFlow = null,
  compact = false,
  onSelectPair,
}) => {
  const { t } = useI18n();
  const [flowData, setFlowData] = useState<MarketWideCapitalFlowSnapshot | null>(
    () => externalMarketFlow,
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [flowHistory, setFlowHistory] = useState<CapitalFlowHistorySample[]>(() =>
    externalMarketFlow
      ? [
          {
            timestampMs: Date.now(),
            spotSharePct: externalMarketFlow.spotVolumeSharePct,
            altMinusMajorPct:
              externalMarketFlow.altcoinsNetFlowBiasPct -
              externalMarketFlow.majorsNetFlowBiasPct,
            spotLeadPct: externalMarketFlow.spotLeadBiasPct,
          },
        ]
      : [],
  );

  useEffect(() => {
    if (externalMarketFlow) {
      setFlowData(externalMarketFlow);
      setFlowHistory((prev) =>
        appendRealtimeSample(
          prev,
          {
            timestampMs: Date.now(),
            spotSharePct: externalMarketFlow.spotVolumeSharePct,
            altMinusMajorPct:
              externalMarketFlow.altcoinsNetFlowBiasPct -
              externalMarketFlow.majorsNetFlowBiasPct,
            spotLeadPct: externalMarketFlow.spotLeadBiasPct,
          },
          36,
          1000,
        ),
      );
    }
  }, [externalMarketFlow]);

  const fetchMarketFlow = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/market/capital-flow');
      if (!res.ok) {
        setErrorMsg(t('marketFlow.error'));
        return;
      }
      const data = (await res.json()) as MarketWideCapitalFlowSnapshot;
      setFlowData(data);
      setFlowHistory((prev) =>
        appendRealtimeSample(
          prev,
          {
            timestampMs: Date.now(),
            spotSharePct: data.spotVolumeSharePct,
            altMinusMajorPct: data.altcoinsNetFlowBiasPct - data.majorsNetFlowBiasPct,
            spotLeadPct: data.spotLeadBiasPct,
          },
          36,
          1000,
        ),
      );
    } catch {
      setErrorMsg(t('marketFlow.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void fetchMarketFlow();
    const id = window.setInterval(() => {
      void fetchMarketFlow();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [fetchMarketFlow]);

  const renderPairRow = (item: MarketCapitalFlowPairSignal, variant: 'ANOMALY' | 'INFLOW' | 'OUTFLOW') => {
    const up = item.change24hPct >= 0;
    const isTrap =
      item.whalePhase === 'SPOOF_PUMP_TRAP' ||
      item.whalePhase === 'COORDINATED_DUMP' ||
      item.whalePhase === 'WHALE_DISTRIBUTION';
    const key = `${variant}-${item.symbol}-${item.marketType}-${item.exchange}`;

    return (
      <button
        key={key}
        type="button"
        onClick={() => onSelectPair?.(item.symbol, item.marketType, item.exchange)}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-slate-800/40"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="font-display text-xs font-semibold text-slate-100">
              {item.symbol}
            </span>
            <span className="font-mono text-[10px] text-slate-400">
              {item.exchange} · {item.marketType === 'PERPETUAL' ? 'PERP' : item.marketType}
            </span>
            {variant === 'ANOMALY' && (
              <span className={`font-mono text-[10px] font-semibold ${getWhalePhaseTone(item.whalePhase)}`}>
                · {t(`whaleFlow.phase.${item.whalePhase}`)}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-slate-400">
            {variant === 'ANOMALY'
              ? `Smart ${item.smartMoneyScore}/100 · Risk ${item.manipulationRiskScore}/100${
                  item.earlyAlertTag ? ` · ${item.earlyAlertTag}` : ''
                }`
              : `Flow ${item.flowScore >= 0 ? '+' : ''}${item.flowScore.toFixed(0)} · Vol ${formatCompactUsd(item.volume24hUsd)}${
                  item.fundingRatePct !== null ? ` · FR ${item.fundingRatePct.toFixed(3)}%` : ''
                }`}
          </p>
        </div>

        <div className="shrink-0 text-right font-mono tabular-nums">
          <p className="text-xs font-semibold text-slate-100">
            {formatAssetPrice(item.lastPrice)}
          </p>
          <p
            className={`inline-flex items-center justify-end gap-0.5 text-[10px] ${
              variant === 'ANOMALY' && isTrap
                ? 'text-rose-400'
                : up
                  ? 'text-emerald-400'
                  : 'text-rose-400'
            }`}
          >
            {up ? (
              <ArrowUpRight className="h-3 w-3" />
            ) : (
              <ArrowDownRight className="h-3 w-3" />
            )}
            {up ? '+' : ''}
            {item.change24hPct.toFixed(2)}%
          </p>
        </div>
      </button>
    );
  };

  const listCap = compact ? 3 : 5;

  return (
    <section
      aria-label={t('marketFlow.title')}
      data-testid="market-capital-flow-panel"
      className="om-card-surface rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex flex-col gap-2.5 border-b border-slate-800/80 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Waves className="h-4 w-4 shrink-0 text-cyan-400" />
            <h2 className="font-display text-sm font-semibold text-slate-100 sm:text-base">
              {t('marketFlow.title')}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{t('marketFlow.subtitle')}</p>
        </div>

        <button
          type="button"
          onClick={() => void fetchMarketFlow()}
          disabled={loading}
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-medium text-slate-200 whitespace-nowrap hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50 sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? t('marketFlow.refreshing') : t('marketFlow.refreshBtn')}</span>
        </button>
      </div>

      {errorMsg && (
        <p className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {errorMsg}
        </p>
      )}

      {!flowData ? (
        <div className="mt-3 rounded-lg border border-dashed border-slate-800 bg-[#070B12] px-4 py-6 text-center text-xs text-slate-400">
          {t('marketFlow.loading')}
        </div>
      ) : (
        <div className="mt-3 space-y-4">
          {/* 4-Column Rotation KPI Strip */}
          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-800/80 bg-[#070B12] px-3.5 py-2.5">
              <p className="text-[11px] text-slate-400">{t('marketFlow.kpi.regime')}</p>
              <p className={`mt-1 font-display text-sm font-semibold ${getRotationTone(flowData.rotationRegime)}`}>
                {t(`marketFlow.regime.${flowData.rotationRegime}`)}
              </p>
              <p
                className="mt-1 truncate text-[11px] text-slate-400"
                title={flowData.summaryText.replace(/^Regime\s+[A-Z0-9_]+:\s*/i, '')}
              >
                {flowData.summaryText.replace(/^Regime\s+[A-Z0-9_]+:\s*/i, '')}
              </p>
            </div>

            <div className="rounded-lg border border-slate-800/80 bg-[#070B12] px-3.5 py-2.5">
              <p className="text-[11px] text-slate-400">{t('marketFlow.kpi.spotPerp')}</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-100">
                Spot {flowData.spotVolumeSharePct.toFixed(1)}% · Perp {flowData.perpVolumeSharePct.toFixed(1)}%
              </p>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-cyan-300">
                {t('marketFlow.spotLead', {
                  pct: `${flowData.spotLeadBiasPct >= 0 ? '+' : ''}${flowData.spotLeadBiasPct.toFixed(2)}%`,
                })}
              </p>
            </div>

            <div className="rounded-lg border border-slate-800/80 bg-[#070B12] px-3.5 py-2.5">
              <p className="text-[11px] text-slate-400">{t('marketFlow.kpi.majorsAlts')}</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-100">
                {t('marketFlow.majorsLabel')}{' '}
                <span className={flowData.majorsNetFlowBiasPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {flowData.majorsNetFlowBiasPct >= 0 ? '+' : ''}
                  {flowData.majorsNetFlowBiasPct.toFixed(2)}%
                </span>
                {' · '}
                {t('marketFlow.altsLabel')}{' '}
                <span className={flowData.altcoinsNetFlowBiasPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {flowData.altcoinsNetFlowBiasPct >= 0 ? '+' : ''}
                  {flowData.altcoinsNetFlowBiasPct.toFixed(2)}%
                </span>
              </p>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-400">
                Δ Alt-Major {(flowData.altcoinsNetFlowBiasPct - flowData.majorsNetFlowBiasPct) >= 0 ? '+' : ''}
                {(flowData.altcoinsNetFlowBiasPct - flowData.majorsNetFlowBiasPct).toFixed(2)}%
              </p>
            </div>

            <div className="rounded-lg border border-slate-800/80 bg-[#070B12] px-3.5 py-2.5">
              <p className="text-[11px] text-slate-400">{t('marketFlow.kpi.coverage')}</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-cyan-300">
                {formatCompactUsd(flowData.totalVolume24hUsd)}
              </p>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-400">
                {t('marketFlow.pairsMeta', {
                  pairs: flowData.pairsEvaluated.toLocaleString('en-US'),
                  venues: flowData.venueFlows.length,
                })}
              </p>
            </div>
          </div>

          <CapitalFlowRealtimeChart
            venueFlows={flowData.venueFlows}
            history={flowHistory}
            snapshot={flowData}
          />

          {/* Exchange Flow Breakdown Row (compact unboxed inline strips) */}
          {flowData.venueFlows.length > 0 && (
            <div className="border-t border-slate-800/80 pt-3">
              <p className="mb-2 text-[11px] font-medium text-slate-400">
                {t('marketFlow.venuesTitle')}
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {flowData.venueFlows.map((v) => (
                  <div
                    key={v.exchange}
                    className="rounded-lg border border-slate-800/70 bg-[#070B12] px-3 py-2 font-mono tabular-nums"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <span className="truncate font-sans font-semibold text-slate-200">
                        {v.exchange}
                      </span>
                      <span className="text-slate-400">{v.sharePct.toFixed(1)}%</span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-1 text-xs">
                      <span className="text-slate-300">{formatCompactUsd(v.volume24hUsd)}</span>
                      <span
                        className={
                          v.flowBiasScore >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }
                      >
                        {v.avgChange24hPct >= 0 ? '+' : ''}
                        {v.avgChange24hPct.toFixed(2)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3-Column Capital Flow Lists: Early Whale Anomalies · Top Inflows · Top Outflows */}
          <div className="grid grid-cols-1 gap-4 border-t border-slate-800/80 pt-3 lg:grid-cols-3">
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <Radar className="h-3.5 w-3.5 text-cyan-400" />
                <span>
                  {t('marketFlow.anomaliesTitle', {
                    count: flowData.earlyWhaleAnomalies.length,
                  })}
                </span>
              </div>
              {flowData.earlyWhaleAnomalies.length > 0 ? (
                <div className="divide-y divide-slate-800/60">
                  {flowData.earlyWhaleAnomalies
                    .slice(0, listCap)
                    .map((item) => renderPairRow(item, 'ANOMALY'))}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-slate-800 bg-[#070B12] px-3 py-4 text-[11px] leading-relaxed text-slate-400">
                  {t('marketFlow.emptyAnomalies')}
                </p>
              )}
            </div>

            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                <ArrowUpRight className="h-3.5 w-3.5" />
                <span>{t('marketFlow.inflowsTitle')}</span>
              </div>
              <div className="divide-y divide-slate-800/60">
                {flowData.topInflows
                  .slice(0, listCap)
                  .map((item) => renderPairRow(item, 'INFLOW'))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-rose-400">
                <ArrowDownRight className="h-3.5 w-3.5" />
                <span>{t('marketFlow.outflowsTitle')}</span>
              </div>
              <div className="divide-y divide-slate-800/60">
                {flowData.topOutflows
                  .slice(0, listCap)
                  .map((item) => renderPairRow(item, 'OUTFLOW'))}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
