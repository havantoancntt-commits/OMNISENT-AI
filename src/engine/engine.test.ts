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
import {
  benchmarkAllStrategies,
  getTimeframeHours,
  optimizeStrategyWalkForward,
  runBacktest,
  selectEmpiricalWinningBacktest,
} from './backtester.ts';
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
  computeCandleVwapBands,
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
import {
  computeConformalCalibration,
  computeCouncilMetaWeights,
  computeCrossExchangeBasisRadar,
  computePortfolioTailRisk,
  computeSmartExecutionRoutePlan,
} from './institutionalAlphaV3.ts';
import {
  buildMarketSetupSignature,
  cosineSimilarity,
  rankSimilarMemoryRecords,
  summarizeAnalogEdge,
} from './vectorMemory.ts';
import {
  base64ToInt16Pcm,
  computeAudioRmsLevel,
  downsampleFloat32,
  float32ToInt16Pcm,
  int16PcmToBase64,
  int16PcmToFloat32,
} from './pcmAudio.ts';
import { buildDeepVerifiedOpportunity } from './marketScreener.ts';
import {
  computeRealOiChangePct,
  computeSpotOiFundingDivergence,
} from './spotOiDivergence.ts';
import {
  analyzeL2SpoofAndWalls,
  computeMarketWideCapitalFlow,
  computeWhaleCapitalFlow,
} from './whaleCapitalFlow.ts';
import { computeAdaptiveConfluenceLiveSnapshot } from './adaptiveConfluence.ts';
import {
  classifyBacktestSurvival,
  computeDynamicProfitAllocation,
  evaluateStrategyHealthFromOutcomes,
  filterViableBacktestEntries,
} from './strategyPruner.ts';
import {
  computeCrossAssetRelativeAlpha,
  computeInstitutionalEdgeMatrix,
} from './macroAlphaMoat.ts';
import {
  easeOutCubicProgress,
  interpolateNumericStep,
} from './realtimeCharts.ts';
import { PaperSimulatedExecutionAdapter } from '../../server/executionAdapter.ts';
import type {
  Candle,
  DerivativeOiPoint,
  ExchangeTradePrint,
  MarketTicker,
  OrderBookSnapshot,
  PnlHistoryPoint,
  PortfolioSummary,
  Position,
  RiskContext,
  TradingSignal,
  WhalePositioningRatioPoint,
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
      strategyId: 'KALMAN_CUSUM_MOMENTUM',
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
      strategyId: 'KALMAN_CUSUM_MOMENTUM',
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
      strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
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

  assert.equal(STRATEGY_CATALOG.length, 4);
  assert.equal(STRATEGY_CATALOG[0].id, 'ADAPTIVE_CONFLUENCE_ALPHA');
  assert.deepEqual(
    STRATEGY_CATALOG.map((s) => s.id),
    [
      'ADAPTIVE_CONFLUENCE_ALPHA',
      'KALMAN_CUSUM_MOMENTUM',
      'QUANT_LIQUIDITY_REVERSION',
      'INSTITUTIONAL_ALPHA_ENSEMBLE',
    ],
  );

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

  // Verify benchmarkAllStrategies compares all 4 institutional strategies and identifies highest win rate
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
  assert.equal(bm.entries.length, 4);
  assert.equal(bm.entries[0].rank, 1);
  assert.equal(bm.entries[3].rank, 4);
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

test('Adaptive Alpha v5 enforces 4H HTF alignment, Expectancy (EV), and bounded conviction sizing', async () => {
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
      strategyName: 'Adaptive Confluence Alpha v5',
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
        strategyName: 'Adaptive Confluence Alpha v5',
        regimeMode: 'TREND_PULLBACK',
        direction: 'LONG',
        confluenceScore: 86,
        bullScore: 86,
        bearScore: 18,
        passedFactors: 5,
        totalFactors: 5,
        shockVeto: false,
        stopAtrMult: 1.65,
        tpAtrMult: 2.55,
        breakevenTriggerR: 0.55,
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
  assert.equal(enStrategies.length, 4);
  assert.equal(viStrategies.length, 4);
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
    minExpectedValueR: 0.01,
    minWinProbability: 0.2,
  });
  assert.equal(clamped.scanIntervalSeconds, 15);
  assert.equal(clamped.minRiskReward, 1.5);
  assert.equal(clamped.maxTradesPerHour, 12);
  assert.equal(clamped.minConfluenceScore, 64);
  assert.equal(clamped.minExpectedValueR, 0.1);
  assert.equal(clamped.minWinProbability, 0.51);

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
    strategyName: 'Adaptive Alpha v5',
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
      strategyName: 'Adaptive Confluence Alpha v5',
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

test('28. Continuous Smart Execution: Live 3-Stage Trailing Lifecycle, L2 Consensus Tolerance & 2-Tier Precision Continuity', () => {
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

  // +0.98R (0.2098) -> arms breakeven at +0.95R (+0.20R above entry = 0.202)
  const stage1 = evaluateLivePositionLifecycle({
    position: basePos,
    markPrice: 0.2098,
    canEvaluateTriggers: true,
  });
  assert.equal(stage1.closed, false);
  assert.equal(stage1.trailingStage, 'BREAKEVEN_ARMED');
  assert.ok(stage1.nextStopLoss > basePos.entryPrice);

  // +1.40R (0.214) -> advances SL to +0.65R (0.2065)
  const stage2Pos: Position = { ...basePos, stopLoss: stage1.nextStopLoss };
  const stage2 = evaluateLivePositionLifecycle({
    position: stage2Pos,
    markPrice: 0.214,
    canEvaluateTriggers: true,
  });
  assert.equal(stage2.closed, false);
  assert.equal(stage2.trailingStage, 'STEP_LOCK_055R');
  assert.ok(stage2.nextStopLoss >= 0.206);

  // +1.90R (0.219) -> advances SL to 60% Chandelier lock (~0.2114)
  const stage3Pos: Position = { ...stage2Pos, stopLoss: stage2.nextStopLoss };
  const stage3 = evaluateLivePositionLifecycle({
    position: stage3Pos,
    markPrice: 0.219,
    canEvaluateTriggers: true,
  });
  assert.equal(stage3.closed, false);
  assert.equal(stage3.trailingStage, 'CHANDELIER_55PCT');
  assert.ok(stage3.nextStopLoss > 0.211);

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

  // 3) 2-Tier Precision Continuity rejects coin-flips/noise/counter-trend/EXTREME_SHOCK while scaling genuine setups defensively (0.75x)
  const cfg = {
    ...DEFAULT_AUTO_EXECUTION_CONFIG,
    enabled: true,
    executionMode: 'FULL_AUTO' as const,
  };
  const precisionSignal: TradingSignal = {
    ...consensusSignal,
    direction: 'LONG',
    state: 'APPROVED',
    stopLoss: Number((lastPrice * 0.97).toFixed(4)),
    takeProfitLevels: [Number((lastPrice * 1.035).toFixed(4)), Number((lastPrice * 1.055).toFixed(4))],
    riskReward: 1.83,
    expectedValueR: 0.17,
    htfAlignment: 'ALIGNED_BULL',
    recommendedRiskPct: 0.6,
    quantAlpha: {
      confluenceScore: 70,
      edgeScore: 68,
      regimeWeight: 0.65,
      longScore: 70,
      shortScore: 28,
      factors: [],
      atr14: lastPrice * 0.018,
      stopDistanceAtrMult: 1.6,
      targetDistanceAtrMult: 2.5,
      recommendedLeverage: 2,
    } as any,
    quantIntel: {
      hurst: {
        hurstExponent: 0.59,
        efficiencyRatio: 0.45,
        regimeClass: 'TRENDING_PERSISTENT',
        sampleBars: 40,
      },
      microstructure: {
        squeezeState: 'NORMAL',
        squeezeCompressionRatio: 0.6,
        vwapPrice: lastPrice * 0.995,
        vwapZScore: 0.4,
        signedVolumeDeltaPct: 12,
        orderBookImbalancePct: -8,
        orderFlowBias: 'ALIGNED_BULL',
        fvgSignal: 'NONE',
        liquiditySweep: 'NONE',
      },
      kelly: {
        winProbabilityUsed: 0.54,
        payoffRatio: 1.83,
        fullKellyPct: 2.1,
        quarterKellyPct: 0.52,
        volAdjustedRiskPct: 0.6,
        recommendedMarginUsd: 800,
        positiveEdge: true,
      },
      compositeEdgeScore: 69,
      computedAtUtc: new Date(nowMs).toISOString(),
    },
  };
  const precisionOpp = {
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
    confluenceScore: 70,
    htfAlignment: 'ALIGNED_BULL' as const,
    expectedValueR: 0.17,
    riskReward: 1.83,
    recommendedRiskPct: 0.6,
    entryPrice: lastPrice,
    stopLoss: precisionSignal.stopLoss,
    takeProfit: precisionSignal.takeProfitLevels[1],
    backtestWinRatePct: null,
    backtestProfitFactor: null,
    backtestReturnPct: null,
    backtestTradesCount: 0,
    compositeAlphaScore: 75,
    reasoningSummary: 'Precision continuation setup',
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

  // Fails strict Core 9-Gate (confluence 70 < 74, EV 0.17 < 0.22, WinProb 54% < 56%)
  const coreCheck = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: precisionOpp,
    ticker: trendTicker,
    signal: precisionSignal,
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

  // Passes Precision Continuity with 0.75x scaled risk (0.6 * 0.75 = 0.45%)
  const precisionCheck = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: precisionOpp,
    ticker: trendTicker,
    signal: precisionSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    allowTacticalFallback: true,
    nowMs,
  });
  assert.equal(precisionCheck.passed, true);
  assert.equal(precisionCheck.executionTier, 'PRECISION_CONTINUITY');
  assert.equal(precisionCheck.effectiveRiskPct, 0.45);

  // Coin-flip / RANDOM_WALK_NOISE / COUNTER_TREND / EXTREME_SHOCK must be REJECTED even in Precision Continuity
  const randomWalkReject = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: precisionOpp,
    ticker: trendTicker,
    signal: {
      ...precisionSignal,
      quantIntel: {
        ...precisionSignal.quantIntel!,
        hurst: { ...precisionSignal.quantIntel!.hurst, hurstExponent: 0.49, regimeClass: 'RANDOM_WALK_NOISE' },
      },
    },
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    allowTacticalFallback: true,
    nowMs,
  });
  assert.equal(randomWalkReject.passed, false);

  const counterTrendReject = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: { ...precisionOpp, htfAlignment: 'COUNTER_TREND' },
    ticker: trendTicker,
    signal: { ...precisionSignal, htfAlignment: 'COUNTER_TREND' },
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    allowTacticalFallback: true,
    nowMs,
  });
  assert.equal(counterTrendReject.passed, false);

  const lowWinReject = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'FULL_AUTO',
    opportunity: precisionOpp,
    ticker: trendTicker,
    signal: {
      ...precisionSignal,
      quantIntel: {
        ...precisionSignal.quantIntel!,
        kelly: { ...precisionSignal.quantIntel!.kelly, winProbabilityUsed: 0.49 },
      },
    },
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    allowTacticalFallback: true,
    nowMs,
  });
  assert.equal(lowWinReject.passed, false);

  // Even Precision Continuity must NEVER bypass EMERGENCY_STOP
  const emergencyPrecision = evaluateAutoExecutionCandidate({
    config: cfg,
    tradingMode: 'EMERGENCY_STOP',
    opportunity: precisionOpp,
    ticker: trendTicker,
    signal: precisionSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: portfolioSummary,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    allowTacticalFallback: true,
    nowMs,
  });
  assert.equal(emergencyPrecision.passed, false);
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
    strategyName: 'Adaptive Alpha v5',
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

test('Institutional Alpha V3: Adaptive Conformal Calibration widens bands in EXTREME_SHOCK and tightens in TRENDING_PERSISTENT', () => {
  const now = Date.now();
  const trendCandles: Candle[] = Array.from({ length: 40 }, (_, i) => {
    const close = 100 + i * 0.8;
    return {
      timestamp: now - (40 - i) * 3600_000,
      open: close - 0.5,
      high: close + 0.3,
      low: close - 0.6,
      close,
      volume: 2400,
    };
  });
  const choppyCandles: Candle[] = Array.from({ length: 40 }, (_, i) => {
    const dir = i % 2 === 0 ? 1 : -1;
    const close = 100 + dir * 4.5;
    return {
      timestamp: now - (40 - i) * 3600_000,
      open: 100 - dir * 3.5,
      high: 106,
      low: 94,
      close,
      volume: 4200,
    };
  });

  const trendingOutcomes = Array.from({ length: 14 }, (_, i) => ({
    symbol: 'BTC/USDT',
    pnlUsd: i % 5 === 0 ? -40 : 120,
    rMultiple: i % 5 === 0 ? -0.5 : 1.8,
  }));

  const trendConf = computeConformalCalibration({
    rawWinProb: 0.62,
    candles: trendCandles,
    hurst: {
      hurstExponent: 0.64,
      efficiencyRatio: 0.72,
      regimeClass: 'TRENDING_PERSISTENT',
      sampleBars: 40,
    },
    quantV2: {
      kalman: {
        filteredPrice: 131,
        velocityPctPerBar: 0.12,
        innovationZScore: 0.6,
        trendStrengthSigma: 2.1,
        regimeSignal: 'IMPULSE_UP',
      },
      garmanKlass: {
        shortVolPct: 0.42,
        baselineVolPct: 0.44,
        annualizedVolPct: 39,
        expansionRatio: 0.95,
        volRegime: 'NORMAL',
      },
      vpinMicro: {
        vpinScore: 0.28,
        toxicityRegime: 'CLEAN_FLOW',
        bucketCount: 24,
        microPrice: 131.2,
        microPriceSkewBps: 7.6,
        bookDepthSlopeRatio: 1.4,
      },
      cusum: { posCusum: 1.1, negCusum: 0, thresholdSigma: 2, breakSignal: 'NONE', barsSinceBreak: null },
      institutionalSignalBias: 'BULLISH',
      adverseSelectionRisk: 'LOW',
      edgeDeltaScore: 6,
    },
    closedOutcomes: trendingOutcomes,
  });

  const shockConf = computeConformalCalibration({
    rawWinProb: 0.62,
    candles: choppyCandles,
    hurst: {
      hurstExponent: 0.5,
      efficiencyRatio: 0.18,
      regimeClass: 'RANDOM_WALK_NOISE',
      sampleBars: 40,
    },
    quantV2: {
      kalman: {
        filteredPrice: 100,
        velocityPctPerBar: -0.15,
        innovationZScore: -2.4,
        trendStrengthSigma: 1.1,
        regimeSignal: 'MEAN_REVERTING_EXTREME',
      },
      garmanKlass: {
        shortVolPct: 1.9,
        baselineVolPct: 0.62,
        annualizedVolPct: 112,
        expansionRatio: 3.06,
        volRegime: 'EXTREME_SHOCK',
      },
      vpinMicro: {
        vpinScore: 0.84,
        toxicityRegime: 'TOXIC_FLOW',
        bucketCount: 24,
        microPrice: 99.6,
        microPriceSkewBps: -40,
        bookDepthSlopeRatio: 0.5,
      },
      cusum: { posCusum: 0, negCusum: 2.8, thresholdSigma: 2, breakSignal: 'BEARISH_BREAK', barsSinceBreak: 0 },
      institutionalSignalBias: 'NEUTRAL',
      adverseSelectionRisk: 'HIGH',
      edgeDeltaScore: -6,
    },
    closedOutcomes: [{ pnlUsd: -150 }, { pnlUsd: -90 }, { pnlUsd: 30 }],
  });

  assert.equal(trendConf.calibrationStatus, 'CONVERGED');
  assert.equal(shockConf.calibrationStatus, 'EXPANDING_BAND');
  assert.ok(shockConf.uncertaintyWidthPct > trendConf.uncertaintyWidthPct + 6);
  assert.ok(shockConf.conformalLeverageScale < trendConf.conformalLeverageScale);
  assert.ok(trendConf.lowerBoundPct <= trendConf.calibratedWinProbPct);
  assert.ok(trendConf.calibratedWinProbPct <= trendConf.upperBoundPct);
});

test('Institutional Alpha V3: Cross-Exchange Lead-Lag & Basis Radar flags single-venue outlier (>45 bps) and guards pipeline', () => {
  const now = Date.now();
  const binancePerp = makeValidTicker({
    symbol: 'ETH/USDT',
    baseAsset: 'ETH',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 3006.0,
    bidPrice: 3005.8,
    askPrice: 3006.2,
    spreadBps: 1.3,
    latencyMs: 16,
    fundingRatePct: 0.012,
    timestampUtc: now,
  });
  const bybitPerp = makeValidTicker({
    symbol: 'ETH/USDT',
    baseAsset: 'ETH',
    exchange: 'Bybit',
    marketType: 'PERPETUAL',
    lastPrice: 3005.0,
    bidPrice: 3004.5,
    askPrice: 3005.5,
    spreadBps: 3.3,
    latencyMs: 28,
    fundingRatePct: 0.01,
    timestampUtc: now,
  });
  const okxSpot = makeValidTicker({
    symbol: 'ETH/USDT',
    baseAsset: 'ETH',
    exchange: 'OKX',
    marketType: 'SPOT',
    lastPrice: 3000.0,
    bidPrice: 2999.6,
    askPrice: 3000.4,
    spreadBps: 2.6,
    fundingRatePct: null,
    latencyMs: 32,
    timestampUtc: now,
  });
  const outlierSpot = makeValidTicker({
    symbol: 'ETH/USDT',
    baseAsset: 'ETH',
    exchange: 'Kraken',
    marketType: 'SPOT',
    lastPrice: 3045.0, // +131 bps above ~3005.5 median -> outlier!
    bidPrice: 3044.0,
    askPrice: 3046.0,
    spreadBps: 6.5,
    fundingRatePct: null,
    latencyMs: 65,
    timestampUtc: now,
  });

  const allTickers = [binancePerp, bybitPerp, okxSpot, outlierSpot];
  const normalRadar = computeCrossExchangeBasisRadar({
    activeTicker: binancePerp,
    allTickers,
  });
  assert.ok(normalRadar);
  assert.equal(normalRadar.venueCount, 4);
  assert.equal(normalRadar.leadVenue, 'Binance Perp');
  assert.equal(normalRadar.singleVenueOutlier, false);
  assert.ok(normalRadar.leadLagSpreadBps > 140);
  assert.ok(normalRadar.spotPerpBasisBps !== null);

  const outlierRadar = computeCrossExchangeBasisRadar({
    activeTicker: outlierSpot,
    allTickers,
  });
  assert.ok(outlierRadar);
  assert.equal(outlierRadar.singleVenueOutlier, true);

  // Multi-agent pipeline detects outlier divergence and rejects compromised active feed
  const candles = makeTestCandles('ETH/USDT', 3080, 120, 3600_000, now).map((c, idx, arr) =>
    idx === arr.length - 1 ? { ...c, close: 3080, high: 3085, low: 3075 } : c,
  );
  const ob: OrderBookSnapshot = {
    symbol: 'ETH/USDT',
    exchange: 'Kraken',
    timestampUtc: now,
    bids: [{ price: 3079.5, quantity: 20, totalUsd: 61590 }],
    asks: [{ price: 3080.5, quantity: 20, totalUsd: 61610 }],
    spreadBps: 3.2,
    imbalanceRatio: 0.1,
    dataStatus: 'LIVE_EXCHANGE',
  };
  const compromisedKraken = {
    ...outlierSpot,
    lastPrice: 3080,
    bidPrice: 3079.5,
    askPrice: 3080.5,
  };
  const guardedSignal = runMultiAgentDecisionPipeline({
    ticker: compromisedKraken,
    candles,
    orderBook: ob,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    agents: createInitialAgentRegistry(new Date(now).toISOString()),
    allTickers: [binancePerp, bybitPerp, okxSpot, compromisedKraken],
  });
  assert.equal(guardedSignal.state, 'REJECTED');
  assert.equal(guardedSignal.quantIntel?.crossExchangeRadar?.singleVenueOutlier, true);
  assert.ok(
    guardedSignal.conflictsDetected.some(
      (c) => c.includes('lệch giá sàn đơn lẻ') || c.includes('45 bps'),
    ),
  );
});

test('Institutional Alpha V3: VPIN Smart Execution Router slices around Micro-Price, saves slippage, and records telemetry', () => {
  const now = Date.now();
  const orderBook: OrderBookSnapshot = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    timestampUtc: now,
    bids: [
      { price: 59995, quantity: 12, totalUsd: 719940 },
      { price: 59990, quantity: 10, totalUsd: 599900 },
    ],
    asks: [
      { price: 60005, quantity: 3, totalUsd: 180015 },
      { price: 60010, quantity: 6, totalUsd: 360060 },
    ],
    spreadBps: 4.5,
    imbalanceRatio: 0.6,
    dataStatus: 'LIVE_EXCHANGE',
  };

  const toxicQuantV2 = {
    kalman: {
      filteredPrice: 60000,
      velocityPctPerBar: 0.02,
      innovationZScore: 0.3,
      trendStrengthSigma: 1.5,
      regimeSignal: 'IMPULSE_UP' as const,
    },
    garmanKlass: {
      shortVolPct: 0.62,
      baselineVolPct: 0.5,
      annualizedVolPct: 48,
      expansionRatio: 1.24,
      volRegime: 'NORMAL' as const,
    },
    vpinMicro: {
      vpinScore: 0.84,
      toxicityRegime: 'TOXIC_FLOW' as const,
      bucketCount: 24,
      microPrice: 60003,
      microPriceSkewBps: 5,
      bookDepthSlopeRatio: 2.1,
    },
    cusum: { posCusum: 0.8, negCusum: 0, thresholdSigma: 2, breakSignal: 'NONE' as const, barsSinceBreak: null },
    institutionalSignalBias: 'BULLISH' as const,
    adverseSelectionRisk: 'HIGH' as const,
    edgeDeltaScore: 3,
  };

  const directPlan = computeSmartExecutionRoutePlan({
    orderRequest: {
      symbol: 'BTC/USDT',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      quantity: 0.05,
    },
    orderBook,
    quantV2: toxicQuantV2,
    requestedRoute: 'DIRECT',
  });

  const smartPlan = computeSmartExecutionRoutePlan({
    orderRequest: {
      symbol: 'BTC/USDT',
      marketType: 'PERPETUAL',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      quantity: 0.05,
    },
    orderBook,
    quantV2: toxicQuantV2,
    requestedRoute: 'SMART_SLICED',
  });

  assert.equal(directPlan.sliceCount, 1);
  assert.equal(smartPlan.routeMode, 'SMART_SLICED');
  assert.equal(smartPlan.vpinGuardState, 'PAUSED_TOXIC');
  assert.equal(smartPlan.sliceCount, 4);
  assert.equal(smartPlan.slices.reduce((s, x) => s + x.qtyPct, 0), 100);
  assert.ok(smartPlan.slices.every((s) => s.orderType === 'LIMIT'));
  assert.ok(smartPlan.expectedSlippageBps < directPlan.expectedSlippageBps);
  assert.ok(smartPlan.estimatedSavingsBps > 0);

  // PaperSimulatedExecutionAdapter uses smartPlan micro-price, lower slippage & LIMIT fee on PAUSED_TOXIC
  const adapter = new PaperSimulatedExecutionAdapter();
  const baseOrder = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL' as const,
    side: 'LONG' as const,
    orderType: 'MARKET' as const,
    entryPrice: 60000,
    stopLoss: 59000,
    takeProfit: 62500,
    leverage: 2,
    idempotencyKey: 'smart-slice-test-1',
    dataStatus: 'LIVE_EXCHANGE' as const,
    tickerTimestampUtc: now,
    executionRoute: 'SMART_SLICED' as const,
    nowMs: now,
  };
  const directFill = adapter.executeOrder({
    orderRequest: { ...baseOrder, executionRoute: 'DIRECT', idempotencyKey: 'direct-test-1' },
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    actor: 'TEST',
    smartPlan: directPlan,
  });
  const smartFill = adapter.executeOrder({
    orderRequest: baseOrder,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    actor: 'TEST',
    smartPlan,
  });

  assert.equal(smartFill.ok, true, smartFill.error);
  assert.equal(smartFill.orderRecord.executionRoute, 'SMART_SLICED');
  assert.equal(smartFill.orderRecord.executionSummary?.sliceCount, 4);
  assert.ok(smartFill.feeUsd < directFill.feeUsd, 'PAUSED_TOXIC smart route switches to maker LIMIT fee');
  const filledEvent = smartFill.events.find((e) => e.toState === 'FILLED');
  const filledMeta = JSON.parse(filledEvent?.metadataJson ?? '{}') as Record<string, unknown>;
  assert.equal(filledMeta.sliceCount, 4);
  assert.equal(filledMeta.executionRoute, 'SMART_SLICED');
});

