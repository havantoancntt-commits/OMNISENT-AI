import { inferContractFilter, roundDecimal, roundToTick } from './precision.ts';
import { computePearsonReturnCorrelation } from './quantIntelligence.ts';
import { evaluateOrderRisk } from './riskEngine.ts';
import { resolveStrategyHealthForReport } from './strategyPruner.ts';
import type {
  AutoExecutionConfig,
  Candle,
  FullMarketOpportunity,
  LiveCalibrationProfile,
  MarketTicker,
  MarketType,
  OrderRequest,
  PortfolioSummary,
  Position,
  RiskCheckResult,
  RiskConfig,
  StrategyPruningReport,
  TradingMode,
  TradingSignal,
} from './types.ts';

export const DEFAULT_AUTO_EXECUTION_CONFIG: AutoExecutionConfig = {
  enabled: false,
  executionMode: 'SEMI_AUTO',
  scanIntervalSeconds: 25,
  minConfluenceScore: 74,
  minExpectedValueR: 0.22,
  minWinProbability: 0.56,
  minRiskReward: 1.75,
  minVolume24hUsd: 5_000_000,
  maxTradesPerHour: 6,
  cooldownMinutesPerSymbol: 20,
  maxSimultaneousAutoPositions: 3,
  requireHtfAlignment: true,
  avoidRandomWalkHurst: true,
  useKellyAdaptiveRisk: true,
  enforceCorrelationGuard: true,
  maintainActivePositions: true,
  targetActivePositions: 2,
  allowedMarketTypes: ['PERPETUAL', 'SPOT'],
};

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function clampAutoExecutionConfig(
  partial: Partial<AutoExecutionConfig> | undefined,
  fallback: AutoExecutionConfig = DEFAULT_AUTO_EXECUTION_CONFIG,
): AutoExecutionConfig {
  if (!partial) return { ...fallback, allowedMarketTypes: [...fallback.allowedMarketTypes] };

  const rawMarkets = Array.isArray(partial.allowedMarketTypes)
    ? partial.allowedMarketTypes.filter(
        (m): m is MarketType => m === 'SPOT' || m === 'PERPETUAL' || m === 'FUTURES' || m === 'MARGIN',
      )
    : fallback.allowedMarketTypes;
  const allowedMarketTypes: MarketType[] =
    rawMarkets.length > 0 ? Array.from(new Set(rawMarkets)) : ['PERPETUAL', 'SPOT'];

  return {
    enabled: typeof partial.enabled === 'boolean' ? partial.enabled : fallback.enabled,
    executionMode:
      partial.executionMode === 'FULL_AUTO' || partial.executionMode === 'SEMI_AUTO'
        ? partial.executionMode
        : fallback.executionMode,
    scanIntervalSeconds: Math.round(
      clampNum(partial.scanIntervalSeconds, 15, 300, fallback.scanIntervalSeconds),
    ),
    minConfluenceScore: Math.round(
      clampNum(partial.minConfluenceScore, 64, 95, fallback.minConfluenceScore),
    ),
    minExpectedValueR: Number(
      clampNum(partial.minExpectedValueR, 0.1, 2.5, fallback.minExpectedValueR).toFixed(2),
    ),
    minWinProbability: Number(
      clampNum(partial.minWinProbability, 0.51, 0.85, fallback.minWinProbability).toFixed(2),
    ),
    minRiskReward: Number(
      clampNum(partial.minRiskReward, 1.5, 5.0, fallback.minRiskReward).toFixed(2),
    ),
    minVolume24hUsd: Math.round(
      clampNum(partial.minVolume24hUsd, 1_000_000, 100_000_000, fallback.minVolume24hUsd),
    ),
    maxTradesPerHour: Math.round(
      clampNum(partial.maxTradesPerHour, 1, 12, fallback.maxTradesPerHour),
    ),
    cooldownMinutesPerSymbol: Math.round(
      clampNum(partial.cooldownMinutesPerSymbol, 5, 240, fallback.cooldownMinutesPerSymbol),
    ),
    maxSimultaneousAutoPositions: Math.round(
      clampNum(partial.maxSimultaneousAutoPositions, 1, 6, fallback.maxSimultaneousAutoPositions),
    ),
    requireHtfAlignment:
      typeof partial.requireHtfAlignment === 'boolean'
        ? partial.requireHtfAlignment
        : fallback.requireHtfAlignment,
    avoidRandomWalkHurst:
      typeof partial.avoidRandomWalkHurst === 'boolean'
        ? partial.avoidRandomWalkHurst
        : fallback.avoidRandomWalkHurst,
    useKellyAdaptiveRisk:
      typeof partial.useKellyAdaptiveRisk === 'boolean'
        ? partial.useKellyAdaptiveRisk
        : fallback.useKellyAdaptiveRisk,
    enforceCorrelationGuard:
      typeof partial.enforceCorrelationGuard === 'boolean'
        ? partial.enforceCorrelationGuard
        : fallback.enforceCorrelationGuard,
    maintainActivePositions:
      typeof partial.maintainActivePositions === 'boolean'
        ? partial.maintainActivePositions
        : fallback.maintainActivePositions,
    targetActivePositions: Math.round(
      clampNum(
        partial.targetActivePositions,
        1,
        Math.round(
          clampNum(
            partial.maxSimultaneousAutoPositions,
            1,
            6,
            fallback.maxSimultaneousAutoPositions,
          ),
        ),
        fallback.targetActivePositions,
      ),
    ),
    allowedMarketTypes,
  };
}

