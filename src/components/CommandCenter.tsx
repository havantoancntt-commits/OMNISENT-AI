import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Cpu,
  Radar,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { formatAssetPrice } from '../engine/symbolSearch';
import { isSameTickerSelection } from '../engine/pairSelection';
import { computeFeedHealthMetrics } from '../engine/priceFeedGuard';
import { pickBestBenchmarkTicker } from '../pwa/directPriceSync';
import {
  formatFreshnessDuration,
  type DataFreshnessMetrics,
} from '../pwa/syncReconciliation';
import type {
  AgentState,
  ClosePositionResponse,
  HtfAlignment,
  MarketTicker,
  MarketWideCapitalFlowSnapshot,
  OrderBookSnapshot,
  PortfolioSummary,
  Position,
  SmartOpportunityCandidate,
  SmartWhaleTransferAlert,
  TradingMode,
  TradingSignal,
  WhaleTransferFeedSnapshot,
} from '../engine/types';
import { ActivePositionsPanel } from './ActivePositionsPanel';
import { CompanyProfileBoard } from './CompanyProfileBoard';
import { MarketCapitalFlowPanel } from './MarketCapitalFlowPanel';
import { LiveSparkline } from './RealtimeCharts';
import { RealtimeNumber } from './RealtimeNumber';
import { WhaleTransferPanel } from './WhaleTransferPanel';
import { useI18n } from '../i18n/I18nContext';

const Workspace3D = React.lazy(() =>
  import('./Workspace3D').then((m) => ({ default: m.Workspace3D })),
);

function formatHtfLabel(
  htf: HtfAlignment | undefined,
  t: ReturnType<typeof useI18n>['t'],
): { label: string; cls: string } {
  switch (htf) {
    case 'ALIGNED_BULL':
      return { label: t('cmd.radar.htfAlignedBull'), cls: 'text-emerald-400' };
    case 'ALIGNED_BEAR':
      return { label: t('cmd.radar.htfAlignedBear'), cls: 'text-emerald-400' };
    case 'COUNTER_TREND':
      return { label: t('cmd.radar.htfCounter'), cls: 'text-amber-400' };
    default:
      return { label: t('cmd.radar.htfNeutral'), cls: 'text-slate-400' };
  }
}

