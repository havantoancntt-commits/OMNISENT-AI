import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEMA,
  calculateRSI,
  computeAllIndicators,
} from './indicators.ts';
import { validateOhlcvConsistency, validateTickerIntegrity } from './dataIntegrity.ts';
import {
  calculatePositionSize,
  DEFAULT_RISK_CONFIG,
  evaluateOrderRisk,
} from './riskEngine.ts';
import { getTimeframeHours, runBacktest } from './backtester.ts';
import {
  computeLiquidationRadar,
  optimizeSlTpWithLiquidationRadar,
} from './liquidationRadar.ts';
import {
  classifyFeedFreshness,
  computeCrossVenueBasisBps,
  computeFeedHealthMetrics,
  mapTierToStandardFeedHealth,
  mergeLiveTickIntoCandles,
  validateLiveQuoteTick,
} from './priceFeedGuard.ts';
import {
  computeCandleVwapSeries,
  computeChartPriceDomain,
  computeEmaSeries,
  computeNicePriceTicks,
  computeOrderBookDepthLevels,
  computeOrderGeometrySummary,
  computeRMultipleTpPrice,
  formatCompactVolume,
  resolveAxisLabelsNonOverlapping,
} from './chartGeometry.ts';
import {
  createInitialAgentRegistry,
  runMultiAgentDecisionPipeline,
} from './multiAgentPipeline.ts';
import {
  COMPANY_CHARTER_RULES,
  COMPANY_PROFILE,
  getCompanyCharterRules,
  getCompanyDivisions,
  getCompanyPlaqueLines,
  getCompanyProfile,
  getTotalDivisionAgents,
} from '../data/companyProfile.ts';
import { getLocalizedExchangeSpec } from './exchangeCatalog.ts';
import { getStrategyCatalog } from './adaptiveConfluence.ts';
import { TRANSLATIONS, resolveLocale, translate } from '../i18n/translations.ts';
import {
  PWA_MANIFEST_META,
  computePWAUiState,
  detectDisplayMode,
  detectPWAPlatform,
  getRecommendedGuideTab,
  isRunningStandalone,
  parseTelemetrySnapshot,
  serializeTelemetrySnapshot,
  shouldAutoReloadOnSwControlChange,
  shouldRunCooldownSync,
  shouldShowMobileInstallBanner,
  validateManifestPayload,
} from '../pwa/pwaHelpers.ts';
import {
  applyDirectExchangeWsTick,
  buildOkxSubscriptionArgs,
  hasAnyLiveTickerPrice,
  mergeTickerFeedSnapshots,
  parseOkxPublicTickerFrame,
  pickBestBenchmarkTicker,
  repricePortfolioAndPositions,
} from '../pwa/directPriceSync.ts';
import {
  beginSyncPulseState,
  computeAutoCycleCountdown,
  createInitialDataFreshnessMetrics,
  createInitialSyncPulseState,
  createInitialSyncTracker,
  endSyncPulseState,
  expireSyncPulseHoldState,
  formatFreshnessDuration,
  isSyncPulseVisible,
  markDataFreshnessOffline,
  reconcileTelemetryState,
  recordReconciliationFreshness,
  shouldTriggerFullHydration,
} from '../pwa/syncReconciliation.ts';
import {
  DEFAULT_AUTO_EXECUTION_CONFIG,
  clampAutoExecutionConfig,
  evaluateAutoExecutionCandidate,
  resolveTradingModeAfterAutoConfig,
  syncAutoConfigWithRiskConfig,
  syncAutoConfigWithTradingMode,
  validateLiveRequotedAutoOrder,
} from './autoExecutionEngine.ts';
import {
  computePositionTelemetry,
  evaluateLivePositionLifecycle,
  evictDynamicPairConfigsPreservingPinned,
  makePositionPairKey,
  matchTickerForPosition,
  validatePositionSlTpUpdate,
} from './positionMetrics.ts';
import {
  formatAssetPrice,
  parseMarketSearchQuery,
  searchMarketDirectory,
  type MarketDirectoryEntry,
} from './symbolSearch.ts';
import {
  appendPnlPoint,
  computeMaxZoomScale,
  computePnlDomain,
  computePnlTimeBounds,
  computeZoomTransformForRange,
  filterPnlHistoryByWindow,
  formatSignedUsd,
  formatZoomRangeLabel,
  slicePnlPointsInRange,
  summarizePnlSeries,
} from './pnlHistory.ts';
import {
  dedupeSignalsByPair,
  dedupeTickersByPair,
  findMatchingSignal,
  findMatchingTicker,
  isSignalFresh,
  parsePairSelection,
  serializePairSelection,
} from './pairSelection.ts';
import {
  computeHurstRegime,
  computeKellyAllocation,
  computeMicrostructureIntel,
  computePearsonReturnCorrelation,
  computePortfolioCorrelationGuard,
  computeQuantIntelligenceSnapshot,
} from './quantIntelligence.ts';
import {
  computeAdaptiveKalmanFilter,
  computeCusumStructuralBreak,
  computeGarmanKlassVolatility,
  computeQuantAlgorithmsV2Snapshot,
  computeVpinAndMicroPrice,
} from './quantAlgorithms.ts';
import type {
  Candle,
  MarketTicker,
  OrderBookSnapshot,
  PnlHistoryPoint,
  PortfolioSummary,
  Position,
  RiskContext,
  TradingSignal,
} from './types.ts';

function makeTestCandles(
  symbol: string,
  basePrice: number,
  count = 160,
  intervalMs = 3600_000,
  nowMs = Date.now(),
): Candle[] {
  let seed = 0;
  for (let i = 0; i < symbol.length; i++) {
    seed = (seed * 31 + symbol.charCodeAt(i)) >>> 0;
  }
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const candles: Candle[] = [];
  const alignedEnd = Math.floor(nowMs / intervalMs) * intervalMs;
  let price = basePrice * 0.92;

  for (let i = count - 1; i >= 0; i--) {
    const ts = alignedEnd - i * intervalMs;
    const drift = (nextRand() - 0.485) * 0.022;
    const open = price;
    const close = Math.max(basePrice * 0.25, open * (1 + drift));
    const wickUp = Math.abs(nextRand()) * 0.012 * Math.max(open, close);
    const wickDown = Math.abs(nextRand()) * 0.012 * Math.max(open, close);
    candles.push({
      timestamp: ts,
      open: Number(open.toFixed(6)),
      high: Number((Math.max(open, close) + wickUp).toFixed(6)),
      low: Number((Math.min(open, close) - wickDown).toFixed(6)),
      close: Number(close.toFixed(6)),
      volume: Number(((500 + nextRand() * 2500) * (basePrice > 1000 ? 12 : 400)).toFixed(2)),
    });
    price = close;
  }
  return candles;
}

function makeValidTicker(overrides: Partial<MarketTicker> = {}): MarketTicker {
  return {
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 59800,
    bidPrice: 59799,
    askPrice: 59801,
    change24hPct: 2.1,
    high24h: 60400,
    low24h: 58900,
    volume24hUsd: 1_500_000_000,
    openInterestUsd: 800_000_000,
    fundingRatePct: 0.0085,
    spreadBps: 0.33,
    volatility24hPct: 2.5,
    rsi14: 58,
    regime: 'BULL',
    liquidityScore: 95,
    dataStatus: 'LIVE_EXCHANGE',
    sourceLabel: 'Binance Futures FAPI',
    timestampUtc: Date.now(),
    latencyMs: 22,
    tickSize: 0.1,
    lotSize: 0.001,
    minOrderUsd: 10,
    maxLeverage: 20,
    tradingStatus: 'TRADING',
    ...overrides,
  };
}

function makeBaseContext(overrides: Partial<RiskContext> = {}): RiskContext {
  return {
    tradingMode: 'PAPER',
    accountEquityUsd: 100_000,
    availableBalanceUsd: 95_000,
    dailyPnlPct: 0.2,
    weeklyPnlPct: 1.1,
    currentDrawdownPct: 0.5,
    openPositions: [],
    recentIdempotencyKeys: [],
    ...overrides,
  };
}

test('Indicators compute valid EMA, RSI, and OHLCV stats', () => {
  const candles = makeTestCandles('BTC/USDT', 59800, 120);
  const closes = candles.map((c) => c.close);
  const ema9 = calculateEMA(closes, 9);
  const rsi14 = calculateRSI(closes, 14);
  const all = computeAllIndicators(candles);

  assert.equal(ema9.length, 120);
  assert.ok(Number.isFinite(ema9[119]));
  assert.ok(rsi14[119] >= 0 && rsi14[119] <= 100);
  assert.ok(all.atr14 > 0);
  assert.ok(all.resistance >= all.support);
});

test('Data Integrity Agent rejects unavailable, stale, crossed-book, and invalid OHLCV data', () => {
  const now = Date.now();
  const unavailableTicker = makeValidTicker({ dataStatus: 'UNAVAILABLE' });
  const unavailableReport = validateTickerIntegrity(unavailableTicker, now);
  assert.equal(unavailableReport.valid, false);
  assert.ok(unavailableReport.anomalies.includes('NON_LIVE_FEED_UNAVAILABLE'));

  const staleTicker = makeValidTicker({
    dataStatus: 'LIVE_EXCHANGE',
    timestampUtc: now - 60_000,
  });
  const staleReport = validateTickerIntegrity(staleTicker, now);
  assert.equal(staleReport.valid, false);
  assert.equal(staleReport.status, 'STALE');

  const crossedTicker = makeValidTicker({ bidPrice: 60100, askPrice: 59800 });
  const crossedReport = validateTickerIntegrity(crossedTicker, now);
  assert.equal(crossedReport.valid, false);
  assert.equal(crossedReport.status, 'UNKNOWN');

  const badCandles = [
    { timestamp: 1000, open: 100, high: 95, low: 90, close: 94, volume: 10 },
  ];
  const ohlcvCheck = validateOhlcvConsistency(badCandles);
  assert.equal(ohlcvCheck.valid, false);
});

test('Risk Engine requires LIVE_EXCHANGE data and rejects unsafe orders deterministically', () => {
  const sized = calculatePositionSize({
    accountEquityUsd: 100_000,
    riskPct: 0.25,
    entryPrice: 60000,
    stopLossPrice: 58500,
    leverage: 2,
  });
  assert.ok(sized.quantity > 0);
  assert.ok(sized.estimatedRiskUsd <= 260);

  // Reject non-LIVE_EXCHANGE feed
  const nonLiveRejected = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'LIMIT',
      entryPrice: 60000,
      stopLoss: 58500,
      takeProfit: 63000,
      leverage: 2,
      idempotencyKey: 'order-nonlive',
      dataStatus: 'UNAVAILABLE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext(),
  );
  assert.equal(nonLiveRejected.approved, false);

  // Valid LONG trade with LIVE_EXCHANGE data
  const approved = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'LIMIT',
      entryPrice: 60000,
      stopLoss: 58500,
      takeProfit: 63000,
      leverage: 2,
      idempotencyKey: 'order-1',
      dataStatus: 'LIVE_EXCHANGE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext(),
  );
  assert.equal(approved.approved, true);
  assert.equal(approved.decision, 'APPROVE');

  // Reject EMERGENCY_STOP
  const stopped = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 58500,
      takeProfit: 63000,
      leverage: 2,
      idempotencyKey: 'order-2',
      dataStatus: 'LIVE_EXCHANGE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext({ tradingMode: 'EMERGENCY_STOP' }),
  );
  assert.equal(stopped.approved, false);
  assert.equal(stopped.decision, 'LOCK_SYSTEM');

  // Reject duplicate idempotency key
  const dup = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 58500,
      takeProfit: 63000,
      leverage: 2,
      idempotencyKey: 'dup-key',
      dataStatus: 'LIVE_EXCHANGE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext({ recentIdempotencyKeys: ['dup-key'] }),
  );
  assert.equal(dup.approved, false);

  // Reject excessive leverage
  const highLev = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 58500,
      takeProfit: 63000,
      leverage: 10,
      idempotencyKey: 'order-3',
      dataStatus: 'LIVE_EXCHANGE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext(),
  );
  assert.equal(highLev.approved, false);

  // Reject SPOT SHORT
  const spotShort = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'SPOT',
      side: 'SHORT',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 61500,
      takeProfit: 57000,
      leverage: 1,
      idempotencyKey: 'order-4',
      dataStatus: 'LIVE_EXCHANGE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext(),
  );
  assert.equal(spotShort.approved, false);
});

test('Backtester executes sequentially with fees, slippage, and Monte Carlo bounds', () => {
  const candles = makeTestCandles('ETH/USDT', 1680, 180);
  const result = runBacktest(
    candles,
    {
      symbol: 'ETH/USDT',
      timeframe: '1h',
      strategyId: 'EMA_CROSSOVER',
      marketType: 'PERPETUAL',
      initialCapitalUsd: 10_000,
      riskPerTradePct: 0.5,
      leverage: 2,
      feeRateBps: 5,
      slippageBps: 3,
      fundingRatePer8hPct: 0.01,
      stopLossAtrMult: 1.5,
      takeProfitAtrMult: 2.5,
      monteCarloRuns: 50,
    },
    'Unit Test OHLCV Fixture',
  );

  assert.equal(result.candleCount, 180);
  assert.ok(result.equityCurve.length > 100);
  assert.ok(result.monteCarlo.p5FinalEquityUsd <= result.monteCarlo.p95FinalEquityUsd);
  assert.ok(result.disclaimer.includes('Backtest'));
});

test('Multi-Agent Pipeline respects Data Integrity veto and Risk Engine gate', () => {
  const agents = createInitialAgentRegistry();
  assert.equal(agents.length, 19);
  assert.equal(agents[0].latencyMs, 0);
  assert.equal(agents[0].evalCount, 0);

  const candles = makeTestCandles('SOL/USDT', 70, 120);
  const badTicker = makeValidTicker({
    symbol: 'SOL/USDT',
    lastPrice: 70,
    bidPrice: 72,
    askPrice: 70, // crossed book!
  });
  const orderBook: OrderBookSnapshot = {
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    timestampUtc: Date.now(),
    bids: [{ price: 69.95, quantity: 100, totalUsd: 6995 }],
    asks: [{ price: 70.05, quantity: 100, totalUsd: 7005 }],
    spreadBps: 14.2,
    imbalanceRatio: 0,
    dataStatus: 'LIVE_EXCHANGE',
  };

  const signal = runMultiAgentDecisionPipeline({
    ticker: badTicker,
    candles,
    orderBook,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    agents,
  });

  assert.equal(signal.direction, 'NO_TRADE');
  assert.equal(signal.state, 'REJECTED');
  assert.ok(signal.conflictsDetected.length > 0);
  assert.ok(Array.isArray(signal.debateRounds) && signal.debateRounds.length === 7);
  assert.equal(signal.debateRounds[0].phase, 'PROPOSE');
  assert.ok(signal.debateRounds.some((d) => d.phase === 'CHALLENGE'));
  assert.equal(signal.debateRounds[6].phase, 'VERDICT');
  assert.equal(signal.precisionTier, 'REJECTED_PRESERVE_CAPITAL');
});

test('Adversarial Robot Debate enforces Risk Enforcer VETO during EMERGENCY_STOP', () => {
  const agents = createInitialAgentRegistry();
  const candles = makeTestCandles('BTC/USDT', 59800, 120);
  const lastClose = candles[candles.length - 1].close;
  const validTicker = makeValidTicker({
    symbol: 'BTC/USDT',
    lastPrice: lastClose,
    bidPrice: lastClose * 0.9999,
    askPrice: lastClose * 1.0001,
  });
  const orderBook: OrderBookSnapshot = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    timestampUtc: Date.now(),
    bids: [{ price: lastClose * 0.9999, quantity: 5, totalUsd: lastClose * 5 }],
    asks: [{ price: lastClose * 1.0001, quantity: 5, totalUsd: lastClose * 5 }],
    spreadBps: 2,
    imbalanceRatio: 0.25,
    dataStatus: 'LIVE_EXCHANGE',
  };

  const signal = runMultiAgentDecisionPipeline({
    ticker: validTicker,
    candles,
    orderBook,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext({ tradingMode: 'EMERGENCY_STOP' }),
    agents,
  });

  assert.equal(signal.state, 'REJECTED');
  assert.equal(signal.riskCheck.approved, false);
  const riskTurn = signal.debateRounds?.find((d) => d.speakerId === 'RISK_MANAGEMENT');
  assert.ok(riskTurn);
  assert.equal(riskTurn.phase, 'VETO');
  assert.equal(riskTurn.stance, 'VETO');
});

test('Company Profile for Giáo Sư - Prof.TOAN matches 19-agent division count and risk charter', () => {
  assert.equal(COMPANY_PROFILE.companyName, 'Giáo Sư - Prof.TOAN');
  assert.equal(COMPANY_PROFILE.contactEmail, 'prof.toan@gmail.com');
  assert.equal(getTotalDivisionAgents(), 19);
  assert.ok(COMPANY_CHARTER_RULES.every((r) => r.enforced === true));

  const plaque = getCompanyPlaqueLines();
  assert.ok(plaque.title.includes('PROF.TOAN'));
  assert.ok(plaque.badgeLine.includes('19 ROBOT'));
});

test('Position telemetry computes R-multiple, trajectory track, breakeven, and SL/TP validation', () => {
  const openedMs = Date.UTC(2026, 10, 22, 0, 0, 0);
  const pos: Position = {
    id: 'POS-1',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 0.2,
    entryPrice: 60_000,
    markPrice: 60_900,
    stopLoss: 59_100,
    takeProfit: 61_800,
    leverage: 2,
    marginUsd: 6_000,
    unrealizedPnlUsd: 180,
    unrealizedPnlPct: 3.0,
    liquidationPrice: 30_600,
    fundingPaidUsd: 0,
    strategyName: 'Smart Run · EMA',
    mode: 'PAPER',
    openedAtUtc: new Date(openedMs).toISOString(),
  };

  const tel = computePositionTelemetry(pos, openedMs + 15 * 60_000);
  assert.equal(tel.notionalUsd, 12_180);
  assert.equal(tel.riskUsd, 180);
  assert.equal(tel.rewardUsd, 360);
  assert.equal(tel.plannedRR, 2);
  assert.equal(tel.rMultiple, 1);
  assert.equal(tel.canMoveBreakeven, true);
  assert.equal(tel.heldDurationLabel, '15m');
  assert.ok(tel.markTrackPct > tel.entryTrackPct);

  const validUpdate = validatePositionSlTpUpdate(pos, 60_000, 62_000);
  assert.equal(validUpdate.valid, true);

  const invalidSlCross = validatePositionSlTpUpdate(pos, 61_000, 62_000);
  assert.equal(invalidSlCross.valid, false);
});

test('Smart symbol search parses aliases, market hints, ranks by relevance+volume, and formats micro-cap prices', () => {
  const parsed = parseMarketSearchQuery('bitcoin perp');
  assert.equal(parsed.normalizedBaseQuery, 'BITCOIN');
  assert.ok(parsed.aliasBases.includes('BTC'));
  assert.equal(parsed.marketTypeHint, 'PERPETUAL');

  const directory: MarketDirectoryEntry[] = [
    {
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      nativeSymbol: 'BTCUSDT',
      lastPrice: 59600,
      bidPrice: 59599,
      askPrice: 59601,
      change24hPct: 1.5,
      volume24hUsd: 8_000_000_000,
      maxLeverage: 20,
    },
    {
      symbol: 'PEPE/USDT',
      baseAsset: 'PEPE',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      nativeSymbol: '1000PEPEUSDT',
      lastPrice: 0.008512,
      bidPrice: 0.00851,
      askPrice: 0.008514,
      change24hPct: 6.2,
      volume24hUsd: 520_000_000,
      maxLeverage: 10,
    },
    {
      symbol: 'PEPE/USDT',
      baseAsset: 'PEPE',
      quoteAsset: 'USDT',
      exchange: 'OKX',
      exchangeId: 'okx',
      marketType: 'SPOT',
      nativeSymbol: 'PEPE-USDT',
      lastPrice: 0.00000851,
      bidPrice: 0.0000085,
      askPrice: 0.00000852,
      change24hPct: 6.1,
      volume24hUsd: 110_000_000,
      maxLeverage: 1,
    },
  ];

  const btcHits = searchMarketDirectory(directory, 'bitcoin perp');
  assert.equal(btcHits.length, 1);
  assert.equal(btcHits[0].symbol, 'BTC/USDT');

  const pepeHits = searchMarketDirectory(directory, 'pepe');
  assert.equal(pepeHits.length, 2);
  assert.equal(pepeHits[0].exchange, 'Binance');

  assert.equal(formatAssetPrice(0.00000851), '$0.00000851');
  assert.equal(formatAssetPrice(59612.45), '$59,612.45');
});

test('Multi-Agent Pipeline preserves sub-cent precision for micro-cap coins like PEPE/USDT', () => {
  const agents = createInitialAgentRegistry();
  const now = Date.now();
  const intervalMs = 3600_000;
  const alignedEnd = Math.floor(now / intervalMs) * intervalMs;
  const candles: Candle[] = [];
  let price = 0.00000285;
  for (let i = 119; i >= 0; i--) {
    const open = price;
    const close = open * 1.0014;
    candles.push({
      timestamp: alignedEnd - i * intervalMs,
      open: Number(open.toFixed(10)),
      high: Number((close * 1.004).toFixed(10)),
      low: Number((open * 0.996).toFixed(10)),
      close: Number(close.toFixed(10)),
      volume: 120_000_000_000,
    });
    price = close;
  }

  const lastPrice = candles[candles.length - 1].close;
  const ticker = makeValidTicker({
    symbol: 'PEPE/USDT',
    baseAsset: 'PEPE',
    exchange: 'OKX',
    marketType: 'SPOT',
    lastPrice,
    bidPrice: Number((lastPrice * 0.9994).toFixed(10)),
    askPrice: Number((lastPrice * 1.0006).toFixed(10)),
    high24h: Number((lastPrice * 1.04).toFixed(10)),
    low24h: Number((lastPrice * 0.94).toFixed(10)),
    volume24hUsd: 85_000_000,
    openInterestUsd: 0,
    fundingRatePct: 0,
    tickSize: 1e-8,
    maxLeverage: 1,
  });

  const orderBook: OrderBookSnapshot = {
    symbol: 'PEPE/USDT',
    exchange: 'OKX',
    timestampUtc: now,
    bids: [{ price: Number((lastPrice * 0.9994).toFixed(10)), quantity: 500_000_000, totalUsd: 1600 }],
    asks: [{ price: Number((lastPrice * 1.0006).toFixed(10)), quantity: 400_000_000, totalUsd: 1300 }],
    spreadBps: 12,
    imbalanceRatio: 0.25,
    dataStatus: 'LIVE_EXCHANGE',
  };

  const signal = runMultiAgentDecisionPipeline({
    ticker,
    candles,
    orderBook,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext({ tradingMode: 'PAPER' }),
    agents,
  });

  assert.notEqual(signal.stopLoss, signal.entryRange[0]);
  assert.ok(signal.takeProfitLevels.length >= 2);
  assert.notEqual(signal.takeProfitLevels[1], signal.entryRange[1]);
  assert.ok(signal.riskReward >= 1.8, `Expected R:R >= 1.8 for PEPE micro-cap, got ${signal.riskReward}`);
  assert.ok(
    signal.agentVotes.some((v) => v.rationale.includes('$0.00000')) ||
      (signal.debateRounds ?? []).some((d) => d.argument.includes('$0.00000')),
  );
});

test('PnL History helpers filter windows, compute symmetric domain with zero baseline, and summarize series', () => {
  const baseMs = Date.UTC(2026, 10, 22, 8, 0, 0);
  const rawPoints: PnlHistoryPoint[] = [
    {
      timestampMs: baseMs - 90 * 60_000,
      timestampUtc: new Date(baseMs - 90 * 60_000).toISOString(),
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      netPnlUsd: 0,
      totalEquityUsd: 100_000,
      openPositionsCount: 0,
    },
    {
      timestampMs: baseMs - 10 * 60_000,
      timestampUtc: new Date(baseMs - 10 * 60_000).toISOString(),
      realizedPnlUsd: -12,
      unrealizedPnlUsd: 85,
      netPnlUsd: 73,
      totalEquityUsd: 100_073,
      openPositionsCount: 1,
    },
    {
      timestampMs: baseMs - 2 * 60_000,
      timestampUtc: new Date(baseMs - 2 * 60_000).toISOString(),
      realizedPnlUsd: 140,
      unrealizedPnlUsd: -30,
      netPnlUsd: 110,
      totalEquityUsd: 100_110,
      openPositionsCount: 1,
    },
  ];

  const win15m = filterPnlHistoryByWindow(rawPoints, '15m', baseMs);
  assert.equal(win15m.length, 2);
  assert.equal(win15m[1].realizedPnlUsd, 140);

  const winAll = filterPnlHistoryByWindow(rawPoints, 'ALL', baseMs);
  assert.equal(winAll.length, 3);

  const appendedSameSec = appendPnlPoint(winAll, {
    ...rawPoints[2],
    timestampMs: rawPoints[2].timestampMs + 500,
    unrealizedPnlUsd: 45,
    netPnlUsd: 185,
  });
  assert.equal(appendedSameSec.length, 3);
  assert.equal(appendedSameSec[2].netPnlUsd, 185);

  const domain = computePnlDomain(appendedSameSec, { realized: true, unrealized: true, net: true });
  assert.ok(domain[0] < 0 && domain[1] > 185);

  const zeroDomain = computePnlDomain([rawPoints[0]], { realized: true, unrealized: true, net: true });
  assert.deepEqual(zeroDomain, [-25, 25]);

  const appendedNext = appendPnlPoint(appendedSameSec, {
    ...rawPoints[2],
    timestampMs: rawPoints[2].timestampMs + 5000,
    unrealizedPnlUsd: -30,
    netPnlUsd: 110,
  });
  assert.equal(appendedNext.length, 4);

  const summary = summarizePnlSeries(appendedNext);
  assert.equal(summary.currentRealizedUsd, 140);
  assert.equal(summary.currentUnrealizedUsd, -30);
  assert.equal(summary.highNetUsd, 185);
  assert.equal(summary.minUnrealizedUsd, -30);

  assert.equal(formatSignedUsd(125.5), '+$125.50');
  assert.equal(formatSignedUsd(-42.1), '-$42.10');
});

