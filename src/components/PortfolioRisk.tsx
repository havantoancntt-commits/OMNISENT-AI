import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Award, GitBranch, OctagonAlert, RefreshCw, Save, ShieldCheck } from 'lucide-react';
import type {
  AutoExecutionConfig,
  AutoExecutionEngineStatus,
  Candle,
  ClosePositionResponse,
  LiveCalibrationProfile,
  MarketType,
  OrderRecord,
  PnlHistoryPoint,
  PortfolioCorrelationGuard,
  PortfolioSummary,
  PortfolioTailRiskSnapshot,
  Position,
  RiskConfig,
  TradingMode,
  VerifiedTrackRecordResponse,
} from '../engine/types';
import { formatSignedUsd } from '../engine/pnlHistory';
import { useI18n } from '../i18n/I18nContext';
import { apiFetch } from '../lib/apiClient';
import { computeTailRiskInWorker } from '../lib/quantWorkerClient';
import { ActivePositionsPanel } from './ActivePositionsPanel';
import { AutoTradePanel } from './AutoTradePanel';
import { PortfolioPnlD3Chart } from './PortfolioPnlD3Chart';

interface PortfolioRiskProps {
  portfolio: PortfolioSummary;
  positions: Position[];
  pnlHistory: PnlHistoryPoint[];
  orders: OrderRecord[];
  riskConfig: RiskConfig;
  correlationGuard?: PortfolioCorrelationGuard | null;
  tradingMode: TradingMode;
  onClosePosition: (id: string) => Promise<ClosePositionResponse | void> | void;
  onUpdateSlTp?: (id: string, stopLoss: number, takeProfit: number) => Promise<{ ok: boolean; error?: string }>;
  onInspectSymbol?: (symbol: string, marketType: MarketType, exchange?: string) => void;
  onSaveRiskConfig: (cfg: RiskConfig) => Promise<boolean | void>;
  onChangeMode: (mode: TradingMode) => Promise<void>;
  onEmergencyStop: () => Promise<void>;
  autoExecutionStatus?: AutoExecutionEngineStatus | null;
  onUpdateAutoConfig?: (partial: Partial<AutoExecutionConfig>) => Promise<{ ok: boolean; error?: string }>;
  onRunAutoCycle?: () => Promise<{ ok: boolean; error?: string }>;
  onApproveAutoProposal?: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onRejectAutoProposal?: (id: string) => Promise<{ ok: boolean; error?: string }>;
}