test('Institutional Alpha V3: Online Council Meta-Weighting adapts multipliers and computes Shadow A/B delta', () => {
  const votes = [
    { agentId: 'TECHNICAL_ANALYSIS' as const, agentName: 'Tech', stance: 'BULLISH' as const, score: 82, rationale: 'Bullish' },
    { agentId: 'ORDER_BOOK_LIQUIDITY' as const, agentName: 'OrderBook', stance: 'BULLISH' as const, score: 64, rationale: 'OK' },
    { agentId: 'QUANT_AI' as const, agentName: 'Quant', stance: 'BULLISH' as const, score: 85, rationale: 'Alpha' },
    { agentId: 'MARKET_REGIME' as const, agentName: 'Regime', stance: 'BULLISH' as const, score: 75, rationale: 'Trend' },
    { agentId: 'NEWS_SENTIMENT' as const, agentName: 'News', stance: 'NEUTRAL' as const, score: 52, rationale: 'Calm' },
  ];

  const meta = computeCouncilMetaWeights({
    votes,
    regime: 'BULL',
    hurst: {
      hurstExponent: 0.65,
      efficiencyRatio: 0.74,
      regimeClass: 'TRENDING_PERSISTENT',
      sampleBars: 60,
    },
    closedOutcomes: [
      { pnlUsd: 180 },
      { pnlUsd: 240 },
      { pnlUsd: 95 },
      { pnlUsd: -55 },
    ],
    htfAlignment: 'ALIGNED_BULL',
    dataQualityScore: 95,
    conflictsCount: 0,
  });

  assert.equal(meta.adaptationStatus, 'ADAPTIVE_LIVE');
  assert.equal(meta.closedTradesEvaluated, 4);
  assert.equal(meta.realizedWinRatePct, 75);
  assert.equal(meta.effectiveWeights.length, 5);
  const weightSum = meta.effectiveWeights.reduce((s, w) => s + w.effectiveWeight, 0);
  assert.ok(Math.abs(weightSum - 1) < 0.02);
  const tech = meta.effectiveWeights.find((w) => w.agentId === 'TECHNICAL_ANALYSIS');
  assert.equal(tech?.regimeAlignment, 'BOOSTED');
  assert.equal(meta.shadowDeltaPct, meta.calibratedConfidence - meta.baselineConfidence);
});

test('Institutional Alpha V3: Monte Carlo Portfolio Tail-Risk & CVaR 99% Stress Guard is deterministic and scales with leverage/volatility', () => {
  const now = Date.now();
  const basePortfolio: PortfolioSummary = {
    mode: 'PAPER',
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 70_000,
    usedMarginUsd: 30_000,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 0,
    dailyPnlPct: 0,
    weeklyPnlPct: 0,
    peakEquityUsd: 101_500,
    currentDrawdownPct: 1.5,
    winCount: 6,
    lossCount: 4,
    totalClosedTrades: 10,
    winRatePct: 60,
  };

  const emptyTail = computePortfolioTailRisk({
    positions: [],
    portfolio: basePortfolio,
    candlesBySymbol: {},
    riskConfig: DEFAULT_RISK_CONFIG,
  });
  assert.equal(emptyTail.var95Usd, 0);
  assert.equal(emptyTail.cvar99Usd, 0);
  assert.equal(emptyTail.stressVerdict, 'NOMINAL');

  const btcCandles = makeTestCandles('BTC/USDT', 60000, 72, 3600_000, now);
  const ethCandles = makeTestCandles('ETH/USDT', 3000, 72, 3600_000, now);

  const moderatePositions: Position[] = [
    {
      id: 'POS-MC-1',
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      quantity: 0.25, // $15k notional
      entryPrice: 60000,
      markPrice: 60000,
      stopLoss: 58000,
      takeProfit: 64000,
      leverage: 2,
      marginUsd: 7500,
      unrealizedPnlUsd: 0,
      unrealizedPnlPct: 0,
      liquidationPrice: 30500,
      fundingPaidUsd: 0,
      strategyName: 'Alpha',
      mode: 'PAPER',
      openedAtUtc: new Date(now).toISOString(),
    },
  ];

  const runA = computePortfolioTailRisk({
    positions: moderatePositions,
    portfolio: basePortfolio,
    candlesBySymbol: { 'BTC/USDT': btcCandles, 'ETH/USDT': ethCandles },
    riskConfig: DEFAULT_RISK_CONFIG,
  });
  const runB = computePortfolioTailRisk({
    positions: moderatePositions,
    portfolio: basePortfolio,
    candlesBySymbol: { 'BTC/USDT': btcCandles, 'ETH/USDT': ethCandles },
    riskConfig: DEFAULT_RISK_CONFIG,
  });

  // Deterministic seeded simulation guarantees identical VaR/CVaR for identical state
  assert.equal(runA.var95Usd, runB.var95Usd);
  assert.equal(runA.var99Usd, runB.var99Usd);
  assert.equal(runA.cvar99Usd, runB.cvar99Usd);
  assert.equal(runA.dominantRiskDriver, 'BTC/USDT');
  assert.ok(runA.cvar99Usd >= runA.var99Usd);
  assert.ok(runA.var99Usd >= runA.var95Usd);

  // Heavy correlated exposure triggers higher CVaR 99% and elevates/alerts stress verdict
  const heavyPositions: Position[] = [
    { ...moderatePositions[0], quantity: 1.5, marginUsd: 30000, leverage: 3 }, // $90k BTC
    {
      id: 'POS-MC-2',
      symbol: 'ETH/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      side: 'LONG',
      quantity: 35, // $105k ETH
      entryPrice: 3000,
      markPrice: 3000,
      stopLoss: 2800,
      takeProfit: 3400,
      leverage: 5,
      marginUsd: 21000,
      unrealizedPnlUsd: 0,
      unrealizedPnlPct: 0,
      liquidationPrice: 2420,
      fundingPaidUsd: 0,
      strategyName: 'Alpha',
      mode: 'PAPER',
      openedAtUtc: new Date(now).toISOString(),
    },
  ];

  const heavyTail = computePortfolioTailRisk({
    positions: heavyPositions,
    portfolio: { ...basePortfolio, currentDrawdownPct: 4.5 },
    candlesBySymbol: { 'BTC/USDT': btcCandles, 'ETH/USDT': ethCandles },
    riskConfig: DEFAULT_RISK_CONFIG,
    correlationGuard: {
      openPositionsCount: 2,
      pairs: [],
      averageAbsCorrelation: 0.85,
      concentrationWarning: 'HIGH',
      netDirectionalExposureUsd: 195_000,
      grossExposureUsd: 195_000,
      diversificationScore: 15,
    },
  });

  assert.ok(heavyTail.cvar99Usd > runA.cvar99Usd * 3);
  assert.equal(heavyTail.dominantRiskDriver, 'ETH/USDT');
  assert.equal(heavyTail.stressVerdict, 'TAIL_ALERT');

  const highResTail = computePortfolioTailRisk({
    positions: moderatePositions,
    portfolio: basePortfolio,
    candlesBySymbol: { 'BTC/USDT': btcCandles },
    riskConfig: DEFAULT_RISK_CONFIG,
    simulations: 3000,
  });
  assert.equal(highResTail.simulations, 3000);
  assert.ok(highResTail.cvar99Usd >= highResTail.var99Usd);
});

test('vectorMemory builds multi-factor signatures, computes cosine similarity, ranks analogs, and summarizes realized edge', () => {
  const ticker: MarketTicker = {
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 92500,
    bidPrice: 92498,
    askPrice: 92502,
    spreadBps: 0.43,
    volume24hUsd: 2_500_000_000,
    change24hPct: 3.15,
    high24h: 93100,
    low24h: 89200,
    fundingRatePct: 0.011,
    openInterestUsd: 800_000_000,
    volatility24hPct: 2.8,
    rsi14: 61,
    liquidityScore: 97,
    regime: 'STRONG_BULL',
    dataStatus: 'LIVE_EXCHANGE',
    latencyMs: 18,
    timestampUtc: Date.now(),
    sourceLabel: 'Binance Perp',
    tickSize: 0.1,
    lotSize: 0.001,
    minOrderUsd: 10,
    maxLeverage: 20,
    tradingStatus: 'TRADING',
  };
  const candles = makeTestCandles('BTC/USDT', 90000, 140);
  const indicators = computeAllIndicators(candles);
  const sigText = buildMarketSetupSignature({ ticker, indicators });
  assert.ok(sigText.includes('PAIR=BTC/USDT'));
  assert.ok(sigText.includes('REGIME=STRONG_BULL'));
  assert.ok(sigText.includes('RSI14='));

  assert.equal(cosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
  assert.equal(cosineSimilarity([1, 0, 0], [0, 1, 0]), 0);
  assert.equal(cosineSimilarity([1, -1], [-1, 1]), -1);
  assert.equal(cosineSimilarity([1, 2], [1, 2, 3]), 0);

  const records = [
    {
      id: 'MEM-WIN-1',
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL' as const,
      regime: 'STRONG_BULL' as const,
      direction: 'LONG' as const,
      confluenceScore: 88,
      outcomeStatus: 'WIN' as const,
      realizedNetUsd: 420,
      rMultiple: 2.1,
      summaryText: 'Strong bull trend analog',
      createdAtUtc: '2026-11-30T10:00:00.000Z',
      embedding: [0.95, 0.3, 0.05],
    },
    {
      id: 'MEM-LOSS-1',
      symbol: 'ETH/USDT',
      exchange: 'OKX',
      marketType: 'PERPETUAL' as const,
      regime: 'STRONG_BULL' as const,
      direction: 'LONG' as const,
      confluenceScore: 76,
      outcomeStatus: 'LOSS' as const,
      realizedNetUsd: -150,
      rMultiple: -1.0,
      summaryText: 'Rejected breakout analog',
      createdAtUtc: '2026-11-29T10:00:00.000Z',
      embedding: [0.85, 0.45, 0.25],
    },
    {
      id: 'MEM-LOW',
      symbol: 'SOL/USDT',
      exchange: 'Bybit',
      marketType: 'SPOT' as const,
      regime: 'HIGH_VOLATILITY' as const,
      direction: 'SHORT' as const,
      confluenceScore: 60,
      outcomeStatus: 'WIN' as const,
      realizedNetUsd: 90,
      rMultiple: 0.9,
      summaryText: 'Unrelated regime',
      createdAtUtc: '2026-11-28T10:00:00.000Z',
      embedding: [0.0, 0.1, 0.99],
    },
  ];

  const matches = rankSimilarMemoryRecords([1, 0.25, 0], records, {
    topK: 5,
    minSimilarity: 0.5,
  });
  assert.equal(matches.length, 2);
  assert.equal(matches[0].id, 'MEM-WIN-1');
  assert.equal(matches[1].id, 'MEM-LOSS-1');
  assert.ok(matches[0].similarity > matches[1].similarity);

  const summary = summarizeAnalogEdge(matches);
  assert.equal(summary.matchCount, 2);
  assert.equal(summary.resolvedCount, 2);
  assert.equal(summary.winCount, 1);
  assert.equal(summary.lossCount, 1);
  assert.equal(summary.analogWinRatePct, 50);
  assert.equal(summary.avgRMultiple, 0.55);
  assert.equal(summary.topMatchSymbol, 'BTC/USDT');
});

test('pcmAudio accurately downsamples 48kHz to 16kHz and roundtrips Int16 PCM <-> Base64', () => {
  const input48k = new Float32Array(480);
  for (let i = 0; i < input48k.length; i += 1) {
    input48k[i] = Math.sin((2 * Math.PI * i) / 48) * 0.5;
  }

  const downsampled = downsampleFloat32(input48k, 48_000, 16_000);
  assert.equal(downsampled.length, 160);
  const rms = computeAudioRmsLevel(downsampled);
  assert.ok(rms > 0.2 && rms < 0.5);

  const pcm16 = float32ToInt16Pcm(downsampled);
  assert.equal(pcm16.length, 160);
  const b64 = int16PcmToBase64(pcm16);
  const decodedPcm = base64ToInt16Pcm(b64);
  assert.equal(decodedPcm.length, pcm16.length);
  for (let i = 0; i < pcm16.length; i += 1) {
    assert.equal(decodedPcm[i], pcm16[i]);
  }

  const backToFloat = int16PcmToFloat32(decodedPcm);
  for (let i = 0; i < backToFloat.length; i += 1) {
    assert.ok(Math.abs(backToFloat[i] - downsampled[i]) < 0.001);
  }
});

test('Data Integrity & Quant Accuracy: interval-aware Garman-Klass, Huber Kalman spike resistance, and missing-L2 zero skew', () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);

  // 1) Insufficient bars (< 6) returns clean zeros instead of synthetic 46.8% annual vol
  const tiny = makeTestCandles('TINY/USDT', 100, 3, 3600_000, now);
  const gkTiny = computeGarmanKlassVolatility(tiny);
  assert.equal(gkTiny.shortVolPct, 0);
  assert.equal(gkTiny.annualizedVolPct, 0);

  // 2) Same per-bar geometry annualizes 4x higher on 15m bars vs 4h bars (sqrt(16) = 4)
  const makeFixedBars = (intervalMs: number): Candle[] =>
    Array.from({ length: 30 }, (_, i) => ({
      timestamp: now - (30 - i) * intervalMs,
      open: 100,
      high: 101.2,
      low: 98.8,
      close: 100.4,
      volume: 1000,
    }));
  const gk15m = computeGarmanKlassVolatility(makeFixedBars(15 * 60_000));
  const gk4h = computeGarmanKlassVolatility(makeFixedBars(4 * 3600_000));
  assert.ok(gk15m.annualizedVolPct > gk4h.annualizedVolPct * 3.8);
  assert.ok(gk15m.annualizedVolPct < gk4h.annualizedVolPct * 4.2);

  // 3) Huber Kalman absorbs single-bar flash-wick outlier without corrupting state
  const flashCandles: Candle[] = Array.from({ length: 28 }, (_, i) => {
    const close = i === 27 ? 118 : 100 + Math.sin(i * 0.2) * 0.2;
    return {
      timestamp: now - (28 - i) * 3600_000,
      open: 100,
      high: Math.max(100.3, close),
      low: 99.7,
      close,
      volume: 1500,
    };
  });
  const kf = computeAdaptiveKalmanFilter(flashCandles);
  assert.ok(
    kf.filteredPrice < 105,
    `Expected Huber Kalman to reject flash-wick outlier, got filteredPrice=${kf.filteredPrice}`,
  );

  // 4) Missing / UNAVAILABLE L2 orderbook produces zero micro-price skew and zero depth slope (never fake 1)
  const unavailableBook: OrderBookSnapshot = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    timestampUtc: now,
    bids: [],
    asks: [],
    spreadBps: 0,
    imbalanceRatio: 0,
    dataStatus: 'UNAVAILABLE',
  };
  const vpinNoBook = computeVpinAndMicroPrice(makeFixedBars(3600_000), unavailableBook);
  assert.equal(vpinNoBook.microPriceSkewBps, 0);
  assert.equal(vpinNoBook.bookDepthSlopeRatio, 0);
});

test('Timestamp-Aligned Pearson Correlation rejects gapped/offset mismatches cleanly', () => {
  const baseMs = Date.UTC(2026, 11, 1, 0, 0, 0);
  // Series A: 30 continuous 1h bars moving linearly up with slight modulation
  const seriesA: Candle[] = Array.from({ length: 30 }, (_, i) => ({
    timestamp: baseMs + i * 3600_000,
    open: 100 + i,
    high: 101 + i,
    low: 99 + i,
    close: 100 + i * (i % 2 === 0 ? 1.1 : 0.9),
    volume: 1000,
  }));
  // Series B: Identical returns, but missing bars 10..15 AND offset by +2 hours
  const seriesB: Candle[] = seriesA
    .filter((_, i) => i < 10 || i > 15)
    .map((c) => ({
      ...c,
      close: c.close * 2,
    }));

  const corr = computePearsonReturnCorrelation(seriesA, seriesB);
  assert.ok(corr.overlapBars >= 20 && corr.overlapBars <= 24);
  assert.ok(corr.correlation > 0.95);
});

test('LiquidationRadar refuses to invent SPOT Open Interest or fake $100 fallback price', () => {
  const now = Date.now();
  const candles = makeTestCandles('ETH/USDT', 3200, 48, 3600_000, now);
  const spotTicker = makeValidTicker({
    symbol: 'ETH/USDT',
    baseAsset: 'ETH',
    marketType: 'SPOT',
    lastPrice: 3200,
    openInterestUsd: 0,
    volume24hUsd: 500_000_000,
  });
  const ob: OrderBookSnapshot = {
    symbol: 'ETH/USDT',
    exchange: 'Binance',
    timestampUtc: now,
    bids: [],
    asks: [],
    spreadBps: 0,
    imbalanceRatio: 0,
    dataStatus: 'UNAVAILABLE',
  };

  const spotRadar = computeLiquidationRadar({
    candles,
    orderBook: ob,
    ticker: spotTicker,
    atr14: 45,
    riskConfig: DEFAULT_RISK_CONFIG,
  });
  assert.equal(spotRadar.openInterestUsdM, 0);
  assert.equal(
    spotRadar.clusters.some((c) => c.source === 'LEVERAGE_BAND'),
    false,
  );
  assert.ok(spotRadar.clusters.every((c) => c.source !== 'LEVERAGE_BAND'));

  const deadRadar = computeLiquidationRadar({
    candles: [],
    orderBook: ob,
    ticker: { ...spotTicker, lastPrice: 0, dataStatus: 'UNAVAILABLE' },
    atr14: 0,
    riskConfig: DEFAULT_RISK_CONFIG,
  });
  assert.equal(deadRadar.markPrice, 0);
  assert.equal(deadRadar.clusters.length, 0);
  assert.equal(deadRadar.stopHuntRiskScore, 0);
});

test('Adaptive Confluence cost-adjusted EV, UNAVAILABLE orderbook gating & Market Screener zero-fake checks', async () => {
  const { computeAdaptiveConfluenceLiveSnapshot } = await import('./adaptiveConfluence.ts');
  const {
    computeDirectoryLiquidityScore,
    computeDirectoryRangePositionPct,
    isValidMarketDirectoryQuote,
  } = await import('./marketScreener.ts');

  const now = Date.now();
  const candles = Array.from({ length: 80 }, (_, i) => {
    const close = 100 * Math.pow(1.0022, i);
    return {
      timestamp: now - (80 - i) * 3600_000,
      open: close * 0.998,
      high: close * 1.003,
      low: close * 0.997,
      close,
      volume: 10_000,
    };
  });
  const last = candles[candles.length - 1].close;
  const indicators = computeAllIndicators(candles);

  const tightBook: OrderBookSnapshot = {
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    timestampUtc: now,
    bids: [{ price: last * 0.99995, quantity: 200, totalUsd: 200 * last }],
    asks: [{ price: last * 1.00005, quantity: 180, totalUsd: 180 * last }],
    spreadBps: 1,
    imbalanceRatio: 0.05,
    dataStatus: 'LIVE_EXCHANGE',
  };
  const wideBook: OrderBookSnapshot = {
    ...tightBook,
    spreadBps: 45,
  };

  const snapTight = computeAdaptiveConfluenceLiveSnapshot({
    candles,
    indicators,
    regime: 'BULL',
    marketType: 'PERPETUAL',
    orderBook: tightBook,
  });
  const snapWide = computeAdaptiveConfluenceLiveSnapshot({
    candles,
    indicators,
    regime: 'BULL',
    marketType: 'PERPETUAL',
    orderBook: wideBook,
  });
  assert.ok(
    snapTight.expectedValueR !== undefined &&
      snapWide.expectedValueR !== undefined &&
      snapTight.expectedValueR > snapWide.expectedValueR,
  );

  // Pipeline caps liquidityScore & marks DEGRADED when orderbook is UNAVAILABLE
  const ticker = makeValidTicker({
    symbol: 'SOL/USDT',
    lastPrice: last,
    bidPrice: last * 0.9999,
    askPrice: last * 1.0001,
    spreadBps: 2,
    liquidityScore: 95,
    timestampUtc: now,
  });
  const unavailOb: OrderBookSnapshot = {
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    timestampUtc: now,
    bids: [],
    asks: [],
    spreadBps: 0,
    imbalanceRatio: 0,
    dataStatus: 'UNAVAILABLE',
  };
  const sigUnavail = runMultiAgentDecisionPipeline({
    ticker,
    candles,
    orderBook: unavailOb,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext({ tradingMode: 'PAPER' }),
    agents: createInitialAgentRegistry(),
  });
  assert.ok(sigUnavail.liquidityScore <= 42);
  assert.equal(sigUnavail.agentVotes.find((v) => v.agentId === 'ORDER_BOOK_LIQUIDITY')?.stance, 'NEUTRAL');
  assert.equal(sigUnavail.provenance?.qualityStatus, 'DEGRADED');

  // Screener missing-data honesty checks
  assert.ok(computeDirectoryLiquidityScore(100_000_000, 0) < computeDirectoryLiquidityScore(100_000_000, 1.0));
  assert.equal(
    computeDirectoryRangePositionPct({
      symbol: 'XRP/USDT',
      baseAsset: 'XRP',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'SPOT',
      nativeSymbol: 'XRPUSDT',
      lastPrice: 1.5,
      bidPrice: 1.499,
      askPrice: 1.501,
      change24hPct: 9.5,
      volume24hUsd: 50_000_000,
      maxLeverage: 1,
    }),
    50,
  );
  assert.equal(
    isValidMarketDirectoryQuote({
      symbol: 'BAD/USDT',
      baseAsset: 'BAD',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'SPOT',
      nativeSymbol: 'BADUSDT',
      lastPrice: 10,
      bidPrice: 9.99,
      askPrice: 10.01,
      change24hPct: 2,
      volume24hUsd: 5_000_000,
      high24h: 9,
      low24h: 11, // inverted high/low
      maxLeverage: 1,
    }),
    false,
  );
});