test('Pair selection helpers enforce exact exchange+marketType sync and strict signal matching', () => {
  const btcPerpBinance = makeValidTicker({
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
  });
  const btcSpotBinance = makeValidTicker({
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'SPOT',
  });
  const pepeSpotOkx = makeValidTicker({
    symbol: 'PEPE/USDT',
    baseAsset: 'PEPE',
    exchange: 'OKX',
    marketType: 'SPOT',
    lastPrice: 0.0000085,
  });
  const pepeSpotCoinbase = makeValidTicker({
    symbol: 'PEPE/USDT',
    baseAsset: 'PEPE',
    exchange: 'Coinbase Advanced',
    marketType: 'SPOT',
    lastPrice: 0.00000851,
  });

  const tickers = dedupeTickersByPair([
    btcPerpBinance,
    btcSpotBinance,
    pepeSpotOkx,
    btcPerpBinance,
    pepeSpotCoinbase,
  ]);
  assert.equal(tickers.length, 4);

  const exactCoinbase = findMatchingTicker(tickers, {
    symbol: 'PEPE/USDT',
    marketType: 'SPOT',
    exchange: 'Coinbase Advanced',
  });
  assert.equal(exactCoinbase?.exchange, 'Coinbase Advanced');

  const serialized = serializePairSelection({
    symbol: 'PEPE/USDT',
    marketType: 'SPOT',
    exchange: 'Coinbase Advanced',
  });
  assert.equal(serialized, 'PEPE/USDT|SPOT|Coinbase Advanced');
  assert.deepEqual(parsePairSelection(serialized), {
    symbol: 'PEPE/USDT',
    marketType: 'SPOT',
    exchange: 'Coinbase Advanced',
  });

  const btcSignal: TradingSignal = {
    id: 'SIG-BTC',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    direction: 'LONG',
    entryRange: [60000, 60100],
    stopLoss: 59000,
    takeProfitLevels: [62000, 63500],
    positionSizeQty: 0.1,
    leverage: 2,
    riskUsd: 100,
    rewardUsd: 350,
    riskReward: 3.5,
    timeHorizon: '1h',
    marketRegime: 'BULL',
    technicalScore: 80,
    quantScore: 78,
    liquidityScore: 95,
    fundamentalScore: 72,
    sentimentScore: 70,
    dataQualityScore: 98,
    riskScore: 90,
    confidenceScore: 82,
    calibratedProbabilityNote: 'Uncalibrated',
    strategyName: 'EMA',
    reasoningSummary: 'Bullish BTC',
    conflictsDetected: [],
    agentVotes: [],
    dataSource: 'LIVE_EXCHANGE',
    timestampUtc: new Date().toISOString(),
    expiresAtUtc: new Date().toISOString(),
    state: 'APPROVED',
    riskCheck: evaluateOrderRisk(
      {
        symbol: 'BTC/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        orderType: 'LIMIT',
        entryPrice: 60000,
        stopLoss: 59000,
        takeProfit: 63500,
        leverage: 2,
        idempotencyKey: 'sig-btc',
        dataStatus: 'LIVE_EXCHANGE',
      },
      DEFAULT_RISK_CONFIG,
      makeBaseContext(),
    ),
  };

  // Strictly match BTC/USDT signal, never leak BTC signal when PEPE is selected
  assert.equal(findMatchingSignal([btcSignal], btcPerpBinance)?.id, 'SIG-BTC');
  assert.equal(findMatchingSignal([btcSignal], btcSpotBinance), null);
  assert.equal(findMatchingSignal([btcSignal], pepeSpotOkx), null);
});

test('Risk Engine enforces maxSingleAssetExposurePct and rejects NaN inputs', () => {
  const existingBtcPos: Position = {
    id: 'POS-EXISTING',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 0.55,
    entryPrice: 60_000,
    markPrice: 60_000,
    stopLoss: 58_000,
    takeProfit: 65_000,
    leverage: 3,
    marginUsd: 11_000,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    liquidationPrice: 40_300,
    fundingPaidUsd: 0,
    strategyName: 'Test',
    mode: 'PAPER',
    openedAtUtc: new Date().toISOString(),
  };

  // Existing BTC notional = $33,000; 35% of $100,000 = $35,000 -> remaining $2,000
  // Auto-sized order gets safely capped to <= $2,000 remaining room
  const capped = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'LIMIT',
      entryPrice: 60_000,
      stopLoss: 58_500,
      takeProfit: 63_000,
      leverage: 2,
      idempotencyKey: 'cap-1',
      dataStatus: 'LIVE_EXCHANGE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext({ openPositions: [existingBtcPos] }),
  );
  assert.equal(capped.approved, true);
  assert.equal(capped.decision, 'REDUCE_POSITION');
  assert.ok(capped.notionalValueUsd <= 2005);

  // Explicit oversized quantity violating maxSingleAssetExposurePct is rejected
  const rejectedCap = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'LIMIT',
      entryPrice: 60_000,
      stopLoss: 58_500,
      takeProfit: 63_000,
      leverage: 2,
      quantity: 0.1, // $6,000 + $33,000 = $39,000 > $35,000
      idempotencyKey: 'cap-2',
      dataStatus: 'LIVE_EXCHANGE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext({ openPositions: [existingBtcPos] }),
  );
  assert.equal(rejectedCap.approved, false);

  // NaN input is rejected deterministically
  const nanRes = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'LIMIT',
      entryPrice: Number.NaN,
      stopLoss: 58_500,
      takeProfit: 63_000,
      leverage: 2,
      idempotencyKey: 'nan-1',
      dataStatus: 'LIVE_EXCHANGE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext(),
  );
  assert.equal(nanRes.approved, false);
});

test('Backtester scales funding & Sharpe by timeframe, credits SHORT positive funding, and preserves micro-cap precision', () => {
  assert.equal(getTimeframeHours('15m'), 0.25);
  assert.equal(getTimeframeHours('1h'), 1);
  assert.equal(getTimeframeHours('4h'), 4);
  assert.equal(getTimeframeHours('1d'), 24);

  // Build candles that trigger a SHORT EMA crossover and hold for >= 1 bar on 1d timeframe
  const now = Date.now();
  const dayMs = 24 * 3600_000;
  const aligned = Math.floor(now / dayMs) * dayMs;
  const dailyCandles: Candle[] = [];
  for (let i = 0; i < 60; i++) {
    const px = i < 35 ? 100 + i * 0.6 : 121 - (i - 35) * 1.4;
    dailyCandles.push({
      timestamp: aligned - (60 - i) * dayMs,
      open: px + 0.1,
      high: px + 0.8,
      low: px - 0.8,
      close: px,
      volume: 10_000,
    });
  }

  const btDaily = runBacktest(
    dailyCandles,
    {
      symbol: 'ETH/USDT',
      timeframe: '1d',
      strategyId: 'EMA_CROSSOVER',
      marketType: 'PERPETUAL',
      initialCapitalUsd: 10_000,
      riskPerTradePct: 0.5,
      leverage: 2,
      feeRateBps: 5,
      slippageBps: 3,
      fundingRatePer8hPct: 0.1, // positive funding -> SHORT receives negative cost (income)
      stopLossAtrMult: 2,
      takeProfitAtrMult: 3,
      monteCarloRuns: 20,
    },
    'Daily Funding Fixture',
  );
  const shortTrades = btDaily.trades.filter((t) => t.side === 'SHORT');
  assert.ok(shortTrades.length >= 1, 'Expected at least 1 SHORT trade on downtrend');
  assert.ok(shortTrades[0].fundingUsd < 0, 'SHORT should receive positive funding (negative funding cost)');

  // Micro-cap PEPE series (~0.0000033) preserves 8+ decimals in backtest trades
  const pepeCandles = makeTestCandles('PEPE/USDT', 0.0000033, 140, 3600_000, now).map((c, idx) => {
    const scale = 0.0000033 / 0.0000033;
    const base = idx < 50 ? 0.0000031 + idx * 0.00000001 : 0.0000036 - (idx - 50) * 0.000000008;
    return {
      ...c,
      open: Number((base * scale).toFixed(10)),
      high: Number((base * 1.01).toFixed(10)),
      low: Number((base * 0.99).toFixed(10)),
      close: Number((base * 1.002).toFixed(10)),
    };
  });
  const pepeBt = runBacktest(
    pepeCandles,
    {
      symbol: 'PEPE/USDT',
      timeframe: '1h',
      strategyId: 'EMA_CROSSOVER',
      marketType: 'SPOT',
      initialCapitalUsd: 10_000,
      riskPerTradePct: 0.5,
      leverage: 1,
      feeRateBps: 5,
      slippageBps: 3,
      fundingRatePer8hPct: 0,
      stopLossAtrMult: 1.5,
      takeProfitAtrMult: 2.5,
      monteCarloRuns: 20,
    },
    'PEPE Micro-cap Fixture',
  );
  if (pepeBt.trades.length > 0) {
    assert.ok(pepeBt.trades[0].entryPrice > 0.000003 && pepeBt.trades[0].entryPrice < 0.000005);
    assert.notEqual(pepeBt.trades[0].entryPrice, 0.000003);
  }
});

test('Position telemetry handles micro-cap (< 1e-8) SL/TP spans and pipeline respects disabled agents & NO_TRADE Step 6', () => {
  const microPos: Position = {
    id: 'POS-MICRO',
    symbol: 'SHIB/USDT',
    exchange: 'OKX',
    marketType: 'SPOT',
    side: 'LONG',
    quantity: 1_000_000_000,
    entryPrice: 0.000000005,
    markPrice: 0.000000006,
    stopLoss: 0.0000000045,
    takeProfit: 0.0000000065,
    leverage: 1,
    marginUsd: 5,
    unrealizedPnlUsd: 1,
    unrealizedPnlPct: 20,
    liquidationPrice: null,
    fundingPaidUsd: 0,
    strategyName: 'Micro',
    mode: 'PAPER',
    openedAtUtc: new Date().toISOString(),
  };
  const tel = computePositionTelemetry(microPos);
  assert.equal(tel.rMultiple, 2);
  assert.ok(tel.markTrackPct > tel.entryTrackPct);

  // Disabling TECHNICAL_ANALYSIS, QUANT_AI & ORDER_BOOK_LIQUIDITY leaves <2 directional votes -> NO_TRADE + Step 6 STANDBY
  const agents = createInitialAgentRegistry().map((a) =>
    a.id === 'TECHNICAL_ANALYSIS' ||
    a.id === 'QUANT_AI' ||
    a.id === 'ORDER_BOOK_LIQUIDITY'
      ? { ...a, enabled: false }
      : a,
  );
  const candles = makeTestCandles('BTC/USDT', 59800, 120);
  const lastClose = candles[candles.length - 1].close;
  const obSnapshot: OrderBookSnapshot = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    timestampUtc: Date.now(),
    bids: [{ price: lastClose * 0.9999, quantity: 5, totalUsd: lastClose * 5 }],
    asks: [{ price: lastClose * 1.0001, quantity: 5, totalUsd: lastClose * 5 }],
    spreadBps: 2,
    imbalanceRatio: 0.25,
    dataStatus: 'LIVE_EXCHANGE',
  };
  const validTk = makeValidTicker({
    lastPrice: lastClose,
    bidPrice: lastClose * 0.9999,
    askPrice: lastClose * 1.0001,
  });

  const sig = runMultiAgentDecisionPipeline({
    ticker: validTk,
    candles,
    orderBook: obSnapshot,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    agents,
  });

  assert.equal(sig.direction, 'NO_TRADE');
  assert.equal(sig.state, 'REJECTED');
  const techVote = sig.agentVotes.find((v) => v.agentId === 'TECHNICAL_ANALYSIS');
  assert.equal(techVote?.stance, 'NEUTRAL');
  const riskTurn = sig.debateRounds?.find((d) => d.speakerId === 'RISK_MANAGEMENT');
  assert.ok(riskTurn?.argument.includes('STANDBY'));

  // Disabling DATA_INTEGRITY prevents trading even if analysis agents are online
  const noIntegrityAgents = createInitialAgentRegistry().map((a) =>
    a.id === 'DATA_INTEGRITY' ? { ...a, enabled: false } : a,
  );
  const noIntegritySig = runMultiAgentDecisionPipeline({
    ticker: validTk,
    candles,
    orderBook: obSnapshot,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    agents: noIntegrityAgents,
  });
  assert.equal(noIntegritySig.direction, 'NO_TRADE');
  assert.equal(noIntegritySig.state, 'REJECTED');
  assert.ok(noIntegritySig.conflictsDetected.some((c) => c.includes('Data Integrity')));
});

test('Adaptive Confluence Alpha v3 scores 5 orthogonal factors, vetoes shocks, and executes causal +1.0R breakeven backtest', async () => {
  const {
    buildConfluenceSeries,
    computeAdaptiveConfluenceLiveSnapshot,
    evaluateAdaptiveConfluenceAtBar,
    STRATEGY_CATALOG,
  } = await import('./adaptiveConfluence.ts');
  const { benchmarkAllStrategies } = await import('./backtester.ts');

  assert.equal(STRATEGY_CATALOG.length, 5);
  assert.equal(STRATEGY_CATALOG[0].id, 'ADAPTIVE_CONFLUENCE_ALPHA');

  // Construct an uptrend with structured healthy pullbacks to EMA21 followed by green bounces (RSI ~48-64)
  const now = Date.UTC(2026, 10, 22, 0, 0, 0);
  const trendPullbackCandles: Candle[] = [];
  let px = 100;
  for (let i = 0; i < 160; i++) {
    const phase = i % 12;
    let delta = 0.0035;
    let vol = 1200;
    if (phase >= 5 && phase <= 8) {
      delta = -0.0045; // 4-bar controlled pullback into EMA21 value zone
      vol = 950;
    } else if (phase === 9 || phase === 10) {
      delta = 0.0095; // institutional reclaim candle with volume spike
      vol = 2200;
    }
    const open = px;
    const close = open * (1 + delta);
    const high = Math.max(open, close) * 1.003;
    const low = Math.min(open, close) * (phase === 9 ? 0.992 : 0.997);
    trendPullbackCandles.push({
      timestamp: now - (160 - i) * 3600_000,
      open: Number(open.toFixed(4)),
      high: Number(high.toFixed(4)),
      low: Number(low.toFixed(4)),
      close: Number(close.toFixed(4)),
      volume: vol,
    });
    px = close;
  }

  const bt = runBacktest(
    trendPullbackCandles,
    {
      symbol: 'ETH/USDT',
      timeframe: '1h',
      strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
      marketType: 'PERPETUAL',
      initialCapitalUsd: 10_000,
      riskPerTradePct: 0.5,
      leverage: 2,
      feeRateBps: 5,
      slippageBps: 2,
      fundingRatePer8hPct: 0.005,
      stopLossAtrMult: 1.5,
      takeProfitAtrMult: 2.5,
      monteCarloRuns: 40,
    },
    'Structured Trend Pullback Fixture',
  );
  assert.ok(bt.totalTrades >= 2, `Expected >=2 confluence trades, got ${bt.totalTrades}`);
  assert.ok(bt.winRatePct >= 50, `Expected high win rate on structured trend, got ${bt.winRatePct}%`);

  // Verify shock veto triggers on extreme 5x ATR spike bar
  const shocked = [...trendPullbackCandles];
  const last = shocked[shocked.length - 1];
  shocked[shocked.length - 1] = {
    ...last,
    high: last.close * 1.18,
    low: last.close * 0.82,
    close: last.close * 1.02,
  };
  const shockSeries = buildConfluenceSeries(shocked);
  const shockSnap = evaluateAdaptiveConfluenceAtBar({
    candles: shocked,
    series: shockSeries,
    index: shocked.length - 1,
    marketType: 'PERPETUAL',
  });
  assert.equal(shockSnap.shockVeto, true);
  assert.equal(shockSnap.direction, 'NO_TRADE');

  // Verify benchmarkAllStrategies compares all 5 strategies and identifies highest win rate
  const bm = benchmarkAllStrategies(
    trendPullbackCandles,
    {
      symbol: 'ETH/USDT',
      timeframe: '1h',
      marketType: 'PERPETUAL',
      initialCapitalUsd: 10_000,
      riskPerTradePct: 0.5,
      leverage: 2,
      feeRateBps: 5,
      slippageBps: 2,
      fundingRatePer8hPct: 0.005,
      stopLossAtrMult: 1.5,
      takeProfitAtrMult: 2.5,
      monteCarloRuns: 40,
    },
    'Structured Trend Pullback Fixture',
  );
  assert.equal(bm.entries.length, 5);
  assert.equal(bm.entries[0].rank, 1);
  assert.equal(bm.entries[4].rank, 5);
  assert.ok(bm.entries.some((e) => e.strategyId === bm.bestWinRateStrategyId && e.isHighestWinRate));

  // Verify Multi-Agent Pipeline attaches quantAlpha telemetry
  const liveSnap = computeAdaptiveConfluenceLiveSnapshot({
    candles: trendPullbackCandles,
    indicators: computeAllIndicators(trendPullbackCandles),
    regime: 'BULL',
    marketType: 'PERPETUAL',
  });
  assert.equal(liveSnap.factors.length, 5);

  const lastClose = trendPullbackCandles[trendPullbackCandles.length - 1].close;
  const sig = runMultiAgentDecisionPipeline({
    ticker: makeValidTicker({
      symbol: 'ETH/USDT',
      lastPrice: lastClose,
      bidPrice: lastClose * 0.9998,
      askPrice: lastClose * 1.0002,
    }),
    candles: trendPullbackCandles,
    orderBook: {
      symbol: 'ETH/USDT',
      exchange: 'Binance',
      timestampUtc: Date.now(),
      bids: [{ price: lastClose * 0.9998, quantity: 50, totalUsd: lastClose * 50 }],
      asks: [{ price: lastClose * 1.0002, quantity: 40, totalUsd: lastClose * 40 }],
      spreadBps: 4,
      imbalanceRatio: 0.22,
      dataStatus: 'LIVE_EXCHANGE',
    },
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    agents: createInitialAgentRegistry(),
  });
  assert.ok(sig.quantAlpha);
  assert.equal(sig.quantAlpha?.strategyId, 'ADAPTIVE_CONFLUENCE_ALPHA');
  assert.equal(sig.quantAlpha?.factors.length, 5);
});

test('Exchange catalog covers 11 top exchanges and AES-256-GCM Vault encrypts, decrypts, and rejects tampered payloads', async () => {
  const { EXCHANGE_SPECS, getExchangeSpec } = await import('./exchangeCatalog.ts');
  const {
    decryptSecretPayload,
    encryptSecretPayload,
    maskApiKey,
  } = await import('../../server/cryptoVault.ts');

  const ids = Object.keys(EXCHANGE_SPECS);
  assert.equal(ids.length, 11);
  for (const id of ['binance', 'bybit', 'okx', 'coinbase', 'kraken', 'bitget', 'kucoin', 'gateio', 'mexc', 'htx', 'deribit']) {
    assert.ok(EXCHANGE_SPECS[id], `Missing spec for ${id}`);
  }
  assert.equal(getExchangeSpec('okx').requiresPassphrase, true);
  assert.equal(getExchangeSpec('kucoin').requiresPassphrase, true);
  assert.equal(getExchangeSpec('bitget').requiresPassphrase, true);
  assert.equal(getExchangeSpec('binance').supportsTestnet, true);
  assert.equal(getExchangeSpec('bybit').supportsTestnet, true);
  assert.equal(getExchangeSpec('deribit').supportsTestnet, true);

  const encrypted = encryptSecretPayload({
    apiKey: 'vmP8kLmN9xQrT2zAbCdE',
    apiSecret: 's3cr3tK3yValueForTesting9988',
    passphrase: 'vault-passphrase-2026',
  });
  assert.ok(!encrypted.includes('s3cr3tK3yValueForTesting9988'));
  assert.ok(!encrypted.includes('vault-passphrase-2026'));

  const decrypted = decryptSecretPayload(encrypted);
  assert.equal(decrypted.apiKey, 'vmP8kLmN9xQrT2zAbCdE');
  assert.equal(decrypted.apiSecret, 's3cr3tK3yValueForTesting9988');
  assert.equal(decrypted.passphrase, 'vault-passphrase-2026');

  // Tamper auth tag / ciphertext must throw
  const parsed = JSON.parse(encrypted) as { v: number; iv: string; tag: string; data: string };
  const flippedTag = (parsed.tag[0] === 'a' ? 'b' : 'a') + parsed.tag.slice(1);
  assert.throws(() => decryptSecretPayload(JSON.stringify({ ...parsed, tag: flippedTag })));

  assert.equal(maskApiKey('vmP8kLmN9xQrT2zAbCdE'), 'vmP8••••bCdE');
  assert.equal(maskApiKey('short'), '••••••••');
});

