import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  BellOff,
  ExternalLink,
  Radar,
  RefreshCw,
  ShieldAlert,
  Shuffle,
  TrendingUp,
} from 'lucide-react';
import { formatCompactTransferUsd, isStablecoinAsset } from '../engine/whaleTransferMonitor';
import type {
  MarketType,
  OnChainWhaleTransfer,
  SmartWhaleTransferAlert,
  WhaleTransferDirection,
  WhaleTransferFeedSnapshot,
  WhaleTransferImpact,
} from '../engine/types';
import { useI18n } from '../i18n/I18nContext';
import { WhaleTransferFlowChart } from './RealtimeCharts';

interface WhaleTransferPanelProps {
  feed: WhaleTransferFeedSnapshot | null;
  liveAlerts?: SmartWhaleTransferAlert[];
  compact?: boolean;
  activeSymbol?: string;
  onRefresh?: () => Promise<void> | void;
  onSelectPair?: (symbol: string, marketType: MarketType, exchange?: string) => void;
}

type DirectionFilter = 'ALL' | 'DEPOSIT' | 'WITHDRAWAL' | 'MOVE';
type MinUsdFilter = 50_000 | 250_000 | 1_000_000;

function playGentleAlertChime(isBearish: boolean) {
  if (typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(isBearish ? 520 : 660, now);
    osc.frequency.exponentialRampToValueAtTime(isBearish ? 390 : 880, now + 0.16);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
    window.setTimeout(() => {
      void ctx.close().catch(() => null);
    }, 350);
  } catch {
    // ignore audio autoplay restrictions
  }
}

function getImpactTone(impact: WhaleTransferImpact): string {
  if (impact === 'BEARISH_SELL_PRESSURE' || impact === 'BEARISH_LIQUIDITY_DRAIN') {
    return 'text-rose-400';
  }
  if (impact === 'BULLISH_COLD_ACCUMULATION' || impact === 'BULLISH_BUYING_POWER') {
    return 'text-emerald-400';
  }
  return 'text-cyan-300';
}

function getDirectionTone(direction: WhaleTransferDirection, asset: string): string {
  const stable = isStablecoinAsset(asset);
  if (direction === 'EXCHANGE_DEPOSIT') {
    return stable ? 'text-emerald-400' : 'text-rose-400';
  }
  if (direction === 'EXCHANGE_WITHDRAWAL') {
    return stable ? 'text-amber-300' : 'text-emerald-400';
  }
  if (direction === 'CROSS_EXCHANGE') return 'text-cyan-300';
  return 'text-slate-300';
}

function formatUtcTime(tsMs: number): string {
  try {
    return new Date(tsMs).toISOString().slice(11, 19);
  } catch {
    return '--:--:--';
  }
}

