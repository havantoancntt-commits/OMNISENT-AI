export type MarketType = 'SPOT' | 'FUTURES' | 'PERPETUAL' | 'MARGIN';
export type OrderSide = 'LONG' | 'SHORT';
export type OrderType = 'MARKET' | 'LIMIT' | 'STOP';
export type TradingMode =
  | 'ANALYSIS_ONLY'
  | 'PAPER'
  | 'SEMI_AUTO'
  | 'FULL_AUTO'
  | 'EMERGENCY_STOP';

export type DataSourceStatus = 'LIVE_EXCHANGE' | 'UNAVAILABLE' | 'STALE' | 'UNKNOWN';
export type StandardizedFeedHealthState = 'LIVE' | 'AGING' | 'STALE' | 'OFFLINE' | 'ERROR';

export type MarketRegime =
  | 'STRONG_BULL'
  | 'BULL'
  | 'WEAK_BULL'
  | 'SIDEWAYS'
  | 'HIGH_VOLATILITY'
  | 'LOW_VOLATILITY'
  | 'BEAR'
  | 'STRONG_BEAR'
  | 'PANIC_MARKET'
  | 'TREND_REVERSAL'
  | 'BREAKOUT'
  | 'FAKE_BREAKOUT'
  | 'LIQUIDITY_CRISIS'
  | 'UNKNOWN_REGIME';

export type AgentStatus =
  | 'ONLINE'
  | 'OFFLINE'
  | 'BUSY'
  | 'ERROR'
  | 'DEGRADED'
  | 'WAITING'
  | 'DISABLED';

export type AgentCategory =
  | 'ORCHESTRATION'
  | 'DATA'
  | 'ANALYSIS'
  | 'STRATEGY'
  | 'RISK'
  | 'EXECUTION'
  | 'SECURITY';

export type AgentId =
  | 'MASTER_ORCHESTRATOR'
  | 'MARKET_DATA'
  | 'DATA_INTEGRITY'
  | 'MARKET_REGIME'
  | 'TECHNICAL_ANALYSIS'
  | 'ORDER_BOOK_LIQUIDITY'
  | 'QUANT_AI'
  | 'FUNDAMENTAL_RESEARCH'
  | 'ON_CHAIN_INTELLIGENCE'
  | 'NEWS_SENTIMENT'
  | 'STRATEGY_GENERATION'
  | 'STRATEGY_VALIDATION'
  | 'RISK_MANAGEMENT'
  | 'EXECUTION_AGENT'
  | 'PORTFOLIO_MANAGEMENT'
  | 'POSITION_MONITORING'
  | 'EXIT_STRATEGY'
  | 'AI_PERFORMANCE'
  | 'CYBERSECURITY';

export interface AgentState {
  id: AgentId;
  name: string;
  category: AgentCategory;
  status: AgentStatus;
  currentTask: string;
  dataSource: string;
  lastActivityUtc: string;
  latencyMs: number;
  healthPct: number;
  errorCount: number;
  evalCount: number;
  lastOutput: string;
  version: string;
  enabled: boolean;
}

export interface AgentLogEntry {
  id: string;
  agentId: AgentId;
  level: 'INFO' | 'WARN' | 'ERROR' | 'CRITICAL';
  message: string;
  timestampUtc: string;
}

export interface Candle {
  timestamp: number; // UTC ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
  totalUsd: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  exchange: string;
  timestampUtc: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  spreadBps: number;
  imbalanceRatio: number; // -1 (ask heavy) to +1 (bid heavy)
  dataStatus: DataSourceStatus;
}

export interface MarketTicker {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  exchange: string;
  marketType: MarketType;
  lastPrice: number;
  bidPrice: number;
  askPrice: number;
  change24hPct: number;
  high24h: number;
  low24h: number;
  volume24hUsd: number;
  openInterestUsd: number | null;
  fundingRatePct: number | null;
  spreadBps: number;
  volatility24hPct: number;
  rsi14: number | null;
  regime: MarketRegime;
  liquidityScore: number; // 0 - 100
  dataStatus: DataSourceStatus;
  sourceLabel: string;
  timestampUtc: number;
  latencyMs: number;
  tickSize: number;
  lotSize: number;
  minOrderUsd: number;
  maxLeverage: number;
  tradingStatus: 'TRADING' | 'HALTED' | 'DELISTING_RISK';
}

export interface TechnicalIndicators {
  ema9: number;
  ema21: number;
  ema50: number;
  ema200: number;
  sma20: number;
  rsi14: number;
  macd: {
    line: number;
    signal: number;
    histogram: number;
  };
  atr14: number;
  bollinger: {
    upper: number;
    middle: number;
    lower: number;
    bandwidthPct: number;
  };
  vwap: number;
  adx14: number;
  supertrend: {
    direction: 'BULLISH' | 'BEARISH';
    value: number;
  };
  support: number;
  resistance: number;
}

export interface DataIntegrityReport {
  symbol: string;
  exchange: string;
  valid: boolean;
  status: DataSourceStatus;
  freshnessMs: number;
  anomalies: string[];
  checkedAtUtc: string;
}

export interface RiskConfig {
  riskPerTradePct: number;
  maxRiskPerTradePct: number;
  dailyLossLimitPct: number;
  weeklyLossLimitPct: number;
  maxDrawdownPct: number;
  defaultLeverage: number;
  maxLeverage: number;
  maxOpenPositions: number;
  minRiskReward: number;
  allowMartingale: false; // Strictly locked false per policy
  requireStopLoss: boolean;
  maxSingleAssetExposurePct: number;
}

export interface OrderRequest {
  symbol: string;
  exchange: string;
  marketType: MarketType;
  side: OrderSide;
  orderType: OrderType;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  leverage: number;
  quantity?: number;
  riskPctOverride?: number;
  strategyName?: string;
  idempotencyKey: string;
  dataStatus: DataSourceStatus;
  tradingStatus?: 'TRADING' | 'HALTED' | 'DELISTING_RISK';
  tickerTimestampUtc?: number;
  requireFreshTimestamp?: boolean;
  nowMs?: number;
  executionRoute?: SmartOrderRouteMode;
}

export interface RiskContext {
  tradingMode: TradingMode;
  accountEquityUsd: number;
  availableBalanceUsd: number;
  dailyPnlPct: number;
  weeklyPnlPct: number;
  currentDrawdownPct: number;
  openPositions: Position[];
  recentIdempotencyKeys: string[];
}

export type RiskDecision =
  | 'APPROVE'
  | 'REJECT'
  | 'REDUCE_POSITION'
  | 'PAUSE'
  | 'LOCK_SYSTEM';

export interface RiskCheckResult {
  decision: RiskDecision;
  approved: boolean;
  reasons: string[];
  warnings: string[];
  recommendedQuantity: number;
  notionalValueUsd: number;
  requiredMarginUsd: number;
  estimatedRiskUsd: number;
  estimatedRiskPct: number;
  riskRewardRatio: number;
  estimatedFeesUsd: number;
  estimatedSlippageUsd: number;
  liquidationPriceEst: number | null;
  liquidationIsEstimate?: boolean;
  liquidationMethod?: string;
  liquidationDisclaimer?: string;
  checkedAtUtc: string;
}

export interface Position {
  id: string;
  symbol: string;
  exchange: string;
  marketType: MarketType;
  side: OrderSide;
  quantity: number;
  entryPrice: number;
  markPrice: number;
  stopLoss: number;
  initialStopLoss?: number;
  takeProfit: number;
  leverage: number;
  marginUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  liquidationPrice: number | null;
  liquidationIsEstimate?: boolean;
  liquidationMarginMode?: 'ISOLATED' | 'CROSS';
  liquidationDisclaimer?: string;
  fundingPaidUsd: number;
  strategyName: string;
  mode: 'PAPER' | 'LIVE';
  openedAtUtc: string;
}

export interface ClosePositionReceipt {
  positionId: string;
  symbol: string;
  exchange: string;
  marketType: MarketType;
  side: OrderSide;
  leverage: number;
  quantity: number;
  entryPrice: number;
  closePrice: number;
  grossPnlUsd: number;
  closeFeeUsd: number;
  realizedNetUsd: number;
  rMultiple: number;
  closeReason: 'MANUAL_CLOSE' | 'STOP_LOSS' | 'TAKE_PROFIT' | 'TRAILING_PROFIT';
  closedAtUtc: string;
}