test('Institutional High-Win-Rate System: 4 Alpha strategies run causally and reject EXTREME_SHOCK & retired losing IDs', async () => {
  const { STRATEGY_CATALOG, buildConfluenceSeries, evaluateInstitutionalStrategyAtBar } = await import('./adaptiveConfluence.ts');

  const ids = STRATEGY_CATALOG.map((s) => s.id);
  assert.equal(ids.length, 4);
  for (const retired of [
    'EMA_CROSSOVER',
    'RSI_MEAN_REVERSION',
    'BOLLINGER_BREAKOUT',
    'SUPERTREND_MOMENTUM',
  ]) {
    assert.equal(ids.includes(retired as any), false);
  }

  // Verify every institutional strategy evaluates causally on bar i without looking at bars > i
  const now = Date.UTC(2026, 10, 28, 0, 0, 0);
  const bars: Candle[] = Array.from({ length: 120 }, (_, i) => {
    const wave = Math.sin(i * 0.28) * 1.4;
    const base = 100 + i * 0.35 + wave;
    return {
      timestamp: now - (120 - i) * 3_600_000,
      open: Number((base - 0.3).toFixed(4)),
      high: Number((base + 0.9).toFixed(4)),
      low: Number((base - 0.9).toFixed(4)),
      close: Number((base + (i % 4 === 0 ? 0.5 : -0.1)).toFixed(4)),
      volume: 2000 + (i % 5) * 450,
    };
  });

  const fullSeries = buildConfluenceSeries(bars);
  const truncBars = bars.slice(0, 95);
  const truncSeries = buildConfluenceSeries(truncBars);

  for (const s of STRATEGY_CATALOG) {
    const evalFull = evaluateInstitutionalStrategyAtBar({
      strategyId: s.id,
      candles: bars,
      series: fullSeries,
      index: 94,
      marketType: 'PERPETUAL',
      baseStopAtrMult: 1.55,
      baseTpAtrMult: 2.35,
    });
    const evalTrunc = evaluateInstitutionalStrategyAtBar({
      strategyId: s.id,
      candles: truncBars,
      series: truncSeries,
      index: 94,
      marketType: 'PERPETUAL',
      baseStopAtrMult: 1.55,
      baseTpAtrMult: 2.35,
    });
    assert.deepEqual(evalFull, evalTrunc, `${s.id} must be strictly causal`);

    const bt = runBacktest(
      bars,
      {
        symbol: 'BTC/USDT',
        timeframe: '1h',
        strategyId: s.id,
        marketType: 'PERPETUAL',
        initialCapitalUsd: 10_000,
        riskPerTradePct: 0.5,
        leverage: 2,
        feeRateBps: 5,
        slippageBps: 3,
        fundingRatePer8hPct: 0.005,
        stopLossAtrMult: 1.55,
        takeProfitAtrMult: 2.35,
        monteCarloRuns: 20,
      },
      'Causal Institutional Fixture',
    );
    assert.equal(bt.config.strategyId, s.id);
    assert.equal(bt.candleCount, 120);
  }

  // Verify EXTREME_SHOCK Garman-Klass regime is blocked in evaluateAutoExecutionCandidate
  const ticker = makeValidTicker({ symbol: 'ETH/USDT', lastPrice: 3200, bidPrice: 3199.5, askPrice: 3200.5 });
  const shockSig = runMultiAgentDecisionPipeline({
    ticker,
    candles: bars.map((b) => ({ ...b, close: b.close * 25, open: b.open * 25, high: b.high * 25, low: b.low * 25 })),
    orderBook: {
      symbol: 'ETH/USDT',
      exchange: 'Binance',
      timestampUtc: Date.now(),
      bids: [{ price: 3199.5, quantity: 20, totalUsd: 63_990 }],
      asks: [{ price: 3200.5, quantity: 20, totalUsd: 64_010 }],
      spreadBps: 3.1,
      imbalanceRatio: 0.12,
      dataStatus: 'LIVE_EXCHANGE',
    },
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext({ tradingMode: 'FULL_AUTO' }),
    agents: createInitialAgentRegistry(),
  });
  const forcedShockEval = evaluateAutoExecutionCandidate({
    config: { ...DEFAULT_AUTO_EXECUTION_CONFIG, enabled: true, executionMode: 'FULL_AUTO' },
    tradingMode: 'FULL_AUTO',
    opportunity: {
      rank: 1,
      symbol: 'ETH/USDT',
      baseAsset: 'ETH',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      lastPrice: 3200,
      bidPrice: 3199.5,
      askPrice: 3200.5,
      change24hPct: 3.2,
      volume24hUsd: 150_000_000,
      spreadBps: 3.1,
      volatility24hPct: 4.5,
      rangePositionPct: 62,
      fundingRatePct: 0.01,
      openInterestUsd: 100_000_000,
      maxLeverage: 50,
      archetype: 'MOMENTUM_BREAKOUT',
      preScreenScore: 88,
      liquidityScore: 92,
      deepVerified: true,
      direction: 'LONG',
      signalState: 'APPROVED',
      confluenceScore: 86,
      htfAlignment: 'ALIGNED_BULL',
      expectedValueR: 0.45,
      riskReward: 2.1,
      recommendedRiskPct: 0.5,
      entryPrice: 3200,
      stopLoss: 3120,
      takeProfit: 3370,
      backtestWinRatePct: null,
      backtestProfitFactor: null,
      backtestReturnPct: null,
      backtestTradesCount: 0,
      compositeAlphaScore: 86,
      reasoningSummary: 'Test',
    },
    ticker,
    signal: {
      ...shockSig,
      direction: 'LONG',
      state: 'APPROVED',
      stopLoss: 3120,
      takeProfitLevels: [3300, 3370],
      riskReward: 2.1,
      expectedValueR: 0.45,
      htfAlignment: 'ALIGNED_BULL',
      quantAlpha: {
        strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
        strategyName: 'Adaptive Confluence Alpha v5',
        regimeMode: 'TREND_PULLBACK',
        direction: 'LONG',
        confluenceScore: 86,
        bullScore: 86,
        bearScore: 14,
        passedFactors: 5,
        totalFactors: 5,
        shockVeto: false,
        stopAtrMult: 1.7,
        tpAtrMult: 2.55,
        breakevenTriggerR: 0.55,
        htfAlignment: 'ALIGNED_BULL',
        expectedValueR: 0.45,
        recommendedRiskPct: 0.5,
        factors: [],
      },
      quantIntel: {
        ...shockSig.quantIntel!,
        kelly: { ...shockSig.quantIntel!.kelly, winProbabilityUsed: 0.62, positiveEdge: true },
        quantV2: {
          ...shockSig.quantIntel!.quantV2!,
          garmanKlass: {
            ...shockSig.quantIntel!.quantV2!.garmanKlass,
            volRegime: 'EXTREME_SHOCK',
            expansionRatio: 2.6,
          },
        },
      },
    },
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: makeBaseContext({ tradingMode: 'FULL_AUTO' }) as any,
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs: Date.now(),
  });
  assert.equal(forcedShockEval.passed, false);
  assert.ok(forcedShockEval.gateFailures.some((f) => f.includes('EXTREME_SHOCK')));
});

test('3D War-Room Inter-Agent Dialogue Engine & Speech Bubble Placement Solver', async () => {
  const { buildLiveWorkDialogues, resolveBubbleScreenPlacements } = await import(
    '../components/trading3d/agentDialogue.ts'
  );
  const agents = createInitialAgentRegistry();
  const tk = makeValidTicker({
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    lastPrice: 96_420.5,
    change24hPct: 2.84,
    spreadBps: 0.85,
    liquidityScore: 96,
    rsi14: 58.4,
    fundingRatePct: 0.0112,
    openInterestUsd: 820_000_000,
  });
  const book: OrderBookSnapshot = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    timestampUtc: Date.now(),
    bids: [{ price: 96_415, quantity: 10, totalUsd: 964_150 }],
    asks: [{ price: 96_425, quantity: 7, totalUsd: 674_975 }],
    spreadBps: 0.85,
    imbalanceRatio: 0.176,
    dataStatus: 'LIVE_EXCHANGE',
  };
  const portfolio = {
    mode: 'PAPER' as const,
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 92_000,
    usedMarginUsd: 8_000,
    unrealizedPnlUsd: 420.5,
    realizedPnlUsd: 1_250,
    totalFeesUsd: 42.5,
    dailyPnlUsd: 310,
    dailyPnlPct: 0.31,
    weeklyPnlPct: 1.25,
    peakEquityUsd: 100_500,
    currentDrawdownPct: 0.49,
    winRatePct: 68,
    profitFactor: 2.3,
    totalClosedTrades: 14,
    winCount: 10,
    lossCount: 4,
  };

  // 1) Continuous live Crypto Quant teamwork threads cycle across pairs with 100% real data
  const seenSpeakers = new Set<string>();
  for (let i = 0; i < 5; i++) {
    const frameVi = buildLiveWorkDialogues({
      agents,
      ticker: tk,
      orderBook: book,
      portfolio,
      signal: null,
      activeTurn: null,
      tradingMode: 'PAPER',
      openPositionsCount: 1,
      tickIndex: i,
      locale: 'vi',
      maxBubbles: 3,
    });
    assert.equal(frameVi.bubbles.length, 3);
    seenSpeakers.add(frameVi.primaryPair[0]);
    assert.ok(frameVi.bubbles.every((b) => b.message.length > 10 && b.metricText.length > 0));
  }
  assert.equal(seenSpeakers.size, 5, 'Should rotate across 5 distinct Crypto Quant dialogue threads');

  const frameTick0 = buildLiveWorkDialogues({
    agents,
    ticker: tk,
    orderBook: book,
    portfolio,
    signal: null,
    activeTurn: null,
    tradingMode: 'PAPER',
    openPositionsCount: 1,
    tickIndex: 0,
    locale: 'en',
    maxBubbles: 2,
  });
  assert.equal(frameTick0.bubbles.length, 2);
  assert.ok(frameTick0.bubbles[0].message.includes('BTC/USDT'));
  assert.ok(frameTick0.bubbles[0].message.includes('$96,420.5'));

  // 2) Active debate turn elevates speaker + target + background specialist
  const activeDebateTurn = {
    step: 2,
    phase: 'CHALLENGE' as const,
    speakerId: 'ORDER_BOOK_LIQUIDITY' as const,
    speakerName: 'Order Book & Liquidity Agent',
    speakerRole: 'Liquidity Analyst',
    targetId: 'QUANT_AI' as const,
    targetName: 'Quant AI Agent',
    stance: 'BULLISH' as const,
    argument: 'Testing ask liquidity wall at $96,500 before confirming breakout impulse.',
    evidenceMetric: 'Imb +17.6% · 0.85 bps',
    confidenceDelta: 4,
  };
  const debateFrame = buildLiveWorkDialogues({
    agents,
    ticker: tk,
    orderBook: book,
    portfolio,
    signal: null,
    activeTurn: activeDebateTurn,
    tradingMode: 'PAPER',
    openPositionsCount: 1,
    tickIndex: 0,
    locale: 'vi',
    maxBubbles: 3,
  });
  assert.equal(debateFrame.bubbles.length, 3);
  assert.equal(debateFrame.bubbles[0].agentId, 'ORDER_BOOK_LIQUIDITY');
  assert.equal(debateFrame.bubbles[0].phase, 'CHALLENGE');
  assert.equal(debateFrame.bubbles[1].agentId, 'QUANT_AI');
  assert.deepEqual(debateFrame.primaryPair, ['ORDER_BOOK_LIQUIDITY', 'QUANT_AI']);

  // 3) Speech bubble screen-space de-overlap & viewport clamping solver
  const placements = resolveBubbleScreenPlacements(
    [
      { agentId: 'A1', x: 500, y: 260, ndcZ: 0.4, priority: 100, visible: true },
      { agentId: 'A2', x: 510, y: 265, ndcZ: 0.45, priority: 90, visible: true },
      { agentId: 'A3', x: 900, y: 20, ndcZ: 0.5, priority: 70, visible: true },
      { agentId: 'BEHIND', x: 400, y: 200, ndcZ: 1.2, priority: 60, visible: true },
    ],
    1024,
    600,
    { boxWidth: 220, boxHeight: 84, topSafe: 56, bottomSafe: 120, sidePad: 12 },
  );

  const p1 = placements.get('A1')!;
  const p2 = placements.get('A2')!;
  const p3 = placements.get('A3')!;
  const pBehind = placements.get('BEHIND')!;

  assert.equal(p1.visible, true);
  assert.equal(p2.visible, true);
  assert.equal(pBehind.visible, false);
  assert.ok(p3.boxTop >= 56, 'Bubble must clamp below top HUD safe margin');
  assert.ok(p3.boxLeft + p3.boxWidth <= 1024 - 12, 'Bubble must clamp inside right safe margin');

  const overlaps =
    p1.boxLeft < p2.boxLeft + p2.boxWidth &&
    p1.boxLeft + p1.boxWidth > p2.boxLeft &&
    p1.boxTop < p2.boxTop + p2.boxHeight &&
    p1.boxTop + p1.boxHeight > p2.boxTop;
  assert.equal(overlaps, false, 'Concurrent speech bubbles must never overlap each other');
});

test('Indicators sanitize NaN/Infinity inputs across EMA, RSI, ATR, and Bollinger Bands without propagating NaN', async () => {
  const { calculateATR, calculateBollingerBands } = await import('./indicators.ts');
  const dirtyCloses = [100, 101, NaN, 103, Infinity, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120];
  const ema = calculateEMA(dirtyCloses, 5);
  const rsi = calculateRSI(dirtyCloses, 5);
  const bb = calculateBollingerBands(dirtyCloses, 5, 2);

  assert.equal(Number.isFinite(ema[ema.length - 1]), true);
  assert.equal(Number.isFinite(rsi[rsi.length - 1]), true);
  assert.equal(Number.isFinite(bb.upper[bb.upper.length - 1]), true);
  assert.equal(Number.isFinite(bb.lower[bb.lower.length - 1]), true);

  const dirtyCandles = dirtyCloses.map((c, idx) => ({
    timestamp: 1_700_000_000_000 + idx * 3600_000,
    open: Number.isFinite(c) ? c - 0.5 : NaN,
    high: Number.isFinite(c) ? c + 1 : Infinity,
    low: Number.isFinite(c) ? c - 1 : -Infinity,
    close: c,
    volume: 1000,
  }));
  const atr = calculateATR(dirtyCandles, 5);
  assert.equal(Number.isFinite(atr[atr.length - 1]), true);
  assert.ok(atr[atr.length - 1] > 0);
});

test('apiClient buildAuthenticatedWsUrl strips URL ?token= parameters and emits JSON AUTH frames cleanly', async () => {
  const { buildAuthenticatedWsUrl, buildWsAuthFrame, clearAuthSession, setAuthSession } = await import(
    '../lib/apiClient.ts'
  );
  clearAuthSession();
  assert.equal(buildWsAuthFrame(), null);

  setAuthSession({ token: 'secret-token-xyz', actor: 'OPS', role: 'TRADER' });
  const wsUrl = buildAuthenticatedWsUrl('wss://example.com/ws?token=leak&foo=1');
  assert.equal(wsUrl.includes('token='), false);
  assert.equal(wsUrl.includes('foo=1'), true);

  const frame = buildWsAuthFrame();
  assert.ok(frame);
  const parsed = JSON.parse(frame!) as { type: string; token: string };
  assert.equal(parsed.type, 'AUTH');
  assert.equal(parsed.token, 'secret-token-xyz');
  clearAuthSession();
});