test('Exchange Auth computes deterministic signatures across exchanges and enforces Zero-Withdrawal policy', async () => {
  const {
    buildCoinbaseAuthHeaders,
    detectWithdrawalPermission,
    signBinanceQuery,
    signBitgetV2,
    signBybitV5,
    signGateIoV4,
    signHtx,
    signKraken,
    signKuCoin,
    signOkxV5,
  } = await import('../../server/exchangeAuth.ts');

  const binanceSig = signBinanceQuery('symbol=LTCBTC&side=BUY&timestamp=1499827319559', 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j');
  assert.equal(binanceSig.length, 64);

  const bybitSig = signBybitV5({
    timestampMs: '1658384314791',
    apiKey: 'XXXXXXXXXX',
    recvWindow: '5000',
    queryOrBody: 'category=option',
    apiSecret: 'secret-key',
  });
  assert.equal(bybitSig.length, 64);

  const okxSig = signOkxV5({
    timestampIso: '2026-11-23T00:00:00.000Z',
    method: 'GET',
    requestPath: '/api/v5/account/config',
    body: '',
    apiSecret: 'okx-secret',
  });
  assert.ok(okxSig.endsWith('=') || okxSig.length >= 43);

  const bitgetSig = signBitgetV2({
    timestampMs: '1700000000000',
    method: 'GET',
    requestPath: '/api/v2/spot/account/info',
    queryString: '',
    body: '',
    apiSecret: 'bitget-secret',
  });
  assert.ok(bitgetSig.length >= 43);

  const kucoinAuth = signKuCoin({
    timestampMs: '1700000000000',
    method: 'GET',
    endpoint: '/api/v1/accounts',
    body: '',
    apiSecret: 'kucoin-secret',
    passphrase: 'my-passphrase',
  });
  assert.ok(kucoinAuth.signature.length >= 43);
  assert.ok(kucoinAuth.signedPassphrase.length >= 43);

  const gateSig = signGateIoV4({
    method: 'GET',
    urlPath: '/api/v4/spot/accounts',
    queryString: '',
    body: '',
    timestampSec: '1700000000',
    apiSecret: 'gate-secret',
  });
  assert.equal(gateSig.length, 128); // SHA-512 hex

  const krakenSig = signKraken({
    urlPath: '/0/private/Balance',
    nonce: '1616492376594',
    postData: 'nonce=1616492376594',
    base64Secret: Buffer.from('kraken-secret-key-test').toString('base64'),
  });
  assert.ok(krakenSig.length > 40);

  const htxSig = signHtx({
    method: 'GET',
    host: 'api.huobi.pro',
    path: '/v1/account/accounts',
    sortedQueryString: 'AccessKeyId=test&SignatureMethod=HmacSHA256&SignatureVersion=2&Timestamp=2026-11-23T00%3A00%3A00',
    apiSecret: 'htx-secret',
  });
  assert.ok(htxSig.length >= 43);

  const cbHeaders = buildCoinbaseAuthHeaders({
    apiKey: 'cb-key-1234',
    apiSecret: 'cb-hmac-secret',
    method: 'GET',
    host: 'api.coinbase.com',
    requestPath: '/api/v3/brokerage/accounts',
  });
  assert.equal(cbHeaders['CB-ACCESS-KEY'], 'cb-key-1234');
  assert.equal(cbHeaders['CB-ACCESS-SIGN']?.length, 64);

  // Zero-Withdrawal detection checks across exchanges
  assert.equal(
    detectWithdrawalPermission('binance', { canWithdraw: true, canTrade: true }).hasWithdrawal,
    true,
  );
  assert.equal(
    detectWithdrawalPermission('binance', { canWithdraw: false, canTrade: true, permissions: ['SPOT', 'FUTURES'] }).hasWithdrawal,
    false,
  );
  assert.equal(
    detectWithdrawalPermission('bybit', { result: { readOnly: 0, permissions: { Wallet: ['Withdraw'], Spot: ['SpotTrade'] } } }).hasWithdrawal,
    true,
  );
  assert.equal(
    detectWithdrawalPermission('okx', { data: [{ perm: 'read_only,trade,withdraw' }] }).hasWithdrawal,
    true,
  );
  assert.equal(
    detectWithdrawalPermission('okx', { data: [{ perm: 'read_only,trade' }] }).hasWithdrawal,
    false,
  );
  assert.equal(
    detectWithdrawalPermission('bitget', { data: { authorities: ['spot_trade', 'withdraw'] } }).hasWithdrawal,
    true,
  );
  assert.equal(
    detectWithdrawalPermission('deribit', { result: { scope: 'account:read wallet:read_write' } }).hasWithdrawal,
    true,
  );
  assert.equal(
    detectWithdrawalPermission('deribit', { result: { scope: 'account:read trade:read_write' } }).hasWithdrawal,
    false,
  );
});

test('Adaptive Alpha v4 enforces 4H HTF alignment, Expectancy (EV), and bounded conviction sizing', async () => {
  const { computeAdaptiveConfluenceLiveSnapshot } = await import('./adaptiveConfluence.ts');
  const now = Date.now();

  // Construct strong bullish 1H pullback + recovery and contrasting bullish/bearish 4H candles
  const bull1h: Candle[] = [];
  let px1h = 100;
  for (let i = 0; i < 120; i++) {
    const phase = i % 10;
    const delta = phase >= 5 && phase <= 7 ? -0.004 : phase === 8 ? 0.011 : 0.003;
    const open = px1h;
    const close = open * (1 + delta);
    bull1h.push({
      timestamp: now - (120 - i) * 3600_000,
      open: Number(open.toFixed(4)),
      high: Number((Math.max(open, close) * 1.003).toFixed(4)),
      low: Number((Math.min(open, close) * 0.996).toFixed(4)),
      close: Number(close.toFixed(4)),
      volume: phase === 8 ? 3000 : 1200,
    });
    px1h = close;
  }

  const bull4h: Candle[] = [];
  let px4h = 85;
  for (let i = 0; i < 65; i++) {
    const open = px4h;
    const close = open * 1.006;
    bull4h.push({
      timestamp: now - (65 - i) * 4 * 3600_000,
      open: Number(open.toFixed(4)),
      high: Number((close * 1.003).toFixed(4)),
      low: Number((open * 0.998).toFixed(4)),
      close: Number(close.toFixed(4)),
      volume: 5000,
    });
    px4h = close;
  }

  const bear4h: Candle[] = [];
  let pxBear = 160;
  for (let i = 0; i < 65; i++) {
    const open = pxBear;
    const close = open * 0.992;
    bear4h.push({
      timestamp: now - (65 - i) * 4 * 3600_000,
      open: Number(open.toFixed(4)),
      high: Number((open * 1.002).toFixed(4)),
      low: Number((close * 0.997).toFixed(4)),
      close: Number(close.toFixed(4)),
      volume: 5000,
    });
    pxBear = close;
  }

  const alignedSnap = computeAdaptiveConfluenceLiveSnapshot({
    candles: bull1h,
    htfCandles: bull4h,
    indicators: computeAllIndicators(bull1h),
    regime: 'BULL',
    marketType: 'PERPETUAL',
  });
  assert.equal(alignedSnap.htfAlignment, 'ALIGNED_BULL');
  assert.ok(typeof alignedSnap.expectedValueR === 'number');

  const counterSnap = computeAdaptiveConfluenceLiveSnapshot({
    candles: bull1h,
    htfCandles: bear4h,
    indicators: computeAllIndicators(bull1h),
    regime: 'BULL',
    marketType: 'PERPETUAL',
  });
  assert.equal(counterSnap.htfAlignment, 'COUNTER_TREND');
  assert.ok(counterSnap.bullScore < alignedSnap.bullScore);

  const lastClose = bull1h[bull1h.length - 1].close;
  const sig = runMultiAgentDecisionPipeline({
    ticker: makeValidTicker({
      symbol: 'ETH/USDT',
      lastPrice: lastClose,
      bidPrice: lastClose * 0.9999,
      askPrice: lastClose * 1.0001,
    }),
    candles: bull1h,
    htfCandles: bull4h,
    orderBook: {
      symbol: 'ETH/USDT',
      exchange: 'Binance',
      timestampUtc: now,
      bids: [{ price: lastClose * 0.9999, quantity: 30, totalUsd: lastClose * 30 }],
      asks: [{ price: lastClose * 1.0001, quantity: 20, totalUsd: lastClose * 20 }],
      spreadBps: 2,
      imbalanceRatio: 0.2,
      dataStatus: 'LIVE_EXCHANGE',
    },
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext({ tradingMode: 'PAPER' }),
    agents: createInitialAgentRegistry(),
  });
  assert.ok(sig.recommendedRiskPct !== undefined);
  assert.ok(sig.recommendedRiskPct <= DEFAULT_RISK_CONFIG.maxRiskPerTradePct);
  assert.ok(typeof sig.expectedValueR === 'number');
});

test('Walk-Forward Optimizer chronologically splits In-Sample / Out-of-Sample and returns valid optimal config', async () => {
  const { optimizeStrategyWalkForward } = await import('./backtester.ts');
  const candles = makeTestCandles('BTC/USDT', 59800, 160);

  const opt = optimizeStrategyWalkForward(
    candles,
    {
      symbol: 'BTC/USDT',
      timeframe: '1h',
      marketType: 'PERPETUAL',
      initialCapitalUsd: 10_000,
      riskPerTradePct: 0.5,
      leverage: 2,
      feeRateBps: 5,
      slippageBps: 3,
      fundingRatePer8hPct: 0.01,
      monteCarloRuns: 40,
    },
    'Walk-Forward Unit Fixture',
  );

  assert.equal(opt.candleCount, 160);
  assert.equal(opt.inSampleBars + opt.outOfSampleBars, 160);
  assert.ok(opt.inSampleBars >= 48);
  assert.ok(opt.outOfSampleBars >= 40);
  assert.equal(opt.candidatesEvaluated, 20);
  assert.equal(opt.topCandidates.length, 6);
  assert.ok(opt.bestStopLossAtrMult > 0);
  assert.ok(opt.bestTakeProfitAtrMult >= opt.bestStopLossAtrMult);
  assert.equal(opt.fullHistoryResult.candleCount, 160);

  const hasHighWinProfitableOos = opt.topCandidates.some(
    (c) => c.outOfSampleTrades > 0 && c.outOfSampleNetProfitUsd > 0 && c.outOfSampleWinRatePct >= 50,
  );
  if (hasHighWinProfitableOos) {
    assert.ok(opt.topCandidates[0].outOfSampleNetProfitUsd > 0);
    assert.ok(opt.topCandidates[0].outOfSampleWinRatePct >= 50);
  }
  const hasAnyProfitableOos = opt.topCandidates.some(
    (c) => c.outOfSampleTrades > 0 && c.outOfSampleNetProfitUsd > 0,
  );
  if (hasAnyProfitableOos) {
    assert.ok(opt.topCandidates[0].outOfSampleNetProfitUsd > 0);
  }
});

test('Full-Market Screener filters stablecoins/toxic spreads, computes Market Breadth, classifies archetypes, and deduplicates by liquidity', async () => {
  const { computeMarketBreadth, preScreenMarketDirectory } = await import('./marketScreener.ts');

  const directory = [
    // Stablecoin pair that MUST be excluded
    {
      symbol: 'USDC/USDT',
      baseAsset: 'USDC',
      quoteAsset: 'USDT',
      exchange: 'Binance' as const,
      exchangeId: 'binance' as const,
      marketType: 'SPOT' as const,
      nativeSymbol: 'USDCUSDT',
      lastPrice: 1.0001,
      bidPrice: 1.0,
      askPrice: 1.0001,
      change24hPct: 0.01,
      volume24hUsd: 850_000_000,
      maxLeverage: 1,
    },
    // Toxic spread > 45 bps that MUST be excluded
    {
      symbol: 'ILLIQ/USDT',
      baseAsset: 'ILLIQ',
      quoteAsset: 'USDT',
      exchange: 'OKX' as const,
      exchangeId: 'okx' as const,
      marketType: 'SPOT' as const,
      nativeSymbol: 'ILLIQ-USDT',
      lastPrice: 1.0,
      bidPrice: 0.99,
      askPrice: 1.0,
      change24hPct: 12.0,
      volume24hUsd: 5_000_000,
      maxLeverage: 1,
    },
    // Low volume below $1M threshold
    {
      symbol: 'MICRO/USDT',
      baseAsset: 'MICRO',
      quoteAsset: 'USDT',
      exchange: 'Bybit' as const,
      exchangeId: 'bybit' as const,
      marketType: 'PERPETUAL' as const,
      nativeSymbol: 'MICROUSDT',
      lastPrice: 0.25,
      bidPrice: 0.2499,
      askPrice: 0.2501,
      change24hPct: 8.5,
      volume24hUsd: 250_000,
      maxLeverage: 10,
    },
    // Strong Momentum Breakout on Binance PERP
    {
      symbol: 'SUI/USDT',
      baseAsset: 'SUI',
      quoteAsset: 'USDT',
      exchange: 'Binance' as const,
      exchangeId: 'binance' as const,
      marketType: 'PERPETUAL' as const,
      nativeSymbol: 'SUIUSDT',
      lastPrice: 3.45,
      bidPrice: 3.4495,
      askPrice: 3.4502,
      change24hPct: 7.4,
      volume24hUsd: 420_000_000,
      maxLeverage: 20,
      high24h: 3.49,
      low24h: 3.15,
      fundingRatePct: 0.008,
    },
    // Duplicate SUI/USDT on Bybit with lower volume (should dedupe keeping Binance)
    {
      symbol: 'SUI/USDT',
      baseAsset: 'SUI',
      quoteAsset: 'USDT',
      exchange: 'Bybit' as const,
      exchangeId: 'bybit' as const,
      marketType: 'PERPETUAL' as const,
      nativeSymbol: 'SUIUSDT',
      lastPrice: 3.45,
      bidPrice: 3.449,
      askPrice: 3.451,
      change24hPct: 7.3,
      volume24hUsd: 90_000_000,
      maxLeverage: 15,
      high24h: 3.49,
      low24h: 3.15,
      fundingRatePct: 0.009,
    },
    // Short Squeeze candidate (deep negative funding while holding steady)
    {
      symbol: 'TAO/USDT',
      baseAsset: 'TAO',
      quoteAsset: 'USDT',
      exchange: 'Bybit' as const,
      exchangeId: 'bybit' as const,
      marketType: 'PERPETUAL' as const,
      nativeSymbol: 'TAOUSDT',
      lastPrice: 412.5,
      bidPrice: 412.4,
      askPrice: 412.6,
      change24hPct: 3.1,
      volume24hUsd: 165_000_000,
      maxLeverage: 15,
      high24h: 420.0,
      low24h: 388.0,
      fundingRatePct: -0.032,
    },
    // Oversold Rebound candidate
    {
      symbol: 'ARB/USDT',
      baseAsset: 'ARB',
      quoteAsset: 'USDT',
      exchange: 'OKX' as const,
      exchangeId: 'okx' as const,
      marketType: 'PERPETUAL' as const,
      nativeSymbol: 'ARB-USDT-SWAP',
      lastPrice: 0.82,
      bidPrice: 0.8198,
      askPrice: 0.8202,
      change24hPct: -6.4,
      volume24hUsd: 110_000_000,
      maxLeverage: 15,
      high24h: 0.90,
      low24h: 0.81,
      fundingRatePct: -0.005,
    },
  ];

  const breadth = computeMarketBreadth(directory);
  assert.equal(breadth.totalScannedPairs, 6); // USDC/USDT excluded from breadth
  assert.equal(breadth.uniqueSymbolsCount, 5);
  assert.equal(breadth.exchangesCovered.length, 3);
  assert.ok(breadth.advancersCount >= 4);
  assert.equal(breadth.declinersCount, 1);

  const screened = preScreenMarketDirectory(directory, {
    minVolumeUsd: 1_000_000,
    strategyFocus: 'HIGH_PROFIT_ALPHA',
    dedupeBySymbol: true,
    limit: 10,
  });

  const symbols = screened.map((s) => s.symbol);
  assert.ok(!symbols.includes('USDC/USDT'));
  assert.ok(!symbols.includes('ILLIQ/USDT'));
  assert.ok(!symbols.includes('MICRO/USDT'));
  assert.equal(screened.filter((s) => s.symbol === 'SUI/USDT').length, 1);
  assert.equal(screened.find((s) => s.symbol === 'SUI/USDT')?.exchange, 'Binance');
  assert.equal(screened.find((s) => s.symbol === 'TAO/USDT')?.archetype, 'SHORT_SQUEEZE');
  assert.equal(screened.find((s) => s.symbol === 'ARB/USDT')?.archetype, 'OVERSOLD_REBOUND');
  const directoryWithTradFi = [
    ...directory,
    {
      symbol: 'TSLA/USDT',
      baseAsset: 'TSLA',
      quoteAsset: 'USDT',
      exchange: 'Binance' as const,
      exchangeId: 'binance' as const,
      marketType: 'PERPETUAL' as const,
      nativeSymbol: 'TSLAUSDT',
      lastPrice: 285,
      bidPrice: 284.95,
      askPrice: 285.05,
      change24hPct: 4.5,
      volume24hUsd: 650_000_000,
      maxLeverage: 20,
      high24h: 292,
      low24h: 274,
      fundingRatePct: 0.005,
    },
  ];

  const cryptoOnly = preScreenMarketDirectory(directoryWithTradFi, {
    minVolumeUsd: 1_000_000,
    assetUniverse: 'CRYPTO',
    dedupeBySymbol: true,
    limit: 10,
  });
  assert.ok(!cryptoOnly.some((s) => s.symbol === 'TSLA/USDT'));

  const withTradFi = preScreenMarketDirectory(directoryWithTradFi, {
    minVolumeUsd: 1_000_000,
    assetUniverse: 'ALL',
    dedupeBySymbol: true,
    limit: 10,
  });
  assert.ok(withTradFi.some((s) => s.symbol === 'TSLA/USDT'));
});

test('Full-Market Deep Ranker prioritizes Risk-Approved + positive EV + 4H aligned setups and dampens 1-trade PF=99 spikes', async () => {
  const { buildDeepVerifiedOpportunity, rankDeepOpportunities } = await import('./marketScreener.ts');

  const baseStage1 = {
    rank: 1,
    symbol: 'SOL/USDT',
    baseAsset: 'SOL',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    exchangeId: 'binance',
    marketType: 'PERPETUAL' as const,
    lastPrice: 150,
    bidPrice: 149.98,
    askPrice: 150.02,
    change24hPct: 5.2,
    volume24hUsd: 500_000_000,
    spreadBps: 2.6,
    volatility24hPct: 6.4,
    rangePositionPct: 78,
    fundingRatePct: 0.008,
    openInterestUsd: 350_000_000,
    maxLeverage: 20,
    archetype: 'MOMENTUM_BREAKOUT' as const,
    preScreenScore: 86,
    liquidityScore: 95,
    deepVerified: false,
    direction: 'LONG' as const,
    signalState: 'PRE_SCREEN' as const,
    confluenceScore: 68,
    htfAlignment: 'NEUTRAL' as const,
    expectedValueR: 0,
    riskReward: 0,
    recommendedRiskPct: 0.5,
    entryPrice: 150,
    stopLoss: 0,
    takeProfit: 0,
    backtestWinRatePct: null,
    backtestProfitFactor: null,
    backtestReturnPct: null,
    backtestTradesCount: 0,
    compositeAlphaScore: 86,
    reasoningSummary: 'Stage 1',
  };

  const mkSig = (overrides: Record<string, unknown>) =>
    ({
      id: 'SIG-1',
      symbol: 'SOL/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      direction: 'LONG',
      entryRange: [150, 150.2],
      stopLoss: 145,
      takeProfitLevels: [156, 160],
      positionSizeQty: 10,
      leverage: 2,
      riskUsd: 500,
      rewardUsd: 1000,
      riskReward: 2.0,
      timeHorizon: '4h - 24h',
      marketRegime: 'BULL',
      technicalScore: 84,
      quantScore: 86,
      liquidityScore: 95,
      fundamentalScore: 75,
      sentimentScore: 78,
      dataQualityScore: 98,
      riskScore: 90,
      confidenceScore: 85,
      calibratedProbabilityNote: 'Uncalibrated',
      strategyName: 'Adaptive Confluence Alpha v4',
      reasoningSummary: '4H aligned breakout',
      conflictsDetected: [],
      agentVotes: [],
      dataSource: 'LIVE_EXCHANGE',
      timestampUtc: new Date().toISOString(),
      expiresAtUtc: new Date(Date.now() + 3600_000).toISOString(),
      state: 'APPROVED',
      htfAlignment: 'ALIGNED_BULL',
      expectedValueR: 0.65,
      recommendedRiskPct: 0.75,
      quantAlpha: {
        strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
        strategyName: 'Adaptive Confluence Alpha v4',
        regimeMode: 'TREND_PULLBACK',
        direction: 'LONG',
        confluenceScore: 86,
        bullScore: 86,
        bearScore: 18,
        passedFactors: 5,
        totalFactors: 5,
        shockVeto: false,
        stopAtrMult: 1.65,
        tpAtrMult: 2.85,
        breakevenTriggerR: 0.65,
        htfAlignment: 'ALIGNED_BULL',
        expectedValueR: 0.65,
        recommendedRiskPct: 0.75,
        factors: [],
      },
      riskCheck: {
        decision: 'APPROVE',
        approved: true,
        reasons: [],
        warnings: [],
        recommendedQuantity: 10,
        notionalValueUsd: 1500,
        requiredMarginUsd: 750,
        estimatedRiskUsd: 50,
        estimatedRiskPct: 0.5,
        riskRewardRatio: 2.0,
        estimatedFeesUsd: 1.5,
        estimatedSlippageUsd: 0.45,
        liquidationPriceEst: 75,
        checkedAtUtc: new Date().toISOString(),
      },
      ...overrides,
    }) as any;

  const approvedWinner = buildDeepVerifiedOpportunity({
    stage1: baseStage1,
    signal: mkSig({}),
    backtest: {
      totalTrades: 6,
      winRatePct: 66.7,
      profitFactor: 2.15,
      totalReturnPct: 2.4,
    } as any,
  });

  const tinySampleSpike = buildDeepVerifiedOpportunity({
    stage1: { ...baseStage1, symbol: 'AVAX/USDT', preScreenScore: 86 },
    signal: mkSig({ symbol: 'AVAX/USDT', expectedValueR: 0.55 }),
    backtest: {
      totalTrades: 1,
      winRatePct: 100,
      profitFactor: 99,
      totalReturnPct: 0.4,
    } as any,
  });

  const rejectedCounter = buildDeepVerifiedOpportunity({
    stage1: { ...baseStage1, symbol: 'DOGE/USDT', preScreenScore: 92 },
    signal: mkSig({
      symbol: 'DOGE/USDT',
      direction: 'SHORT',
      state: 'REJECTED',
      htfAlignment: 'COUNTER_TREND',
      expectedValueR: -0.15,
      confidenceScore: 55,
      quantAlpha: undefined,
      quantScore: 54,
    }),
    backtest: null,
  });

  assert.ok(approvedWinner.compositeAlphaScore > tinySampleSpike.compositeAlphaScore);

  const rankedAll = rankDeepOpportunities([rejectedCounter, tinySampleSpike, approvedWinner], 'ALL');
  assert.equal(rankedAll.length, 3);
  assert.equal(rankedAll[0].symbol, 'SOL/USDT');
  assert.equal(rankedAll[0].rank, 1);
  assert.equal(rankedAll[0].backtestWinRatePct, 66.7);

  const rankedShortOnly = rankDeepOpportunities([rejectedCounter, approvedWinner], 'SHORT');
  assert.equal(rankedShortOnly.length, 1);
  assert.equal(rankedShortOnly[0].symbol, 'DOGE/USDT');
});

test('23. Internationalization (i18n): key parity, locale resolution, localized catalogs & validation', () => {
  assert.equal(resolveLocale('en'), 'en');
  assert.equal(resolveLocale('en-US'), 'en');
  assert.equal(resolveLocale('EN-GB'), 'en');
  assert.equal(resolveLocale('vi'), 'vi');
  assert.equal(resolveLocale('vi-VN'), 'vi');
  assert.equal(resolveLocale(null), 'vi');
  assert.equal(resolveLocale('fr'), 'vi');

  const viKeys = Object.keys(TRANSLATIONS.vi).sort();
  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  assert.deepEqual(enKeys, viKeys, 'English and Vietnamese translation keys must match 1:1');

  for (const key of enKeys as Array<keyof typeof TRANSLATIONS.en>) {
    assert.ok(TRANSLATIONS.en[key].trim().length > 0, `Empty EN string for ${String(key)}`);
    assert.ok(TRANSLATIONS.vi[key].trim().length > 0, `Empty VI string for ${String(key)}`);
  }

  assert.equal(
    translate('en', 'cmd.kpi.totalEquity', { mode: 'PAPER' }),
    'Simulated Equity (PAPER)',
  );
  assert.equal(
    translate('vi', 'cmd.kpi.totalEquity', { mode: 'PAPER' }),
    'Tổng tài sản (PAPER)',
  );

  const enProfile = getCompanyProfile('en');
  assert.ok(enProfile.companyName.length > 0);
  assert.ok(enProfile.executiveThesis.length > 20);
  const enDivisions = getCompanyDivisions('en');
  assert.equal(enDivisions.length, getCompanyDivisions('vi').length);
  const totalAgents = enDivisions.reduce((sum, d) => sum + d.agentCount, 0);
  assert.equal(totalAgents, 19);
  assert.ok(getCompanyCharterRules('en').length >= 4);

  const okxEn = getLocalizedExchangeSpec('okx', 'en');
  assert.equal(okxEn.requiresPassphrase, true);
  assert.ok(okxEn.tierLabel.length > 0);
  assert.ok(okxEn.permissionChecklist.length > 0);

  const enStrategies = getStrategyCatalog('en');
  const viStrategies = getStrategyCatalog('vi');
  assert.equal(enStrategies.length, 5);
  assert.equal(viStrategies.length, 5);
  assert.notEqual(enStrategies[0].description, viStrategies[0].description);

  const invalidSlTp = validatePositionSlTpUpdate(
    { side: 'LONG', entryPrice: 100, markPrice: 105, stopLoss: 95, takeProfit: 120 } as Position,
    110,
    120,
    'en',
  );
  assert.equal(invalidSlTp.valid, false);
  assert.ok(invalidSlTp.reason && invalidSlTp.reason.includes('Stop Loss'));
});

test('24. Quant Intelligence: Hurst regime, TTM Squeeze, Order Flow, Fractional Kelly & Correlation Guard', () => {
  // 1) Persistent uptrend candles should produce higher efficiency ratio & Hurst > 0.50
  const trendCandles: Candle[] = [];
  let px = 100;
  const t0 = Date.UTC(2026, 10, 1, 0, 0, 0);
  for (let i = 0; i < 96; i++) {
    const open = px;
    const close = open * (i % 5 === 0 ? 0.999 : 1.006);
    trendCandles.push({
      timestamp: t0 + i * 3600_000,
      open,
      high: Math.max(open, close) * 1.002,
      low: Math.min(open, close) * 0.998,
      close,
      volume: 10_000 + i * 120,
    });
    px = close;
  }
  const hurstTrend = computeHurstRegime(trendCandles);
  assert.ok(hurstTrend.hurstExponent >= 0.5, `Expected trend Hurst >= 0.5, got ${hurstTrend.hurstExponent}`);
  assert.ok(hurstTrend.efficiencyRatio > 0.45, `Expected high ER, got ${hurstTrend.efficiencyRatio}`);
  assert.equal(hurstTrend.regimeClass, 'TRENDING_PERSISTENT');

  // 2) Microstructure Absorption & FVG detection
  const bookBull: OrderBookSnapshot = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    timestampUtc: Date.now(),
    bids: [{ price: px * 0.999, quantity: 10, totalUsd: px * 10 }],
    asks: [{ price: px * 1.001, quantity: 4, totalUsd: px * 4 }],
    spreadBps: 2,
    imbalanceRatio: 0.42,
    dataStatus: 'LIVE_EXCHANGE',
  };
  const micro = computeMicrostructureIntel(trendCandles, bookBull);
  assert.ok(micro.vwapPrice > 0);
  assert.equal(micro.orderBookImbalancePct, 42);
  assert.equal(micro.orderFlowBias, 'ALIGNED_BULL');

  // 3) Quarter-Kelly sizing strictly respects maxRiskPerTradePct cap & zero on negative edge
  const positiveKelly = computeKellyAllocation({
    winProbability: 0.58,
    riskReward: 2.2,
    volatility24hPct: 3.5,
    riskConfig: DEFAULT_RISK_CONFIG,
    accountEquityUsd: 100_000,
  });
  assert.equal(positiveKelly.positiveEdge, true);
  assert.ok(positiveKelly.fullKellyPct > positiveKelly.quarterKellyPct);
  assert.ok(positiveKelly.volAdjustedRiskPct <= DEFAULT_RISK_CONFIG.maxRiskPerTradePct);
  assert.ok(positiveKelly.volAdjustedRiskPct > 0);

  const negativeKelly = computeKellyAllocation({
    winProbability: 0.25,
    riskReward: 1.1,
    volatility24hPct: 3.5,
    riskConfig: DEFAULT_RISK_CONFIG,
    accountEquityUsd: 100_000,
  });
  assert.equal(negativeKelly.positiveEdge, false);
  assert.equal(negativeKelly.volAdjustedRiskPct, 0);

  // 4) Snapshot integration
  const snap = computeQuantIntelligenceSnapshot({
    candles: trendCandles,
    orderBook: bookBull,
    winProbability: 0.58,
    riskReward: 2.2,
    riskConfig: DEFAULT_RISK_CONFIG,
    accountEquityUsd: 100_000,
  });
  assert.ok(snap.compositeEdgeScore >= 50 && snap.compositeEdgeScore <= 98);

  // 5) Pearson correlation & Portfolio Correlation Guard
  const inverseCandles = trendCandles.map((c, idx) => ({
    ...c,
    open: 200 / (trendCandles[idx].open / 100),
    close: 200 / (trendCandles[idx].close / 100),
    high: 200 / (trendCandles[idx].low / 100),
    low: 200 / (trendCandles[idx].high / 100),
  }));
  const identical = computePearsonReturnCorrelation(trendCandles, trendCandles);
  assert.ok(identical.correlation > 0.99);
  const inverse = computePearsonReturnCorrelation(trendCandles, inverseCandles);
  assert.ok(inverse.correlation < -0.95);

  const corrGuard = computePortfolioCorrelationGuard({
    positions: [
      {
        id: 'P1',
        symbol: 'BTC/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        quantity: 0.1,
        entryPrice: 60000,
        markPrice: 60500,
        stopLoss: 59000,
        takeProfit: 63000,
        leverage: 2,
        marginUsd: 3025,
        unrealizedPnlUsd: 50,
        unrealizedPnlPct: 1.65,
        liquidationPrice: 30500,
        fundingPaidUsd: 0,
        strategyName: 'Test',
        mode: 'PAPER',
        openedAtUtc: new Date().toISOString(),
      },
      {
        id: 'P2',
        symbol: 'ETH/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        quantity: 2,
        entryPrice: 3000,
        markPrice: 3050,
        stopLoss: 2900,
        takeProfit: 3200,
        leverage: 2,
        marginUsd: 3050,
        unrealizedPnlUsd: 100,
        unrealizedPnlPct: 3.28,
        liquidationPrice: 1525,
        fundingPaidUsd: 0,
        strategyName: 'Test',
        mode: 'PAPER',
        openedAtUtc: new Date().toISOString(),
      },
    ],
    candlesBySymbol: {
      'BTC/USDT': trendCandles,
      'ETH/USDT': trendCandles,
    },
  });
  assert.equal(corrGuard.concentrationWarning, 'HIGH');
  assert.equal(corrGuard.pairs[0].riskTier, 'HIGH_CONCENTRATION');
  assert.ok(corrGuard.diversificationScore < 20);
});