export interface ClosePositionResponse {
  ok: boolean;
  alreadyClosed?: boolean;
  closedNetPnlUsd?: number;
  receipt?: ClosePositionReceipt;
  error?: string;
}

export interface OrderRecord {
  id: string;
  idempotencyKey: string;
  symbol: string;
  exchange: string;
  marketType: MarketType;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  price: number;
  stopLoss: number;
  takeProfit: number;
  leverage: number;
  feesUsd: number;
  slippageUsd: number;
  status: 'FILLED' | 'REJECTED' | 'CANCELLED' | 'OPEN';
  lifecycleState?: string;
  mode: 'PAPER' | 'LIVE';
  strategyName: string;
  riskDecision: RiskDecision;
  createdAtUtc: string;
  executionRoute?: SmartOrderRouteMode;
  executionSummary?: SmartExecutionRoutePlan;
}

export interface PortfolioSummary {
  mode: TradingMode;
  initialEquityUsd: number;
  totalEquityUsd: number;
  availableBalanceUsd: number;
  usedMarginUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalFeesUsd: number;
  dailyPnlPct: number;
  weeklyPnlPct: number;
  dailyBaselineEquityUsd?: number;
  dailyBaselineDateUtc?: string;
  weeklyBaselineEquityUsd?: number;
  weeklyBaselineIsoWeek?: string;
  peakEquityUsd: number;
  currentDrawdownPct: number;
  winCount: number;
  lossCount: number;
  totalClosedTrades: number;
  winRatePct: number | null; // null if 0 closed trades (never fake win rate)
}

export type SignalState =
  | 'DETECTED'
  | 'ANALYZING'
  | 'VALIDATING'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXECUTING'
  | 'OPEN'
  | 'PARTIALLY_FILLED'
  | 'CLOSED'
  | 'EXPIRED'
  | 'FAILED';

export type DebatePhase = 'PROPOSE' | 'CHALLENGE' | 'REBUTTAL' | 'VETO' | 'VERDICT';

export interface DebateTurn {
  step: number;
  phase: DebatePhase;
  speakerId: AgentId;
  speakerName: string;
  speakerRole: string;
  targetId: AgentId;
  targetName: string;
  stance: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'VETO';
  confidenceDelta: number;
  argument: string;
  evidenceMetric: string;
}

export interface AgentVote {
  agentId: AgentId;
  agentName: string;
  stance: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'VETO';
  score: number; // 0 - 100
  rationale: string;
}

export interface TradingSignal {
  id: string;
  symbol: string;
  exchange: string;
  marketType: MarketType;
  direction: OrderSide | 'NO_TRADE';
  entryRange: [number, number];
  stopLoss: number;
  takeProfitLevels: number[];
  positionSizeQty: number;
  leverage: number;
  riskUsd: number;
  rewardUsd: number;
  riskReward: number;
  timeHorizon: string;
  marketRegime: MarketRegime;
  technicalScore: number;
  quantScore: number;
  liquidityScore: number;
  fundamentalScore: number;
  sentimentScore: number;
  dataQualityScore: number;
  riskScore: number;
  confidenceScore: number; // Uncalibrated composite score unless empirically validated
  calibratedProbabilityNote: string;
  strategyName: string;
  reasoningSummary: string;
  conflictsDetected: string[];
  agentVotes: AgentVote[];
  debateRounds?: DebateTurn[];
  precisionTier?: 'HIGH_CONVICTION' | 'MODERATE' | 'REJECTED_PRESERVE_CAPITAL';
  dataSource: DataSourceStatus;
  timestampUtc: string;
  expiresAtUtc: string;
  state: SignalState;
  riskCheck: RiskCheckResult;
  quantAlpha?: AdaptiveConfluenceSummary;
  quantIntel?: QuantIntelligenceSnapshot;
  councilMeta?: CouncilMetaLearningSnapshot;
  htfAlignment?: HtfAlignment;
  expectedValueR?: number;
  recommendedRiskPct?: number;
  bestEmpiricalStrategyId?: BacktestStrategyId;
  bestEmpiricalStrategyLabel?: string;
  strategyHealthStatus?: StrategySurvivalStatus;
  empiricalProfitFactor?: number | null;
  empiricalExpectancyUsd?: number | null;
  analogMemorySummary?: RegimeAnalogSummary;
  executionRoutePlan?: SmartExecutionRoutePlan;
  provenance?: {
    source: string;
    exchange: string;
    marketType: MarketType;
    symbol: string;
    price: number;
    quoteTimestampUtc: number;
    dataStatus: DataSourceStatus;
    qualityStatus: 'VERIFIED' | 'DEGRADED' | 'INVALID';
  };
  uncertaintyNote?: string;
  invalidationConditions?: string[];
  isProbabilisticConfidenceCalibrated?: boolean;
}

export type HtfAlignment = 'ALIGNED_BULL' | 'ALIGNED_BEAR' | 'NEUTRAL' | 'COUNTER_TREND';

export interface SmartOpportunityCandidate {
  rank: number;
  symbol: string;
  exchange: string;
  marketType: MarketType;
  lastPrice: number;
  change24hPct: number;
  direction: OrderSide | 'NO_TRADE';
  state: SignalState;
  confidenceScore: number;
  confluenceScore: number;
  htfAlignment: HtfAlignment;
  riskReward: number;
  expectedValueR: number;
  opportunityScore: number;
  reasoningSummary: string;
}

export interface AdaptiveConfluenceFactor {
  id: 'TREND' | 'VALUE_ZONE' | 'MOMENTUM' | 'VOLUME' | 'VOLATILITY_GATE';
  label: string;
  score: number;
  maxScore: number;
  passed: boolean;
  detail: string;
}

export type AlphaRegimeSleeve =
  | 'TREND_PULLBACK'
  | 'SQUEEZE_BREAKOUT'
  | 'SWEEP_REVERSION'
  | 'ENSEMBLE_CONSENSUS'
  | 'STANDBY';

export interface CausalAlphaTelemetry {
  hurstExponent: number;
  hurstRegime: HurstRegimeClass;
  efficiencyRatio: number;
  squeezeState: SqueezeState;
  squeezeCompressionRatio: number;
  divergenceSignal: 'BULLISH_DIV' | 'BEARISH_DIV' | 'NONE';
  sweepSignal: 'LOW_SWEEP_RECLAIM' | 'HIGH_SWEEP_RECLAIM' | 'NONE';
  fvgSignal: 'BULLISH_FVG' | 'BEARISH_FVG' | 'NONE';
  signedVolumeDeltaPct: number;
  smartAbsorption: 'BULL_ABSORPTION' | 'BEAR_ABSORPTION' | 'NONE';
  kalmanSignal: KalmanTrendSignal;
  cusumBreak: CusumBreakSignal;
  gkVolRegime: GarmanKlassVolRegime;
  activeSleeve: AlphaRegimeSleeve;
  bayesianWinProbPct: number;
  fundingCrowdFuel?: 'SHORT_SQUEEZE_FUEL' | 'LONG_SQUEEZE_RISK' | 'NEUTRAL';
  basisConfirmation?: 'SPOT_LEAD_BULL' | 'SPOT_LEAD_BEAR' | 'NEUTRAL';
}

export interface AdaptiveConfluenceSummary {
  strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA';
  strategyName: string;
  regimeMode: 'TREND_PULLBACK' | 'MEAN_REVERSION' | 'STANDBY';
  activeSleeve?: AlphaRegimeSleeve;
  direction: OrderSide | 'NO_TRADE';
  confluenceScore: number; // 0 - 100
  bullScore: number;
  bearScore: number;
  passedFactors: number;
  totalFactors: number;
  shockVeto: boolean;
  stopAtrMult: number;
  tpAtrMult: number;
  breakevenTriggerR: number;
  htfAlignment?: HtfAlignment;
  expectedValueR?: number;
  recommendedRiskPct?: number;
  factors: AdaptiveConfluenceFactor[];
  alphaTelemetry?: CausalAlphaTelemetry;
}

export type BacktestStrategyId =
  | 'ADAPTIVE_CONFLUENCE_ALPHA'
  | 'KALMAN_CUSUM_MOMENTUM'
  | 'QUANT_LIQUIDITY_REVERSION'
  | 'INSTITUTIONAL_ALPHA_ENSEMBLE';

export interface BacktestConfig {
  symbol: string;
  timeframe: string;
  strategyId: BacktestStrategyId;
  marketType: MarketType;
  initialCapitalUsd: number;
  riskPerTradePct: number;
  leverage: number;
  feeRateBps: number;
  slippageBps: number;
  fundingRatePer8hPct: number;
  stopLossAtrMult: number;
  takeProfitAtrMult: number;
  monteCarloRuns: number;
  useTrailingProfitLock?: boolean;
}