export function syncAutoConfigWithTradingMode(
  targetMode: TradingMode,
  currentConfig: AutoExecutionConfig,
): AutoExecutionConfig {
  if (targetMode === 'FULL_AUTO') {
    return { ...currentConfig, enabled: true, executionMode: 'FULL_AUTO' };
  }
  if (targetMode === 'SEMI_AUTO') {
    return { ...currentConfig, enabled: true, executionMode: 'SEMI_AUTO' };
  }
  return { ...currentConfig, enabled: false };
}

export function resolveTradingModeAfterAutoConfig(
  currentMode: TradingMode,
  nextConfig: AutoExecutionConfig,
): TradingMode {
  if (currentMode === 'EMERGENCY_STOP') return 'EMERGENCY_STOP';
  if (nextConfig.enabled) return nextConfig.executionMode;
  if (currentMode === 'FULL_AUTO' || currentMode === 'SEMI_AUTO') return 'PAPER';
  return currentMode;
}

export function syncAutoConfigWithRiskConfig(
  autoConfig: AutoExecutionConfig,
  riskConfig: RiskConfig,
): AutoExecutionConfig {
  const maxSimultaneousAutoPositions = Math.max(
    1,
    Math.min(autoConfig.maxSimultaneousAutoPositions, Math.max(1, riskConfig.maxOpenPositions)),
  );
  const targetActivePositions = Math.max(
    1,
    Math.min(autoConfig.targetActivePositions, maxSimultaneousAutoPositions),
  );
  const minRiskReward = Number(
    Math.max(autoConfig.minRiskReward, riskConfig.minRiskReward).toFixed(2),
  );
  return {
    ...autoConfig,
    maxSimultaneousAutoPositions,
    targetActivePositions,
    minRiskReward,
  };
}

export interface AutoGateEvaluationInput {
  config: AutoExecutionConfig;
  tradingMode: TradingMode;
  opportunity: FullMarketOpportunity;
  ticker: MarketTicker;
  signal: TradingSignal;
  riskConfig: RiskConfig;
  portfolio: PortfolioSummary;
  openPositions: Position[];
  candlesBySymbol?: Record<string, Candle[]>;
  tradesExecutedLastHour: number;
  cooldownUntilMs?: number;
  recentIdempotencyKeys: string[];
  allowTacticalFallback?: boolean;
  strategyPruningReport?: StrategyPruningReport;
  liveCalibrationProfile?: LiveCalibrationProfile;
  nowMs?: number;
}

export interface AutoGateEvaluationResult {
  passed: boolean;
  executionTier: 'CORE_9_GATE' | 'PRECISION_CONTINUITY';
  gateFailures: string[];
  maxSameSideCorrelation: number;
  effectiveRiskPct: number;
  winProbabilityEstimate: number;
  idempotencyKey: string;
  orderRequest: OrderRequest;
  riskCheck: RiskCheckResult;
}

