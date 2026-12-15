import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Radar,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  formatAssetPrice,
  formatCompactUsd,
  getSmartPriceDecimals,
} from '../engine/symbolSearch';
import {
  computeOrderBookDepthLevels,
  computeRMultipleTpPrice,
} from '../engine/chartGeometry';
import { isSameTickerSelection } from '../engine/pairSelection';
import {
  classifyFeedFreshness,
  computeCrossVenueBasisBps,
  mergeLiveTickIntoCandles,
} from '../engine/priceFeedGuard';
import { computeAdaptiveConfluenceLiveSnapshot } from '../engine/adaptiveConfluence';
import { computeSmartExecutionRoutePlan } from '../engine/institutionalAlphaV3';
import { apiFetch } from '../lib/apiClient';
import type {
  Candle,
  ClosePositionResponse,
  FullMarketOpportunity,
  FullMarketScanResponse,
  MarketTicker,
  MarketType,
  OptimalAiTradePlan,
  OrderBookSnapshot,
  OrderRecord,
  OrderSide,
  OrderType,
  PnlHistoryPoint,
  PortfolioCorrelationGuard,
  PortfolioSummary,
  Position,
  QuantIntelligenceSnapshot,
  RiskCheckResult,
  RiskConfig,
  SmartExecutionRoutePlan,
  SmartOrderRouteMode,
  SmartWhaleTransferAlert,
  TechnicalIndicators,
  TradingMode,
  TradingSignal,
  WhaleTransferFeedSnapshot,
} from '../engine/types';
import { ActivePositionsPanel } from './ActivePositionsPanel';
import { CandlestickChart } from './CandlestickChart';
import { FullMarketRadar } from './FullMarketRadar';
import { InstitutionalEdgeCockpit } from './InstitutionalEdgeCockpit';
import { LiquidationRadarPanel } from './LiquidationRadarPanel';
import { MarketCapitalFlowPanel } from './MarketCapitalFlowPanel';
import { OrderBookDepthChart } from './RealtimeCharts';
import { RealtimeNumber } from './RealtimeNumber';
import { WhaleFlowPanel } from './WhaleFlowPanel';
import { WhaleTransferPanel } from './WhaleTransferPanel';
import { useI18n } from '../i18n/I18nContext';

interface MarketScannerProps {
  tickers: MarketTicker[];
  selectedTicker: MarketTicker | null;
  orderBook: OrderBookSnapshot | null;
  positions?: Position[];
  riskConfig: RiskConfig;
  tradingMode: TradingMode;
  latestSignal?: TradingSignal | null;
  externalScanResult?: FullMarketScanResponse | null;
  whaleTransferFeed?: WhaleTransferFeedSnapshot | null;
  liveWhaleAlerts?: SmartWhaleTransferAlert[];
  onScanComplete?: (scan: FullMarketScanResponse) => void;
  onSelectSymbol: (symbol: string, marketType: MarketType, exchange?: string) => void;
  onSelectRemotePair?: (
    symbol: string,
    marketType: MarketType,
    exchange: string,
    options?: { runAi?: boolean },
  ) => Promise<void>;
  onRunPipeline?: (symbol: string, marketType: MarketType, exchange?: string) => void;
  pipelineLoading?: boolean;
  onOrderPlaced: (orderResult?: {
    portfolio?: PortfolioSummary;
    positions?: Position[];
    orders?: OrderRecord[];
    correlationGuard?: PortfolioCorrelationGuard;
    ticker?: MarketTicker;
    pnlPoint?: PnlHistoryPoint | null;
    stateRevision?: number;
    ledgerEpoch?: string;
  }) => void | Promise<void>;
  onClosePosition?: (id: string) => Promise<ClosePositionResponse | void> | void;
  onUpdateSlTp?: (id: string, stopLoss: number, takeProfit: number) => Promise<{ ok: boolean; error?: string }>;
}