test('25. PWA Helpers: platform detection, standalone suppression, and manifest compliance', () => {
  assert.ok(PWA_MANIFEST_META.shortName.length <= 12);
  assert.equal(PWA_MANIFEST_META.startUrl, '/');
  assert.equal(PWA_MANIFEST_META.scope, '/');
  assert.equal(PWA_MANIFEST_META.themeColor, '#070B12');

  const iphoneUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const ipadDesktopUa =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const iosChromeUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1';
  const androidUa =
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const desktopChromeUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const desktopSafariUa =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

  assert.equal(detectPWAPlatform(iphoneUa, 5), 'ios-safari');
  assert.equal(detectPWAPlatform(ipadDesktopUa, 5), 'ios-safari');
  assert.equal(detectPWAPlatform(iosChromeUa, 5), 'ios-browser');
  assert.equal(detectPWAPlatform(androidUa, 5), 'android-chromium');
  assert.equal(detectPWAPlatform(desktopChromeUa, 0), 'desktop-chromium');
  assert.equal(detectPWAPlatform(desktopSafariUa, 0), 'desktop-safari');

  assert.equal(getRecommendedGuideTab('ios-safari'), 'ios');
  assert.equal(getRecommendedGuideTab('ios-browser'), 'ios');
  assert.equal(getRecommendedGuideTab('android-chromium'), 'android');
  assert.equal(getRecommendedGuideTab('desktop-chromium'), 'desktop');

  assert.equal(isRunningStandalone(true, false), true);
  assert.equal(isRunningStandalone(false, true), true);
  assert.equal(isRunningStandalone(false, false), false);

  const installedUi = computePWAUiState({
    isInstalled: true,
    canNativePrompt: true,
    platform: 'android-chromium',
  });
  assert.equal(installedUi.shouldShowInstallEntry, false);

  const nativePromptUi = computePWAUiState({
    isInstalled: false,
    canNativePrompt: true,
    platform: 'desktop-chromium',
  });
  assert.equal(nativePromptUi.shouldShowInstallEntry, true);
  assert.equal(nativePromptUi.primaryAction, 'native-prompt');
  assert.equal(nativePromptUi.recommendedGuideTab, 'desktop');

  const iosGuideUi = computePWAUiState({
    isInstalled: false,
    canNativePrompt: false,
    platform: 'ios-safari',
  });
  assert.equal(iosGuideUi.shouldShowInstallEntry, true);
  assert.equal(iosGuideUi.primaryAction, 'guide-modal');
  assert.equal(iosGuideUi.recommendedGuideTab, 'ios');

  // Display mode detection & WCO/extra standalone support
  assert.equal(detectDisplayMode({ wco: true }), 'window-controls-overlay');
  assert.equal(detectDisplayMode({ standalone: true }), 'standalone');
  assert.equal(detectDisplayMode({ referrer: 'android-app://com.omnisent.twa' }), 'standalone');
  assert.equal(detectDisplayMode({ fullscreen: true }), 'fullscreen');
  assert.equal(detectDisplayMode({ minimalUi: true }), 'minimal-ui');
  assert.equal(detectDisplayMode({}), 'browser');
  assert.equal(isRunningStandalone(false, false, true), true);

  // Mobile smart banner suppression rules
  assert.equal(
    shouldShowMobileInstallBanner({ isInstalled: false, dismissed: false, isEmbeddedIframe: false }),
    true,
  );
  assert.equal(
    shouldShowMobileInstallBanner({ isInstalled: true, dismissed: false, isEmbeddedIframe: false }),
    false,
  );
  assert.equal(
    shouldShowMobileInstallBanner({ isInstalled: false, dismissed: true, isEmbeddedIframe: false }),
    false,
  );
  assert.equal(
    shouldShowMobileInstallBanner({ isInstalled: false, dismissed: false, isEmbeddedIframe: true }),
    false,
  );

  // Manifest payload validation (valid & malformed)
  const validManifestAudit = validateManifestPayload({
    id: '/',
    name: 'OMNISENT AI — Autonomous Trading Intelligence',
    short_name: 'OMNISENT AI',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    icons: [
      { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'Command', url: '/?tab=command' }],
  });
  assert.equal(validManifestAudit.valid, true);
  assert.equal(validManifestAudit.has192, true);
  assert.equal(validManifestAudit.has512, true);
  assert.equal(validManifestAudit.hasMaskable, true);
  assert.equal(validManifestAudit.shortcutCount, 1);
  assert.deepEqual(validManifestAudit.issues, []);

  const badManifestAudit = validateManifestPayload({
    id: '',
    name: '',
    short_name: 'WAY_TOO_LONG_SHORT_NAME',
    start_url: '/home',
    scope: '/app',
    display: 'browser',
    icons: [{ src: '/pwa.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
  });
  assert.equal(badManifestAudit.valid, false);
  assert.ok(badManifestAudit.issues.includes('SHORT_NAME_TOO_LONG'));
  assert.ok(badManifestAudit.issues.includes('INVALID_START_URL'));
  assert.ok(badManifestAudit.issues.includes('COMBINED_ANY_MASKABLE'));
  assert.ok(badManifestAudit.issues.includes('MISSING_192_PNG'));
});

test('26. Autonomous 9-Gate Auto-Execution Engine: clamping, HTF/Hurst/Correlation/Cooldown/Kelly gates', () => {
  const clamped = clampAutoExecutionConfig({
    enabled: true,
    executionMode: 'FULL_AUTO',
    scanIntervalSeconds: 2,
    minRiskReward: 0.5,
    maxTradesPerHour: 99,
    minConfluenceScore: 10,
  });
  assert.equal(clamped.scanIntervalSeconds, 15);
  assert.equal(clamped.minRiskReward, 1.5);
  assert.equal(clamped.maxTradesPerHour, 12);
  assert.equal(clamped.minConfluenceScore, 55);

  const nowMs = Date.UTC(2026, 10, 24, 12, 0, 0);
  const candlesA: Candle[] = Array.from({ length: 40 }, (_, i) => {
    const close = 100 + i * 0.8 + Math.sin(i * 0.4) * 0.4;
    return {
      timestamp: nowMs - (40 - i) * 3_600_000,
      timestampUtc: new Date(nowMs - (40 - i) * 3_600_000).toISOString(),
      open: close - 0.5,
      high: close + 0.7,
      low: close - 0.7,
      close,
      volume: 1500,
    };
  });

  const ticker = makeValidTicker({
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 131.5,
    bidPrice: 131.48,
    askPrice: 131.52,
    volume24hUsd: 80_000_000,
  });

  const baseSignal: TradingSignal = {
    id: 'SIG-AUTO-1',
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    direction: 'LONG',
    state: 'APPROVED',
    entryRange: [131.2, 131.6],
    stopLoss: 127.0,
    takeProfitLevels: [136.0, 142.0],
    positionSizeQty: 10,
    riskUsd: 500,
    rewardUsd: 1165,
    leverage: 2,
    riskReward: 2.33,
    timeHorizon: '4H-12H',
    marketRegime: 'BULL',
    technicalScore: 82,
    quantScore: 86,
    liquidityScore: 88,
    fundamentalScore: 78,
    sentimentScore: 76,
    dataQualityScore: 95,
    riskScore: 84,
    confidenceScore: 84,
    calibratedProbabilityNote: 'Empirical 62% win rate',
    recommendedRiskPct: 0.8,
    expectedValueR: 0.48,
    htfAlignment: 'ALIGNED_BULL',
    strategyName: 'Adaptive Alpha v4',
    reasoningSummary: 'Strong 4H + 1H alignment.',
    conflictsDetected: [],
    agentVotes: [],
    dataSource: 'LIVE_EXCHANGE',
    expiresAtUtc: new Date(nowMs + 3_600_000).toISOString(),
    riskCheck: {
      approved: true,
      decision: 'APPROVE',
      reasons: [],
      warnings: [],
      recommendedQuantity: 10,
      notionalValueUsd: 1315,
      requiredMarginUsd: 657.5,
      estimatedRiskUsd: 500,
      estimatedRiskPct: 0.5,
      riskRewardRatio: 2.33,
      estimatedFeesUsd: 1.5,
      estimatedSlippageUsd: 0.4,
      liquidationPriceEst: 66.0,
      checkedAtUtc: new Date(nowMs).toISOString(),
    },
    timestampUtc: new Date(nowMs).toISOString(),
    quantIntel: {
      hurst: {
        hurstExponent: 0.64,
        efficiencyRatio: 0.52,
        regimeClass: 'TRENDING_PERSISTENT',
        sampleBars: 40,
      },
      microstructure: {
        squeezeState: 'SQUEEZE_FIRING',
        squeezeCompressionRatio: 0.92,
        vwapPrice: 129,
        vwapZScore: 1.1,
        signedVolumeDeltaPct: 18,
        orderBookImbalancePct: 22,
        orderFlowBias: 'ALIGNED_BULL',
        fvgSignal: 'BULLISH_FVG',
        liquiditySweep: 'NONE',
      },
      kelly: {
        winProbabilityUsed: 0.62,
        payoffRatio: 2.33,
        fullKellyPct: 2.2,
        quarterKellyPct: 0.55,
        volAdjustedRiskPct: 0.45,
        recommendedMarginUsd: 600,
        positiveEdge: true,
      },
      compositeEdgeScore: 82,
      computedAtUtc: new Date(nowMs).toISOString(),
    },
  };

  const baseOpp = {
    rank: 1,
    symbol: 'SOL/USDT',
    baseAsset: 'SOL',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    exchangeId: 'binance',
    marketType: 'PERPETUAL' as const,
    lastPrice: 131.5,
    bidPrice: 131.48,
    askPrice: 131.52,
    change24hPct: 4.5,
    volume24hUsd: 80_000_000,
    spreadBps: 3.1,
    volatility24hPct: 4.2,
    rangePositionPct: 72,
    fundingRatePct: 0.01,
    openInterestUsd: 120_000_000,
    maxLeverage: 50,
    archetype: 'MOMENTUM_BREAKOUT' as const,
    preScreenScore: 88,
    liquidityScore: 92,
    deepVerified: true,
    direction: 'LONG' as const,
    signalState: 'APPROVED' as const,
    confluenceScore: 84,
    htfAlignment: 'ALIGNED_BULL' as const,
    expectedValueR: 0.48,
    riskReward: 2.33,
    recommendedRiskPct: 0.8,
    entryPrice: 131.5,
    stopLoss: 127.0,
    takeProfit: 142.0,
    backtestWinRatePct: 62,
    backtestProfitFactor: 1.95,
    backtestReturnPct: 14.2,
    backtestTradesCount: 18,
    compositeAlphaScore: 89,
    reasoningSummary: 'Strong momentum breakout.',
  };

  const portfolioSummary = {
    mode: 'FULL_AUTO' as const,
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 100_000,
    usedMarginUsd: 0,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 0,
    dailyPnlPct: 0,
    weeklyPnlPct: 0,
    peakEquityUsd: 100_000,
    currentDrawdownPct: 0,
    winCount: 0,
    lossCount: 0,
    totalClosedTrades: 0,
    winRatePct: null,
  };

  const cfg = { ...DEFAULT_AUTO_EXECUTION_CONFIG, enabled: true, executionMode: 'FULL_AUTO' as const };

  // 1. Clean pass + Quarter-Kelly cap (0.45% instead of 0.80%)
  const passRes = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: baseOpp,
    ticker,
    signal: baseSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    candlesBySymbol: { 'SOL/USDT': candlesA },
    tradesExecutedLastHour: 0,
    cooldownUntilMs: 0,
    recentIdempotencyKeys: [],
    nowMs,
  });
  assert.equal(passRes.passed, true);
  assert.equal(passRes.effectiveRiskPct, 0.45);
  assert.equal(passRes.gateFailures.length, 0);

  // 2. Blocks EMERGENCY_STOP
  const emStopRes = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'EMERGENCY_STOP',
    opportunity: baseOpp,
    ticker,
    signal: baseSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs,
  });
  assert.equal(emStopRes.passed, false);

  // 3. Blocks COUNTER_TREND 4H
  const counterRes = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: { ...baseOpp, htfAlignment: 'COUNTER_TREND' },
    ticker,
    signal: { ...baseSignal, htfAlignment: 'COUNTER_TREND' },
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs,
  });
  assert.equal(counterRes.passed, false);

  // 4. Blocks high same-side Pearson correlation (|ρ| >= 0.85)
  const corrBlocked = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: baseOpp,
    ticker,
    signal: baseSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [
      {
        id: 'POS-BTC',
        symbol: 'BTC/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        quantity: 0.1,
        entryPrice: 60000,
        markPrice: 60200,
        stopLoss: 59000,
        takeProfit: 63000,
        leverage: 2,
        marginUsd: 3000,
        unrealizedPnlUsd: 20,
        unrealizedPnlPct: 0.6,
        liquidationPrice: 30000,
        fundingPaidUsd: 0,
        strategyName: 'Test',
        mode: 'PAPER',
        openedAtUtc: new Date(nowMs - 600_000).toISOString(),
      },
    ],
    candlesBySymbol: {
      'SOL/USDT': candlesA,
      'BTC/USDT': candlesA,
    },
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs,
  });
  assert.equal(corrBlocked.passed, false);
  assert.ok(corrBlocked.maxSameSideCorrelation >= 0.99);

  // 5. Blocks active cooldown & hourly velocity cap
  const cooldownRes = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: baseOpp,
    ticker,
    signal: baseSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: cfg.maxTradesPerHour,
    cooldownUntilMs: nowMs + 10 * 60_000,
    recentIdempotencyKeys: [],
    nowMs,
  });
  assert.equal(cooldownRes.passed, false);
  assert.ok(cooldownRes.gateFailures.length >= 2);
});

test('27. System Logic Sync: TradingMode <-> AutoExec invariants, Deep Opp entryPrice alignment & Backtest trailing override', async () => {
  // 1) Bidirectional TradingMode <-> AutoExecutionConfig state machine
  const armedFull = syncAutoConfigWithTradingMode('FULL_AUTO', DEFAULT_AUTO_EXECUTION_CONFIG);
  assert.equal(armedFull.enabled, true);
  assert.equal(armedFull.executionMode, 'FULL_AUTO');

  const armedSemi = syncAutoConfigWithTradingMode('SEMI_AUTO', armedFull);
  assert.equal(armedSemi.enabled, true);
  assert.equal(armedSemi.executionMode, 'SEMI_AUTO');

  const pausedByPaper = syncAutoConfigWithTradingMode('PAPER', armedFull);
  assert.equal(pausedByPaper.enabled, false);
  assert.equal(pausedByPaper.executionMode, 'FULL_AUTO');

  const lockedByEmStop = syncAutoConfigWithTradingMode('EMERGENCY_STOP', armedSemi);
  assert.equal(lockedByEmStop.enabled, false);

  assert.equal(resolveTradingModeAfterAutoConfig('PAPER', armedFull), 'FULL_AUTO');
  assert.equal(resolveTradingModeAfterAutoConfig('FULL_AUTO', pausedByPaper), 'PAPER');
  assert.equal(resolveTradingModeAfterAutoConfig('ANALYSIS_ONLY', pausedByPaper), 'ANALYSIS_ONLY');
  assert.equal(resolveTradingModeAfterAutoConfig('EMERGENCY_STOP', armedFull), 'EMERGENCY_STOP');

  // 2) FullMarketOpportunity.entryPrice strictly matches stage1.lastPrice (not entryRange[0])
  const { buildDeepVerifiedOpportunity } = await import('./marketScreener.ts');
  const stage1Price = 64250;
  const opp = buildDeepVerifiedOpportunity({
    stage1: {
      rank: 1,
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      lastPrice: stage1Price,
      bidPrice: 64249,
      askPrice: 64251,
      change24hPct: 3.1,
      volume24hUsd: 950_000_000,
      spreadBps: 0.3,
      volatility24hPct: 3.8,
      rangePositionPct: 75,
      fundingRatePct: 0.01,
      openInterestUsd: 800_000_000,
      maxLeverage: 50,
      archetype: 'MOMENTUM_BREAKOUT',
      preScreenScore: 88,
      liquidityScore: 98,
      deepVerified: false,
      direction: 'LONG',
      signalState: 'PRE_SCREEN',
      confluenceScore: 82,
      htfAlignment: 'ALIGNED_BULL',
      expectedValueR: 0.5,
      riskReward: 2.0,
      recommendedRiskPct: 0.5,
      entryPrice: stage1Price,
      stopLoss: 63250,
      takeProfit: 66250,
      backtestWinRatePct: null,
      backtestProfitFactor: null,
      backtestReturnPct: null,
      backtestTradesCount: 0,
      compositeAlphaScore: 88,
      reasoningSummary: 'Stage 1',
    },
    signal: {
      id: 'SIG-SYNC-1',
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      direction: 'LONG',
      state: 'APPROVED',
      entryRange: [stage1Price * 0.999, stage1Price * 1.001],
      stopLoss: 63250,
      takeProfitLevels: [65650, 66250],
      positionSizeQty: 0.5,
      riskUsd: 500,
      rewardUsd: 1000,
      leverage: 2,
      riskReward: 2.0,
      timeHorizon: '4H-12H',
      marketRegime: 'BULL',
      technicalScore: 82,
      quantScore: 85,
      liquidityScore: 98,
      fundamentalScore: 76,
      sentimentScore: 74,
      dataQualityScore: 99,
      riskScore: 88,
      confidenceScore: 84,
      calibratedProbabilityNote: 'Empirical calibrated',
      htfAlignment: 'ALIGNED_BULL',
      expectedValueR: 0.5,
      recommendedRiskPct: 0.5,
      strategyName: 'Adaptive Confluence Alpha v4',
      reasoningSummary: 'Aligned breakout',
      conflictsDetected: [],
      agentVotes: [],
      dataSource: 'LIVE_EXCHANGE',
      timestampUtc: new Date().toISOString(),
      expiresAtUtc: new Date(Date.now() + 3600_000).toISOString(),
      riskCheck: {
        approved: true,
        decision: 'APPROVE',
        reasons: [],
        warnings: [],
        recommendedQuantity: 0.5,
        notionalValueUsd: 32125,
        requiredMarginUsd: 16062.5,
        estimatedRiskUsd: 500,
        estimatedRiskPct: 0.5,
        riskRewardRatio: 2.0,
        estimatedFeesUsd: 16,
        estimatedSlippageUsd: 9.6,
        liquidationPriceEst: 32500,
        checkedAtUtc: new Date().toISOString(),
      },
    } as any,
    backtest: null,
  });
  assert.equal(opp.entryPrice, stage1Price);

  // 3) Explicit useTrailingProfitLock = false overrides ADAPTIVE_CONFLUENCE_ALPHA default
  const candles = makeTestCandles('BTC/USDT', 60000, 140);
  const noTrail = runBacktest(
    candles,
    {
      symbol: 'BTC/USDT',
      timeframe: '1h',
      strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
      marketType: 'PERPETUAL',
      initialCapitalUsd: 10_000,
      riskPerTradePct: 0.5,
      leverage: 2,
      feeRateBps: 5,
      slippageBps: 3,
      fundingRatePer8hPct: 0.01,
      stopLossAtrMult: 1.5,
      takeProfitAtrMult: 3.0,
      monteCarloRuns: 20,
      useTrailingProfitLock: false,
    },
    'Sync Test Fixture',
  );
  assert.equal(noTrail.trades.some((tr) => tr.exitReason === 'BREAKEVEN_TRAIL'), false);
});

test('28. Continuous Smart Execution: Live 3-Stage Trailing Lifecycle, L2 Consensus Tolerance & 2-Tier Tactical Continuity', () => {
  // 1) Live 3-Stage R-Multiple Profit Protection & Micro-Cap Decimal Safety
  const basePos: Position = {
    id: 'POS-TRAIL-1',
    symbol: 'DOGE/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 10_000,
    entryPrice: 0.2,
    markPrice: 0.2,
    stopLoss: 0.19, // riskDist = 0.01 (5%)
    initialStopLoss: 0.19,
    takeProfit: 0.23, // 3R
    leverage: 2,
    marginUsd: 1000,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    liquidationPrice: 0.102,
    fundingPaidUsd: 0,
    strategyName: 'AutoAlpha',
    mode: 'PAPER',
    openedAtUtc: new Date(Date.now() - 120_000).toISOString(),
  };

  // +0.7R (0.207) -> arms breakeven (+0.18% above entry = 0.20036)
  const stage1 = evaluateLivePositionLifecycle({
    position: basePos,
    markPrice: 0.207,
    canEvaluateTriggers: true,
  });
  assert.equal(stage1.closed, false);
  assert.equal(stage1.trailingStage, 'BREAKEVEN_ARMED');
  assert.ok(stage1.nextStopLoss > basePos.entryPrice);

  // +1.2R (0.212) -> advances SL to +0.55R (0.2055)
  const stage2Pos: Position = { ...basePos, stopLoss: stage1.nextStopLoss };
  const stage2 = evaluateLivePositionLifecycle({
    position: stage2Pos,
    markPrice: 0.212,
    canEvaluateTriggers: true,
  });
  assert.equal(stage2.closed, false);
  assert.equal(stage2.trailingStage, 'STEP_LOCK_055R');
  assert.ok(stage2.nextStopLoss >= 0.205);

  // +1.8R (0.218) -> advances SL to 55% Chandelier lock (~0.2099)
  const stage3Pos: Position = { ...stage2Pos, stopLoss: stage2.nextStopLoss };
  const stage3 = evaluateLivePositionLifecycle({
    position: stage3Pos,
    markPrice: 0.218,
    canEvaluateTriggers: true,
  });
  assert.equal(stage3.closed, false);
  assert.equal(stage3.trailingStage, 'CHANDELIER_55PCT');
  assert.ok(stage3.nextStopLoss > 0.209);

  // Price pulls back to trailed SL -> closes cleanly as TRAILING_PROFIT with net positive PnL
  const closedTrail = evaluateLivePositionLifecycle({
    position: { ...stage3Pos, stopLoss: stage3.nextStopLoss },
    markPrice: stage3.nextStopLoss - 0.0005,
    canEvaluateTriggers: true,
  });
  assert.equal(closedTrail.closed, true);
  assert.equal(closedTrail.closeReason, 'TRAILING_PROFIT');
  assert.ok((closedTrail.realizedNetUsd ?? 0) > 0);

  // 2) Multi-Agent Consensus tolerates mild resting L2 imbalance (-0.18) while vetoing thin/wide spreads
  const nowMs = Date.now();
  const uptrendCandles: Candle[] = Array.from({ length: 140 }, (_, i) => {
    const close = 100 * Math.pow(1.0028, i) + (i % 5 === 2 ? -0.45 : 0.2);
    return {
      timestamp: nowMs - (140 - i) * 3_600_000,
      open: close * 0.997,
      high: close * 1.004,
      low: close * 0.994,
      close,
      volume: 200_000 + i * 500,
    };
  });
  const lastPrice = uptrendCandles[uptrendCandles.length - 1].close;
  const trendTicker = makeValidTicker({
    symbol: 'AVAX/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice,
    bidPrice: lastPrice * 0.9998,
    askPrice: lastPrice * 1.0002,
    change24hPct: 5.2,
    volume24hUsd: 120_000_000,
    spreadBps: 4,
    liquidityScore: 90,
    timestampUtc: nowMs,
  });
  const mildAskWallBook: OrderBookSnapshot = {
    symbol: 'AVAX/USDT',
    exchange: 'Binance',
    bids: [{ price: lastPrice * 0.9998, quantity: 1000, totalUsd: 100_000 }],
    asks: [{ price: lastPrice * 1.0002, quantity: 1450, totalUsd: 145_000 }],
    imbalanceRatio: -0.18,
    spreadBps: 4,
    dataStatus: 'LIVE_EXCHANGE',
    timestampUtc: nowMs,
  };
  const baseAgents = createInitialAgentRegistry(new Date(nowMs).toISOString());
  const consensusSignal = runMultiAgentDecisionPipeline({
    ticker: trendTicker,
    candles: uptrendCandles,
    orderBook: mildAskWallBook,
    agents: baseAgents,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: {
      tradingMode: 'FULL_AUTO',
      accountEquityUsd: 100_000,
      availableBalanceUsd: 100_000,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      currentDrawdownPct: 0,
      openPositions: [],
      recentIdempotencyKeys: [],
    },
  });
  const obVote = consensusSignal.agentVotes.find((v) => v.agentId === 'ORDER_BOOK_LIQUIDITY');
  assert.equal(obVote?.stance, 'NEUTRAL');

  const wideSpreadSignal = runMultiAgentDecisionPipeline({
    ticker: { ...trendTicker, spreadBps: 42, liquidityScore: 32 },
    candles: uptrendCandles,
    orderBook: { ...mildAskWallBook, spreadBps: 42 },
    agents: baseAgents,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: {
      tradingMode: 'FULL_AUTO',
      accountEquityUsd: 100_000,
      availableBalanceUsd: 100_000,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      currentDrawdownPct: 0,
      openPositions: [],
      recentIdempotencyKeys: [],
    },
  });
  assert.equal(wideSpreadSignal.state, 'REJECTED');

  // 3) 2-Tier Tactical Continuity scales risk defensively (0.72x) while enforcing Risk & Safety locks
  const cfg = {
    ...DEFAULT_AUTO_EXECUTION_CONFIG,
    enabled: true,
    executionMode: 'FULL_AUTO' as const,
  };
  const tacticalSignal: TradingSignal = {
    ...consensusSignal,
    direction: 'LONG',
    state: 'APPROVED',
    stopLoss: Number((lastPrice * 0.97).toFixed(4)),
    takeProfitLevels: [Number((lastPrice * 1.035).toFixed(4)), Number((lastPrice * 1.055).toFixed(4))],
    riskReward: 1.83,
    expectedValueR: 0.11,
    htfAlignment: 'NEUTRAL',
    recommendedRiskPct: 0.6,
    quantAlpha: {
      confluenceScore: 63,
      edgeScore: 60,
      regimeWeight: 0.55,
      longScore: 63,
      shortScore: 34,
      factors: [],
      atr14: lastPrice * 0.018,
      stopDistanceAtrMult: 1.6,
      targetDistanceAtrMult: 3.0,
      recommendedLeverage: 2,
    } as any,
    quantIntel: {
      hurst: {
        hurstExponent: 0.49,
        efficiencyRatio: 0.34,
        regimeClass: 'RANDOM_WALK_NOISE',
        sampleBars: 40,
      },
      microstructure: {
        squeezeState: 'NORMAL',
        squeezeCompressionRatio: 0.5,
        vwapPrice: lastPrice * 0.995,
        vwapZScore: 0.4,
        signedVolumeDeltaPct: 8,
        orderBookImbalancePct: -12,
        orderFlowBias: 'NEUTRAL',
        fvgSignal: 'NONE',
        liquiditySweep: 'NONE',
      },
      kelly: {
        winProbabilityUsed: 0.5,
        payoffRatio: 1.83,
        fullKellyPct: 1.8,
        quarterKellyPct: 0.45,
        volAdjustedRiskPct: 0.5,
        recommendedMarginUsd: 800,
        positiveEdge: true,
      },
      compositeEdgeScore: 58,
      computedAtUtc: new Date(nowMs).toISOString(),
    },
  };
  const tacticalOpp = {
    rank: 1,
    symbol: 'AVAX/USDT',
    baseAsset: 'AVAX',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    exchangeId: 'binance',
    marketType: 'PERPETUAL' as const,
    lastPrice,
    bidPrice: lastPrice * 0.9998,
    askPrice: lastPrice * 1.0002,
    change24hPct: 5.2,
    volume24hUsd: 120_000_000,
    spreadBps: 4,
    volatility24hPct: 4.1,
    rangePositionPct: 68,
    fundingRatePct: 0.01,
    openInterestUsd: 85_000_000,
    maxLeverage: 50,
    archetype: 'MOMENTUM_BREAKOUT' as const,
    preScreenScore: 76,
    liquidityScore: 90,
    deepVerified: true,
    direction: 'LONG' as const,
    signalState: 'APPROVED' as const,
    confluenceScore: 63,
    htfAlignment: 'NEUTRAL' as const,
    expectedValueR: 0.11,
    riskReward: 1.83,
    recommendedRiskPct: 0.6,
    entryPrice: lastPrice,
    stopLoss: tacticalSignal.stopLoss,
    takeProfit: tacticalSignal.takeProfitLevels[1],
    backtestWinRatePct: null,
    backtestProfitFactor: null,
    backtestReturnPct: null,
    backtestTradesCount: 0,
    compositeAlphaScore: 74,
    reasoningSummary: 'Tactical continuation setup',
  };
  const portfolioSummary = {
    mode: 'FULL_AUTO' as const,
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 100_000,
    usedMarginUsd: 0,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 0,
    dailyPnlPct: 0,
    weeklyPnlPct: 0,
    peakEquityUsd: 100_000,
    currentDrawdownPct: 0,
    winCount: 0,
    lossCount: 0,
    totalClosedTrades: 0,
    winRatePct: null,
  };

  // Fails strict Core 9-Gate (confluence 63 < 72, EV 0.11 < 0.18)
  const coreCheck = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: tacticalOpp,
    ticker: trendTicker,
    signal: tacticalSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    allowTacticalFallback: false,
    nowMs,
  });
  assert.equal(coreCheck.passed, false);
  assert.equal(coreCheck.executionTier, 'CORE_9_GATE');

  // Passes Tactical Continuity with 0.72x scaled risk (0.5 * 0.72 = 0.36%)
  const tacticalCheck = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: tacticalOpp,
    ticker: trendTicker,
    signal: tacticalSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    allowTacticalFallback: true,
    nowMs,
  });
  assert.equal(tacticalCheck.passed, true);
  assert.equal(tacticalCheck.executionTier, 'TACTICAL_CONTINUITY');
  assert.equal(tacticalCheck.effectiveRiskPct, 0.36);

  // Even Tactical Continuity must NEVER bypass EMERGENCY_STOP or RiskConfig minRiskReward
  const emergencyTactical = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'EMERGENCY_STOP',
    opportunity: tacticalOpp,
    ticker: trendTicker,
    signal: tacticalSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    allowTacticalFallback: true,
    nowMs,
  });
  assert.equal(emergencyTactical.passed, false);
});