export function evaluateAutoExecutionCandidate(
  input: AutoGateEvaluationInput,
): AutoGateEvaluationResult {
  const {
    config,
    tradingMode,
    opportunity,
    ticker,
    signal,
    riskConfig,
    portfolio,
    openPositions,
    candlesBySymbol = {},
    tradesExecutedLastHour,
    cooldownUntilMs = 0,
    recentIdempotencyKeys,
    allowTacticalFallback = false,
    strategyPruningReport,
    liveCalibrationProfile,
    nowMs = Date.now(),
  } = input;

  const gateFailures: string[] = [];

  // Gate 1: System Execution Mode Lock
  if (tradingMode === 'EMERGENCY_STOP') {
    gateFailures.push('EMERGENCY_STOP đang kích hoạt — khóa toàn bộ vào lệnh tự động.');
  } else if (tradingMode === 'ANALYSIS_ONLY') {
    gateFailures.push('Hệ thống đang ở ANALYSIS_ONLY — chưa cấp quyền khớp lệnh tự động.');
  }

  // Gate 2: Signal & Live Data Integrity
  if (ticker.dataStatus !== 'LIVE_EXCHANGE' || ticker.lastPrice <= 0) {
    gateFailures.push('Dữ liệu sàn chưa xác thực LIVE_EXCHANGE.');
  }
  if (signal.state !== 'APPROVED' || signal.direction === 'NO_TRADE') {
    gateFailures.push(`Tín hiệu AI đang ở trạng thái ${signal.state} (${signal.direction}).`);
  }
  const signalExpMs = signal.expiresAtUtc ? Date.parse(signal.expiresAtUtc) : NaN;
  if (Number.isFinite(signalExpMs) && signalExpMs < nowMs) {
    gateFailures.push(`Tín hiệu AI của ${ticker.symbol} đã hết hạn hiệu lực — chờ chu kỳ phân tích mới.`);
  }

  // Gate 3: Market Type, Liquidity & Spread Guard
  if (!config.allowedMarketTypes.includes(ticker.marketType)) {
    gateFailures.push(`Loại thị trường ${ticker.marketType} không nằm trong danh sách cho phép.`);
  }
  if (ticker.volume24hUsd < config.minVolume24hUsd) {
    gateFailures.push(
      `Thanh khoản 24h ($${Math.round(ticker.volume24hUsd).toLocaleString('en-US')}) thấp hơn ngưỡng $${config.minVolume24hUsd.toLocaleString('en-US')}.`,
    );
  }
  if (opportunity.spreadBps > 22) {
    gateFailures.push(`Spread (${opportunity.spreadBps} bps) vượt ngưỡng trượt giá an toàn (22 bps).`);
  }
  if (!(opportunity.spreadBps > 0 || (ticker.bidPrice > 0 && ticker.askPrice > ticker.bidPrice))) {
    gateFailures.push('Thiếu báo giá Bid/Ask hợp lệ trên sổ lệnh — tạm dừng khớp lệnh tự động.');
  }
  const symbolCandles = candlesBySymbol[ticker.symbol];
  if (symbolCandles && symbolCandles.length > 0 && symbolCandles.length < 24) {
    gateFailures.push(`Thiếu lịch sử nến (${symbolCandles.length} < 24 nến) để xác thực định lượng.`);
  }
  if (signal.quantIntel?.crossExchangeRadar?.singleVenueOutlier) {
    gateFailures.push(`Cảnh báo lệch giá liên sàn trên ${ticker.exchange} — từ chối khớp lệnh tự động.`);
  }
  if (
    signal.quantIntel?.quantV2?.vpinMicro?.toxicityRegime === 'TOXIC_FLOW' &&
    signal.quantIntel?.quantV2?.adverseSelectionRisk === 'HIGH'
  ) {
    gateFailures.push('Dòng lệnh VPIN độc hại kết hợp rủi ro Adverse Selection cao — bảo vệ khớp lệnh.');
  }

  if (signal.quantIntel?.quantV2?.garmanKlass?.volRegime === 'EXTREME_SHOCK') {
    gateFailures.push(
      'Cảnh báo biến động sốc Garman-Klass (EXTREME_SHOCK) — tạm ngưng vào lệnh tự động để bảo vệ vốn.',
    );
  }
  if (signal.executionRoutePlan?.vpinGuardState === 'PAUSED_TOXIC') {
    gateFailures.push(
      'Smart Execution Router tạm dừng do phát hiện dòng lệnh độc hại (PAUSED_TOXIC).',
    );
  }
  const spotOi = signal.quantIntel?.spotOiDivergence;
  if (signal.direction === 'LONG' && spotOi?.regime === 'LEVERAGED_PUMP_TRAP') {
    gateFailures.push(
      `Bẫy đòn bẩy Perp (Spot-OI Auth ${spotOi.authenticityScore}/100): Spot CVD không xác nhận đà kéo Perp — Auto Execution chặn FOMO Long.`,
    );
  }
  if (signal.direction === 'SHORT' && spotOi?.regime === 'LONG_LIQUIDATION_FLUSH') {
    gateFailures.push(
      `Quét thanh lý Long (OI ${spotOi.oiChangePct ?? 0}%): Spot giữ/hấp thụ — chặn Auto Short đuổi đáy.`,
    );
  }
  const whaleFlow = signal.quantIntel?.whaleFlow;
  if (
    signal.direction === 'LONG' &&
    whaleFlow &&
    (whaleFlow.phase === 'SPOOF_PUMP_TRAP' ||
      whaleFlow.phase === 'COORDINATED_DUMP' ||
      (whaleFlow.phase === 'WHALE_DISTRIBUTION' && whaleFlow.manipulationRiskScore >= 65))
  ) {
    gateFailures.push(
      `Cảnh báo Bơm/Xả Cá Mập (${whaleFlow.phase} · Risk ${whaleFlow.manipulationRiskScore}/100): Auto Execution chặn lệnh LONG vào bẫy xả.`,
    );
  }
  if (signal.direction === 'SHORT' && whaleFlow?.phase === 'STOP_HUNT_FLUSH') {
    gateFailures.push(
      `Quét thanh lý Stop-Hunt Cá Mập (Smart ${whaleFlow.smartMoneyScore}/100): chặn Auto Short đuổi đáy.`,
    );
  }
  const crossAssetAlpha = signal.quantIntel?.crossAssetAlpha;
  if (
    signal.direction === 'LONG' &&
    crossAssetAlpha?.spilloverVerdict === 'BTC_HEADWIND_TRAP' &&
    (crossAssetAlpha.betaToBtc ?? 0) >= 0.8 &&
    spotOi?.regime !== 'ORGANIC_SPOT_BREAKOUT'
  ) {
    gateFailures.push(
      `Khiên BTC Spillover: ${crossAssetAlpha.summary}`,
    );
  }

  // Gate 4: Quantitative Alpha Thresholds (Core 9-Gate vs Precision Continuity Tier)
  const effectiveMinConf = allowTacticalFallback
    ? Math.max(68, config.minConfluenceScore - 5)
    : config.minConfluenceScore;
  const effectiveMinEv = allowTacticalFallback
    ? Math.max(0.15, Number((config.minExpectedValueR - 0.06).toFixed(2)))
    : config.minExpectedValueR;
  const effectiveMinWinProb = allowTacticalFallback
    ? Math.max(0.53, Number((config.minWinProbability - 0.03).toFixed(2)))
    : config.minWinProbability;
  const effectiveMinRr = allowTacticalFallback
    ? Math.max(riskConfig.minRiskReward, Number((config.minRiskReward - 0.15).toFixed(2)))
    : Math.max(config.minRiskReward, riskConfig.minRiskReward);

  const confluenceScore = signal.quantAlpha?.confluenceScore ?? opportunity.confluenceScore;
  if (confluenceScore < effectiveMinConf) {
    gateFailures.push(
      `Confluence (${confluenceScore}/100) chưa đạt ngưỡng tối thiểu ${effectiveMinConf}/100.`,
    );
  }
  const evR = signal.expectedValueR ?? opportunity.expectedValueR;
  if (evR <= 0 || evR < effectiveMinEv || signal.quantIntel?.kelly?.positiveEdge === false) {
    gateFailures.push(
      `Expected Value (${evR.toFixed(2)}R) thấp hơn ngưỡng dương kỳ vọng ${effectiveMinEv.toFixed(2)}R.`,
    );
  }
  if (signal.riskReward < effectiveMinRr) {
    gateFailures.push(`Tỷ lệ R:R (${signal.riskReward.toFixed(2)}) nhỏ hơn mức yêu cầu ${effectiveMinRr.toFixed(2)}.`);
  }

  const winProbabilityEstimate =
    signal.quantIntel?.conformal?.calibrationStatus === 'CONVERGED'
      ? signal.quantIntel.conformal.calibratedWinProbPct / 100
      : (signal.quantIntel?.kelly.winProbabilityUsed ??
        Math.min(0.85, Math.max(0.35, (confluenceScore / 100) * 0.72)));
  if (winProbabilityEstimate < effectiveMinWinProb) {
    gateFailures.push(
      `Xác suất thắng định lượng (${(winProbabilityEstimate * 100).toFixed(1)}%) thấp hơn ${(effectiveMinWinProb * 100).toFixed(0)}%.`,
    );
  }

  // Gate 5: 4H Multi-Timeframe Alignment (never bypass COUNTER_TREND)
  const htf = signal.htfAlignment ?? opportunity.htfAlignment;
  if (config.requireHtfAlignment && htf === 'COUNTER_TREND') {
    gateFailures.push('Setup ngược pha khung lớn 4H (COUNTER_TREND) bị chặn bởi bộ lọc xu hướng.');
  }

  // Gate 6: Hurst Regime & Random-Walk Noise Filter (only high-edge volatility squeeze fires can qualify)
  const hurstClass = signal.quantIntel?.hurst.regimeClass;
  const edgeScore = signal.quantIntel?.compositeEdgeScore ?? 50;
  const squeezeFiring = signal.quantIntel?.microstructure.squeezeState === 'SQUEEZE_FIRING';
  if (
    config.avoidRandomWalkHurst &&
    hurstClass === 'RANDOM_WALK_NOISE' &&
    !(squeezeFiring && edgeScore >= 80)
  ) {
    gateFailures.push(
      `Hurst H(2) báo nhiễu ngẫu nhiên (${signal.quantIntel?.hurst.hurstExponent.toFixed(2)}) — chờ thoát nhiễu.`,
    );
  }

  // Gate 7: Cross-Asset Pearson Correlation Concentration Guard
  let maxSameSideCorrelation = 0;
  if (config.enforceCorrelationGuard && signal.direction !== 'NO_TRADE') {
    const candidateCandles = candlesBySymbol[ticker.symbol];
    if (candidateCandles && candidateCandles.length >= 25) {
      for (const pos of openPositions) {
        if (pos.side !== signal.direction) continue;
        const posCandles = candlesBySymbol[pos.symbol];
        if (!posCandles || posCandles.length < 25) continue;
        const corr = computePearsonReturnCorrelation(candidateCandles, posCandles);
        if (corr.overlapBars >= 20) {
          maxSameSideCorrelation = Math.max(maxSameSideCorrelation, corr.correlation);
        }
      }
      if (maxSameSideCorrelation >= 0.85) {
        gateFailures.push(
          `Tương quan đồng hướng quá cao (ρ=${maxSameSideCorrelation.toFixed(2)} >= 0.85) với vị thế đang mở — tránh tập trung rủi ro beta.`,
        );
      }
    }
  }

  // Gate 8: Velocity Limit, Symbol Cooldown, Duplicate/Self-Hedge Guard & Slot Cap
  const existingPairPosition = openPositions.find(
    (p) =>
      p.symbol.toUpperCase() === ticker.symbol.toUpperCase() &&
      p.marketType === ticker.marketType,
  );
  if (existingPairPosition) {
    gateFailures.push(
      `Đã có vị thế ${existingPairPosition.side} mở trên ${ticker.symbol} (${ticker.marketType}) — chặn trùng lặp hoặc tự hedge.`,
    );
  }
  if (tradesExecutedLastHour >= config.maxTradesPerHour) {
    gateFailures.push(
      `Đã đạt giới hạn tốc độ ${tradesExecutedLastHour}/${config.maxTradesPerHour} lệnh tự động trong 1 giờ.`,
    );
  }
  const slotCap = Math.min(config.maxSimultaneousAutoPositions, riskConfig.maxOpenPositions);
  if (openPositions.length >= slotCap) {
    gateFailures.push(`Số vị thế mở (${openPositions.length}) đã chạm trần Auto Slots (${slotCap}).`);
  }
  if (cooldownUntilMs > nowMs) {
    const minsLeft = Math.ceil((cooldownUntilMs - nowMs) / 60_000);
    gateFailures.push(`${ticker.symbol} đang trong thời gian hạ nhiệt Cooldown (còn ${minsLeft} phút).`);
  }

  // Gate 10: Self-Pruning & Empirical Profit Survival Gate
  const liveStrategyHealth = resolveStrategyHealthForReport(
    strategyPruningReport,
    signal.strategyName,
    ticker.symbol,
  );
  if (liveStrategyHealth.blockedReason) {
    gateFailures.push(liveStrategyHealth.blockedReason);
  }
  const hasPrunedBacktest =
    opportunity.backtestSurvivalStatus === 'PRUNED_LOSING' ||
    (opportunity.backtestTradesCount >= 3 &&
      (opportunity.backtestProfitFactor ?? 1) < 1.0 &&
      (opportunity.backtestReturnPct ?? 0) <= 0);
  if (hasPrunedBacktest) {
    const retPct = opportunity.backtestReturnPct ?? 0;
    gateFailures.push(
      `Chiến lược Backtest thực nghiệm trên ${ticker.symbol} đang thua lỗ (PF ${(opportunity.backtestProfitFactor ?? 0).toFixed(2)}, Return ${retPct >= 0 ? '+' : ''}${retPct.toFixed(2)}%) — Auto Execution tự động loại bỏ.`,
    );
  }
  if (allowTacticalFallback && (strategyPruningReport?.consecutivePortfolioLosses ?? 0) >= 2) {
    gateFailures.push(
      `Chuỗi ${strategyPruningReport?.consecutivePortfolioLosses} lệnh thua gần nhất — tạm khóa chế độ Continuity Fallback để bảo vệ vốn.`,
    );
  }

  // Gate 9: Quarter-Kelly Adaptive Risk Sizing + Spot-OI De-leveraging Cap + Strategy Health Scale + Deterministic Risk Engine
  const baseRiskPct = signal.recommendedRiskPct ?? riskConfig.riskPerTradePct;
  const kellyVolRisk = signal.quantIntel?.kelly.volAdjustedRiskPct;
  const rawRiskPct =
    config.useKellyAdaptiveRisk && typeof kellyVolRisk === 'number' && kellyVolRisk > 0
      ? Math.min(baseRiskPct, kellyVolRisk)
      : baseRiskPct;
  const spotOiCap = Math.min(
    spotOi?.leverageCapMultiplier ?? 1,
    whaleFlow?.leverageCapMultiplier ?? 1,
    crossAssetAlpha?.leverageCapMultiplier ?? 1,
  );
  const healthScale = liveStrategyHealth.kellyScaleMultiplier > 0 ? liveStrategyHealth.kellyScaleMultiplier : 1;
  const calibrationScale = liveCalibrationProfile?.adaptiveRiskMultiplier ?? 1;
  const scaledRiskPct =
    (allowTacticalFallback ? rawRiskPct * 0.75 : rawRiskPct) *
    spotOiCap *
    healthScale *
    calibrationScale;
  const effectiveRiskPct = Number(
    Math.max(0.1, Math.min(riskConfig.maxRiskPerTradePct, scaledRiskPct)).toFixed(2),
  );

  const side = signal.direction === 'SHORT' ? 'SHORT' : 'LONG';
  const tpTarget =
    signal.takeProfitLevels?.[1] ?? signal.takeProfitLevels?.[0] ?? ticker.lastPrice;
  const bucketMinute = Math.floor(nowMs / 60_000);
  const idempotencyKey = `AUTO-${ticker.symbol.replace(/[^A-Z0-9]/gi, '')}-${ticker.marketType}-${side}-${bucketMinute}`;
  const executionTier: AutoGateEvaluationResult['executionTier'] = allowTacticalFallback
    ? 'PRECISION_CONTINUITY'
    : 'CORE_9_GATE';
  const rawAutoLeverage =
    ticker.marketType === 'SPOT' ? 1 : Math.min(signal.leverage, riskConfig.maxLeverage);
  const cappedAutoLeverage =
    ticker.marketType === 'SPOT' ? 1 : Math.max(1, Math.round(rawAutoLeverage * spotOiCap));

  const orderRequest: OrderRequest = {
    symbol: ticker.symbol,
    exchange: ticker.exchange,
    marketType: ticker.marketType,
    side,
    orderType: 'MARKET',
    executionRoute: signal.executionRoutePlan?.routeMode ?? 'DIRECT',
    entryPrice: ticker.lastPrice,
    stopLoss: signal.stopLoss,
    takeProfit: tpTarget,
    leverage: cappedAutoLeverage,
    riskPctOverride: effectiveRiskPct,
    strategyName: `${allowTacticalFallback ? 'AutoPrecision' : 'AutoAlpha'} · ${signal.strategyName}`,
    idempotencyKey,
    dataStatus: ticker.dataStatus,
    tradingStatus: ticker.tradingStatus,
    tickerTimestampUtc: ticker.timestampUtc,
    requireFreshTimestamp: true,
    nowMs,
  };

  const riskCheck = evaluateOrderRisk(orderRequest, riskConfig, {
    tradingMode,
    accountEquityUsd: portfolio.totalEquityUsd,
    availableBalanceUsd: portfolio.availableBalanceUsd,
    dailyPnlPct: portfolio.dailyPnlPct,
    weeklyPnlPct: portfolio.weeklyPnlPct,
    currentDrawdownPct: portfolio.currentDrawdownPct,
    openPositions,
    recentIdempotencyKeys,
  });

  if (!riskCheck.approved) {
    for (const r of riskCheck.reasons) {
      if (!gateFailures.includes(r)) {
        gateFailures.push(r);
      }
    }
  }

  return {
    passed: gateFailures.length === 0 && riskCheck.approved,
    executionTier,
    gateFailures,
    maxSameSideCorrelation: Number(maxSameSideCorrelation.toFixed(3)),
    effectiveRiskPct,
    winProbabilityEstimate: Number(winProbabilityEstimate.toFixed(3)),
    idempotencyKey,
    orderRequest,
    riskCheck,
  };
}