export const MarketScanner: React.FC<MarketScannerProps> = ({
  tickers,
  selectedTicker,
  orderBook,
  positions = [],
  riskConfig,
  tradingMode,
  latestSignal = null,
  externalScanResult = null,
  whaleTransferFeed = null,
  liveWhaleAlerts = [],
  onScanComplete,
  onSelectSymbol,
  onSelectRemotePair,
  onRunPipeline,
  pipelineLoading = false,
  onOrderPlaced,
  onClosePosition,
  onUpdateSlTp,
}) => {
  const { t } = useI18n();
  const [signalFilter, setSignalFilter] = useState<'ALL' | 'APPROVED' | 'LONG' | 'SHORT'>('ALL');
  const [marketFilter, setMarketFilter] = useState<'ALL' | 'SPOT' | 'PERPETUAL'>('ALL');
  const [exchangeFilter, setExchangeFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'ALPHA' | 'VOLUME' | 'CHANGE'>('ALPHA');
  const [syncedScan, setSyncedScan] = useState<FullMarketScanResponse | null>(
    () => externalScanResult,
  );
  const [interval, setIntervalState] = useState<string>('1h');
  const [orderBookView, setOrderBookView] = useState<'TABLE' | 'DEPTH'>('TABLE');

  const [candles, setCandles] = useState<Candle[]>([]);
  const [indicators, setIndicators] = useState<TechnicalIndicators | null>(null);
  const [quantIntel, setQuantIntel] = useState<QuantIntelligenceSnapshot | null>(null);
  const [candleSource, setCandleSource] = useState<string>('');

  useEffect(() => {
    if (externalScanResult) {
      setSyncedScan(externalScanResult);
    }
  }, [externalScanResult]);

  // Order Ticket state
  const [side, setSide] = useState<OrderSide>('LONG');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [entryPrice, setEntryPrice] = useState<string>('');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [leverage, setLeverage] = useState<number>(riskConfig.defaultLeverage);
  const [executionRoute, setExecutionRoute] = useState<SmartOrderRouteMode>('SMART_SLICED');
  const [smartExecutionPlan, setSmartExecutionPlan] = useState<SmartExecutionRoutePlan | null>(null);
  const [riskCheck, setRiskCheck] = useState<RiskCheckResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [orderFeedback, setOrderFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const active = selectedTicker ?? tickers[0] ?? null;
  const activeSymbol = active?.symbol;
  const activeMarketType = active?.marketType;
  const activeExchange = active?.exchange;
  const activeLastPrice = active?.lastPrice ?? 0;
  const activeTimestampUtc = active?.timestampUtc;
  const activeDataStatus = active?.dataStatus;
  const activeRef = useRef(active);
  activeRef.current = active;

  const prevPriceRef = useRef<{ key: string; price: number }>({ key: '', price: 0 });
  const [tickDir, setTickDir] = useState<'UP' | 'DOWN' | 'FLAT'>('FLAT');

  useEffect(() => {
    if (!activeSymbol || !activeMarketType || !activeExchange || !(activeLastPrice > 0)) {
      setTickDir('FLAT');
      return;
    }
    const pairKey = `${activeSymbol}|${activeMarketType}|${activeExchange}`;
    if (prevPriceRef.current.key !== pairKey) {
      prevPriceRef.current = { key: pairKey, price: activeLastPrice };
      setTickDir('FLAT');
      return;
    }
    if (activeLastPrice > prevPriceRef.current.price) {
      setTickDir('UP');
    } else if (activeLastPrice < prevPriceRef.current.price) {
      setTickDir('DOWN');
    }
    prevPriceRef.current.price = activeLastPrice;
  }, [activeSymbol, activeMarketType, activeExchange, activeLastPrice]);

  const liveCandles = useMemo(() => {
    if (!(activeLastPrice > 0) || activeDataStatus !== 'LIVE_EXCHANGE' || !activeTimestampUtc) {
      return candles;
    }
    return mergeLiveTickIntoCandles(candles, activeLastPrice, activeTimestampUtc, interval);
  }, [candles, activeLastPrice, activeTimestampUtc, activeDataStatus, interval]);

  const activeFreshness = useMemo(
    () => (activeTimestampUtc ? classifyFeedFreshness(activeTimestampUtc) : { ageMs: Infinity, tier: 'UNAVAILABLE' as const }),
    [activeTimestampUtc],
  );

  const activeBasis = useMemo(
    () => (active ? computeCrossVenueBasisBps(tickers, active) : { medianRefPrice: 0, basisBps: 0, peerCount: 0 }),
    [tickers, active],
  );

  const liveRoutePlanPreview = useMemo(() => {
    if (!active || !(active.lastPrice > 0)) return null;
    if (smartExecutionPlan && smartExecutionPlan.routeMode === executionRoute) {
      return smartExecutionPlan;
    }
    return computeSmartExecutionRoutePlan({
      orderRequest: {
        symbol: active.symbol,
        marketType: active.marketType,
        side,
        orderType,
        entryPrice: orderType === 'MARKET' ? active.lastPrice : Number(entryPrice) || active.lastPrice,
        quantity: riskCheck?.recommendedQuantity,
      },
      orderBook,
      quantV2: quantIntel?.quantV2 ?? null,
      requestedRoute: executionRoute,
    });
  }, [active, smartExecutionPlan, executionRoute, side, orderType, entryPrice, riskCheck?.recommendedQuantity, orderBook, quantIntel?.quantV2]);

  const matchedSignal =
    active && latestSignal && isSameTickerSelection(active, latestSignal)
      ? latestSignal
      : null;
  const liveAlphaSnapshot = useMemo(() => {
    if (matchedSignal?.quantAlpha) return matchedSignal.quantAlpha;
    if (!active || !indicators || liveCandles.length < 25) return null;
    return computeAdaptiveConfluenceLiveSnapshot({
      candles: liveCandles,
      indicators,
      regime: active.regime,
      marketType: active.marketType,
      orderBook: orderBook ?? undefined,
    });
  }, [matchedSignal?.quantAlpha, active, indicators, liveCandles, orderBook]);
  const liveAlphaTelemetry = liveAlphaSnapshot?.alphaTelemetry ?? null;
  const activeSymbolPosition = active
    ? positions.find((p) => isSameTickerSelection(active, p)) ??
      positions.find((p) => p.symbol === active.symbol && p.marketType === active.marketType) ??
      null
    : null;
  const hasDraftLevels =
    Number(entryPrice) > 0 || Number(stopLoss) > 0 || Number(takeProfit) > 0;
  const effectiveEntryNum =
    active && orderType === 'MARKET'
      ? hasDraftLevels
        ? active.lastPrice
        : 0
      : Number(entryPrice);
  const chartEntryPrice =
    effectiveEntryNum > 0 ? effectiveEntryNum : activeSymbolPosition?.entryPrice;
  const chartStopLoss =
    Number(stopLoss) > 0 ? Number(stopLoss) : activeSymbolPosition?.stopLoss;
  const chartTakeProfit =
    Number(takeProfit) > 0 ? Number(takeProfit) : activeSymbolPosition?.takeProfit;

  // Load candles whenever active (symbol, marketType, exchange) or interval changes
  useEffect(() => {
    if (!activeSymbol || !activeMarketType || !activeExchange) return;
    let cancelled = false;
    const params = new URLSearchParams({
      symbol: activeSymbol,
      marketType: activeMarketType,
      interval,
      exchange: activeExchange,
    });
    apiFetch(`/api/market/candles?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setCandles(data.candles ?? []);
        setIndicators(data.indicators ?? null);
        setQuantIntel(data.quantIntel ?? null);
        setCandleSource(data.source ?? '');
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeSymbol, activeMarketType, activeExchange, interval]);

  const pendingPresetRef = useRef<{
    symbol: string;
    marketType: MarketType;
    exchange: string;
    side: OrderSide;
    orderType: OrderType;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    leverage: number;
  } | null>(null);
  const submitLockRef = useRef(false);

  // Clear order inputs cleanly when switching symbol/marketType/exchange, unless applying an explicit scanned preset
  useEffect(() => {
    const preset = pendingPresetRef.current;
    const currentLastPrice = activeRef.current?.lastPrice ?? 0;
    if (
      activeSymbol &&
      activeMarketType &&
      preset &&
      preset.symbol === activeSymbol &&
      preset.marketType === activeMarketType &&
      (!preset.exchange || preset.exchange === activeExchange)
    ) {
      pendingPresetRef.current = null;
      const dec = getSmartPriceDecimals(preset.entryPrice || currentLastPrice);
      const effSide: OrderSide = activeMarketType === 'SPOT' ? 'LONG' : preset.side;
      setSide(effSide);
      setOrderType(preset.orderType);
      setEntryPrice(preset.entryPrice.toFixed(dec));
      setStopLoss(preset.stopLoss.toFixed(dec));
      setTakeProfit(preset.takeProfit.toFixed(dec));
      setLeverage(activeMarketType === 'SPOT' ? 1 : preset.leverage);
      setRiskCheck(null);
      setOrderFeedback(null);
      return;
    }

    setEntryPrice('');
    setStopLoss('');
    setTakeProfit('');
    setRiskCheck(null);
    setOrderFeedback(null);
    if (activeMarketType === 'SPOT') {
      setSide('LONG');
      setLeverage(1);
    }
  }, [activeSymbol, activeMarketType, activeExchange]);

  const prevDefaultLevRef = useRef<number>(riskConfig.defaultLeverage);
  useEffect(() => {
    if (active?.marketType === 'SPOT') {
      setLeverage(1);
      prevDefaultLevRef.current = riskConfig.defaultLeverage;
      return;
    }
    setLeverage((prev) => {
      if (prev === prevDefaultLevRef.current) {
        return riskConfig.defaultLeverage;
      }
      return Math.min(riskConfig.maxLeverage, Math.max(1, prev));
    });
    prevDefaultLevRef.current = riskConfig.defaultLeverage;
  }, [riskConfig.defaultLeverage, riskConfig.maxLeverage, active?.marketType]);

  const applyZeroStopHuntLevels = (targetSide?: OrderSide) => {
    if (!active) return;
    const effSide: OrderSide =
      active.marketType === 'SPOT' ? 'LONG' : (targetSide ?? side);
    if (effSide !== side) {
      setSide(effSide);
    }
    const px = active.lastPrice;
    const dec = getSmartPriceDecimals(px);
    const radar = quantIntel?.liquidationRadar;
    if (radar) {
      setEntryPrice(px.toFixed(dec));
      if (effSide === 'LONG') {
        setStopLoss(radar.recommendedLongSl.toFixed(dec));
        setTakeProfit(radar.recommendedLongTp.toFixed(dec));
      } else {
        setStopLoss(radar.recommendedShortSl.toFixed(dec));
        setTakeProfit(radar.recommendedShortTp.toFixed(dec));
      }
      return;
    }
    const minPx = Math.pow(10, -dec);
    const atr = indicators?.atr14 && indicators.atr14 > 0 ? indicators.atr14 : px * 0.015;
    const stopDist = Math.max(atr * 1.5, px * 0.012);
    const tpDist = stopDist * Math.max(1.8, riskConfig.minRiskReward);
    setEntryPrice(px.toFixed(dec));
    if (effSide === 'LONG') {
      setStopLoss(Math.max(minPx, px - stopDist).toFixed(dec));
      setTakeProfit((px + tpDist).toFixed(dec));
    } else {
      setStopLoss((px + stopDist).toFixed(dec));
      setTakeProfit(Math.max(minPx, px - tpDist).toFixed(dec));
    }
  };

  const applyMarketAtrLevels = () => {
    applyZeroStopHuntLevels(side);
  };

  const applyAiSignalLevels = () => {
    if (!active || !matchedSignal || matchedSignal.direction === 'NO_TRADE') {
      return;
    }
    if (active.marketType === 'SPOT' && matchedSignal.direction === 'SHORT') {
      return;
    }
    const entry = matchedSignal.entryRange[0];
    const tp = matchedSignal.takeProfitLevels[1] ?? matchedSignal.takeProfitLevels[0];
    if (!(entry > 0 && matchedSignal.stopLoss > 0 && tp > 0)) {
      return;
    }
    const dec = getSmartPriceDecimals(active.lastPrice);
    setOrderType('LIMIT');
    setSide(matchedSignal.direction);
    setEntryPrice(entry.toFixed(dec));
    setStopLoss(matchedSignal.stopLoss.toFixed(dec));
    setTakeProfit(tp.toFixed(dec));
    if (active.marketType !== 'SPOT') {
      setLeverage(Math.max(1, Math.min(riskConfig.maxLeverage, matchedSignal.leverage)));
    } else {
      setLeverage(1);
    }
  };

  const [aiPlanAppliedHint, setAiPlanAppliedHint] = useState(false);

  const applyOptimalAiPlan = (plan: OptimalAiTradePlan) => {
    if (!active) return;
    const dec = getSmartPriceDecimals(active.lastPrice);
    const effSide: OrderSide = active.marketType === 'SPOT' ? 'LONG' : plan.side;
    setSide(effSide);
    setOrderType(plan.orderType);
    setEntryPrice(plan.entryPrice.toFixed(dec));
    setStopLoss(plan.stopLoss.toFixed(dec));
    setTakeProfit(plan.takeProfit.toFixed(dec));
    setExecutionRoute(plan.executionRoute);
    setLeverage(
      active.marketType === 'SPOT'
        ? 1
        : Math.max(1, Math.min(riskConfig.maxLeverage, plan.recommendedLeverage)),
    );
    setAiPlanAppliedHint(true);
    window.setTimeout(() => setAiPlanAppliedHint(false), 2200);
  };


  // Live Risk Engine Pre-Flight Evaluation (only runs when user explicitly provides SL/TP)
  useEffect(() => {
    if (!activeSymbol || !activeMarketType || !activeExchange) return;
    const ep = orderType === 'MARKET' ? activeLastPrice : Number(entryPrice);
    const sl = Number(stopLoss);
    const tp = Number(takeProfit);
    if (!(ep > 0 && sl > 0 && tp > 0)) {
      setRiskCheck(null);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch('/api/orders/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: activeSymbol,
          exchange: activeExchange,
          marketType: activeMarketType,
          side,
          orderType,
          entryPrice: ep,
          stopLoss: sl,
          takeProfit: tp,
          leverage: activeMarketType === 'SPOT' ? 1 : leverage,
          executionRoute,
        }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d.riskCheck) setRiskCheck(d.riskCheck);
          if (d.smartExecutionPlan) setSmartExecutionPlan(d.smartExecutionPlan);
        })
        .catch(() => {});
    }, 180);
    return () => clearTimeout(timer);
  }, [activeSymbol, activeMarketType, activeExchange, activeLastPrice, side, orderType, entryPrice, stopLoss, takeProfit, leverage, executionRoute]);

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || submitLockRef.current) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setOrderFeedback(null);
    try {
      const idempotencyKey = `UI-${active.symbol}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const submittedEntry =
        orderType === 'MARKET' ? active.lastPrice : Number(entryPrice);
      const res = await apiFetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: active.symbol,
          exchange: active.exchange,
          marketType: active.marketType,
          side,
          orderType,
          entryPrice: submittedEntry,
          stopLoss: Number(stopLoss),
          takeProfit: Number(takeProfit),
          leverage: active.marketType === 'SPOT' ? 1 : leverage,
          executionRoute,
          idempotencyKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOrderFeedback({ ok: false, text: data.error || t('scanner.ticket.rejected') });
      } else {
        setOrderFeedback({
          ok: true,
          text: t('scanner.ticket.filled', {
            mode: data.position.mode,
            side: data.position.side,
            qty: data.position.quantity,
            symbol: data.position.symbol,
            price: data.position.entryPrice,
          }),
        });
        await onOrderPlaced(data);
      }
    } catch {
      setOrderFeedback({ ok: false, text: t('scanner.ticket.networkErr') });
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const scannedOpportunities = useMemo(() => {
    const raw = syncedScan?.opportunities ?? [];
    const filteredOpps = raw.filter((opp) => {
      if (signalFilter === 'APPROVED') {
        if (!(opp.signalState === 'APPROVED' && opp.direction !== 'NO_TRADE')) return false;
      } else if (signalFilter === 'LONG' || signalFilter === 'SHORT') {
        if (opp.direction !== signalFilter) return false;
      }
      if (marketFilter !== 'ALL' && opp.marketType !== marketFilter) return false;
      if (exchangeFilter !== 'ALL' && opp.exchange !== exchangeFilter) return false;
      return true;
    });

    return [...filteredOpps].sort((a, b) => {
      if (sortBy === 'VOLUME') return b.volume24hUsd - a.volume24hUsd;
      if (sortBy === 'CHANGE') return b.change24hPct - a.change24hPct;
      if (b.compositeAlphaScore !== a.compositeAlphaScore) {
        return b.compositeAlphaScore - a.compositeAlphaScore;
      }
      return a.rank - b.rank;
    });
  }, [syncedScan?.opportunities, signalFilter, marketFilter, exchangeFilter, sortBy]);

  const fallbackBenchmarkTickers = useMemo(() => {
    return tickers
      .filter((tk) => {
        if (marketFilter !== 'ALL' && tk.marketType !== marketFilter) return false;
        if (exchangeFilter !== 'ALL' && tk.exchange !== exchangeFilter) return false;
        return tk.lastPrice > 0;
      })
      .sort((a, b) => {
        if (sortBy === 'CHANGE') return b.change24hPct - a.change24hPct;
        return b.volume24hUsd - a.volume24hUsd;
      });
  }, [tickers, marketFilter, exchangeFilter, sortBy]);

  const handleInspectOpportunity = async (
    opp: FullMarketOpportunity,
    loadTicket: boolean,
  ) => {
    if (loadTicket) {
      const dec = getSmartPriceDecimals(opp.lastPrice);
      const minPx = Math.pow(10, -dec);
      const effSide: OrderSide =
        opp.marketType === 'SPOT'
          ? 'LONG'
          : opp.direction === 'SHORT'
            ? 'SHORT'
            : 'LONG';
      const hasExactSignal =
        opp.deepVerified && opp.entryPrice > 0 && opp.stopLoss > 0 && opp.takeProfit > 0;
      const fallbackDist = Math.max(
        opp.lastPrice * 0.015,
        opp.lastPrice * (Math.max(2, opp.volatility24hPct) / 100) * 0.25,
      );
      const ep = hasExactSignal ? opp.entryPrice : opp.lastPrice;
      const sl = hasExactSignal
        ? opp.stopLoss
        : effSide === 'LONG'
          ? Math.max(minPx, ep - fallbackDist)
          : ep + fallbackDist;
      const tp = hasExactSignal
        ? opp.takeProfit
        : effSide === 'LONG'
          ? ep + fallbackDist * Math.max(1.8, riskConfig.minRiskReward)
          : Math.max(minPx, ep - fallbackDist * Math.max(1.8, riskConfig.minRiskReward));
      const lev =
        opp.marketType === 'SPOT'
          ? 1
          : Math.min(riskConfig.maxLeverage, riskConfig.defaultLeverage, opp.maxLeverage);

      const alreadyActive =
        active &&
        active.symbol === opp.symbol &&
        active.marketType === opp.marketType &&
        active.exchange === opp.exchange;

      if (alreadyActive) {
        setSide(effSide);
        setOrderType(hasExactSignal ? 'LIMIT' : 'MARKET');
        setEntryPrice(ep.toFixed(dec));
        setStopLoss(sl.toFixed(dec));
        setTakeProfit(tp.toFixed(dec));
        setLeverage(lev);
      } else {
        pendingPresetRef.current = {
          symbol: opp.symbol,
          marketType: opp.marketType,
          exchange: opp.exchange,
          side: effSide,
          orderType: hasExactSignal ? 'LIMIT' : 'MARKET',
          entryPrice: ep,
          stopLoss: sl,
          takeProfit: tp,
          leverage: lev,
        };
      }
    }

    if (onSelectRemotePair) {
      await onSelectRemotePair(opp.symbol, opp.marketType, opp.exchange);
    } else {
      onSelectSymbol(opp.symbol, opp.marketType, opp.exchange);
    }
  };

  const allExchanges = ['Binance', 'Bybit', 'OKX', 'Kraken', 'Coinbase Advanced'];
  const totalScannedPairs = syncedScan?.breadth?.totalScannedPairs ?? 0;

  return (
    <div className="space-y-6">
      <FullMarketRadar
        activeTicker={active}
        externalScanResult={syncedScan}
        onScanComplete={(scan) => {
          setSyncedScan(scan);
          onScanComplete?.(scan);
        }}
        onInspectOpportunity={handleInspectOpportunity}
      />

      <MarketCapitalFlowPanel
        externalMarketFlow={syncedScan?.marketFlow ?? null}
        onSelectPair={(sym, mkt, ex) => {
          if (onSelectRemotePair) {
            void onSelectRemotePair(sym, mkt, ex);
          } else {
            onSelectSymbol(sym, mkt, ex);
          }
        }}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Synced Full-Market Signal Stream */}
        <section className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <Radar className="h-4 w-4 text-cyan-400 shrink-0" />
                <h2 className="font-display text-base font-semibold text-slate-100">
                  {t('scanner.title')}
                </h2>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {t('scanner.signalStreamCount', { count: scannedOpportunities.length })}
                {totalScannedPairs > 0
                  ? t('scanner.indexedSuffix', { total: totalScannedPairs.toLocaleString('en-US') })
                  : ''}
              </p>
            </div>
            <span className="font-mono text-[10px] font-semibold uppercase text-cyan-300">
              {syncedScan?.scanMode === 'DEEP' ? '1H+4H+15m' : 'STAGE-1'}
            </span>
          </div>

          <div className="mt-3 space-y-2">
            {/* Signal Approval & Direction Filter */}
            <div className="grid grid-cols-4 gap-1 rounded-lg border border-slate-800 bg-[#070B12] p-0.5">
              {(['ALL', 'APPROVED', 'LONG', 'SHORT'] as const).map((sig) => (
                <button
                  key={sig}
                  type="button"
                  onClick={() => setSignalFilter(sig)}
                  className={`min-h-[30px] rounded-md px-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    signalFilter === sig
                      ? sig === 'APPROVED'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : sig === 'SHORT'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-cyan-500/20 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sig === 'ALL'
                    ? t('scanner.filterAll')
                    : sig === 'APPROVED'
                      ? t('scanner.filterApproved')
                      : sig}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'SPOT', 'PERPETUAL'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMarketFilter(m)}
                  className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    marketFilter === m
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {m === 'ALL' ? t('scanner.filterAll') : m}
                </button>
              ))}

              <select
                value={exchangeFilter}
                onChange={(e) => setExchangeFilter(e.target.value)}
                aria-label={t('scanner.filterExchangeAria')}
                className="min-h-[34px] rounded-lg border border-slate-800 bg-[#070B12] px-2 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              >
                <option value="ALL">{t('scanner.allExchanges')}</option>
                {allExchanges.map((ex) => (
                  <option key={ex} value={ex}>
                    {ex}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                aria-label={t('scanner.sortAria')}
                className="min-h-[34px] rounded-lg border border-slate-800 bg-[#070B12] px-2 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              >
                <option value="ALPHA">{t('scanner.sortAlpha')}</option>
                <option value="VOLUME">{t('scanner.sortVol')}</option>
                <option value="CHANGE">{t('scanner.sortChange')}</option>
              </select>
            </div>

            {positions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/70 pt-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  {t('scanner.activePosLabel')}
                </span>
                {positions.map((pos) => (
                  <button
                    key={pos.id}
                    type="button"
                    onClick={() => onSelectSymbol(pos.symbol, pos.marketType, pos.exchange)}
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                      active && isSameTickerSelection(active, pos)
                        ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-cyan-500/40'
                    }`}
                  >
                    {pos.side} {pos.symbol}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="mt-3 max-h-[470px] space-y-2 overflow-y-auto pr-1">
            {scannedOpportunities.length > 0 ? (
              <div className="divide-y divide-slate-800/60">
                {scannedOpportunities.map((opp) => {
                  const isSelected =
                    active?.symbol === opp.symbol &&
                    active?.marketType === opp.marketType &&
                    active?.exchange === opp.exchange;
                  const up = opp.change24hPct >= 0;
                  const isApproved = opp.signalState === 'APPROVED' && opp.direction !== 'NO_TRADE';
                  return (
                    <div
                      key={`${opp.symbol}-${opp.marketType}-${opp.exchange}-${opp.rank}`}
                      className={`flex min-h-[60px] items-center justify-between gap-2 rounded-lg px-2 py-2 transition-colors ${
                        isSelected ? 'bg-cyan-500/12' : 'hover:bg-slate-800/30'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleInspectOpportunity(opp, false)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] text-slate-500">#{opp.rank}</span>
                          <span className="font-display text-sm font-semibold text-slate-100">
                            {opp.symbol}
                          </span>
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              isApproved
                                ? opp.direction === 'LONG'
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                                : opp.direction === 'NO_TRADE'
                                  ? 'font-sans font-medium text-slate-400'
                                  : 'text-cyan-300'
                            }`}
                          >
                            {opp.deepVerified
                              ? opp.direction === 'NO_TRADE'
                                ? t('radar.estStandby')
                                : opp.direction
                              : opp.direction === 'NO_TRADE'
                                ? t('radar.estStandby')
                                : t('radar.estDir', { dir: opp.direction })}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                          {opp.exchange} · {opp.marketType} · Conf {opp.confluenceScore}
                          {opp.deepVerified
                            ? ` · ${opp.expectedValueR >= 0 ? '+' : ''}${opp.expectedValueR.toFixed(2)}R`
                            : ` · ${formatCompactUsd(opp.volume24hUsd)}`}
                        </p>
                      </button>

                      <div className="flex shrink-0 items-center gap-2">
                        <div className="text-right">
                          <p className="font-mono text-xs font-semibold tabular-nums text-slate-100">
                            {formatAssetPrice(opp.lastPrice)}
                          </p>
                          <p
                            className={`flex items-center justify-end gap-0.5 font-mono text-[11px] tabular-nums ${
                              up ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {up ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : (
                              <TrendingDown className="h-3 w-3" />
                            )}
                            {up ? '+' : ''}
                            {opp.change24hPct.toFixed(2)}%
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleInspectOpportunity(opp, true)}
                          className="min-h-[30px] rounded border border-cyan-500/40 bg-cyan-500/15 px-2 text-[10px] font-semibold text-cyan-300 hover:bg-cyan-500/25 whitespace-nowrap"
                        >
                          {t('scanner.quickLoadBtn')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : syncedScan ? (
              <p className="rounded-lg border border-dashed border-slate-800 bg-[#070B12] px-3 py-6 text-center text-xs text-slate-400">
                {t('scanner.noSignalMatch')}
              </p>
            ) : (
              <div className="divide-y divide-slate-800/60">
                {fallbackBenchmarkTickers.map((tkr) => {
                  const isSelected =
                    active?.symbol === tkr.symbol &&
                    active?.marketType === tkr.marketType &&
                    active?.exchange === tkr.exchange;
                  const up = tkr.change24hPct >= 0;
                  return (
                    <button
                      key={`${tkr.symbol}-${tkr.marketType}-${tkr.exchange}`}
                      type="button"
                      onClick={() => onSelectSymbol(tkr.symbol, tkr.marketType, tkr.exchange)}
                      className={`flex min-h-[56px] w-full items-center justify-between rounded-lg px-2 py-2.5 text-left transition-colors ${
                        isSelected ? 'bg-cyan-500/10' : 'hover:bg-slate-800/30'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-display text-sm font-semibold text-slate-100">
                            {tkr.symbol}
                          </span>
                          <span className="text-[11px] text-slate-400">{tkr.marketType}</span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">
                          {tkr.exchange} · {t(`regime.${tkr.regime}` as Parameters<typeof t>[0]) || tkr.regime} · Vol {formatCompactUsd(tkr.volume24hUsd)}
                        </p>
                      </div>
                      <div className="shrink-0 pl-2 text-right">
                        <p className="font-mono text-sm font-semibold tabular-nums text-slate-100">
                          {formatAssetPrice(tkr.lastPrice)}
                        </p>
                        <p
                          className={`flex items-center justify-end gap-0.5 font-mono text-xs tabular-nums ${
                            up ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {up ? (
                            <TrendingUp className="h-3 w-3" />
                          ) : (
                            <TrendingDown className="h-3 w-3" />
                          )}
                          {up ? '+' : ''}
                          {tkr.change24hPct.toFixed(2)}%
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

      {/* Center + Right: Chart, Indicators, Order Book & Risk-Gated Order Ticket */}
      <div className="space-y-6 lg:col-span-8">
        {active && (
          <>
            {/* Symbol Header & Timeframe Selector */}
            <div
              className={`rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 ${
                pipelineLoading ? 'animate-scan-sweep' : ''
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-display text-xl font-bold text-slate-50">
                      {active.symbol}
                    </h2>
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono text-lg font-bold tabular-nums transition-colors duration-200 ${
                        tickDir === 'UP'
                          ? 'animate-tick-up text-emerald-400'
                          : tickDir === 'DOWN'
                            ? 'animate-tick-down text-rose-400'
                            : 'text-slate-100'
                      }`}
                    >
                      <RealtimeNumber
                        value={active.lastPrice}
                        formatter={formatAssetPrice}
                        flashOnChange={false}
                      />
                    </span>
                    <span className="text-xs text-slate-400">
                      {active.exchange} · {active.marketType} ·{' '}
                      <span
                        className={`font-mono ${
                          activeFreshness.tier === 'REALTIME' || activeFreshness.tier === 'LIVE'
                            ? 'text-emerald-400'
                            : activeFreshness.tier === 'AGING'
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {t(`feed.tier.${activeFreshness.tier}`)}
                      </span>
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {active.sourceLabel.includes('WS') ? active.sourceLabel : (candleSource || active.sourceLabel)}
                    {' · '}
                    <span className="font-mono tabular-nums">
                      {t('feed.latencyLabel', { ms: active.latencyMs })}
                    </span>
                    {' · '}Spread{' '}
                    <span className="font-mono tabular-nums">{active.spreadBps.toFixed(2)} bps</span>
                    {activeBasis.peerCount > 0 && (
                      <>
                        {' · '}
                        <span
                          className={`font-mono tabular-nums ${
                            Math.abs(activeBasis.basisBps) >= 12 ? 'text-amber-300' : 'text-slate-300'
                          }`}
                        >
                          {t('feed.basisLabel', {
                            bps: `${activeBasis.basisBps >= 0 ? '+' : ''}${activeBasis.basisBps.toFixed(1)}`,
                          })}
                        </span>
                      </>
                    )}
                    {active.fundingRatePct !== null && (
                      <>
                        {' · '}Funding{' '}
                        <span className="font-mono tabular-nums">
                          {active.fundingRatePct.toFixed(4)}%
                        </span>
                      </>
                    )}
                  </p>
                </div>

                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1.5">
                      {(['15m', '1h', '4h', '1d'] as const).map((tf) => (
                        <button
                          key={tf}
                          type="button"
                          onClick={() => setIntervalState(tf)}
                          className={`min-h-[38px] rounded-lg px-3 py-1 text-xs font-mono ${
                            interval === tf
                              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                              : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
                          }`}
                        >
                          {tf}
                        </button>
                      ))}
                    </div>
                    {onRunPipeline && (
                      <button
                        type="button"
                        disabled={pipelineLoading}
                        onClick={() =>
                          onRunPipeline(active.symbol, active.marketType, active.exchange)
                        }
                        className={`flex min-h-[38px] items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 px-3 text-xs font-bold text-slate-950 hover:opacity-95 disabled:opacity-50 whitespace-nowrap ${
                          pipelineLoading ? 'animate-scan-sweep' : ''
                        }`}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{pipelineLoading ? t('scanner.runningAi') : t('scanner.runAi')}</span>
                      </button>
                    )}
                  </div>
                </div>

              <div className="mt-4">
                <CandlestickChart
                  candles={liveCandles}
                  indicators={indicators}
                  interval={interval}
                  livePrice={active.lastPrice}
                  entryPrice={chartEntryPrice}
                  stopLoss={chartStopLoss}
                  takeProfit={chartTakeProfit}
                  longLiqZone={quantIntel?.liquidationRadar?.nearestLongLiqPrice ?? null}
                  shortLiqZone={quantIntel?.liquidationRadar?.nearestShortLiqPrice ?? null}
                />
              </div>

              {/* Computed Technical Indicators Strip */}
              {indicators && (
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-800/80 pt-3 text-xs sm:grid-cols-4">
                  <div>
                    <p className="text-slate-400">RSI (14)</p>
                    <p className="font-mono font-semibold tabular-nums text-slate-100">
                      {indicators.rsi14.toFixed(2)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">EMA 9 / 21</p>
                    <p className="font-mono font-semibold tabular-nums text-slate-100">
                      {indicators.ema9.toFixed(getSmartPriceDecimals(indicators.ema9))} /{' '}
                      {indicators.ema21.toFixed(getSmartPriceDecimals(indicators.ema21))}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">ATR (14) · ADX</p>
                    <p className="font-mono font-semibold tabular-nums text-slate-100">
                      {indicators.atr14.toFixed(getSmartPriceDecimals(active.lastPrice))} ·{' '}
                      {indicators.adx14.toFixed(1)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Supertrend</p>
                    <p
                      className={`font-mono font-semibold ${
                        indicators.supertrend.direction === 'BULLISH'
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {indicators.supertrend.direction}
                    </p>
                  </div>
                </div>
              )}

              {/* Quantitative Microstructure, Hurst & Quarter-Kelly Strip */}
              {quantIntel && (
                <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-800/70 pt-3 text-xs sm:grid-cols-4">
                  <div>
                    <p className="text-slate-400">{t('quantIntel.hurstLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        quantIntel.hurst.regimeClass === 'TRENDING_PERSISTENT'
                          ? 'text-emerald-400'
                          : quantIntel.hurst.regimeClass === 'MEAN_REVERTING'
                            ? 'text-cyan-400'
                            : 'text-amber-400'
                      }`}
                    >
                      H={quantIntel.hurst.hurstExponent.toFixed(2)} · ER {quantIntel.hurst.efficiencyRatio.toFixed(2)}
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {t(`quantIntel.hurst.${quantIntel.hurst.regimeClass}`)}
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('quantIntel.squeezeLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        quantIntel.microstructure.squeezeState === 'SQUEEZE_FIRING'
                          ? 'text-emerald-400'
                          : quantIntel.microstructure.squeezeState === 'ACTIVE_SQUEEZE'
                            ? 'text-amber-300'
                            : 'text-slate-200'
                      }`}
                    >
                      {quantIntel.microstructure.squeezeCompressionRatio.toFixed(2)}x BB/KC
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {t(`quantIntel.squeeze.${quantIntel.microstructure.squeezeState}`)}
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('quantIntel.orderFlowLabel')}</p>
                    <p className="font-mono font-semibold tabular-nums text-slate-100">
                      Z {quantIntel.microstructure.vwapZScore >= 0 ? '+' : ''}
                      {quantIntel.microstructure.vwapZScore.toFixed(2)} · Δ{' '}
                      {quantIntel.microstructure.signedVolumeDeltaPct >= 0 ? '+' : ''}
                      {quantIntel.microstructure.signedVolumeDeltaPct.toFixed(0)}%
                    </p>
                    <p className="mt-0.5 text-[10px] text-cyan-300">
                      {t(`quantIntel.flow.${quantIntel.microstructure.orderFlowBias}`)}
                      {quantIntel.microstructure.fvgSignal !== 'NONE'
                        ? ` · ${quantIntel.microstructure.fvgSignal.replace('_', ' ')}`
                        : quantIntel.microstructure.liquiditySweep !== 'NONE'
                          ? ` · ${quantIntel.microstructure.liquiditySweep.replaceAll('_', ' ')}`
                          : ''}
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('quantIntel.kellyLabel')}</p>
                    <p className="font-mono font-semibold tabular-nums text-emerald-400">
                      {quantIntel.kelly.volAdjustedRiskPct.toFixed(2)}% Equity ($
                      {quantIntel.kelly.recommendedMarginUsd.toLocaleString('en-US', {
                        maximumFractionDigits: 0,
                      })}
                      )
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                      {t('quantIntel.edgeScore', { score: quantIntel.compositeEdgeScore })} · 1/4K{' '}
                      {quantIntel.kelly.quarterKellyPct.toFixed(2)}%
                    </p>
                  </div>
                </div>
              )}

              {quantIntel?.quantV2 && (
                <div
                  data-testid="quant-v2-strip"
                  className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-800/70 pt-3 text-xs sm:grid-cols-4"
                >
                  <div>
                    <p className="text-slate-400">{t('quantV2.kalmanLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        quantIntel.quantV2.kalman.regimeSignal === 'IMPULSE_UP'
                          ? 'text-emerald-400'
                          : quantIntel.quantV2.kalman.regimeSignal === 'IMPULSE_DOWN'
                            ? 'text-rose-400'
                            : quantIntel.quantV2.kalman.regimeSignal === 'MEAN_REVERTING_EXTREME'
                              ? 'text-amber-300'
                              : 'text-slate-200'
                      }`}
                    >
                      {quantIntel.quantV2.kalman.velocityPctPerBar >= 0 ? '+' : ''}
                      {quantIntel.quantV2.kalman.velocityPctPerBar.toFixed(2)}%/bar · Z{' '}
                      {quantIntel.quantV2.kalman.innovationZScore >= 0 ? '+' : ''}
                      {quantIntel.quantV2.kalman.innovationZScore.toFixed(2)}
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {t(`quantV2.kalman.${quantIntel.quantV2.kalman.regimeSignal}`)} · SNR{' '}
                      {quantIntel.quantV2.kalman.trendStrengthSigma.toFixed(1)}σ
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('quantV2.gkLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        quantIntel.quantV2.garmanKlass.volRegime === 'EXTREME_SHOCK'
                          ? 'text-rose-400'
                          : quantIntel.quantV2.garmanKlass.volRegime === 'EXPANSION'
                            ? 'text-emerald-400'
                            : quantIntel.quantV2.garmanKlass.volRegime === 'COMPRESSION'
                              ? 'text-cyan-300'
                              : 'text-slate-200'
                      }`}
                    >
                      {quantIntel.quantV2.garmanKlass.expansionRatio.toFixed(2)}x ·{' '}
                      {quantIntel.quantV2.garmanKlass.annualizedVolPct.toFixed(0)}% Ann
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {t(`quantV2.gk.${quantIntel.quantV2.garmanKlass.volRegime}`)} · σ10{' '}
                      {quantIntel.quantV2.garmanKlass.shortVolPct.toFixed(2)}%
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('quantV2.vpinLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        quantIntel.quantV2.vpinMicro.toxicityRegime === 'TOXIC_FLOW'
                          ? 'text-rose-400'
                          : quantIntel.quantV2.vpinMicro.toxicityRegime === 'ELEVATED'
                            ? 'text-amber-300'
                            : 'text-emerald-400'
                      }`}
                    >
                      VPIN {(quantIntel.quantV2.vpinMicro.vpinScore * 100).toFixed(0)}% ·{' '}
                      {quantIntel.quantV2.vpinMicro.microPriceSkewBps >= 0 ? '+' : ''}
                      {quantIntel.quantV2.vpinMicro.microPriceSkewBps.toFixed(1)} bps
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {t(`quantV2.vpin.${quantIntel.quantV2.vpinMicro.toxicityRegime}`)} · Slope{' '}
                      {quantIntel.quantV2.vpinMicro.bookDepthSlopeRatio.toFixed(2)}x
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('quantV2.cusumLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        quantIntel.quantV2.cusum.breakSignal === 'BULLISH_BREAK'
                          ? 'text-emerald-400'
                          : quantIntel.quantV2.cusum.breakSignal === 'BEARISH_BREAK'
                            ? 'text-rose-400'
                            : 'text-slate-200'
                      }`}
                    >
                      +{quantIntel.quantV2.cusum.posCusum.toFixed(2)}σ / -
                      {quantIntel.quantV2.cusum.negCusum.toFixed(2)}σ
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {t(`quantV2.cusum.${quantIntel.quantV2.cusum.breakSignal}`)}
                      {quantIntel.quantV2.cusum.barsSinceBreak !== null
                        ? ` (${quantIntel.quantV2.cusum.barsSinceBreak}b)`
                        : ''}
                    </p>
                  </div>
                </div>
              )}

              {(quantIntel?.conformal || quantIntel?.crossExchangeRadar) && (
                <div
                  data-testid="alpha-v3-strip"
                  className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-800/70 pt-3 text-xs sm:grid-cols-2"
                >
                  {quantIntel.conformal && (
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-slate-400">{t('alphaV3.conformalLabel')}</p>
                        <span
                          className={`font-mono text-[10px] font-semibold ${
                            quantIntel.conformal.calibrationStatus === 'CONVERGED'
                              ? 'text-emerald-400'
                              : quantIntel.conformal.calibrationStatus === 'EXPANDING_BAND'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                          }`}
                        >
                          {t(`alphaV3.conformal.${quantIntel.conformal.calibrationStatus}`)}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono font-semibold tabular-nums text-slate-100">
                        {quantIntel.conformal.calibratedWinProbPct.toFixed(1)}% [
                        {quantIntel.conformal.lowerBoundPct.toFixed(1)}–
                        {quantIntel.conformal.upperBoundPct.toFixed(1)}%]
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                        {t('alphaV3.conformalScale', {
                          scale: quantIntel.conformal.conformalLeverageScale.toFixed(2),
                          band: (quantIntel.conformal.uncertaintyWidthPct / 2).toFixed(1),
                        })}
                      </p>
                    </div>
                  )}

                  {quantIntel.crossExchangeRadar && (
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-slate-400">{t('alphaV3.basisLabel')}</p>
                        {quantIntel.crossExchangeRadar.singleVenueOutlier && (
                          <span className="font-mono text-[10px] font-semibold text-rose-400">
                            {t('alphaV3.outlierAlert')}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 font-mono font-semibold tabular-nums text-cyan-300">
                        {t('alphaV3.leadVenue', {
                          venue: quantIntel.crossExchangeRadar.leadVenue,
                          spread: quantIntel.crossExchangeRadar.leadLagSpreadBps.toFixed(1),
                        })}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                        {quantIntel.crossExchangeRadar.spotPerpBasisBps !== null
                          ? t('alphaV3.basisLine', {
                              bps: `${quantIntel.crossExchangeRadar.spotPerpBasisBps >= 0 ? '+' : ''}${quantIntel.crossExchangeRadar.spotPerpBasisBps.toFixed(1)}`,
                              ann: `${(quantIntel.crossExchangeRadar.annualizedBasisPct ?? 0) >= 0 ? '+' : ''}${(quantIntel.crossExchangeRadar.annualizedBasisPct ?? 0).toFixed(1)}`,
                            })
                          : `${quantIntel.crossExchangeRadar.venueCount} venues · Median ${formatAssetPrice(quantIntel.crossExchangeRadar.medianPrice)}`}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {liveAlphaTelemetry && (
                <div
                  data-testid="alpha-v6-strip"
                  className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-800/70 pt-3 text-xs sm:grid-cols-4"
                >
                  <div>
                    <p className="text-slate-400">{t('alphaV6.sleeveLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        liveAlphaTelemetry.activeSleeve === 'SQUEEZE_BREAKOUT' ||
                        liveAlphaTelemetry.activeSleeve === 'ENSEMBLE_CONSENSUS'
                          ? 'text-emerald-400'
                          : liveAlphaTelemetry.activeSleeve === 'SWEEP_REVERSION'
                            ? 'text-cyan-300'
                            : 'text-slate-200'
                      }`}
                    >
                      {t(`alphaV6.sleeve.${liveAlphaTelemetry.activeSleeve}`)}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                      {t('alphaV6.bayesProb', {
                        prob: liveAlphaTelemetry.bayesianWinProbPct.toFixed(1),
                      })}{' '}
                      · Conf {liveAlphaSnapshot?.confluenceScore ?? 50}/100
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('alphaV6.divLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        liveAlphaTelemetry.divergenceSignal === 'BULLISH_DIV'
                          ? 'text-emerald-400'
                          : liveAlphaTelemetry.divergenceSignal === 'BEARISH_DIV'
                            ? 'text-rose-400'
                            : 'text-slate-200'
                      }`}
                    >
                      {t(`alphaV6.div.${liveAlphaTelemetry.divergenceSignal}`)}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                      {liveAlphaTelemetry.smartAbsorption !== 'NONE'
                        ? liveAlphaTelemetry.smartAbsorption.replace('_', ' ')
                        : `Signed Δ ${liveAlphaTelemetry.signedVolumeDeltaPct >= 0 ? '+' : ''}${liveAlphaTelemetry.signedVolumeDeltaPct.toFixed(0)}%`}
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('alphaV6.sweepFvgLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        liveAlphaTelemetry.sweepSignal === 'LOW_SWEEP_RECLAIM'
                          ? 'text-emerald-400'
                          : liveAlphaTelemetry.sweepSignal === 'HIGH_SWEEP_RECLAIM'
                            ? 'text-rose-400'
                            : 'text-slate-200'
                      }`}
                    >
                      {t(`alphaV6.sweep.${liveAlphaTelemetry.sweepSignal}`)}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                      FVG {liveAlphaTelemetry.fvgSignal === 'NONE' ? '--' : liveAlphaTelemetry.fvgSignal.replace('_', ' ')} · Sq {liveAlphaTelemetry.squeezeCompressionRatio.toFixed(2)}x
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('alphaV6.routeWinnerLabel')}</p>
                    <p className="font-mono font-semibold tabular-nums text-cyan-300">
                      {matchedSignal?.executionRoutePlan?.routeMode ?? liveRoutePlanPreview?.routeMode ?? 'DIRECT'}
                      {liveRoutePlanPreview && liveRoutePlanPreview.estimatedSavingsBps > 0
                        ? ` (-${liveRoutePlanPreview.estimatedSavingsBps.toFixed(1)} bps)`
                        : ''}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-slate-400">
                      {matchedSignal?.bestEmpiricalStrategyLabel ??
                        (liveAlphaTelemetry.fundingCrowdFuel && liveAlphaTelemetry.fundingCrowdFuel !== 'NEUTRAL'
                          ? liveAlphaTelemetry.fundingCrowdFuel.replaceAll('_', ' ')
                          : liveAlphaTelemetry.gkVolRegime)}
                    </p>
                  </div>
                </div>
              )}

              {quantIntel?.spotOiDivergence && (
                <div
                  data-testid="spot-oi-strip"
                  title={quantIntel.spotOiDivergence.rationale}
                  className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-800/70 pt-3 text-xs sm:grid-cols-4"
                >
                  <div>
                    <p className="text-slate-400">{t('spotOi.verdictLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        quantIntel.spotOiDivergence.regime === 'ORGANIC_SPOT_BREAKOUT' ||
                        quantIntel.spotOiDivergence.regime === 'SHORT_SQUEEZE_FUEL' ||
                        quantIntel.spotOiDivergence.regime === 'SPOT_ABSORPTION' ||
                        quantIntel.spotOiDivergence.regime === 'LONG_LIQUIDATION_FLUSH'
                          ? 'text-emerald-400'
                          : quantIntel.spotOiDivergence.regime === 'LEVERAGED_PUMP_TRAP' ||
                              quantIntel.spotOiDivergence.regime === 'ORGANIC_SPOT_SELLOFF'
                            ? 'text-rose-400'
                            : 'text-slate-200'
                      }`}
                    >
                      {t(`spotOi.regime.${quantIntel.spotOiDivergence.regime}`)}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                      {t('spotOi.authScore', {
                        score: quantIntel.spotOiDivergence.authenticityScore,
                      })}{' '}
                      · Δ {quantIntel.spotOiDivergence.priceReturnWindowPct >= 0 ? '+' : ''}
                      {quantIntel.spotOiDivergence.priceReturnWindowPct.toFixed(2)}%
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('spotOi.cvdLabel')}</p>
                    <p className="font-mono font-semibold tabular-nums text-slate-100">
                      Spot{' '}
                      <span
                        className={
                          (quantIntel.spotOiDivergence.spotCvdDeltaPct ?? 0) >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }
                      >
                        {quantIntel.spotOiDivergence.spotCvdDeltaPct !== null
                          ? `${quantIntel.spotOiDivergence.spotCvdDeltaPct >= 0 ? '+' : ''}${quantIntel.spotOiDivergence.spotCvdDeltaPct.toFixed(1)}%`
                          : 'N/A'}
                      </span>
                      {' / '}
                      Perp{' '}
                      <span
                        className={
                          (quantIntel.spotOiDivergence.perpCvdDeltaPct ?? 0) >= 0
                            ? 'text-cyan-300'
                            : 'text-amber-300'
                        }
                      >
                        {quantIntel.spotOiDivergence.perpCvdDeltaPct !== null
                          ? `${quantIntel.spotOiDivergence.perpCvdDeltaPct >= 0 ? '+' : ''}${quantIntel.spotOiDivergence.perpCvdDeltaPct.toFixed(1)}%`
                          : 'N/A'}
                      </span>
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-slate-400">
                      {quantIntel.spotOiDivergence.spotVsPerpLeadPct !== null
                        ? `Lead ${quantIntel.spotOiDivergence.spotVsPerpLeadPct >= 0 ? '+' : ''}${quantIntel.spotOiDivergence.spotVsPerpLeadPct.toFixed(1)}%`
                        : quantIntel.spotOiDivergence.spotVenueLabel ?? 'Spot CVD'}
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('spotOi.oiFundingLabel')}</p>
                    <p className="font-mono font-semibold tabular-nums text-slate-100">
                      {quantIntel.spotOiDivergence.openInterestUsdM !== null
                        ? `OI $${quantIntel.spotOiDivergence.openInterestUsdM.toFixed(1)}M`
                        : 'OI N/A'}
                      {quantIntel.spotOiDivergence.oiChangePct !== null
                        ? ` (${quantIntel.spotOiDivergence.oiChangePct >= 0 ? '+' : ''}${quantIntel.spotOiDivergence.oiChangePct.toFixed(1)}%)`
                        : ''}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-slate-400">
                      {quantIntel.spotOiDivergence.fundingRatePct !== null
                        ? `FR ${quantIntel.spotOiDivergence.fundingRatePct.toFixed(4)}%${
                            quantIntel.spotOiDivergence.spotPerpBasisBps !== null
                              ? ` · Basis ${quantIntel.spotOiDivergence.spotPerpBasisBps >= 0 ? '+' : ''}${quantIntel.spotOiDivergence.spotPerpBasisBps.toFixed(1)} bps`
                              : ''
                          }`
                        : t('spotOi.spotOnlyNote')}
                    </p>
                  </div>

                  <div>
                    <p className="text-slate-400">{t('spotOi.guardLabel')}</p>
                    <p
                      className={`font-mono font-semibold tabular-nums ${
                        quantIntel.spotOiDivergence.leverageCapMultiplier < 1
                          ? 'text-amber-300'
                          : quantIntel.spotOiDivergence.confidenceAdjustment > 0
                            ? 'text-emerald-400'
                            : 'text-cyan-300'
                      }`}
                    >
                      {t('spotOi.levCap', {
                        mult: quantIntel.spotOiDivergence.leverageCapMultiplier.toFixed(2),
                      })}{' '}
                      · Edge {quantIntel.spotOiDivergence.confidenceAdjustment >= 0 ? '+' : ''}
                      {quantIntel.spotOiDivergence.confidenceAdjustment}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-slate-400">
                      {quantIntel.spotOiDivergence.spotVenueLabel ?? '--'} ↔{' '}
                      {quantIntel.spotOiDivergence.derivativesVenueLabel ?? 'Spot Only'}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {quantIntel?.edgeMatrix && (
              <InstitutionalEdgeCockpit
                symbol={active.symbol}
                marketType={active.marketType}
                edgeMatrix={quantIntel.edgeMatrix}
                crossAssetAlpha={quantIntel.crossAssetAlpha}
                onApplyOptimalPlan={applyOptimalAiPlan}
                planAppliedHint={aiPlanAppliedHint}
              />
            )}

            {(matchedSignal?.quantIntel?.whaleFlow ?? quantIntel?.whaleFlow) && (
              <WhaleFlowPanel
                whaleFlow={(matchedSignal?.quantIntel?.whaleFlow ?? quantIntel?.whaleFlow)!}
                symbol={active.symbol}
                exchange={active.exchange}
              />
            )}

            {whaleTransferFeed && (
              <WhaleTransferPanel
                compact
                feed={whaleTransferFeed}
                liveAlerts={liveWhaleAlerts}
                activeSymbol={active.symbol}
                onSelectPair={(sym, mkt, ex) => {
                  if (onSelectRemotePair) {
                    void onSelectRemotePair(sym, mkt, ex ?? '');
                  } else {
                    onSelectSymbol(sym, mkt, ex);
                  }
                }}
              />
            )}

            {quantIntel?.liquidationRadar && (
              <LiquidationRadarPanel
                radar={quantIntel.liquidationRadar}
                selectedSide={side}
                marketType={active.marketType}
                onApplyZeroStopHunt={applyZeroStopHuntLevels}
              />
            )}

            {/* Order Execution Ticket + L2 Order Book */}
            <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
              <form
                onSubmit={handleSubmitOrder}
                className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 md:col-span-7"
              >
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    {t('scanner.ticket.title', { mode: tradingMode })}
                  </h3>
                  <span className="font-mono text-xs text-amber-400">
                    {t('scanner.ticket.paperBadge')}
                  </span>
                </div>

                {/* Side Tabs */}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSide('LONG')}
                    className={`btn-tactile min-h-[44px] rounded-lg text-sm font-semibold ${
                      side === 'LONG'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50'
                        : 'bg-slate-900 text-slate-400 border border-slate-800 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {t('scanner.ticket.longBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={active.marketType === 'SPOT'}
                    onClick={() => setSide('SHORT')}
                    className={`btn-tactile min-h-[44px] rounded-lg text-sm font-semibold disabled:opacity-40 ${
                      side === 'SHORT'
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/50'
                        : 'bg-slate-900 text-slate-400 border border-slate-800 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {t('scanner.ticket.shortBtn')}
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs text-slate-400" htmlFor="order-type">
                      {t('scanner.ticket.orderType')}
                    </label>
                    <select
                      id="order-type"
                      value={orderType}
                      onChange={(e) => setOrderType(e.target.value as OrderType)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 text-sm text-slate-100"
                    >
                      <option value="MARKET">MARKET</option>
                      <option value="LIMIT">LIMIT</option>
                    </select>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="block text-xs text-slate-400" htmlFor="order-leverage">
                        {t('scanner.ticket.leverage', { max: riskConfig.maxLeverage })}
                      </label>
                      {active.marketType !== 'SPOT' && (
                        <div className="flex items-center gap-1">
                          {[1, 2, 3]
                            .filter((lv) => lv <= Math.max(1, riskConfig.maxLeverage))
                            .map((lv) => (
                              <button
                                key={lv}
                                type="button"
                                onClick={() => setLeverage(lv)}
                                className={`btn-tactile rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                  leverage === lv
                                    ? 'bg-cyan-500/25 text-cyan-300 border border-cyan-500/40'
                                    : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
                                }`}
                              >
                                {lv}x
                              </button>
                            ))}
                        </div>
                      )}
                    </div>
                    <input
                      id="order-leverage"
                      type="number"
                      min={1}
                      max={10}
                      step={1}
                      disabled={active.marketType === 'SPOT'}
                      value={leverage}
                      onChange={(e) => setLeverage(Number(e.target.value))}
                      className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono text-sm tabular-nums text-slate-100 disabled:opacity-50"
                    />
                  </div>
                </div>

                {/* Explicit Optional Price Fill Helpers + 1-Tap R:R Multipliers */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={applyMarketAtrLevels}
                      className="btn-tactile min-h-[34px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-[11px] font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300"
                    >
                      {t('scanner.ticket.fillMarketAtr')}
                    </button>
                    {matchedSignal && matchedSignal.direction !== 'NO_TRADE' && (
                      <button
                        type="button"
                        onClick={applyAiSignalLevels}
                        className="btn-tactile min-h-[34px] rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/25"
                      >
                        {t('scanner.ticket.fillAiSignal', { dir: matchedSignal.direction })}
                      </button>
                    )}
                  </div>

                  {/* Quick R:R Target Calculators (when Entry + SL are populated) */}
                  {Number(stopLoss) > 0 && (orderType === 'MARKET' ? active.lastPrice > 0 : Number(entryPrice) > 0) && (
                    <div className="flex items-center gap-1">
                      {[1.5, 2, 3].map((rr) => {
                        const baseEntry = orderType === 'MARKET' ? active.lastPrice : Number(entryPrice);
                        const computedTp = computeRMultipleTpPrice({
                          entryPrice: baseEntry,
                          stopLoss: Number(stopLoss),
                          side,
                          rrMultiplier: rr,
                        });
                        if (computedTp === null) return null;
                        const activeRr = Math.abs(Number(takeProfit) - computedTp) <= 1e-8;
                        return (
                          <button
                            key={rr}
                            type="button"
                            onClick={() => setTakeProfit(String(computedTp))}
                            aria-label={t('scanner.ticket.rrPresetAria', { rr: `1:${rr}` })}
                            title={t('scanner.ticket.rrPresetAria', { rr: `1:${rr}` })}
                            className={`btn-tactile min-h-[30px] rounded-md px-2 font-mono text-[10.5px] tabular-nums ${
                              activeRr
                                ? 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                                : 'border border-slate-800 bg-[#070B12] text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300'
                            }`}
                          >
                            {rr}R
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs text-slate-400" htmlFor="entry-price">
                      {orderType === 'MARKET'
                        ? t('scanner.ticket.entryMarket')
                        : t('scanner.ticket.entryLimit')}
                    </label>
                    <input
                      id="entry-price"
                      type="number"
                      step="any"
                      disabled={orderType === 'MARKET'}
                      placeholder={
                        orderType === 'MARKET'
                          ? active.lastPrice > 0
                            ? formatAssetPrice(active.lastPrice)
                            : t('scanner.ticket.marketPricePh')
                          : t('scanner.ticket.limitPricePh')
                      }
                      value={orderType === 'MARKET' ? '' : entryPrice}
                      onChange={(e) => setEntryPrice(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono text-sm tabular-nums text-slate-100 placeholder:text-slate-500 disabled:cursor-not-allowed disabled:opacity-75"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400" htmlFor="sl-price">
                      {t('scanner.ticket.slLabel')}
                    </label>
                    <input
                      id="sl-price"
                      type="number"
                      step="any"
                      placeholder={t('scanner.ticket.slPh')}
                      value={stopLoss}
                      onChange={(e) => setStopLoss(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono text-sm tabular-nums text-slate-100 placeholder:text-slate-600"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400" htmlFor="tp-price">
                      {t('scanner.ticket.tpLabel')}
                    </label>
                    <input
                      id="tp-price"
                      type="number"
                      step="any"
                      placeholder={t('scanner.ticket.tpPh')}
                      value={takeProfit}
                      onChange={(e) => setTakeProfit(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-800 bg-[#070B12] px-3 font-mono text-sm tabular-nums text-slate-100 placeholder:text-slate-600"
                    />
                  </div>
                </div>

                {/* VPIN-Aware Smart Execution Router Selector */}
                {liveRoutePlanPreview && (
                  <div
                    data-testid="smart-execution-router"
                    className="mt-3 rounded-lg border border-slate-800 bg-[#070B12] p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-300">
                        {t('alphaV3.routeLabel')}
                      </span>
                      <span
                        className={`font-mono text-[10px] font-semibold ${
                          liveRoutePlanPreview.vpinGuardState === 'PAUSED_TOXIC'
                            ? 'text-rose-400'
                            : liveRoutePlanPreview.vpinGuardState === 'THROTTLED'
                              ? 'text-amber-300'
                              : 'text-emerald-400'
                        }`}
                      >
                        {t(`alphaV3.guard.${liveRoutePlanPreview.vpinGuardState}`)}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {(['SMART_SLICED', 'DIRECT'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setExecutionRoute(mode)}
                          data-testid={`route-btn-${mode}`}
                          className={`min-h-[32px] rounded border px-2 text-[11px] font-medium transition-colors ${
                            executionRoute === mode
                              ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                              : 'border-slate-800 bg-[#0E1522] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {t(`alphaV3.route.${mode}`)}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 font-mono text-[10.5px] tabular-nums text-slate-400">
                      {executionRoute === 'SMART_SLICED'
                        ? t('alphaV3.sliceSummary', {
                            slices: liveRoutePlanPreview.sliceCount,
                            micro: formatAssetPrice(liveRoutePlanPreview.microPrice).replace('$', ''),
                            save: liveRoutePlanPreview.estimatedSavingsBps.toFixed(1),
                          })
                        : `Slippage ~${liveRoutePlanPreview.expectedSlippageBps.toFixed(1)} bps · VPIN ${(liveRoutePlanPreview.vpinScore * 100).toFixed(0)}%`}
                    </p>
                  </div>
                )}

                {/* Live Deterministic Risk Engine Pre-Flight Check */}
                {riskCheck ? (
                  <div className="mt-3 rounded-lg border border-slate-800 bg-[#070B12] p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-300">
                        Risk Engine Pre-Flight
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          riskCheck.approved ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {riskCheck.decision}
                      </span>
                    </div>

                    <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums text-slate-300">
                      <div>
                        <span className="block text-slate-500">{t('scanner.ticket.size')}</span>
                        <span>{riskCheck.recommendedQuantity}</span>
                      </div>
                      <div>
                        <span className="block text-slate-500">R:R</span>
                        <span>{riskCheck.riskRewardRatio}</span>
                      </div>
                      <div>
                        <span className="block text-slate-500">{t('scanner.ticket.risk')}</span>
                        <span>${riskCheck.estimatedRiskUsd} ({riskCheck.estimatedRiskPct}%)</span>
                      </div>
                    </div>

                    {riskCheck.reasons.length > 0 && (
                      <div className="mt-2 flex items-start gap-1.5 text-rose-400">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{riskCheck.reasons[0]}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-3 rounded-lg border border-dashed border-slate-800 bg-[#070B12] p-3 text-[11px] text-slate-400">
                    {t('scanner.ticket.emptyCheckBefore')}{' '}
                    <strong className="text-slate-200">{t('scanner.ticket.fillMarketAtr')}</strong>{' '}
                    {t('scanner.ticket.emptyCheckAfter')}
                  </div>
                )}

                {orderFeedback && (
                  <div
                    className={`mt-3 flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                      orderFeedback.ok
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                    }`}
                  >
                    {orderFeedback.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <span>{orderFeedback.text}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className={`btn-tactile mt-4 flex min-h-[46px] w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${
                    side === 'LONG'
                      ? 'bg-emerald-600 hover:bg-emerald-500'
                      : 'bg-rose-600 hover:bg-rose-500'
                  }`}
                >
                  {submitting
                    ? t('scanner.ticket.submitting')
                    : t('scanner.ticket.submitBtn', { side, symbol: active.symbol })}
                </button>
              </form>

              {/* Interactive L2 Order Book Depth with Heat-Bars, Depth Curve & Click-to-Fill Limit */}
              <div className="rounded-xl border border-slate-800/90 bg-[#0E1522] p-4 md:col-span-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Order Book Depth
                    </h3>
                    <p className="text-[10px] text-slate-400">{t('scanner.ob.clickHint')}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div
                      role="group"
                      aria-label="Order Book view"
                      className="inline-flex rounded-lg border border-slate-800 bg-[#070B12] p-0.5 text-[11px]"
                    >
                      <button
                        type="button"
                        aria-pressed={orderBookView === 'TABLE'}
                        onClick={() => setOrderBookView('TABLE')}
                        className={`rounded-md px-2 py-1 font-medium transition-colors ${
                          orderBookView === 'TABLE'
                            ? 'bg-cyan-500/20 text-cyan-300'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {t('scanner.ob.tabTable')}
                      </button>
                      <button
                        type="button"
                        aria-pressed={orderBookView === 'DEPTH'}
                        onClick={() => setOrderBookView('DEPTH')}
                        className={`rounded-md px-2 py-1 font-medium transition-colors ${
                          orderBookView === 'DEPTH'
                            ? 'bg-cyan-500/20 text-cyan-300'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {t('scanner.ob.tabChart')}
                      </button>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-slate-300">
                      Imbalance {orderBook ? `${(orderBook.imbalanceRatio * 100).toFixed(1)}%` : '--'}
                    </span>
                  </div>
                </div>

                {orderBook && orderBook.bids.length > 0 && orderBook.asks.length > 0 ? (
                  orderBookView === 'DEPTH' ? (
                    <div className="mt-3">
                      <OrderBookDepthChart
                        asks={orderBook.asks}
                        bids={orderBook.bids}
                        onSelectPrice={(pxStr) => {
                          setOrderType('LIMIT');
                          setEntryPrice(pxStr);
                        }}
                      />
                    </div>
                  ) : (() => {
                    const depthData = computeOrderBookDepthLevels(
                      orderBook.asks,
                      orderBook.bids,
                      6,
                    );
                    return (
                      <div className="mt-3 space-y-2 font-mono text-xs tabular-nums">
                      <div className="grid grid-cols-3 text-[11px] text-slate-500 px-1">
                        <span>{t('scanner.ob.price')}</span>
                        <span className="text-right">{t('scanner.ob.qty')}</span>
                        <span className="text-right">{t('scanner.ob.usd')}</span>
                      </div>

                      <div className="space-y-0.5">
                        {depthData.asks.map((a, idx) => {
                          const pxStr = a.price.toFixed(getSmartPriceDecimals(a.price));
                          return (
                            <button
                              key={`ask-${idx}`}
                              type="button"
                              onClick={() => {
                                setOrderType('LIMIT');
                                setEntryPrice(pxStr);
                              }}
                              title={t('scanner.ob.clickHint')}
                              className="relative grid w-full grid-cols-3 items-center overflow-hidden rounded px-1.5 py-1 text-left transition-colors hover:bg-rose-500/15"
                            >
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-0 right-0 bottom-0 bg-rose-500/15 transition-all duration-200"
                                style={{ width: `${a.depthPct}%` }}
                              />
                              <span className="relative text-rose-400">{pxStr}</span>
                              <span className="relative text-right text-slate-200">{a.quantity}</span>
                              <span className="relative text-right text-slate-400">
                                ${a.totalUsd.toLocaleString('en-US')}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <div
                        className={`rounded border-y border-slate-800 py-1.5 text-center text-sm font-semibold ${
                          tickDir === 'UP'
                            ? 'animate-tick-up text-emerald-300'
                            : tickDir === 'DOWN'
                              ? 'animate-tick-down text-rose-300'
                              : 'text-cyan-300'
                        }`}
                      >
                        {formatAssetPrice(active.lastPrice)} · Spread {orderBook.spreadBps.toFixed(2)} bps
                      </div>

                      <div className="space-y-0.5">
                        {depthData.bids.map((b, idx) => {
                          const pxStr = b.price.toFixed(getSmartPriceDecimals(b.price));
                          return (
                            <button
                              key={`bid-${idx}`}
                              type="button"
                              onClick={() => {
                                setOrderType('LIMIT');
                                setEntryPrice(pxStr);
                              }}
                              title={t('scanner.ob.clickHint')}
                              className="relative grid w-full grid-cols-3 items-center overflow-hidden rounded px-1.5 py-1 text-left transition-colors hover:bg-emerald-500/15"
                            >
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-0 right-0 bottom-0 bg-emerald-500/15 transition-all duration-200"
                                style={{ width: `${b.depthPct}%` }}
                              />
                              <span className="relative text-emerald-400">{pxStr}</span>
                              <span className="relative text-right text-slate-200">{b.quantity}</span>
                              <span className="relative text-right text-slate-400">
                                ${b.totalUsd.toLocaleString('en-US')}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      </div>
                    );
                  })()
                ) : (
                  <p className="mt-6 text-xs text-slate-400">
                    {orderBook?.dataStatus === 'UNAVAILABLE'
                      ? t('scanner.ob.unavailable', { exchange: active.exchange })
                      : t('scanner.ob.loading')}
                  </p>
                )}
              </div>
            </div>

            {onClosePosition && (
              <ActivePositionsPanel
                positions={positions}
                title={t('scanner.positionsTitle', { count: positions.length })}
                onClosePosition={onClosePosition}
                onUpdateSlTp={onUpdateSlTp}
                onInspectSymbol={onSelectSymbol}
                collapseWhenEmptyWithoutNotices
              />
            )}
          </>
        )}
      </div>
      </div>
    </div>
  );
};