export interface BacktestTrade {
  id: number;
  side: OrderSide;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnlUsd: number;
  feesUsd: number;
  fundingUsd: number;
  netPnlUsd: number;
  returnPct: number;
  exitReason: 'TAKE_PROFIT' | 'STOP_LOSS' | 'BREAKEVEN_TRAIL' | 'SIGNAL_EXIT' | 'END_OF_SERIES';
}

export interface EquityPoint {
  timestamp: number;
  equityUsd: number;
  drawdownPct: number;
}

export interface BacktestResult {
  config: BacktestConfig;
  dataSourceLabel: string;
  candleCount: number;
  totalTrades: number;
  winRatePct: number;
  profitFactor: number;
  expectancyUsd: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdownPct: number;
  totalReturnPct: number;
  netProfitUsd: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  averageWinUsd: number;
  averageLossUsd: number;
  maxConsecutiveLosses: number;
  totalFeesUsd: number;
  totalFundingUsd: number;
  monteCarlo: {
    runs: number;
    p5FinalEquityUsd: number;
    p50FinalEquityUsd: number;
    p95FinalEquityUsd: number;
    p95MaxDrawdownPct: number;
  };
  equityCurve: EquityPoint[];
  trades: BacktestTrade[];
  disclaimer: string;
}

export interface StrategyBenchmarkEntry {
  rank: number;
  strategyId: BacktestStrategyId;
  strategyLabel: string;
  compositeScore: number;
  isHighestWinRate: boolean;
  survivalStatus?: 'ELITE' | 'VIABLE' | 'PRUNED_LOSING';
  pruneReason?: string | null;
  expectancyR?: number;
  calmarRatio?: number;
  result: BacktestResult;
}

export interface StrategyBenchmarkResult {
  symbol: string;
  timeframe: string;
  marketType: MarketType;
  dataSourceLabel: string;
  candleCount: number;
  bestWinRateStrategyId: BacktestStrategyId;
  bestCompositeStrategyId: BacktestStrategyId;
  viableCount?: number;
  prunedCount?: number;
  allLosingRegime?: boolean;
  entries: StrategyBenchmarkEntry[];
}

export interface OptimizationCandidateSummary {
  strategyId: BacktestStrategyId;
  strategyLabel: string;
  stopLossAtrMult: number;
  takeProfitAtrMult: number;
  useTrailingProfitLock: boolean;
  inSampleWinRatePct: number;
  inSampleProfitFactor: number;
  inSampleNetProfitUsd: number;
  outOfSampleWinRatePct: number;
  outOfSampleProfitFactor: number;
  outOfSampleExpectancyUsd: number;
  outOfSampleNetProfitUsd: number;
  outOfSampleMaxDdPct: number;
  outOfSampleTrades: number;
  walkForwardScore: number;
  oosSurvivalStatus?: 'ELITE_OOS' | 'VIABLE_OOS' | 'PRUNED_LOSING_OOS';
  oosCalmarRatio?: number;
}

export interface BacktestOptimizationResult {
  symbol: string;
  timeframe: string;
  marketType: MarketType;
  dataSourceLabel: string;
  candleCount: number;
  inSampleBars: number;
  outOfSampleBars: number;
  bestStrategyId: BacktestStrategyId;
  bestStrategyLabel: string;
  bestStopLossAtrMult: number;
  bestTakeProfitAtrMult: number;
  bestUseTrailingProfitLock: boolean;
  inSampleResult: BacktestResult;
  outOfSampleResult: BacktestResult;
  fullHistoryResult: BacktestResult;
  candidatesEvaluated: number;
  viableCandidatesCount?: number;
  allOosLosingWarning?: boolean;
  topCandidates: OptimizationCandidateSummary[];
}

export type ExchangeEnvironment = 'MAINNET' | 'TESTNET';

export type ExchangeAuthScheme =
  | 'HMAC_SHA256'
  | 'HMAC_SHA256_PASSPHRASE'
  | 'HMAC_SHA512'
  | 'ECDSA_OR_HMAC'
  | 'CLIENT_SIGNATURE';

export type ExchangeVerificationStatus =
  | 'NOT_CONFIGURED'
  | 'VERIFIED_LIVE'
  | 'VERIFIED_TESTNET'
  | 'VAULT_STORED_UNVERIFIED'
  | 'AUTH_FAILED';

export interface ExchangeInfo {
  id: string;
  name: string;
  connectionStatus: 'CONNECTED' | 'PUBLIC_ONLY' | 'DISCONNECTED' | 'ERROR';
  apiStatus: 'OPERATIONAL' | 'DEGRADED' | 'UNREACHABLE';
  supportedMarkets: MarketType[];
  wsStatus: 'CONNECTED' | 'RECONNECTING' | 'FALLBACK_POLLING' | 'OFFLINE';
  apiLatencyMs: number;
  lastSyncUtc: string;
  dataHealth: 'HEALTHY' | 'DEGRADED' | 'UNKNOWN';
  hasApiKeyConfigured: boolean;
  maskedApiKey: string | null;
  environment: ExchangeEnvironment;
  verificationStatus: ExchangeVerificationStatus;
  lastVerifiedUtc: string | null;
  verificationNote: string | null;
  accountEquitySummaryUsd: number | null;
  permissions: {
    read: boolean;
    spotTrade: boolean;
    futuresTrade: boolean;
    withdrawalBlocked: boolean; // Always true by cybersecurity invariant
  };
  makerFeeBps: number;
  takerFeeBps: number;
}

export interface AuditLogEntry {
  id: string;
  category: 'ORDER' | 'RISK' | 'AGENT' | 'SECURITY' | 'SYSTEM' | 'EMERGENCY';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  actor: string;
  action: string;
  details: string;
  timestampUtc: string;
  prevHash?: string | null;
  recordHash?: string | null;
}

export type PnlTimeWindow = '15m' | '1h' | '6h' | '24h' | 'ALL';

export interface PnlHistoryPoint {
  timestampMs: number;
  timestampUtc: string;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  netPnlUsd: number;
  totalEquityUsd: number;
  openPositionsCount: number;
  eventTag?: string;
}

export type ScannerSetupArchetype =
  | 'MOMENTUM_BREAKOUT'
  | 'TREND_CONTINUATION'
  | 'OVERSOLD_REBOUND'
  | 'SHORT_SQUEEZE'
  | 'FUNDING_EDGE';

export type ScannerAssetUniverse = 'CRYPTO' | 'ALL';

export type ScannerStrategyFocus =
  | 'ALL'
  | 'HIGH_PROFIT_ALPHA'
  | 'MOMENTUM_BREAKOUT'
  | 'MEAN_REVERSION'
  | 'FUNDING_SQUEEZE';

export interface MarketBreadthStats {
  totalScannedPairs: number;
  uniqueSymbolsCount: number;
  exchangesCovered: string[];
  advancersCount: number;
  declinersCount: number;
  breadthBullPct: number;
  totalVolume24hUsd: number;
  medianVolatilityPct: number;
  highLiquidityCount: number;
}

export type SignalQualityTier =
  | 'INSTITUTIONAL_A_PLUS'
  | 'VALIDATED_A'
  | 'WATCHLIST_B'
  | 'REJECTED';