test('calculateADX uses Wilder smoothing on strong trends, calculateVWAP sanitizes NaN fields, and validateCandleSeriesIntegrity gates stale or divergent candles', async () => {
  const { calculateADX, calculateVWAP } = await import('./indicators.ts');
  const { validateCandleSeriesIntegrity } = await import('./priceFeedGuard.ts');

  const now = 1_750_000_000_000;
  const uptrendCandles = Array.from({ length: 40 }, (_, i) => {
    const base = 100 + i * 2.5;
    return {
      timestamp: now - (39 - i) * 3600_000,
      open: base - 0.5,
      high: base + 1.2,
      low: base - 0.8,
      close: base + 0.8,
      volume: i === 10 ? NaN : 500 + i * 10,
    };
  });
  // Inject a single corrupted NaN candle mid-series
  uptrendCandles[12] = {
    ...uptrendCandles[12],
    high: NaN,
    low: Infinity,
    close: NaN,
  };

  const adx = calculateADX(uptrendCandles, 14);
  const vwap = calculateVWAP(uptrendCandles);
  assert.equal(Number.isFinite(adx), true);
  assert.ok(adx > 35, `Expected strong monotonic uptrend Wilder ADX > 35, got ${adx}`);
  assert.equal(Number.isFinite(vwap) && vwap > 100, true);

  // Healthy series allows live tick stitching
  const healthy = validateCandleSeriesIntegrity({
    candles: uptrendCandles.map((c, idx) => ({
      ...c,
      open: 100 + idx,
      high: 102 + idx,
      low: 99 + idx,
      close: 101 + idx,
      volume: 1000,
    })),
    interval: '1h',
    livePrice: 141,
    nowMs: now + 600_000,
  });
  assert.equal(healthy.valid, true);
  assert.equal(healthy.missingGapCount, 0);
  assert.equal(healthy.staleCandles, false);
  assert.equal(healthy.safeToStitchLiveTick, true);

  // Excessive >20% divergence blocks stitching a phantom spike
  const divergent = validateCandleSeriesIntegrity({
    candles: uptrendCandles.map((c, idx) => ({
      ...c,
      open: 100,
      high: 102,
      low: 99,
      close: 100,
      volume: 1000,
      timestamp: now - (39 - idx) * 3600_000,
    })),
    interval: '1h',
    livePrice: 135,
    nowMs: now + 600_000,
  });
  assert.equal(divergent.safeToStitchLiveTick, false);
  assert.equal(divergent.reason, 'EXCESSIVE_TICK_DIVERGENCE');

  // Missing candle gap detection + stale tail
  const gappedCandles = [
    { timestamp: now - 10 * 3600_000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
    { timestamp: now - 6 * 3600_000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
  ];
  const gapped = validateCandleSeriesIntegrity({
    candles: gappedCandles,
    interval: '1h',
    livePrice: 100.5,
    nowMs: now,
  });
  assert.equal(gapped.valid, true);
  assert.equal(gapped.missingGapCount, 3);
  assert.equal(gapped.staleCandles, true);
  assert.equal(gapped.safeToStitchLiveTick, false);
});

test('Causal Alpha Fusion v6: zero look-ahead causality on ema200/hurst/squeeze/divergence, backtester cache equivalence & smart route propagation', async () => {
  const {
    STRATEGY_CATALOG,
    buildConfluenceSeries,
    computeAdaptiveConfluenceLiveSnapshot,
    evaluateInstitutionalStrategyAtBar,
  } = await import('./adaptiveConfluence.ts');
  const {
    benchmarkAllStrategies,
    optimizeStrategyWalkForward,
    selectEmpiricalWinningBacktest,
  } = await import('./backtester.ts');
  const { buildDeepVerifiedOpportunity } = await import('./marketScreener.ts');

  const baseMs = Date.UTC(2026, 2, 1, 0, 0, 0);
  // Deterministic wavy uptrend + pullback + sweep structure over 130 bars
  const bars = Array.from({ length: 130 }, (_, i) => {
    const wave = Math.sin(i / 4.2) * 1.45 + (i % 19 === 0 ? -2.2 : 0);
    const drift = i < 70 ? i * 0.35 : 24.5 + (i - 70) * 0.28;
    const close = 100 + drift + wave;
    const open = i === 0 ? close - 0.3 : 100 + (i - 1 < 70 ? (i - 1) * 0.35 : 24.5 + (i - 71) * 0.28);
    const high = Math.max(open, close) + 1.15;
    const low = Math.min(open, close) - (i === 94 ? 2.6 : 1.05);
    return {
      timestamp: baseMs + i * 3600_000,
      open,
      high,
      low,
      close,
      volume: 1200 + (i % 11) * 180 + (i === 94 ? 2400 : 0),
    };
  });

  const truncBars = bars.slice(0, 95);
  const fullSeries = buildConfluenceSeries(bars);
  const truncSeries = buildConfluenceSeries(truncBars);
  const idx = 94;

  // Progressive EMA200 + v6 causal telemetry fields at bar idx=94 must match identically when future bars [95..129] are hidden
  assert.ok(
    Math.abs(fullSeries.ema200[idx] - truncSeries.ema200[idx]) < 1e-9,
    'ema200 must be strictly causal and independent of future array length',
  );
  assert.equal(fullSeries.squeezeState[idx], truncSeries.squeezeState[idx]);
  assert.equal(fullSeries.sweepSignal[idx], truncSeries.sweepSignal[idx]);
  assert.equal(fullSeries.fvgSignal[idx], truncSeries.fvgSignal[idx]);
  assert.equal(fullSeries.divergenceSignal[idx], truncSeries.divergenceSignal[idx]);
  assert.equal(fullSeries.synthHtfBias[idx], truncSeries.synthHtfBias[idx]);
  assert.ok(Math.abs(fullSeries.hurst36[idx] - truncSeries.hurst36[idx]) < 1e-9);

  for (const s of STRATEGY_CATALOG) {
    const evalFull = evaluateInstitutionalStrategyAtBar({
      strategyId: s.id,
      candles: bars,
      series: fullSeries,
      index: idx,
      marketType: 'PERPETUAL',
      baseStopAtrMult: 1.65,
      baseTpAtrMult: 2.75,
    });
    const evalTrunc = evaluateInstitutionalStrategyAtBar({
      strategyId: s.id,
      candles: truncBars,
      series: truncSeries,
      index: idx,
      marketType: 'PERPETUAL',
      baseStopAtrMult: 1.65,
      baseTpAtrMult: 2.75,
    });
    assert.deepEqual(
      evalFull,
      evalTrunc,
      `Strategy ${s.id} must produce bit-identical causal output regardless of future candles`,
    );
  }

  // Verify live snapshot populates CausalAlphaTelemetry and preserves 5 factors
  const indicators = computeAllIndicators(bars);
  const liveSnap = computeAdaptiveConfluenceLiveSnapshot({
    candles: bars,
    indicators,
    regime: 'STRONG_BULL',
    marketType: 'PERPETUAL',
  });
  assert.equal(liveSnap.factors.length, 5);
  assert.ok(liveSnap.alphaTelemetry !== undefined);
  assert.ok(
    liveSnap.alphaTelemetry.bayesianWinProbPct >= 35 &&
      liveSnap.alphaTelemetry.bayesianWinProbPct <= 78,
  );

  // Verify cached runBacktest matches uncached runBacktest identically
  const baseCfg = {
    symbol: 'BTC/USDT',
    timeframe: '1h',
    marketType: 'PERPETUAL' as const,
    initialCapitalUsd: 10_000,
    riskPerTradePct: 1,
    leverage: 2,
    feeRateBps: 5,
    slippageBps: 3,
    fundingRatePer8hPct: 0.01,
    stopLossAtrMult: 1.65,
    takeProfitAtrMult: 2.75,
    monteCarloRuns: 15,
    useTrailingProfitLock: true,
  };
  const uncachedEnsemble = runBacktest(
    bars,
    { ...baseCfg, strategyId: 'INSTITUTIONAL_ALPHA_ENSEMBLE' },
    'UnitTest',
  );
  const benchmark = benchmarkAllStrategies(bars, baseCfg, 'UnitTest');
  const cachedEnsembleEntry = benchmark.entries.find(
    (e) => e.strategyId === 'INSTITUTIONAL_ALPHA_ENSEMBLE',
  );
  assert.ok(cachedEnsembleEntry !== undefined);
  assert.equal(cachedEnsembleEntry.result.totalTrades, uncachedEnsemble.totalTrades);
  assert.equal(cachedEnsembleEntry.result.netProfitUsd, uncachedEnsemble.netProfitUsd);
  assert.equal(cachedEnsembleEntry.result.winRatePct, uncachedEnsemble.winRatePct);

  const empirical = selectEmpiricalWinningBacktest(bars, baseCfg, 'UnitTest');
  assert.ok(STRATEGY_CATALOG.some((s) => s.id === empirical.bestStrategyId));

  const wf = optimizeStrategyWalkForward(
    bars,
    {
      symbol: baseCfg.symbol,
      timeframe: baseCfg.timeframe,
      marketType: baseCfg.marketType,
      initialCapitalUsd: baseCfg.initialCapitalUsd,
      riskPerTradePct: baseCfg.riskPerTradePct,
      leverage: baseCfg.leverage,
      feeRateBps: baseCfg.feeRateBps,
      slippageBps: baseCfg.slippageBps,
      fundingRatePer8hPct: baseCfg.fundingRatePer8hPct,
      monteCarloRuns: 20,
    },
    'UnitTest-WF',
  );
  assert.equal(wf.candidatesEvaluated, 20);
  assert.ok(Number.isFinite(wf.fullHistoryResult.winRatePct));

  // Verify Multi-Agent pipeline enriches fundingCrowdFuel, analogMemorySummary, bestEmpiricalStrategy & executionRoutePlan
  const nowTs = Date.now();
  const livePrice = bars[bars.length - 1].close;
  const agents = createInitialAgentRegistry(new Date(nowTs).toISOString());
  const ticker = {
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL' as const,
    lastPrice: livePrice,
    bidPrice: livePrice - 0.05,
    askPrice: livePrice + 0.05,
    high24h: livePrice + 5,
    low24h: livePrice - 5,
    change24hPct: 2.1,
    volume24hUsd: 800_000_000,
    spreadBps: 0.8,
    volatility24hPct: 3.4,
    fundingRatePct: -0.025,
    openInterestUsd: 350_000_000,
    liquidityScore: 92,
    regime: 'STRONG_BULL' as const,
    rsi14: indicators.rsi14,
    latencyMs: 22,
    tickSize: 0.01,
    lotSize: 0.001,
    minOrderUsd: 5,
    maxLeverage: 50,
    dataStatus: 'LIVE_EXCHANGE' as const,
    tradingStatus: 'TRADING' as const,
    sourceLabel: 'Binance Futures REST',
    timestampUtc: nowTs,
  };
  const orderBook = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    bids: [
      { price: livePrice - 0.05, quantity: 120, totalUsd: (livePrice - 0.05) * 120 },
      { price: livePrice - 0.15, quantity: 220, totalUsd: (livePrice - 0.15) * 220 },
      { price: livePrice - 0.25, quantity: 300, totalUsd: (livePrice - 0.25) * 300 },
    ],
    asks: [
      { price: livePrice + 0.05, quantity: 60, totalUsd: (livePrice + 0.05) * 60 },
      { price: livePrice + 0.15, quantity: 90, totalUsd: (livePrice + 0.15) * 90 },
      { price: livePrice + 0.25, quantity: 110, totalUsd: (livePrice + 0.25) * 110 },
    ],
    imbalanceRatio: 0.42,
    spreadBps: 0.8,
    dataStatus: 'LIVE_EXCHANGE' as const,
    timestampUtc: nowTs,
  };
  const sig = runMultiAgentDecisionPipeline({
    ticker,
    candles: bars,
    orderBook,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: {
      tradingMode: 'PAPER',
      accountEquityUsd: 10_000,
      availableBalanceUsd: 9_500,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      currentDrawdownPct: 0,
      openPositions: [],
      recentIdempotencyKeys: [],
    },
    agents,
    bestEmpiricalStrategy: {
      id: empirical.bestStrategyId,
      label: empirical.bestStrategyLabel,
    },
    analogMemorySummary: {
      matchCount: 4,
      resolvedCount: 4,
      winCount: 3,
      lossCount: 1,
      analogWinRatePct: 75,
      avgRMultiple: 1.4,
      avgSimilarityPct: 78,
      topMatchSymbol: 'BTC/USDT',
    },
  });

  assert.equal(sig.quantAlpha?.alphaTelemetry?.fundingCrowdFuel, 'SHORT_SQUEEZE_FUEL');
  assert.equal(sig.bestEmpiricalStrategyId, empirical.bestStrategyId);
  assert.equal(sig.analogMemorySummary?.analogWinRatePct, 75);
  assert.ok(sig.executionRoutePlan !== undefined);

  const opp = buildDeepVerifiedOpportunity({
    stage1: {
      rank: 1,
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      lastPrice: livePrice,
      bidPrice: livePrice - 0.05,
      askPrice: livePrice + 0.05,
      change24hPct: 2.1,
      volume24hUsd: 800_000_000,
      spreadBps: 0.8,
      volatility24hPct: 3.4,
      rangePositionPct: 72,
      fundingRatePct: -0.025,
      openInterestUsd: 350_000_000,
      maxLeverage: 50,
      archetype: 'SHORT_SQUEEZE',
      preScreenScore: 84,
      liquidityScore: 92,
      deepVerified: false,
      direction: 'LONG',
      signalState: 'PRE_SCREEN',
      confluenceScore: 76,
      htfAlignment: 'ALIGNED_BULL',
      expectedValueR: 0.4,
      riskReward: 2.0,
      recommendedRiskPct: 0.5,
      entryPrice: livePrice,
      stopLoss: 0,
      takeProfit: 0,
      backtestWinRatePct: null,
      backtestProfitFactor: null,
      backtestReturnPct: null,
      backtestTradesCount: 0,
      compositeAlphaScore: 84,
      reasoningSummary: 'pre',
    },
    signal: sig,
    backtest: empirical.bestResult,
    liveTicker: ticker,
  });
  assert.equal(opp.winningStrategyId, empirical.bestStrategyId);
  assert.equal(opp.hurstExponent, sig.quantAlpha?.alphaTelemetry?.hurstExponent);

  const autoEval = evaluateAutoExecutionCandidate({
    config: DEFAULT_AUTO_EXECUTION_CONFIG,
    tradingMode: 'FULL_AUTO',
    opportunity: opp,
    ticker,
    signal: sig,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: {
      mode: 'PAPER',
      initialEquityUsd: 10_000,
      totalEquityUsd: 10_000,
      availableBalanceUsd: 9_500,
      usedMarginUsd: 0,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      totalFeesUsd: 0,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      peakEquityUsd: 10_000,
      currentDrawdownPct: 0,
      winCount: 6,
      lossCount: 4,
      totalClosedTrades: 10,
      winRatePct: 60,
    },
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs: nowTs,
  });
  assert.equal(
    autoEval.orderRequest.executionRoute,
    sig.executionRoutePlan?.routeMode ?? 'DIRECT',
  );
});

test('Spot CVD vs Futures OI-Funding Engine: accurately separates Organic Spot Breakout vs Leveraged Pump Trap, Short Squeeze Fuel, and Long Liquidation Flush', () => {
  const nowTs = Date.now();
  const baseTime = nowTs - 40 * 3600_000;

  const mkBarSeries = (
    count: number,
    opts: { priceDrift: number; clvBias: 'BULL' | 'BEAR' | 'FLAT'; baseVol?: number },
  ): Candle[] => {
    const out: Candle[] = [];
    let px = 100;
    for (let i = 0; i < count; i++) {
      const open = px;
      const close = Math.max(10, Number((px * (1 + opts.priceDrift)).toFixed(4)));
      const range = Math.max(0.4, Math.abs(close - open) + open * 0.01);
      let high = Math.max(open, close) + range * 0.15;
      let low = Math.min(open, close) - range * 0.15;
      if (opts.clvBias === 'BULL') {
        // Close near absolute top of candle (high CLV buying absorption)
        high = Math.max(open, close) + range * 0.05;
        low = Math.min(open, close) - range * 0.95;
      } else if (opts.clvBias === 'BEAR') {
        // Close near absolute bottom of candle (negative CLV distribution)
        high = Math.max(open, close) + range * 0.95;
        low = Math.min(open, close) - range * 0.05;
      }
      out.push({
        timestamp: baseTime + i * 3600_000,
        open,
        high,
        low,
        close,
        volume: (opts.baseVol ?? 1000) * (1 + (i % 3) * 0.12),
      });
      px = close;
    }
    return out;
  };

  const spotTicker = makeValidTicker({
    symbol: 'SOL/USDT',
    baseAsset: 'SOL',
    exchange: 'Binance',
    marketType: 'SPOT',
    lastPrice: 120,
    bidPrice: 119.95,
    askPrice: 120.05,
    openInterestUsd: null,
    fundingRatePct: null,
    timestampUtc: nowTs,
  });
  const perpTickerHealthy = makeValidTicker({
    symbol: 'SOL/USDT',
    baseAsset: 'SOL',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 120.04,
    bidPrice: 120.0,
    askPrice: 120.08,
    openInterestUsd: 260_000_000,
    fundingRatePct: 0.008,
    timestampUtc: nowTs,
  });

  // 1) Organic Spot Breakout: strong Spot buying CLV + moderate OI growth + calm funding
  const organicSpotCandles = mkBarSeries(30, { priceDrift: 0.005, clvBias: 'BULL' });
  const organicPerpCandles = mkBarSeries(30, { priceDrift: 0.005, clvBias: 'BULL' });
  const healthyOi: DerivativeOiPoint[] = Array.from({ length: 14 }, (_, idx) => ({
    timestamp: nowTs - (13 - idx) * 3600_000,
    openInterestUsd: Math.round(240_000_000 * (1 + idx * 0.006)),
  }));
  const organic = computeSpotOiFundingDivergence({
    candles: organicPerpCandles,
    ticker: perpTickerHealthy,
    spotCandles: organicSpotCandles,
    spotTicker,
    derivCandles: organicPerpCandles,
    derivTicker: perpTickerHealthy,
    oiHistory: healthyOi,
  });
  assert.equal(organic.regime, 'ORGANIC_SPOT_BREAKOUT');
  assert.equal(organic.verdictDirection, 'LONG');
  assert.ok(organic.authenticityScore >= 72);
  assert.ok((organic.spotCvdDeltaPct ?? 0) > 15);
  assert.equal(organic.leverageCapMultiplier, 1);
  assert.ok(organic.confidenceAdjustment >= 8);
  assert.equal(organic.oiDataStatus, 'LIVE_HISTORY');

  // 2) Leveraged Pump Trap: price & Perp CVD surging + OI spiking + high funding, while Spot sells into rally
  const trapSpotCandles = mkBarSeries(30, { priceDrift: 0.004, clvBias: 'BEAR' });
  const trapPerpCandles = mkBarSeries(30, { priceDrift: 0.004, clvBias: 'BULL' });
  const trapPerpTicker = {
    ...perpTickerHealthy,
    lastPrice: 120.22,
    fundingRatePct: 0.055,
    openInterestUsd: 330_000_000,
  };
  const spikeOi: DerivativeOiPoint[] = Array.from({ length: 14 }, (_, idx) => ({
    timestamp: nowTs - (13 - idx) * 3600_000,
    openInterestUsd: Math.round(260_000_000 * (1 + idx * 0.02)),
  }));
  const trap = computeSpotOiFundingDivergence({
    candles: trapPerpCandles,
    ticker: trapPerpTicker,
    spotCandles: trapSpotCandles,
    spotTicker,
    derivCandles: trapPerpCandles,
    derivTicker: trapPerpTicker,
    oiHistory: spikeOi,
  });
  assert.equal(trap.regime, 'LEVERAGED_PUMP_TRAP');
  assert.ok(trap.authenticityScore <= 38);
  assert.equal(trap.leverageCapMultiplier, 0.5);
  assert.ok(trap.confidenceAdjustment <= -9);
  assert.ok((trap.spotVsPerpLeadPct ?? 0) < -20);

  // 3) Short Squeeze Fuel: negative funding + backwardation basis while Spot holds firm
  const squeezeSpotCandles = mkBarSeries(30, { priceDrift: 0.002, clvBias: 'BULL' });
  const squeezePerpTicker = {
    ...perpTickerHealthy,
    lastPrice: 119.86, // -11.7 bps discount vs Spot 120
    fundingRatePct: -0.026,
  };
  const squeeze = computeSpotOiFundingDivergence({
    candles: squeezeSpotCandles,
    ticker: squeezePerpTicker,
    spotCandles: squeezeSpotCandles,
    spotTicker,
    derivCandles: squeezeSpotCandles,
    derivTicker: squeezePerpTicker,
    oiHistory: healthyOi,
  });
  assert.equal(squeeze.regime, 'SHORT_SQUEEZE_FUEL');
  assert.equal(squeeze.verdictDirection, 'LONG');
  assert.ok(squeeze.confidenceAdjustment > 0);

  // 4) Long Liquidation Flush: sharp price drop + OI flushing downward while Spot stabilizes
  const flushSpotCandles = mkBarSeries(30, { priceDrift: -0.004, clvBias: 'BULL' });
  const flushPerpCandles = mkBarSeries(30, { priceDrift: -0.004, clvBias: 'BEAR' });
  const flushOi: DerivativeOiPoint[] = Array.from({ length: 14 }, (_, idx) => ({
    timestamp: nowTs - (13 - idx) * 3600_000,
    openInterestUsd: Math.round(300_000_000 * (1 - idx * 0.015)),
  }));
  const flush = computeSpotOiFundingDivergence({
    candles: flushPerpCandles,
    ticker: perpTickerHealthy,
    spotCandles: flushSpotCandles,
    spotTicker,
    derivCandles: flushPerpCandles,
    derivTicker: perpTickerHealthy,
    oiHistory: flushOi,
  });
  assert.equal(flush.regime, 'LONG_LIQUIDATION_FLUSH');
  assert.equal(flush.verdictDirection, 'LONG');
  assert.ok((flush.oiChangePct ?? 0) <= -3.5);

  // 5) Zero-Fabrication & Strict Causality verification
  const spotOnly = computeSpotOiFundingDivergence({
    candles: organicSpotCandles,
    ticker: spotTicker,
    spotCandles: organicSpotCandles,
    spotTicker,
    oiHistory: [], // spot-only: no derivative OI
  });
  assert.equal(spotOnly.oiDataStatus, 'UNAVAILABLE');
  assert.equal(spotOnly.oiChangePct, null);
  assert.equal(spotOnly.fundingRatePct, null);
  assert.equal(spotOnly.openInterestUsdM, null);
  assert.equal(computeRealOiChangePct([{ timestamp: nowTs, openInterestUsd: 1_000_000 }]).oiChangePct, null);

  const prefixOnly = computeSpotOiFundingDivergence({
    candles: organicPerpCandles.slice(0, 22),
    ticker: perpTickerHealthy,
    spotCandles: organicSpotCandles.slice(0, 22),
    spotTicker,
    derivCandles: organicPerpCandles.slice(0, 22),
    derivTicker: perpTickerHealthy,
    oiHistory: healthyOi.slice(0, 10),
  });
  // Mutated suffix candles after idx 21 must never affect computation on slice(0, 22)
  assert.equal(prefixOnly.spotCvdDeltaPct, computeSpotOiFundingDivergence({
    candles: [...organicPerpCandles, ...mkBarSeries(5, { priceDrift: -0.1, clvBias: 'BEAR' })].slice(0, 22),
    ticker: perpTickerHealthy,
    spotCandles: [...organicSpotCandles, ...mkBarSeries(5, { priceDrift: -0.1, clvBias: 'BEAR' })].slice(0, 22),
    spotTicker,
    derivCandles: [...organicPerpCandles, ...mkBarSeries(5, { priceDrift: -0.1, clvBias: 'BEAR' })].slice(0, 22),
    derivTicker: perpTickerHealthy,
    oiHistory: healthyOi.slice(0, 10),
  }).spotCvdDeltaPct);
});

test('Spot CVD vs OI-Funding Integration: pipeline vetos FOMO longs during LEVERAGED_PUMP_TRAP, scales leverage 0.5x, and auto-exec blocks trap entry', () => {
  const nowTs = Date.now();
  const baseTime = nowTs - 65 * 3600_000;
  // Uptrending Perp candles with strong close highs, while Spot candles fade/distribute heavily
  const perpCandles: Candle[] = [];
  const spotCandles: Candle[] = [];
  let px = 100;
  for (let i = 0; i < 65; i++) {
    const open = px;
    const close = Number((px * (i > 48 ? 1.005 : 1.001)).toFixed(4));
    const range = Math.max(0.5, close * 0.015);
    perpCandles.push({
      timestamp: baseTime + i * 3600_000,
      open,
      high: close + range * 0.04,
      low: Math.min(open, close) - range * 0.9,
      close,
      volume: 4500,
    });
    spotCandles.push({
      timestamp: baseTime + i * 3600_000,
      open,
      high: Math.max(open, close) + range * 0.95,
      low: close - range * 0.04,
      close,
      volume: 3000,
    });
    px = close;
  }

  const lastPx = perpCandles[perpCandles.length - 1].close;
  const perpTicker = makeValidTicker({
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: lastPx,
    bidPrice: lastPx - 0.05,
    askPrice: lastPx + 0.05,
    spreadBps: 0.9,
    liquidityScore: 95,
    volume24hUsd: 950_000_000,
    fundingRatePct: 0.058,
    openInterestUsd: 420_000_000,
    timestampUtc: nowTs,
  });
  const spotTicker = makeValidTicker({
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    exchange: 'Binance',
    marketType: 'SPOT',
    lastPrice: lastPx * 0.9985,
    bidPrice: lastPx * 0.9984,
    askPrice: lastPx * 0.9986,
    openInterestUsd: null,
    fundingRatePct: null,
    timestampUtc: nowTs,
  });
  const spikeOi: DerivativeOiPoint[] = Array.from({ length: 14 }, (_, idx) => ({
    timestamp: nowTs - (13 - idx) * 3600_000,
    openInterestUsd: Math.round(330_000_000 * (1 + idx * 0.019)),
  }));
  const book: OrderBookSnapshot = {
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    timestampUtc: nowTs,
    bids: [{ price: lastPx - 0.05, quantity: 30, totalUsd: 30 * lastPx }],
    asks: [{ price: lastPx + 0.05, quantity: 22, totalUsd: 22 * lastPx }],
    spreadBps: 0.9,
    imbalanceRatio: 0.16,
    dataStatus: 'LIVE_EXCHANGE',
  };

  const trapSignal = runMultiAgentDecisionPipeline({
    ticker: perpTicker,
    candles: perpCandles,
    htfCandles: perpCandles,
    orderBook: book,
    riskConfig: { ...DEFAULT_RISK_CONFIG, defaultLeverage: 10 },
    riskContext: makeBaseContext(),
    agents: createInitialAgentRegistry(new Date(nowTs).toISOString()),
    allTickers: [perpTicker, spotTicker],
    spotCandles,
    spotTicker,
    derivCandles: perpCandles,
    derivTicker: perpTicker,
    oiHistory: spikeOi,
  });

  assert.equal(trapSignal.quantIntel?.spotOiDivergence?.regime, 'LEVERAGED_PUMP_TRAP');
  assert.equal(trapSignal.quantIntel?.spotOiDivergence?.leverageCapMultiplier, 0.5);
  // De-leveraging halves effective leverage (10 -> 5) and blocks LONG FOMO trap
  assert.ok(trapSignal.leverage <= 5);
  assert.notEqual(trapSignal.direction, 'LONG');
  assert.equal(trapSignal.state, 'REJECTED');

  // Auto Execution guard must also reject any synthetic LONG signal if Spot-OI shows LEVERAGED_PUMP_TRAP
  const forcedLongTrapSignal: TradingSignal = {
    ...trapSignal,
    direction: 'LONG',
    state: 'APPROVED',
    confidenceScore: 85,
    expectedValueR: 0.6,
    riskReward: 2.2,
    htfAlignment: 'ALIGNED_BULL',
  };
  const trapOpp = buildDeepVerifiedOpportunity({
    stage1: {
      rank: 1,
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      lastPrice: lastPx,
      bidPrice: lastPx - 0.05,
      askPrice: lastPx + 0.05,
      change24hPct: 4.5,
      volume24hUsd: 950_000_000,
      spreadBps: 0.9,
      volatility24hPct: 3.5,
      rangePositionPct: 92,
      fundingRatePct: 0.058,
      openInterestUsd: 420_000_000,
      maxLeverage: 20,
      archetype: 'MOMENTUM_BREAKOUT',
      preScreenScore: 82,
      liquidityScore: 95,
      deepVerified: false,
      direction: 'LONG',
      signalState: 'PRE_SCREEN',
      confluenceScore: 80,
      htfAlignment: 'ALIGNED_BULL',
      expectedValueR: 0.6,
      riskReward: 2.2,
      recommendedRiskPct: 0.5,
      entryPrice: lastPx,
      stopLoss: lastPx * 0.97,
      takeProfit: lastPx * 1.07,
      backtestWinRatePct: null,
      backtestProfitFactor: null,
      backtestReturnPct: null,
      backtestTradesCount: 0,
      compositeAlphaScore: 82,
      reasoningSummary: 'test',
    },
    signal: forcedLongTrapSignal,
    backtest: null,
    liveTicker: perpTicker,
  });
  assert.equal(trapOpp.spotOiRegime, 'LEVERAGED_PUMP_TRAP');

  const blockedAuto = evaluateAutoExecutionCandidate({
    config: DEFAULT_AUTO_EXECUTION_CONFIG,
    tradingMode: 'FULL_AUTO',
    opportunity: trapOpp,
    ticker: perpTicker,
    signal: forcedLongTrapSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: {
      mode: 'PAPER',
      initialEquityUsd: 10_000,
      totalEquityUsd: 10_000,
      availableBalanceUsd: 9_500,
      usedMarginUsd: 0,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      totalFeesUsd: 0,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      peakEquityUsd: 10_000,
      currentDrawdownPct: 0,
      winCount: 5,
      lossCount: 3,
      totalClosedTrades: 8,
      winRatePct: 62.5,
    },
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs: nowTs,
  });
  assert.equal(blockedAuto.passed, false);
  assert.ok(blockedAuto.gateFailures.some((f) => f.includes('Bẫy đòn bẩy Perp')));
});

test('Whale Capital Flow & Early Pump/Dump Manipulation Engine: detects Early Ignition Pump, Spoof Pump Trap, Shark Accumulation, Coordinated Dump, Zero-Fabrication, and Market-Wide Rotation', () => {
  const nowTs = Date.now();
  const baseTime = nowTs - 36 * 3600_000;

  const mkCandles = (count: number, drift: number, clvBias: 'BULL' | 'BEAR' | 'FLAT'): Candle[] => {
    const out: Candle[] = [];
    let px = 100;
    for (let i = 0; i < count; i++) {
      const open = px;
      const close = Number((px * (1 + drift)).toFixed(4));
      const range = Math.max(0.4, Math.abs(close - open) + open * 0.01);
      const high =
        clvBias === 'BEAR'
          ? Math.max(open, close) + range * 0.9
          : Math.max(open, close) + range * 0.08;
      const low =
        clvBias === 'BULL'
          ? Math.min(open, close) - range * 0.9
          : Math.min(open, close) - range * 0.08;
      out.push({
        timestamp: baseTime + i * 3600_000,
        open,
        high,
        low,
        close,
        volume: 3000 + (i % 4) * 200,
      });
      px = close;
    }
    return out;
  };

  const ticker = makeValidTicker({
    symbol: 'SOL/USDT',
    baseAsset: 'SOL',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 120,
    bidPrice: 119.95,
    askPrice: 120.05,
    volume24hUsd: 200_000_000, // adaptive whale threshold = clamp(200M * 0.00015, 5k, 50k) = 30,000
    change24hPct: 4.5,
    fundingRatePct: 0.01,
    timestampUtc: nowTs,
  });

  // 1) EARLY_IGNITION_PUMP: Live whale buy prints accelerating sharply in recent 20% tape
  const baseTrades: ExchangeTradePrint[] = [];
  for (let i = 0; i < 24; i++) {
    baseTrades.push({
      id: `T-BASE-${i}`,
      timestamp: nowTs - 600_000 + i * 20_000, // slow baseline spacing (20s)
      price: 119.5 + i * 0.02,
      quantity: 40,
      notionalUsd: 4_800,
      side: i % 2 === 0 ? 'BUY' : 'SELL',
    });
  }
  for (let i = 0; i < 8; i++) {
    baseTrades.push({
      id: `T-IGN-${i}`,
      timestamp: nowTs - 8_000 + i * 1_000, // high velocity 1s cadence + big $60k whale buys
      price: 120.0 + i * 0.05,
      quantity: 500,
      notionalUsd: 60_000,
      side: 'BUY',
    });
  }
  const posBull: WhalePositioningRatioPoint[] = [
    {
      timestamp: nowTs - 60_000,
      topTraderLongShortRatio: 1.62,
      globalLongShortRatio: 1.18,
      takerBuySellRatio: 1.45,
    },
  ];
  const earlyPump = computeWhaleCapitalFlow({
    candles: mkCandles(30, 0.003, 'BULL'),
    ticker,
    recentTrades: baseTrades,
    positioningHistory: posBull,
  });
  assert.equal(earlyPump.phase, 'EARLY_IGNITION_PUMP');
  assert.equal(earlyPump.verdictDirection, 'LONG');
  assert.equal(earlyPump.earlyDetectionUrgency, 'CRITICAL_EARLY');
  assert.equal(earlyPump.whaleThresholdUsd, 30_000);
  assert.ok((earlyPump.whaleNetFlowUsd ?? 0) >= 400_000);
  assert.ok((earlyPump.tradeVelocityRatio ?? 0) > 1.8);
  assert.ok((earlyPump.smartVsRetailSpread ?? 0) > 0.3);
  assert.equal(earlyPump.tapeDataStatus, 'LIVE_TRADES');
  assert.equal(earlyPump.positioningStatus, 'LIVE_RATIOS');

  // 2) SPOOF_PUMP_TRAP: L2 bid wall pulled twice before price ever touched wall + whales selling
  const obSnap1: OrderBookSnapshot = {
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    timestampUtc: nowTs - 12_000,
    bids: [
      { price: 119.9, quantity: 100, totalUsd: 11_990 },
      { price: 119.5, quantity: 100, totalUsd: 11_950 },
      { price: 118.8, quantity: 4000, totalUsd: 475_200 }, // huge bid wall below bestBid
      { price: 118.2, quantity: 3500, totalUsd: 413_700 },
    ],
    asks: [
      { price: 120.1, quantity: 120, totalUsd: 14_412 },
      { price: 120.5, quantity: 110, totalUsd: 13_255 },
    ],
    spreadBps: 1.6,
    imbalanceRatio: 0.7,
    dataStatus: 'LIVE_EXCHANGE',
  };
  const obSnap2: OrderBookSnapshot = {
    ...obSnap1,
    timestampUtc: nowTs - 6_000,
    bids: [
      { price: 120.0, quantity: 100, totalUsd: 12_000 },
      { price: 119.6, quantity: 100, totalUsd: 11_960 },
      // both $475k and $413k bid walls vanished while bestBid rose to 120.0 (never filled!)
    ],
  };
  const obSnap3: OrderBookSnapshot = {
    ...obSnap2,
    timestampUtc: nowTs,
    bids: [
      { price: 120.05, quantity: 90, totalUsd: 10_804 },
      { price: 119.7, quantity: 90, totalUsd: 10_773 },
      { price: 118.9, quantity: 4200, totalUsd: 499_380 }, // flashed again
    ],
  };
  const obSnap4: OrderBookSnapshot = {
    ...obSnap3,
    timestampUtc: nowTs + 2_000,
    bids: [
      { price: 120.1, quantity: 80, totalUsd: 9_608 },
      { price: 119.8, quantity: 80, totalUsd: 9_584 },
    ],
  };
  const spoofCheck = analyzeL2SpoofAndWalls([obSnap1, obSnap2, obSnap3], obSnap4);
  assert.ok(spoofCheck.bidWallPullCount >= 3);
  assert.equal(spoofCheck.dominantWallAction, 'BID_SPOOF_PULL');
  assert.ok(spoofCheck.spoofRiskScore >= 60);

  const whaleDumpTrades: ExchangeTradePrint[] = Array.from({ length: 20 }, (_, i) => ({
    id: `T-TRAP-${i}`,
    timestamp: nowTs - 20_000 + i * 1_000,
    price: 120.1,
    quantity: i < 8 ? 450 : 30,
    notionalUsd: i < 8 ? 54_000 : 3_600,
    side: i < 8 ? 'SELL' : 'BUY',
  }));
  const spoofTrap = computeWhaleCapitalFlow({
    candles: mkCandles(30, 0.004, 'BEAR'),
    ticker,
    orderBookHistory: [obSnap1, obSnap2, obSnap3],
    orderBook: obSnap4,
    recentTrades: whaleDumpTrades,
    positioningHistory: [
      {
        timestamp: nowTs,
        topTraderLongShortRatio: 0.92,
        globalLongShortRatio: 1.48,
        takerBuySellRatio: 0.88,
      },
    ],
  });
  assert.equal(spoofTrap.phase, 'SPOOF_PUMP_TRAP');
  assert.ok(spoofTrap.manipulationRiskScore >= 65);
  assert.equal(spoofTrap.leverageCapMultiplier, 0.45);
  assert.equal(spoofTrap.confidenceAdjustment, -14);

  // 3) SHARK_ACCUMULATION: calm/slight pullback candles, net positive whale buys + top traders accumulating
  const accumTrades: ExchangeTradePrint[] = Array.from({ length: 20 }, (_, i) => ({
    id: `T-ACC-${i}`,
    timestamp: nowTs - 120_000 + i * 6_000,
    price: 119.0,
    quantity: i % 2 === 0 ? 350 : 25,
    notionalUsd: i % 2 === 0 ? 41_650 : 2_975,
    side: i % 2 === 0 ? 'BUY' : 'SELL',
  }));
  const accum = computeWhaleCapitalFlow({
    candles: mkCandles(30, -0.001, 'BULL'),
    ticker,
    recentTrades: accumTrades,
    positioningHistory: posBull,
  });
  assert.equal(accum.phase, 'SHARK_ACCUMULATION');
  assert.equal(accum.verdictDirection, 'LONG');
  assert.ok(accum.smartMoneyScore >= 68);

  // 4) COORDINATED_DUMP: intense whale selling + negative candles
  const dumpTrades: ExchangeTradePrint[] = Array.from({ length: 22 }, (_, i) => ({
    id: `T-DMP-${i}`,
    timestamp: nowTs - 30_000 + i * 1_200,
    price: 116.0 - i * 0.1,
    quantity: i < 16 ? 500 : 20,
    notionalUsd: i < 16 ? 58_000 : 2_300,
    side: i < 16 ? 'SELL' : 'BUY',
  }));
  const coordDump = computeWhaleCapitalFlow({
    candles: mkCandles(30, -0.008, 'BEAR'),
    ticker,
    recentTrades: dumpTrades,
  });
  assert.equal(coordDump.phase, 'COORDINATED_DUMP');
  assert.equal(coordDump.verdictDirection, 'SHORT');

  // 5) Zero-Fabrication Fallback: empty trade tape & positioning must NEVER invent USD whale flow or L/S ratios
  const noTape = computeWhaleCapitalFlow({
    candles: mkCandles(30, 0.001, 'BULL'),
    ticker,
    recentTrades: [],
    positioningHistory: [],
  });
  assert.equal(noTape.tapeDataStatus, 'OHLCV_PROXY');
  assert.equal(noTape.positioningStatus, 'UNAVAILABLE');
  assert.equal(noTape.whaleNetFlowUsd, null);
  assert.equal(noTape.retailNetFlowUsd, null);
  assert.equal(noTape.takerBuyPct, null);
  assert.equal(noTape.topTraderLongShortRatio, null);
  assert.equal(noTape.globalLongShortRatio, null);

  // 6) Market-Wide Capital Flow & Rotation Matrix: classifies RISK_ON_ALT_ROTATION vs BTC_DOMINANCE_SIPHON
  const btcTicker = makeValidTicker({
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: 92_000,
    change24hPct: 1.1,
    volume24hUsd: 8_000_000_000,
    timestampUtc: nowTs,
  });
  const suiSpot = makeValidTicker({
    symbol: 'SUI/USDT',
    baseAsset: 'SUI',
    exchange: 'OKX',
    marketType: 'SPOT',
    lastPrice: 3.4,
    change24hPct: 8.6,
    volume24hUsd: 650_000_000,
    timestampUtc: nowTs,
  });
  const arbPerp = makeValidTicker({
    symbol: 'ARB/USDT',
    baseAsset: 'ARB',
    exchange: 'Bybit',
    marketType: 'PERPETUAL',
    lastPrice: 1.15,
    change24hPct: 5.2,
    volume24hUsd: 420_000_000,
    fundingRatePct: 0.052, // overheated leverage trap signature
    timestampUtc: nowTs,
  });

  const altRotation = computeMarketWideCapitalFlow({
    tickers: [btcTicker, suiSpot, arbPerp],
    whaleSignalsByPair: {
      'SUI/USDT|SPOT|OKX': earlyPump,
    },
    nowMs: nowTs,
  });
  assert.equal(altRotation.rotationRegime, 'RISK_ON_ALT_ROTATION');
  assert.ok(altRotation.altcoinsNetFlowBiasPct > altRotation.majorsNetFlowBiasPct);
  assert.ok(altRotation.venueFlows.length >= 3);
  assert.ok(altRotation.earlyWhaleAnomalies.some((a) => a.symbol === 'SUI/USDT'));

  const btcSiphon = computeMarketWideCapitalFlow({
    tickers: [
      { ...btcTicker, change24hPct: 2.8 },
      { ...suiSpot, change24hPct: -3.2 },
      { ...arbPerp, change24hPct: -4.1 },
    ],
    nowMs: nowTs,
  });
  assert.equal(btcSiphon.rotationRegime, 'BTC_DOMINANCE_SIPHON');
});

test('Whale Capital Flow integration: Multi-Agent Pipeline ON_CHAIN_INTELLIGENCE vote + Spoof Trap veto, Market Screener ranking/fields, and Auto-Execution Guard', () => {
  const nowTs = Date.now();
  const baseTs = nowTs - 120 * 3600_000;
  const bullCandles: Candle[] = [];
  let px = 100;
  for (let i = 0; i < 120; i++) {
    const open = px;
    const close = Number((px * (i > 95 ? 1.006 : 1.002)).toFixed(4));
    const high = Number((Math.max(open, close) * 1.004).toFixed(4));
    const low = Number((Math.min(open, close) * 0.996).toFixed(4));
    bullCandles.push({
      timestamp: baseTs + i * 3600_000,
      open,
      high,
      low,
      close,
      volume: 4500 + (i % 5) * 400,
    });
    px = close;
  }
  const lastPx = bullCandles[bullCandles.length - 1].close;

  const perpTicker = makeValidTicker({
    symbol: 'SOL/USDT',
    baseAsset: 'SOL',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: lastPx,
    bidPrice: Number((lastPx - 0.05).toFixed(4)),
    askPrice: Number((lastPx + 0.05).toFixed(4)),
    spreadBps: 1.5,
    liquidityScore: 92,
    volume24hUsd: 240_000_000,
    change24hPct: 5.2,
    fundingRatePct: 0.012,
    openInterestUsd: 180_000_000,
    timestampUtc: nowTs,
  });

  // Spoof trap L2 history (bid wall placed and pulled twice before price ever touched wall) + whale sell tape
  const spoofSnap1: OrderBookSnapshot = {
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    timestampUtc: nowTs - 12_000,
    bids: [
      { price: Number((lastPx - 0.1).toFixed(4)), quantity: 50, totalUsd: 50 * lastPx },
      { price: Number((lastPx - 1.2).toFixed(4)), quantity: 4000, totalUsd: 4000 * lastPx },
    ],
    asks: [
      { price: Number((lastPx + 0.1).toFixed(4)), quantity: 60, totalUsd: 60 * lastPx },
      { price: Number((lastPx + 0.9).toFixed(4)), quantity: 90, totalUsd: 90 * lastPx },
    ],
    spreadBps: 1.5,
    imbalanceRatio: 0.45,
    dataStatus: 'LIVE_EXCHANGE',
  };
  const spoofSnap2: OrderBookSnapshot = {
    ...spoofSnap1,
    timestampUtc: nowTs - 8_000,
    bids: [
      { price: Number((lastPx - 0.1).toFixed(4)), quantity: 52, totalUsd: 52 * lastPx },
      { price: Number((lastPx - 1.2).toFixed(4)), quantity: 45, totalUsd: 45 * lastPx }, // 1st pull
    ],
    imbalanceRatio: -0.1,
  };
  const spoofSnap3: OrderBookSnapshot = {
    ...spoofSnap1,
    timestampUtc: nowTs - 4_000,
    bids: [
      { price: Number((lastPx - 0.1).toFixed(4)), quantity: 48, totalUsd: 48 * lastPx },
      { price: Number((lastPx - 1.5).toFixed(4)), quantity: 4500, totalUsd: 4500 * lastPx }, // new wall placed
    ],
    imbalanceRatio: 0.48,
  };
  const spoofSnapFinal: OrderBookSnapshot = {
    ...spoofSnap1,
    timestampUtc: nowTs,
    bids: [
      { price: Number((lastPx - 0.1).toFixed(4)), quantity: 45, totalUsd: 45 * lastPx },
      { price: Number((lastPx - 1.5).toFixed(4)), quantity: 40, totalUsd: 40 * lastPx }, // 2nd pull
    ],
    asks: [
      { price: Number((lastPx + 0.1).toFixed(4)), quantity: 80, totalUsd: 80 * lastPx },
      { price: Number((lastPx + 0.8).toFixed(4)), quantity: 95, totalUsd: 95 * lastPx },
    ],
    imbalanceRatio: -0.15,
  };

  const spoofSellTrades: ExchangeTradePrint[] = Array.from({ length: 20 }, (_, i) => ({
    id: `SP-${i}`,
    timestamp: nowTs - 60_000 + i * 2_500,
    price: lastPx,
    quantity: i < 14 ? 420 : 25,
    notionalUsd: i < 14 ? 420 * lastPx : 25 * lastPx,
    side: i < 14 ? 'SELL' : 'BUY',
  }));
  const posTrap: WhalePositioningRatioPoint[] = [
    {
      timestamp: nowTs - 60_000,
      topTraderLongShortRatio: 0.82,
      globalLongShortRatio: 1.75,
      takerBuySellRatio: 0.72,
    },
  ];

  const spoofSignal = runMultiAgentDecisionPipeline({
    ticker: perpTicker,
    candles: bullCandles,
    htfCandles: bullCandles,
    orderBook: spoofSnapFinal,
    orderBookHistory: [spoofSnap1, spoofSnap2, spoofSnap3, spoofSnapFinal],
    recentTrades: spoofSellTrades,
    positioningHistory: posTrap,
    riskConfig: { ...DEFAULT_RISK_CONFIG, defaultLeverage: 10 },
    riskContext: makeBaseContext(),
    agents: createInitialAgentRegistry(new Date(nowTs).toISOString()),
  });

  assert.equal(spoofSignal.debateRounds?.length, 7);
  assert.equal(spoofSignal.debateRounds?.[6]?.phase, 'VERDICT');
  const onChainVote = spoofSignal.agentVotes.find((v) => v.agentId === 'ON_CHAIN_INTELLIGENCE');
  assert.ok(onChainVote);
  assert.equal(onChainVote.stance, 'BEARISH');
  assert.equal(spoofSignal.quantIntel?.whaleFlow?.phase, 'SPOOF_PUMP_TRAP');
  assert.ok(spoofSignal.leverage <= 5);
  assert.notEqual(spoofSignal.direction, 'LONG');
  assert.equal(spoofSignal.state, 'REJECTED');

  // Early Ignition Pump: accelerating whale buys + top traders leading long
  const ignTrades: ExchangeTradePrint[] = [
    ...Array.from({ length: 20 }, (_, i) => ({
      id: `IG-BASE-${i}`,
      timestamp: nowTs - 400_000 + i * 18_000,
      price: lastPx * 0.995,
      quantity: 30,
      notionalUsd: 30 * lastPx,
      side: (i % 2 === 0 ? 'BUY' : 'SELL') as 'BUY' | 'SELL',
    })),
    ...Array.from({ length: 8 }, (_, i) => ({
      id: `IG-HOT-${i}`,
      timestamp: nowTs - 8_000 + i * 900,
      price: lastPx,
      quantity: 550,
      notionalUsd: 550 * lastPx,
      side: 'BUY' as const,
    })),
  ];
  const posBull: WhalePositioningRatioPoint[] = [
    {
      timestamp: nowTs - 60_000,
      topTraderLongShortRatio: 1.68,
      globalLongShortRatio: 1.15,
      takerBuySellRatio: 1.55,
    },
  ];
  const ignSignal = runMultiAgentDecisionPipeline({
    ticker: perpTicker,
    candles: bullCandles,
    htfCandles: bullCandles,
    orderBook: {
      ...spoofSnapFinal,
      bids: [{ price: Number((lastPx - 0.05).toFixed(4)), quantity: 220, totalUsd: 220 * lastPx }],
      asks: [{ price: Number((lastPx + 0.05).toFixed(4)), quantity: 80, totalUsd: 80 * lastPx }],
      imbalanceRatio: 0.45,
    },
    recentTrades: ignTrades,
    positioningHistory: posBull,
    riskConfig: { ...DEFAULT_RISK_CONFIG, defaultLeverage: 10 },
    riskContext: makeBaseContext(),
    agents: createInitialAgentRegistry(new Date(nowTs).toISOString()),
  });

  assert.equal(ignSignal.quantIntel?.whaleFlow?.phase, 'EARLY_IGNITION_PUMP');
  const ignVote = ignSignal.agentVotes.find((v) => v.agentId === 'ON_CHAIN_INTELLIGENCE');
  assert.equal(ignVote?.stance, 'BULLISH');
  assert.ok(
    (ignSignal.quantIntel?.compositeEdgeScore ?? 0) >
      (spoofSignal.quantIntel?.compositeEdgeScore ?? 100),
  );

  // Market Screener propagates whale metrics & boosts aligned opportunity above trap
  const stage1Template = {
    rank: 1,
    symbol: 'SOL/USDT',
    baseAsset: 'SOL',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    exchangeId: 'binance',
    marketType: 'PERPETUAL' as const,
    lastPrice: lastPx,
    bidPrice: Number((lastPx - 0.05).toFixed(4)),
    askPrice: Number((lastPx + 0.05).toFixed(4)),
    change24hPct: 5.2,
    volume24hUsd: 240_000_000,
    spreadBps: 1.5,
    volatility24hPct: 3.8,
    rangePositionPct: 86,
    fundingRatePct: 0.012,
    openInterestUsd: 180_000_000,
    maxLeverage: 20,
    archetype: 'MOMENTUM_BREAKOUT' as const,
    preScreenScore: 84,
    liquidityScore: 92,
    deepVerified: false,
    direction: 'LONG' as const,
    signalState: 'PRE_SCREEN' as const,
    confluenceScore: 82,
    htfAlignment: 'ALIGNED_BULL' as const,
    expectedValueR: 0.55,
    riskReward: 2.2,
    recommendedRiskPct: 0.5,
    entryPrice: lastPx,
    stopLoss: lastPx * 0.97,
    takeProfit: lastPx * 1.066,
    backtestWinRatePct: null,
    backtestProfitFactor: null,
    backtestReturnPct: null,
    backtestTradesCount: 0,
    compositeAlphaScore: 84,
    reasoningSummary: 'test',
  };

  const ignOpp = buildDeepVerifiedOpportunity({
    stage1: stage1Template,
    signal: ignSignal,
    backtest: null,
    liveTicker: perpTicker,
  });
  assert.equal(ignOpp.whaleFlowPhase, 'EARLY_IGNITION_PUMP');
  assert.ok((ignOpp.smartMoneyScore ?? 0) >= 65);
  assert.ok((ignOpp.whaleNetFlowUsd ?? 0) > 0);
  assert.ok((ignOpp.takerBuyPct ?? 0) > 60);

  const forcedSpoofLongSignal: TradingSignal = {
    ...spoofSignal,
    direction: 'LONG',
    state: 'APPROVED',
    confidenceScore: 84,
    expectedValueR: 0.5,
    riskReward: 2.2,
    htfAlignment: 'ALIGNED_BULL',
  };
  const spoofOpp = buildDeepVerifiedOpportunity({
    stage1: stage1Template,
    signal: forcedSpoofLongSignal,
    backtest: null,
    liveTicker: perpTicker,
  });
  assert.equal(spoofOpp.whaleFlowPhase, 'SPOOF_PUMP_TRAP');
  assert.ok(ignOpp.compositeAlphaScore > spoofOpp.compositeAlphaScore);

  const blockedSpoofAuto = evaluateAutoExecutionCandidate({
    config: DEFAULT_AUTO_EXECUTION_CONFIG,
    tradingMode: 'FULL_AUTO',
    opportunity: spoofOpp,
    ticker: perpTicker,
    signal: forcedSpoofLongSignal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: {
      mode: 'PAPER',
      initialEquityUsd: 10_000,
      totalEquityUsd: 10_000,
      availableBalanceUsd: 9_500,
      usedMarginUsd: 0,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      totalFeesUsd: 0,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      peakEquityUsd: 10_000,
      currentDrawdownPct: 0,
      winCount: 5,
      lossCount: 3,
      totalClosedTrades: 8,
      winRatePct: 62.5,
    },
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs: nowTs,
  });
  assert.equal(blockedSpoofAuto.passed, false);
  assert.ok(blockedSpoofAuto.gateFailures.some((f) => f.includes('SPOOF_PUMP_TRAP')));
  assert.ok(blockedSpoofAuto.orderRequest.leverage <= Math.round(spoofSignal.leverage * 0.5));

  // Regression check: WHALE_DISTRIBUTION triggered via Top/Retail L/S spread with positive whale tape net keeps +$ sign in rationale
  const fadingCandles = bullCandles.map((c, idx) =>
    idx >= bullCandles.length - 8
      ? { ...c, close: c.low + (c.high - c.low) * 0.42 }
      : c,
  );
  const posWhaleDivSignal = runMultiAgentDecisionPipeline({
    ticker: perpTicker,
    candles: fadingCandles,
    htfCandles: fadingCandles,
    orderBook: {
      ...spoofSnapFinal,
      bids: [{ price: Number((lastPx - 0.05).toFixed(4)), quantity: 100, totalUsd: 100 * lastPx }],
      asks: [{ price: Number((lastPx + 0.05).toFixed(4)), quantity: 100, totalUsd: 100 * lastPx }],
      imbalanceRatio: 0,
    },
    recentTrades: Array.from({ length: 24 }, (_, i) => ({
      id: `DIV-${i}`,
      timestamp: nowTs - 60_000 + i * 2_000,
      price: lastPx,
      quantity: i < 4 ? 360 : 30,
      notionalUsd: (i < 4 ? 360 : 30) * lastPx,
      side: i < 3 || i >= 10 ? ('BUY' as const) : ('SELL' as const),
    })),
    positioningHistory: [
      {
        timestamp: nowTs - 60_000,
        topTraderLongShortRatio: 2.15,
        globalLongShortRatio: 2.85,
        takerBuySellRatio: 1.05,
      },
    ],
    riskConfig: { ...DEFAULT_RISK_CONFIG, defaultLeverage: 10 },
    riskContext: makeBaseContext(),
    agents: createInitialAgentRegistry(new Date(nowTs).toISOString()),
  });
  assert.equal(posWhaleDivSignal.quantIntel?.whaleFlow?.phase, 'WHALE_DISTRIBUTION');
  assert.ok((posWhaleDivSignal.quantIntel?.whaleFlow?.whaleNetFlowUsd ?? 0) > 0);
  assert.ok(!posWhaleDivSignal.quantIntel?.whaleFlow?.rationale.includes('Whale xả ròng -'));
  assert.ok(posWhaleDivSignal.quantIntel?.whaleFlow?.rationale.includes('+$'));
});

test('Self-Pruning & Dynamic Profit Allocation: prunes losing strategies/symbols, boosts Elite Alpha, and caps allocation <= maxRiskPerTradePct', () => {
  const now = Date.UTC(2026, 11, 5, 12, 0, 0);
  const ts = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();

  const report = evaluateStrategyHealthFromOutcomes(
    [
      // 5 winning outcomes on INSTITUTIONAL_ALPHA_ENSEMBLE -> ELITE_ALPHA
      { symbol: 'BTC/USDT', pnlUsd: 180, rMultiple: 1.8, closedAtUtc: ts(10), strategyName: 'AutoAlpha · Adaptive Confluence Alpha v6 (INSTITUTIONAL_ALPHA_ENSEMBLE)' },
      { symbol: 'ETH/USDT', pnlUsd: 145, rMultiple: 1.45, closedAtUtc: ts(20), strategyName: 'INSTITUTIONAL_ALPHA_ENSEMBLE' },
      { symbol: 'SOL/USDT', pnlUsd: 110, rMultiple: 1.1, closedAtUtc: ts(30), strategyName: 'Omnisent Elite Ensemble v6' },
      { symbol: 'BTC/USDT', pnlUsd: 95, rMultiple: 0.95, closedAtUtc: ts(40), strategyName: 'INSTITUTIONAL_ALPHA_ENSEMBLE' },
      { symbol: 'ETH/USDT', pnlUsd: -40, rMultiple: -0.4, closedAtUtc: ts(50), strategyName: 'INSTITUTIONAL_ALPHA_ENSEMBLE' },

      // 5 losing outcomes on QUANT_LIQUIDITY_REVERSION + 3 consecutive losses on DOGE/USDT -> PRUNED_LOSING
      { symbol: 'DOGE/USDT', pnlUsd: -90, rMultiple: -0.9, closedAtUtc: ts(5), strategyName: 'AutoAlpha · Adaptive Confluence Alpha v6 (QUANT_LIQUIDITY_REVERSION)' },
      { symbol: 'DOGE/USDT', pnlUsd: -85, rMultiple: -0.85, closedAtUtc: ts(15), strategyName: 'QUANT_LIQUIDITY_REVERSION' },
      { symbol: 'DOGE/USDT', pnlUsd: -70, rMultiple: -0.7, closedAtUtc: ts(25), strategyName: 'Liquidity Sweep & Pivot Reversion' },
      { symbol: 'XRP/USDT', pnlUsd: -65, rMultiple: -0.65, closedAtUtc: ts(35), strategyName: 'QUANT_LIQUIDITY_REVERSION' },
      { symbol: 'XRP/USDT', pnlUsd: 30, rMultiple: 0.3, closedAtUtc: ts(45), strategyName: 'QUANT_LIQUIDITY_REVERSION' },
    ],
    new Date(now).toISOString(),
  );

  assert.equal(report.totalClosedTrades, 10);
  assert.ok(report.eliteStrategyIds.includes('INSTITUTIONAL_ALPHA_ENSEMBLE'));
  assert.ok(report.prunedStrategyIds.includes('QUANT_LIQUIDITY_REVERSION'));
  assert.ok(report.prunedSymbols.includes('DOGE/USDT'));

  const eliteAlloc = computeDynamicProfitAllocation({
    baseRiskPct: 0.5,
    maxRiskPct: 0.75,
    confluenceScore: 86,
    htfAlignment: 'ALIGNED_BULL',
    winProbability: 0.65,
    expectedValueR: 0.48,
    strategyHealthScale: 1.25,
    portfolioLossStreak: 0,
    empiricalProfitFactor: 2.1,
  });
  assert.equal(eliteAlloc.allocationTier, 'ELITE_COMPOUND');
  assert.ok(eliteAlloc.recommendedRiskPct > 0.5 && eliteAlloc.recommendedRiskPct <= 0.75);

  const throttledAlloc = computeDynamicProfitAllocation({
    baseRiskPct: 0.5,
    maxRiskPct: 0.75,
    confluenceScore: 70,
    htfAlignment: 'NEUTRAL',
    winProbability: 0.52,
    expectedValueR: 0.1,
    strategyHealthScale: 0.5,
    portfolioLossStreak: 3,
    empiricalProfitFactor: 0.9,
  });
  assert.equal(throttledAlloc.allocationTier, 'DEFENSIVE_THROTTLED');
  assert.ok(throttledAlloc.recommendedRiskPct < 0.5);
});

test('Empirical Backtest Survival & Walk-Forward Pruning: flags losing systems, prefers surviving strategies, and checks rejection-wick guard', () => {
  const baseNow = Date.UTC(2026, 11, 5, 12, 0, 0);
  const trendCandles = makeTestCandles('SOL/USDT', 160, 180, 3600_000, baseNow).map((c, idx) => {
    const mult = 1 + idx * 0.0022;
    return {
      ...c,
      open: c.open * mult,
      high: c.high * mult,
      low: c.low * mult,
      close: c.close * mult,
    };
  });

  const cfg = {
    strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA' as const,
    symbol: 'SOL/USDT',
    timeframe: '1h',
    marketType: 'PERPETUAL' as const,
    initialCapitalUsd: 10_000,
    riskPerTradePct: 0.5,
    leverage: 3,
    feeRateBps: 5,
    slippageBps: 3,
    fundingRatePer8hPct: 0.01,
    stopLossAtrMult: 1.6,
    takeProfitAtrMult: 2.8,
    monteCarloRuns: 20,
    useTrailingProfitLock: true,
  };

  const bm = benchmarkAllStrategies(trendCandles, cfg, 'Binance Test');
  assert.equal(bm.entries.length, 4);
  assert.ok(typeof bm.viableCount === 'number' && typeof bm.prunedCount === 'number');
  assert.equal((bm.viableCount ?? 0) + (bm.prunedCount ?? 0), 4);
  for (const e of bm.entries) {
    assert.ok(e.survivalStatus === 'ELITE' || e.survivalStatus === 'VIABLE' || e.survivalStatus === 'PRUNED_LOSING');
  }

  const losingBt = runBacktest(trendCandles, cfg, 'Mock');
  const syntheticLosing = {
    ...losingBt,
    totalTrades: 8,
    winRatePct: 25,
    profitFactor: 0.55,
    netProfitUsd: -420,
    totalReturnPct: -4.2,
    expectancyUsd: -52.5,
  };
  const clsLosing = classifyBacktestSurvival(syntheticLosing);
  assert.equal(clsLosing.survivalStatus, 'PRUNED_LOSING');
  assert.ok(clsLosing.pruneReason && clsLosing.pruneReason.includes('PF'));

  const viableCheck = filterViableBacktestEntries([
    {
      strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
      strategyLabel: 'Adaptive Alpha',
      rank: 1,
      compositeScore: -10,
      isHighestWinRate: false,
      survivalStatus: 'PRUNED_LOSING',
      result: syntheticLosing,
    },
    {
      strategyId: 'INSTITUTIONAL_ALPHA_ENSEMBLE',
      strategyLabel: 'Elite Ensemble',
      rank: 2,
      compositeScore: 60,
      isHighestWinRate: true,
      survivalStatus: 'ELITE',
      result: { ...syntheticLosing, totalTrades: 8, winRatePct: 62.5, profitFactor: 1.85, netProfitUsd: 650, expectancyUsd: 81.25 },
    },
  ]);
  assert.equal(viableCheck.viableEntries.length, 1);
  assert.equal(viableCheck.prunedEntries.length, 1);
  assert.equal(viableCheck.allLosingRegime, false);

  const emp = selectEmpiricalWinningBacktest(trendCandles, cfg, 'Binance Test');
  assert.ok(emp.bestStrategyId);
  assert.ok(emp.bestSurvivalStatus === 'ELITE' || emp.bestSurvivalStatus === 'VIABLE' || emp.bestSurvivalStatus === 'PRUNED_LOSING');

  const wfo = optimizeStrategyWalkForward(trendCandles, cfg, 'Binance Test');
  assert.ok(wfo.topCandidates.length > 0);
  assert.ok(typeof wfo.allOosLosingWarning === 'boolean');

  // Rejection wick defense test on last bar with huge upper shooting-star wick (>45% upper wick)
  const shootCandles = trendCandles.slice(0, 80).map((c, i, arr) =>
    i === arr.length - 1
      ? {
          ...c,
          open: c.close * 1.0,
          high: c.close * 1.08,
          low: c.close * 0.995,
          close: c.close * 1.002,
          volume: c.volume * 2.5,
        }
      : c,
  );
  const indShoot = computeAllIndicators(shootCandles);
  const shootRes = computeAdaptiveConfluenceLiveSnapshot({
    candles: shootCandles,
    htfCandles: shootCandles,
    indicators: indShoot,
    regime: 'BULL',
    marketType: 'PERPETUAL',
  });
  assert.notEqual(shootRes.direction, 'LONG');
});

test('Multi-Agent Pipeline & Auto-Execution Gate 10: activates Strategy Validation + AI Performance votes and vetos pruned/losing strategies', () => {
  const nowTs = Date.UTC(2026, 11, 5, 12, 0, 0);
  const bullCandles = makeTestCandles('ETH/USDT', 3200, 90, 3600_000, nowTs).map((c, idx) => {
    const mult = 1 + idx * 0.004;
    return {
      ...c,
      open: c.open * mult,
      high: c.high * mult,
      low: c.low * mult,
      close: c.close * mult,
    };
  });
  const lastPx = bullCandles[bullCandles.length - 1].close;
  const ticker = makeValidTicker({
    symbol: 'ETH/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    lastPrice: lastPx,
    bidPrice: lastPx - 0.5,
    askPrice: lastPx + 0.5,
    spreadBps: 3.1,
    volume24hUsd: 250_000_000,
    timestampUtc: nowTs,
  });
  const orderBook: OrderBookSnapshot = {
    symbol: 'ETH/USDT',
    exchange: 'Binance',
    dataStatus: 'LIVE_EXCHANGE',
    bids: [
      { price: lastPx - 0.5, quantity: 40, totalUsd: 40 * lastPx },
      { price: lastPx - 1.5, quantity: 80, totalUsd: 80 * lastPx },
    ],
    asks: [
      { price: lastPx + 0.5, quantity: 20, totalUsd: 20 * lastPx },
      { price: lastPx + 1.5, quantity: 40, totalUsd: 40 * lastPx },
    ],
    imbalanceRatio: 0.33,
    spreadBps: 3.1,
    timestampUtc: nowTs,
  };

  const pruningWithQuarantinedSymbol = evaluateStrategyHealthFromOutcomes([
    { symbol: 'ETH/USDT', pnlUsd: -110, rMultiple: -1.1, closedAtUtc: new Date(nowTs - 60_000).toISOString(), strategyName: 'Adaptive Confluence Alpha v6' },
    { symbol: 'ETH/USDT', pnlUsd: -95, rMultiple: -0.95, closedAtUtc: new Date(nowTs - 120_000).toISOString(), strategyName: 'Adaptive Confluence Alpha v6' },
    { symbol: 'ETH/USDT', pnlUsd: -80, rMultiple: -0.8, closedAtUtc: new Date(nowTs - 180_000).toISOString(), strategyName: 'Adaptive Confluence Alpha v6' },
  ]);

  const vetoedByPruning = runMultiAgentDecisionPipeline({
    ticker,
    candles: bullCandles,
    htfCandles: bullCandles,
    orderBook,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    agents: createInitialAgentRegistry(new Date(nowTs).toISOString()),
    strategyPruningReport: pruningWithQuarantinedSymbol,
  });
  assert.equal(vetoedByPruning.direction, 'NO_TRADE');
  assert.equal(vetoedByPruning.state, 'REJECTED');
  assert.ok(vetoedByPruning.agentVotes.some((v) => v.agentId === 'STRATEGY_VALIDATION'));
  assert.ok(vetoedByPruning.agentVotes.some((v) => v.agentId === 'AI_PERFORMANCE' && v.stance === 'VETO'));

  const vetoedByAllLosingBacktest = runMultiAgentDecisionPipeline({
    ticker,
    candles: bullCandles,
    htfCandles: bullCandles,
    orderBook,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    agents: createInitialAgentRegistry(new Date(nowTs).toISOString()),
    empiricalBestResult: {
      id: 'ADAPTIVE_CONFLUENCE_ALPHA',
      winRatePct: 28,
      profitFactor: 0.62,
      netProfitUsd: -510,
      totalTrades: 9,
      allLosingRegime: true,
    },
  });
  assert.equal(vetoedByAllLosingBacktest.direction, 'NO_TRADE');
  assert.equal(vetoedByAllLosingBacktest.state, 'REJECTED');
  assert.ok(
    vetoedByAllLosingBacktest.agentVotes.some(
      (v) => v.agentId === 'STRATEGY_VALIDATION' && v.stance === 'VETO',
    ),
  );

  // Auto Execution Gate 10 rejects PRUNED_LOSING backtest opportunity
  const cleanPassSignal = runMultiAgentDecisionPipeline({
    ticker,
    candles: bullCandles,
    htfCandles: bullCandles,
    orderBook,
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext(),
    agents: createInitialAgentRegistry(new Date(nowTs).toISOString()),
  });
  const forcedApproved: TradingSignal = {
    ...cleanPassSignal,
    direction: 'LONG',
    state: 'APPROVED',
    riskReward: 2.2,
    expectedValueR: 0.45,
    htfAlignment: 'ALIGNED_BULL',
  };
  const prunedOpp = buildDeepVerifiedOpportunity({
    stage1: {
      rank: 1,
      symbol: 'ETH/USDT',
      baseAsset: 'ETH',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      lastPrice: lastPx,
      bidPrice: lastPx - 0.5,
      askPrice: lastPx + 0.5,
      change24hPct: 3.4,
      volume24hUsd: 250_000_000,
      spreadBps: 3.1,
      volatility24hPct: 3.5,
      rangePositionPct: 68,
      fundingRatePct: 0.01,
      openInterestUsd: 100_000_000,
      maxLeverage: 50,
      archetype: 'MOMENTUM_BREAKOUT',
      preScreenScore: 86,
      liquidityScore: 92,
      deepVerified: true,
      direction: 'LONG',
      signalState: 'APPROVED',
      confluenceScore: 82,
      htfAlignment: 'ALIGNED_BULL',
      expectedValueR: 0.45,
      riskReward: 2.2,
      recommendedRiskPct: 0.5,
      entryPrice: lastPx,
      stopLoss: lastPx * 0.97,
      takeProfit: lastPx * 1.066,
      backtestWinRatePct: 28,
      backtestProfitFactor: 0.65,
      backtestReturnPct: -5.4,
      backtestTradesCount: 7,
      backtestSurvivalStatus: 'PRUNED_LOSING',
      compositeAlphaScore: 80,
      reasoningSummary: 'test',
    },
    signal: forcedApproved,
    backtest: null,
    liveTicker: ticker,
  });

  const gate10Blocked = evaluateAutoExecutionCandidate({
    config: { ...DEFAULT_AUTO_EXECUTION_CONFIG, enabled: true, executionMode: 'FULL_AUTO' },
    tradingMode: 'FULL_AUTO',
    opportunity: { ...prunedOpp, backtestSurvivalStatus: 'PRUNED_LOSING', backtestTradesCount: 7, backtestProfitFactor: 0.65, backtestReturnPct: -5.4 },
    ticker,
    signal: forcedApproved,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: {
      mode: 'FULL_AUTO',
      initialEquityUsd: 10_000,
      totalEquityUsd: 10_000,
      availableBalanceUsd: 10_000,
      usedMarginUsd: 0,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      totalFeesUsd: 0,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      peakEquityUsd: 10_000,
      currentDrawdownPct: 0,
      winCount: 0,
      lossCount: 0,
      totalClosedTrades: 0,
      winRatePct: null,
    },
    openPositions: [],
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    strategyPruningReport: pruningWithQuarantinedSymbol,
    nowMs: nowTs,
  });
  assert.equal(gate10Blocked.passed, false);
  assert.ok(gate10Blocked.gateFailures.some((f) => f.includes('tự động loại bỏ') || f.includes('cách ly')));
});

test('Realtime Charts Engine: Bollinger Bands, Wilder RSI, Bar Countdown, Depth Curve, Sparklines & 19-Agent Council Stats', async () => {
  const {
    appendRealtimeSample,
    buildSparklineGeometry,
    computeAgentCouncilChartStats,
    computeBollingerSeries,
    computeCumulativeDepthCurve,
    computeRsiSeries,
    formatBarCloseCountdown,
    getIntervalDurationMs,
  } = await import('./realtimeCharts.ts');

  // 1. Bollinger Bands (causal, upper >= middle >= lower)
  const closes = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i * 0.4) * 3 + i * 0.25);
  const bb = computeBollingerSeries(closes, 20, 2);
  assert.equal(bb.middle.length, 30);
  assert.equal(bb.upper.length, 30);
  assert.equal(bb.lower.length, 30);
  for (let i = 0; i < closes.length; i += 1) {
    assert.ok(bb.upper[i] >= bb.middle[i]);
    assert.ok(bb.middle[i] >= bb.lower[i]);
  }
  assert.deepEqual(computeBollingerSeries([]), { middle: [], upper: [], lower: [] });

  // 2. Wilder RSI bounded [0, 100], monotone uptrend -> > 70, downtrend -> < 30
  const upCloses = Array.from({ length: 25 }, (_, i) => 100 + i * 1.2);
  const downCloses = Array.from({ length: 25 }, (_, i) => 200 - i * 1.2);
  const upRsi = computeRsiSeries(upCloses, 14);
  const downRsi = computeRsiSeries(downCloses, 14);
  assert.equal(upRsi.length, 25);
  assert.ok(upRsi[upRsi.length - 1] > 70);
  assert.ok(downRsi[downRsi.length - 1] < 30);

  // 3. Interval durations & bar countdown formatting
  assert.equal(getIntervalDurationMs('1m'), 60_000);
  assert.equal(getIntervalDurationMs('15m'), 900_000);
  assert.equal(getIntervalDurationMs('4h'), 14_400_000);
  const baseTs = Date.UTC(2026, 11, 5, 12, 0, 0);
  assert.equal(formatBarCloseCountdown(baseTs + 15_000, '1m'), '00:45');
  assert.equal(formatBarCloseCountdown(baseTs + 30 * 60_000, '4h'), '03:30:00');

  // 4. Cumulative L2 depth curve ordering and cumulative sums
  const curve = computeCumulativeDepthCurve(
    [
      { price: 102, quantity: 5, totalUsd: 510 },
      { price: 101, quantity: 3, totalUsd: 303 },
    ],
    [
      { price: 98, quantity: 4, totalUsd: 392 },
      { price: 99, quantity: 2, totalUsd: 198 },
    ],
    10,
  );
  assert.equal(curve.midPrice, 100);
  assert.equal(curve.bids.length, 2);
  assert.equal(curve.asks.length, 2);
  // Bids sorted ascending price (98 outermost cum=590 -> 99 inner cum=198)
  assert.equal(curve.bids[0].price, 98);
  assert.equal(curve.bids[0].cumulativeUsd, 590);
  assert.equal(curve.bids[1].price, 99);
  assert.equal(curve.bids[1].cumulativeUsd, 198);
  // Asks sorted ascending price (101 inner cum=303 -> 102 outermost cum=813)
  assert.equal(curve.asks[0].price, 101);
  assert.equal(curve.asks[0].cumulativeUsd, 303);
  assert.equal(curve.asks[1].price, 102);
  assert.equal(curve.asks[1].cumulativeUsd, 813);
  assert.equal(curve.maxCumulativeUsd, 813);

  // 5. Throttled realtime ring buffer
  let buf: Array<{ timestampMs: number; val: number }> = [];
  buf = appendRealtimeSample(buf, { timestampMs: 1000, val: 1 }, 3, 500);
  buf = appendRealtimeSample(buf, { timestampMs: 1200, val: 2 }, 3, 500); // replaces throttled tail
  assert.equal(buf.length, 1);
  assert.equal(buf[0].val, 2);
  buf = appendRealtimeSample(buf, { timestampMs: 2000, val: 3 }, 3, 500);
  buf = appendRealtimeSample(buf, { timestampMs: 3000, val: 4 }, 3, 500);
  buf = appendRealtimeSample(buf, { timestampMs: 4000, val: 5 }, 3, 500); // rolls FIFO cap=3
  assert.equal(buf.length, 3);
  assert.deepEqual(
    buf.map((b) => b.val),
    [3, 4, 5],
  );

  // 6. Sparkline geometry & entry baseline polarity
  const spUp = buildSparklineGeometry([100, 102, 105], 88, 28, 3, 101);
  assert.ok(spUp !== null);
  assert.equal(spUp!.isPositive, true);
  assert.ok(spUp!.baselineY !== null);
  assert.ok(spUp!.linePath.startsWith('M'));
  assert.equal(buildSparklineGeometry([], 88, 28), null);

  // 7. 19-Agent Council & Department Health/Vote aggregation
  const agents = createInitialAgentRegistry(new Date(baseTs).toISOString());
  const sampleSignal: TradingSignal = {
    id: 'SIG-CHART',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    direction: 'LONG',
    entryRange: [90000, 90100],
    stopLoss: 89000,
    takeProfitLevels: [92000],
    positionSizeQty: 0.1,
    leverage: 2,
    riskUsd: 100,
    rewardUsd: 200,
    riskReward: 2,
    timeHorizon: '1h',
    marketRegime: 'BULL',
    technicalScore: 80,
    quantScore: 80,
    liquidityScore: 85,
    fundamentalScore: 75,
    sentimentScore: 70,
    dataQualityScore: 95,
    riskScore: 90,
    confidenceScore: 82,
    calibratedProbabilityNote: 'test',
    strategyName: 'Test',
    reasoningSummary: 'Test',
    conflictsDetected: [],
    agentVotes: [
      { agentId: 'TECHNICAL_ANALYSIS', agentName: 'Tech', stance: 'BULLISH', score: 90, rationale: 'Up' },
      { agentId: 'QUANT_AI', agentName: 'Quant', stance: 'BULLISH', score: 80, rationale: 'EV+' },
      { agentId: 'ORDER_BOOK_LIQUIDITY', agentName: 'OB', stance: 'BEARISH', score: 40, rationale: 'Ask wall' },
      { agentId: 'RISK_MANAGEMENT', agentName: 'Risk', stance: 'NEUTRAL', score: 50, rationale: 'Ok' },
    ],
    dataSource: 'LIVE_EXCHANGE',
    timestampUtc: new Date(baseTs).toISOString(),
    expiresAtUtc: new Date(baseTs + 3600_000).toISOString(),
    state: 'APPROVED',
    riskCheck: evaluateOrderRisk(
      {
        symbol: 'BTC/USDT',
        exchange: 'Binance',
        marketType: 'PERPETUAL',
        side: 'LONG',
        orderType: 'LIMIT',
        entryPrice: 90000,
        stopLoss: 89000,
        takeProfit: 92000,
        leverage: 2,
        idempotencyKey: 'chart-test',
        dataStatus: 'LIVE_EXCHANGE',
      },
      DEFAULT_RISK_CONFIG,
      makeBaseContext(),
    ),
  };
  const councilStats = computeAgentCouncilChartStats(agents, sampleSignal);
  assert.equal(councilStats.departments.length, 7);
  assert.equal(councilStats.totalVotes, 4);
  assert.ok(councilStats.bullWeight > councilStats.bearWeight);
  assert.equal(councilStats.approvedVotes, 3);
  assert.equal(councilStats.vetoCount, 0);
});