export const WhaleTransferPanel: React.FC<WhaleTransferPanelProps> = ({
  feed,
  liveAlerts = [],
  compact = false,
  activeSymbol,
  onRefresh,
  onSelectPair,
}) => {
  const { t } = useI18n();
  const [chartMode, setChartMode] = useState<'FLOW' | 'SCATTER'>('FLOW');
  const [dirFilter, setDirFilter] = useState<DirectionFilter>('ALL');
  const [minUsd, setMinUsd] = useState<MinUsdFilter>(50_000);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null);
  const lastSoundAlertIdRef = useRef<string | null>(null);

  const mergedAlerts = useMemo(() => {
    const map = new Map<string, SmartWhaleTransferAlert>();
    for (const a of liveAlerts) map.set(a.id, a);
    for (const a of feed?.alerts ?? []) {
      if (!map.has(a.id)) map.set(a.id, a);
    }
    return Array.from(map.values()).sort((a, b) => b.timestampMs - a.timestampMs);
  }, [liveAlerts, feed?.alerts]);

  useEffect(() => {
    if (!soundEnabled || mergedAlerts.length === 0) return;
    const newest = mergedAlerts[0];
    if (newest.id === lastSoundAlertIdRef.current) return;
    lastSoundAlertIdRef.current = newest.id;
    const isBear =
      newest.impact === 'BEARISH_SELL_PRESSURE' || newest.impact === 'BEARISH_LIQUIDITY_DRAIN';
    playGentleAlertChime(isBear);
  }, [soundEnabled, mergedAlerts]);

  const transfers = feed?.transfers ?? [];
  const summary = feed?.summary;

  const filterCounts = useMemo(() => {
    let deposit = 0;
    let withdraw = 0;
    let move = 0;
    for (const tr of transfers) {
      if (tr.amountUsd < minUsd) continue;
      if (tr.direction === 'EXCHANGE_DEPOSIT') deposit += 1;
      else if (tr.direction === 'EXCHANGE_WITHDRAWAL') withdraw += 1;
      else move += 1;
    }
    return {
      all: deposit + withdraw + move,
      deposit,
      withdraw,
      move,
    };
  }, [transfers, minUsd]);

  const filteredTransfers = useMemo(() => {
    return transfers.filter((tr) => {
      if (tr.amountUsd < minUsd) return false;
      if (dirFilter === 'DEPOSIT') return tr.direction === 'EXCHANGE_DEPOSIT';
      if (dirFilter === 'WITHDRAWAL') return tr.direction === 'EXCHANGE_WITHDRAWAL';
      if (dirFilter === 'MOVE') {
        return tr.direction !== 'EXCHANGE_DEPOSIT' && tr.direction !== 'EXCHANGE_WITHDRAWAL';
      }
      return true;
    });
  }, [transfers, minUsd, dirFilter]);

  const handleManualRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  if (compact) {
    const netUsd = summary?.netSmartPressureUsd ?? 0;
    const compactAlerts = mergedAlerts
      .filter((a) => {
        if (!activeSymbol) return true;
        const base = activeSymbol.split('/')[0]?.toUpperCase();
        return a.asset === base || isStablecoinAsset(a.asset) || a.amountUsd >= 500_000;
      })
      .slice(0, 3);

    return (
      <section
        aria-label={t('whaleTx.title')}
        data-testid="whale-transfer-compact-strip"
        className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
          <div className="flex items-center gap-2">
            <Radar className="h-4 w-4 text-cyan-400 shrink-0" />
            <h3 className="font-display text-sm font-semibold text-slate-100">
              {t('whaleTx.compactTitle', { count: summary?.totalTrackedCount ?? 0 })}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
            <span className="text-rose-400">
              In: {formatCompactTransferUsd(summary?.cryptoDepositUsd ?? 0)}
            </span>
            <span className="text-emerald-400">
              Out: {formatCompactTransferUsd(summary?.cryptoWithdrawalUsd ?? 0)}
            </span>
            <span className={netUsd >= 0 ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
              Net: {netUsd >= 0 ? '+' : '-'}
              {formatCompactTransferUsd(Math.abs(netUsd))}
            </span>
          </div>
        </div>

        {compactAlerts.length === 0 ? (
          <p className="mt-2.5 text-xs text-slate-400">{t('whaleTx.syncing')}</p>
        ) : (
          <div className="mt-2.5 grid grid-cols-1 gap-2 md:grid-cols-3">
            {compactAlerts.map((al) => {
              const isBear =
                al.impact === 'BEARISH_SELL_PRESSURE' || al.impact === 'BEARISH_LIQUIDITY_DRAIN';
              return (
                <div
                  key={al.id}
                  className={`rounded-lg border border-slate-800/80 border-l-2 bg-[#070B12] p-2.5 text-xs ${
                    isBear ? 'border-l-rose-500' : 'border-l-emerald-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`font-semibold truncate ${isBear ? 'text-rose-300' : 'text-emerald-300'}`}>
                      {al.headline}
                    </span>
                    <a
                      href={al.explorerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 font-mono text-[10px] text-cyan-400 hover:text-cyan-300"
                    >
                      {t('whaleTx.verifyExplorer')}
                    </a>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">{al.rationale}</p>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  const netUsd = summary?.netSmartPressureUsd ?? 0;
  const netTone =
    netUsd > 250_000
      ? 'text-emerald-400'
      : netUsd < -250_000
        ? 'text-rose-400'
        : 'text-slate-200';
  const netLabelKey =
    netUsd > 250_000
      ? 'whaleTx.pressureBull'
      : netUsd < -250_000
        ? 'whaleTx.pressureBear'
        : 'whaleTx.pressureNeutral';

  return (
    <section
      aria-label={t('whaleTx.title')}
      data-testid="whale-transfer-panel"
      className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-slate-800/80 pb-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Radar className="h-4 w-4 text-cyan-400 shrink-0" />
            <h2 className="font-display text-sm font-semibold text-slate-100 sm:text-base">
              {t('whaleTx.title')}
            </h2>
            {feed && (
              <span className="font-mono text-[11px] text-cyan-300 tabular-nums">
                {t('whaleTx.liveSourceTag', {
                  btcBlock: feed.chainStatus.btcLatestBlock ? `#${feed.chainStatus.btcLatestBlock}` : 'Mempool',
                  ethBlock: feed.chainStatus.ethLatestBlock ? `#${feed.chainStatus.ethLatestBlock}` : 'RPC',
                })}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{t('whaleTx.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSoundEnabled((v) => !v)}
            aria-pressed={soundEnabled}
            data-testid="whale-tx-sound-btn"
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors ${
              soundEnabled
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            {soundEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
            <span>{soundEnabled ? t('whaleTx.soundOn') : t('whaleTx.soundOff')}</span>
          </button>

          {onRefresh && (
            <button
              type="button"
              disabled={refreshing}
              onClick={handleManualRefresh}
              data-testid="whale-tx-refresh-btn"
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? t('whaleTx.refreshing') : t('whaleTx.refreshBtn')}</span>
            </button>
          )}
        </div>
      </div>

      {/* 4-Column Real-Time On-Chain KPI Strip */}
      <div className="mt-3.5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-800/80 bg-[#070B12] p-3">
          <p className="text-[11px] text-slate-400">{t('whaleTx.kpi.cryptoDeposit')}</p>
          <p className="mt-1 font-mono text-base font-bold tabular-nums text-rose-400">
            {formatCompactTransferUsd(summary?.cryptoDepositUsd ?? 0)}
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
            {summary?.cryptoDepositCount ?? 0} tx · Sell Pressure
          </p>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-[#070B12] p-3">
          <p className="text-[11px] text-slate-400">{t('whaleTx.kpi.cryptoWithdraw')}</p>
          <p className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-400">
            {formatCompactTransferUsd(summary?.cryptoWithdrawalUsd ?? 0)}
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
            {summary?.cryptoWithdrawalCount ?? 0} tx · Cold Storage
          </p>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-[#070B12] p-3">
          <p className="text-[11px] text-slate-400">{t('whaleTx.kpi.stableInflow')}</p>
          <p className="mt-1 font-mono text-base font-bold tabular-nums text-cyan-300">
            {formatCompactTransferUsd(summary?.stablecoinInflowUsd ?? 0)}
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
            {summary?.stablecoinInflowCount ?? 0} tx
            {(summary?.stablecoinOutflowUsd ?? 0) > 0
              ? ` · Out ${formatCompactTransferUsd(summary!.stablecoinOutflowUsd)}`
              : ' · Dry Powder'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-[#070B12] p-3">
          <p className="text-[11px] text-slate-400">{t('whaleTx.kpi.netPressure')}</p>
          <p className={`mt-1 font-mono text-base font-bold tabular-nums ${netTone}`}>
            {netUsd >= 0 ? '+' : '-'}
            {formatCompactTransferUsd(Math.abs(netUsd))}
          </p>
          <p className={`mt-0.5 truncate font-mono text-[10px] font-semibold ${netTone}`}>
            {t(netLabelKey)}
          </p>
        </div>
      </div>

      {/* Real-Time Visualization + Exchange Breakdown */}
      <div className="mt-3.5 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <WhaleTransferFlowChart
            buckets={summary?.buckets ?? []}
            transfers={filteredTransfers}
            mode={chartMode}
            onChangeMode={setChartMode}
            onSelectTransfer={(tr) => setSelectedTxId(tr.id)}
          />
        </div>

        {/* Exchange Netflow & Smart Alert Highlights */}
        <div className="flex flex-col gap-3 lg:col-span-4">
          <div className="rounded-lg border border-slate-800/80 bg-[#070B12] p-3">
            <p className="mb-2 text-xs font-semibold text-slate-200">{t('whaleTx.venuesTitle')}</p>
            {(summary?.venueNetFlows?.length ?? 0) === 0 ? (
              <p className="text-[11px] text-slate-400">{t('whaleTx.syncing')}</p>
            ) : (
              <div className="space-y-2">
                {summary!.venueNetFlows.slice(0, 5).map((v) => {
                  const bullTotal = v.cryptoWithdrawalUsd + v.stablecoinInflowUsd;
                  const bearTotal = v.cryptoDepositUsd;
                  const isBull = v.netSignalScore >= 0;
                  return (
                    <div key={v.venue} className="font-mono text-[11px] tabular-nums">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-sans font-semibold text-slate-200">{v.venue}</span>
                        <span className="text-slate-400">
                          <span className="text-rose-400">↓{formatCompactTransferUsd(bearTotal)}</span>
                          {' / '}
                          <span className="text-emerald-400">↑{formatCompactTransferUsd(bullTotal)}</span>
                        </span>
                      </div>
                      <svg className="mt-1 h-1.5 w-full overflow-hidden rounded bg-slate-900" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                        <line x1="50" y1="0" x2="50" y2="4" stroke="#334155" strokeWidth="1" />
                        <rect
                          x={isBull ? 50 : Math.max(0, 50 - Math.abs(v.netSignalScore) / 2)}
                          y="0"
                          width={Math.max(3, Math.min(50, Math.abs(v.netSignalScore) / 2))}
                          height="4"
                          className={isBull ? 'fill-emerald-400' : 'fill-rose-400'}
                        />
                      </svg>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Top Real-Time Smart Alerts */}
          <div className="flex-1 rounded-lg border border-slate-800/80 bg-[#070B12] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                {t('whaleTx.alertsTitle', { count: mergedAlerts.length })}
              </span>
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
            </div>
            {mergedAlerts.length === 0 ? (
              <p className="text-[11px] text-slate-400">{t('whaleTx.syncing')}</p>
            ) : (
              <div className="space-y-2 max-h-[168px] overflow-y-auto pr-1">
                {mergedAlerts.slice(0, 4).map((al) => {
                  const isBear =
                    al.impact === 'BEARISH_SELL_PRESSURE' || al.impact === 'BEARISH_LIQUIDITY_DRAIN';
                  return (
                    <div
                      key={al.id}
                      className={`border-l-2 pl-2.5 text-[11px] ${
                        isBear ? 'border-l-rose-500' : 'border-l-emerald-500'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className={`font-semibold truncate ${isBear ? 'text-rose-300' : 'text-emerald-300'}`}>
                          {al.headline}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-slate-400">
                          {formatUtcTime(al.timestampMs)}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-400">{al.rationale}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Filters & Live Transfer Feed */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: t('whaleTx.filter.all', { count: filterCounts.all }) },
              { id: 'DEPOSIT', label: t('whaleTx.filter.deposit', { count: filterCounts.deposit }) },
              { id: 'WITHDRAWAL', label: t('whaleTx.filter.withdraw', { count: filterCounts.withdraw }) },
              { id: 'MOVE', label: t('whaleTx.filter.move', { count: filterCounts.move }) },
            ] as const
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setDirFilter(btn.id)}
              data-testid={`whale-tx-filter-${btn.id.toLowerCase()}`}
              className={`min-h-[30px] rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                dirFilter === btn.id
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                  : 'border-slate-800 bg-[#070B12] text-slate-400 hover:text-slate-200'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {([50_000, 250_000, 1_000_000] as const).map((thr) => (
            <button
              key={thr}
              type="button"
              onClick={() => setMinUsd(thr)}
              data-testid={`whale-tx-usd-${thr}`}
              className={`min-h-[30px] rounded-md border px-2 font-mono text-[11px] tabular-nums transition-colors ${
                minUsd === thr
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-[#070B12] text-slate-400 hover:text-slate-200'
              }`}
            >
              ≥{formatCompactTransferUsd(thr)}
            </button>
          ))}
        </div>
      </div>

      {/* Live Transactions Table */}
      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-800/80 bg-[#070B12]">
        {filteredTransfers.length === 0 ? (
          <div className="p-4 text-center text-xs text-slate-400">
            {transfers.length === 0 ? t('whaleTx.syncing') : t('whaleTx.emptyFiltered')}
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                <th className="py-2 pl-3 pr-2 font-medium">UTC · Chain</th>
                <th className="py-2 pr-3 font-medium">Asset & Size</th>
                <th className="py-2 pr-3 font-medium">Direction / Signal</th>
                <th className="py-2 pr-3 font-medium">Wallet Flow</th>
                <th className="py-2 pl-2 pr-3 text-right font-medium">Verify</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredTransfers.slice(0, 18).map((tr: OnChainWhaleTransfer) => {
                const isSelected = selectedTxId === tr.id;
                const dirCls = getDirectionTone(tr.direction, tr.asset);
                const impCls = getImpactTone(tr.impact);
                return (
                  <tr
                    key={tr.id}
                    className={isSelected ? 'bg-cyan-500/10' : 'hover:bg-slate-800/25'}
                  >
                    <td className="py-2 pl-3 pr-2 font-mono text-[11px] tabular-nums whitespace-nowrap">
                      <div className="text-slate-200">{formatUtcTime(tr.timestampMs)}</div>
                      <div className={tr.confirmations === 0 ? 'text-amber-300' : 'text-slate-400'}>
                        {tr.chain} ·{' '}
                        {tr.confirmations === 0
                          ? t('whaleTx.mempoolTag')
                          : t('whaleTx.confsTag', { confs: tr.confirmations })}
                      </div>
                    </td>

                    <td className="py-2 pr-3 font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-slate-100">
                        {tr.amountAsset.toLocaleString('en-US', {
                          maximumFractionDigits: tr.amountAsset >= 100 ? 0 : 2,
                        })}{' '}
                        {tr.asset}
                      </div>
                      <div className="text-[11px] text-cyan-300">
                        {formatCompactTransferUsd(tr.amountUsd)}
                      </div>
                    </td>

                    <td className="py-2 pr-3 whitespace-nowrap">
                      <div className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${dirCls}`}>
                        {tr.direction === 'EXCHANGE_DEPOSIT' ? (
                          <ArrowDownLeft className="h-3.5 w-3.5" />
                        ) : tr.direction === 'EXCHANGE_WITHDRAWAL' ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <Shuffle className="h-3.5 w-3.5" />
                        )}
                        <span>{t(`whaleTx.dir.${tr.direction}`)}</span>
                      </div>
                      <div className={`text-[10px] ${impCls}`}>{t(`whaleTx.impact.${tr.impact}`)}</div>
                    </td>

                    <td className="py-2 pr-3 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1 text-slate-200">
                        <span className={tr.fromKind !== 'WHALE_WALLET' ? 'font-semibold text-cyan-300' : 'text-slate-300'}>
                          {tr.fromLabel}
                        </span>
                        <span className="text-slate-500">→</span>
                        <span className={tr.toKind !== 'WHALE_WALLET' ? 'font-semibold text-amber-300' : 'text-slate-300'}>
                          {tr.toLabel}
                        </span>
                      </div>
                      {tr.heuristicNote && (
                        <p className="mt-0.5 text-[10px] text-slate-400">{tr.heuristicNote}</p>
                      )}
                    </td>

                    <td className="py-2 pl-2 pr-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {onSelectPair && (
                          <button
                            type="button"
                            onClick={() => onSelectPair(tr.tradingSymbol, 'PERPETUAL')}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-400 hover:text-cyan-300"
                          >
                            <TrendingUp className="h-3 w-3" />
                            <span>{t('whaleTx.inspectPair')}</span>
                          </button>
                        )}
                        <a
                          href={tr.explorerUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-300 hover:text-white"
                        >
                          <span>{t('whaleTx.verifyExplorer')}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};