export interface FullMarketOpportunity {
  rank: number;
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  exchange: string;
  exchangeId: string;
  marketType: MarketType;
  lastPrice: number;
  bidPrice: number;
  askPrice: number;
  change24hPct: number;
  volume24hUsd: number;
  spreadBps: number;
  volatility24hPct: number;
  rangePositionPct: number;
  fundingRatePct: number | null;
  openInterestUsd: number | null;
  maxLeverage: number;
  archetype: ScannerSetupArchetype;
  preScreenScore: number;
  liquidityScore: number;
  deepVerified: boolean;
  direction: OrderSide | 'NO_TRADE';
  signalState: SignalState | 'PRE_SCREEN';
  qualityTier?: SignalQualityTier;
  timeHorizon?: string;
  stopHuntRiskScore?: number | null;
  winProbabilityPct?: number | null;
  confluenceScore: number;
  htfAlignment: HtfAlignment;
  expectedValueR: number;
  riskReward: number;
  recommendedRiskPct: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  backtestWinRatePct: number | null;
  backtestProfitFactor: number | null;
  backtestReturnPct: number | null;
  backtestTradesCount: number;
  backtestExpectancyUsd?: number | null;
  backtestSurvivalStatus?: 'ELITE' | 'VIABLE' | 'PRUNED_LOSING';
  strategyHealthStatus?: StrategySurvivalStatus;
  winningStrategyId?: BacktestStrategyId;
  winningStrategyLabel?: string;
  divergenceSignal?: 'BULLISH_DIV' | 'BEARISH_DIV' | 'NONE';
  sweepSignal?: 'LOW_SWEEP_RECLAIM' | 'HIGH_SWEEP_RECLAIM' | 'NONE';
  squeezeState?: SqueezeState;
  hurstExponent?: number;
  spotOiRegime?: SpotOiRegime;
  spotOiAuthenticityScore?: number | null;
  spotVsPerpLeadPct?: number | null;
  oiChangePct?: number | null;
  whaleFlowPhase?: WhaleFlowPhase;
  smartMoneyScore?: number | null;
  manipulationRiskScore?: number | null;
  whaleNetFlowUsd?: number | null;
  takerBuyPct?: number | null;
  compositeAlphaScore: number;
  reasoningSummary: string;
}

export interface FullMarketScanResponse {
  scanMode: 'FAST' | 'DEEP';
  filters: {
    marketType: MarketType | 'ALL';
    exchange: string;
    minVolumeUsd: number;
    strategyFocus: ScannerStrategyFocus;
    direction: OrderSide | 'ALL';
    assetUniverse?: ScannerAssetUniverse;
    onlyApproved?: boolean;
  };
  breadth: MarketBreadthStats;
  stage1CandidatesCount: number;
  deepEvaluatedCount: number;
  approvedCount: number;
  durationMs: number;
  scannedAtUtc: string;
  opportunities: FullMarketOpportunity[];
  marketFlow?: MarketWideCapitalFlowSnapshot;
}

export type HurstRegimeClass =
  | 'TRENDING_PERSISTENT'
  | 'MEAN_REVERTING'
  | 'RANDOM_WALK_NOISE';

export interface HurstRegimeResult {
  hurstExponent: number; // 0.15 - 0.90
  efficiencyRatio: number; // Kaufman ER 0 - 1
  regimeClass: HurstRegimeClass;
  sampleBars: number;
}

export type SqueezeState = 'ACTIVE_SQUEEZE' | 'SQUEEZE_FIRING' | 'NORMAL';
export type OrderFlowBias =
  | 'BULLISH_ABSORPTION'
  | 'BEARISH_DISTRIBUTION'
  | 'ALIGNED_BULL'
  | 'ALIGNED_BEAR'
  | 'NEUTRAL';

export interface MicrostructureIntel {
  squeezeState: SqueezeState;
  squeezeCompressionRatio: number; // BB width / Keltner width (<1 means squeeze)
  vwapPrice: number;
  vwapZScore: number;
  signedVolumeDeltaPct: number; // -100 to +100
  orderBookImbalancePct: number; // -100 to +100
  orderFlowBias: OrderFlowBias;
  fvgSignal: 'BULLISH_FVG' | 'BEARISH_FVG' | 'NONE';
  liquiditySweep: 'LOW_SWEEP_RECLAIM' | 'HIGH_SWEEP_RECLAIM' | 'NONE';
}

export interface KellyAllocationResult {
  winProbabilityUsed: number; // 0 - 1
  payoffRatio: number; // R:R
  fullKellyPct: number;
  quarterKellyPct: number;
  volAdjustedRiskPct: number; // clamped <= maxRiskPerTradePct
  recommendedMarginUsd: number;
  positiveEdge: boolean;
}

export type LiquidationClusterSide = 'LONG_LIQ' | 'SHORT_LIQ';

export type LiquidationClusterSource = 'LEVERAGE_BAND' | 'SWING_POOL' | 'OB_WALL';

export interface LiquidationClusterZone {
  id: string;
  side: LiquidationClusterSide;
  leverageTier: '100X' | '50X' | '25X' | '10X' | 'SWING' | 'WALL';
  source: LiquidationClusterSource;
  priceLevel: number;
  bandLow: number;
  bandHigh: number;
  distancePct: number;
  estimatedUsdM: number;
  intensityScore: number; // 0 - 100
}

export interface LiquidationRadarSnapshot {
  markPrice: number;
  atr14: number;
  fundingRatePct: number | null;
  openInterestUsdM: number;
  fundingCrowdBias: 'CROWDED_LONGS' | 'CROWDED_SHORTS' | 'BALANCED';
  dominantSweepDirection: 'DOWNSIDE_LONG_SWEEP' | 'UPSIDE_SHORT_SWEEP' | 'TWO_SIDED';
  stopHuntRiskScore: number; // 0 - 100
  nearestLongLiqPrice: number | null;
  nearestShortLiqPrice: number | null;
  strongestLongWallPrice: number | null;
  strongestShortWallPrice: number | null;
  recommendedLongSl: number;
  recommendedLongTp: number;
  recommendedShortSl: number;
  recommendedShortTp: number;
  longSafetyBufferPct: number;
  shortSafetyBufferPct: number;
  longClusterAdjustmentApplied: boolean;
  shortClusterAdjustmentApplied: boolean;
  clusters: LiquidationClusterZone[];
}

export type KalmanTrendSignal =
  | 'IMPULSE_UP'
  | 'IMPULSE_DOWN'
  | 'MEAN_REVERTING_EXTREME'
  | 'EQUILIBRIUM';

export interface KalmanFilterResult {
  filteredPrice: number;
  velocityPctPerBar: number; // % drift per bar
  innovationZScore: number; // -5 to +5
  trendStrengthSigma: number; // |velocity| / std_v
  regimeSignal: KalmanTrendSignal;
}

export type GarmanKlassVolRegime =
  | 'COMPRESSION'
  | 'NORMAL'
  | 'EXPANSION'
  | 'EXTREME_SHOCK';

export interface GarmanKlassVolResult {
  shortVolPct: number; // 10-bar RMS range-based vol per bar (%)
  baselineVolPct: number; // 40-bar baseline vol per bar (%)
  annualizedVolPct: number; // annualized % assuming 1H scale
  expansionRatio: number; // shortVol / baselineVol
  volRegime: GarmanKlassVolRegime;
}

export type VpinToxicityRegime = 'CLEAN_FLOW' | 'ELEVATED' | 'TOXIC_FLOW';

export interface VpinMicroPriceResult {
  vpinScore: number; // 0 - 1
  toxicityRegime: VpinToxicityRegime;
  bucketCount: number;
  microPrice: number;
  microPriceSkewBps: number; // microPrice vs midPrice in bps
  bookDepthSlopeRatio: number; // top-3 bid notional / ask notional
}

export type CusumBreakSignal = 'BULLISH_BREAK' | 'BEARISH_BREAK' | 'NONE';

export interface CusumBreakoutResult {
  breakSignal: CusumBreakSignal;
  posCusum: number;
  negCusum: number;
  thresholdSigma: number;
  barsSinceBreak: number | null;
}

export interface QuantAlgorithmsV2Snapshot {
  kalman: KalmanFilterResult;
  garmanKlass: GarmanKlassVolResult;
  vpinMicro: VpinMicroPriceResult;
  cusum: CusumBreakoutResult;
  institutionalSignalBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  adverseSelectionRisk: 'LOW' | 'MODERATE' | 'HIGH';
  edgeDeltaScore: number; // -12 to +14
}

export interface ConformalCalibrationResult {
  calibratedWinProbPct: number;
  lowerBoundPct: number;
  upperBoundPct: number;
  uncertaintyWidthPct: number;
  conformalLeverageScale: number; // 0.45 - 1.15
  sampleSize: number;
  calibrationStatus: 'CONVERGED' | 'EXPANDING_BAND' | 'COLD_START';
}

export interface CrossExchangeVenueQuote {
  exchange: string;
  marketType: MarketType;
  symbol: string;
  lastPrice: number;
  spreadBps: number;
  diffFromMedianBps: number;
  fundingRatePct: number | null;
  latencyMs: number;
}

export interface CrossExchangeBasisRadar {
  baseAsset: string;
  venueCount: number;
  leadVenue: string;
  leadMarketType: MarketType;
  leadPrice: number;
  medianPrice: number;
  leadLagSpreadBps: number;
  spotPerpBasisBps: number | null;
  annualizedBasisPct: number | null;
  fundingBiasPct: number | null;
  singleVenueOutlier: boolean;
  venues: CrossExchangeVenueQuote[];
}