test('WhaleTransferMonitor classifies exchange deposits/withdrawals, UTXO sweeps, stablecoin dry powder, smart alerts, and buckets deterministically', async () => {
  const {
    attributeKnownAddress,
    buildSmartTransferAlert,
    classifyWhaleTransfer,
    computeTransferFlowBuckets,
    computeWhaleTransferFeedSummary,
  } = await import('./whaleTransferMonitor.ts');

  const nowMs = Date.UTC(2026, 11, 6, 12, 0, 0);

  // 1. Address attribution across BTC & EVM
  const btcBinance = attributeKnownAddress('34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo', 'BTC');
  assert.equal(btcBinance.venue, 'Binance');
  assert.equal(btcBinance.kind, 'EXCHANGE');

  const evmCoinbase = attributeKnownAddress('0x71660c4005Ba85c37ccec55d0C4493E66Fe775d3', 'ERC20');
  assert.equal(evmCoinbase.venue, 'Coinbase');
  assert.equal(evmCoinbase.kind, 'EXCHANGE');

  const unknownBtc = attributeKnownAddress('bc1qunknownwhale000000000000000000000000001', 'BTC');
  assert.equal(unknownBtc.kind, 'WHALE_WALLET');
  assert.equal(unknownBtc.venue, null);

  // 2. BTC Deposit to Binance -> BEARISH_SELL_PRESSURE + CRITICAL Alert
  const btcDeposit = classifyWhaleTransfer({
    txHash: 'btc-dep-tx-1',
    chain: 'BTC',
    asset: 'BTC',
    amountAsset: 25,
    priceUsd: 90_000,
    fromAddress: 'bc1qunknownwhale000000000000000000000000001',
    toAddress: '34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo',
    confirmations: 0,
    blockNumber: null,
    timestampMs: nowMs - 60_000,
    source: 'MEMPOOL_SPACE',
  });
  assert.equal(btcDeposit.direction, 'EXCHANGE_DEPOSIT');
  assert.equal(btcDeposit.impact, 'BEARISH_SELL_PRESSURE');
  assert.equal(btcDeposit.severity, 'CRITICAL');
  assert.equal(btcDeposit.amountUsd, 2_250_000);
  assert.equal(btcDeposit.toVenue, 'Binance');
  assert.ok(btcDeposit.explorerUrl.includes('mempool.space/tx/btc-dep-tx-1'));

  const btcDepositAlert = buildSmartTransferAlert(btcDeposit, 100_000);
  assert.ok(btcDepositAlert !== null);
  assert.equal(btcDepositAlert!.venue, 'Binance');
  assert.equal(btcDepositAlert!.severity, 'CRITICAL');

  // 3. ETH Withdrawal from Coinbase -> BULLISH_COLD_ACCUMULATION
  const ethWithdraw = classifyWhaleTransfer({
    txHash: '0xethwithdraw1',
    chain: 'ETH',
    asset: 'ETH',
    amountAsset: 400,
    priceUsd: 3_000,
    fromAddress: '0x71660c4005Ba85c37ccec55d0C4493E66Fe775d3',
    toAddress: '0x9999999999999999999999999999999999999999',
    confirmations: 2,
    blockNumber: 21000001,
    timestampMs: nowMs - 120_000,
    source: 'ETHEREUM_RPC',
  });
  assert.equal(ethWithdraw.direction, 'EXCHANGE_WITHDRAWAL');
  assert.equal(ethWithdraw.impact, 'BULLISH_COLD_ACCUMULATION');
  assert.equal(ethWithdraw.fromVenue, 'Coinbase');

  // 4. USDT Deposit onto OKX -> BULLISH_BUYING_POWER
  const usdtInflow = classifyWhaleTransfer({
    txHash: '0xusdtinflow1',
    chain: 'ERC20',
    asset: 'USDT',
    amountAsset: 2_500_000,
    priceUsd: 1,
    fromAddress: '0x5754284f345afc66a98fbb0a0afe71e0f007b949', // Tether Treasury
    toAddress: '0x6cc5f688a315f3dc28a7781717a9a798a59fda7b', // OKX Hot 1
    confirmations: 1,
    blockNumber: 21000002,
    timestampMs: nowMs - 30_000,
    source: 'ETHEREUM_RPC',
  });
  assert.equal(usdtInflow.direction, 'EXCHANGE_DEPOSIT');
  assert.equal(usdtInflow.impact, 'BULLISH_BUYING_POWER');

  // 5. BTC UTXO fan-in consolidation heuristic (10 inputs -> 1 output) even on unlabeled addresses
  const utxoSweep = classifyWhaleTransfer({
    txHash: 'btc-utxo-sweep',
    chain: 'BTC',
    asset: 'BTC',
    amountAsset: 3,
    priceUsd: 90_000,
    fromAddress: 'bc1qunknown1',
    toAddress: 'bc1qunknown2',
    confirmations: 1,
    blockNumber: 870001,
    timestampMs: nowMs - 180_000,
    source: 'MEMPOOL_SPACE',
    utxoInputCount: 10,
    utxoOutputCount: 1,
  });
  assert.equal(utxoSweep.direction, 'EXCHANGE_DEPOSIT');
  assert.equal(utxoSweep.impact, 'BEARISH_SELL_PRESSURE');
  assert.ok(utxoSweep.heuristicNote && utxoSweep.heuristicNote.includes('10 UTXO'));

  // 6. Flow bucket aggregation & feed summary math
  const allTransfers = [btcDeposit, ethWithdraw, usdtInflow, utxoSweep];
  const alerts = allTransfers
    .map((tr) => buildSmartTransferAlert(tr, 100_000))
    .filter((a): a is NonNullable<typeof a> => a !== null);

  const buckets = computeTransferFlowBuckets(allTransfers, 6, 2, nowMs);
  assert.equal(buckets.length, 6);
  const sumBull = buckets.reduce((acc, b) => acc + b.bullishFlowUsd, 0);
  const sumBear = buckets.reduce((acc, b) => acc + b.bearishFlowUsd, 0);
  assert.equal(sumBull, 1_200_000 + 2_500_000);
  assert.equal(sumBear, 2_250_000 + 270_000);

  const summary = computeWhaleTransferFeedSummary(allTransfers, alerts, nowMs);
  assert.equal(summary.cryptoDepositUsd, 2_520_000);
  assert.equal(summary.cryptoWithdrawalUsd, 1_200_000);
  assert.equal(summary.stablecoinInflowUsd, 2_500_000);
  assert.equal(summary.netSmartPressureUsd, 1_200_000 + 2_500_000 - 2_520_000);
  assert.equal(summary.depositCount, 3);
  assert.equal(summary.withdrawalCount, 1);
  assert.equal(summary.cryptoDepositCount, 2);
  assert.equal(summary.cryptoWithdrawalCount, 1);
  assert.equal(summary.stablecoinInflowCount, 1);
  assert.ok(summary.venueNetFlows.some((v) => v.venue === 'Binance'));
  assert.ok(summary.venueNetFlows.some((v) => v.venue === 'OKX'));
});