test('End-to-End A-Z Logic Sync: blocks self-hedge, blocks duplicate open pairs, syncs RiskConfig<->AutoConfig, and resolves signal freshness/dedupe', () => {
  const nowMs = Date.now();
  const openLongBtc: Position = {
    id: 'POS-BTC-1',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 0.1,
    entryPrice: 60_000,
    markPrice: 60_200,
    stopLoss: 58_500,
    initialStopLoss: 58_500,
    takeProfit: 63_000,
    leverage: 2,
    marginUsd: 3_000,
    unrealizedPnlUsd: 20,
    unrealizedPnlPct: 0.67,
    liquidationPrice: 30_300,
    fundingPaidUsd: 0,
    strategyName: 'AutoAlpha',
    mode: 'PAPER',
    openedAtUtc: new Date(nowMs - 60_000).toISOString(),
  };

  // 1) Risk Engine must reject opposite-side self-hedge on the same (symbol, marketType)
  const selfHedgeRisk = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'SHORT',
      orderType: 'MARKET',
      entryPrice: 60_200,
      stopLoss: 61_200,
      takeProfit: 58_000,
      leverage: 2,
      idempotencyKey: 'self-hedge-1',
      dataStatus: 'LIVE_EXCHANGE',
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext({ openPositions: [openLongBtc] }),
  );
  assert.equal(selfHedgeRisk.approved, false);
  assert.ok(selfHedgeRisk.reasons.some((r) => r.includes('đối nghịch')));

  // 2) syncAutoConfigWithRiskConfig clamps auto slots & target active & minRiskReward to RiskConfig
  const tightRisk = {
    ...DEFAULT_RISK_CONFIG,
    maxOpenPositions: 2,
    minRiskReward: 2.2,
  };
  const syncedAuto = syncAutoConfigWithRiskConfig(
    {
      ...DEFAULT_AUTO_EXECUTION_CONFIG,
      maxSimultaneousAutoPositions: 5,
      targetActivePositions: 4,
      minRiskReward: 1.6,
    },
    tightRisk,
  );
  assert.equal(syncedAuto.maxSimultaneousAutoPositions, 2);
  assert.equal(syncedAuto.targetActivePositions, 2);
  assert.equal(syncedAuto.minRiskReward, 2.2);

  // 3) Auto-Execution blocks duplicate same-pair (same side or opposing side) AND expired signals
  const btcTicker = makeValidTicker({
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 60_200,
    bidPrice: 60_190,
    askPrice: 60_210,
    volume24hUsd: 800_000_000,
    spreadBps: 3,
    liquidityScore: 95,
    timestampUtc: nowMs,
  });
  const baseCandles = makeTestCandles('BTC/USDT', 59_500, 120, 3600_000, nowMs);
  const agents = createInitialAgentRegistry(new Date(nowMs).toISOString());
  const rawSig = runMultiAgentDecisionPipeline({
    ticker: btcTicker,
    candles: baseCandles,
    orderBook: {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      bids: [{ price: 60_190, quantity: 5, totalUsd: 300_950 }],
      asks: [{ price: 60_210, quantity: 5, totalUsd: 301_050 }],
      imbalanceRatio: 0.1,
      spreadBps: 3,
      dataStatus: 'LIVE_EXCHANGE',
      timestampUtc: nowMs,
    },
    agents,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
  });
  const freshApprovedSig: TradingSignal = {
    ...rawSig,
    id: 'SIG-FRESH-NEW',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    direction: 'LONG',
    state: 'APPROVED',
    stopLoss: 58_800,
    takeProfitLevels: [62_400, 63_600],
    riskReward: 2.43,
    expectedValueR: 0.42,
    htfAlignment: 'ALIGNED_BULL',
    timestampUtc: new Date(nowMs - 5_000).toISOString(),
    expiresAtUtc: new Date(nowMs + 900_000).toISOString(),
    quantAlpha: {
      ...(rawSig.quantAlpha ?? ({} as any)),
      confluenceScore: 84,
      edgeScore: 80,
      regimeWeight: 0.7,
    },
    quantIntel: rawSig.quantIntel
      ? {
          ...rawSig.quantIntel,
          hurst: { ...rawSig.quantIntel.hurst, regimeClass: 'TRENDING_PERSISTENT', hurstExponent: 0.62 },
          kelly: { ...rawSig.quantIntel.kelly, winProbabilityUsed: 0.62, volAdjustedRiskPct: 0.25 },
        }
      : undefined,
  };
  const baseOpp = {
    rank: 1,
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    exchangeId: 'binance',
    marketType: 'PERPETUAL' as const,
    lastPrice: 60_200,
    bidPrice: 60_190,
    askPrice: 60_210,
    change24hPct: 2.5,
    volume24hUsd: 800_000_000,
    spreadBps: 3,
    volatility24hPct: 2.2,
    rangePositionPct: 60,
    fundingRatePct: 0.01,
    openInterestUsd: 900_000_000,
    maxLeverage: 50,
    archetype: 'MOMENTUM_BREAKOUT' as const,
    preScreenScore: 88,
    liquidityScore: 95,
    deepVerified: true,
    direction: 'LONG' as const,
    signalState: 'APPROVED' as const,
    confluenceScore: 84,
    htfAlignment: 'ALIGNED_BULL' as const,
    expectedValueR: 0.42,
    riskReward: 2.43,
    recommendedRiskPct: 0.25,
    entryPrice: 60_200,
    stopLoss: 58_800,
    takeProfit: 63_600,
    backtestWinRatePct: 60,
    backtestProfitFactor: 1.9,
    backtestReturnPct: 14,
    backtestTradesCount: 18,
    compositeAlphaScore: 1095,
    reasoningSummary: 'Sync guard test',
  };
  const basePortfolio = {
    mode: 'FULL_AUTO' as const,
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 100_000,
    usedMarginUsd: 0,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 0,
    dailyPnlPct: 0,
    weeklyPnlPct: 0,
    peakEquityUsd: 100_000,
    currentDrawdownPct: 0,
    winCount: 0,
    lossCount: 0,
    totalClosedTrades: 0,
    winRatePct: null,
  };

  const duplicatePairGate = evaluateAutoExecutionCandidate({
    config: DEFAULT_AUTO_EXECUTION_CONFIG,
    tradingMode: 'FULL_AUTO',
    opportunity: baseOpp,
    ticker: btcTicker,
    signal: freshApprovedSig,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: basePortfolio,
    openPositions: [openLongBtc],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs,
  });
  assert.equal(duplicatePairGate.passed, false);
  assert.ok(duplicatePairGate.gateFailures.some((f) => f.includes('trùng lặp')));

  const expiredSig: TradingSignal = {
    ...freshApprovedSig,
    id: 'SIG-EXPIRED-OLD',
    timestampUtc: new Date(nowMs - 1_200_000).toISOString(),
    expiresAtUtc: new Date(nowMs - 60_000).toISOString(),
  };
  const expiredGate = evaluateAutoExecutionCandidate({
    config: DEFAULT_AUTO_EXECUTION_CONFIG,
    tradingMode: 'FULL_AUTO',
    opportunity: baseOpp,
    ticker: btcTicker,
    signal: expiredSig,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: basePortfolio,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs,
  });
  assert.equal(expiredGate.passed, false);
  assert.ok(expiredGate.gateFailures.some((f) => f.includes('hết hạn')));

  // 4) dedupeSignalsByPair + findMatchingSignal pick freshest signal per (symbol, marketType, exchange)
  assert.equal(isSignalFresh(freshApprovedSig, nowMs), true);
  assert.equal(isSignalFresh(expiredSig, nowMs), false);
  const deduped = dedupeSignalsByPair([expiredSig, freshApprovedSig]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, 'SIG-FRESH-NEW');
  const matched = findMatchingSignal(
    [expiredSig, freshApprovedSig],
    { symbol: 'BTC/USDT', marketType: 'PERPETUAL', exchange: 'Binance' },
    nowMs,
  );
  assert.equal(matched?.id, 'SIG-FRESH-NEW');
});

test('Liquidation Cluster Radar estimates crowd leverage pools, optimizes Zero-Stop-Hunt SL/TP, and preserves micro-cap precision', () => {
  const nowMs = Date.now();
  const candles = makeTestCandles('BTC/USDT', 60_000, 90, 3600_000, nowMs);
  const ticker = makeValidTicker({
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 60_000,
    bidPrice: 59_990,
    askPrice: 60_010,
    volume24hUsd: 900_000_000,
    openInterestUsd: 1_200_000_000,
    fundingRatePct: 0.052, // crowded longs
    spreadBps: 3,
    liquidityScore: 95,
    timestampUtc: nowMs,
  });
  const book = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    bids: [
      { price: 59_500, quantity: 12, totalUsd: 714_000 },
      { price: 58_600, quantity: 28, totalUsd: 1_640_800 },
    ],
    asks: [
      { price: 60_500, quantity: 10, totalUsd: 605_000 },
      { price: 62_350, quantity: 35, totalUsd: 2_182_250 },
    ],
    imbalanceRatio: 0.08,
    spreadBps: 3.3,
    dataStatus: 'LIVE_EXCHANGE' as const,
    timestampUtc: nowMs,
  };

  const radar = computeLiquidationRadar({
    candles,
    orderBook: book,
    ticker,
    atr14: 750,
    riskConfig: DEFAULT_RISK_CONFIG,
  });

  assert.equal(radar.fundingCrowdBias, 'CROWDED_LONGS');
  assert.ok(radar.clusters.length >= 8);
  assert.ok(radar.nearestLongLiqPrice !== null && radar.nearestLongLiqPrice < 60_000);
  assert.ok(radar.nearestShortLiqPrice !== null && radar.nearestShortLiqPrice > 60_000);
  assert.equal(radar.strongestShortWallPrice, 62_350);

  // Crowded longs must weight 50X LONG_LIQ pool higher than 50X SHORT_LIQ pool
  const long50 = radar.clusters.find((c) => c.id === 'LIQ-LONG-50X');
  const short50 = radar.clusters.find((c) => c.id === 'LIQ-SHORT-50X');
  assert.ok(long50 && short50 && long50.estimatedUsdM > short50.estimatedUsdM);

  // Recommend SL/TP invariants for LONG & SHORT
  assert.ok(radar.recommendedLongSl < radar.markPrice && radar.recommendedLongTp > radar.markPrice);
  assert.ok(radar.recommendedShortTp < radar.markPrice && radar.recommendedShortSl > radar.markPrice);
  const recLongRr =
    (radar.recommendedLongTp - radar.markPrice) / (radar.markPrice - radar.recommendedLongSl);
  const recShortRr =
    (radar.markPrice - radar.recommendedShortTp) / (radar.recommendedShortSl - radar.markPrice);
  assert.ok(recLongRr >= DEFAULT_RISK_CONFIG.minRiskReward - 0.01);
  assert.ok(recShortRr >= DEFAULT_RISK_CONFIG.minRiskReward - 0.01);

  // Placing an initial LONG SL right inside the 50X liquidation cluster forces Zero-Stop-Hunt shift lower
  assert.ok(long50);
  const optimizedLong = optimizeSlTpWithLiquidationRadar({
    side: 'LONG',
    entryPrice: 60_000,
    stopLoss: long50.priceLevel,
    takeProfit: 62_550, // right above the 62,350 OB ask wall -> should front-run or clear safely
    atr14: 750,
    minRiskReward: DEFAULT_RISK_CONFIG.minRiskReward,
    radar,
  });
  assert.equal(optimizedLong.slAdjusted, true);
  assert.ok(optimizedLong.stopLoss < long50.bandLow);
  assert.ok(
    (optimizedLong.takeProfit - 60_000) / (60_000 - optimizedLong.stopLoss) >=
      DEFAULT_RISK_CONFIG.minRiskReward,
  );

  // Micro-cap PEPE/USDT precision preserved through pipeline + embedded quantIntel.liquidationRadar
  const pepeCandles = makeTestCandles('PEPE/USDT', 0.0000084, 90, 3600_000, nowMs);
  const pepeTicker = makeValidTicker({
    symbol: 'PEPE/USDT',
    exchange: 'OKX',
    marketType: 'SPOT',
    lastPrice: 0.00000842,
    bidPrice: 0.00000841,
    askPrice: 0.00000843,
    volume24hUsd: 240_000_000,
    fundingRatePct: null,
    spreadBps: 4.5,
    liquidityScore: 90,
    timestampUtc: nowMs,
  });
  const pepeSignal = runMultiAgentDecisionPipeline({
    ticker: pepeTicker,
    candles: pepeCandles,
    orderBook: {
      symbol: 'PEPE/USDT',
      exchange: 'OKX',
      bids: [{ price: 0.00000838, quantity: 8_000_000_000, totalUsd: 67_040 }],
      asks: [{ price: 0.00000848, quantity: 7_500_000_000, totalUsd: 63_600 }],
      imbalanceRatio: 0.05,
      spreadBps: 4.5,
      dataStatus: 'LIVE_EXCHANGE',
      timestampUtc: nowMs,
    },
    agents: createInitialAgentRegistry(new Date(nowMs).toISOString()),
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
  });
  assert.ok(pepeSignal.quantIntel?.liquidationRadar);
  assert.ok(pepeSignal.quantIntel.liquidationRadar.recommendedLongSl > 0);
  assert.ok(
    pepeSignal.quantIntel.liquidationRadar.recommendedLongSl <
      pepeSignal.quantIntel.liquidationRadar.markPrice,
  );
  assert.ok(
    pepeSignal.quantIntel.liquidationRadar.recommendedLongTp >
      pepeSignal.quantIntel.liquidationRadar.markPrice,
  );
});

test('Real-time Price Feed Guard validates ticks, classifies freshness, stitches live candles, and computes cross-venue basis', () => {
  const nowMs = Date.UTC(2026, 10, 25, 8, 30, 0);

  // 1) Tick validation: valid tick, crossed book, toxic spread, outlier flash spike
  const okTick = validateLiveQuoteTick({
    lastPrice: 95_000,
    bidPrice: 94_995,
    askPrice: 95_005,
    prevPrice: 94_950,
    prevTimestampMs: nowMs - 800,
    timestampMs: nowMs,
  });
  assert.equal(okTick.valid, true);
  assert.ok(okTick.spreadBps > 0 && okTick.spreadBps < 2);

  const crossedTick = validateLiveQuoteTick({
    lastPrice: 95_000,
    bidPrice: 95_100,
    askPrice: 94_900,
    timestampMs: nowMs,
  });
  assert.equal(crossedTick.valid, false);
  assert.equal(crossedTick.reason, 'CROSSED_BOOK');

  const toxicTick = validateLiveQuoteTick({
    lastPrice: 95_000,
    bidPrice: 91_000,
    askPrice: 99_000,
    timestampMs: nowMs,
  });
  assert.equal(toxicTick.valid, false);
  assert.equal(toxicTick.reason, 'TOXIC_SPREAD');

  const spikeTick = validateLiveQuoteTick({
    lastPrice: 112_000, // +17.9% in 1s -> outlier glitch rejected
    bidPrice: 111_990,
    askPrice: 112_010,
    prevPrice: 95_000,
    prevTimestampMs: nowMs - 1000,
    timestampMs: nowMs,
  });
  assert.equal(spikeTick.valid, false);
  assert.equal(spikeTick.reason, 'OUTLIER_SPIKE');

  // 2) Feed freshness classification tiers
  assert.equal(classifyFeedFreshness(nowMs - 900, nowMs).tier, 'REALTIME');
  assert.equal(classifyFeedFreshness(nowMs - 5_000, nowMs).tier, 'LIVE');
  assert.equal(classifyFeedFreshness(nowMs - 18_000, nowMs).tier, 'AGING');
  assert.equal(classifyFeedFreshness(nowMs - 45_000, nowMs).tier, 'STALE');
  assert.equal(classifyFeedFreshness(0, nowMs).tier, 'UNAVAILABLE');

  // 3) Live candle tip stitching (in-bucket high/low/close update & new-bucket bar roll without mutating original)
  const bucket0 = Math.floor(nowMs / 3600_000) * 3600_000;
  const baseCandles: Candle[] = [
    { timestamp: bucket0 - 3600_000, open: 94_000, high: 94_500, low: 93_800, close: 94_200, volume: 120 },
    { timestamp: bucket0, open: 94_200, high: 94_900, low: 94_100, close: 94_800, volume: 85 },
  ];
  const sameBucket = mergeLiveTickIntoCandles(baseCandles, 95_120, bucket0 + 600_000, '1h');
  assert.equal(sameBucket.length, 2);
  assert.equal(sameBucket[1].close, 95_120);
  assert.equal(sameBucket[1].high, 95_120);
  assert.equal(baseCandles[1].close, 94_800); // input untouched

  const nextBucket = mergeLiveTickIntoCandles(baseCandles, 95_400, bucket0 + 3600_000 + 5000, '1h');
  assert.equal(nextBucket.length, 2);
  assert.equal(nextBucket[1].timestamp, bucket0 + 3600_000);
  assert.equal(nextBucket[1].open, 94_800);
  assert.equal(nextBucket[1].close, 95_400);

  // 4) Cross-venue basis divergence & overall feed health metrics
  const btcPerp = makeValidTicker({
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 95_095,
    sourceLabel: 'Binance FAPI WS',
    latencyMs: 38,
    timestampUtc: nowMs - 600,
  });
  const btcSpot = makeValidTicker({
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'SPOT',
    lastPrice: 95_000,
    sourceLabel: 'Binance Spot WS',
    latencyMs: 44,
    timestampUtc: nowMs - 800,
  });
  const ethPerp = makeValidTicker({
    symbol: 'ETH/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 3_400,
    sourceLabel: 'Binance FAPI REST',
    latencyMs: 140,
    timestampUtc: nowMs - 4_000,
  });

  const basis = computeCrossVenueBasisBps([btcPerp, btcSpot, ethPerp], btcPerp);
  assert.equal(basis.peerCount, 1);
  assert.equal(basis.medianRefPrice, 95_000);
  assert.equal(basis.basisBps, 10);

  const health = computeFeedHealthMetrics([btcPerp, btcSpot, ethPerp], nowMs);
  assert.equal(health.liveCount, 3);
  assert.equal(health.realtimeWsCount, 2);
  assert.equal(health.medianLatencyMs, 44);
  assert.equal(health.freshness, 'REALTIME');
});

test('safeDisposeWebSocket absorbs CONNECTING termination errors without unhandled EventEmitter crash', async () => {
  const net = await import('node:net');
  const { default: WsClient } = await import('ws');
  const { safeDisposeWebSocket } = await import('../../server/marketFeed.ts');

  // Create a local TCP server that holds connection pending handshake so WebSocket stays in CONNECTING state
  const tcpServer = net.createServer(() => {});
  await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', resolve));
  const address = tcpServer.address();
  assert.ok(address && typeof address === 'object');

  const ws = new WsClient(`ws://127.0.0.1:${address.port}/stream`);
  assert.equal(ws.readyState, WsClient.CONNECTING);

  safeDisposeWebSocket(ws);

  await new Promise((r) => setTimeout(r, 80));
  await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
});

test('cryptoVault fails closed in strict production without persistent VAULT_ENCRYPTION_KEY', async () => {
  const {
    encryptSecretPayload,
    decryptSecretPayload,
    isPersistentVaultKeyConfigured,
  } = await import('../../server/cryptoVault.ts');

  const prodEnvMissing = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;
  assert.equal(isPersistentVaultKeyConfigured(prodEnvMissing), false);
  assert.throws(
    () =>
      encryptSecretPayload(
        { apiKey: 'prod-key-123456', apiSecret: 'prod-secret-123456' },
        prodEnvMissing,
      ),
    /VAULT_ENCRYPTION_KEY/,
  );

  const prodEnvValid = {
    NODE_ENV: 'production',
    VAULT_ENCRYPTION_KEY: 'super-strong-production-vault-key-32bytes',
  } as NodeJS.ProcessEnv;
  assert.equal(isPersistentVaultKeyConfigured(prodEnvValid), true);
  const cipherJson = encryptSecretPayload(
    { apiKey: 'prod-key-123456', apiSecret: 'prod-secret-123456', passphrase: 'pass' },
    prodEnvValid,
  );
  const decoded = decryptSecretPayload(cipherJson, prodEnvValid);
  assert.equal(decoded.apiKey, 'prod-key-123456');
  assert.equal(decoded.apiSecret, 'prod-secret-123456');
  assert.equal(decoded.passphrase, 'pass');
});