export interface LiveRequoteValidationInput {
  orderRequest: OrderRequest;
  liveTicker: MarketTicker | null | undefined;
  referenceEntryPrice: number;
  minRiskReward: number;
  maxDriftPct?: number;
  maxSpreadBps?: number;
  maxQuoteAgeMs?: number;
  nowMs?: number;
}

export interface LiveRequoteValidationResult {
  ok: boolean;
  reason?: string;
  driftPct: number;
  liveRiskReward: number;
  updatedOrderRequest: OrderRequest;
}

/**
 * Verifies a freshly fetched live exchange quote right before opening an autonomous or Smart Run position.
 * Prevents stale prices, post-signal SL/TP breaches, widened spreads, and collapsed live R:R ratios.
 */
export function validateLiveRequotedAutoOrder(
  input: LiveRequoteValidationInput,
): LiveRequoteValidationResult {
  const {
    orderRequest,
    liveTicker,
    referenceEntryPrice,
    minRiskReward,
    maxDriftPct = 1.2,
    maxSpreadBps = 25,
    maxQuoteAgeMs = 15_000,
    nowMs = Date.now(),
  } = input;

  if (!liveTicker || liveTicker.dataStatus !== 'LIVE_EXCHANGE' || !Number.isFinite(liveTicker.lastPrice) || liveTicker.lastPrice <= 0) {
    return {
      ok: false,
      reason: `Không lấy được giá LIVE_EXCHANGE hợp lệ cho ${orderRequest.symbol} ngay trước khi khớp.`,
      driftPct: 0,
      liveRiskReward: 0,
      updatedOrderRequest: orderRequest,
    };
  }

  if (liveTicker.tradingStatus && liveTicker.tradingStatus !== 'TRADING') {
    return {
      ok: false,
      reason: `Cặp ${liveTicker.symbol} đang tạm ngưng giao dịch (${liveTicker.tradingStatus}).`,
      driftPct: 0,
      liveRiskReward: 0,
      updatedOrderRequest: orderRequest,
    };
  }

  if (
    typeof liveTicker.timestampUtc !== 'number' ||
    !Number.isFinite(liveTicker.timestampUtc) ||
    liveTicker.timestampUtc <= 0
  ) {
    return {
      ok: false,
      reason: `Thiếu dấu thời gian quote trực tiếp cho ${liveTicker.symbol}.`,
      driftPct: 0,
      liveRiskReward: 0,
      updatedOrderRequest: orderRequest,
    };
  }

  const quoteAgeMs = nowMs - liveTicker.timestampUtc;
  if (quoteAgeMs > maxQuoteAgeMs) {
    return {
      ok: false,
      reason: `Giá ${liveTicker.symbol} vừa bị trễ (${Math.round(quoteAgeMs / 1000)}s > ${Math.round(maxQuoteAgeMs / 1000)}s) — hủy mở lệnh để tránh khớp giá cũ.`,
      driftPct: 0,
      liveRiskReward: 0,
      updatedOrderRequest: orderRequest,
    };
  }

  if (
    liveTicker.bidPrice > 0 &&
    liveTicker.askPrice > 0 &&
    liveTicker.askPrice < liveTicker.bidPrice
  ) {
    return {
      ok: false,
      reason: `Sổ lệnh ${liveTicker.symbol} bị đảo chéo Bid/Ask — chặn vào lệnh.`,
      driftPct: 0,
      liveRiskReward: 0,
      updatedOrderRequest: orderRequest,
    };
  }

  if (Number.isFinite(liveTicker.spreadBps) && liveTicker.spreadBps > maxSpreadBps) {
    return {
      ok: false,
      reason: `Spread trực tiếp ${liveTicker.symbol} giãn ${liveTicker.spreadBps.toFixed(1)} bps (> ${maxSpreadBps} bps) — hủy mở lệnh để bảo toàn kỳ vọng.`,
      driftPct: 0,
      liveRiskReward: 0,
      updatedOrderRequest: orderRequest,
    };
  }

  const livePrice = liveTicker.lastPrice;
  const driftPct =
    referenceEntryPrice > 0
      ? roundDecimal((Math.abs(livePrice - referenceEntryPrice) / referenceEntryPrice) * 100, 3)
      : 0;

  if (driftPct > maxDriftPct) {
    return {
      ok: false,
      reason: `Giá ${liveTicker.symbol} vừa dịch chuyển ${driftPct.toFixed(2)}% so với giá quét tín hiệu (vượt trần ${maxDriftPct}%) — hủy mở lệnh đuổi giá.`,
      driftPct,
      liveRiskReward: 0,
      updatedOrderRequest: orderRequest,
    };
  }

  const filter = inferContractFilter(livePrice, orderRequest.marketType);
  const roundedSl = roundToTick(orderRequest.stopLoss, filter.tickSize) || orderRequest.stopLoss;
  const roundedTp = roundToTick(orderRequest.takeProfit, filter.tickSize) || orderRequest.takeProfit;

  if (orderRequest.side === 'LONG') {
    if (livePrice <= roundedSl) {
      return {
        ok: false,
        reason: `Giá trực tiếp ${liveTicker.symbol} ($${livePrice}) đã chạm/thủng Stop Loss ($${roundedSl}) trước khi khớp.`,
        driftPct,
        liveRiskReward: 0,
        updatedOrderRequest: orderRequest,
      };
    }
    if (livePrice >= roundedTp) {
      return {
        ok: false,
        reason: `Giá trực tiếp ${liveTicker.symbol} ($${livePrice}) đã chạy vượt qua Take Profit ($${roundedTp}) — lỡ điểm vào.`,
        driftPct,
        liveRiskReward: 0,
        updatedOrderRequest: orderRequest,
      };
    }
  } else {
    if (livePrice >= roundedSl) {
      return {
        ok: false,
        reason: `Giá trực tiếp ${liveTicker.symbol} ($${livePrice}) đã vượt lên trên Stop Loss SHORT ($${roundedSl}) trước khi khớp.`,
        driftPct,
        liveRiskReward: 0,
        updatedOrderRequest: orderRequest,
      };
    }
    if (livePrice <= roundedTp) {
      return {
        ok: false,
        reason: `Giá trực tiếp ${liveTicker.symbol} ($${livePrice}) đã giảm vượt Take Profit SHORT ($${roundedTp}) — lỡ điểm vào.`,
        driftPct,
        liveRiskReward: 0,
        updatedOrderRequest: orderRequest,
      };
    }
  }

  const riskDist = Math.abs(livePrice - roundedSl);
  const rewardDist = Math.abs(roundedTp - livePrice);
  const liveRiskReward = riskDist > 0 ? roundDecimal(rewardDist / riskDist, 2) : 0;
  if (liveRiskReward < minRiskReward) {
    return {
      ok: false,
      reason: `Tại giá trực tiếp $${livePrice}, R:R chỉ còn ${liveRiskReward.toFixed(2)}x (< ${minRiskReward.toFixed(2)}x) — hủy vào lệnh.`,
      driftPct,
      liveRiskReward,
      updatedOrderRequest: orderRequest,
    };
  }

  const updatedOrderRequest: OrderRequest = {
    ...orderRequest,
    exchange: liveTicker.exchange,
    entryPrice: livePrice,
    stopLoss: roundedSl,
    takeProfit: roundedTp,
    leverage: orderRequest.marketType === 'SPOT' ? 1 : orderRequest.leverage,
    dataStatus: liveTicker.dataStatus,
    tradingStatus: liveTicker.tradingStatus,
    tickerTimestampUtc: liveTicker.timestampUtc,
    requireFreshTimestamp: true,
    nowMs,
  };

  return {
    ok: true,
    driftPct,
    liveRiskReward,
    updatedOrderRequest,
  };
}