test('computePositionTelemetry anchors rMultiple on initialStopLoss when trailing stop tightens toward entry', () => {
  const openedMs = Date.UTC(2026, 5, 1, 10, 0, 0);
  const trailedPos: Position = {
    id: 'POS-TRAILED-R',
    symbol: 'BTC/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    side: 'LONG',
    quantity: 0.1,
    entryPrice: 60_000,
    markPrice: 61_000,
    stopLoss: 60_200, // trailed into +0.2R breakeven lock
    initialStopLoss: 59_000, // original 1R = $1,000 move
    takeProfit: 63_000,
    leverage: 2,
    marginUsd: 3_000,
    unrealizedPnlUsd: 100,
    unrealizedPnlPct: 3.33,
    liquidationPrice: 30_300,
    fundingPaidUsd: 0,
    strategyName: 'Trailing R-Anchor Test',
    mode: 'PAPER',
    openedAtUtc: new Date(openedMs).toISOString(),
  };

  const tel = computePositionTelemetry(trailedPos, openedMs + 30 * 60_000);
  assert.equal(tel.rMultiple, 1);
});

test('computeCrossAssetRelativeAlpha accurately classifies BENCHMARK_SELF, INSUFFICIENT_DATA, DECOUPLED_ALPHA_LEADER, and BTC_HEADWIND_TRAP', () => {
  const nowMs = Date.UTC(2026, 6, 1, 12, 0, 0);
  const hourMs = 3600_000;

  const makeSeries = (start: number, stepRetFn: (i: number) => number, count = 48): Candle[] => {
    const out: Candle[] = [];
    let p = start;
    for (let i = count - 1; i >= 0; i -= 1) {
      const idx = count - 1 - i;
      const open = p;
      const close = Number((open * (1 + stepRetFn(idx))).toFixed(4));
      out.push({
        timestamp: nowMs - i * hourMs,
        open,
        high: Math.max(open, close) * 1.003,
        low: Math.min(open, close) * 0.997,
        close,
        volume: 10_000 + idx * 120,
      });
      p = close;
    }
    return out;
  };

  // 1. BENCHMARK_SELF
  const btcUp = makeSeries(60_000, () => 0.002, 48);
  const selfRes = computeCrossAssetRelativeAlpha({
    symbol: 'BTC/USDT',
    candles: btcUp,
    btcCandles: btcUp,
  });
  assert.equal(selfRes.spilloverVerdict, 'BENCHMARK_SELF');
  assert.equal(selfRes.betaToBtc, 1);
  assert.equal(selfRes.idiosyncraticAlphaPct, 0);

  // 2. INSUFFICIENT_DATA when overlap < 15
  const shortAlt = makeSeries(150, () => 0.004, 12);
  const shortRes = computeCrossAssetRelativeAlpha({
    symbol: 'SOL/USDT',
    candles: shortAlt,
    btcCandles: btcUp,
  });
  assert.equal(shortRes.spilloverVerdict, 'INSUFFICIENT_DATA');
  assert.equal(shortRes.betaToBtc, null);

  // 3. DECOUPLED_ALPHA_LEADER: BTC flat/slightly down while SOL climbs sharply with orthogonal oscillations
  const btcFlatDown = makeSeries(60_000, (i) => (i % 2 === 0 ? 0.002 : -0.0025), 48);
  const solDecoupled = makeSeries(150, (i) => (i % 3 === 0 ? 0.012 : 0.004), 48);
  const decoupledRes = computeCrossAssetRelativeAlpha({
    symbol: 'SOL/USDT',
    candles: solDecoupled,
    btcCandles: btcFlatDown,
  });
  assert.equal(decoupledRes.spilloverVerdict, 'DECOUPLED_ALPHA_LEADER');
  assert.ok((decoupledRes.idiosyncraticAlphaPct ?? 0) >= 1.2);
  assert.equal(decoupledRes.confidenceAdjustment, 6);

  // 4. BTC_HEADWIND_TRAP: strong correlated BTC downtrend drags high-beta alt down
  const btcBear = makeSeries(65_000, (i) => -0.0045 + (i % 4 === 0 ? 0.001 : -0.001), 48);
  const altDragged = makeSeries(3_200, (i) => -0.0065 + (i % 4 === 0 ? 0.0012 : -0.0012), 48);
  const trapRes = computeCrossAssetRelativeAlpha({
    symbol: 'ETH/USDT',
    candles: altDragged,
    btcCandles: btcBear,
  });
  assert.equal(trapRes.spilloverVerdict, 'BTC_HEADWIND_TRAP');
  assert.equal(trapRes.btcTrendDirection, 'BEARISH');
  assert.equal(trapRes.leverageCapMultiplier, 0.65);
  assert.equal(trapRes.confidenceAdjustment, -10);
});