export type SmartOrderRouteMode = 'DIRECT' | 'SMART_SLICED';

export interface SmartExecutionSlice {
  sliceIndex: number;
  qtyPct: number;
  targetPrice: number;
  delayMs: number;
  orderType: 'LIMIT' | 'MARKET';
}

export interface SmartExecutionRoutePlan {
  routeMode: SmartOrderRouteMode;
  microPrice: number;
  midPrice: number;
  vpinScore: number;
  vpinGuardState: 'PASS' | 'THROTTLED' | 'PAUSED_TOXIC';
  sliceCount: number;
  estimatedSavingsBps: number;
  expectedSlippageBps: number;
  slices: SmartExecutionSlice[];
  reason: string;
}

export interface AgentMetaWeightEntry {
  agentId: AgentId;
  agentName: string;
  baseWeight: number;
  multiplier: number;
  effectiveWeight: number;
  regimeAlignment: 'BOOSTED' | 'NEUTRAL' | 'DAMPED';
}

export interface CouncilMetaLearningSnapshot {
  regimeContext: string;
  baselineConfidence: number;
  calibratedConfidence: number;
  shadowDeltaPct: number;
  closedTradesEvaluated: number;
  realizedWinRatePct: number | null;
  adaptationStatus: 'ADAPTIVE_LIVE' | 'REGIME_PRIOR' | 'COLD_START';
  effectiveWeights: AgentMetaWeightEntry[];
}

export interface PortfolioTailRiskSnapshot {
  var95Usd: number;
  var99Usd: number;
  cvar99Usd: number;
  cvar99PctEquity: number;
  drawdownBreachProbPct: number;
  horizonHours: number;
  simulations: number;
  dominantRiskDriver: string | null;
  stressVerdict: 'NOMINAL' | 'ELEVATED' | 'TAIL_ALERT';
  computedAtUtc: string;
}

export interface DerivativeOiPoint {
  timestamp: number;
  openInterestUsd: number;
  fundingRatePct?: number | null;
  price?: number;
}

export type SpotOiRegime =
  | 'ORGANIC_SPOT_BREAKOUT'
  | 'ORGANIC_SPOT_SELLOFF'
  | 'SHORT_SQUEEZE_FUEL'
  | 'LEVERAGED_PUMP_TRAP'
  | 'LONG_LIQUIDATION_FLUSH'
  | 'SPOT_ABSORPTION'
  | 'BALANCED'
  | 'INSUFFICIENT_DATA';

export interface SpotOiFundingDivergenceSnapshot {
  regime: SpotOiRegime;
  verdictDirection: OrderSide | 'NEUTRAL';
  authenticityScore: number; // 0 - 100
  spotCvdDeltaPct: number | null; // -100 to +100
  perpCvdDeltaPct: number | null; // -100 to +100
  spotVsPerpLeadPct: number | null; // spotCvdDeltaPct - perpCvdDeltaPct
  priceReturnWindowPct: number;
  oiChangePct: number | null;
  openInterestUsdM: number | null;
  fundingRatePct: number | null;
  spotPerpBasisBps: number | null;
  spotVenueLabel: string | null;
  derivativesVenueLabel: string | null;
  oiDataStatus: 'LIVE_HISTORY' | 'SNAPSHOT_ONLY' | 'UNAVAILABLE';
  spotDataStatus: 'LIVE_SPOT_FEED' | 'SPOT_SAME_FEED' | 'UNAVAILABLE';
  confidenceAdjustment: number; // -12 to +10
  leverageCapMultiplier: number; // 0.5 - 1.0
  rationale: string;
}

export interface ExchangeTradePrint {
  id: string;
  timestamp: number;
  price: number;
  quantity: number;
  notionalUsd: number;
  side: 'BUY' | 'SELL';
}

export interface WhalePositioningRatioPoint {
  timestamp: number;
  topTraderLongShortRatio: number | null;
  globalLongShortRatio: number | null;
  takerBuySellRatio: number | null;
}

export interface L2SpoofRiskAnalysis {
  spoofRiskScore: number; // 0 - 100
  wallImbalanceRatio: number; // -1 to +1 (bid wall dominance positive, ask wall dominance negative)
  bidWallPullCount: number;
  askWallPullCount: number;
  largestBidWallUsd: number | null;
  largestAskWallUsd: number | null;
  dominantWallAction:
    | 'BID_SPOOF_PULL'
    | 'ASK_SPOOF_PULL'
    | 'BID_ABSORPTION_WALL'
    | 'ASK_SUPPRESSION_WALL'
    | 'BALANCED'
    | 'INSUFFICIENT_SNAPSHOTS';
}

export type WhaleFlowPhase =
  | 'EARLY_IGNITION_PUMP'
  | 'SHARK_ACCUMULATION'
  | 'WHALE_DISTRIBUTION'
  | 'SPOOF_PUMP_TRAP'
  | 'COORDINATED_DUMP'
  | 'STOP_HUNT_FLUSH'
  | 'RETAIL_FOMO_CHASE'
  | 'BALANCED_FLOW'
  | 'INSUFFICIENT_DATA';

export interface WhaleCapitalFlowSnapshot {
  phase: WhaleFlowPhase;
  verdictDirection: OrderSide | 'NEUTRAL';
  smartMoneyScore: number; // 0 - 100
  manipulationRiskScore: number; // 0 - 100
  earlyDetectionUrgency: 'CRITICAL_EARLY' | 'ELEVATED' | 'NORMAL' | 'LOW';
  whaleThresholdUsd: number;
  whaleNetFlowUsd: number | null;
  retailNetFlowUsd: number | null;
  whaleBuyVolumeUsd: number | null;
  whaleSellVolumeUsd: number | null;
  whaleTradeCount: number;
  totalTapeTrades: number;
  takerBuyPct: number | null;
  tradeVelocityRatio: number | null;
  topTraderLongShortRatio: number | null;
  globalLongShortRatio: number | null;
  smartVsRetailSpread: number | null;
  spoofAnalysis: L2SpoofRiskAnalysis;
  tapeDataStatus: 'LIVE_TRADES' | 'OHLCV_PROXY' | 'UNAVAILABLE';
  positioningStatus: 'LIVE_RATIOS' | 'UNAVAILABLE';
  confidenceAdjustment: number; // -14 to +12
  leverageCapMultiplier: number; // 0.45 to 1.0
  earlySignals: string[];
  rationale: string;
}

export type MarketRotationRegime =
  | 'BROAD_INFLOW'
  | 'BTC_DOMINANCE_SIPHON'
  | 'RISK_ON_ALT_ROTATION'
  | 'RISK_OFF_OUTFLOW'
  | 'CHOPPY_ROTATION';

export interface MarketCapitalFlowPairSignal {
  symbol: string;
  baseAsset: string;
  exchange: string;
  marketType: MarketType;
  lastPrice: number;
  change24hPct: number;
  volume24hUsd: number;
  flowScore: number; // -100 to +100
  smartMoneyScore: number; // 0 - 100
  manipulationRiskScore: number; // 0 - 100
  whalePhase: WhaleFlowPhase;
  volumeSurgeRatio: number | null;
  fundingRatePct: number | null;
  openInterestUsd: number | null;
  whaleNetFlowUsd: number | null;
  earlyAlertTag: string | null;
}

export interface MarketWideCapitalFlowSnapshot {
  computedAtUtc: string;
  pairsEvaluated: number;
  totalVolume24hUsd: number;
  spotVolumeSharePct: number;
  perpVolumeSharePct: number;
  spotLeadBiasPct: number;
  majorsNetFlowBiasPct: number;
  altcoinsNetFlowBiasPct: number;
  rotationRegime: MarketRotationRegime;
  venueFlows: Array<{
    exchange: string;
    volume24hUsd: number;
    sharePct: number;
    avgChange24hPct: number;
    flowBiasScore: number;
  }>;
  topInflows: MarketCapitalFlowPairSignal[];
  topOutflows: MarketCapitalFlowPairSignal[];
  earlyWhaleAnomalies: MarketCapitalFlowPairSignal[];
  summaryText: string;
}

export type WhaleTransferChain = 'BTC' | 'ETH' | 'ERC20';

export type WhaleTransferDirection =
  | 'EXCHANGE_DEPOSIT'
  | 'EXCHANGE_WITHDRAWAL'
  | 'CROSS_EXCHANGE'
  | 'INTERNAL_EXCHANGE'
  | 'TREASURY_SHIFT'
  | 'WALLET_TO_WALLET';