test('exchangeAuth enforces monotonic Kraken nonces, expanded withdrawal detection, and secret redaction', async () => {
  const {
    generateMonotonicNonce,
    signKraken,
    detectWithdrawalPermission,
    sanitizeExchangeErrorText,
  } = await import('../../server/exchangeAuth.ts');

  const n1 = BigInt(generateMonotonicNonce());
  const n2 = BigInt(generateMonotonicNonce());
  const n3 = BigInt(generateMonotonicNonce());
  assert.ok(n2 > n1 && n3 > n2);

  assert.throws(
    () =>
      signKraken({
        urlPath: '/0/private/Balance',
        nonce: String(n3),
        postData: `nonce=${n3}`,
        base64Secret: 'not valid base64 !!!',
      }),
    /Base64/,
  );

  assert.equal(
    detectWithdrawalPermission('kucoin', { data: [{ permission: 'General,Trade,Withdraw' }] }).hasWithdrawal,
    true,
  );
  assert.equal(
    detectWithdrawalPermission('kucoin', { data: [{ permission: 'General,Trade' }] }).hasWithdrawal,
    false,
  );
  assert.equal(
    detectWithdrawalPermission('coinbase', { scopes: ['wallet:accounts:read', 'wallet:transactions:send'] }).hasWithdrawal,
    true,
  );
  assert.equal(
    detectWithdrawalPermission('gateio', { permissions: 'spot_trade,withdraw' }).hasWithdrawal,
    true,
  );

  const cleaned = sanitizeExchangeErrorText(
    'Failed GET https://www.deribit.com/api/v2/public/auth?client_id=abc&client_secret=topsecret123&signature=sigval',
  );
  assert.ok(!cleaned.includes('topsecret123'));
  assert.ok(!cleaned.includes('sigval'));
  assert.ok(cleaned.includes('[REDACTED]'));
});

test('geminiService validates synthesis JSON fences and recommendedAction allowlist', async () => {
  const { parseValidatedSynthesisJson } = await import('../../server/geminiService.ts');

  const fenced = parseValidatedSynthesisJson(
    '```json\n{"executiveThesis":"Strong bullish HTF alignment.","regimeAssessment":"Trending H=0.63","keyRisks":["Funding elevated","Resistance ahead","Spread widening","Extra risk ignored"],"recommendedAction":"INVALID_EXEC_BYPASS"}\n```',
    'fallback thesis',
    'fallback regime',
  );
  assert.equal(fenced.executiveThesis, 'Strong bullish HTF alignment.');
  assert.equal(fenced.recommendedAction, 'WAIT_CONFIRMATION');
  assert.equal(fenced.keyRisks.length, 3);

  const valid = parseValidatedSynthesisJson(
    '{"recommendedAction":"FOLLOW_SIGNAL","keyRisks":["Slippage"]}',
    'fallback thesis',
    'fallback regime',
  );
  assert.equal(valid.recommendedAction, 'FOLLOW_SIGNAL');
  assert.equal(valid.executiveThesis, 'fallback thesis');
});

test('riskEngine deterministically rejects stale market data older than 30s when tickerTimestampUtc is provided', () => {
  const nowMs = Date.now();
  const staleRes = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 90_000,
      stopLoss: 89_000,
      takeProfit: 92_000,
      leverage: 2,
      idempotencyKey: 'FRESH-TEST-1',
      dataStatus: 'LIVE_EXCHANGE',
      tradingStatus: 'TRADING',
      tickerTimestampUtc: nowMs - 45_000,
      nowMs,
    },
    DEFAULT_RISK_CONFIG,
    {
      tradingMode: 'PAPER',
      accountEquityUsd: 100_000,
      availableBalanceUsd: 100_000,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      currentDrawdownPct: 0,
      openPositions: [],
      recentIdempotencyKeys: [],
    },
  );
  assert.equal(staleRes.approved, false);
  assert.ok(staleRes.reasons.some((r) => r.includes('30s')));
});

test('PWA telemetry snapshot helpers validate expiry, corruption, cooldown gating, and single SW controller reload', () => {
  const nowMs = Date.UTC(2026, 10, 26, 8, 30, 0);

  const raw = serializeTelemetrySnapshot({
    nowMs,
    stateRevision: 42,
    tradingMode: 'FULL_AUTO',
    serverUtc: '2026-11-26T08:30:00.000Z',
    tickers: [makeValidTicker()],
    portfolio: { totalEquityUsd: 100_250, realizedPnlUsd: 250 },
    positions: [],
  });

  const parsed = parseTelemetrySnapshot(raw, nowMs + 5_000, 60_000);
  assert.ok(parsed);
  assert.equal(parsed.stateRevision, 42);
  assert.equal(parsed.tradingMode, 'FULL_AUTO');
  assert.equal(parsed.tickers.length, 1);

  // Expired snapshot returns null
  assert.equal(parseTelemetrySnapshot(raw, nowMs + 120_000, 60_000), null);
  // Corrupted / invalid JSON returns null
  assert.equal(parseTelemetrySnapshot('{bad json', nowMs, 60_000), null);
  assert.equal(parseTelemetrySnapshot(JSON.stringify({ v: 2 }), nowMs, 60_000), null);

  // Cooldown gating
  assert.equal(shouldRunCooldownSync(0, nowMs, 20_000), true);
  assert.equal(shouldRunCooldownSync(nowMs - 5_000, nowMs, 20_000), false);
  assert.equal(shouldRunCooldownSync(nowMs - 20_000, nowMs, 20_000), true);

  // Single-reload SW guard
  assert.equal(shouldAutoReloadOnSwControlChange(false, false), false);
  assert.equal(shouldAutoReloadOnSwControlChange(true, false), true);
  assert.equal(shouldAutoReloadOnSwControlChange(true, true), false);

  // $0/UNAVAILABLE snapshot must be rejected so cold cache cannot poison UI
  const zeroRaw = serializeTelemetrySnapshot({
    nowMs,
    stateRevision: 43,
    tradingMode: 'FULL_AUTO',
    serverUtc: '2026-11-26T08:30:00.000Z',
    tickers: [makeValidTicker({ lastPrice: 0, bidPrice: 0, askPrice: 0, dataStatus: 'UNAVAILABLE' })],
    portfolio: { totalEquityUsd: 100_000, realizedPnlUsd: 0 },
    positions: [],
  });
  assert.equal(parseTelemetrySnapshot(zeroRaw, nowMs + 1000, 60_000), null);
});

test('Direct PWA Price Sync protects against $0 overwrites, parses OKX WS frames, and reprices floating PnL', () => {
  const now = Date.now();
  const liveBtc = makeValidTicker({
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 91_200,
    bidPrice: 91_198,
    askPrice: 91_202,
    timestampUtc: now,
    dataStatus: 'LIVE_EXCHANGE',
    sourceLabel: 'OKX Relay',
  });
  const deadBtc = makeValidTicker({
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 0,
    bidPrice: 0,
    askPrice: 0,
    timestampUtc: now + 500,
    dataStatus: 'UNAVAILABLE',
    sourceLabel: 'Binance · UNAVAILABLE',
  });

  assert.equal(hasAnyLiveTickerPrice([deadBtc]), false);
  assert.equal(hasAnyLiveTickerPrice([liveBtc]), true);

  // $0 UNAVAILABLE server payload must NOT overwrite live client quote
  const merged = mergeTickerFeedSnapshots([liveBtc], [deadBtc]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].lastPrice, 91_200);
  assert.equal(merged[0].dataStatus, 'LIVE_EXCHANGE');

  // pickBestBenchmarkTicker prefers LIVE_EXCHANGE PERPETUAL quote over dead primary row
  const ethDead = makeValidTicker({
    symbol: 'ETH/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 0,
    dataStatus: 'UNAVAILABLE',
  });
  const ethOkxLive = makeValidTicker({
    symbol: 'ETH/USDT',
    exchange: 'OKX',
    marketType: 'PERPETUAL',
    lastPrice: 3_150,
    bidPrice: 3_149,
    askPrice: 3_151,
    dataStatus: 'LIVE_EXCHANGE',
  });
  assert.equal(pickBestBenchmarkTicker([ethDead, ethOkxLive], 'ETH/USDT', 'PERPETUAL')?.lastPrice, 3_150);

  // OKX V5 public WebSocket frame parser
  const parsedTick = parseOkxPublicTickerFrame(
    JSON.stringify({
      arg: { channel: 'tickers', instId: 'BTC-USDT-SWAP' },
      data: [
        {
          instId: 'BTC-USDT-SWAP',
          last: '92500.5',
          bidPx: '92500.0',
          askPx: '92501.0',
          open24h: '90000.0',
          high24h: '93000.0',
          low24h: '89500.0',
          volCcy24h: '12500',
          ts: String(now + 2000),
        },
      ],
    }),
  );
  assert.ok(parsedTick);
  assert.equal(parsedTick.symbol, 'BTC/USDT');
  assert.equal(parsedTick.marketType, 'PERPETUAL');
  assert.equal(parsedTick.lastPrice, 92_500.5);

  const subArgs = buildOkxSubscriptionArgs([liveBtc, ethOkxLive]);
  assert.ok(subArgs.some((a) => a.instId === 'BTC-USDT-SWAP'));
  assert.ok(subArgs.some((a) => a.instId === 'ETH-USDT-SWAP'));

  // Apply valid OKX tick onto stale/empty tickers and reprice floating position
  const updatedTickers = applyDirectExchangeWsTick([deadBtc], parsedTick);
  assert.equal(updatedTickers[0].lastPrice, 92_500.5);
  assert.equal(updatedTickers[0].dataStatus, 'LIVE_EXCHANGE');
  assert.ok(updatedTickers[0].change24hPct > 2);

  // Anomalous crossed book must be rejected cleanly
  const rejectedTickers = applyDirectExchangeWsTick(updatedTickers, {
    ...parsedTick,
    lastPrice: 92_600,
    bidPrice: 93_000,
    askPrice: 92_400,
    timestampUtc: now + 3000,
  });
  assert.equal(rejectedTickers[0].lastPrice, 92_500.5);

  const pos: Position = {
    id: 'POS-REPRICE-1',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 0.2,
    entryPrice: 90_000,
    markPrice: 90_000,
    stopLoss: 88_000,
    takeProfit: 95_000,
    leverage: 2,
    marginUsd: 9_000,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    liquidationPrice: 45_500,
    fundingPaidUsd: 0,
    strategyName: 'Direct WS Test',
    mode: 'PAPER',
    openedAtUtc: new Date(now).toISOString(),
  };
  const portfolio: PortfolioSummary = {
    mode: 'FULL_AUTO',
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 91_000,
    usedMarginUsd: 9_000,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 0,
    dailyPnlPct: 0,
    weeklyPnlPct: 0,
    peakEquityUsd: 100_000,
    currentDrawdownPct: 0,
    winCount: 0,
    lossCount: 0,
    totalClosedTrades: 0,
    winRatePct: null,
  };

  const repriced = repricePortfolioAndPositions(portfolio, [pos], updatedTickers);
  assert.equal(repriced.positions[0].markPrice, 92_500.5);
  assert.equal(repriced.positions[0].unrealizedPnlUsd, 500.1);
  assert.equal(repriced.portfolio.unrealizedPnlUsd, 500.1);
  assert.equal(repriced.portfolio.totalEquityUsd, 100_500.1);
  assert.equal(repriced.portfolio.availableBalanceUsd, 91_500.1);

  // Repeated repricing across multiple live ticks with non-zero realizedPnlUsd must NEVER double-count unrealized PnL
  const fundedPortfolio: PortfolioSummary = {
    ...portfolio,
    realizedPnlUsd: 250,
    totalEquityUsd: 100_250,
    availableBalanceUsd: 91_250,
  };
  const tick1 = repricePortfolioAndPositions(fundedPortfolio, [pos], updatedTickers);
  assert.equal(tick1.portfolio.unrealizedPnlUsd, 500.1);
  assert.equal(tick1.portfolio.totalEquityUsd, 100_750.1);
  assert.equal(tick1.portfolio.availableBalanceUsd, 91_750.1);

  const nextTickers = updatedTickers.map((t) => ({ ...t, lastPrice: 93_000 }));
  const tick2 = repricePortfolioAndPositions(tick1.portfolio, tick1.positions, nextTickers);
  assert.equal(tick2.positions[0].unrealizedPnlUsd, 600);
  assert.equal(tick2.portfolio.unrealizedPnlUsd, 600);
  assert.equal(tick2.portfolio.totalEquityUsd, 100_850); // 100_000 + 250 + 600 (no double-count)
  assert.equal(tick2.portfolio.availableBalanceUsd, 91_850); // 100_850 - 9_000
  assert.equal(tick2.portfolio.weeklyPnlPct, tick2.portfolio.dailyPnlPct);

  // When an older REST poll arrives with stale server mark/equity while client WS tickers are newer,
  // repricePortfolioAndPositions after mergeTickerFeedSnapshots keeps mark & floating PnL consistent.
  const staleServerRestTickers = [{ ...deadBtc, lastPrice: 90_500, dataStatus: 'LIVE_EXCHANGE' as const, timestampUtc: now - 5_000 }];
  const liveClientWsTickers = [{ ...deadBtc, lastPrice: 93_000, dataStatus: 'LIVE_EXCHANGE' as const, timestampUtc: now + 8_000 }];
  const mergedNoSnapBack = mergeTickerFeedSnapshots(liveClientWsTickers, staleServerRestTickers);
  assert.equal(mergedNoSnapBack[0].lastPrice, 93_000);
  const reconciled = repricePortfolioAndPositions(
    { ...fundedPortfolio, totalEquityUsd: 100_350, unrealizedPnlUsd: 100, availableBalanceUsd: 91_350 },
    [{ ...pos, markPrice: 90_500, unrealizedPnlUsd: 100 }],
    mergedNoSnapBack,
  );
  assert.equal(reconciled.positions[0].markPrice, 93_000);
  assert.equal(reconciled.portfolio.totalEquityUsd, 100_850);

  // Zero-position reconciliation repairs stale unrealized/equity cleanly
  const flatCleared = repricePortfolioAndPositions(tick2.portfolio, [], nextTickers);
  assert.equal(flatCleared.portfolio.unrealizedPnlUsd, 0);
  assert.equal(flatCleared.portfolio.usedMarginUsd, 0);
  assert.equal(flatCleared.portfolio.totalEquityUsd, 100_250);
  assert.equal(flatCleared.portfolio.availableBalanceUsd, 100_250);
});

test('PWA telemetry snapshot preserves selectedPair & secret-free autoExecutionStatus and computeHurstRegime filters bad bars', () => {
  const serialized = serializeTelemetrySnapshot({
    nowMs: 1_700_000_000_000,
    stateRevision: 42,
    tradingMode: 'FULL_AUTO',
    serverUtc: '2026-11-27T00:00:00.000Z',
    tickers: [{ symbol: 'SOL/USDT', lastPrice: 210 }],
    portfolio: { totalEquityUsd: 101_200, apiKey: 'should-be-stripped', secret: 'never-stored' },
    positions: [],
    selectedPair: { symbol: 'SOL/USDT', marketType: 'PERPETUAL', exchange: 'Binance' },
    autoExecutionStatus: {
      engineRunning: true,
      tradingMode: 'FULL_AUTO',
      autoTradesTotalCount: 3,
      passphrase: 'must-not-persist',
    },
  });

  const parsed = parseTelemetrySnapshot(serialized, 1_700_000_010_000);
  assert.ok(parsed);
  assert.equal(parsed.selectedPair?.symbol, 'SOL/USDT');
  assert.equal(parsed.selectedPair?.marketType, 'PERPETUAL');
  assert.equal(parsed.selectedPair?.exchange, 'Binance');
  assert.equal((parsed.portfolio as Record<string, unknown>).apiKey, undefined);
  assert.equal((parsed.portfolio as Record<string, unknown>).secret, undefined);
  assert.equal((parsed.autoExecutionStatus as Record<string, unknown>).engineRunning, true);
  assert.equal((parsed.autoExecutionStatus as Record<string, unknown>).passphrase, undefined);

  // computeHurstRegime skips non-positive/NaN corrupt closes without crashing or generating artificial jumps
  const mixedCandles: Candle[] = Array.from({ length: 30 }, (_, i) => ({
    timestamp: 1_700_000_000_000 + i * 3600_000,
    open: 100 + i,
    high: 102 + i,
    low: 99 + i,
    close: i === 5 ? 0 : i === 12 ? Number.NaN : 100 + i * 1.5,
    volume: 1000,
  }));
  const hurst = computeHurstRegime(mixedCandles);
  assert.equal(hurst.sampleBars, 28);
  assert.ok(Number.isFinite(hurst.hurstExponent) && hurst.hurstExponent >= 0.15 && hurst.hurstExponent <= 0.92);
  assert.ok(Number.isFinite(hurst.efficiencyRatio) && hurst.efficiencyRatio > 0.8);
});

test('Precision & Contract Filter helpers quantize prices/lots and unify fee + isolated liquidation estimate', async () => {
  const {
    buildLiquidationEstimate,
    computeSingleLegCloseFee,
    computeUnifiedOrderCosts,
    inferContractFilter,
    roundToStep,
    roundToTick,
    validateContractFilters,
  } = await import('./precision.ts');

  assert.equal(roundToTick(60123.4567, 0.1), 60123.5);
  assert.equal(roundToStep(0.12349, 0.001), 0.123);

  const filter = inferContractFilter(60_000, 'PERPETUAL');
  const okCheck = validateContractFilters({ price: 60_000.123, quantity: 0.05129, filter });
  assert.equal(okCheck.valid, true);
  assert.equal(okCheck.normalizedPrice, 60_000.12);

  const belowNotional = validateContractFilters({ price: 100, quantity: 0.05, filter: { ...filter, minQty: 0.01, stepSize: 0.01, tickSize: 0.01 } });
  assert.equal(belowNotional.valid, false);

  const costs = computeUnifiedOrderCosts({ quantity: 1, price: 10_000, orderType: 'MARKET' });
  assert.equal(costs.entryFeeUsd, 5);
  assert.equal(costs.exitFeeEstUsd, 5);
  assert.equal(costs.roundTripFeeUsd, 10);
  assert.equal(costs.slippageEstUsd, 3);
  assert.equal(costs.totalFrictionUsd, 13);

  assert.equal(computeSingleLegCloseFee({ quantity: 0.1, closePrice: 92_000 }), 4.6);

  const liqEst = buildLiquidationEstimate({
    side: 'LONG',
    entryPrice: 60_000,
    leverage: 2,
    marketType: 'PERPETUAL',
  });
  assert.equal(liqEst.isEstimate, true);
  assert.equal(liqEst.marginMode, 'ISOLATED');
  assert.ok(liqEst.price !== null && liqEst.price > 30_000 && liqEst.price < 31_000);
  assert.ok(liqEst.disclaimer.includes('ESTIMATE'));
});

test('13-State Order Lifecycle Machine enforces valid transitions and blocks illegal transitions', async () => {
  const { canTransitionOrderState, transitionOrderState } = await import('./orderStateMachine.ts');

  assert.equal(canTransitionOrderState(null, 'CREATED'), true);
  assert.equal(canTransitionOrderState(null, 'FILLED'), false);
  assert.equal(canTransitionOrderState('CREATED', 'VALIDATING'), true);
  assert.equal(canTransitionOrderState('VALIDATING', 'SUBMITTED'), true);
  assert.equal(canTransitionOrderState('SUBMITTED', 'FILLED'), true);
  assert.equal(canTransitionOrderState('FILLED', 'CANCELLED'), false);

  const evt = transitionOrderState({
    orderId: 'ORD-SM-1',
    fromState: 'SUBMITTED',
    toState: 'FILLED',
    reason: 'Paper simulator fill',
    actor: 'SYSTEM',
  });
  assert.equal(evt.toState, 'FILLED');
  assert.throws(() =>
    transitionOrderState({
      orderId: 'ORD-SM-1',
      fromState: 'FILLED',
      toState: 'CANCELLED',
      reason: 'Illegal double cancel',
      actor: 'SYSTEM',
    }),
  );
});

test('Risk Engine requireFreshTimestamp rejects zero/missing timestamps and 5-state feed health maps all states', () => {
  const missingTs = evaluateOrderRisk(
    {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60_000,
      stopLoss: 58_500,
      takeProfit: 63_000,
      leverage: 2,
      idempotencyKey: 'fresh-ts-0',
      dataStatus: 'LIVE_EXCHANGE',
      tickerTimestampUtc: 0,
      requireFreshTimestamp: true,
    },
    DEFAULT_RISK_CONFIG,
    makeBaseContext(),
  );
  assert.equal(missingTs.approved, false);
  assert.ok(missingTs.reasons.some((r) => r.includes('tickerTimestampUtc')));

  const now = 1_700_000_100_000;
  assert.equal(
    mapTierToStandardFeedHealth(classifyFeedFreshness(now - 1000, now).tier),
    'LIVE',
  );
  assert.equal(
    mapTierToStandardFeedHealth(classifyFeedFreshness(now - 15_000, now).tier),
    'AGING',
  );
  assert.equal(
    mapTierToStandardFeedHealth(classifyFeedFreshness(now - 45_000, now).tier),
    'STALE',
  );
  assert.equal(
    mapTierToStandardFeedHealth(classifyFeedFreshness(0, now).tier),
    'OFFLINE',
  );
  assert.equal(
    mapTierToStandardFeedHealth(classifyFeedFreshness(now, now).tier, true),
    'ERROR',
  );
});

test('repricePortfolioAndPositions computes distinct dailyPnlPct and weeklyPnlPct from period baselines', () => {
  const ticker = makeValidTicker({ symbol: 'BTC/USDT', lastPrice: 100_000 });
  const basePort: PortfolioSummary = {
    mode: 'PAPER',
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 90_000,
    usedMarginUsd: 10_000,
    realizedPnlUsd: 2_000,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 10,
    dailyPnlPct: 0,
    weeklyPnlPct: 0,
    dailyBaselineEquityUsd: 102_000,
    weeklyBaselineEquityUsd: 95_000,
    peakEquityUsd: 104_000,
    currentDrawdownPct: 0,
    winCount: 1,
    lossCount: 0,
    totalClosedTrades: 1,
    winRatePct: 100,
  };
  const openPos: Position = {
    id: 'POS-BASE-1',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 0.1,
    entryPrice: 90_000,
    markPrice: 90_000,
    stopLoss: 88_000,
    takeProfit: 105_000,
    leverage: 2,
    marginUsd: 4_500,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    liquidationPrice: 45_450,
    fundingPaidUsd: 0,
    strategyName: 'Baseline Test',
    mode: 'PAPER',
    openedAtUtc: new Date().toISOString(),
  };

  // Equity becomes 100_000 + 2_000 + 1_000 unrealized = 103_000
  const repriced = repricePortfolioAndPositions(basePort, [openPos], [ticker]);
  assert.equal(repriced.portfolio.totalEquityUsd, 103_000);
  // Daily baseline 102_000 -> +0.98%
  assert.equal(repriced.portfolio.dailyPnlPct, 0.98);
  // Weekly baseline 95_000 -> +8.42%
  assert.equal(repriced.portfolio.weeklyPnlPct, 8.42);
  assert.notEqual(repriced.portfolio.dailyPnlPct, repriced.portfolio.weeklyPnlPct);
});

test('validateLiveRequotedAutoOrder enforces freshness, price drift, spread, SL/TP breach, live R:R, and SPOT leverage normalization', () => {
  const now = Date.now();
  const baseOrder = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'SPOT' as const,
    side: 'LONG' as const,
    orderType: 'MARKET' as const,
    entryPrice: 60_000,
    stopLoss: 58_800,
    takeProfit: 63_000,
    leverage: 3, // should be normalized to 1x on SPOT
    idempotencyKey: 'AUTO-BTCUSDT-SPOT-LONG-1',
    dataStatus: 'LIVE_EXCHANGE' as const,
    tradingStatus: 'TRADING' as const,
    tickerTimestampUtc: now,
  };

  // 1. Valid fresh live ticker passes and normalizes SPOT leverage to 1
  const validRes = validateLiveRequotedAutoOrder({
    orderRequest: baseOrder,
    liveTicker: makeValidTicker({
      symbol: 'BTC/USDT',
      marketType: 'SPOT',
      lastPrice: 60_120,
      bidPrice: 60_115,
      askPrice: 60_125,
      spreadBps: 1.6,
      timestampUtc: now - 500,
    }),
    referenceEntryPrice: 60_000,
    minRiskReward: 1.5,
    nowMs: now,
  });
  assert.equal(validRes.ok, true);
  assert.equal(validRes.updatedOrderRequest.leverage, 1);
  assert.equal(validRes.updatedOrderRequest.entryPrice, 60_120);
  assert.ok(validRes.liveRiskReward >= 2.0);

  // 2. Stale quote is rejected
  const staleRes = validateLiveRequotedAutoOrder({
    orderRequest: baseOrder,
    liveTicker: makeValidTicker({
      symbol: 'BTC/USDT',
      lastPrice: 60_050,
      timestampUtc: now - 30_000,
    }),
    referenceEntryPrice: 60_000,
    minRiskReward: 1.5,
    maxQuoteAgeMs: 15_000,
    nowMs: now,
  });
  assert.equal(staleRes.ok, false);

  // 3. Excessive drift from scanned entry is rejected
  const driftRes = validateLiveRequotedAutoOrder({
    orderRequest: baseOrder,
    liveTicker: makeValidTicker({
      symbol: 'BTC/USDT',
      lastPrice: 61_500, // +2.5% drift
      timestampUtc: now,
    }),
    referenceEntryPrice: 60_000,
    minRiskReward: 1.5,
    maxDriftPct: 1.2,
    nowMs: now,
  });
  assert.equal(driftRes.ok, false);

  // 4. Breached Stop Loss at live price is rejected
  const slBreachRes = validateLiveRequotedAutoOrder({
    orderRequest: { ...baseOrder, marketType: 'PERPETUAL' },
    liveTicker: makeValidTicker({
      symbol: 'BTC/USDT',
      lastPrice: 58_750,
      timestampUtc: now,
    }),
    referenceEntryPrice: 58_750,
    minRiskReward: 1.5,
    nowMs: now,
  });
  assert.equal(slBreachRes.ok, false);

  // 5. Collapsed live R:R below minRiskReward is rejected
  const rrCollapsedRes = validateLiveRequotedAutoOrder({
    orderRequest: { ...baseOrder, marketType: 'PERPETUAL', stopLoss: 59_000, takeProfit: 61_500 },
    liveTicker: makeValidTicker({
      symbol: 'BTC/USDT',
      lastPrice: 60_650, // risk=1650, reward=850 -> R:R = 0.52 < 1.5
      timestampUtc: now,
    }),
    referenceEntryPrice: 60_000,
    minRiskReward: 1.5,
    maxDriftPct: 3,
    nowMs: now,
  });
  assert.equal(rrCollapsedRes.ok, false);
});