function formatRegimeLabel(
  regime: string | undefined,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (!regime) return t('regime.UNKNOWN_REGIME');
  const key = `regime.${regime}` as Parameters<typeof t>[0];
  const translated = t(key);
  if (translated && translated !== key) return translated;
  return regime
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

interface CommandCenterProps {
  tickers: MarketTicker[];
  selectedTicker: MarketTicker | null;
  selectedSignal: TradingSignal | null;
  orderBook: OrderBookSnapshot | null;
  portfolio: PortfolioSummary;
  positions: Position[];
  agents: AgentState[];
  signals: TradingSignal[];
  tradingMode: TradingMode;
  liveFeedActive: boolean;
  serverUtc: string;
  dataFreshness?: DataFreshnessMetrics | null;
  onSelectSymbol: (symbol: string, marketType: MarketTicker['marketType'], exchange?: string) => void;
  onNavigate: (tab: string) => void;
  onRunPipeline: (symbol: string, marketType: MarketTicker['marketType'], exchange?: string) => void;
  onSmartScan?: () => void;
  smartOpportunities?: SmartOpportunityCandidate[];
  externalMarketFlow?: MarketWideCapitalFlowSnapshot | null;
  whaleTransferFeed?: WhaleTransferFeedSnapshot | null;
  liveWhaleAlerts?: SmartWhaleTransferAlert[];
  onRefreshWhaleTransfers?: () => Promise<void> | void;
  onClosePosition: (id: string) => Promise<ClosePositionResponse | void> | void;
  onUpdateSlTp: (id: string, stopLoss: number, takeProfit: number) => Promise<{ ok: boolean; error?: string }>;
  pipelineLoading: boolean;
}

export const CommandCenter: React.FC<CommandCenterProps> = ({
  tickers,
  selectedTicker,
  selectedSignal,
  orderBook,
  portfolio,
  positions,
  agents,
  signals,
  tradingMode,
  liveFeedActive,
  serverUtc,
  dataFreshness = null,
  onSelectSymbol,
  onNavigate,
  onRunPipeline,
  onSmartScan,
  smartOpportunities = [],
  externalMarketFlow = null,
  whaleTransferFeed = null,
  liveWhaleAlerts = [],
  onRefreshWhaleTransfers,
  onClosePosition,
  onUpdateSlTp,
  pipelineLoading,
}) => {
  const { t } = useI18n();
  const btc = pickBestBenchmarkTicker(tickers, 'BTC/USDT', 'PERPETUAL');
  const eth = pickBestBenchmarkTicker(tickers, 'ETH/USDT', 'PERPETUAL');
  const sol = pickBestBenchmarkTicker(tickers, 'SOL/USDT', 'PERPETUAL');
  const benchmarkList = [btc, eth, sol].filter((x): x is MarketTicker => Boolean(x));
  const selectedInBenchmarks = benchmarkList.some((b) =>
    isSameTickerSelection(b, selectedTicker),
  );
  const pulseTickers = [
    ...(!selectedInBenchmarks && selectedTicker ? [selectedTicker] : []),
    ...benchmarkList,
  ];
  const onlineAgents = agents.filter((a) => a.status === 'ONLINE' && a.enabled).length;
  const activeSignal = selectedSignal;
  const latestAnySignal = signals[0] ?? null;
  const isEmergency = tradingMode === 'EMERGENCY_STOP';
  const [workspace3dReady, setWorkspace3dReady] = useState(false);

  useEffect(() => {
    if (workspace3dReady) return;
    let idleId: number | null = null;
    let timeoutId: number | null = null;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const triggerMount = () => {
      setWorkspace3dReady(true);
    };
    if (typeof win.requestIdleCallback === 'function') {
      timeoutId = window.setTimeout(() => {
        idleId = win.requestIdleCallback!(triggerMount, { timeout: 900 });
      }, 450);
    } else {
      timeoutId = window.setTimeout(triggerMount, 750);
    }
    return () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (idleId !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId);
      }
    };
  }, [workspace3dReady]);

  const feedHealth = useMemo(() => computeFeedHealthMetrics(tickers), [tickers]);
  const prevPricesRef = useRef<Record<string, number>>({});
  const priceSeriesRef = useRef<Record<string, number[]>>({});
  const [tickDirs, setTickDirs] = useState<Record<string, 'UP' | 'DOWN' | 'FLAT'>>({});
  const [priceSeriesMap, setPriceSeriesMap] = useState<Record<string, number[]>>({});

  useEffect(() => {
    const nextDirs: Record<string, 'UP' | 'DOWN' | 'FLAT'> = {};
    let dirChanged = false;
    let seriesChanged = false;
    for (const tk of tickers) {
      if (!(tk.lastPrice > 0)) continue;
      const key = `${tk.symbol}|${tk.marketType}|${tk.exchange}`;
      const prev = prevPricesRef.current[key];
      if (prev !== undefined && prev !== tk.lastPrice) {
        nextDirs[key] = tk.lastPrice > prev ? 'UP' : 'DOWN';
        dirChanged = true;
      } else {
        nextDirs[key] = 'FLAT';
      }
      prevPricesRef.current[key] = tk.lastPrice;

      const existing = priceSeriesRef.current[key];
      if (!existing) {
        // Seed deterministic 24h anchor -> current price so first paint displays meaningful trajectory immediately
        const openApprox =
          Math.abs(tk.change24hPct) < 95
            ? tk.lastPrice / (1 + tk.change24hPct / 100)
            : tk.lastPrice;
        priceSeriesRef.current[key] = [openApprox, tk.lastPrice];
        seriesChanged = true;
      } else if (existing[existing.length - 1] !== tk.lastPrice) {
        const appended = [...existing, tk.lastPrice];
        priceSeriesRef.current[key] = appended.length > 36 ? appended.slice(appended.length - 36) : appended;
        seriesChanged = true;
      }
    }
    if (dirChanged) {
      setTickDirs(nextDirs);
    }
    if (seriesChanged) {
      setPriceSeriesMap({ ...priceSeriesRef.current });
    }
  }, [tickers]);

  return (
    <div className="space-y-6">
      {/* Global KPI Strip */}
      <section aria-label={t('cmd.ariaOverview')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="om-card-surface min-w-0 rounded-xl border border-slate-800/80 bg-[#0E1522] p-4">
            <p className="text-xs text-slate-400">
              {t('cmd.kpi.totalEquity', { mode: portfolio.mode })}
            </p>
            <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-slate-50 sm:text-2xl">
              <RealtimeNumber
                value={portfolio.totalEquityUsd}
                formatter={(v) =>
                  `$${v.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`
                }
              />
            </p>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs text-slate-400">
              <p>
                {t('cmd.kpi.available')}{' '}
                <span className="font-mono tabular-nums text-slate-200">
                  ${portfolio.availableBalanceUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                </span>
              </p>
              <span className="shrink-0 font-mono text-[10px] font-semibold tracking-wider text-cyan-400 whitespace-nowrap">
                {t('cmd.kpi.paperBadge')}
              </span>
            </div>
          </div>

          <div className="om-card-surface min-w-0 rounded-xl border border-slate-800/80 bg-[#0E1522] p-4">
            <p className="text-xs text-slate-400">{t('cmd.kpi.pnlTitle')}</p>
            <p
              className={`mt-1.5 font-mono text-xl font-semibold tabular-nums sm:text-2xl ${
                portfolio.realizedPnlUsd + portfolio.unrealizedPnlUsd >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }`}
            >
              <RealtimeNumber
                value={portfolio.realizedPnlUsd + portfolio.unrealizedPnlUsd}
                formatter={(v) => `${v >= 0 ? '+' : '-'}$${Math.abs(v).toFixed(2)}`}
              />
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {t('cmd.kpi.drawdown')}{' '}
              <span className="font-mono tabular-nums text-amber-400">
                {portfolio.currentDrawdownPct.toFixed(2)}%
              </span>
            </p>
          </div>

          <div className="om-card-surface min-w-0 rounded-xl border border-slate-800/80 bg-[#0E1522] p-4">
            <p className="text-xs text-slate-400">{t('cmd.kpi.coreTitle')}</p>
            <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-cyan-400 sm:text-2xl">
              {onlineAgents}/{agents.length}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {t('cmd.kpi.openPos')}{' '}
              <span className="font-mono tabular-nums text-slate-200">{positions.length}</span>
              {' · '}
              Win Rate{' '}
              <span className="font-mono tabular-nums text-slate-200">
                {portfolio.winRatePct !== null ? `${portfolio.winRatePct}%` : t('cmd.kpi.none')}
              </span>
            </p>
          </div>

          <div className="om-card-surface min-w-0 rounded-xl border border-slate-800/80 bg-[#0E1522] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-xs text-slate-400">{t('cmd.kpi.dataFeed')}</p>
              {dataFreshness && (
                <span
                  data-testid="data-freshness-grade"
                  className={`shrink-0 font-mono text-[10px] font-semibold tracking-wider whitespace-nowrap ${
                    dataFreshness.grade === 'REALTIME_SYNCED'
                      ? 'text-emerald-400'
                      : dataFreshness.grade === 'WARM_CACHE_RECOVERED'
                        ? 'text-cyan-400'
                        : 'text-amber-400'
                  }`}
                >
                  {t(`cmd.freshness.grade.${dataFreshness.grade}`)}
                </span>
              )}
            </div>
            <div
              className={`mt-1.5 flex items-center gap-2 font-display text-lg font-semibold sm:text-xl ${
                liveFeedActive ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {liveFeedActive && feedHealth.realtimeWsCount > 0 && (
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  className="shrink-0 overflow-visible"
                  aria-hidden="true"
                >
                  <circle
                    cx="6"
                    cy="6"
                    r="3.2"
                    fill="#34d399"
                    fillOpacity="0.45"
                    className="animate-live-ping"
                  />
                  <circle cx="6" cy="6" r="2.5" fill="#10b981" />
                </svg>
              )}
              <span className="whitespace-nowrap">
                {liveFeedActive ? t('cmd.kpi.liveExchange') : t('cmd.kpi.offline')}
              </span>
            </div>
            <p className="mt-1 font-mono text-[11px] tabular-nums leading-snug text-slate-400">
              {feedHealth.realtimeWsCount > 0
                ? `${t(`feed.tier.${feedHealth.freshness}`)} · WS ${feedHealth.realtimeWsCount}/${feedHealth.liveCount} · ${t('feed.latencyLabel', { ms: feedHealth.medianLatencyMs })}`
                : `${t(`feed.tier.${feedHealth.freshness}`)} · UTC ${serverUtc ? serverUtc.slice(11, 19) : '--:--:--'}`}
            </p>
            {dataFreshness && (
              <div
                data-testid="data-freshness-indicator"
                title={
                  dataFreshness.cacheToLiveDeltaMs !== null
                    ? `${t('cmd.freshness.label')} · ${t('cmd.freshness.cacheDelta', {
                        delta: formatFreshnessDuration(dataFreshness.cacheToLiveDeltaMs),
                      })}`
                    : t('cmd.freshness.label')
                }
                className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[10px] tabular-nums text-slate-400"
              >
                <span className="font-sans text-slate-500">{t('cmd.freshness.label')}:</span>
                <span className="text-slate-200">
                  {formatFreshnessDuration(dataFreshness.liveAgeMs)}
                </span>
                {dataFreshness.cacheToLiveDeltaMs !== null && (
                  <span className="text-cyan-300">
                    · Δ Cache {formatFreshnessDuration(dataFreshness.cacheToLiveDeltaMs)}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Main Split: Interactive Smart 3D Workspace + Market Pulse */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100 sm:text-lg">
                {t('cmd.room3d.title')}
              </h2>
              <p className="text-xs text-slate-400">
                {t('cmd.room3d.desc')}
              </p>
            </div>
          </div>
          {workspace3dReady ? (
            <Suspense
              fallback={
                <div
                  aria-busy="true"
                  className="animate-scan-sweep flex h-[320px] items-center justify-center rounded-xl border border-slate-800/90 bg-[#090F1A] text-xs font-mono text-slate-400 sm:h-[400px]"
                >
                  {t('cmd.room3d.title')}...
                </div>
              }
            >
              <Workspace3D
                agents={agents}
                selectedTicker={selectedTicker}
                orderBook={orderBook}
                portfolio={portfolio}
                tradingMode={tradingMode}
                latestSignal={activeSignal}
                compact
                onExpandFull={() => onNavigate('workspace3d')}
              />
            </Suspense>
          ) : (
            <div className="flex h-[320px] flex-col justify-between rounded-xl border border-slate-800/80 bg-gradient-to-br from-[#0B1220] via-[#090F1A] to-[#070B12] p-5 sm:h-[400px]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Cpu className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                  <span className="truncate font-mono text-xs font-semibold text-cyan-300">
                    {onlineAgents}/{agents.length || 19} AI AGENTS READY
                  </span>
                </div>
                {selectedTicker && (
                  <span className="shrink-0 font-mono text-xs tabular-nums text-slate-300">
                    {selectedTicker.symbol} · {formatAssetPrice(selectedTicker.lastPrice)}
                  </span>
                )}
              </div>
              <div className="my-auto flex flex-col items-center text-center">
                <Cpu className="h-8 w-8 text-cyan-400/80" />
                <p className="mt-2 max-w-md text-xs text-slate-300">{t('cmd.room3d.desc')}</p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setWorkspace3dReady(true)}
                    className="min-h-[38px] rounded-lg border border-cyan-500/50 bg-cyan-500/15 px-3.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                  >
                    {t('cmd.room3d.enterBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('workspace3d')}
                    className="min-h-[38px] rounded-lg border border-slate-700 bg-slate-900/80 px-3.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40"
                  >
                    {t('room.btn.expand')}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between font-mono text-[11px] text-slate-500">
                <span>{t('cmd.room3d.fastBoot')}</span>
                <span>{tradingMode}</span>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Full-Market Signal Pulse & Quick Multi-Agent Signal */}
        <div className="flex flex-col gap-4 lg:col-span-4">
          <div className="om-card-surface rounded-xl border border-slate-800/90 bg-[#0E1522] p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-100">
                {t('cmd.market.title')}
              </h2>
              <div className="flex items-center gap-2">
                {onSmartScan && (
                  <button
                    type="button"
                    disabled={pipelineLoading || tickers.length === 0 || isEmergency}
                    onClick={onSmartScan}
                    aria-label={t('cmd.market.scanAria')}
                    className="flex min-h-[34px] items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Radar className="h-3.5 w-3.5" />
                    <span>{t('cmd.market.scanBtn')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('scanner')}
                  className="flex min-h-[34px] items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300 whitespace-nowrap"
                >
                  <span>{t('cmd.market.scannerBtn')}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-3 divide-y divide-slate-800/70">
              {smartOpportunities.length > 0 ? (
                smartOpportunities.slice(0, 5).map((opp) => {
                  const up = opp.change24hPct >= 0;
                  const isActive =
                    selectedTicker &&
                    selectedTicker.symbol === opp.symbol &&
                    selectedTicker.marketType === opp.marketType &&
                    selectedTicker.exchange === opp.exchange;
                  return (
                    <button
                      key={`${opp.symbol}-${opp.marketType}-${opp.exchange}`}
                      type="button"
                      onClick={() => {
                        onSelectSymbol(opp.symbol, opp.marketType, opp.exchange);
                        onNavigate('scanner');
                      }}
                      className={`flex min-h-[52px] w-full items-center justify-between rounded-lg px-2 py-2.5 text-left transition-colors ${
                        isActive ? 'bg-cyan-500/12' : 'hover:bg-slate-800/30'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-display text-sm font-semibold ${
                              isActive ? 'text-cyan-300' : 'text-slate-100'
                            }`}
                          >
                            {opp.symbol}
                          </span>
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              opp.state === 'APPROVED' && opp.direction !== 'NO_TRADE'
                                ? opp.direction === 'LONG'
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {opp.direction}
                          </span>
                          <span className="truncate text-[11px] text-slate-400">
                            {opp.exchange} · {opp.marketType}
                          </span>
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-400">
                          {opp.state} · Conf {opp.confluenceScore}/100 · EV{' '}
                          <span className={opp.expectedValueR > 0 ? 'text-emerald-400' : 'text-slate-400'}>
                            {opp.expectedValueR >= 0 ? '+' : ''}
                            {opp.expectedValueR.toFixed(2)}R
                          </span>
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5 pl-2">
                        <LiveSparkline
                          values={
                            priceSeriesMap[`${opp.symbol}|${opp.marketType}|${opp.exchange}`] ?? [
                              opp.lastPrice / Math.max(0.1, 1 + opp.change24hPct / 100),
                              opp.lastPrice,
                            ]
                          }
                          width={58}
                          height={22}
                          tone={up ? 'emerald' : 'rose'}
                          pulseLive
                          ariaLabel={`${opp.symbol} realtime trajectory`}
                        />
                        <div className="text-right">
                          <p className="font-mono text-sm font-semibold tabular-nums text-slate-100">
                            {formatAssetPrice(opp.lastPrice)}
                          </p>
                          <p
                            className={`flex items-center justify-end gap-0.5 font-mono text-xs tabular-nums ${
                              up ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {up ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                            {up ? '+' : ''}
                            {opp.change24hPct.toFixed(2)}%
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })
              ) : (
                pulseTickers.map((item) => {
                  const up = item.change24hPct >= 0;
                  const isActive = isSameTickerSelection(item, selectedTicker);
                  const pairKey = `${item.symbol}|${item.marketType}|${item.exchange}`;
                  const tDir = tickDirs[pairKey] ?? 'FLAT';
                  return (
                    <button
                      key={`${item.symbol}-${item.marketType}-${item.exchange}`}
                      type="button"
                      onClick={() => {
                        onSelectSymbol(item.symbol, item.marketType, item.exchange);
                        onNavigate('scanner');
                      }}
                      className={`flex min-h-[54px] w-full items-center justify-between gap-2 rounded-lg px-2 py-2.5 text-left transition-colors ${
                        isActive ? 'bg-cyan-500/12' : 'hover:bg-slate-800/30'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`truncate font-display text-sm font-semibold ${
                              isActive ? 'text-cyan-300' : 'text-slate-100'
                            }`}
                          >
                            {item.symbol}
                          </span>
                          <span className="truncate text-[11px] text-slate-400">
                            {item.exchange} · {item.marketType === 'PERPETUAL' ? 'PERP' : item.marketType}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">
                          {formatRegimeLabel(item.regime, t)} · RSI{' '}
                          <span className="font-mono tabular-nums text-slate-300">{item.rsi14 ?? '--'}</span>
                          {item.sourceLabel.includes('WS') ? ' · WS' : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5 pl-1">
                        <LiveSparkline
                          values={priceSeriesMap[pairKey] ?? [item.lastPrice]}
                          width={54}
                          height={22}
                          tone={up ? 'emerald' : 'rose'}
                          pulseLive={item.sourceLabel.includes('WS')}
                          ariaLabel={`${item.symbol} realtime trajectory`}
                        />
                        <div className="text-right">
                          <p
                            className={`font-mono text-sm font-semibold tabular-nums transition-colors duration-200 ${
                              tDir === 'UP'
                                ? 'text-emerald-300'
                                : tDir === 'DOWN'
                                  ? 'text-rose-300'
                                  : 'text-slate-100'
                            }`}
                          >
                            <RealtimeNumber
                              value={item.lastPrice}
                              formatter={formatAssetPrice}
                              flashOnChange={false}
                            />
                          </p>
                          <p
                            className={`flex items-center justify-end gap-0.5 font-mono text-xs tabular-nums ${
                              up ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {up ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                            {up ? '+' : ''}
                            {item.change24hPct.toFixed(2)}%
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Unified AI Analysis & 9-Gate Auto-Pilot Engine Card */}
          <div
            data-testid="unified-ai-autopilot-card"
            className={`om-card-surface rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 ${
              pipelineLoading ? 'animate-scan-sweep' : ''
            }`}
          >
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  {t('cmd.ai.title')} {selectedTicker ? `· ${selectedTicker.symbol}` : ''}
                </h2>
                {selectedTicker && (
                  <span className="shrink-0 font-mono text-[11px] text-slate-400">
                    {selectedTicker.exchange} · {selectedTicker.marketType}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {onSmartScan && (
                  <button
                    type="button"
                    disabled={pipelineLoading || tickers.length === 0 || isEmergency}
                    onClick={onSmartScan}
                    title={t('cmd.ai.scanTitle')}
                    className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-cyan-300 whitespace-nowrap hover:border-cyan-500/50 disabled:opacity-50"
                  >
                    <Radar className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('cmd.ai.scanBtn')}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={pipelineLoading || !selectedTicker || isEmergency}
                  onClick={() =>
                    selectedTicker &&
                    onRunPipeline(
                      selectedTicker.symbol,
                      selectedTicker.marketType,
                      selectedTicker.exchange,
                    )
                  }
                  className={`flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 whitespace-nowrap hover:opacity-95 disabled:opacity-50 ${
                    onSmartScan ? '' : 'col-span-2'
                  }`}
                >
                  <Zap className="h-3.5 w-3.5 shrink-0" />
                  <span>{pipelineLoading ? t('cmd.ai.runningBtn') : t('cmd.ai.runBtn')}</span>
                </button>
              </div>
            </div>

            {activeSignal ? (
              <div className="mt-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-100">
                    {activeSignal.symbol} · {activeSignal.direction}
                  </span>
                  <span
                    className={`font-mono font-medium ${
                      activeSignal.riskCheck.approved ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {activeSignal.state}
                  </span>
                </div>
                <p className="text-slate-400 leading-relaxed">{activeSignal.reasoningSummary}</p>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] tabular-nums text-slate-300">
                  <span>R:R {activeSignal.riskReward}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    EV{' '}
                    <strong
                      className={
                        (activeSignal.expectedValueR ?? 0) > 0
                          ? 'text-emerald-400'
                          : 'text-amber-400'
                      }
                    >
                      {(activeSignal.expectedValueR ?? 0) >= 0 ? '+' : ''}
                      {(activeSignal.expectedValueR ?? 0).toFixed(2)}R
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={formatHtfLabel(activeSignal.htfAlignment, t).cls}>
                    {formatHtfLabel(activeSignal.htfAlignment, t).label}
                  </span>
                </div>
                {activeSignal.quantAlpha && (
                  <div className="space-y-1 rounded-lg border border-cyan-500/25 bg-cyan-500/5 px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-cyan-200">
                    <div>
                      Adaptive Alpha v6 · {activeSignal.quantAlpha.activeSleeve ?? activeSignal.quantAlpha.regimeMode} ·{' '}
                      {activeSignal.quantAlpha.confluenceScore}/100 (
                      {activeSignal.quantAlpha.passedFactors}/{activeSignal.quantAlpha.totalFactors}{' '}
                      {t('cmd.ai.factorsUnit')} · {t('cmd.ai.riskLabel')}{' '}
                      {(activeSignal.recommendedRiskPct ?? 0.5).toFixed(2)}%)
                    </div>
                    {activeSignal.quantAlpha.alphaTelemetry && (
                      <div className="border-t border-cyan-500/15 pt-1 text-[10px] text-slate-300">
                        {t('alphaV6.cmdLine', {
                          sleeve: t(`alphaV6.sleeve.${activeSignal.quantAlpha.alphaTelemetry.activeSleeve}`),
                          bayes: activeSignal.quantAlpha.alphaTelemetry.bayesianWinProbPct.toFixed(1),
                          div:
                            activeSignal.quantAlpha.alphaTelemetry.divergenceSignal === 'NONE'
                              ? '--'
                              : activeSignal.quantAlpha.alphaTelemetry.divergenceSignal,
                          sweep:
                            activeSignal.quantAlpha.alphaTelemetry.sweepSignal === 'NONE'
                              ? '--'
                              : activeSignal.quantAlpha.alphaTelemetry.sweepSignal,
                          route: activeSignal.executionRoutePlan?.routeMode ?? 'DIRECT',
                        })}
                        {activeSignal.bestEmpiricalStrategyLabel
                          ? ` · ${activeSignal.bestEmpiricalStrategyLabel}`
                          : ''}
                      </div>
                    )}
                  </div>
                )}
                {activeSignal.quantIntel && (
                  <div className="space-y-1 rounded-lg border border-slate-800 bg-[#070B12] px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-slate-300">
                    <div>
                      Hurst H={activeSignal.quantIntel.hurst.hurstExponent.toFixed(2)} · Squeeze{' '}
                      {activeSignal.quantIntel.microstructure.squeezeCompressionRatio.toFixed(2)}x ·
                      VWAP-Z {activeSignal.quantIntel.microstructure.vwapZScore >= 0 ? '+' : ''}
                      {activeSignal.quantIntel.microstructure.vwapZScore.toFixed(2)} · 1/4 Kelly{' '}
                      {activeSignal.quantIntel.kelly.volAdjustedRiskPct.toFixed(2)}%
                    </div>
                    {activeSignal.quantIntel.quantV2 && (
                      <div className="border-t border-slate-800/80 pt-1 text-[10px] text-cyan-200">
                        {t('quantV2.cmdLine', {
                          kalman: t(
                            `quantV2.kalman.${activeSignal.quantIntel.quantV2.kalman.regimeSignal}`,
                          ),
                          gk: activeSignal.quantIntel.quantV2.garmanKlass.expansionRatio.toFixed(2),
                          annVol:
                            activeSignal.quantIntel.quantV2.garmanKlass.annualizedVolPct.toFixed(0),
                          vpin: `${(activeSignal.quantIntel.quantV2.vpinMicro.vpinScore * 100).toFixed(0)}%`,
                          cusum: t(
                            `quantV2.cusum.${activeSignal.quantIntel.quantV2.cusum.breakSignal}`,
                          ),
                        })}
                      </div>
                    )}
                    {activeSignal.quantIntel.liquidationRadar && (
                      <div className="border-t border-slate-800/80 pt-1 text-[10px] text-amber-300">
                        {t('liqRadar.cmdLine', {
                          risk: activeSignal.quantIntel.liquidationRadar.stopHuntRiskScore,
                          longPx: activeSignal.quantIntel.liquidationRadar.nearestLongLiqPrice
                            ? formatAssetPrice(
                                activeSignal.quantIntel.liquidationRadar.nearestLongLiqPrice,
                              )
                            : '--',
                          shortPx: activeSignal.quantIntel.liquidationRadar.nearestShortLiqPrice
                            ? formatAssetPrice(
                                activeSignal.quantIntel.liquidationRadar.nearestShortLiqPrice,
                              )
                            : '--',
                        })}
                      </div>
                    )}
                    {activeSignal.quantIntel.conformal && (
                      <div className="border-t border-slate-800/80 pt-1 text-[10px] text-emerald-300">
                        {t('alphaV3.cmdLine', {
                          prob: activeSignal.quantIntel.conformal.calibratedWinProbPct.toFixed(1),
                          lo: activeSignal.quantIntel.conformal.lowerBoundPct.toFixed(1),
                          hi: activeSignal.quantIntel.conformal.upperBoundPct.toFixed(1),
                          lead: activeSignal.quantIntel.crossExchangeRadar?.leadVenue ?? activeSignal.exchange,
                          basis:
                            activeSignal.quantIntel.crossExchangeRadar?.spotPerpBasisBps !== null &&
                            activeSignal.quantIntel.crossExchangeRadar?.spotPerpBasisBps !== undefined
                              ? `${activeSignal.quantIntel.crossExchangeRadar.spotPerpBasisBps >= 0 ? '+' : ''}${activeSignal.quantIntel.crossExchangeRadar.spotPerpBasisBps.toFixed(1)} bps`
                              : 'N/A',
                        })}
                      </div>
                    )}
                    {activeSignal.quantIntel.spotOiDivergence && (
                      <div
                        className={`border-t border-slate-800/80 pt-1 text-[10px] ${
                          activeSignal.quantIntel.spotOiDivergence.regime === 'LEVERAGED_PUMP_TRAP'
                            ? 'text-rose-300'
                            : activeSignal.quantIntel.spotOiDivergence.regime === 'ORGANIC_SPOT_BREAKOUT' ||
                                activeSignal.quantIntel.spotOiDivergence.regime === 'SHORT_SQUEEZE_FUEL'
                              ? 'text-emerald-300'
                              : 'text-cyan-200'
                        }`}
                      >
                        {t('spotOi.cmdLine', {
                          regime: t(`spotOi.regime.${activeSignal.quantIntel.spotOiDivergence.regime}`),
                          auth: activeSignal.quantIntel.spotOiDivergence.authenticityScore,
                          spot:
                            activeSignal.quantIntel.spotOiDivergence.spotCvdDeltaPct !== null
                              ? `${activeSignal.quantIntel.spotOiDivergence.spotCvdDeltaPct >= 0 ? '+' : ''}${activeSignal.quantIntel.spotOiDivergence.spotCvdDeltaPct.toFixed(1)}%`
                              : 'N/A',
                          perp:
                            activeSignal.quantIntel.spotOiDivergence.perpCvdDeltaPct !== null
                              ? `${activeSignal.quantIntel.spotOiDivergence.perpCvdDeltaPct >= 0 ? '+' : ''}${activeSignal.quantIntel.spotOiDivergence.perpCvdDeltaPct.toFixed(1)}%`
                              : 'N/A',
                          oi:
                            activeSignal.quantIntel.spotOiDivergence.oiChangePct !== null
                              ? `${activeSignal.quantIntel.spotOiDivergence.oiChangePct >= 0 ? '+' : ''}${activeSignal.quantIntel.spotOiDivergence.oiChangePct.toFixed(1)}%`
                              : 'N/A',
                        })}
                      </div>
                    )}
                    {activeSignal.quantIntel.whaleFlow && (
                      <div
                        className={`border-t border-slate-800/80 pt-1 text-[10px] ${
                          activeSignal.quantIntel.whaleFlow.phase === 'SPOOF_PUMP_TRAP' ||
                          activeSignal.quantIntel.whaleFlow.phase === 'COORDINATED_DUMP'
                            ? 'text-rose-300'
                            : activeSignal.quantIntel.whaleFlow.phase === 'EARLY_IGNITION_PUMP' ||
                                activeSignal.quantIntel.whaleFlow.phase === 'SHARK_ACCUMULATION'
                              ? 'text-emerald-300'
                              : 'text-cyan-200'
                        }`}
                      >
                        {t('whaleFlow.cmdLine', {
                          phase: t(`whaleFlow.phase.${activeSignal.quantIntel.whaleFlow.phase}`),
                          smart: activeSignal.quantIntel.whaleFlow.smartMoneyScore,
                          risk: activeSignal.quantIntel.whaleFlow.manipulationRiskScore,
                          net:
                            activeSignal.quantIntel.whaleFlow.whaleNetFlowUsd !== null
                              ? `${activeSignal.quantIntel.whaleFlow.whaleNetFlowUsd >= 0 ? '+' : '-'}$${Math.abs(
                                  Math.round(activeSignal.quantIntel.whaleFlow.whaleNetFlowUsd / 1000),
                                )}K`
                              : 'N/A',
                          taker:
                            activeSignal.quantIntel.whaleFlow.takerBuyPct !== null
                              ? `${activeSignal.quantIntel.whaleFlow.takerBuyPct.toFixed(0)}%`
                              : 'N/A',
                        })}
                      </div>
                    )}
                    {activeSignal.quantIntel.crossAssetAlpha && activeSignal.quantIntel.edgeMatrix && (
                      <div
                        className={`border-t border-slate-800/80 pt-1 text-[10px] ${
                          activeSignal.quantIntel.crossAssetAlpha.spilloverVerdict === 'BTC_HEADWIND_TRAP'
                            ? 'text-rose-300'
                            : activeSignal.quantIntel.crossAssetAlpha.spilloverVerdict === 'DECOUPLED_ALPHA_LEADER' ||
                                activeSignal.quantIntel.crossAssetAlpha.spilloverVerdict === 'BTC_TAILWIND_ALIGNED'
                              ? 'text-emerald-300'
                              : 'text-slate-300'
                        }`}
                      >
                        {t('macroAlpha.cmdLine', {
                          verdict: t(
                            `edgeCockpit.spillover.${activeSignal.quantIntel.crossAssetAlpha.spilloverVerdict}`,
                          ),
                          beta:
                            activeSignal.quantIntel.crossAssetAlpha.betaToBtc !== null
                              ? activeSignal.quantIntel.crossAssetAlpha.betaToBtc.toFixed(2)
                              : '--',
                          alpha:
                            activeSignal.quantIntel.crossAssetAlpha.idiosyncraticAlphaPct !== null
                              ? `${activeSignal.quantIntel.crossAssetAlpha.idiosyncraticAlphaPct >= 0 ? '+' : ''}${activeSignal.quantIntel.crossAssetAlpha.idiosyncraticAlphaPct.toFixed(1)}`
                              : '--',
                          agree: activeSignal.quantIntel.edgeMatrix.pillarAgreementPct,
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-3 space-y-2 rounded-lg border border-dashed border-slate-800 bg-[#0A101B] p-3 text-xs text-slate-400">
                <p>
                  {selectedTicker
                    ? t('cmd.ai.emptyPair', {
                        symbol: selectedTicker.symbol,
                        exchange: selectedTicker.exchange,
                        marketType: selectedTicker.marketType,
                      })
                    : t('cmd.ai.emptyClean')}{' '}
                  {t('cmd.ai.emptyHint', {
                    run: t('cmd.ai.runBtn'),
                    scan: t('cmd.ai.scanBtn'),
                  })}
                </p>
                {latestAnySignal && (
                  <button
                    type="button"
                    onClick={() =>
                      onSelectSymbol(
                        latestAnySignal.symbol,
                        latestAnySignal.marketType,
                        latestAnySignal.exchange,
                      )
                    }
                    className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300"
                  >
                    {t('cmd.ai.viewLatest', {
                      symbol: latestAnySignal.symbol,
                      exchange: latestAnySignal.exchange,
                    })}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Alpha Opportunity Radar — Top Ranked Multi-Timeframe Candidates */}
      {smartOpportunities.length > 0 && (
        <section
          aria-label={t('cmd.radar.aria')}
          className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div className="flex items-center gap-2">
              <Radar className="h-4 w-4 text-cyan-400" />
              <h2 className="font-display text-sm font-semibold text-slate-100 sm:text-base">
                {t('cmd.radar.title', { count: smartOpportunities.length })}
              </h2>
            </div>
            <span className="text-xs text-slate-400">
              {t('cmd.radar.subtitle')}
            </span>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-2 font-medium">#</th>
                  <th className="py-2 pr-3 font-medium">{t('cmd.radar.thPair')}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t('cmd.radar.thPrice')}</th>
                  <th className="py-2 pr-3 font-medium">{t('cmd.radar.thSignal')}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t('cmd.radar.thConfluence')}</th>
                  <th className="py-2 pr-3 font-medium">{t('cmd.radar.th4h')}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t('cmd.radar.thEv')}</th>
                  <th className="py-2 text-right font-medium">{t('cmd.radar.thAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                {smartOpportunities.map((opp) => {
                  const htf = formatHtfLabel(opp.htfAlignment, t);
                  const isActive =
                    selectedTicker &&
                    selectedTicker.symbol === opp.symbol &&
                    selectedTicker.marketType === opp.marketType &&
                    selectedTicker.exchange === opp.exchange;
                  return (
                    <tr
                      key={`${opp.symbol}-${opp.marketType}-${opp.exchange}`}
                      className={isActive ? 'bg-cyan-500/10' : 'hover:bg-slate-800/30'}
                    >
                      <td className="py-2 pr-2 text-slate-400">{opp.rank}</td>
                      <td className="py-2 pr-3 font-sans">
                        <span className="font-semibold text-slate-100">{opp.symbol}</span>
                        <span className="ml-1.5 text-[11px] text-slate-400">
                          {opp.exchange} · {opp.marketType}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right text-slate-200">
                        {formatAssetPrice(opp.lastPrice)}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={
                            opp.state === 'APPROVED' && opp.direction !== 'NO_TRADE'
                              ? opp.direction === 'LONG'
                                ? 'font-semibold text-emerald-400'
                                : 'font-semibold text-rose-400'
                              : 'text-slate-400'
                          }
                        >
                          {opp.direction === 'NO_TRADE'
                            ? t('radar.estStandby')
                            : `${opp.direction} · ${opp.state}`}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right text-cyan-300">
                        {opp.confluenceScore}/100
                      </td>
                      <td className={`py-2 pr-3 font-sans text-[11px] font-medium ${htf.cls}`}>
                        {htf.label}
                      </td>
                      <td
                        className={`py-2 pr-3 text-right font-semibold ${
                          opp.expectedValueR > 0 ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {opp.expectedValueR >= 0 ? '+' : ''}
                        {opp.expectedValueR.toFixed(2)}R
                      </td>
                      <td className="py-2 text-right font-sans">
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(opp.symbol, opp.marketType, opp.exchange)}
                          className="text-xs font-semibold text-cyan-400 hover:text-cyan-300"
                        >
                          {t('cmd.radar.selectPairBtn')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Market-Wide Capital Flow & Early Whale Anomalies */}
      <MarketCapitalFlowPanel
        compact
        externalMarketFlow={externalMarketFlow}
        onSelectPair={(sym, mkt, ex) => {
          onSelectSymbol(sym, mkt, ex);
          onNavigate('scanner');
        }}
      />

      {/* Real-Time On-Chain Whale Exchange Transfers (Smart Executive Strip + Expandable Analytics) */}
      <WhaleTransferPanel
        feed={whaleTransferFeed}
        liveAlerts={liveWhaleAlerts}
        collapsible
        defaultExpanded={false}
        onRefresh={onRefreshWhaleTransfers}
        onSelectPair={(sym, mkt, ex) => {
          onSelectSymbol(sym, mkt, ex);
          onNavigate('scanner');
        }}
      />

      {/* Active Positions & Risk Guardrail Strip */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <ActivePositionsPanel
            positions={positions}
            title={t('cmd.positions.title', { count: positions.length })}
            compactHeaderAction={{
              label: t('cmd.positions.manageBtn'),
              onClick: () => onNavigate('portfolio'),
            }}
            onClosePosition={onClosePosition}
            onUpdateSlTp={onUpdateSlTp}
            onInspectSymbol={(sym, mkt, ex) => {
              onSelectSymbol(sym, mkt, ex);
              onNavigate('scanner');
            }}
            onGoToScanner={() => onNavigate('scanner')}
          />
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="font-display text-sm font-semibold text-slate-100">
              {t('cmd.guardrails.title')}
            </h2>
          </div>
          <ul className="mt-3 space-y-2 text-xs text-slate-400">
            <li className="flex items-start justify-between gap-2">
              <span>{t('cmd.guardrails.riskEngine')}</span>
              <span className="font-mono text-emerald-400">{t('cmd.guardrails.active')}</span>
            </li>
            <li className="flex items-start justify-between gap-2">
              <span>{t('cmd.guardrails.withdraw')}</span>
              <span className="font-mono text-emerald-400">{t('cmd.guardrails.blocked')}</span>
            </li>
            <li className="flex items-start justify-between gap-2">
              <span>{t('cmd.guardrails.martingale')}</span>
              <span className="font-mono text-rose-400">{t('cmd.guardrails.disabled')}</span>
            </li>
            <li className="flex items-start justify-between gap-2">
              <span>{t('cmd.guardrails.idempotency')}</span>
              <span className="font-mono text-emerald-400">{t('cmd.guardrails.enabled')}</span>
            </li>
          </ul>
          <button
            type="button"
            onClick={() => onNavigate('agents')}
            className="mt-4 flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300"
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>{t('cmd.guardrails.openAgentsBtn')}</span>
          </button>
        </div>
      </section>

      {/* Executive Company Introduction Board: Giáo Sư - Prof.TOAN */}
      <CompanyProfileBoard
        agents={agents}
        tradingMode={tradingMode}
        onNavigate={onNavigate}
      />
    </div>
  );
};
