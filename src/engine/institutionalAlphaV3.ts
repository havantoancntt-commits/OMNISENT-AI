import { roundToTick, inferContractFilter } from './precision.ts';
import type {
  AgentId,
  AgentMetaWeightEntry,
  AgentVote,
  Candle,
  ConformalCalibrationResult,
  CouncilMetaLearningSnapshot,
  CrossExchangeBasisRadar,
  CrossExchangeVenueQuote,
  HtfAlignment,
  HurstRegimeResult,
  MarketRegime,
  MarketTicker,
  OrderBookSnapshot,
  OrderRequest,
  PortfolioCorrelationGuard,
  PortfolioSummary,
  PortfolioTailRiskSnapshot,
  Position,
  QuantAlgorithmsV2Snapshot,
  RiskConfig,
  SmartExecutionRoutePlan,
  SmartExecutionSlice,
  SmartOrderRouteMode,
} from './types.ts';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round(v: number, digits = 2): number {
  const m = Math.pow(10, digits);
  return Math.round(v * m) / m;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export interface ClosedTradeOutcome {
  symbol?: string;
  pnlUsd: number;
  rMultiple?: number;
  closedAtUtc?: string;
}

/**
 * 1. Adaptive Conformal Calibration Engine
 * Computes split-conformal prediction intervals around raw win probability stratified by
 * Hurst regime, Garman-Klass volatility regime, and realized closed-trade outcomes.
 */
export function computeConformalCalibration(params: {
  rawWinProb: number;
  candles: Candle[];
  quantV2?: QuantAlgorithmsV2Snapshot | null;
  hurst: HurstRegimeResult;
  closedOutcomes?: ClosedTradeOutcome[];
  riskConfig?: RiskConfig;
}): ConformalCalibrationResult {
  const rawPct = clamp(params.rawWinProb * 100, 18, 86);
  const outcomes = params.closedOutcomes ?? [];

  // Bar-level non-conformity residuals: directional follow-through error on recent bars
  const lookback = params.candles.slice(-32);
  const candleResiduals: number[] = [];
  for (let i = 2; i < lookback.length; i++) {
    const prevMove = lookback[i - 1].close - lookback[i - 2].close;
    const curMove = lookback[i].close - lookback[i - 1].close;
    if (lookback[i - 1].close <= 0) continue;
    const sameSign = (prevMove >= 0 && curMove >= 0) || (prevMove <= 0 && curMove <= 0);
    const barShock = Math.abs(curMove) / lookback[i - 1].close;
    // Residual increases when trend persistence flips unexpectedly or shock spikes
    const nonConformity = (sameSign ? 0.08 : 0.22) + clamp(barShock * 2.5, 0, 0.16);
    candleResiduals.push(nonConformity);
  }

  // Empirical closed-trade calibration shift & residual variance
  let empiricalShiftPct = 0;
  let empiricalPenaltyPct = 0;
  if (outcomes.length > 0) {
    const wins = outcomes.filter((o) => o.pnlUsd > 0).length;
    const empWinRatePct = (wins / outcomes.length) * 100;
    const credibility = Math.min(1, outcomes.length / 18);
    empiricalShiftPct = (empWinRatePct - rawPct) * (0.35 * credibility);

    // Non-conformity residual from realized outcomes relative to expected prob
    const brier =
      outcomes.reduce((acc, o) => {
        const y = o.pnlUsd > 0 ? 1 : 0;
        return acc + Math.pow(y - params.rawWinProb, 2);
      }, 0) / outcomes.length;
    empiricalPenaltyPct = clamp((brier - 0.2) * 18, -3.5, 9.0);
  }

  const quantileResidual =
    candleResiduals.length >= 6
      ? [...candleResiduals].sort((a, b) => a - b)[
          Math.min(candleResiduals.length - 1, Math.floor(candleResiduals.length * 0.85))
        ]
      : 0.24;

  // Stratify half-width by Garman-Klass & Hurst regime
  let regimeHalfWidth = quantileResidual * 32; // ~ 4.5% - 12%
  const gkRegime = params.quantV2?.garmanKlass.volRegime ?? 'NORMAL';
  if (gkRegime === 'EXTREME_SHOCK') regimeHalfWidth += 6.5;
  else if (gkRegime === 'EXPANSION') regimeHalfWidth += 2.2;
  else if (gkRegime === 'COMPRESSION') regimeHalfWidth -= 1.0;

  if (params.hurst.regimeClass === 'RANDOM_WALK_NOISE') regimeHalfWidth += 3.8;
  else if (params.hurst.regimeClass === 'TRENDING_PERSISTENT') regimeHalfWidth -= 1.2;

  if (params.quantV2?.adverseSelectionRisk === 'HIGH') regimeHalfWidth += 3.0;

  const sampleBonusShrink = outcomes.length >= 5 ? Math.min(2.8, outcomes.length * 0.22) : 0;
  const halfWidthPct = clamp(
    regimeHalfWidth + empiricalPenaltyPct - sampleBonusShrink,
    3.5,
    22.0,
  );

  const calibratedWinProbPct = round(clamp(rawPct + empiricalShiftPct, 15, 88), 1);
  const lowerBoundPct = round(clamp(calibratedWinProbPct - halfWidthPct, 5, calibratedWinProbPct), 1);
  const upperBoundPct = round(clamp(calibratedWinProbPct + halfWidthPct, calibratedWinProbPct, 96), 1);
  const uncertaintyWidthPct = round(upperBoundPct - lowerBoundPct, 1);

  // Leverage safety scale: tighter interval & higher lower bound allow full sizing; wide shock bands scale down
  const baseScale = 1.08 - (uncertaintyWidthPct / 36) * 0.45;
  const lowerBoundPenalty = lowerBoundPct < 42 ? (42 - lowerBoundPct) * 0.012 : 0;
  const conformalLeverageScale = round(clamp(baseScale - lowerBoundPenalty, 0.45, 1.15), 2);

  const sampleSize = outcomes.length + candleResiduals.length;
  const calibrationStatus: ConformalCalibrationResult['calibrationStatus'] =
    outcomes.length === 0 && candleResiduals.length < 10
      ? 'COLD_START'
      : uncertaintyWidthPct >= 22 || gkRegime === 'EXTREME_SHOCK'
        ? 'EXPANDING_BAND'
        : 'CONVERGED';

  return {
    calibratedWinProbPct,
    lowerBoundPct,
    upperBoundPct,
    uncertaintyWidthPct,
    conformalLeverageScale,
    sampleSize,
    calibrationStatus,
  };
}

/**
 * 2. Cross-Exchange Lead-Lag & Spot–Perp Basis Radar
 * Compares all live feeds for the same baseAsset across Binance, Bybit, OKX, Kraken, Coinbase.
 */
export function computeCrossExchangeBasisRadar(params: {
  activeTicker?: MarketTicker | null;
  allTickers?: MarketTicker[];
}): CrossExchangeBasisRadar | undefined {
  const { activeTicker, allTickers } = params;
  if (!activeTicker || !(activeTicker.lastPrice > 0)) return undefined;

  const baseAsset = activeTicker.baseAsset.toUpperCase();
  const peers = (allTickers ?? [activeTicker]).filter(
    (t) =>
      t.baseAsset.toUpperCase() === baseAsset &&
      t.dataStatus === 'LIVE_EXCHANGE' &&
      t.lastPrice > 0 &&
      (t.quoteAsset === 'USDT' || t.quoteAsset === 'USD' || t.quoteAsset === activeTicker.quoteAsset),
  );

  const uniquePeers = peers.length > 0 ? peers : [activeTicker];
  const medianPrice = median(uniquePeers.map((t) => t.lastPrice)) || activeTicker.lastPrice;

  const venues: CrossExchangeVenueQuote[] = uniquePeers
    .map((t) => {
      const diffBps = ((t.lastPrice - medianPrice) / medianPrice) * 10_000;
      return {
        exchange: t.exchange,
        marketType: t.marketType,
        symbol: t.symbol,
        lastPrice: t.lastPrice,
        spreadBps: round(t.spreadBps, 2),
        diffFromMedianBps: round(diffBps, 2),
        fundingRatePct: t.fundingRatePct,
        latencyMs: t.latencyMs,
      };
    })
    .sort((a, b) => a.latencyMs - b.latencyMs || a.spreadBps - b.spreadBps);

  // Leader: lowest-latency live venue with valid tight spread
  const leader =
    venues.find((v) => v.spreadBps > 0 && v.spreadBps < 25) ?? venues[0];

  const prices = uniquePeers.map((t) => t.lastPrice);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const leadLagSpreadBps = medianPrice > 0 ? round(((maxP - minP) / medianPrice) * 10_000, 2) : 0;

  const spotPrices = uniquePeers.filter((t) => t.marketType === 'SPOT').map((t) => t.lastPrice);
  const perpPrices = uniquePeers
    .filter((t) => t.marketType === 'PERPETUAL' || t.marketType === 'FUTURES')
    .map((t) => t.lastPrice);

  let spotPerpBasisBps: number | null = null;
  let annualizedBasisPct: number | null = null;
  if (spotPrices.length > 0 && perpPrices.length > 0) {
    const spotMed = median(spotPrices);
    const perpMed = median(perpPrices);
    if (spotMed > 0) {
      spotPerpBasisBps = round(((perpMed - spotMed) / spotMed) * 10_000, 2);
      // 30-day rolling annualized basis carry proxy
      annualizedBasisPct = round((spotPerpBasisBps / 100) * 12, 2);
    }
  }

  const fundingValues = uniquePeers
    .map((t) => t.fundingRatePct)
    .filter((f): f is number => f !== null && Number.isFinite(f));
  const fundingBiasPct =
    fundingValues.length > 0
      ? round(fundingValues.reduce((s, x) => s + x, 0) / fundingValues.length, 4)
      : null;

  const activeDiffBps = Math.abs(((activeTicker.lastPrice - medianPrice) / medianPrice) * 10_000);
  const singleVenueOutlier = uniquePeers.length >= 3 && activeDiffBps >= 45;

  return {
    baseAsset,
    venueCount: venues.length,
    leadVenue: `${leader.exchange} ${leader.marketType === 'SPOT' ? 'Spot' : 'Perp'}`,
    leadMarketType: leader.marketType,
    leadPrice: leader.lastPrice,
    medianPrice: round(medianPrice, activeTicker.lastPrice < 1 ? 6 : 2),
    leadLagSpreadBps,
    spotPerpBasisBps,
    annualizedBasisPct,
    fundingBiasPct,
    singleVenueOutlier,
    venues: venues.slice(0, 8),
  };
}

/**
 * 3. VPIN-Aware Smart Execution Router (Adaptive Micro-Price Slicer)
 * Splits execution across L2 Weighted Micro-Price slices with VPIN toxic-flow guard.
 */
export function computeSmartExecutionRoutePlan(params: {
  orderRequest: Pick<OrderRequest, 'symbol' | 'marketType' | 'side' | 'orderType' | 'entryPrice' | 'quantity'>;
  orderBook?: OrderBookSnapshot | null;
  quantV2?: QuantAlgorithmsV2Snapshot | null;
  requestedRoute?: SmartOrderRouteMode;
}): SmartExecutionRoutePlan {
  const { orderRequest, orderBook, quantV2 } = params;
  const routeMode: SmartOrderRouteMode = params.requestedRoute ?? 'DIRECT';
  const hasBook = Boolean(
    orderBook &&
      orderBook.dataStatus !== 'UNAVAILABLE' &&
      orderBook.bids.length > 0 &&
      orderBook.asks.length > 0,
  );
  const bestBid = hasBook ? orderBook!.bids[0].price : orderRequest.entryPrice;
  const bestAsk = hasBook ? orderBook!.asks[0].price : orderRequest.entryPrice;
  const midPrice =
    bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : orderRequest.entryPrice;
  const microPrice =
    quantV2?.vpinMicro.microPrice && quantV2.vpinMicro.microPrice > 0
      ? quantV2.vpinMicro.microPrice
      : midPrice;
  const vpinScore = clamp(quantV2?.vpinMicro.vpinScore ?? 0, 0, 1);
  const spreadBps = clamp(hasBook ? orderBook!.spreadBps : 2.0, 0.2, 80);

  const filter = inferContractFilter(orderRequest.entryPrice, orderRequest.marketType);
  const vpinGuardState: SmartExecutionRoutePlan['vpinGuardState'] =
    vpinScore >= 0.78 || quantV2?.adverseSelectionRisk === 'HIGH'
      ? 'PAUSED_TOXIC'
      : vpinScore >= 0.58
        ? 'THROTTLED'
        : 'PASS';

  const baseMarketSlipBps = round(Math.max(2.6, spreadBps * 0.55 + vpinScore * 2.5), 2);

  if (routeMode === 'DIRECT') {
    const expectedSlippageBps =
      orderRequest.orderType === 'MARKET' ? baseMarketSlipBps : round(Math.max(0.4, spreadBps * 0.15), 2);
    return {
      routeMode: 'DIRECT',
      microPrice: roundToTick(microPrice, filter.tickSize) || microPrice,
      midPrice: roundToTick(midPrice, filter.tickSize) || midPrice,
      vpinScore: round(vpinScore, 3),
      vpinGuardState,
      sliceCount: 1,
      estimatedSavingsBps: 0,
      expectedSlippageBps,
      slices: [
        {
          sliceIndex: 1,
          qtyPct: 100,
          targetPrice: roundToTick(orderRequest.entryPrice, filter.tickSize) || orderRequest.entryPrice,
          delayMs: 0,
          orderType: orderRequest.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
        },
      ],
      reason:
        vpinGuardState === 'PAUSED_TOXIC'
          ? 'Direct execution with high VPIN flow alert — consider Smart Slicing.'
          : 'Direct single-clip execution.',
    };
  }

  // SMART_SLICED adaptive routing
  const sliceCount = vpinGuardState === 'PAUSED_TOXIC' ? 4 : vpinGuardState === 'THROTTLED' ? 3 : 2;
  const qtySplits =
    sliceCount === 4
      ? [20, 25, 25, 30]
      : sliceCount === 3
        ? [35, 35, 30]
        : [55, 45];
  const delayStepMs = vpinGuardState === 'PAUSED_TOXIC' ? 550 : vpinGuardState === 'THROTTLED' ? 350 : 180;
  const dir = orderRequest.side === 'LONG' ? 1 : -1;

  // Anchor passive slices around L2 Micro-Price to minimize adverse selection
  const slices: SmartExecutionSlice[] = qtySplits.map((qtyPct, idx) => {
    // Passive edge offset in bps: negative for LONG buys below mid, positive for SHORT sells above mid
    const passiveOffsetBps = (idx === 0 ? -0.6 : idx * 0.5) * dir;
    const rawTarget = microPrice * (1 + passiveOffsetBps / 10_000);
    const targetPrice = roundToTick(rawTarget, filter.tickSize) || orderRequest.entryPrice;
    return {
      sliceIndex: idx + 1,
      qtyPct,
      targetPrice,
      delayMs: idx * delayStepMs,
      orderType: vpinGuardState === 'PAUSED_TOXIC' || orderRequest.orderType === 'LIMIT' ? 'LIMIT' : idx === 0 ? 'MARKET' : 'LIMIT',
    };
  });

  const slicedSlipBps = round(
    vpinGuardState === 'PAUSED_TOXIC'
      ? Math.max(0.5, spreadBps * 0.18)
      : vpinGuardState === 'THROTTLED'
        ? Math.max(0.8, baseMarketSlipBps * 0.35)
        : Math.max(0.9, baseMarketSlipBps * 0.48),
    2,
  );
  const estimatedSavingsBps = round(Math.max(0.4, baseMarketSlipBps - slicedSlipBps), 2);

  return {
    routeMode: 'SMART_SLICED',
    microPrice: roundToTick(microPrice, filter.tickSize) || microPrice,
    midPrice: roundToTick(midPrice, filter.tickSize) || midPrice,
    vpinScore: round(vpinScore, 3),
    vpinGuardState,
    sliceCount,
    estimatedSavingsBps,
    expectedSlippageBps: slicedSlipBps,
    slices,
    reason:
      vpinGuardState === 'PAUSED_TOXIC'
        ? `VPIN ${(vpinScore * 100).toFixed(0)}% TOXIC: Chuyển ${sliceCount} lát cắt LIMIT bám Micro-Price.`
        : vpinGuardState === 'THROTTLED'
          ? `VPIN ${(vpinScore * 100).toFixed(0)}% ELEVATED: Chia ${sliceCount} lát cắt giảm trượt giá ~${estimatedSavingsBps} bps.`
          : `CLEAN FLOW: Chia ${sliceCount} lát cắt quanh L2 Micro-Price (tiết kiệm ~${estimatedSavingsBps} bps).`,
  };
}

/**
 * 4. Online Meta-Labeling & Self-Healing Multi-Agent Council
 * Dynamically weights core council agents based on Hurst/GK regime + empirical closed trades,
 * and computes Shadow A/B confidence delta against static weights.
 */
export function computeCouncilMetaWeights(params: {
  votes: AgentVote[];
  regime: MarketRegime;
  hurst: HurstRegimeResult;
  quantV2?: QuantAlgorithmsV2Snapshot | null;
  closedOutcomes?: ClosedTradeOutcome[];
  htfAlignment?: HtfAlignment;
  dataQualityScore: number;
  conflictsCount: number;
  candlesHasSufficientHistory?: boolean;
}): CouncilMetaLearningSnapshot {
  const outcomes = params.closedOutcomes ?? [];
  const closedTradesEvaluated = outcomes.length;
  const realizedWinRatePct =
    closedTradesEvaluated > 0
      ? round((outcomes.filter((o) => o.pnlUsd > 0).length / closedTradesEvaluated) * 100, 1)
      : null;

  const baseWeights: Partial<Record<AgentId, number>> = {
    TECHNICAL_ANALYSIS: 0.3,
    ORDER_BOOK_LIQUIDITY: 0.25,
    QUANT_AI: 0.25,
    MARKET_REGIME: 0.12,
    NEWS_SENTIMENT: 0.08,
  };

  // Empirical performance feedback factor in [-0.18, +0.18]
  const empiricalPerfTilt =
    realizedWinRatePct !== null
      ? clamp(((realizedWinRatePct - 50) / 50) * 0.18, -0.18, 0.18)
      : 0;

  const multipliers: Partial<Record<AgentId, number>> = {
    TECHNICAL_ANALYSIS: 1.0,
    ORDER_BOOK_LIQUIDITY: 1.0,
    QUANT_AI: 1.0,
    MARKET_REGIME: 1.0,
    NEWS_SENTIMENT: 1.0,
  };

  // Regime-adaptive priors (Hurst + Garman-Klass + VPIN)
  if (params.hurst.regimeClass === 'TRENDING_PERSISTENT') {
    multipliers.TECHNICAL_ANALYSIS = 1.24 + empiricalPerfTilt * 0.6;
    multipliers.QUANT_AI = 1.2 + empiricalPerfTilt * 0.5;
    multipliers.ORDER_BOOK_LIQUIDITY = 0.92;
  } else if (params.hurst.regimeClass === 'MEAN_REVERTING') {
    multipliers.ORDER_BOOK_LIQUIDITY = 1.26 + empiricalPerfTilt * 0.4;
    multipliers.MARKET_REGIME = 1.18;
    multipliers.TECHNICAL_ANALYSIS = 0.84;
  } else {
    // RANDOM_WALK_NOISE
    multipliers.MARKET_REGIME = 1.32;
    multipliers.ORDER_BOOK_LIQUIDITY = 1.18;
    multipliers.TECHNICAL_ANALYSIS = 0.78;
    multipliers.QUANT_AI = 0.9;
  }

  if (params.quantV2?.garmanKlass.volRegime === 'EXTREME_SHOCK') {
    multipliers.MARKET_REGIME = (multipliers.MARKET_REGIME ?? 1) + 0.14;
    multipliers.NEWS_SENTIMENT = 1.15;
  }
  if (params.quantV2?.vpinMicro.toxicityRegime !== 'CLEAN_FLOW') {
    multipliers.ORDER_BOOK_LIQUIDITY = (multipliers.ORDER_BOOK_LIQUIDITY ?? 1) + 0.12;
  }

  // Clamp and normalize effective weights across the 5 council voters
  const coreOrder: AgentId[] = [
    'TECHNICAL_ANALYSIS',
    'ORDER_BOOK_LIQUIDITY',
    'QUANT_AI',
    'MARKET_REGIME',
    'NEWS_SENTIMENT',
  ];

  const rawEntries = coreOrder.map((id) => {
    const vote = params.votes.find((v) => v.agentId === id);
    const base = baseWeights[id] ?? 0.2;
    const mult = round(clamp(multipliers[id] ?? 1.0, 0.68, 1.45), 2);
    return {
      agentId: id,
      agentName: vote?.agentName ?? id,
      baseWeight: base,
      multiplier: mult,
      rawEffective: base * mult,
      score: vote?.score ?? 50,
    };
  });

  const weightSum = rawEntries.reduce((s, e) => s + e.rawEffective, 0) || 1;
  const effectiveWeights: AgentMetaWeightEntry[] = rawEntries.map((e) => {
    const effectiveWeight = round(e.rawEffective / weightSum, 3);
    const regimeAlignment: AgentMetaWeightEntry['regimeAlignment'] =
      e.multiplier >= 1.1
        ? 'BOOSTED'
        : e.multiplier <= 0.9
          ? 'DAMPED'
          : 'NEUTRAL';
    return {
      agentId: e.agentId,
      agentName: e.agentName,
      baseWeight: e.baseWeight,
      multiplier: e.multiplier,
      effectiveWeight,
      regimeAlignment,
    };
  });

  // Baseline fixed-weight confidence (Shadow A)
  const techScore = params.votes.find((v) => v.agentId === 'TECHNICAL_ANALYSIS')?.score ?? 50;
  const liqScore = params.votes.find((v) => v.agentId === 'ORDER_BOOK_LIQUIDITY')?.score ?? 50;
  const quantScore = params.votes.find((v) => v.agentId === 'QUANT_AI')?.score ?? 50;
  const htfBonus =
    params.htfAlignment === 'ALIGNED_BULL' || params.htfAlignment === 'ALIGNED_BEAR'
      ? 4
      : params.htfAlignment === 'COUNTER_TREND'
        ? -7
        : 0;

  const baselineConfidence = Math.round(
    clamp(
      techScore * 0.3 +
        liqScore * 0.25 +
        quantScore * 0.25 +
        params.dataQualityScore * 0.2 +
        htfBonus -
        params.conflictsCount * 14,
      0,
      95,
    ),
  );

  // Adaptive meta-weighted confidence (Shadow B)
  const metaWeightedVoterScore = rawEntries.reduce((s, e) => {
    const eff = e.rawEffective / weightSum;
    return s + e.score * eff;
  }, 0);

  const regimePenalty =
    params.hurst.regimeClass === 'RANDOM_WALK_NOISE'
      ? -4
      : params.hurst.regimeClass === 'TRENDING_PERSISTENT'
        ? 3
        : 1;
  const calibratedConfidence = Math.round(
    clamp(
      metaWeightedVoterScore * 0.8 +
        params.dataQualityScore * 0.2 +
        htfBonus +
        regimePenalty +
        empiricalPerfTilt * 18 -
        params.conflictsCount * 14,
      0,
      95,
    ),
  );

  const adaptationStatus: CouncilMetaLearningSnapshot['adaptationStatus'] =
    closedTradesEvaluated >= 3
      ? 'ADAPTIVE_LIVE'
      : params.candlesHasSufficientHistory !== false
        ? 'REGIME_PRIOR'
        : 'COLD_START';

  return {
    regimeContext: `${params.regime} · ${params.hurst.regimeClass}`,
    baselineConfidence,
    calibratedConfidence,
    shadowDeltaPct: calibratedConfidence - baselineConfidence,
    closedTradesEvaluated,
    realizedWinRatePct,
    adaptationStatus,
    effectiveWeights,
  };
}

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * 5. Live Monte Carlo Tail-Risk & Portfolio CVaR 99% Stress Guard
 * Uses correlated fat-tail Student-t shocks (df=5) across open positions using
 * real candle volatility + cross-asset Pearson correlation.
 */
export function computePortfolioTailRisk(params: {
  positions: Position[];
  portfolio: PortfolioSummary;
  candlesBySymbol: Record<string, Candle[]>;
  riskConfig: RiskConfig;
  correlationGuard?: PortfolioCorrelationGuard | null;
  simulations?: number;
  horizonHours?: number;
}): PortfolioTailRiskSnapshot {
  const simulations = Math.max(200, Math.min(5000, params.simulations ?? 600));
  const horizonHours = params.horizonHours ?? 24;
  const computedAtUtc = new Date().toISOString();
  const equity = Math.max(1, params.portfolio.totalEquityUsd);

  if (params.positions.length === 0) {
    return {
      var95Usd: 0,
      var99Usd: 0,
      cvar99Usd: 0,
      cvar99PctEquity: 0,
      drawdownBreachProbPct: 0,
      horizonHours,
      simulations,
      dominantRiskDriver: null,
      stressVerdict: 'NOMINAL',
      computedAtUtc,
    };
  }

  // Build deterministic seed from position signatures so tests and UI snapshots are flicker-free
  let seed = 2166136261;
  for (const pos of params.positions) {
    const tag = `${pos.symbol}|${pos.side}|${Math.round(pos.quantity * 1000)}|${Math.round(pos.entryPrice * 100)}`;
    for (let i = 0; i < tag.length; i++) {
      seed ^= tag.charCodeAt(i);
      seed = Math.imul(seed, 16777619);
    }
  }
  const rng = createSeededRng(seed);

  // Estimate per-position bar-interval log volatility + dollar notional exposure
  const exposures = params.positions.map((pos) => {
    const mark = pos.markPrice > 0 ? pos.markPrice : pos.entryPrice;
    const signedNotional = pos.quantity * mark * (pos.side === 'LONG' ? 1 : -1);
    const candles = params.candlesBySymbol[pos.symbol] ?? [];
    let barHours = 1;
    if (candles.length >= 3) {
      const deltas: number[] = [];
      for (let i = 1; i < candles.length; i++) {
        const dt = candles[i].timestamp - candles[i - 1].timestamp;
        if (Number.isFinite(dt) && dt >= 60_000 && dt <= 7 * 86_400_000) {
          deltas.push(dt / 3_600_000);
        }
      }
      if (deltas.length > 0) {
        deltas.sort((a, b) => a - b);
        barHours = clamp(deltas[Math.floor(deltas.length / 2)], 1 / 60, 168);
      }
    }

    let sigmaBar = 0;
    const rets: number[] = [];
    for (let i = 1; i < candles.length; i++) {
      if (candles[i - 1].close > 0 && candles[i].close > 0) {
        rets.push(Math.log(candles[i].close / candles[i - 1].close));
      }
    }
    if (rets.length >= 6) {
      const meanR = rets.reduce((s, r) => s + r, 0) / rets.length;
      const varR = rets.reduce((s, r) => s + (r - meanR) ** 2, 0) / rets.length;
      sigmaBar = clamp(Math.sqrt(varR), 0.0025, 0.08);
    } else if (pos.entryPrice > 0 && pos.stopLoss > 0) {
      // Derive implied volatility proxy from trader's stop-loss span when history is unavailable
      sigmaBar = clamp(Math.abs(mark - pos.stopLoss) / mark * 0.45, 0.005, 0.06);
    } else {
      sigmaBar = 0.012;
    }

    const sigmaHorizon = sigmaBar * Math.sqrt(horizonHours / barHours);
    const standaloneRiskUsd = Math.abs(signedNotional) * sigmaHorizon;
    return {
      symbol: pos.symbol,
      signedNotional,
      sigmaHorizon,
      standaloneRiskUsd,
    };
  });

  const dominantDriver = exposures.reduce((best, cur) =>
    cur.standaloneRiskUsd > best.standaloneRiskUsd ? cur : best,
  );

  // Average pairwise correlation factor: use live correlationGuard if provided, else compute from candlesBySymbol
  let computedAvgRho = params.correlationGuard?.averageAbsCorrelation;
  if (computedAvgRho === undefined) {
    const syms = Array.from(new Set(params.positions.map((p) => p.symbol)));
    if (syms.length >= 2) {
      let sumAbsRho = 0;
      let pairCount = 0;
      for (let i = 0; i < syms.length; i++) {
        for (let j = i + 1; j < syms.length; j++) {
          const cA = params.candlesBySymbol[syms[i]] ?? [];
          const cB = params.candlesBySymbol[syms[j]] ?? [];
          const n = Math.min(cA.length, cB.length);
          if (n >= 12) {
            const sA = cA.slice(-n);
            const sB = cB.slice(-n);
            const rA: number[] = [];
            const rB: number[] = [];
            for (let k = 1; k < n; k++) {
              if (sA[k - 1].close > 0 && sB[k - 1].close > 0) {
                rA.push(Math.log(sA[k].close / sA[k - 1].close));
                rB.push(Math.log(sB[k].close / sB[k - 1].close));
              }
            }
            if (rA.length >= 8) {
              const mA = rA.reduce((s, v) => s + v, 0) / rA.length;
              const mB = rB.reduce((s, v) => s + v, 0) / rB.length;
              let num = 0;
              let dA = 0;
              let dB = 0;
              for (let k = 0; k < rA.length; k++) {
                const da = rA[k] - mA;
                const db = rB[k] - mB;
                num += da * db;
                dA += da * da;
                dB += db * db;
              }
              const den = Math.sqrt(dA * dB);
              sumAbsRho += den > 1e-12 ? Math.abs(num / den) : 0;
              pairCount += 1;
            }
          }
        }
      }
      computedAvgRho = pairCount > 0 ? sumAbsRho / pairCount : 0;
    } else {
      computedAvgRho = 0;
    }
  }
  const avgRho = clamp(computedAvgRho, 0, 0.92);
  const commonLoad = Math.sqrt(avgRho);
  const idioLoad = Math.sqrt(Math.max(0, 1 - avgRho));

  // Student-t df=5 scale correction so unit variance is preserved before fat tails: Var(t_5) = 5/3
  const tScale = Math.sqrt(3 / 5);

  const lossesUsd: number[] = [];
  let ddBreaches = 0;

  for (let s = 0; s < simulations; s++) {
    // Common Chi-Square(5) divisor for shared tail clustering
    let chiSq = 0;
    for (let k = 0; k < 5; k++) {
      const z = sampleStandardNormal(rng);
      chiSq += z * z;
    }
    const tailScale = Math.sqrt(5 / Math.max(0.25, chiSq)) * tScale;
    const marketShock = sampleStandardNormal(rng) * tailScale;

    let pathPnlUsd = 0;
    for (const exp of exposures) {
      const idioShock = sampleStandardNormal(rng) * tailScale;
      const combinedRet = (commonLoad * marketShock + idioLoad * idioShock) * exp.sigmaHorizon;
      pathPnlUsd += exp.signedNotional * (Math.exp(clamp(combinedRet, -0.65, 0.65)) - 1);
    }

    const lossUsd = Math.max(0, -pathPnlUsd);
    lossesUsd.push(lossUsd);

    const projectedDrawdownPct = params.portfolio.currentDrawdownPct + (lossUsd / equity) * 100;
    if (projectedDrawdownPct >= params.riskConfig.maxDrawdownPct) {
      ddBreaches += 1;
    }
  }

  lossesUsd.sort((a, b) => a - b);
  const idx95 = Math.min(simulations - 1, Math.floor(simulations * 0.95));
  const idx99 = Math.min(simulations - 1, Math.floor(simulations * 0.99));
  const var95Usd = round(lossesUsd[idx95], 2);
  const var99Usd = round(lossesUsd[idx99], 2);
  const tailSlice = lossesUsd.slice(idx99);
  const cvar99Usd = round(
    tailSlice.reduce((s, v) => s + v, 0) / Math.max(1, tailSlice.length),
    2,
  );
  const cvar99PctEquity = round((cvar99Usd / equity) * 100, 2);
  const drawdownBreachProbPct = round((ddBreaches / simulations) * 100, 1);

  const stressVerdict: PortfolioTailRiskSnapshot['stressVerdict'] =
    cvar99PctEquity >= params.riskConfig.maxDrawdownPct * 0.65 || drawdownBreachProbPct >= 15
      ? 'TAIL_ALERT'
      : cvar99PctEquity >= params.riskConfig.maxDrawdownPct * 0.35 || drawdownBreachProbPct >= 5
        ? 'ELEVATED'
        : 'NOMINAL';

  return {
    var95Usd,
    var99Usd,
    cvar99Usd,
    cvar99PctEquity,
    drawdownBreachProbPct,
    horizonHours,
    simulations,
    dominantRiskDriver: dominantDriver.symbol,
    stressVerdict,
    computedAtUtc,
  };
}