test('computeInstitutionalEdgeMatrix & computeQuantIntelligenceSnapshot populate 8 pillars totaling 100% weight and valid OptimalAiTradePlan', () => {
  const nowMs = Date.UTC(2026, 6, 2, 12, 0, 0);
  const ethCandles = makeTestCandles('ETH/USDT', 3200, 120, 3600_000, nowMs);
  const btcCandles = makeTestCandles('BTC/USDT', 62000, 120, 3600_000, nowMs);
  const ethTicker = makeValidTicker({
    symbol: 'ETH/USDT',
    baseAsset: 'ETH',
    lastPrice: ethCandles[ethCandles.length - 1].close,
    bidPrice: ethCandles[ethCandles.length - 1].close * 0.9998,
    askPrice: ethCandles[ethCandles.length - 1].close * 1.0002,
  });
  const btcTicker = makeValidTicker({
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    lastPrice: btcCandles[btcCandles.length - 1].close,
  });

  const snap = computeQuantIntelligenceSnapshot({
    candles: ethCandles,
    ticker: ethTicker,
    btcCandles,
    btcTicker,
    htfAlignment: 'ALIGNED_BULL',
    winProbability: 0.62,
    riskReward: 2.2,
    riskConfig: DEFAULT_RISK_CONFIG,
    accountEquityUsd: 100_000,
  });

  assert.ok(snap.crossAssetAlpha);
  assert.ok(snap.edgeMatrix);
  const matrix = snap.edgeMatrix!;
  assert.equal(matrix.pillars.length, 8);
  const totalWeight = matrix.pillars.reduce((acc, p) => acc + p.weightPct, 0);
  assert.equal(totalWeight, 100);
  assert.ok(matrix.netConvictionScore >= -100 && matrix.netConvictionScore <= 100);
  assert.ok(matrix.pillarAgreementPct >= 0 && matrix.pillarAgreementPct <= 100);
  assert.ok(matrix.optimalTradePlan);
  const plan = matrix.optimalTradePlan!;
  assert.ok(plan.riskReward >= DEFAULT_RISK_CONFIG.minRiskReward);
  assert.ok(plan.recommendedLeverage >= 1 && plan.recommendedLeverage <= DEFAULT_RISK_CONFIG.maxLeverage);
  assert.equal(plan.zeroStopHuntApplied, true);

  // Also test standalone matrix call with explicit liquidationRadar
  const liqRadar = computeLiquidationRadar({
    candles: ethCandles,
    ticker: ethTicker,
    riskConfig: DEFAULT_RISK_CONFIG,
  });
  assert.ok(snap.quantV2);
  assert.ok(snap.conformal);
  const directMatrix = computeInstitutionalEdgeMatrix({
    ticker: ethTicker,
    candles: ethCandles,
    htfAlignment: 'ALIGNED_BULL',
    hurst: snap.hurst,
    microstructure: snap.microstructure,
    quantV2: snap.quantV2!,
    conformal: snap.conformal!,
    crossAssetAlpha: snap.crossAssetAlpha,
    liquidationRadar: liqRadar,
    riskConfig: DEFAULT_RISK_CONFIG,
  });
  assert.equal(directMatrix.pillars.length, 8);
  assert.ok(directMatrix.optimalTradePlan);
});

test('computeCandleVwapBands preserves upper >= vwap >= lower invariant across all candles', () => {
  const candles = makeTestCandles('SOL/USDT', 165, 60);
  const bands = computeCandleVwapBands(candles, 20, 1.5);
  assert.equal(bands.vwap.length, candles.length);
  assert.equal(bands.upper.length, candles.length);
  assert.equal(bands.lower.length, candles.length);
  for (let i = 0; i < candles.length; i += 1) {
    assert.ok(Number.isFinite(bands.vwap[i]));
    assert.ok(bands.upper[i] >= bands.vwap[i]);
    assert.ok(bands.vwap[i] >= bands.lower[i]);
    assert.ok(bands.lower[i] >= 0);
  }
});

test('evaluateAutoExecutionCandidate blocks BTC_HEADWIND_TRAP high-beta LONG without ORGANIC_SPOT_BREAKOUT', () => {
  const nowMs = Date.now();
  const ticker = makeValidTicker({
    symbol: 'SOL/USDT',
    baseAsset: 'SOL',
    lastPrice: 150,
    bidPrice: 149.95,
    askPrice: 150.05,
    spreadBps: 6.6,
    volume24hUsd: 400_000_000,
    timestampUtc: nowMs,
  });
  const candles = makeTestCandles('SOL/USDT', 150, 60, 3600_000, nowMs);
  const quantIntel = computeQuantIntelligenceSnapshot({
    candles,
    ticker,
    winProbability: 0.65,
    riskReward: 2.4,
    riskConfig: DEFAULT_RISK_CONFIG,
    accountEquityUsd: 100_000,
  });
  quantIntel.crossAssetAlpha = {
    benchmarkSymbol: 'BTC/USDT',
    betaToBtc: 1.45,
    correlationToBtc: 0.86,
    overlapBars: 48,
    assetReturnWindowPct: -1.8,
    btcReturnWindowPct: -2.4,
    idiosyncraticAlphaPct: 0.2,
    relativeStrengthBps: 60,
    btcTrendDirection: 'BEARISH',
    spilloverVerdict: 'BTC_HEADWIND_TRAP',
    leverageCapMultiplier: 0.65,
    confidenceAdjustment: -10,
    summary: 'Cảnh báo gió ngược BTC (-2.4%): β=1.45.',
  };

  const signal: TradingSignal = {
    id: 'SIG-TRAP-1',
    symbol: 'SOL/USDT',
    exchange: 'Binance',
    marketType: 'PERPETUAL',
    direction: 'LONG',
    state: 'APPROVED',
    strategyName: 'Momentum',
    timeHorizon: '1H',
    marketRegime: 'BULL',
    entryRange: [149.9, 150.1],
    stopLoss: 145,
    takeProfitLevels: [156, 162],
    positionSizeQty: 10,
    leverage: 3,
    riskUsd: 500,
    rewardUsd: 1200,
    riskReward: 2.4,
    technicalScore: 80,
    quantScore: 84,
    liquidityScore: 90,
    fundamentalScore: 76,
    sentimentScore: 74,
    dataQualityScore: 95,
    riskScore: 85,
    confidenceScore: 82,
    calibratedProbabilityNote: 'Empirical 65% win rate',
    expectedValueR: 0.45,
    recommendedRiskPct: 0.5,
    htfAlignment: 'ALIGNED_BULL',
    reasoningSummary: 'Test signal',
    conflictsDetected: [],
    agentVotes: [],
    dataSource: 'LIVE_EXCHANGE',
    timestampUtc: new Date(nowMs).toISOString(),
    expiresAtUtc: new Date(nowMs + 3_600_000).toISOString(),
    riskCheck: {
      approved: true,
      decision: 'APPROVE',
      reasons: [],
      warnings: [],
      recommendedQuantity: 10,
      notionalValueUsd: 1500,
      requiredMarginUsd: 500,
      estimatedRiskUsd: 500,
      estimatedRiskPct: 0.5,
      riskRewardRatio: 2.4,
      estimatedFeesUsd: 1.5,
      estimatedSlippageUsd: 0.4,
      liquidationPriceEst: 100,
      checkedAtUtc: new Date(nowMs).toISOString(),
    },
    quantAlpha: {
      strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
      strategyName: 'Adaptive Alpha',
      regimeMode: 'TREND_PULLBACK',
      direction: 'LONG',
      confluenceScore: 84,
      bullScore: 84,
      bearScore: 16,
      passedFactors: 5,
      totalFactors: 5,
      shockVeto: false,
      stopAtrMult: 1.5,
      tpAtrMult: 3.0,
      breakevenTriggerR: 1.0,
      htfAlignment: 'ALIGNED_BULL',
      factors: [],
    },
    quantIntel,
  };

  const evalRes = evaluateAutoExecutionCandidate({
    config: { ...DEFAULT_AUTO_EXECUTION_CONFIG, enabled: true, executionMode: 'FULL_AUTO' },
    tradingMode: 'FULL_AUTO',
    opportunity: {
      rank: 1,
      symbol: 'SOL/USDT',
      baseAsset: 'SOL',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      exchangeId: 'binance',
      marketType: 'PERPETUAL',
      lastPrice: 150,
      bidPrice: 149.95,
      askPrice: 150.05,
      change24hPct: 1.2,
      volume24hUsd: 400_000_000,
      spreadBps: 6.6,
      volatility24hPct: 3.2,
      rangePositionPct: 68,
      fundingRatePct: 0.01,
      openInterestUsd: 180_000_000,
      maxLeverage: 50,
      archetype: 'MOMENTUM_BREAKOUT',
      preScreenScore: 85,
      liquidityScore: 92,
      deepVerified: true,
      direction: 'LONG',
      signalState: 'APPROVED',
      confluenceScore: 84,
      htfAlignment: 'ALIGNED_BULL',
      expectedValueR: 0.45,
      riskReward: 2.4,
      recommendedRiskPct: 0.5,
      entryPrice: 150,
      stopLoss: 145,
      takeProfit: 162,
      backtestWinRatePct: 62,
      backtestProfitFactor: 1.9,
      backtestReturnPct: 12.5,
      backtestTradesCount: 16,
      compositeAlphaScore: 86,
      reasoningSummary: 'Test',
    },
    ticker,
    signal,
    riskConfig: DEFAULT_RISK_CONFIG,
    portfolio: {
      mode: 'FULL_AUTO',
      initialEquityUsd: 100_000,
      totalEquityUsd: 100_000,
      availableBalanceUsd: 95_000,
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
    },
    openPositions: [],
    candlesBySymbol: { 'SOL/USDT': candles },
    tradesExecutedLastHour: 0,
    recentIdempotencyKeys: [],
    nowMs,
  });

  assert.equal(evalRes.passed, false);
  assert.ok(evalRes.gateFailures.some((msg) => msg.includes('Khiên BTC Spillover')));
});

test('Realtime telemetry interpolation: cubic ease-out progress & safe numeric step', () => {
  assert.equal(easeOutCubicProgress(-0.5), 0);
  assert.equal(easeOutCubicProgress(0), 0);
  assert.equal(easeOutCubicProgress(1), 1);
  assert.equal(easeOutCubicProgress(2.5), 1);
  assert.equal(easeOutCubicProgress(Number.NaN), 1);

  const p25 = easeOutCubicProgress(0.25);
  const p50 = easeOutCubicProgress(0.5);
  const p75 = easeOutCubicProgress(0.75);
  assert.ok(p25 > 0.25 && p50 > 0.5 && p75 > 0.75);
  assert.ok(0 < p25 && p25 < p50 && p50 < p75 && p75 < 1);

  assert.equal(interpolateNumericStep(100, 200, 0), 100);
  assert.equal(interpolateNumericStep(100, 200, 1), 200);
  assert.equal(interpolateNumericStep(100, 200, -1), 100);
  assert.equal(interpolateNumericStep(100, 200, 2), 200);
  assert.equal(interpolateNumericStep(Number.NaN, 250, 0.5), 250);
  assert.equal(interpolateNumericStep(120, Number.NaN, 0.5), 120);
  assert.equal(interpolateNumericStep(Number.NaN, Number.NaN, 0.5), 0);

  const mid = interpolateNumericStep(100, 200, 0.5);
  assert.equal(Number(mid.toFixed(2)), 187.5);
});