export type WhaleTransferImpact =
  | 'BEARISH_SELL_PRESSURE'
  | 'BULLISH_COLD_ACCUMULATION'
  | 'BULLISH_BUYING_POWER'
  | 'BEARISH_LIQUIDITY_DRAIN'
  | 'NEUTRAL_REPOSITION';

export type WhaleTransferSeverity = 'CRITICAL' | 'HIGH' | 'ELEVATED' | 'INFO';

export type WalletEntityKind = 'EXCHANGE' | 'TREASURY' | 'MARKET_MAKER' | 'CUSTODY' | 'WHALE_WALLET';

export interface OnChainWhaleTransfer {
  id: string;
  txHash: string;
  chain: WhaleTransferChain;
  asset: string;
  tradingSymbol: string;
  amountAsset: number;
  amountUsd: number;
  priceUsd: number;
  direction: WhaleTransferDirection;
  impact: WhaleTransferImpact;
  severity: WhaleTransferSeverity;
  fromAddress: string;
  fromLabel: string;
  fromKind: WalletEntityKind;
  fromVenue: string | null;
  toAddress: string;
  toLabel: string;
  toKind: WalletEntityKind;
  toVenue: string | null;
  confirmations: number;
  blockNumber: number | null;
  timestampMs: number;
  source: 'MEMPOOL_SPACE' | 'ETHEREUM_RPC';
  explorerUrl: string;
  heuristicNote: string | null;
}

export interface SmartWhaleTransferAlert {
  id: string;
  transferId: string;
  txHash: string;
  asset: string;
  tradingSymbol: string;
  chain: WhaleTransferChain;
  direction: WhaleTransferDirection;
  impact: WhaleTransferImpact;
  severity: WhaleTransferSeverity;
  amountAsset: number;
  amountUsd: number;
  venue: string | null;
  headline: string;
  rationale: string;
  timestampMs: number;
  explorerUrl: string;
}

export interface WhaleTransferFlowBucket {
  bucketStartMs: number;
  label: string;
  bullishFlowUsd: number;
  bearishFlowUsd: number;
  neutralMoveUsd: number;
  netPressureUsd: number;
  txCount: number;
}

export interface WhaleTransferFeedSummary {
  cryptoDepositUsd: number;
  cryptoWithdrawalUsd: number;
  stablecoinInflowUsd: number;
  stablecoinOutflowUsd: number;
  walletToWalletUsd: number;
  netSmartPressureUsd: number;
  depositCount: number;
  withdrawalCount: number;
  cryptoDepositCount?: number;
  cryptoWithdrawalCount?: number;
  stablecoinInflowCount?: number;
  stablecoinOutflowCount?: number;
  totalTrackedCount: number;
  criticalAlertsCount: number;
  venueNetFlows: Array<{
    venue: string;
    cryptoDepositUsd: number;
    cryptoWithdrawalUsd: number;
    stablecoinInflowUsd: number;
    netSignalScore: number;
    txCount: number;
  }>;
  buckets: WhaleTransferFlowBucket[];
}

export interface WhaleTransferFeedSnapshot {
  transfers: OnChainWhaleTransfer[];
  alerts: SmartWhaleTransferAlert[];
  summary: WhaleTransferFeedSummary;
  chainStatus: {
    btc: 'LIVE' | 'DEGRADED' | 'SYNCING';
    eth: 'LIVE' | 'DEGRADED' | 'SYNCING';
    btcLatestBlock: number | null;
    ethLatestBlock: number | null;
    lastPollMs: number;
    lastError: string | null;
  };
  updatedAtUtc: string;
}

export type CrossAssetSpilloverVerdict =
  | 'DECOUPLED_ALPHA_LEADER'
  | 'BTC_TAILWIND_ALIGNED'
  | 'BTC_HEADWIND_TRAP'
  | 'CORRELATED_NEUTRAL'
  | 'BENCHMARK_SELF'
  | 'INSUFFICIENT_DATA';

export interface CrossAssetRelativeAlpha {
  benchmarkSymbol: string;
  betaToBtc: number | null;
  correlationToBtc: number | null;
  overlapBars: number;
  assetReturnWindowPct: number | null;
  btcReturnWindowPct: number | null;
  idiosyncraticAlphaPct: number | null;
  relativeStrengthBps: number | null;
  btcTrendDirection: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  spilloverVerdict: CrossAssetSpilloverVerdict;
  leverageCapMultiplier: number;
  confidenceAdjustment: number;
  summary: string;
}

export type InstitutionalPillarId =
  | 'TREND_HTF'
  | 'HURST_SQUEEZE'
  | 'ORDERBOOK_VPIN'
  | 'SPOT_OI_CVD'
  | 'WHALE_FLOW'
  | 'MACRO_BTC_ALPHA'
  | 'VOLATILITY_CUSUM'
  | 'CONFORMAL_BASIS';

export interface InstitutionalEdgePillar {
  id: InstitutionalPillarId;
  weightPct: number;
  score: number; // -100 (Strong Bearish) to +100 (Strong Bullish)
  status: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  metricSummary: string;
}

export interface OptimalAiTradePlan {
  side: OrderSide;
  orderType: OrderType;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskReward: number;
  recommendedLeverage: number;
  executionRoute: SmartOrderRouteMode;
  zeroStopHuntApplied: boolean;
  rationale: string;
}

export interface InstitutionalEdgeMatrix {
  netConvictionScore: number; // -100 to +100
  pillarAgreementPct: number; // 0 to 100
  recommendedSide: OrderSide | 'NEUTRAL';
  recommendedHorizon: '15m-2H Scalp' | '1H-8H Intraday' | '4H-1D Swing';
  executionUrgency: 'IMMEDIATE' | 'PATIENT_LIMIT' | 'DEFENSIVE_WAIT';
  effectiveLeverageMultiplier: number;
  pillars: InstitutionalEdgePillar[];
  optimalTradePlan: OptimalAiTradePlan | null;
  riskWarnings: string[];
}

export interface QuantIntelligenceSnapshot {
  hurst: HurstRegimeResult;
  microstructure: MicrostructureIntel;
  kelly: KellyAllocationResult;
  liquidationRadar?: LiquidationRadarSnapshot;
  quantV2?: QuantAlgorithmsV2Snapshot;
  conformal?: ConformalCalibrationResult;
  crossExchangeRadar?: CrossExchangeBasisRadar;
  spotOiDivergence?: SpotOiFundingDivergenceSnapshot;
  whaleFlow?: WhaleCapitalFlowSnapshot;
  crossAssetAlpha?: CrossAssetRelativeAlpha;
  edgeMatrix?: InstitutionalEdgeMatrix;
  compositeEdgeScore: number; // 0 - 100
  computedAtUtc: string;
}

export interface CorrelationPairEntry {
  symbolA: string;
  symbolB: string;
  correlation: number; // -1 to +1
  overlapBars: number;
  riskTier: 'HIGH_CONCENTRATION' | 'MODERATE' | 'DIVERSIFIED' | 'HEDGED';
}

export interface PortfolioCorrelationGuard {
  openPositionsCount: number;
  averageAbsCorrelation: number;
  diversificationScore: number; // 0 - 100
  concentrationWarning: 'LOW' | 'MODERATE' | 'HIGH';
  netDirectionalExposureUsd: number;
  grossExposureUsd: number;
  pairs: CorrelationPairEntry[];
  tailRisk?: PortfolioTailRiskSnapshot;
}

export interface GeminiGroundingSource {
  title: string;
  uri: string;
}

export interface GeminiDecisionCalibration {
  model: 'gemini-decision-1';
  winEdgeProbability: number; // 0.01 - 0.99
  winEdgeConfidence: number;
  liquiditySafetyProbability: number;
  recommendedRoute: string;
  routeConfidence: number;
  qualityRubricScore: number; // 0 - 4
  qualityRubricNormalizedPct: number; // 0 - 100
  qualityTopLabel: string;
  totalOutputTokens: 0;
}

export type AutoExecutionSubMode = 'SEMI_AUTO' | 'FULL_AUTO';