test('PWA telemetry snapshot preserves optional ledgerEpoch while keeping backwards compatibility', () => {
  const ticker = makeValidTicker({ symbol: 'BTC/USDT', lastPrice: 95_000 });
  const rawWithEpoch = serializeTelemetrySnapshot({
    nowMs: 1_700_000_000_000,
    stateRevision: 42,
    ledgerEpoch: 'EPOCH-TEST-123',
    tradingMode: 'PAPER',
    serverUtc: '2026-11-28T00:00:00.000Z',
    tickers: [ticker],
    portfolio: { totalEquityUsd: 100_000 },
    positions: [],
  });
  const parsed = parseTelemetrySnapshot(rawWithEpoch, 1_700_000_005_000);
  assert.ok(parsed);
  assert.equal(parsed.ledgerEpoch, 'EPOCH-TEST-123');
  assert.equal(parsed.stateRevision, 42);

  // Legacy payload without ledgerEpoch still parses cleanly
  const legacyRaw = JSON.stringify({
    v: 1,
    savedAtMs: 1_700_000_000_000,
    stateRevision: 7,
    tradingMode: 'PAPER',
    serverUtc: '2026-11-28T00:00:00.000Z',
    tickers: [ticker],
    portfolio: { totalEquityUsd: 100_000 },
    positions: [],
  });
  const legacyParsed = parseTelemetrySnapshot(legacyRaw, 1_700_000_005_000);
  assert.ok(legacyParsed);
  assert.equal(legacyParsed.ledgerEpoch, null);
  assert.equal(legacyParsed.agents, undefined);

  const rawWithAgents = serializeTelemetrySnapshot({
    nowMs: 1_700_000_000_000,
    stateRevision: 43,
    ledgerEpoch: 'EPOCH-TEST-123',
    tradingMode: 'PAPER',
    serverUtc: '2026-11-28T00:00:00.000Z',
    tickers: [ticker],
    portfolio: { totalEquityUsd: 100_000 },
    positions: [],
    agents: [
      { id: 'RISK_MANAGEMENT', status: 'ACTIVE', enabled: true, apiKey: 'must-strip' },
      { badObject: true },
    ],
  });
  const parsedAgents = parseTelemetrySnapshot(rawWithAgents, 1_700_000_005_000);
  assert.ok(parsedAgents);
  assert.ok(Array.isArray(parsedAgents.agents));
  assert.equal(parsedAgents.agents.length, 1);
  assert.equal((parsedAgents.agents[0] as Record<string, unknown>).id, 'RISK_MANAGEMENT');
  assert.equal((parsedAgents.agents[0] as Record<string, unknown>).apiKey, undefined);
});

test('Full-Market Screener rejects crossed books and wild mid-price skew, computes qualityTier, and filters onlyApproved', async () => {
  const {
    buildDeepVerifiedOpportunity,
    isValidMarketDirectoryQuote,
    preScreenMarketDirectory,
    rankDeepOpportunities,
  } = await import('./marketScreener.ts');

  const crossedQuote = {
    symbol: 'TRAP/USDT',
    baseAsset: 'TRAP',
    quoteAsset: 'USDT',
    exchange: 'Binance' as const,
    exchangeId: 'binance' as const,
    marketType: 'PERPETUAL' as const,
    nativeSymbol: 'TRAPUSDT',
    lastPrice: 10.0,
    bidPrice: 10.25,
    askPrice: 10.0,
    change24hPct: 6.5,
    volume24hUsd: 900_000_000,
    maxLeverage: 20,
  };
  assert.equal(isValidMarketDirectoryQuote(crossedQuote), false);

  const skewedQuote = {
    ...crossedQuote,
    symbol: 'SKEW/USDT',
    baseAsset: 'SKEW',
    bidPrice: 9.0,
    askPrice: 9.01,
    lastPrice: 10.0, // >10% away from book mid
  };
  assert.equal(isValidMarketDirectoryQuote(skewedQuote), false);

  const healthyQuote = {
    symbol: 'AVAX/USDT',
    baseAsset: 'AVAX',
    quoteAsset: 'USDT',
    exchange: 'Binance' as const,
    exchangeId: 'binance' as const,
    marketType: 'PERPETUAL' as const,
    nativeSymbol: 'AVAXUSDT',
    lastPrice: 36.2,
    bidPrice: 36.19,
    askPrice: 36.21,
    change24hPct: 5.4,
    volume24hUsd: 320_000_000,
    maxLeverage: 25,
    high24h: 36.6,
    low24h: 33.8,
  };
  assert.equal(isValidMarketDirectoryQuote(healthyQuote), true);

  const screened = preScreenMarketDirectory([crossedQuote, skewedQuote, healthyQuote], {
    minVolumeUsd: 1_000_000,
    limit: 10,
  });
  assert.equal(screened.length, 1);
  assert.equal(screened[0].symbol, 'AVAX/USDT');

  const baseStage1 = screened[0];
  const liveTicker = makeValidTicker({
    symbol: 'AVAX/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 36.42,
    bidPrice: 36.41,
    askPrice: 36.43,
  });

  const nowIso = new Date().toISOString();
  const expIso = new Date(Date.now() + 3600_000).toISOString();
  const baseRiskCheck = {
    approved: true,
    decision: 'APPROVE' as const,
    reasons: [] as string[],
    warnings: [] as string[],
    recommendedQuantity: 10,
    notionalValueUsd: 364.2,
    requiredMarginUsd: 121.4,
    estimatedRiskUsd: 500,
    estimatedRiskPct: 0.5,
    riskRewardRatio: 2.25,
    estimatedFeesUsd: 0.36,
    estimatedSlippageUsd: 0.12,
    liquidationPriceEst: 24.5,
    checkedAtUtc: nowIso,
  };

  const approvedSignal = {
    id: 'SIG-APLUS',
    symbol: 'AVAX/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL' as const,
    direction: 'LONG' as const,
    state: 'APPROVED' as const,
    entryRange: [36.4, 36.44] as [number, number],
    stopLoss: 35.1,
    takeProfitLevels: [38.2, 39.4],
    positionSizeQty: 10,
    riskUsd: 500,
    rewardUsd: 1500,
    leverage: 3,
    riskReward: 2.25,
    timeHorizon: '1H + 4H',
    marketRegime: 'BULL' as const,
    technicalScore: 84,
    quantScore: 81,
    liquidityScore: 95,
    fundamentalScore: 78,
    sentimentScore: 76,
    dataQualityScore: 98,
    riskScore: 90,
    confidenceScore: 82,
    calibratedProbabilityNote: 'Calibrated',
    htfAlignment: 'ALIGNED_BULL' as const,
    expectedValueR: 0.48,
    recommendedRiskPct: 0.5,
    strategyName: 'Adaptive Alpha v4',
    reasoningSummary: 'Breakout aligned',
    conflictsDetected: [],
    agentVotes: [],
    dataSource: 'LIVE_EXCHANGE' as const,
    timestampUtc: nowIso,
    expiresAtUtc: expIso,
    riskCheck: baseRiskCheck,
  };

  const approvedAPlus = buildDeepVerifiedOpportunity({
    stage1: baseStage1,
    liveTicker,
    backtest: null,
    signal: approvedSignal,
  });
  assert.equal(approvedAPlus.qualityTier, 'INSTITUTIONAL_A_PLUS');
  assert.equal(approvedAPlus.entryPrice, 36.42);
  assert.equal(approvedAPlus.lastPrice, 36.42);

  const rejectedSetup = buildDeepVerifiedOpportunity({
    stage1: baseStage1,
    backtest: null,
    signal: {
      ...approvedSignal,
      id: 'SIG-REJ',
      direction: 'NO_TRADE',
      state: 'REJECTED',
      entryRange: [36.2, 36.2],
      stopLoss: 35.0,
      takeProfitLevels: [38.0],
      positionSizeQty: 0,
      riskUsd: 0,
      rewardUsd: 0,
      leverage: 2,
      riskReward: 1.5,
      timeHorizon: '1H',
      marketRegime: 'SIDEWAYS',
      technicalScore: 50,
      quantScore: 50,
      liquidityScore: 90,
      fundamentalScore: 60,
      sentimentScore: 60,
      dataQualityScore: 95,
      riskScore: 40,
      confidenceScore: 45,
      calibratedProbabilityNote: 'Rejected',
      htfAlignment: 'NEUTRAL',
      expectedValueR: -0.1,
      reasoningSummary: 'Insufficient confluence',
      riskCheck: {
        ...baseRiskCheck,
        approved: false,
        decision: 'REJECT',
        reasons: ['Insufficient edge'],
        recommendedQuantity: 0,
        notionalValueUsd: 0,
        requiredMarginUsd: 0,
        estimatedRiskUsd: 0,
        estimatedRiskPct: 0,
        riskRewardRatio: 1.5,
      },
    },
  });
  assert.equal(rejectedSetup.qualityTier, 'REJECTED');

  const onlyApp = rankDeepOpportunities([rejectedSetup, approvedAPlus], 'ALL', true);
  assert.equal(onlyApp.length, 1);
  assert.equal(onlyApp[0].qualityTier, 'INSTITUTIONAL_A_PLUS');

  // Higher empirical backtest win rate + profit factor outranks lower-win-rate peer within same tier
  const lowWinOpp = buildDeepVerifiedOpportunity({
    stage1: { ...baseStage1, symbol: 'LOWWIN/USDT', exchange: 'Binance' },
    liveTicker,
    signal: { ...approvedSignal, symbol: 'LOWWIN/USDT' },
    backtest: {
      config: {
        symbol: 'LOWWIN/USDT',
        timeframe: '1h',
        strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
        marketType: 'PERPETUAL',
        initialCapitalUsd: 10_000,
        riskPerTradePct: 0.5,
        leverage: 2,
        feeRateBps: 5,
        slippageBps: 3,
        fundingRatePer8hPct: 0.01,
        stopLossAtrMult: 1.5,
        takeProfitAtrMult: 2.5,
        monteCarloRuns: 20,
      },
      dataSourceLabel: 'test',
      candleCount: 160,
      totalTrades: 12,
      winRatePct: 42,
      profitFactor: 1.15,
      expectancyUsd: 18,
      sharpeRatio: 1.1,
      sortinoRatio: 1.4,
      maxDrawdownPct: 4.2,
      totalReturnPct: 2.1,
      netProfitUsd: 210,
      grossProfitUsd: 610,
      grossLossUsd: 400,
      averageWinUsd: 122,
      averageLossUsd: 57,
      maxConsecutiveLosses: 3,
      totalFeesUsd: 12,
      totalFundingUsd: 2,
      monteCarlo: {
        runs: 20,
        p5FinalEquityUsd: 9500,
        p50FinalEquityUsd: 10200,
        p95FinalEquityUsd: 10800,
        p95MaxDrawdownPct: 7.0,
      },
      equityCurve: [],
      trades: [],
      disclaimer: 'test',
    },
  });

  const highWinOpp = buildDeepVerifiedOpportunity({
    stage1: { ...baseStage1, symbol: 'HIGHWIN/USDT', exchange: 'Binance' },
    liveTicker,
    signal: { ...approvedSignal, symbol: 'HIGHWIN/USDT' },
    backtest: {
      config: {
        symbol: 'HIGHWIN/USDT',
        timeframe: '1h',
        strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
        marketType: 'PERPETUAL',
        initialCapitalUsd: 10_000,
        riskPerTradePct: 0.5,
        leverage: 2,
        feeRateBps: 5,
        slippageBps: 3,
        fundingRatePer8hPct: 0.01,
        stopLossAtrMult: 1.5,
        takeProfitAtrMult: 2.5,
        monteCarloRuns: 20,
      },
      dataSourceLabel: 'test',
      candleCount: 160,
      totalTrades: 12,
      winRatePct: 74,
      profitFactor: 2.6,
      expectancyUsd: 95,
      sharpeRatio: 2.4,
      sortinoRatio: 3.1,
      maxDrawdownPct: 2.1,
      totalReturnPct: 14.5,
      netProfitUsd: 1450,
      grossProfitUsd: 1950,
      grossLossUsd: 500,
      averageWinUsd: 216,
      averageLossUsd: 166,
      maxConsecutiveLosses: 1,
      totalFeesUsd: 12,
      totalFundingUsd: 2,
      monteCarlo: {
        runs: 20,
        p5FinalEquityUsd: 10400,
        p50FinalEquityUsd: 11400,
        p95FinalEquityUsd: 12400,
        p95MaxDrawdownPct: 3.5,
      },
      equityCurve: [],
      trades: [],
      disclaimer: 'test',
    },
  });

  const rankedByWinRate = rankDeepOpportunities([lowWinOpp, highWinOpp], 'ALL', true);
  assert.equal(rankedByWinRate.length, 2);
  assert.equal(rankedByWinRate[0].symbol, 'HIGHWIN/USDT');
  assert.ok(rankedByWinRate[0].compositeAlphaScore > rankedByWinRate[1].compositeAlphaScore);
});

test('Offline-to-online sync reconciliation clears poisoned cached revisions, epochs, and future-skewed ticker timestamps', () => {
  const now = Date.now();
  // Simulate booting offline from stale/poisoned localStorage snapshot:
  // future revision (9999), old ledger epoch, future-skewed ticker timestamp (+60s), and stale equity.
  const cachedTicker = makeValidTicker({
    symbol: 'BTC/USDT',
    lastPrice: 99_999,
    bidPrice: 99_998,
    askPrice: 100_000,
    timestampUtc: now + 60_000,
  });
  const cachedPortfolio: PortfolioSummary = {
    mode: 'FULL_AUTO',
    initialEquityUsd: 100_000,
    totalEquityUsd: 123_456.78,
    availableBalanceUsd: 123_456.78,
    usedMarginUsd: 0,
    realizedPnlUsd: 23_456.78,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 15,
    dailyBaselineEquityUsd: 100_000,
    weeklyBaselineEquityUsd: 100_000,
    dailyPnlPct: 23.46,
    weeklyPnlPct: 23.46,
    currentDrawdownPct: 0,
    peakEquityUsd: 123_456.78,
    winRatePct: 80,
    totalClosedTrades: 10,
    winCount: 8,
    lossCount: 2,
  };

  const initialTracker = createInitialSyncTracker({
    stateRevision: 9999,
    ledgerEpoch: 'EPOCH-OLD-OFFLINE',
    hasCachedHydration: true,
  });
  assert.equal(initialTracker.staleCacheRecoveryPending, true);

  // Even while staleCacheRecoveryPending is true, a partial WS tick must recover state
  // without dropping live quotes due to cached revision 9999 or skewed +60s timestamp,
  // and keeps staleCacheRecoveryPending=true until full authoritative sync completes.
  const liveTickerTick = makeValidTicker({
    symbol: 'BTC/USDT',
    lastPrice: 60_120,
    bidPrice: 60_119,
    askPrice: 60_121,
    timestampUtc: now,
  });
  const partialLivePortfolio: PortfolioSummary = {
    ...cachedPortfolio,
    mode: 'PAPER',
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 100_000,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 0,
    dailyPnlPct: 0,
    weeklyPnlPct: 0,
    peakEquityUsd: 100_000,
    totalClosedTrades: 0,
    winCount: 0,
    lossCount: 0,
    winRatePct: null,
  };

  const wsRecovery = reconcileTelemetryState({
    currentTickers: [cachedTicker],
    currentPortfolio: cachedPortfolio,
    currentPositions: [],
    tracker: initialTracker,
    incomingTickers: [liveTickerTick],
    incomingPortfolio: partialLivePortfolio,
    incomingPositions: [],
    incomingRevision: 4,
    incomingEpoch: 'EPOCH-LIVE-2',
  });
  assert.equal(wsRecovery.acceptedStructuralState, true);
  assert.equal(wsRecovery.epochChanged, true);
  assert.equal(wsRecovery.tickers[0].lastPrice, 60_120);
  assert.equal(wsRecovery.portfolio.totalEquityUsd, 100_000);
  assert.equal(wsRecovery.portfolio.mode, 'PAPER');
  assert.equal(wsRecovery.tracker.lastKnownRevision, 4);
  assert.equal(wsRecovery.tracker.lastKnownEpoch, 'EPOCH-LIVE-2');
  assert.equal(wsRecovery.tracker.staleCacheRecoveryPending, true);

  assert.equal(
    shouldTriggerFullHydration({
      hasHydratedFullState: true,
      agentCount: 19,
      epochChanged: wsRecovery.epochChanged,
      staleCacheRecoveryPending: wsRecovery.tracker.staleCacheRecoveryPending,
      incomingRevision: 4,
      previousRevision: 9999,
    }),
    true,
  );

  // Full live sync arrives with same epoch and clearStaleRecovery=true -> clears recovery flag
  const fullLiveSync = reconcileTelemetryState({
    currentTickers: wsRecovery.tickers,
    currentPortfolio: wsRecovery.portfolio,
    currentPositions: wsRecovery.positions,
    tracker: wsRecovery.tracker,
    incomingTickers: [makeValidTicker({ symbol: 'BTC/USDT', lastPrice: 60_250, timestampUtc: now + 200 })],
    incomingPortfolio: partialLivePortfolio,
    incomingPositions: [],
    incomingRevision: 4,
    incomingEpoch: 'EPOCH-LIVE-2',
    forceAuthoritative: true,
    clearStaleRecovery: true,
  });
  assert.equal(fullLiveSync.acceptedStructuralState, true);
  assert.equal(fullLiveSync.recoveredFromStaleCache, true);
  assert.equal(fullLiveSync.tracker.staleCacheRecoveryPending, false);
  assert.equal(fullLiveSync.tickers[0].lastPrice, 60_250);

  // Once live, out-of-order lower revision (3 < 4) on SAME epoch is safely ignored,
  // while newer revision (5 > 4) is accepted.
  const outOfOrder = reconcileTelemetryState({
    currentTickers: fullLiveSync.tickers,
    currentPortfolio: fullLiveSync.portfolio,
    currentPositions: fullLiveSync.positions,
    tracker: fullLiveSync.tracker,
    incomingPortfolio: { ...partialLivePortfolio, totalEquityUsd: 88_888, realizedPnlUsd: -11_112 },
    incomingRevision: 3,
    incomingEpoch: 'EPOCH-LIVE-2',
  });
  assert.equal(outOfOrder.acceptedStructuralState, false);
  assert.equal(outOfOrder.portfolio.totalEquityUsd, 100_000);

  const nextIncrement = reconcileTelemetryState({
    currentTickers: outOfOrder.tickers,
    currentPortfolio: outOfOrder.portfolio,
    currentPositions: outOfOrder.positions,
    tracker: outOfOrder.tracker,
    incomingPortfolio: { ...partialLivePortfolio, totalEquityUsd: 100_420, realizedPnlUsd: 420 },
    incomingRevision: 5,
    incomingEpoch: 'EPOCH-LIVE-2',
  });
  assert.equal(nextIncrement.acceptedStructuralState, true);
  assert.equal(nextIncrement.tracker.lastKnownRevision, 5);
  assert.equal(nextIncrement.portfolio.totalEquityUsd, 100_420);

  // Legacy cache with null epoch + higher revision (80) recovers when live server sends new epoch + rev 2
  const legacyTracker = createInitialSyncTracker({
    stateRevision: 80,
    ledgerEpoch: null,
    hasCachedHydration: true,
  });
  const legacyRecovered = reconcileTelemetryState({
    currentTickers: [cachedTicker],
    currentPortfolio: cachedPortfolio,
    currentPositions: [],
    tracker: legacyTracker,
    incomingTickers: [liveTickerTick],
    incomingPortfolio: partialLivePortfolio,
    incomingPositions: [],
    incomingRevision: 2,
    incomingEpoch: 'EPOCH-RESET',
    forceAuthoritative: true,
    clearStaleRecovery: true,
  });
  assert.equal(legacyRecovered.epochChanged, true);
  assert.equal(legacyRecovered.acceptedStructuralState, true);
  assert.equal(legacyRecovered.tracker.lastKnownRevision, 2);
  assert.equal(legacyRecovered.tracker.lastKnownEpoch, 'EPOCH-RESET');
  assert.equal(legacyRecovered.tracker.staleCacheRecoveryPending, false);

  // mergeTickerFeedSnapshots with preferIncomingSnapshot=true overrides skewed future timestamp,
  // while still protecting against $0 / UNAVAILABLE regressions.
  const nonZeroRecovery = mergeTickerFeedSnapshots(
    [cachedTicker],
    [liveTickerTick, makeValidTicker({ symbol: 'ETH/USDT', lastPrice: 0, dataStatus: 'UNAVAILABLE' })],
    { preferIncomingSnapshot: true },
  );
  assert.equal(nonZeroRecovery.find((t) => t.symbol === 'BTC/USDT')?.lastPrice, 60_120);
  const blockedZeroRegression = mergeTickerFeedSnapshots(
    [liveTickerTick],
    [makeValidTicker({ symbol: 'BTC/USDT', lastPrice: 0, dataStatus: 'UNAVAILABLE' })],
    { preferIncomingSnapshot: true },
  );
  assert.equal(blockedZeroRegression[0].lastPrice, 60_120);
});

test('Background sync pulse state ref-counts concurrent requests and preserves minimum visible duration', () => {
  const s0 = createInitialSyncPulseState();
  assert.equal(isSyncPulseVisible(s0), false);

  // Two overlapping background refreshes begin
  const s1 = beginSyncPulseState(s0, 1000);
  const s2 = beginSyncPulseState(s1, 1040);
  assert.equal(s2.inFlightCount, 2);
  assert.equal(s2.lastPulseStartedAtMs, 1000);
  assert.equal(isSyncPulseVisible(s2), true);

  // First finishes early -> indicator stays active because second is still in flight
  const firstDone = endSyncPulseState(s2, 1070, 850);
  assert.equal(firstDone.next.inFlightCount, 1);
  assert.equal(firstDone.remainingHoldMs, 0);
  assert.equal(isSyncPulseVisible(firstDone.next), true);

  // Second finishes at 1120ms -> remaining hold = 850 - 120 = 730ms
  const secondDone = endSyncPulseState(firstDone.next, 1120, 850);
  assert.equal(secondDone.next.inFlightCount, 0);
  assert.equal(secondDone.next.holdActive, true);
  assert.equal(secondDone.remainingHoldMs, 730);
  assert.equal(isSyncPulseVisible(secondDone.next), true);

  // If another request starts during the hold window, hold expiration must NOT hide it
  const overlappingDuringHold = beginSyncPulseState(secondDone.next, 1500);
  const ignoredExpire = expireSyncPulseHoldState(overlappingDuringHold);
  assert.equal(isSyncPulseVisible(ignoredExpire), true);
  assert.equal(ignoredExpire.inFlightCount, 1);

  // When the overlapping request finishes after >850ms since original start, remainingHoldMs === 0
  const finalDone = endSyncPulseState(ignoredExpire, 2000, 850);
  assert.equal(finalDone.remainingHoldMs, 0);
  assert.equal(finalDone.next.holdActive, false);
  assert.equal(isSyncPulseVisible(finalDone.next), false);

  // Direct expiration clears idle hold cleanly
  const settled = expireSyncPulseHoldState(secondDone.next);
  assert.equal(isSyncPulseVisible(settled), false);
});

test('Data Freshness tracker logs cached-to-live differential and preserves delta across live ticks', () => {
  const baseNow = Date.UTC(2026, 10, 30, 15, 0, 0);
  const cachedTs = baseNow - 45_000; // 45s cached snapshot age

  const m0 = createInitialDataFreshnessMetrics({
    cachedTimestampMs: cachedTs,
    nowMs: baseNow,
  });
  assert.equal(m0.cachedTimestampMs, cachedTs);
  assert.equal(m0.grade, 'CACHED_OFFLINE');
  assert.equal(m0.liveAgeMs, 45_000);
  assert.equal(m0.cacheToLiveDeltaMs, null);

  // Boot cache -> live authoritative recovery
  const m1 = recordReconciliationFreshness(m0, {
    nowMs: baseNow + 120,
    incomingServerUtc: new Date(baseNow + 100).toISOString(),
    reconcileDurationMs: 1.85,
    transition: 'BOOT_CACHE_TO_LIVE',
  });
  assert.equal(m1.grade, 'WARM_CACHE_RECOVERED');
  assert.equal(m1.cacheToLiveDeltaMs, 45_100);
  assert.equal(m1.liveAgeMs, 20);
  assert.equal(m1.reconcileDurationMs, 1.85);
  assert.equal(m1.history.length, 1);

  // Subsequent live WS tick transitions grade to REALTIME_SYNCED and preserves cached->live delta
  const m2 = recordReconciliationFreshness(m1, {
    nowMs: baseNow + 1000,
    incomingServerUtc: new Date(baseNow + 950).toISOString(),
    reconcileDurationMs: 0.4,
    transition: 'LIVE_TICK',
  });
  assert.equal(m2.grade, 'REALTIME_SYNCED');
  assert.equal(m2.cacheToLiveDeltaMs, 45_100);
  assert.equal(m2.liveAgeMs, 50);

  // Dropping offline captures baseline cached timestamp and transitions back on recovery
  const m3 = markDataFreshnessOffline(m2, baseNow + 2000);
  assert.equal(m3.grade, 'CACHED_OFFLINE');
  assert.equal(m3.cachedTimestampMs, baseNow + 950);

  const m4 = recordReconciliationFreshness(m3, {
    nowMs: baseNow + 12_500,
    incomingServerUtc: new Date(baseNow + 12_400).toISOString(),
    reconcileDurationMs: 2.1,
    transition: 'OFFLINE_TO_LIVE',
    offlineStartedAtMs: baseNow + 2000,
  });
  assert.equal(m4.grade, 'WARM_CACHE_RECOVERED');
  assert.equal(m4.cacheToLiveDeltaMs, 11_450);
  assert.equal(m4.recoveryElapsedMs, 10_500);
  assert.equal(formatFreshnessDuration(45), '45ms');
  assert.equal(formatFreshnessDuration(11_460), '11.5s');
  assert.equal(formatFreshnessDuration(125_000), '2m 05s');
  assert.equal(formatFreshnessDuration(null), '--');
});