test('Notification Engine validates Discord SSRF allowlists, Telegram tokens, masks secrets, and enforces cooldown throttling', async () => {
  const {
    validateDiscordWebhookUrl,
    validateTelegramBotToken,
    validateTelegramChatId,
    maskSecretValue,
    maskDiscordWebhookUrl,
    shouldDispatchNotification,
  } = await import('./notificationEngine.ts');

  // Strict Discord allowlist blocks localhost/SSRF/HTTP/non-Discord hosts
  assert.equal(
    validateDiscordWebhookUrl('https://discord.com/api/webhooks/123456789012345678/abcDEF_123456-xyz_7890123456').valid,
    true,
  );
  assert.equal(validateDiscordWebhookUrl('http://discord.com/api/webhooks/123456789012345678/abcDEF_123456-xyz_7890123456').valid, false);
  assert.equal(validateDiscordWebhookUrl('https://169.254.169.254/api/webhooks/123456789012345678/abcDEF_123456-xyz_7890123456').valid, false);
  assert.equal(validateDiscordWebhookUrl('https://localhost:3000/api/webhooks/123456789012345678/abcDEF_123456-xyz_7890123456').valid, false);
  assert.equal(validateDiscordWebhookUrl('https://evil.example.com/api/webhooks/123456789012345678/abcDEF_123456-xyz_7890123456').valid, false);

  // Telegram validation
  assert.equal(validateTelegramBotToken('123456789:AAH_validBotTokenSampleValue987654321').valid, true);
  assert.equal(validateTelegramBotToken('invalid-token').valid, false);
  assert.equal(validateTelegramChatId('-1001234567890').valid, true);
  assert.equal(validateTelegramChatId('bad chat id!').valid, false);

  // Secret masking
  assert.equal(maskSecretValue('9876543210', 4), '9876••••3210');
  const maskedHook = maskDiscordWebhookUrl('https://discord.com/api/webhooks/123456789012345678/secretTokenXYZ_123456789012');
  assert.ok(maskedHook && !maskedHook.includes('secretTokenXYZ_123456789012'));

  // Priority & Cooldown throttling
  const cfg = {
    telegramEnabled: true,
    discordEnabled: false,
    webPushEnabled: true,
    minPriority: 'HIGH_ONLY' as const,
    cooldownSec: 45,
    events: { whaleTransfers: true, highEvSignals: true, orderFills: true, riskEmergency: true },
    hasTelegramToken: true,
    telegramChatIdMasked: '••••7890',
    hasDiscordWebhook: false,
    discordWebhookMasked: null,
    updatedAtUtc: null,
  };
  const cache = new Map<string, number>();
  const now = 1_700_000_000_000;
  assert.equal(
    shouldDispatchNotification({
      config: cfg,
      eventType: 'HIGH_EV_SIGNAL',
      priority: 'INFO',
      dedupeKey: 'BTC-LONG',
      lastSentByKey: cache,
      nowMs: now,
    }).allowed,
    false,
  );
  assert.equal(
    shouldDispatchNotification({
      config: cfg,
      eventType: 'WHALE_ALERT',
      priority: 'HIGH',
      dedupeKey: 'WHALE-BTC',
      lastSentByKey: cache,
      nowMs: now,
    }).allowed,
    true,
  );
  cache.set('WHALE-BTC', now);
  assert.equal(
    shouldDispatchNotification({
      config: cfg,
      eventType: 'WHALE_ALERT',
      priority: 'HIGH',
      dedupeKey: 'WHALE-BTC',
      lastSentByKey: cache,
      nowMs: now + 10_000,
    }).reason,
    'COOLDOWN_THROTTLED',
  );
  // CRITICAL event on a fresh dedupeKey is allowed under HIGH_ONLY
  assert.equal(
    shouldDispatchNotification({
      config: cfg,
      eventType: 'EMERGENCY_RISK',
      priority: 'CRITICAL',
      dedupeKey: 'EMERGENCY-STOP-BTC',
      lastSentByKey: cache,
      nowMs: now + 1_000,
    }).allowed,
    true,
  );
});

test('Live Calibration Engine computes Bayesian shrinkage win rates, bounded risk multiplier, and blocks losing UTC sessions', async () => {
  const { classifyTradingSessionUtc, computeLiveCalibrationProfile } = await import('./liveCalibration.ts');

  assert.equal(classifyTradingSessionUtc('2026-12-01T03:00:00.000Z'), 'ASIA');
  assert.equal(classifyTradingSessionUtc('2026-12-01T11:30:00.000Z'), 'EUROPE');
  assert.equal(classifyTradingSessionUtc('2026-12-01T19:45:00.000Z'), 'US');

  // Empty state starts neutral
  const empty = computeLiveCalibrationProfile({
    closedOutcomes: [],
    nowMs: Date.parse('2026-12-01T18:00:00.000Z'),
  });
  assert.equal(empty.status, 'COLLECTING');
  assert.equal(empty.adaptiveRiskMultiplier, 1);
  assert.equal(empty.confidenceOffset, 0);
  assert.equal(empty.currentSessionUtc, 'US');

  // Construct 10 losing ASIA trades & 10 strong US winning trades
  const trades = [
    ...Array.from({ length: 10 }, (_, i) => ({
      symbol: 'DOGE/USDT',
      pnlUsd: -40,
      rMultiple: -1,
      closedAtUtc: `2026-12-02T02:${String(i).padStart(2, '0')}:00.000Z`,
    })),
    ...Array.from({ length: 10 }, (_, i) => ({
      symbol: 'BTC/USDT',
      pnlUsd: 90,
      rMultiple: 1.8,
      closedAtUtc: `2026-12-02T18:${String(i).padStart(2, '0')}:00.000Z`,
    })),
  ];

  const duringAsia = computeLiveCalibrationProfile({
    closedOutcomes: trades,
    nowMs: Date.parse('2026-12-03T03:00:00.000Z'),
  });
  assert.equal(duringAsia.status, 'CONVERGED');
  assert.equal(duringAsia.sampleTradesCount, 20);
  assert.ok(duringAsia.blockedUtcSessions.includes('ASIA'));
  assert.ok(!duringAsia.blockedUtcSessions.includes('US'));
  assert.ok(duringAsia.adaptiveRiskMultiplier <= 0.85 && duringAsia.adaptiveRiskMultiplier >= 0.5);

  const duringUs = computeLiveCalibrationProfile({
    closedOutcomes: trades,
    nowMs: Date.parse('2026-12-03T18:00:00.000Z'),
  });
  assert.ok(duringUs.adaptiveRiskMultiplier >= 1.0 && duringUs.adaptiveRiskMultiplier <= 1.25);
});

test('IndexedDB Offline Outbox strips sensitive auth headers and forwards X-Idempotency-Key + dynamic Bearer token on replay', async () => {
  const {
    enqueueOfflineMutation,
    flushOfflineOutbox,
    listPendingOfflineMutations,
    sanitizeOutboxHeaders,
  } = await import('../pwa/indexedDbStore.ts');

  const sanitized = sanitizeOutboxHeaders({
    Authorization: 'Bearer secret-token',
    'x-admin-token': 'admin-secret',
    Cookie: 'sid=123',
    'x-api-key': 'k-1',
    'X-Custom-Header': 'keep-me',
  });
  assert.equal(sanitized['Content-Type'], 'application/json');
  assert.equal(sanitized['X-Custom-Header'], 'keep-me');
  assert.equal(sanitized.Authorization, undefined);
  assert.equal(sanitized['x-admin-token'], undefined);
  assert.equal(sanitized.Cookie, undefined);
  assert.equal(sanitized['x-api-key'], undefined);

  const memStore = new Map<string, string>();
  const g = globalThis as unknown as {
    window?: {
      localStorage: {
        getItem: (k: string) => string | null;
        setItem: (k: string, v: string) => void;
      };
    };
  };
  const prevWindow = g.window;
  g.window = {
    localStorage: {
      getItem: (k) => memStore.get(k) ?? null,
      setItem: (k, v) => {
        memStore.set(k, v);
      },
    },
  };

  try {
    const queued = await enqueueOfflineMutation({
      url: '/api/settings',
      method: 'PUT',
      headers: {
        Authorization: 'Bearer leaked-token-must-be-stripped',
        'X-Custom-Client': 'pwa-1',
      },
      body: { locale: 'en' },
      idempotencyKey: 'IDB-TEST-SYNC-1',
    });

    assert.equal(queued.headers.Authorization, undefined);
    const persisted = await listPendingOfflineMutations();
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].headers.Authorization, undefined);
    assert.equal(persisted[0].headers['X-Custom-Client'], 'pwa-1');

    // Simulate unauthenticated SW replay returning 401 -> item must remain queued
    const swFlush = await flushOfflineOutbox(async () => new Response('Unauthorized', { status: 401 }));
    assert.equal(swFlush.synced, 0);
    assert.equal(swFlush.remaining, 1);

    // Simulate foreground replay with dynamic in-memory auth header -> succeeds with X-Idempotency-Key
    let observedHeaders: Record<string, string> = {};
    const fgFlush = await flushOfflineOutbox(
      async (_url, init) => {
        observedHeaders = (init?.headers ?? {}) as Record<string, string>;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      () => ({ Authorization: 'Bearer live-session-jwt' }),
    );
    assert.equal(fgFlush.synced, 1);
    assert.equal(fgFlush.remaining, 0);
    assert.equal(observedHeaders['X-Idempotency-Key'], 'IDB-TEST-SYNC-1');
    assert.equal(observedHeaders.Authorization, 'Bearer live-session-jwt');
    assert.equal(observedHeaders['X-Custom-Client'], 'pwa-1');
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  }
});

test('Stage B Offline Outbox: 7-state FSM, Retry-After/backoff, 401 resume, 409 conflict, dedupe, reload persistence & concurrency lock', async () => {
  const {
    enqueueOfflineMutation,
    flushOfflineOutbox,
    getOutboxStateSnapshot,
    retryOutboxItem,
    dismissOutboxItem,
    resumeRequiresLoginOutbox,
    parseRetryAfterMs,
    computeBackoffDelayMs,
  } = await import('../pwa/indexedDbStore.ts');

  const memStore = new Map<string, string>();
  const g = globalThis as unknown as {
    window?: {
      localStorage: {
        getItem: (k: string) => string | null;
        setItem: (k: string, v: string) => void;
      };
    };
  };
  const prevWindow = g.window;
  g.window = {
    localStorage: {
      getItem: (k) => memStore.get(k) ?? null,
      setItem: (k, v) => {
        memStore.set(k, v);
      },
    },
  };

  try {
    // Retry-After & backoff unit math
    assert.equal(parseRetryAfterMs('12'), 12_000);
    assert.equal(parseRetryAfterMs('invalid'), null);
    assert.equal(computeBackoffDelayMs(0, null, () => 0), 1000);
    assert.equal(computeBackoffDelayMs(2, null, () => 0.5), 4250);
    assert.equal(computeBackoffDelayMs(1, '7', () => 0.5), 7000);

    // 1 + 8. Enqueue deduplication + body secret scrubbing
    const q1 = await enqueueOfflineMutation({
      operationType: 'USER_PREFERENCE_LOCALE',
      url: '/api/settings/user',
      method: 'PUT',
      body: { locale: 'en', apiSecret: 'MUST_SCRUB', nested: { passphrase: 'NOPE' } },
      idempotencyKey: 'SB-DUP-KEY-1',
    });
    const qDup = await enqueueOfflineMutation({
      operationType: 'USER_PREFERENCE_LOCALE',
      url: '/api/settings/user',
      method: 'PUT',
      body: { locale: 'vi' },
      idempotencyKey: 'SB-DUP-KEY-1',
    });
    assert.equal(q1.id, qDup.id);
    assert.ok(!q1.bodyJson.includes('MUST_SCRUB'));
    assert.ok(!q1.bodyJson.includes('NOPE'));

    // 3. Reload/restart persistence recovery (simulate fresh read from localStorage)
    const snapReload = await getOutboxStateSnapshot();
    assert.equal(snapReload.summary.pending, 1);
    assert.equal(snapReload.items[0].status, 'PENDING');

    // 5. 401 -> REQUIRES_LOGIN without consuming retry budget, then resumeRequiresLoginOutbox() on login
    const flush401 = await flushOfflineOutbox(async () => new Response('Unauthorized', { status: 401 }));
    assert.equal(flush401.requiresLogin, 1);
    let snap = await getOutboxStateSnapshot();
    assert.equal(snap.items[0].status, 'REQUIRES_LOGIN');
    assert.equal(snap.items[0].retryCount, 0);

    const resumed = await resumeRequiresLoginOutbox();
    assert.equal(resumed, 1);

    // 6. 429 honoring Retry-After header schedules future nextAttemptAtMs
    const baseMs = 1_700_000_000_000;
    const flush429 = await flushOfflineOutbox(
      async () =>
        new Response('Rate limited', {
          status: 429,
          headers: { 'Retry-After': '15' },
        }),
      () => ({ Authorization: 'Bearer sess-1' }),
      { nowMs: baseMs },
    );
    assert.equal(flush429.synced, 0);
    snap = await getOutboxStateSnapshot();
    assert.equal(snap.items[0].status, 'PENDING');
    assert.equal(snap.items[0].retryCount, 1);
    assert.ok(snap.items[0].nextAttemptAtMs >= Date.now() + 14_000);

    // 9. Concurrent flushes serialize via lock & succeed cleanly with forceRetry
    let sendCount = 0;
    const [c1, c2] = await Promise.all([
      flushOfflineOutbox(
        async () => {
          sendCount += 1;
          await new Promise((r) => setTimeout(r, 20));
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
        () => ({ Authorization: 'Bearer sess-1' }),
        { forceRetry: true },
      ),
      flushOfflineOutbox(
        async () => {
          sendCount += 1;
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
        () => ({ Authorization: 'Bearer sess-1' }),
        { forceRetry: true },
      ),
    ]);
    assert.equal(sendCount, 1);
    assert.equal(c1.synced + c2.synced, 1);
    await dismissOutboxItem('SB-DUP-KEY-1');

    // 2 + 4 + 7. Mid-request network error / 500 exponential backoff up to DEAD_LETTER + manual retry
    await enqueueOfflineMutation({
      operationType: 'ALERT_CONFIG_SYNC',
      url: '/api/notifications/config',
      method: 'POST',
      body: { cooldownSec: 60 },
      idempotencyKey: 'SB-DLQ-1',
      maxRetries: 3,
    });

    const f500 = await flushOfflineOutbox(
      async () => new Response('Server error', { status: 500 }),
      undefined,
      { forceRetry: true },
    );
    assert.equal(f500.deadLetter, 0);
    await flushOfflineOutbox(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      undefined,
      { forceRetry: true },
    );
    const fDlq = await flushOfflineOutbox(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      undefined,
      { forceRetry: true },
    );
    assert.equal(fDlq.deadLetter, 1);
    snap = await getOutboxStateSnapshot();
    const dlqItem = snap.items.find((i) => i.id === 'SB-DLQ-1');
    assert.equal(dlqItem?.status, 'DEAD_LETTER');

    // Manual retry moves DEAD_LETTER back to PENDING with reset retryCount
    const retried = await retryOutboxItem('SB-DLQ-1');
    assert.equal(retried, true);
    const f409 = await flushOfflineOutbox(async () => new Response('Conflict', { status: 409 }));
    assert.equal(f409.conflict, 1);
    await dismissOutboxItem('SB-DLQ-1');
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  }
});

test('calculateRSI returns neutral 50 on completely flat zero-variance closes', () => {
  const flatCloses = new Array(25).fill(100);
  const rsi = calculateRSI(flatCloses, 14);
  assert.equal(rsi[14], 50);
  assert.equal(rsi[rsi.length - 1], 50);
});

test('runBacktest sanitizes malformed NaN/zero candles and prevents NaN/Infinity equity corruption', () => {
  const now = 1_710_000_000_000;
  const cleanCandles = Array.from({ length: 65 }, (_, idx) => {
    const base = 60_000 + Math.sin(idx / 5) * 800 + idx * 30;
    return {
      timestamp: now + idx * 3_600_000,
      open: base - 50,
      high: base + 180,
      low: base - 160,
      close: base,
      volume: 1200 + idx * 10,
    };
  });
  // Inject corrupt bars (NaN close, negative open, inverted high/low)
  const dirtyCandles = [...cleanCandles];
  dirtyCandles.splice(10, 0, {
    timestamp: now + 999,
    open: -50,
    high: 100,
    low: 200,
    close: NaN,
    volume: -10,
  });
  dirtyCandles.splice(28, 0, {
    timestamp: now + 1999,
    open: 0,
    high: Infinity,
    low: -Infinity,
    close: 0,
    volume: NaN,
  });

  const res = runBacktest(
    dirtyCandles,
    {
      symbol: 'BTC/USDT',
      timeframe: '1h',
      strategyId: 'INSTITUTIONAL_ALPHA_ENSEMBLE',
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
    'TEST_DIRTY_SERIES',
  );
  assert.equal(res.candleCount, 65);
  assert.equal(Number.isFinite(res.netProfitUsd), true);
  assert.equal(Number.isFinite(res.sharpeRatio), true);
  assert.equal(Number.isFinite(res.profitFactor), true);
  assert.equal(Number.isFinite(res.maxDrawdownPct), true);
  for (const pt of res.equityCurve) {
    assert.equal(Number.isFinite(pt.equityUsd), true);
  }

  assert.throws(() =>
    runBacktest(
      dirtyCandles.slice(0, 12),
      {
        symbol: 'BTC/USDT',
        timeframe: '1h',
        strategyId: 'INSTITUTIONAL_ALPHA_ENSEMBLE',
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
      'SHORT_SERIES',
    ),
  );
});

test('Multi-Agent Pipeline rejects fabricated/missing/stale/crossed-book inputs without emitting active trades', () => {
  const now = Date.now();
  const baseCandles = makeTestCandles('BTC/USDT', 57_000, 60, 3_600_000, now);
  const lastClose = baseCandles[baseCandles.length - 1].close;
  const staleTicker = makeValidTicker({
    symbol: 'BTC/USDT',
    lastPrice: lastClose,
    bidPrice: lastClose - 5,
    askPrice: lastClose + 5,
    timestampUtc: now - 120_000,
    dataStatus: 'STALE',
  });

  // Case 1: Stale ticker must veto
  const staleRes = runMultiAgentDecisionPipeline({
    ticker: staleTicker,
    candles: baseCandles,
    orderBook: {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      bids: [{ price: lastClose - 5, quantity: 10, totalUsd: (lastClose - 5) * 10 }],
      asks: [{ price: lastClose + 5, quantity: 10, totalUsd: (lastClose + 5) * 10 }],
      spreadBps: 1.75,
      imbalanceRatio: 0,
      timestampUtc: now,
      dataStatus: 'LIVE_EXCHANGE',
    },
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext({ tradingMode: 'SEMI_AUTO' }),
    agents: createInitialAgentRegistry(),
  });
  assert.equal(staleRes.direction, 'NO_TRADE');
  assert.equal(staleRes.state, 'REJECTED');
  assert.equal(staleRes.riskCheck.approved, false);

  // Case 2: Crossed / corrupted orderbook (bid >= ask) must NOT approve trade
  const crossedBookRes = runMultiAgentDecisionPipeline({
    ticker: { ...staleTicker, timestampUtc: now, dataStatus: 'LIVE_EXCHANGE' },
    candles: baseCandles,
    orderBook: {
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      bids: [{ price: lastClose + 200, quantity: 10, totalUsd: (lastClose + 200) * 10 }],
      asks: [{ price: lastClose - 100, quantity: 10, totalUsd: (lastClose - 100) * 10 }],
      spreadBps: -50,
      imbalanceRatio: 0,
      timestampUtc: now,
      dataStatus: 'UNAVAILABLE',
    },
    riskConfig: DEFAULT_RISK_CONFIG,
    riskContext: makeBaseContext({ tradingMode: 'SEMI_AUTO' }),
    agents: createInitialAgentRegistry(),
  });
  assert.equal(crossedBookRes.direction, 'NO_TRADE');
  assert.equal(crossedBookRes.state, 'REJECTED');
  assert.equal(crossedBookRes.riskCheck.approved, false);
});

test('Adaptive CUSUM threshold sharpens in compression squeezes and widens in volatility shocks', () => {
  const now = Date.now();
  // Quiet compression series followed by moderate volatility drop
  const compressionCandles: Candle[] = Array.from({ length: 48 }, (_, i) => {
    const base = i < 36 ? 100 + Math.sin(i * 0.4) * 1.4 : 100 + Math.sin(i * 0.5) * 0.35;
    const range = i < 36 ? 2.4 : 0.65;
    return {
      timestamp: now - (48 - i) * 3_600_000,
      open: base - range * 0.2,
      high: base + range * 0.5,
      low: base - range * 0.5,
      close: base,
      volume: 1200,
    };
  });
  const compressedV2 = computeQuantAlgorithmsV2Snapshot({ candles: compressionCandles });
  assert.equal(compressedV2.garmanKlass.volRegime, 'COMPRESSION');
  assert.equal(compressedV2.cusum.thresholdSigma, 1.85);

  // Sudden shock expansion at end
  const shockCandles: Candle[] = Array.from({ length: 48 }, (_, i) => {
    const base = 100 + (i >= 40 ? (i - 39) * 3.8 : Math.sin(i) * 0.4);
    const range = i >= 40 ? 9.5 : 0.8;
    return {
      timestamp: now - (48 - i) * 3_600_000,
      open: base - range * 0.3,
      high: base + range * 0.6,
      low: base - range * 0.4,
      close: base,
      volume: i >= 40 ? 8500 : 1200,
    };
  });
  const shockV2 = computeQuantAlgorithmsV2Snapshot({ candles: shockCandles });
  assert.equal(shockV2.garmanKlass.volRegime, 'EXTREME_SHOCK');
  assert.equal(shockV2.cusum.thresholdSigma, 2.65);
});

test('Capital flow chart helpers build smooth bounded area paths and distill active/trace liquidity insights', async () => {
  const { buildSmoothAreaPath, summarizeCapitalFlowInsight } = await import('./realtimeCharts.ts');

  const single = buildSmoothAreaPath([{ x: 40, y: 60 }], 120);
  assert.equal(single.linePath, 'M40.0,60.0');
  assert.equal(single.areaPath, 'M40.0,60.0 L40.0,120.0 Z');

  const smooth = buildSmoothAreaPath(
    [
      { x: 10, y: 80 },
      { x: 50, y: 40 },
      { x: 90, y: 55 },
    ],
    100,
    0.25,
  );
  assert.ok(smooth.linePath.startsWith('M10.0,80.0 C'));
  assert.ok(smooth.areaPath.endsWith('L90.0,100.0 L10.0,100.0 Z'));

  const summary = summarizeCapitalFlowInsight({
    majorsNetFlowBiasPct: -6.69,
    altcoinsNetFlowBiasPct: -1.01,
    spotLeadBiasPct: 1.07,
    venueFlows: [
      { exchange: 'Kraken', volume24hUsd: 40_000_000, sharePct: 0.04, avgChange24hPct: -2.1, flowBiasScore: -22 },
      { exchange: 'Binance', volume24hUsd: 61_080_000_000, sharePct: 62.3, avgChange24hPct: -3.65, flowBiasScore: -27 },
      { exchange: 'OKX', volume24hUsd: 24_180_000_000, sharePct: 24.7, avgChange24hPct: -4.89, flowBiasScore: -34 },
      { exchange: 'Coinbase Advanced', volume24hUsd: 12_000_000, sharePct: 0.01, avgChange24hPct: -2.9, flowBiasScore: -29 },
      { exchange: 'Bybit', volume24hUsd: 12_750_000_000, sharePct: 13.0, avgChange24hPct: -4.4, flowBiasScore: -34 },
    ],
  });

  assert.equal(summary.altDeltaPct, 5.68);
  assert.equal(summary.rotationDirection, 'ALT_OUTPERFORM');
  assert.equal(summary.flowBalanceDirection, 'OUTFLOW');
  assert.equal(summary.spotBiasDirection, 'SPOT_LED');
  assert.ok(summary.weightedFlowScore <= -28 && summary.weightedFlowScore >= -32);
  assert.equal(summary.dominantVenue?.exchange, 'Binance');
  assert.deepEqual(
    summary.activeVenues.map((v) => v.exchange),
    ['Binance', 'OKX', 'Bybit'],
  );
  assert.deepEqual(
    summary.traceVenues.map((v) => v.exchange),
    ['Kraken', 'Coinbase Advanced'],
  );

  const zeroSpotSummary = summarizeCapitalFlowInsight({
    majorsNetFlowBiasPct: -6.9,
    altcoinsNetFlowBiasPct: -0.8,
    spotLeadBiasPct: 3.8,
    spotVolumeSharePct: 0,
    venueFlows: [],
  });
  assert.equal(zeroSpotSummary.spotBiasDirection, 'PERP_LED');
});
