export interface AutoExecutionConfig {
  enabled: boolean;
  executionMode: AutoExecutionSubMode;
  scanIntervalSeconds: number;
  minConfluenceScore: number;
  minExpectedValueR: number;
  minWinProbability: number; // 0.45 - 0.85
  minRiskReward: number;
  minVolume24hUsd: number;
  maxTradesPerHour: number;
  cooldownMinutesPerSymbol: number;
  maxSimultaneousAutoPositions: number;
  requireHtfAlignment: boolean;
  avoidRandomWalkHurst: boolean;
  useKellyAdaptiveRisk: boolean;
  enforceCorrelationGuard: boolean;
  maintainActivePositions: boolean;
  targetActivePositions: number;
  allowedMarketTypes: MarketType[];
}

export type AutoProposalStatus = 'PENDING' | 'EXECUTED' | 'REJECTED' | 'EXPIRED';

export interface AutoExecutionProposal {
  id: string;
  symbol: string;
  exchange: string;
  marketType: MarketType;
  side: OrderSide;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  leverage: number;
  recommendedQuantity: number;
  recommendedRiskPct: number;
  requiredMarginUsd: number;
  confluenceScore: number;
  expectedValueR: number;
  riskReward: number;
  winProbabilityPct: number;
  compositeAlphaScore: number;
  hurstRegime: HurstRegimeClass;
  orderFlowBias: OrderFlowBias;
  htfAlignment: HtfAlignment;
  maxSameSideCorrelation: number;
  strategyName: string;
  reasoningSummary: string;
  status: AutoProposalStatus;
  createdAtUtc: string;
  expiresAtUtc: string;
  executedOrderId?: string;
}

export interface AutoExecutionActivityEntry {
  id: string;
  timestampUtc: string;
  symbol: string;
  exchange: string;
  side: OrderSide | 'NO_TRADE';
  action: 'EXECUTED' | 'PROPOSED' | 'SKIPPED' | 'BLOCKED';
  reason: string;
  alphaScore?: number;
  expectedValueR?: number;
  tier?: 'CORE_9_GATE' | 'PRECISION_CONTINUITY';
}

export interface AutoExecutionEngineStatus {
  config: AutoExecutionConfig;
  tradingMode: TradingMode;
  engineRunning: boolean;
  cycleInProgress: boolean;
  lastCycleAtUtc: string | null;
  nextCycleAtUtc: string | null;
  lastScanDurationMs: number | null;
  lastSummary: string;
  tradesExecutedLastHour: number;
  autoTradesTotalCount: number;
  symbolCooldowns: Record<string, string>;
  recentActivity: AutoExecutionActivityEntry[];
  pendingProposals: AutoExecutionProposal[];
  schedulerState?: 'SCHEDULER_ACTIVE' | 'SCHEDULER_PAUSED' | 'SCHEDULER_FAILED' | 'WORKER_HEALTHY' | 'WORKER_OFFLINE';
  workerHeartbeatUtc?: string | null;
  lastSchedulerError?: string | null;
  isServerlessRuntime?: boolean;
  strategyPruning?: StrategyPruningReport;
}

export type StrategySurvivalStatus =
  | 'ELITE_ALPHA'
  | 'ACTIVE'
  | 'THROTTLED'
  | 'PRUNED_LOSING'
  | 'INSUFFICIENT_SAMPLE';

export interface StrategyHealthRecord {
  strategyGroupId: string;
  strategyLabel: string;
  tradesCount: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
  expectancyUsd: number;
  netPnlUsd: number;
  consecutiveLosses: number;
  status: StrategySurvivalStatus;
  kellyScaleMultiplier: number; // 0 (pruned) to 1.35 (elite)
  pruneReason: string | null;
}

export interface SymbolPerformanceRecord {
  symbol: string;
  tradesCount: number;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
  netPnlUsd: number;
  consecutiveLosses: number;
  status: StrategySurvivalStatus;
  pruneReason: string | null;
}

export interface StrategyPruningReport {
  totalClosedTrades: number;
  overallWinRatePct: number | null;
  overallProfitFactor: number | null;
  overallExpectancyR: number | null;
  overallNetPnlUsd: number;
  consecutivePortfolioLosses: number;
  eliteStrategyIds: string[];
  throttledStrategyIds: string[];
  prunedStrategyIds: string[];
  prunedSymbols: string[];
  strategies: StrategyHealthRecord[];
  symbols: SymbolPerformanceRecord[];
  summaryText: string;
  computedAtUtc: string;
}

export type RegimeMemoryOutcomeStatus = 'ANALYZED' | 'OPEN' | 'WIN' | 'LOSS' | 'EXPIRED';

export interface RegimeMemoryRecord {
  id: string;
  symbol: string;
  exchange: string;
  marketType: MarketType;
  regime: string;
  direction: OrderSide | 'NO_TRADE';
  confluenceScore: number;
  outcomeStatus: RegimeMemoryOutcomeStatus;
  realizedNetUsd: number | null;
  rMultiple: number | null;
  summaryText: string;
  createdAtUtc: string;
}

export interface RegimeMemoryMatch extends RegimeMemoryRecord {
  similarity: number;
  similarityPct: number;
}

export interface RegimeAnalogSummary {
  matchCount: number;
  resolvedCount: number;
  winCount: number;
  lossCount: number;
  analogWinRatePct: number | null;
  avgRMultiple: number | null;
  avgSimilarityPct: number;
  topMatchSymbol: string | null;
}

export interface VerifiedTrackRecordRegimeBreakdown {
  regime: string;
  tradesCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  avgRMultiple: number;
  netPnlUsd: number;
}

export interface VerifiedTrackRecordResponse {
  verifiedFromLedger: boolean;
  executionMode: TradingMode;
  liveExecutionEnabled: boolean;
  ledgerEpoch: string;
  stateRevision: number;
  statisticalConfidence: 'INSUFFICIENT_SAMPLE' | 'MODERATE_SAMPLE' | 'HIGH_SAMPLE';
  sampleSize: {
    closedTradesCount: number;
    openPositionsCount: number;
    totalOrdersCount: number;
    filledOrdersCount: number;
    rejectedOrdersCount: number;
    pnlSnapshotsCount: number;
    regimeMemoriesCount: number;
  };
  performance: {
    initialEquityUsd: number;
    currentEquityUsd: number;
    realizedPnlUsd: number;
    unrealizedPnlUsd: number;
    totalFeesUsd: number;
    winCount: number;
    lossCount: number;
    winRatePct: number | null;
    profitFactor: number | null;
    expectancyUsd: number | null;
    expectancyR: number | null;
    avgWinUsd: number | null;
    avgLossUsd: number | null;
    bestTradeUsd: number | null;
    worstTradeUsd: number | null;
    maxObservedDrawdownPct: number;
    sharpeProxy: number | null;
  };
  regimeEdgeBreakdown: VerifiedTrackRecordRegimeBreakdown[];
  liveCalibration?: LiveCalibrationProfile;
  auditSeal: {
    chainValid: boolean;
    checkedEntries: number;
    brokenIds: string[];
    latestAuditHash: string | null;
    proofDigestSha256: string;
  };
  disclaimer: string;
  generatedAtUtc: string;
}

export interface AuditChainVerifyResponse {
  valid: boolean;
  checkedCount: number;
  brokenIds: string[];
  latestHash: string | null;
  genesisHashPresent: boolean;
  ledgerEpoch: string;
  stateRevision: number;
  verifiedAtUtc: string;
}

export interface SystemHealthDiagnosticsResponse {
  status: string;
  tradingMode: TradingMode;
  liveExchangeFeed: boolean;
  liveExecutionEnabled: boolean;
  wsSupported: boolean;
  feedAgeMs: number | null;
  dataIntegrityHealthy: boolean;
  vaultPersistentKeyConfigured: boolean;
  strictVaultProduction: boolean;
  adminAuthEnabled: boolean;
  authEnforced: boolean;
  rateLimitBackend: string;
  connectedDevicesCount?: number;
  liveArmStatus?: LiveExecutionArmStatus;
  scheduler: {
    state: string;
    workerHeartbeatUtc: string | null;
    lastSchedulerError: string | null;
    isServerlessRuntime: boolean;
  };
  database: {
    healthy: boolean;
    journalMode: string;
    isEphemeralStorage: boolean;
    dataDir: string;
    schemaVersion: number;
    openPositions: number;
    totalOrders: number;
    deadLetterJobs: number;
    storageBackend: {
      activeDriver: string;
      postgresConfigured: boolean;
      postgresPoolReady: boolean;
      postgresConnected: boolean;
      redisConfigured: boolean;
      multiInstanceSafe: boolean;
    };
    pgSync: {
      configured: boolean;
      hydratedFromPg: boolean;
      seededPgOnBoot: boolean;
      pendingJobs: number;
      completedJobs: number;
      failedJobs: number;
      droppedJobs: number;
      lastSyncUtc: string | null;
      lastHydrationUtc: string | null;
      lastSyncError: string | null;
    };
  };
  timestampUtc: string;
}