test('Auto-Execution countdown computes mm:ss, RUNNING_NOW, DUE, and PAUSED states accurately', () => {
  const now = Date.UTC(2026, 10, 30, 15, 0, 0);
  const baseStatus = {
    config: { ...DEFAULT_AUTO_EXECUTION_CONFIG, scanIntervalSeconds: 30 },
    tradingMode: 'FULL_AUTO' as const,
    engineRunning: true,
    cycleInProgress: false,
    lastCycleAtUtc: new Date(now - 5_000).toISOString(),
    nextCycleAtUtc: new Date(now + 25_000).toISOString(),
    lastScanDurationMs: 420,
    lastSummary: 'Active',
    tradesExecutedLastHour: 0,
    autoTradesTotalCount: 0,
    symbolCooldowns: {},
    recentActivity: [],
    pendingProposals: [],
  };

  // Queued countdown (25s left on 30s interval)
  const queued = computeAutoCycleCountdown(baseStatus, 'FULL_AUTO', now);
  assert.equal(queued.visible, true);
  assert.equal(queued.status, 'QUEUED');
  assert.equal(queued.remainingSeconds, 25);
  assert.equal(queued.formatted, '00:25');
  assert.ok(queued.progressPct >= 15 && queued.progressPct <= 18);

  // Cycle in progress
  const running = computeAutoCycleCountdown(
    { ...baseStatus, cycleInProgress: true },
    'FULL_AUTO',
    now,
  );
  assert.equal(running.visible, true);
  assert.equal(running.status, 'RUNNING_NOW');
  assert.equal(running.formatted, 'LIVE');

  // Due now (nextCycleAtUtc <= now)
  const due = computeAutoCycleCountdown(baseStatus, 'FULL_AUTO', now + 26_000);
  assert.equal(due.visible, true);
  assert.equal(due.status, 'DUE');
  assert.equal(due.formatted, '00:00');

  // Emergency Stop hides countdown even if engineRunning flag was cached true
  const emergency = computeAutoCycleCountdown(baseStatus, 'EMERGENCY_STOP', now);
  assert.equal(emergency.visible, false);
  assert.equal(emergency.status, 'PAUSED');

  // Standby hides countdown
  const standby = computeAutoCycleCountdown(
    { ...baseStatus, engineRunning: false, nextCycleAtUtc: null },
    'PAPER',
    now,
  );
  assert.equal(standby.visible, false);
  assert.equal(standby.formatted, '--');
});

test('PnL chart zoom/pan helpers slice range with anchors, preserve inspected domain, and format ranges', () => {
  const t0 = Date.UTC(2026, 10, 30, 12, 0, 0);
  const pts: PnlHistoryPoint[] = [0, 1, 2, 3, 4, 5].map((i) => ({
    timestampMs: t0 + i * 60_000,
    timestampUtc: new Date(t0 + i * 60_000).toISOString(),
    realizedPnlUsd: i >= 3 ? 120 : 0,
    unrealizedPnlUsd: (i - 2) * 15,
    netPnlUsd: (i >= 3 ? 120 : 0) + (i - 2) * 15,
    totalEquityUsd: 100_000 + (i >= 3 ? 120 : 0) + (i - 2) * 15,
    openPositionsCount: 1,
  }));

  // Single-point bounds pad +/- 60s so D3 zoom always gets non-zero domain
  const singleBounds = computePnlTimeBounds([pts[0]]);
  assert.equal(singleBounds[1] - singleBounds[0], 120_000);

  const multiBounds = computePnlTimeBounds(pts);
  assert.deepEqual(multiBounds, [t0, t0 + 5 * 60_000]);

  // Slice interior [t0+90s .. t0+210s] includes pts[2] and pts[3] for stats,
  // plus pts[1] (left anchor) & pts[4] (right anchor) for seamless clipped SVG lines
  const slice = slicePnlPointsInRange(pts, t0 + 90_000, t0 + 210_000);
  assert.equal(slice.inspectedPoints.length, 2);
  assert.equal(slice.inspectedPoints[0].timestampMs, t0 + 2 * 60_000);
  assert.equal(slice.inspectedPoints[1].timestampMs, t0 + 3 * 60_000);
  assert.equal(slice.renderPoints.length, 4);
  assert.equal(slice.renderPoints[0].timestampMs, t0 + 60_000);
  assert.equal(slice.renderPoints[3].timestampMs, t0 + 4 * 60_000);

  // Sparse gap slice between two points falls back cleanly to surrounding anchors
  const sparse = slicePnlPointsInRange(pts, t0 + 70_000, t0 + 110_000);
  assert.equal(sparse.inspectedPoints.length, 2);
  assert.equal(sparse.inspectedPoints[0].timestampMs, t0 + 60_000);
  assert.equal(sparse.inspectedPoints[1].timestampMs, t0 + 2 * 60_000);

  // Transform recovery keeps exact inspected timestamp range across live window width
  const tx = computeZoomTransformForRange(
    t0,
    t0 + 5 * 60_000,
    t0 + 60_000,
    t0 + 3 * 60_000,
    500,
    computeMaxZoomScale(t0, t0 + 5 * 60_000),
  );
  assert.equal(tx.k, 2.5);
  assert.equal(tx.tx, -250);

  // Formatting intra-day vs multi-day ranges
  assert.equal(
    formatZoomRangeLabel(t0 + 65_000, t0 + 195_000),
    '12:01:05 → 12:03:15 UTC',
  );
  assert.equal(
    formatZoomRangeLabel(t0, t0 + 30 * 60 * 60_000),
    '11/30 12:00 → 12/01 18:00 UTC',
  );
});

test('matchTickerForPosition enforces strict marketType, rejects crossed/UNAVAILABLE quotes, and prefers exact exchange LIVE_EXCHANGE', () => {
  const now = Date.now();
  const baseTk = {
    baseAsset: 'ONDO',
    quoteAsset: 'USDT',
    change24hPct: 2.5,
    high24h: 1.1,
    low24h: 0.9,
    volume24hUsd: 50_000_000,
    openInterestUsd: null,
    fundingRatePct: null,
    spreadBps: 2,
    volatility24hPct: 4,
    rsi14: 55,
    regime: 'BULL' as const,
    liquidityScore: 85,
    sourceLabel: 'Test',
    timestampUtc: now,
    latencyMs: 30,
    tickSize: 0.0001,
    lotSize: 1,
    minOrderUsd: 10,
    maxLeverage: 10,
    tradingStatus: 'TRADING' as const,
  };

  const tickers = [
    {
      ...baseTk,
      symbol: 'ONDO/USDT',
      exchange: 'OKX',
      marketType: 'SPOT' as const,
      lastPrice: 0.99,
      bidPrice: 0.989,
      askPrice: 0.991,
      dataStatus: 'LIVE_EXCHANGE' as const,
    },
    {
      ...baseTk,
      symbol: 'ONDO/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL' as const,
      lastPrice: 1.05,
      bidPrice: 1.06, // crossed book!
      askPrice: 1.04,
      dataStatus: 'LIVE_EXCHANGE' as const,
    },
    {
      ...baseTk,
      symbol: 'ONDO/USDT',
      exchange: 'Bybit',
      marketType: 'PERPETUAL' as const,
      lastPrice: 1.01,
      bidPrice: 1.009,
      askPrice: 1.011,
      dataStatus: 'LIVE_EXCHANGE' as const,
    },
  ];

  // Must NEVER cross SPOT <-> PERPETUAL even if Binance PERPETUAL is crossed
  const perpPos = { symbol: 'ONDO/USDT', marketType: 'PERPETUAL' as const, exchange: 'Binance' };
  const matchedPerp = matchTickerForPosition(perpPos, tickers);
  assert.equal(matchedPerp?.exchange, 'Bybit');
  assert.equal(matchedPerp?.marketType, 'PERPETUAL');
  assert.equal(matchedPerp?.lastPrice, 1.01);

  // When only PERPETUAL exists, SPOT position gets undefined instead of wrong marketType
  const ethOnlyPerp = [
    {
      ...baseTk,
      symbol: 'ETH/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL' as const,
      lastPrice: 3000,
      bidPrice: 2999,
      askPrice: 3001,
      dataStatus: 'LIVE_EXCHANGE' as const,
    },
  ];
  assert.equal(
    matchTickerForPosition({ symbol: 'ETH/USDT', marketType: 'SPOT', exchange: 'OKX' }, ethOnlyPerp),
    undefined,
  );
});

test('evictDynamicPairConfigsPreservingPinned retains pinned open-position pairs across queue overflow', () => {
  const pinned = new Set<string>([makePositionPairKey('ONDO/USDT', 'PERPETUAL')]);
  const configs = [
    { symbol: 'ONDO/USDT', marketType: 'PERPETUAL' as const, exchangeId: 'binance' },
    ...Array.from({ length: 40 }, (_, i) => ({
      symbol: `ALT${i}/USDT`,
      marketType: 'PERPETUAL' as const,
      exchangeId: 'binance',
    })),
  ];

  const pruned = evictDynamicPairConfigsPreservingPinned(configs, pinned, 35);
  assert.equal(pruned.length, 35);
  assert.equal(pruned[0].symbol, 'ONDO/USDT');
  assert.equal(pruned.some((c) => c.symbol === 'ALT0/USDT'), false);
  assert.equal(pruned[pruned.length - 1].symbol, 'ALT39/USDT');
});

test('buildOkxSubscriptionArgs prioritizes dynamic open positions and mergeTickerFeedSnapshots rejects future clock skew', () => {
  const args = buildOkxSubscriptionArgs([], [
    { symbol: 'ONDO/USDT', marketType: 'PERPETUAL' },
    { symbol: 'PEPE/USDT', marketType: 'SPOT' },
  ]);
  assert.equal(args[0].instId, 'ONDO-USDT-SWAP');
  assert.equal(args[1].instId, 'PEPE-USDT');
  assert.ok(args.length <= 30);

  const now = Date.now();
  const baseTk = {
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL' as const,
    bidPrice: 90_000,
    askPrice: 90_010,
    change24hPct: 1,
    high24h: 91_000,
    low24h: 89_000,
    volume24hUsd: 1_000_000_000,
    openInterestUsd: null,
    fundingRatePct: null,
    spreadBps: 1.1,
    volatility24hPct: 2,
    rsi14: 50,
    regime: 'SIDEWAYS' as const,
    liquidityScore: 95,
    dataStatus: 'LIVE_EXCHANGE' as const,
    sourceLabel: 'Test',
    latencyMs: 25,
    tickSize: 0.01,
    lotSize: 0.001,
    minOrderUsd: 10,
    maxLeverage: 20,
    tradingStatus: 'TRADING' as const,
  };

  // Poisoned future timestamp (> now + 5000ms) must NOT block authoritative live tick
  const skewedPrev = [{ ...baseTk, lastPrice: 88_000, timestampUtc: now + 60_000 }];
  const liveIncoming = [{ ...baseTk, lastPrice: 90_005, timestampUtc: now }];
  const merged = mergeTickerFeedSnapshots(skewedPrev, liveIncoming);
  assert.equal(merged[0].lastPrice, 90_005);

  // repricePortfolioAndPositions also obeys strict marketType matching
  const port = {
    mode: 'PAPER' as const,
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 99_000,
    usedMarginUsd: 1_000,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 0,
    dailyPnlPct: 0,
    weeklyPnlPct: 0,
    peakEquityUsd: 100_000,
    currentDrawdownPct: 0,
    winRatePct: 0,
    winCount: 0,
    lossCount: 0,
    totalClosedTrades: 0,
  };
  const spotPos = {
    id: 'POS-SPOT-STRICT',
    symbol: 'BTC/USDT',
    exchange: 'OKX',
    marketType: 'SPOT' as const,
    side: 'LONG' as const,
    quantity: 1,
    entryPrice: 89_000,
    markPrice: 89_500,
    stopLoss: 87_000,
    takeProfit: 95_000,
    leverage: 1,
    marginUsd: 1_000,
    unrealizedPnlUsd: 500,
    unrealizedPnlPct: 50,
    liquidationPrice: null,
    fundingPaidUsd: 0,
    strategyName: 'StrictSpot',
    mode: 'PAPER' as const,
    openedAtUtc: new Date(now).toISOString(),
  };
  const repriced = repricePortfolioAndPositions(port, [spotPos], liveIncoming);
  assert.equal(repriced.positions[0].markPrice, 89_500);
});

test('chartGeometry: anti-overlap solver enforces minimum vertical separation while preserving bounds', () => {
  const solved = resolveAxisLabelsNonOverlapping(
    [
      {
        id: 'mark',
        anchorY: 160,
        priority: 100,
        text: '0.2722',
        color: '#fb7185',
        bgColor: '#4c0519',
        borderColor: '#fb7185',
      },
      {
        id: 'entry',
        anchorY: 161,
        priority: 90,
        text: '0.2721',
        color: '#22d3ee',
        bgColor: '#083344',
        borderColor: '#06b6d4',
      },
      {
        id: 'longLiq',
        anchorY: 164,
        priority: 70,
        text: '0.2705',
        color: '#fbbf24',
        bgColor: '#451a03',
        borderColor: '#f59e0b',
      },
      {
        id: 'shortLiq',
        anchorY: 158,
        priority: 70,
        text: '0.2730',
        color: '#c084fc',
        bgColor: '#2e1065',
        borderColor: '#a855f7',
      },
    ],
    20,
    240,
    20,
  );

  assert.equal(solved.length, 4);
  for (let i = 1; i < solved.length; i += 1) {
    assert.ok(
      solved[i].resolvedY - solved[i - 1].resolvedY >= 19.99,
      `Labels overlapped: ${solved[i - 1].id}=${solved[i - 1].resolvedY} vs ${solved[i].id}=${solved[i].resolvedY}`,
    );
    assert.ok(solved[i].resolvedY >= 20 && solved[i].resolvedY <= 240);
  }
});

test('chartGeometry: computes nice ticks, EMA/VWAP curves, domain bounds, and order R:R geometry accurately', () => {
  const baseTs = 1_760_000_000_000;
  const candles = Array.from({ length: 24 }, (_, idx) => {
    const open = 0.27 + idx * 0.0005;
    const close = open + (idx % 2 === 0 ? 0.0008 : -0.0003);
    return {
      timestamp: baseTs + idx * 3600_000,
      open,
      high: Math.max(open, close) + 0.001,
      low: Math.min(open, close) - 0.0009,
      close,
      volume: 120_000 + idx * 5_000,
    };
  });

  const ema9 = computeEmaSeries(candles.map((c) => c.close), 9);
  const vwap = computeCandleVwapSeries(candles);
  assert.equal(ema9.length, candles.length);
  assert.equal(vwap.length, candles.length);
  assert.ok(Number.isFinite(ema9[ema9.length - 1]));
  assert.ok(Number.isFinite(vwap[vwap.length - 1]));

  const domain = computeChartPriceDomain({
    candles,
    livePrice: 0.281,
    entryPrice: 0.275,
    stopLoss: 0.27,
    takeProfit: 0.287,
    longLiqZone: 0.268,
    shortLiqZone: 0.289,
    includeLevels: true,
    includeLiqZones: true,
  });

  assert.ok(domain.yMin < 0.268);
  assert.ok(domain.yMax > 0.289);
  assert.ok(domain.ticks.length >= 3);
  const nice = computeNicePriceTicks(0.264, 0.295, 6);
  assert.ok(nice.length >= 4);

  const summary = computeOrderGeometrySummary({
    entryPrice: 0.275,
    stopLoss: 0.27,
    takeProfit: 0.287,
    livePrice: 0.281,
  });
  assert.equal(summary.hasSetup, true);
  assert.equal(summary.side, 'LONG');
  assert.ok(summary.rrRatio !== null && Math.abs(summary.rrRatio - 2.4) < 0.05);
  assert.equal(formatCompactVolume(2_450_000), '2.45M');

  const depth = computeOrderBookDepthLevels(
    [
      { price: 100.5, quantity: 2, totalUsd: 201 },
      { price: 101.0, quantity: 4, totalUsd: 404 },
    ],
    [
      { price: 100.0, quantity: 3, totalUsd: 300 },
      { price: 99.5, quantity: 10, totalUsd: 995 },
    ],
    6,
  );
  // Asks reversed so best ask (100.5) is closest to mid at bottom of ask list
  assert.equal(depth.asks[depth.asks.length - 1].price, 100.5);
  assert.equal(depth.bids[0].price, 100.0);
  assert.equal(depth.bids[1].depthPct, 100);

  assert.equal(
    computeRMultipleTpPrice({
      entryPrice: 100,
      stopLoss: 96,
      side: 'LONG',
      rrMultiplier: 2,
    }),
    108,
  );
  assert.equal(
    computeRMultipleTpPrice({
      entryPrice: 100,
      stopLoss: 104,
      side: 'SHORT',
      rrMultiplier: 2.5,
    }),
    90,
  );
});

test('Quant V2 Adaptive Kalman Filter separates sustained trend impulse from equilibrium', () => {
  const now = Date.now();
  const trendingUp: Candle[] = Array.from({ length: 48 }, (_, i) => {
    const close = 100 * Math.pow(1.0055, i);
    const open = close * 0.996;
    return {
      timestamp: now - (48 - i) * 3600_000,
      open,
      high: close * 1.003,
      low: open * 0.997,
      close,
      volume: 1000 + i * 20,
    };
  });

  const kalmanUp = computeAdaptiveKalmanFilter(trendingUp);
  assert.equal(kalmanUp.regimeSignal, 'IMPULSE_UP');
  assert.ok(kalmanUp.velocityPctPerBar > 0.25);
  assert.ok(kalmanUp.filteredPrice > 100);

  const flatSeries: Candle[] = Array.from({ length: 48 }, (_, i) => {
    const close = 100 + (i % 2 === 0 ? 0.12 : -0.12);
    return {
      timestamp: now - (48 - i) * 3600_000,
      open: 100,
      high: 100.25,
      low: 99.75,
      close,
      volume: 1000,
    };
  });

  const kalmanFlat = computeAdaptiveKalmanFilter(flatSeries);
  assert.equal(kalmanFlat.regimeSignal, 'EQUILIBRIUM');
  assert.ok(Math.abs(kalmanFlat.velocityPctPerBar) < 0.08);
});

test('Quant V2 Garman-Klass volatility detects quiet compression vs extreme tail shock', () => {
  const now = Date.now();
  const compressed: Candle[] = Array.from({ length: 45 }, (_, i) => {
    // Wide volatile baseline in first 33 bars, very narrow compressed bars in last 12
    const spread = i < 33 ? 0.032 : 0.004;
    const base = 200;
    return {
      timestamp: now - (45 - i) * 3600_000,
      open: base,
      high: base * (1 + spread),
      low: base * (1 - spread),
      close: base * (1 + (i % 2 === 0 ? 0.001 : -0.001)),
      volume: 5000,
    };
  });

  const gkComp = computeGarmanKlassVolatility(compressed);
  assert.equal(gkComp.volRegime, 'COMPRESSION');
  assert.ok(gkComp.expansionRatio < 0.78);

  const shockSeries: Candle[] = Array.from({ length: 45 }, (_, i) => {
    const spread = i < 35 ? 0.008 : 0.065;
    const base = 200;
    return {
      timestamp: now - (45 - i) * 3600_000,
      open: base,
      high: base * (1 + spread),
      low: base * (1 - spread),
      close: base * (1 + (i >= 35 ? 0.03 : 0.002)),
      volume: 8000,
    };
  });

  const gkShock = computeGarmanKlassVolatility(shockSeries);
  assert.equal(gkShock.volRegime, 'EXTREME_SHOCK');
  assert.ok(gkShock.expansionRatio >= 1.85);
});

test('Quant V2 VPIN & L2 Weighted Micro-Price captures order-flow toxicity and bid skew', () => {
  const now = Date.now();
  // Balanced flow alternating high/low closes
  const cleanCandles: Candle[] = Array.from({ length: 24 }, (_, i) => ({
    timestamp: now - (24 - i) * 3600_000,
    open: 150,
    high: 152,
    low: 148,
    close: i % 2 === 0 ? 151.6 : 148.4,
    volume: 2000,
  }));

  const obBidHeavy: OrderBookSnapshot = {
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    bids: [
      { price: 149.9, quantity: 90, totalUsd: 13491 },
      { price: 149.8, quantity: 60, totalUsd: 8988 },
      { price: 149.7, quantity: 50, totalUsd: 7485 },
    ],
    asks: [
      { price: 150.1, quantity: 10, totalUsd: 1501 },
      { price: 150.2, quantity: 15, totalUsd: 2253 },
      { price: 150.3, quantity: 20, totalUsd: 3006 },
    ],
    imbalanceRatio: 0.55,
    spreadBps: 13.3,
    dataStatus: 'LIVE_EXCHANGE',
    timestampUtc: now,
  };

  const vpinClean = computeVpinAndMicroPrice(cleanCandles, obBidHeavy);
  assert.equal(vpinClean.toxicityRegime, 'CLEAN_FLOW');
  assert.ok(vpinClean.vpinScore < 0.45);
  // Weighted Micro-Price = (150.1*90 + 149.9*10)/100 = 150.08 > mid 150.00 -> positive skew bps
  assert.ok(Math.abs(vpinClean.microPrice - 150.08) < 0.02);
  assert.ok(vpinClean.microPriceSkewBps > 4);
  assert.ok(vpinClean.bookDepthSlopeRatio > 3);

  // One-sided aggressive selling on every bar -> high VPIN toxic flow
  const toxicCandles: Candle[] = Array.from({ length: 24 }, (_, i) => ({
    timestamp: now - (24 - i) * 3600_000,
    open: 150,
    high: 150.5,
    low: 144,
    close: 144.1,
    volume: 5000,
  }));
  const vpinToxic = computeVpinAndMicroPrice(toxicCandles, obBidHeavy);
  assert.equal(vpinToxic.toxicityRegime, 'TOXIC_FLOW');
  assert.ok(vpinToxic.vpinScore >= 0.68);
});

test('Quant V2 Symmetric CUSUM filter detects structural breakouts and integrates with Snapshot + Pipeline', () => {
  const now = Date.now();
  // 34 steady bars followed by sharp 3-bar structural bullish surge
  const candles: Candle[] = Array.from({ length: 38 }, (_, i) => {
    const base = i < 34 ? 100 + Math.sin(i * 0.4) * 0.25 : 100 + (i - 33) * 1.9;
    return {
      timestamp: now - (38 - i) * 3600_000,
      open: base * 0.996,
      high: base * 1.005,
      low: base * 0.994,
      close: base,
      volume: 3500,
    };
  });

  const cusum = computeCusumStructuralBreak(candles, 2.0);
  assert.equal(cusum.breakSignal, 'BULLISH_BREAK');
  assert.ok(cusum.barsSinceBreak !== null && cusum.barsSinceBreak <= 3);

  const ticker: MarketTicker = {
    symbol: 'AVAX/USDT',
    baseAsset: 'AVAX',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: candles[candles.length - 1].close,
    bidPrice: candles[candles.length - 1].close * 0.9997,
    askPrice: candles[candles.length - 1].close * 1.0003,
    spreadBps: 6,
    change24hPct: 7.2,
    high24h: candles[candles.length - 1].close * 1.01,
    low24h: 98,
    volume24hUsd: 180_000_000,
    volatility24hPct: 4.5,
    rsi14: 61,
    regime: 'BULL',
    liquidityScore: 90,
    fundingRatePct: 0.01,
    openInterestUsd: 75_000_000,
    latencyMs: 18,
    tickSize: 0.01,
    lotSize: 0.1,
    minOrderUsd: 5,
    maxLeverage: 50,
    tradingStatus: 'TRADING',
    dataStatus: 'LIVE_EXCHANGE',
    sourceLabel: 'Binance Perp LIVE',
    timestampUtc: now,
  };

  const ob: OrderBookSnapshot = {
    symbol: 'AVAX/USDT',
    exchange: 'Binance',
    bids: [
      { price: ticker.bidPrice, quantity: 400, totalUsd: 400 * ticker.bidPrice },
      { price: ticker.bidPrice * 0.999, quantity: 500, totalUsd: 500 * ticker.bidPrice },
      { price: ticker.bidPrice * 0.998, quantity: 600, totalUsd: 600 * ticker.bidPrice },
    ],
    asks: [
      { price: ticker.askPrice, quantity: 180, totalUsd: 180 * ticker.askPrice },
      { price: ticker.askPrice * 1.001, quantity: 200, totalUsd: 200 * ticker.askPrice },
      { price: ticker.askPrice * 1.002, quantity: 220, totalUsd: 220 * ticker.askPrice },
    ],
    imbalanceRatio: 0.35,
    spreadBps: 6,
    dataStatus: 'LIVE_EXCHANGE',
    timestampUtc: now,
  };

  const v2 = computeQuantAlgorithmsV2Snapshot({ candles, orderBook: ob, ticker });
  assert.equal(v2.institutionalSignalBias, 'BULLISH');
  assert.equal(v2.adverseSelectionRisk, 'LOW');

  const snap = computeQuantIntelligenceSnapshot({
    candles,
    orderBook: ob,
    ticker,
    winProbability: 0.58,
    riskReward: 2.2,
    riskConfig: DEFAULT_RISK_CONFIG,
    accountEquityUsd: 25_000,
  });
  assert.ok(snap.quantV2);
  assert.equal(snap.quantV2.cusum.breakSignal, 'BULLISH_BREAK');

  const signal = runMultiAgentDecisionPipeline({
    ticker,
    candles,
    orderBook: ob,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: {
      tradingMode: 'PAPER',
      accountEquityUsd: 25_000,
      availableBalanceUsd: 24_000,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      currentDrawdownPct: 0,
      openPositions: [],
      recentIdempotencyKeys: [],
    },
    agents: createInitialAgentRegistry(new Date(now).toISOString()),
  });

  assert.ok(signal.quantIntel?.quantV2);
  const obVote = signal.agentVotes.find((v) => v.agentId === 'ORDER_BOOK_LIQUIDITY');
  const quantVote = signal.agentVotes.find((v) => v.agentId === 'QUANT_AI');
  assert.ok(obVote?.rationale.includes('VPIN='));
  assert.ok(quantVote?.rationale.includes('Kalman='));
});