export const PortfolioRisk: React.FC<PortfolioRiskProps> = ({
  portfolio,
  positions,
  pnlHistory,
  orders,
  riskConfig,
  correlationGuard = null,
  tradingMode,
  onClosePosition,
  onUpdateSlTp,
  onInspectSymbol,
  onSaveRiskConfig,
  onChangeMode,
  onEmergencyStop,
  autoExecutionStatus = null,
  onUpdateAutoConfig,
  onRunAutoCycle,
  onApproveAutoProposal,
  onRejectAutoProposal,
}) => {
  const { t } = useI18n();
  const [draft, setDraft] = useState<RiskConfig>(riskConfig);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [simPaths, setSimPaths] = useState<500 | 1500 | 3000>(500);
  const [workerTailRisk, setWorkerTailRisk] = useState<PortfolioTailRiskSnapshot | null>(null);
  const [workerMeta, setWorkerMeta] = useState<{ computeMs: number; executedInWorker: boolean } | null>(
    null,
  );
  const [workerComputing, setWorkerComputing] = useState(false);
  const [trackRecord, setTrackRecord] = useState<VerifiedTrackRecordResponse | null>(null);
  const [liveCalibrationFallback, setLiveCalibrationFallback] = useState<LiveCalibrationProfile | null>(null);
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const candlesCacheRef = useRef<Record<string, Candle[]>>({});

  useEffect(() => {
    setDraft(riskConfig);
  }, [riskConfig]);

  const loadTrackRecord = useCallback(async () => {
    setTrackLoading(true);
    setTrackError(null);
    try {
      const res = await apiFetch('/api/analytics/verified-track-record');
      if (!res.ok) {
        setTrackError(t('track.loadError'));
        return;
      }
      const data = (await res.json()) as VerifiedTrackRecordResponse;
      setTrackRecord(data);
      if (data.liveCalibration) {
        setLiveCalibrationFallback(data.liveCalibration);
      } else {
        const calRes = await apiFetch('/api/analytics/calibration');
        if (calRes.ok) {
          const calJson = (await calRes.json()) as { calibration?: LiveCalibrationProfile };
          if (calJson.calibration) setLiveCalibrationFallback(calJson.calibration);
        }
      }
    } catch {
      setTrackError(t('track.loadError'));
    } finally {
      setTrackLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadTrackRecord();
  }, [loadTrackRecord, orders.length, positions.length, portfolio.realizedPnlUsd]);

  const portfolioRef = useRef(portfolio);
  portfolioRef.current = portfolio;
  const correlationGuardRef = useRef(correlationGuard);
  correlationGuardRef.current = correlationGuard;

  useEffect(() => {
    let cancelled = false;

    const runWorkerStress = async () => {
      if (positions.length === 0) {
        const res = await computeTailRiskInWorker({
          positions: [],
          portfolio: portfolioRef.current,
          candlesBySymbol: {},
          riskConfig,
          correlationGuard: correlationGuardRef.current,
          simulations: simPaths,
        });
        if (!cancelled) {
          setWorkerTailRisk(res.snapshot);
          setWorkerMeta({ computeMs: res.computeMs, executedInWorker: res.executedInWorker });
        }
        return;
      }

      setWorkerComputing(true);
      const candlesBySymbol: Record<string, Candle[]> = {};
      await Promise.all(
        positions.map(async (pos) => {
          const cacheKey = `${pos.exchange}:${pos.marketType}:${pos.symbol}`;
          const cached = candlesCacheRef.current[cacheKey];
          if (cached && cached.length >= 12) {
            candlesBySymbol[pos.symbol] = cached;
            return;
          }
          try {
            const res = await apiFetch(
              `/api/market/candles?symbol=${encodeURIComponent(pos.symbol)}&marketType=${encodeURIComponent(
                pos.marketType,
              )}&exchange=${encodeURIComponent(pos.exchange)}&timeframe=1h&limit=72`,
            );
            if (res.ok) {
              const data = (await res.json()) as { candles?: Candle[] };
              if (Array.isArray(data.candles) && data.candles.length > 0) {
                candlesCacheRef.current[cacheKey] = data.candles;
                candlesBySymbol[pos.symbol] = data.candles;
              }
            }
          } catch {
            // fallback gracefully to engine baseline volatility
          }
        }),
      );

      if (cancelled) return;
      const out = await computeTailRiskInWorker({
        positions,
        portfolio: portfolioRef.current,
        candlesBySymbol,
        riskConfig,
        correlationGuard: correlationGuardRef.current,
        simulations: simPaths,
      });
      if (!cancelled) {
        setWorkerTailRisk(out.snapshot);
        setWorkerMeta({ computeMs: out.computeMs, executedInWorker: out.executedInWorker });
        setWorkerComputing(false);
      }
    };

    void runWorkerStress();
    return () => {
      cancelled = true;
    };
  }, [
    positions,
    portfolio.totalEquityUsd,
    portfolio.currentDrawdownPct,
    riskConfig,
    correlationGuard?.averageAbsCorrelation,
    simPaths,
  ]);

  const activeTailRisk = workerTailRisk ?? correlationGuard?.tailRisk ?? null;
  const liveCalibration = trackRecord?.liveCalibration ?? liveCalibrationFallback;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    const saved = await onSaveRiskConfig(draft);
    setSaving(false);
    if (saved !== false) {
      setSavedMsg(t('port.riskSaved'));
    }
  };

  const modes: Array<{ id: TradingMode; label: string; desc: string }> = [
    { id: 'ANALYSIS_ONLY', label: t('port.mode.ANALYSIS_ONLY.title'), desc: t('port.mode.ANALYSIS_ONLY.desc') },
    { id: 'PAPER', label: t('port.mode.PAPER.title'), desc: t('port.mode.PAPER.desc') },
    { id: 'SEMI_AUTO', label: t('port.mode.SEMI_AUTO.title'), desc: t('port.mode.SEMI_AUTO.desc') },
    { id: 'FULL_AUTO', label: t('port.mode.FULL_AUTO.title'), desc: t('port.mode.FULL_AUTO.desc') },
  ];

  return (
    <div className="space-y-6">
      {/* Portfolio Metrics + Mode Controls */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-7">
          <h2 className="font-display text-base font-semibold text-slate-100">
            {t('port.title', { mode: portfolio.mode })}
          </h2>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 font-mono tabular-nums">
            <div>
              <p className="font-sans text-xs text-slate-400">{t('port.totalEquity')}</p>
              <p className="mt-1 text-xl font-semibold text-slate-50">
                ${portfolio.totalEquityUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </p>
            </div>
            <div>
              <p className="font-sans text-xs text-slate-400">{t('port.availableBal')}</p>
              <p className="mt-1 text-xl font-semibold text-slate-200">
                ${portfolio.availableBalanceUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </p>
            </div>
            <div>
              <p className="font-sans text-xs text-slate-400">{t('port.usedMargin')}</p>
              <p className="mt-1 text-xl font-semibold text-cyan-400">
                ${portfolio.usedMarginUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </p>
            </div>
            <div>
              <p className="font-sans text-xs text-slate-400">Realized PnL</p>
              <p
                className={`mt-1 text-base font-semibold ${
                  portfolio.realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatSignedUsd(portfolio.realizedPnlUsd)}
              </p>
            </div>
            <div>
              <p className="font-sans text-xs text-slate-400">Unrealized PnL</p>
              <p
                className={`mt-1 text-base font-semibold ${
                  portfolio.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatSignedUsd(portfolio.unrealizedPnlUsd)}
              </p>
            </div>
            <div>
              <p className="font-sans text-xs text-slate-400">{t('port.drawdownFees')}</p>
              <p className="mt-1 text-base font-semibold text-amber-400">
                {portfolio.currentDrawdownPct}% · ${portfolio.totalFeesUsd.toFixed(2)}
              </p>
            </div>
          </div>
        </div>

        {/* Autonomous Trading Mode & Emergency Stop */}
        <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-100">
              {t('port.modeTitle')}
            </h2>
            <span
              className={`font-mono text-xs font-semibold ${
                tradingMode === 'EMERGENCY_STOP' ? 'text-rose-400' : 'text-cyan-400'
              }`}
            >
              {tradingMode}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            {modes.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeMode(m.id)}
                className={`min-h-[54px] rounded-lg border p-2.5 text-left transition-colors ${
                  tradingMode === m.id
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-[#0A101B] text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="block text-xs font-semibold">{m.label}</span>
                <span className="mt-0.5 block text-[11px] opacity-80">{m.desc}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onEmergencyStop}
            className="mt-3 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border border-rose-500/50 bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500"
          >
            <OctagonAlert className="h-4 w-4" />
            <span>{t('port.emergencyBtn')}</span>
          </button>
        </div>
      </section>

      {/* Autonomous 9-Gate Auto-Execution Console */}
      {autoExecutionStatus &&
        onUpdateAutoConfig &&
        onRunAutoCycle &&
        onApproveAutoProposal &&
        onRejectAutoProposal && (
          <AutoTradePanel
            variant="full"
            status={autoExecutionStatus}
            onUpdateConfig={onUpdateAutoConfig}
            onRunCycle={onRunAutoCycle}
            onApproveProposal={onApproveAutoProposal}
            onRejectProposal={onRejectAutoProposal}
            openPositionsCount={positions.length}
          />
        )}

      {/* Real-Time D3.js Realized & Unrealized PnL Chart */}
      <PortfolioPnlD3Chart
        history={pnlHistory}
        currentRealizedUsd={portfolio.realizedPnlUsd}
        currentUnrealizedUsd={portfolio.unrealizedPnlUsd}
        currentEquityUsd={portfolio.totalEquityUsd}
        openPositionsCount={positions.length}
      />

      {/* Active Running Positions with Full Telemetry & SL/TP Controls */}
      <ActivePositionsPanel
        positions={positions}
        title={t('port.positionsTitle', { count: positions.length })}
        onClosePosition={onClosePosition}
        onUpdateSlTp={onUpdateSlTp}
        onInspectSymbol={onInspectSymbol}
      />

      {/* Audited Verified Track Record & SHA-256 Proof Seal */}
      <section
        data-testid="verified-track-record-panel"
        className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 shrink-0 text-cyan-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                {t('track.title')}
              </h2>
              <p className="text-xs text-slate-400">{t('track.subtitle')}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {trackRecord && (
              <>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    trackRecord.liveExecutionEnabled ? 'text-amber-300' : 'text-emerald-400'
                  }`}
                >
                  {trackRecord.liveExecutionEnabled
                    ? t('track.liveBadge')
                    : t('track.paperLockedBadge')}
                </span>
                <span className="text-slate-600">·</span>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    trackRecord.statisticalConfidence === 'HIGH_SAMPLE'
                      ? 'text-emerald-400'
                      : trackRecord.statisticalConfidence === 'MODERATE_SAMPLE'
                        ? 'text-cyan-300'
                        : 'text-amber-300'
                  }`}
                >
                  {t(`track.conf.${trackRecord.statisticalConfidence}`)}
                </span>
              </>
            )}
            <button
              type="button"
              data-testid="refresh-track-record-btn"
              onClick={() => void loadTrackRecord()}
              disabled={trackLoading}
              className="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#070B12] px-3 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${trackLoading ? 'animate-spin' : ''}`} />
              <span>{t('track.refreshBtn')}</span>
            </button>
          </div>
        </div>

        {trackError && (
          <p className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {trackError}
          </p>
        )}

        {trackRecord && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 font-mono tabular-nums">
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">{t('track.closedTrades')}</p>
                <p className="mt-1 text-base font-semibold text-slate-100">
                  {trackRecord.sampleSize.closedTradesCount}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">{t('track.winRate')}</p>
                <p className="mt-1 text-base font-semibold text-cyan-300">
                  {trackRecord.performance.winRatePct !== null
                    ? `${trackRecord.performance.winRatePct.toFixed(1)}%`
                    : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">{t('track.profitFactor')}</p>
                <p className="mt-1 text-base font-semibold text-slate-100">
                  {trackRecord.performance.profitFactor !== null
                    ? trackRecord.performance.profitFactor.toFixed(2)
                    : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">{t('track.expectancy')}</p>
                <p
                  className={`mt-1 text-base font-semibold ${
                    (trackRecord.performance.expectancyUsd ?? 0) >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }`}
                >
                  {trackRecord.performance.expectancyUsd !== null
                    ? `${formatSignedUsd(trackRecord.performance.expectancyUsd)} (${
                        trackRecord.performance.expectancyR !== null
                          ? `${trackRecord.performance.expectancyR >= 0 ? '+' : ''}${trackRecord.performance.expectancyR.toFixed(2)}R`
                          : '—'
                      })`
                    : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">{t('track.maxDrawdown')}</p>
                <p className="mt-1 text-base font-semibold text-amber-300">
                  {trackRecord.performance.maxObservedDrawdownPct.toFixed(2)}%
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">{t('track.sharpeProxy')}</p>
                <p className="mt-1 text-base font-semibold text-slate-100">
                  {trackRecord.performance.sharpeProxy !== null
                    ? trackRecord.performance.sharpeProxy.toFixed(2)
                    : '—'}
                </p>
              </div>
            </div>

            {trackRecord.sampleSize.closedTradesCount === 0 && (
              <p className="text-xs text-slate-400">{t('track.emptyState')}</p>
            )}

            {trackRecord.regimeEdgeBreakdown.length > 0 && (
              <div className="overflow-x-auto">
                <p className="mb-2 text-xs font-semibold text-slate-300">
                  {t('track.regimeTitle')}
                </p>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-1.5 pr-3 font-medium">{t('track.regimeCol')}</th>
                      <th className="py-1.5 pr-3 text-right font-medium">{t('track.tradesCol')}</th>
                      <th className="py-1.5 pr-3 text-right font-medium">{t('track.winRateCol')}</th>
                      <th className="py-1.5 pr-3 text-right font-medium">{t('track.avgRCol')}</th>
                      <th className="py-1.5 text-right font-medium">{t('track.netPnlCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {trackRecord.regimeEdgeBreakdown.map((item) => (
                      <tr key={item.regime}>
                        <td className="py-1.5 pr-3 font-sans text-slate-200">{item.regime}</td>
                        <td className="py-1.5 pr-3 text-right text-slate-300">{item.tradesCount}</td>
                        <td className="py-1.5 pr-3 text-right text-cyan-300">
                          {item.winRatePct.toFixed(1)}%
                        </td>
                        <td className="py-1.5 pr-3 text-right text-slate-200">
                          {item.avgRMultiple >= 0 ? '+' : ''}
                          {item.avgRMultiple.toFixed(2)}R
                        </td>
                        <td
                          className={`py-1.5 text-right font-semibold ${
                            item.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatSignedUsd(item.netPnlUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2 text-[11px]">
              <span
                className={`font-medium ${
                  trackRecord.auditSeal.chainValid ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {trackRecord.auditSeal.chainValid
                  ? t('track.sealValid', { count: trackRecord.auditSeal.checkedEntries })
                  : t('track.sealInvalid', { count: trackRecord.auditSeal.brokenIds.length })}
              </span>
              <span className="font-mono text-slate-400">
                {t('track.digestLabel')}: {trackRecord.auditSeal.proofDigestSha256.slice(0, 16)}…
              </span>
            </div>
            <p className="text-[11px] text-slate-400">{trackRecord.disclaimer}</p>
          </div>
        )}
      </section>

      {/* Live Trading Journal & Self-Calibrating Bayesian Edge Matrix */}
      {liveCalibration && (
        <section
          data-testid="live-calibration-panel"
          className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-100">
                  {t('port.calib.title')}
                </h2>
                <p className="text-xs text-slate-400">{t('port.calib.subtitle')}</p>
              </div>
            </div>
            <span
              className={`font-mono text-[11px] font-semibold ${
                liveCalibration.status === 'CONVERGED'
                  ? 'text-emerald-400'
                  : liveCalibration.status === 'CALIBRATING'
                    ? 'text-cyan-300'
                    : 'text-amber-300'
              }`}
            >
              {t(`port.calib.status.${liveCalibration.status}`)} · {liveCalibration.sampleTradesCount} trades
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono tabular-nums">
            <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('port.calib.winRate')}</p>
              <p className="mt-1 text-base font-semibold text-cyan-300">
                {liveCalibration.overallBayesianWinRatePct.toFixed(1)}%
              </p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('port.calib.riskMult')}</p>
              <p
                className={`mt-1 text-base font-semibold ${
                  liveCalibration.adaptiveRiskMultiplier >= 1
                    ? 'text-emerald-400'
                    : liveCalibration.adaptiveRiskMultiplier < 0.85
                      ? 'text-amber-300'
                      : 'text-slate-100'
                }`}
              >
                {liveCalibration.adaptiveRiskMultiplier.toFixed(2)}x
              </p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('port.calib.confOffset')}</p>
              <p
                className={`mt-1 text-base font-semibold ${
                  liveCalibration.confidenceOffset > 0
                    ? 'text-emerald-400'
                    : liveCalibration.confidenceOffset < 0
                      ? 'text-rose-400'
                      : 'text-slate-200'
                }`}
              >
                {liveCalibration.confidenceOffset >= 0 ? '+' : ''}
                {liveCalibration.confidenceOffset} pts
              </p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
              <p className="font-sans text-[11px] text-slate-400">{t('port.calib.blockedSessions')}</p>
              <p
                className={`mt-1 font-sans text-xs font-semibold ${
                  liveCalibration.blockedUtcSessions.length > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {liveCalibration.blockedUtcSessions.length > 0
                  ? liveCalibration.blockedUtcSessions.join(', ')
                  : t('port.calib.noneBlocked')}
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-800 bg-[#070B12] p-3 overflow-x-auto">
              <p className="mb-2 text-xs font-semibold text-slate-200">
                {t('port.calib.sessionsTitle', { session: liveCalibration.currentSessionUtc })}
              </p>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-1.5 pr-2 font-medium">{t('port.calib.thBucket')}</th>
                    <th className="py-1.5 pr-2 text-right font-medium">{t('port.calib.thTrades')}</th>
                    <th className="py-1.5 pr-2 text-right font-medium">{t('port.calib.thBayesWin')}</th>
                    <th className="py-1.5 pr-2 text-right font-medium">{t('port.calib.thAvgR')}</th>
                    <th className="py-1.5 text-right font-medium">{t('port.calib.thVerdict')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {liveCalibration.sessions.map((b) => (
                    <tr
                      key={b.key}
                      className={b.key === liveCalibration.currentSessionUtc ? 'bg-cyan-500/8' : ''}
                    >
                      <td className="py-1.5 pr-2 font-sans text-slate-200">{b.label}</td>
                      <td className="py-1.5 pr-2 text-right text-slate-300">{b.tradesCount}</td>
                      <td className="py-1.5 pr-2 text-right text-cyan-300">
                        {b.bayesianWinRatePct.toFixed(1)}%
                      </td>
                      <td className="py-1.5 pr-2 text-right text-slate-200">
                        {b.avgRMultiple >= 0 ? '+' : ''}
                        {b.avgRMultiple.toFixed(2)}R
                      </td>
                      <td
                        className={`py-1.5 text-right font-sans text-[11px] font-semibold ${
                          b.edgeVerdict === 'STRONG_EDGE'
                            ? 'text-emerald-400'
                            : b.edgeVerdict === 'NEGATIVE_DRAG'
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {t(`port.calib.verdict.${b.edgeVerdict}`)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#070B12] p-3 overflow-x-auto">
              <p className="mb-2 text-xs font-semibold text-slate-200">
                {t('port.calib.directionTitle')}
              </p>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-1.5 pr-2 font-medium">{t('port.calib.thBucket')}</th>
                    <th className="py-1.5 pr-2 text-right font-medium">{t('port.calib.thTrades')}</th>
                    <th className="py-1.5 pr-2 text-right font-medium">{t('port.calib.thBayesWin')}</th>
                    <th className="py-1.5 pr-2 text-right font-medium">{t('port.calib.thNetPnl')}</th>
                    <th className="py-1.5 text-right font-medium">{t('port.calib.thVerdict')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {[...liveCalibration.directions, ...liveCalibration.topSymbols.slice(0, 4)].map((b) => (
                    <tr key={`${b.key}-${b.label}`}>
                      <td className="py-1.5 pr-2 font-sans font-medium text-slate-200">{b.label}</td>
                      <td className="py-1.5 pr-2 text-right text-slate-300">{b.tradesCount}</td>
                      <td className="py-1.5 pr-2 text-right text-cyan-300">
                        {b.bayesianWinRatePct.toFixed(1)}%
                      </td>
                      <td
                        className={`py-1.5 pr-2 text-right ${
                          b.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatSignedUsd(b.netPnlUsd)}
                      </td>
                      <td
                        className={`py-1.5 text-right font-sans text-[11px] font-semibold ${
                          b.edgeVerdict === 'STRONG_EDGE'
                            ? 'text-emerald-400'
                            : b.edgeVerdict === 'NEGATIVE_DRAG'
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {t(`port.calib.verdict.${b.edgeVerdict}`)}
                      </td>
                    </tr>
                  ))}
                  {liveCalibration.topSymbols.length === 0 && (
                    <tr>
                      <td colSpan={5} className="pt-2 font-sans text-[11px] text-slate-500">
                        {t('port.calib.emptySymbols')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {liveCalibration.calibrationNotes.length > 0 && (
            <ul className="mt-3 space-y-1 text-[11px] text-slate-400">
              {liveCalibration.calibrationNotes.map((note, idx) => (
                <li key={idx}>• {note}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Cross-Asset Pearson Correlation Matrix & Concentration Guard */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-cyan-400 shrink-0" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                {t('corr.title')}
              </h2>
              <p className="text-xs text-slate-400">{t('corr.subtitle')}</p>
            </div>
          </div>
          {correlationGuard && (
            <span
              className={`font-mono text-xs font-semibold ${
                correlationGuard.concentrationWarning === 'HIGH'
                  ? 'text-rose-400'
                  : correlationGuard.concentrationWarning === 'MODERATE'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
              }`}
            >
              {t('corr.concentrationLabel')}: {correlationGuard.concentrationWarning}
            </span>
          )}
        </div>

        {activeTailRisk && (
          <div
            data-testid="monte-carlo-tail-risk"
            className="mt-4 rounded-lg border border-slate-800 bg-[#070B12] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  {t('alphaV3.tailTitle', { sims: activeTailRisk.simulations })}
                </span>
                {workerMeta && (
                  <span
                    data-testid="monte-carlo-worker-badge"
                    className="font-mono text-[10px] tabular-nums text-cyan-300"
                  >
                    {workerComputing
                      ? t('alphaV3.workerComputing')
                      : t('alphaV3.workerOffload', { ms: workerMeta.computeMs.toFixed(1) })}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded border border-slate-800 bg-[#0A101B] p-0.5 font-mono text-[10px]">
                  {([500, 1500, 3000] as const).map((depth) => (
                    <button
                      key={depth}
                      type="button"
                      data-testid={`mc-paths-${depth}`}
                      onClick={() => setSimPaths(depth)}
                      className={`min-h-[26px] rounded px-2 font-medium transition-colors ${
                        simPaths === depth
                          ? 'bg-cyan-500/20 text-cyan-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t('alphaV3.pathsBtn', { count: depth })}
                    </button>
                  ))}
                </div>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    activeTailRisk.stressVerdict === 'TAIL_ALERT'
                      ? 'text-rose-400'
                      : activeTailRisk.stressVerdict === 'ELEVATED'
                        ? 'text-amber-300'
                        : 'text-emerald-400'
                  }`}
                >
                  {t(`alphaV3.stress.${activeTailRisk.stressVerdict}`)}
                </span>
              </div>
            </div>

            {positions.length === 0 ? (
              <p className="pt-2 text-xs text-slate-400">{t('alphaV3.tailEmpty')}</p>
            ) : (
              <div className="mt-2.5 grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono tabular-nums">
                <div>
                  <p className="font-sans text-[11px] text-slate-400">{t('alphaV3.var95')}</p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-100">
                    -${activeTailRisk.var95Usd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </p>
                </div>
                <div>
                  <p className="font-sans text-[11px] text-slate-400">{t('alphaV3.var99')}</p>
                  <p className="mt-0.5 text-sm font-semibold text-amber-300">
                    -${activeTailRisk.var99Usd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </p>
                </div>
                <div>
                  <p className="font-sans text-[11px] text-slate-400">{t('alphaV3.cvar99')}</p>
                  <p className="mt-0.5 text-sm font-semibold text-rose-400">
                    -${activeTailRisk.cvar99Usd.toLocaleString('en-US', { minimumFractionDigits: 2 })} ({activeTailRisk.cvar99PctEquity.toFixed(2)}%)
                  </p>
                </div>
                <div>
                  <p className="font-sans text-[11px] text-slate-400">{t('alphaV3.ddBreach')}</p>
                  <p className="mt-0.5 text-sm font-semibold text-cyan-300">
                    {activeTailRisk.drawdownBreachProbPct.toFixed(1)}%
                  </p>
                  {activeTailRisk.dominantRiskDriver && (
                    <p className="mt-0.5 font-sans text-[10px] text-slate-400">
                      {t('alphaV3.driver', { sym: activeTailRisk.dominantRiskDriver })}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {correlationGuard && correlationGuard.pairs.length > 0 ? (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono tabular-nums">
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">
                  {t('corr.diversificationLabel')}
                </p>
                <p className="mt-1 text-lg font-semibold text-cyan-300">
                  {correlationGuard.diversificationScore}/100
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">{t('corr.avgCorrLabel')}</p>
                <p className="mt-1 text-lg font-semibold text-slate-100">
                  {correlationGuard.averageAbsCorrelation.toFixed(3)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">{t('corr.netExposureLabel')}</p>
                <p className="mt-1 text-base font-semibold text-slate-100">
                  ${correlationGuard.netDirectionalExposureUsd.toLocaleString('en-US')} / $
                  {correlationGuard.grossExposureUsd.toLocaleString('en-US')}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070B12] px-3 py-2.5">
                <p className="font-sans text-[11px] text-slate-400">
                  {t('corr.concentrationLabel')}
                </p>
                <p
                  className={`mt-1 text-base font-semibold ${
                    correlationGuard.concentrationWarning === 'HIGH'
                      ? 'text-rose-400'
                      : correlationGuard.concentrationWarning === 'MODERATE'
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                  }`}
                >
                  {correlationGuard.concentrationWarning}
                </p>
              </div>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-3 font-medium">{t('corr.pairCol')}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t('corr.rhoCol')}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t('corr.barsCol')}</th>
                    <th className="py-2 text-right font-medium">{t('corr.tierCol')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {correlationGuard.pairs.map((p) => (
                    <tr key={`${p.symbolA}-${p.symbolB}`}>
                      <td className="py-2 pr-3 font-sans font-medium text-slate-100">
                        {p.symbolA} ↔ {p.symbolB}
                      </td>
                      <td
                        className={`py-2 pr-3 text-right font-semibold ${
                          Math.abs(p.correlation) >= 0.78
                            ? 'text-amber-400'
                            : p.correlation < 0
                              ? 'text-emerald-400'
                              : 'text-slate-200'
                        }`}
                      >
                        {p.correlation >= 0 ? '+' : ''}
                        {p.correlation.toFixed(3)}
                      </td>
                      <td className="py-2 pr-3 text-right text-slate-400">{p.overlapBars}</td>
                      <td
                        className={`py-2 text-right font-sans text-[11px] font-semibold ${
                          p.riskTier === 'HIGH_CONCENTRATION'
                            ? 'text-rose-400'
                            : p.riskTier === 'MODERATE'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }`}
                      >
                        {t(`corr.tier.${p.riskTier}`)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="py-6 text-center text-xs text-slate-400">{t('corr.empty')}</p>
        )}
      </section>

      {/* Deterministic Risk Config + Order Ledger */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-5"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              {t('port.riskTitle')}
            </h2>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="rc-rtrade">
                {t('port.risk.perTrade')}
              </label>
              <input
                id="rc-rtrade"
                type="number"
                step={0.05}
                min={0.05}
                max={2}
                value={draft.riskPerTradePct}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setDraft({ ...draft, riskPerTradePct: val });
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="rc-maxr">
                {t('port.risk.maxTrade')}
              </label>
              <input
                id="rc-maxr"
                type="number"
                step={0.05}
                min={0.1}
                max={3}
                value={draft.maxRiskPerTradePct}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setDraft({ ...draft, maxRiskPerTradePct: val });
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="rc-daily">
                {t('port.risk.dailyLimit')}
              </label>
              <input
                id="rc-daily"
                type="number"
                step={0.1}
                min={0.5}
                max={10}
                value={draft.dailyLossLimitPct}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setDraft({ ...draft, dailyLossLimitPct: val });
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="rc-dd">
                {t('port.risk.maxDd')}
              </label>
              <input
                id="rc-dd"
                type="number"
                step={0.5}
                min={2}
                max={25}
                value={draft.maxDrawdownPct}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setDraft({ ...draft, maxDrawdownPct: val });
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="rc-lev">
                {t('port.risk.maxLev')}
              </label>
              <input
                id="rc-lev"
                type="number"
                min={1}
                max={10}
                value={draft.maxLeverage}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setDraft({ ...draft, maxLeverage: val });
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="rc-rr">
                {t('port.risk.minRr')}
              </label>
              <input
                id="rc-rr"
                type="number"
                step={0.1}
                min={1}
                max={5}
                value={draft.minRiskReward}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setDraft({ ...draft, minRiskReward: val });
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="rc-maxpos">
                {t('port.risk.maxPos')}
              </label>
              <input
                id="rc-maxpos"
                type="number"
                min={1}
                max={10}
                value={draft.maxOpenPositions}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setDraft({ ...draft, maxOpenPositions: val });
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400" htmlFor="rc-asset-exp">
                {t('port.risk.maxExposure')}
              </label>
              <input
                id="rc-asset-exp"
                type="number"
                min={10}
                max={50}
                step={5}
                value={draft.maxSingleAssetExposurePct}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) setDraft({ ...draft, maxSingleAssetExposurePct: val });
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono tabular-nums text-slate-100"
              />
            </div>
          </div>

          {savedMsg && <p className="mt-3 text-xs text-emerald-400">{savedMsg}</p>}

          <button
            type="submit"
            disabled={saving}
            className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? t('port.risk.savingBtn') : t('port.risk.saveBtn')}</span>
          </button>
        </form>

        <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-7">
          <h2 className="mb-3 font-display text-base font-semibold text-slate-100">
            {t('port.ordersTitle', { count: orders.length })}
          </h2>
          {orders.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              {t('port.ordersEmpty')}
            </p>
          ) : (
            <div className="max-h-80 overflow-x-auto overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-3 font-medium">{t('port.thTime')}</th>
                    <th className="py-2 pr-3 font-medium">{t('port.thPairStrat')}</th>
                    <th className="py-2 pr-3 font-medium">{t('port.thOrderQty')}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t('port.thPriceLevels')}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t('port.thFeeSlip')}</th>
                    <th className="py-2 text-right font-medium">{t('port.thRiskStatus')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {orders.map((o) => (
                    <tr key={o.id}>
                      <td className="py-2.5 pr-3 text-slate-400 whitespace-nowrap">
                        {o.createdAtUtc.slice(11, 19)}
                      </td>
                      <td className="py-2.5 pr-3 font-sans">
                        <span className="font-semibold text-slate-100">{o.symbol}</span>
                        <span className="block text-[10px] text-slate-500">
                          {o.exchange} · {o.leverage}x · {o.strategyName}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            o.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {o.side} · {o.orderType}
                        </span>
                        <span className="block text-[10px] text-slate-400">
                          {t('port.qtyPrefix')} {o.quantity}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap">
                        <span className="text-slate-100">${o.price}</span>
                        <span className="block text-[10px] text-slate-400">
                          SL {o.stopLoss} / TP {o.takeProfit}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right text-slate-400 whitespace-nowrap">
                        ${o.feesUsd.toFixed(2)} / ${o.slippageUsd.toFixed(2)}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            o.status === 'FILLED' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {o.status}
                        </span>
                        <span className="block text-[10px] text-slate-400">
                          {o.riskDecision}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