export type NotificationEventType =
  | 'WHALE_ALERT'
  | 'HIGH_EV_SIGNAL'
  | 'ORDER_FILL'
  | 'EMERGENCY_RISK'
  | 'SYSTEM_TEST';

export type NotificationPriority = 'ALL' | 'HIGH_ONLY' | 'CRITICAL_ONLY';

export interface NotificationChannelConfig {
  telegramEnabled: boolean;
  discordEnabled: boolean;
  webPushEnabled: boolean;
  minPriority: NotificationPriority;
  cooldownSec: number;
  events: {
    whaleTransfers: boolean;
    highEvSignals: boolean;
    orderFills: boolean;
    riskEmergency: boolean;
  };
  hasTelegramToken: boolean;
  telegramChatIdMasked: string | null;
  hasDiscordWebhook: boolean;
  discordWebhookMasked: string | null;
  updatedAtUtc: string | null;
}

export interface NotificationDeliveryReceipt {
  id: string;
  channel: 'TELEGRAM' | 'DISCORD' | 'WEB_PUSH';
  eventType: NotificationEventType;
  priority: 'CRITICAL' | 'HIGH' | 'INFO';
  title: string;
  status: 'DELIVERED' | 'SKIPPED_THROTTLED' | 'FAILED';
  httpStatus?: number | null;
  error?: string | null;
  timestampUtc: string;
}

export interface LiveExecutionArmStatus {
  envEnabled: boolean;
  armed: boolean;
  armedEnvironment: ExchangeEnvironment | null;
  armedExchangeId: string | null;
  armedAtUtc: string | null;
  expiresAtUtc: string | null;
  remainingSeconds: number;
  armedBy: string | null;
  supportedExchanges: string[];
  readyChecks: {
    envMainnetEnabled: boolean;
    vaultHasVerifiedExchange: boolean;
    zeroWithdrawalVerified: boolean;
    authEnforcedOrOperatorConfirmed: boolean;
  };
}

export type TradingSessionUtc = 'ASIA' | 'EUROPE' | 'US';

export interface LiveCalibrationBucket {
  key: string;
  label: string;
  tradesCount: number;
  wins: number;
  losses: number;
  rawWinRatePct: number;
  bayesianWinRatePct: number;
  avgRMultiple: number;
  netPnlUsd: number;
  profitFactor: number | null;
  edgeVerdict: 'STRONG_EDGE' | 'NEUTRAL' | 'NEGATIVE_DRAG' | 'INSUFFICIENT_SAMPLE';
}

export interface LiveCalibrationProfile {
  status: 'COLLECTING' | 'CALIBRATING' | 'CONVERGED';
  sampleTradesCount: number;
  overallBayesianWinRatePct: number;
  adaptiveRiskMultiplier: number; // 0.50 .. 1.25
  confidenceOffset: number; // -10 .. +8
  currentSessionUtc: TradingSessionUtc;
  currentSessionMultiplier: number;
  blockedUtcSessions: TradingSessionUtc[];
  sessions: LiveCalibrationBucket[];
  directions: LiveCalibrationBucket[];
  topSymbols: LiveCalibrationBucket[];
  calibrationNotes: string[];
  generatedAtUtc: string;
}

export interface MultiDeviceSyncStatus {
  connectedDevicesCount: number;
  stateRevision: number;
  ledgerEpoch: string;
  postgresConnected: boolean;
  multiInstanceSafe: boolean;
  serverUtc: string;
}

export type CloudTaskType =
  | 'MARKET_SCAN_DEEP'
  | 'WHALE_ONCHAIN_POLL'
  | 'AI_SIGNAL_PIPELINE'
  | 'PORTFOLIO_RECONCILE'
  | 'RETENTION_PRUNE';

export type CloudQueueStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'RETRY'
  | 'COMPLETED'
  | 'DEAD_LETTER';

export interface CloudUserSettings {
  id: string;
  actor: string;
  locale: 'vi' | 'en';
  timezone: string;
  defaultSymbol: string;
  whaleAlertMinUsd: number;
  backgroundSyncEnabled: boolean;
  lowBandwidthMode: boolean;
  updatedAtUtc: string;
}

export interface CloudAiTaskDefinition {
  id: string;
  taskType: CloudTaskType;
  symbol: string;
  exchange: string;
  marketType: MarketType;
  interval: string;
  scheduleCron: string;
  intervalSec: number;
  enabled: boolean;
  priority: number;
  payloadJson?: string;
  nextRunAtUtc: string;
  lastRunAtUtc: string | null;
  lastStatus: string;
  updatedAtUtc: string;
}

export interface CloudAiTaskQueueItem {
  id: string;
  taskId: string;
  taskType: CloudTaskType;
  idempotencyKey: string;
  status: CloudQueueStatus;
  priority: number;
  payloadJson: string;
  retryCount: number;
  maxRetries: number;
  nextRetryAtUtc: string;
  lockedBy: string | null;
  lockExpiresAtUtc: string | null;
  createdAtUtc: string;
  startedAtUtc: string | null;
  completedAtUtc: string | null;
  lastError: string | null;
}

export interface CloudAiResultRecord {
  id: string;
  taskId: string;
  queueId: string | null;
  taskType: CloudTaskType;
  symbol: string;
  verdict: string;
  confidenceScore: number | null;
  summaryText: string;
  payloadJson: string;
  expiresAtUtc: string;
  createdAtUtc: string;
}

export interface CloudSystemEventRecord {
  id: string;
  eventType: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  source: string;
  title: string;
  details: string;
  payloadJson: string;
  dedupeKey: string | null;
  createdAtUtc: string;
}

export interface CloudExecutionLogRecord {
  id: string;
  taskId: string | null;
  queueId: string | null;
  runnerId: string;
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED_QUOTA' | 'LOCK_CONTENDED';
  durationMs: number;
  apiCallsUsed: number;
  message: string;
  createdAtUtc: string;
}

export interface CloudUsageMetricRecord {
  metricDate: string;
  scope: string;
  aiCallsCount: number;
  exchangeProbesCount: number;
  pushSentCount: number;
  dbWritesCount: number;
  estimatedUnits: number;
  updatedAtUtc: string;
}

export interface WebPushSubscriptionRecord {
  id: string;
  endpoint: string;
  endpointMasked?: string;
  p256dh: string;
  authSecret: string;
  userAgent: string;
  platform: string;
  actor: string;
  enabled: boolean;
  failureCount: number;
  lastDeliveredAtUtc: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface FreeTierQuotaStatus {
  metricDate: string;
  aiCallsUsed: number;
  aiCallsDailyLimit: number;
  pushSentUsed: number;
  pushDailyLimit: number;
  exchangeProbesUsed: number;
  dbWritesUsed: number;
  quotaPressurePct: number;
  throttleLowPriority: boolean;
  tierNote: string;
}

export interface AlwaysOnCloudStatusResponse {
  runtimeMode: 'SERVERLESS_READY' | 'SERVERLESS_BLOCKED' | 'PERSISTENT_NODE_LOOP';
  isVercelRuntime: boolean;
  cronSecretConfigured: boolean;
  vapidConfigured: boolean;
  vapidSource: 'ENV' | 'PERSISTED_LOCAL' | 'UNCONFIGURED_BLOCKED';
  pushSubscriptionsActive: number;
  zeroVpsReadiness?: 'READY' | 'BLOCKED' | 'LOCAL_DEV_ONLY';
  cloudBindings?: {
    postgres: 'CONFIGURED' | 'BLOCKED';
    redis: 'CONFIGURED' | 'BLOCKED';
    cronSecret: 'CONFIGURED' | 'BLOCKED';
    vapidEnvKeys: 'CONFIGURED' | 'BLOCKED';
    cloudflareWrangler: 'CONFIGURED' | 'BLOCKED';
  };
  zeroVpsBlockers?: string[];
  tasks: CloudAiTaskDefinition[];
  queueSummary: {
    pending: number;
    running: number;
    retry: number;
    completedRecent: number;
    deadLetter: number;
  };
  recentResults: CloudAiResultRecord[];
  recentEvents: CloudSystemEventRecord[];
  recentLogs: CloudExecutionLogRecord[];
  quota: FreeTierQuotaStatus;
  lastCronRunUtc: string | null;
  serverUtc: string;
}



