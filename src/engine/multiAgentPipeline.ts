import { computeAdaptiveConfluenceLiveSnapshot } from './adaptiveConfluence.ts';
import { validateOhlcvConsistency, validateTickerIntegrity } from './dataIntegrity.ts';
import { computeAllIndicators, detectMarketRegime } from './indicators.ts';
import {
  computeCouncilMetaWeights,
  computeSmartExecutionRoutePlan,
  type ClosedTradeOutcome,
} from './institutionalAlphaV3.ts';
import { computeLiquidationRadar, optimizeSlTpWithLiquidationRadar } from './liquidationRadar.ts';
import { computeQuantAlgorithmsV2Snapshot } from './quantAlgorithms.ts';
import {
  computeHurstRegime,
  computeQuantIntelligenceSnapshot,
} from './quantIntelligence.ts';
import { computeSpotOiFundingDivergence } from './spotOiDivergence.ts';
import {
  computeDynamicProfitAllocation,
  resolveStrategyHealthForReport,
  type BacktestStrategyChoiceMeta,
} from './strategyPruner.ts';
import { computeWhaleCapitalFlow } from './whaleCapitalFlow.ts';
import { evaluateOrderRisk } from './riskEngine.ts';
import { DEFAULT_FEE_MODEL } from './precision.ts';
import { formatAssetPrice, getSmartPriceDecimals } from './symbolSearch.ts';
import type {
  AgentState,
  AgentVote,
  BacktestStrategyId,
  Candle,
  DebateTurn,
  DerivativeOiPoint,
  ExchangeTradePrint,
  LiveCalibrationProfile,
  MarketTicker,
  OrderBookSnapshot,
  OrderSide,
  RegimeAnalogSummary,
  RiskConfig,
  RiskContext,
  StrategyPruningReport,
  TradingSignal,
  WhalePositioningRatioPoint,
} from './types.ts';

export function createInitialAgentRegistry(nowIso = new Date().toISOString()): AgentState[] {
  const defs: Array<Pick<AgentState, 'id' | 'name' | 'category' | 'currentTask' | 'dataSource'>> = [
    {
      id: 'MASTER_ORCHESTRATOR',
      name: 'Master AI Orchestrator',
      category: 'ORCHESTRATION',
      currentTask: 'Điều phối đồng thuận đa tác nhân & phân bổ nhiệm vụ',
      dataSource: 'Internal Event Bus',
    },
    {
      id: 'MARKET_DATA',
      name: 'Market Data Agent',
      category: 'DATA',
      currentTask: 'Thu thập Ticker, OHLCV, Funding & Open Interest',
      dataSource: 'Exchange REST/WS Feed',
    },
    {
      id: 'DATA_INTEGRITY',
      name: 'Data Integrity Agent',
      category: 'DATA',
      currentTask: 'Kiểm định freshness, spread, OHLCV & anomaly',
      dataSource: 'Ingestion Stream',
    },
    {
      id: 'MARKET_REGIME',
      name: 'Market Regime Agent',
      category: 'ANALYSIS',
      currentTask: 'Phân loại trạng thái Bull/Bear/Sideways/Panic',
      dataSource: 'OHLCV + Volatility',
    },
    {
      id: 'TECHNICAL_ANALYSIS',
      name: 'Technical Analysis Agent',
      category: 'ANALYSIS',
      currentTask: 'Tính EMA, RSI, MACD, ATR, Supertrend, S/R',
      dataSource: 'Multi-TF Candles',
    },
    {
      id: 'ORDER_BOOK_LIQUIDITY',
      name: 'Order Book & Liquidity Agent',
      category: 'ANALYSIS',
      currentTask: 'Đo độ sâu Bid/Ask, imbalance & ước tính slippage',
      dataSource: 'L2 Order Book',
    },
    {
      id: 'QUANT_AI',
      name: 'Quant AI Agent',
      category: 'ANALYSIS',
      currentTask: 'Đánh giá momentum, mean-reversion & chi phí thực thi',
      dataSource: 'Quant Feature Engine',
    },
    {
      id: 'FUNDAMENTAL_RESEARCH',
      name: 'Fundamental & Token Agent',
      category: 'ANALYSIS',
      currentTask: 'Theo dõi cung lưu thông, unlock & rủi ro niêm yết',
      dataSource: 'Token Registry',
    },
    {
      id: 'ON_CHAIN_INTELLIGENCE',
      name: 'On-Chain Intelligence Agent',
      category: 'ANALYSIS',
      currentTask: 'Giám sát dòng tiền sàn & biến động thanh khoản on-chain',
      dataSource: 'Verified On-Chain Feed',
    },
    {
      id: 'NEWS_SENTIMENT',
      name: 'News & Sentiment Agent',
      category: 'ANALYSIS',
      currentTask: 'Đánh giá sự kiện vĩ mô, ETF & rủi ro bảo mật',
      dataSource: 'Verified News Stream',
    },
    {
      id: 'STRATEGY_GENERATION',
      name: 'AI Strategy Generation Agent',
      category: 'STRATEGY',
      currentTask: 'Thiết kế Entry, SL, TP & horizon theo chế độ thị trường',
      dataSource: 'Agent Consensus',
    },
    {
      id: 'STRATEGY_VALIDATION',
      name: 'AI Strategy Validation Agent',
      category: 'STRATEGY',
      currentTask: 'Kiểm chứng R:R, phí, slippage & chống overfit',
      dataSource: 'Backtest & Paper Ledger',
    },
    {
      id: 'RISK_MANAGEMENT',
      name: 'Risk Management Agent',
      category: 'RISK',
      currentTask: 'Kiểm soát định mức rủi ro, drawdown & cấp quyền lệnh',
      dataSource: 'Deterministic Risk Engine',
    },
    {
      id: 'EXECUTION_AGENT',
      name: 'Execution Agent',
      category: 'EXECUTION',
      currentTask: 'Thực thi lệnh chuẩn quy tắc sàn & chống gửi trùng',
      dataSource: 'Exchange Connector',
    },
    {
      id: 'PORTFOLIO_MANAGEMENT',
      name: 'Portfolio Management Agent',
      category: 'EXECUTION',
      currentTask: 'Theo dõi equity, ký quỹ, tương quan & phân bổ vốn',
      dataSource: 'Portfolio Ledger',
    },
    {
      id: 'POSITION_MONITORING',
      name: 'Position Monitoring Agent',
      category: 'EXECUTION',
      currentTask: 'Giám sát SL/TP, giá thanh lý & funding 24/7',
      dataSource: 'Live Mark Price',
    },
    {
      id: 'EXIT_STRATEGY',
      name: 'Exit Strategy Agent',
      category: 'EXECUTION',
      currentTask: 'Bảo vệ vốn, đề xuất partial exit & trailing stop',
      dataSource: 'Position + Volatility',
    },
    {
      id: 'AI_PERFORMANCE',
      name: 'AI Performance Agent',
      category: 'STRATEGY',
      currentTask: 'Đo Win Rate, Profit Factor, Sharpe & phát hiện suy giảm',
      dataSource: 'Closed Trade Ledger',
    },
    {
      id: 'CYBERSECURITY',
      name: 'Cybersecurity Agent',
      category: 'SECURITY',
      currentTask: 'Mã hóa API Vault, chặn quyền rút tiền & audit logs',
      dataSource: 'Security Perimeter',
    },
  ];

  return defs.map((d) => ({
    ...d,
    status: 'ONLINE',
    lastActivityUtc: nowIso,
    latencyMs: 0,
    healthPct: 100,
    errorCount: 0,
    evalCount: 0,
    lastOutput: 'Sẵn sàng tiếp nhận dữ liệu LIVE trực tiếp từ sàn giao dịch.',
    version: '2.4.0',
    enabled: true,
  }));
}

/**
 * Executes the deterministic 17-step Multi-Agent Decision Engine pipeline
 * for a given symbol using verified OHLCV + Order Book + Risk Engine.
 * Never allows AI votes to bypass Risk Management veto.
 */
export function runMultiAgentDecisionPipeline(params: {
  ticker: MarketTicker;
  candles: Candle[];
  htfCandles?: Candle[];
  orderBook: OrderBookSnapshot;
  orderBookHistory?: OrderBookSnapshot[];
  recentTrades?: ExchangeTradePrint[];
  positioningHistory?: WhalePositioningRatioPoint[];
  riskConfig: RiskConfig;
  riskContext: RiskContext;
  agents: AgentState[];
  allTickers?: MarketTicker[];
  spotCandles?: Candle[];
  spotTicker?: MarketTicker | null;
  derivCandles?: Candle[];
  derivTicker?: MarketTicker | null;
  oiHistory?: DerivativeOiPoint[];
  btcCandles?: Candle[];
  btcTicker?: MarketTicker | null;
  closedOutcomes?: ClosedTradeOutcome[];
  analogMemorySummary?: RegimeAnalogSummary;
  bestEmpiricalStrategy?: { id: BacktestStrategyId; label: string };
  strategyPruningReport?: StrategyPruningReport;
  empiricalBestResult?: BacktestStrategyChoiceMeta;
  liveCalibrationProfile?: LiveCalibrationProfile;
}): TradingSignal {
  const {
    ticker,
    candles,
    htfCandles,
    orderBook,
    orderBookHistory,
    recentTrades,
    positioningHistory,
    riskConfig,
    riskContext,
    agents,
    allTickers,
    spotCandles,
    spotTicker,
    derivCandles,
    derivTicker,
    oiHistory,
    btcCandles,
    btcTicker,
    closedOutcomes,
    analogMemorySummary,
    bestEmpiricalStrategy,
    strategyPruningReport,
    empiricalBestResult,
    liveCalibrationProfile,
  } = params;
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresIso = new Date(now.getTime() + 15 * 60_000).toISOString();

  // Step 1 & 2: Data Integrity Gate (strictly LIVE_EXCHANGE + real non-crossed L2 depth)
  const tickerReport = validateTickerIntegrity(ticker, now.getTime());
  const ohlcvReport = validateOhlcvConsistency(candles);
  const hasValidTopOfBook =
    orderBook.bids.length > 0 &&
    orderBook.asks.length > 0 &&
    orderBook.bids[0].price > 0 &&
    orderBook.asks[0].price > 0 &&
    orderBook.bids[0].price < orderBook.asks[0].price;
  const isCrossedBook =
    orderBook.bids.length > 0 &&
    orderBook.asks.length > 0 &&
    orderBook.bids[0].price >= orderBook.asks[0].price;
  const hasRealBook = orderBook.dataStatus === 'LIVE_EXCHANGE' && hasValidTopOfBook;
  const spreadBonus = ticker.spreadBps < 5 ? 4 : ticker.spreadBps < 15 ? 2 : 0;
  const dataQualityScore =
    tickerReport.valid && ohlcvReport.valid && !isCrossedBook
      ? Math.max(40, 88 + (hasRealBook ? 8 : orderBook.dataStatus === 'STALE' && hasValidTopOfBook ? 0 : -18) + spreadBonus)
      : 15;

  // Step 3 & 4: Market Regime, Technical Indicators & Institutional Quant V2 from actual OHLCV + L2
  const indicators = computeAllIndicators(candles);
  const regime = detectMarketRegime(indicators, ticker.lastPrice, ticker.volatility24hPct);
  const quantV2 = computeQuantAlgorithmsV2Snapshot({ candles, orderBook, ticker });

  const isAgentEnabled = (id: AgentState['id']) =>
    agents.find((a) => a.id === id)?.enabled ?? true;
  const dataIntegrityEnabled = isAgentEnabled('DATA_INTEGRITY');
  const marketDataEnabled = isAgentEnabled('MARKET_DATA');
  const techEnabled = isAgentEnabled('TECHNICAL_ANALYSIS');
  const obEnabled = isAgentEnabled('ORDER_BOOK_LIQUIDITY');
  const regimeEnabled = isAgentEnabled('MARKET_REGIME');
  const quantEnabled = isAgentEnabled('QUANT_AI');
  const fundEnabled = isAgentEnabled('FUNDAMENTAL_RESEARCH');
  const onChainEnabled = isAgentEnabled('ON_CHAIN_INTELLIGENCE');
  const sentEnabled = isAgentEnabled('NEWS_SENTIMENT');
  const stratValEnabled = isAgentEnabled('STRATEGY_VALIDATION');
  const aiPerfEnabled = isAgentEnabled('AI_PERFORMANCE');

  const votes: AgentVote[] = [];
  const conflicts: string[] = [];

  if (!dataIntegrityEnabled || !marketDataEnabled) {
    conflicts.push(
      'Data Integrity hoặc Market Data Agent đang bị tắt — tạm dừng cấp tín hiệu để đảm bảo an toàn dữ liệu.',
    );
  }

  // Causal Adaptive Confluence Alpha v6 telemetry (available to Technical, Quant, Sentiment & Debate agents)
  const quantAlpha = quantEnabled
    ? computeAdaptiveConfluenceLiveSnapshot({
        candles,
        htfCandles,
        indicators,
        regime,
        marketType: ticker.marketType,
        orderBook,
      })
    : undefined;
  const telemetry = quantAlpha?.alphaTelemetry;
  const spotOiPre = computeSpotOiFundingDivergence({
    candles,
    ticker,
    allTickers,
    spotCandles,
    spotTicker,
    derivCandles,
    derivTicker,
    oiHistory,
  });
  const whaleFlowPre = computeWhaleCapitalFlow({
    candles,
    ticker,
    orderBook,
    orderBookHistory,
    recentTrades,
    positioningHistory,
    spotOiDivergence: spotOiPre,
  });
  const fundingCrowdFuel: 'SHORT_SQUEEZE_FUEL' | 'LONG_SQUEEZE_RISK' | 'NEUTRAL' =
    spotOiPre.regime === 'SHORT_SQUEEZE_FUEL'
      ? 'SHORT_SQUEEZE_FUEL'
      : spotOiPre.regime === 'LEVERAGED_PUMP_TRAP' || whaleFlowPre.phase === 'SPOOF_PUMP_TRAP'
        ? 'LONG_SQUEEZE_RISK'
        : ticker.fundingRatePct !== null
          ? ticker.fundingRatePct <= -0.015
            ? 'SHORT_SQUEEZE_FUEL'
            : ticker.fundingRatePct >= 0.04
              ? 'LONG_SQUEEZE_RISK'
              : 'NEUTRAL'
          : 'NEUTRAL';

  // Technical Analysis Agent vote (EMA/MACD/ADX + Causal Divergence/Sweep/FVG fusion)
  let techScore = 50;
  let techStance: AgentVote['stance'] = 'NEUTRAL';
  if (techEnabled) {
    const bullDivOrSweep =
      telemetry?.divergenceSignal === 'BULLISH_DIV' ||
      telemetry?.sweepSignal === 'LOW_SWEEP_RECLAIM' ||
      telemetry?.fvgSignal === 'BULLISH_FVG';
    const bearDivOrSweep =
      telemetry?.divergenceSignal === 'BEARISH_DIV' ||
      telemetry?.sweepSignal === 'HIGH_SWEEP_RECLAIM' ||
      telemetry?.fvgSignal === 'BEARISH_FVG';

    if (
      (indicators.ema9 > indicators.ema21 &&
        indicators.macd.histogram > 0 &&
        indicators.rsi14 < 72) ||
      (indicators.ema21 > indicators.ema50 &&
        indicators.supertrend.direction === 'BULLISH' &&
        indicators.adx14 >= 18 &&
        indicators.rsi14 >= 42 &&
        indicators.rsi14 < 70) ||
      (bullDivOrSweep &&
        indicators.rsi14 < 65 &&
        indicators.macd.histogram >= -Math.abs(ticker.lastPrice) * 0.002)
    ) {
      techScore = 76 + (bullDivOrSweep ? 6 : 0);
      techStance = 'BULLISH';
    } else if (
      (indicators.ema9 < indicators.ema21 &&
        indicators.macd.histogram < 0 &&
        indicators.rsi14 > 28) ||
      (indicators.ema21 < indicators.ema50 &&
        indicators.supertrend.direction === 'BEARISH' &&
        indicators.adx14 >= 18 &&
        indicators.rsi14 <= 58 &&
        indicators.rsi14 > 30) ||
      (bearDivOrSweep &&
        indicators.rsi14 > 35 &&
        indicators.macd.histogram <= Math.abs(ticker.lastPrice) * 0.002)
    ) {
      techScore = 74 + (bearDivOrSweep ? 6 : 0);
      techStance = 'BEARISH';
    }
  }
  const pxDec = Math.max(2, getSmartPriceDecimals(ticker.lastPrice) + 2);
  const structTag =
    telemetry && (telemetry.divergenceSignal !== 'NONE' || telemetry.sweepSignal !== 'NONE' || telemetry.fvgSignal !== 'NONE')
      ? `, Div=${telemetry.divergenceSignal}, Sweep=${telemetry.sweepSignal}, FVG=${telemetry.fvgSignal}`
      : '';
  votes.push({
    agentId: 'TECHNICAL_ANALYSIS',
    agentName: 'Technical Analysis Agent',
    stance: techStance,
    score: Math.min(95, techScore),
    rationale: techEnabled
      ? `EMA9/21=${formatAssetPrice(indicators.ema9)}/${formatAssetPrice(indicators.ema21)}, RSI14=${indicators.rsi14.toFixed(1)}, ADX=${indicators.adx14.toFixed(1)}, Supertrend=${indicators.supertrend.direction}${structTag}`
      : 'Agent đang bị tắt — không tham gia biểu quyết hướng lệnh.',
  });

  // Order Book & Liquidity Agent vote (veto on crossed/thin/wide spread or HIGH toxic adverse-selection risk; neutral if book UNAVAILABLE)
  const rawLiqScore = Math.max(
    0,
    Math.min(100, Math.round(ticker.liquidityScore - ticker.spreadBps * 0.8)),
  );
  const liqScore =
    orderBook.dataStatus === 'UNAVAILABLE' || !hasValidTopOfBook
      ? Math.min(42, Math.round(rawLiqScore * 0.45))
      : rawLiqScore;
  const obStance: AgentVote['stance'] = !obEnabled
    ? 'NEUTRAL'
    : isCrossedBook
      ? 'VETO'
      : orderBook.dataStatus === 'UNAVAILABLE' || !hasValidTopOfBook
        ? 'NEUTRAL'
        : liqScore < 40 || orderBook.spreadBps > 35 || quantV2.adverseSelectionRisk === 'HIGH'
          ? 'VETO'
          : !hasRealBook
            ? 'NEUTRAL'
            : orderBook.imbalanceRatio > 0.28 || quantV2.vpinMicro.microPriceSkewBps >= 3.5
              ? 'BULLISH'
              : orderBook.imbalanceRatio < -0.28 || quantV2.vpinMicro.microPriceSkewBps <= -3.5
                ? 'BEARISH'
                : 'NEUTRAL';
  votes.push({
    agentId: 'ORDER_BOOK_LIQUIDITY',
    agentName: 'Order Book & Liquidity Agent',
    stance: obStance,
    score: obEnabled ? liqScore : 50,
    rationale: obEnabled
      ? isCrossedBook
        ? `L2 Sổ lệnh bất thường (Bid >= Ask) — phủ quyết khớp lệnh.`
        : orderBook.dataStatus === 'UNAVAILABLE' || !hasValidTopOfBook
          ? `L2 Order Book đang UNAVAILABLE — hạ điểm thanh khoản (${liqScore}/100) và giữ trung lập.`
          : `Imbalance=${(orderBook.imbalanceRatio * 100).toFixed(1)}%, MicroSkew=${quantV2.vpinMicro.microPriceSkewBps >= 0 ? '+' : ''}${quantV2.vpinMicro.microPriceSkewBps} bps, VPIN=${quantV2.vpinMicro.vpinScore.toFixed(2)} (${quantV2.vpinMicro.toxicityRegime}), Spread=${orderBook.spreadBps.toFixed(2)} bps, Liquidity=${liqScore}/100`
      : 'Agent đang bị tắt — không tham gia biểu quyết thanh khoản.',
  });

  // Market Regime Agent vote (enriched with Garman-Klass realized volatility regime)
  const regimeStance: AgentVote['stance'] = !regimeEnabled
    ? 'NEUTRAL'
    : regime === 'PANIC_MARKET' || regime === 'LIQUIDITY_CRISIS' || regime === 'UNKNOWN_REGIME'
      ? 'VETO'
      : regime.includes('BULL') || regime === 'BREAKOUT'
        ? 'BULLISH'
        : regime.includes('BEAR')
          ? 'BEARISH'
          : 'NEUTRAL';
  votes.push({
    agentId: 'MARKET_REGIME',
    agentName: 'Market Regime Agent',
    stance: regimeStance,
    score: !regimeEnabled ? 50 : regimeStance === 'VETO' ? 25 : 72,
    rationale: regimeEnabled
      ? `Chế độ thị trường: ${regime} · Garman-Klass=${quantV2.garmanKlass.volRegime} (${quantV2.garmanKlass.expansionRatio}x, AnnVol=${quantV2.garmanKlass.annualizedVolPct}%, Vol24h=${ticker.volatility24hPct.toFixed(2)}%)`
      : 'Agent đang bị tắt — bỏ qua đánh giá chế độ thị trường.',
  });

  // Quant AI Agent vote — powered by Adaptive Confluence Alpha v6 + Quant V2 (Kalman + CUSUM + Squeeze + Bayesian)
  const quantV2AlignedBonus =
    quantAlpha &&
    ((quantAlpha.direction === 'LONG' && quantV2.institutionalSignalBias === 'BULLISH') ||
      (quantAlpha.direction === 'SHORT' && quantV2.institutionalSignalBias === 'BEARISH'))
      ? 4
      : 0;
  const quantEdge = quantAlpha
    ? Math.max(0, Math.min(98, quantAlpha.confluenceScore + quantV2AlignedBonus))
    : 50;
  const confluenceDiff = quantAlpha ? Math.abs(quantAlpha.bullScore - quantAlpha.bearScore) : 0;
  const quantStance: AgentVote['stance'] = !quantAlpha
    ? 'NEUTRAL'
    : quantAlpha.shockVeto
      ? 'VETO'
      : quantAlpha.direction === 'LONG'
        ? 'BULLISH'
        : quantAlpha.direction === 'SHORT'
          ? 'BEARISH'
          : quantAlpha.confluenceScore >= 70 &&
              confluenceDiff >= 18 &&
              quantAlpha.htfAlignment !== 'COUNTER_TREND' &&
              quantV2.institutionalSignalBias !== 'NEUTRAL'
            ? quantV2.institutionalSignalBias === 'BULLISH'
              ? 'BULLISH'
              : 'BEARISH'
            : 'NEUTRAL';
  const htfTag = quantAlpha?.htfAlignment ? `, 4H=${quantAlpha.htfAlignment}` : '';
  const sleeveTag = quantAlpha?.activeSleeve ?? quantAlpha?.regimeMode ?? 'STANDBY';
  const bayesTag = telemetry ? `, BayesWin=${telemetry.bayesianWinProbPct.toFixed(1)}%, Squeeze=${telemetry.squeezeState}` : '';
  votes.push({
    agentId: 'QUANT_AI',
    agentName: 'Quant AI Agent',
    stance: quantStance,
    score: quantEdge,
    rationale: quantAlpha
      ? `Adaptive Alpha v6 (${sleeveTag}): Confluence=${quantAlpha.confluenceScore}/100 (${quantAlpha.passedFactors}/${quantAlpha.totalFactors} factors${htfTag}${bayesTag}), Kalman=${quantV2.kalman.regimeSignal} (${quantV2.kalman.velocityPctPerBar >= 0 ? '+' : ''}${quantV2.kalman.velocityPctPerBar}%/bar), CUSUM=${quantV2.cusum.breakSignal}, EV=${(quantAlpha.expectedValueR ?? 0) >= 0 ? '+' : ''}${quantAlpha.expectedValueR ?? 0}R.`
      : 'Agent đang bị tắt — không tham gia biểu quyết định lượng.',
  });

  // Fundamental & Sentiment Agents (Spot CVD vs Futures OI-Funding Squeeze awareness)
  const fundamentalScore = ticker.volume24hUsd > 50_000_000 ? 78 : 55;
  const baseSentimentScore =
    fundingCrowdFuel === 'LONG_SQUEEZE_RISK'
      ? 40
      : fundingCrowdFuel === 'SHORT_SQUEEZE_FUEL'
        ? 75
        : ticker.fundingRatePct !== null && Math.abs(ticker.fundingRatePct) > 0.08
          ? 42
          : 62;
  const sentimentScore =
    spotOiPre.regime === 'ORGANIC_SPOT_BREAKOUT' || spotOiPre.regime === 'SPOT_ABSORPTION'
      ? Math.min(88, baseSentimentScore + 14)
      : spotOiPre.regime === 'ORGANIC_SPOT_SELLOFF'
        ? 38
        : spotOiPre.regime === 'LEVERAGED_PUMP_TRAP'
          ? 34
          : baseSentimentScore;
  const sentimentStance: AgentVote['stance'] = !sentEnabled
    ? 'NEUTRAL'
    : spotOiPre.regime === 'ORGANIC_SPOT_BREAKOUT' ||
        spotOiPre.regime === 'SHORT_SQUEEZE_FUEL' ||
        spotOiPre.regime === 'SPOT_ABSORPTION'
      ? 'BULLISH'
      : spotOiPre.regime === 'ORGANIC_SPOT_SELLOFF'
        ? 'BEARISH'
        : 'NEUTRAL';
  votes.push({
    agentId: 'FUNDAMENTAL_RESEARCH',
    agentName: 'Fundamental & Token Agent',
    stance: !fundEnabled ? 'NEUTRAL' : ticker.tradingStatus === 'TRADING' ? 'NEUTRAL' : 'VETO',
    score: fundEnabled ? fundamentalScore : 50,
    rationale: fundEnabled
      ? `Trạng thái sàn=${ticker.tradingStatus}, KL 24h=$${(ticker.volume24hUsd / 1e6).toFixed(1)}M (${ticker.exchange}).`
      : 'Agent đang bị tắt.',
  });
  const onChainStance: AgentVote['stance'] = !onChainEnabled
    ? 'NEUTRAL'
    : whaleFlowPre.phase === 'EARLY_IGNITION_PUMP' ||
        whaleFlowPre.phase === 'SHARK_ACCUMULATION' ||
        whaleFlowPre.phase === 'STOP_HUNT_FLUSH'
      ? 'BULLISH'
      : whaleFlowPre.phase === 'SPOOF_PUMP_TRAP' ||
          whaleFlowPre.phase === 'WHALE_DISTRIBUTION' ||
          whaleFlowPre.phase === 'COORDINATED_DUMP'
        ? 'BEARISH'
        : 'NEUTRAL';
  const onChainScore = !onChainEnabled
    ? 50
    : whaleFlowPre.phase === 'SPOOF_PUMP_TRAP'
      ? Math.max(15, 100 - whaleFlowPre.manipulationRiskScore)
      : whaleFlowPre.smartMoneyScore;
  votes.push({
    agentId: 'ON_CHAIN_INTELLIGENCE',
    agentName: 'Whale & On-Chain Flow Agent',
    stance: onChainStance,
    score: onChainScore,
    rationale: onChainEnabled
      ? `${whaleFlowPre.phase} (SmartMoney ${whaleFlowPre.smartMoneyScore}/100, SpoofRisk ${whaleFlowPre.manipulationRiskScore}/100) — ${whaleFlowPre.rationale}`
      : 'Agent đang bị tắt.',
  });
  votes.push({
    agentId: 'NEWS_SENTIMENT',
    agentName: 'Sentiment & Funding Agent',
    stance: sentimentStance,
    score: sentEnabled ? sentimentScore : 50,
    rationale: !sentEnabled
      ? 'Agent đang bị tắt.'
      : spotOiPre.regime === 'LEVERAGED_PUMP_TRAP'
        ? spotOiPre.rationale
        : spotOiPre.regime === 'ORGANIC_SPOT_BREAKOUT' ||
            spotOiPre.regime === 'SHORT_SQUEEZE_FUEL' ||
            spotOiPre.regime === 'LONG_LIQUIDATION_FLUSH' ||
            spotOiPre.regime === 'SPOT_ABSORPTION' ||
            spotOiPre.regime === 'ORGANIC_SPOT_SELLOFF'
          ? spotOiPre.rationale
          : ticker.fundingRatePct !== null
            ? `Funding thực tế=${ticker.fundingRatePct.toFixed(4)}% · SpotCVD=${spotOiPre.spotCvdDeltaPct !== null ? `${spotOiPre.spotCvdDeltaPct}%` : 'N/A'} (cân bằng).`
            : `SpotCVD=${spotOiPre.spotCvdDeltaPct !== null ? `${spotOiPre.spotCvdDeltaPct}%` : 'N/A'} · Spot 1x.`,
  });

  // Strategy Validation & Empirical Backtest Survival Agent vote
  const candidateStratName =
    quantAlpha && quantAlpha.direction !== 'NO_TRADE'
      ? `Adaptive Confluence Alpha v6 (${quantAlpha.activeSleeve ?? quantAlpha.regimeMode})`
      : bestEmpiricalStrategy?.label ?? `Multi-Agent ${regime}`;
  const liveStrategyHealth = resolveStrategyHealthForReport(
    strategyPruningReport,
    candidateStratName,
    ticker.symbol,
  );
  const empiricalLosingAll = Boolean(
    empiricalBestResult?.allLosingRegime &&
      empiricalBestResult.totalTrades >= 4 &&
      empiricalBestResult.profitFactor < 0.95 &&
      empiricalBestResult.netProfitUsd < 0,
  );

  if (stratValEnabled) {
    const stratValScore = empiricalLosingAll
      ? 22
      : empiricalBestResult && empiricalBestResult.totalTrades >= 3
        ? Math.max(25, Math.min(94, Math.round(45 + empiricalBestResult.profitFactor * 20)))
        : quantAlpha
          ? Math.min(88, Math.max(45, quantAlpha.confluenceScore))
          : 60;
    const stratValStance: AgentVote['stance'] = empiricalLosingAll
      ? 'VETO'
      : quantAlpha && quantAlpha.direction !== 'NO_TRADE' && quantAlpha.confluenceScore >= 72
        ? quantAlpha.direction === 'LONG'
          ? 'BULLISH'
          : 'BEARISH'
        : 'NEUTRAL';
    votes.push({
      agentId: 'STRATEGY_VALIDATION',
      agentName: 'Strategy Validation Agent',
      stance: stratValStance,
      score: stratValScore,
      rationale: empiricalLosingAll
        ? `VETO thực nghiệm: Toàn bộ mô hình Backtest trên ${ticker.symbol} đều lỗ (PF=${empiricalBestResult?.profitFactor.toFixed(2)}, Net=$${empiricalBestResult?.netProfitUsd.toFixed(2)}) — tự động loại bỏ cặp/pha thua lỗ.`
        : empiricalBestResult && empiricalBestResult.totalTrades >= 3
          ? `Kiểm định Walk-Forward/Backtest (${bestEmpiricalStrategy?.id ?? empiricalBestResult.id}): PF=${empiricalBestResult.profitFactor.toFixed(2)}, Win=${empiricalBestResult.winRatePct}%, Net=$${empiricalBestResult.netProfitUsd.toFixed(2)} (${empiricalBestResult.totalTrades} lệnh).`
          : `Kiểm định chi phí phí/trượt giá & cấu trúc chiến lược (${candidateStratName}).`,
    });
  }

  // AI Performance & Self-Pruning Monitor Agent vote
  if (aiPerfEnabled) {
    const pfLabel =
      strategyPruningReport?.overallProfitFactor !== null &&
      strategyPruningReport?.overallProfitFactor !== undefined
        ? strategyPruningReport.overallProfitFactor.toFixed(2)
        : 'N/A';
    const aiPerfStance: AgentVote['stance'] = liveStrategyHealth.blockedReason ? 'VETO' : 'NEUTRAL';
    const aiPerfScore = liveStrategyHealth.blockedReason
      ? 18
      : liveStrategyHealth.strategyStatus === 'ELITE_ALPHA'
        ? 92
        : liveStrategyHealth.strategyStatus === 'THROTTLED'
          ? 44
          : 72;
    votes.push({
      agentId: 'AI_PERFORMANCE',
      agentName: 'AI Performance Monitor',
      stance: aiPerfStance,
      score: aiPerfScore,
      rationale: liveStrategyHealth.blockedReason
        ? `VETO Self-Pruning: ${liveStrategyHealth.blockedReason}`
        : strategyPruningReport && strategyPruningReport.totalClosedTrades > 0
          ? `Sức khỏe chiến lược ${liveStrategyHealth.strategyStatus} (Scale ${liveStrategyHealth.kellyScaleMultiplier}x) · Portfolio PF=${pfLabel}, Win=${strategyPruningReport.overallWinRatePct ?? 0}%, Đã loại ${strategyPruningReport.prunedStrategyIds.length} chiến lược & ${strategyPruningReport.prunedSymbols.length} cặp.`
          : 'Khởi động giám sát hiệu suất thực tế — ưu tiên chất lượng lệnh & bảo toàn vốn.',
    });
  }

  // Conflict Detection (only treat true core/regime conflicts as blocking, not mild resting L2 walls)
  const bullVotes = votes.filter((v) => v.stance === 'BULLISH').length;
  const bearVotes = votes.filter((v) => v.stance === 'BEARISH').length;
  const vetos = votes.filter((v) => v.stance === 'VETO');
  const coreBullBearConflict =
    (techStance === 'BULLISH' && quantStance === 'BEARISH') ||
    (techStance === 'BEARISH' && quantStance === 'BULLISH');
  const extremeBookAgainstBull = obStance === 'BEARISH' && orderBook.imbalanceRatio <= -0.45;
  const extremeBookAgainstBear = obStance === 'BULLISH' && orderBook.imbalanceRatio >= 0.45;

  if (coreBullBearConflict || (bullVotes > 0 && bearVotes > 0 && bullVotes === bearVotes)) {
    conflicts.push(
      `Xung đột tín hiệu giữa nhóm Bullish (${bullVotes} agent) và Bearish (${bearVotes} agent).`,
    );
  }
  if (!tickerReport.valid || !ohlcvReport.valid || isCrossedBook) {
    conflicts.push(
      `Cảnh báo Data Integrity: ${[...tickerReport.anomalies, ...ohlcvReport.anomalies, ...(isCrossedBook ? ['Sổ lệnh L2 Bid >= Ask bị chéo giá'] : [])].join(', ')}`,
    );
  }
  if (vetos.length > 0) {
    conflicts.push(`Veto từ: ${vetos.map((v) => v.agentName).join(', ')}`);
  }

  // Master Orchestrator Direction Synthesis (weighted consensus without resting L2 noise deadlock)
  let direction: OrderSide | 'NO_TRADE' = 'NO_TRADE';
  const riskAgentEnabled = isAgentEnabled('RISK_MANAGEMENT');

  if (
    vetos.length === 0 &&
    tickerReport.valid &&
    ohlcvReport.valid &&
    dataIntegrityEnabled &&
    marketDataEnabled &&
    !coreBullBearConflict
  ) {
    const netBullVotes = bullVotes - bearVotes;
    const quantLongSupported =
      quantAlpha?.direction === 'LONG' &&
      techStance !== 'BEARISH' &&
      !extremeBookAgainstBull;
    const quantShortSupported =
      ticker.marketType !== 'SPOT' &&
      quantAlpha?.direction === 'SHORT' &&
      techStance !== 'BULLISH' &&
      !extremeBookAgainstBear;

    if ((bullVotes >= 2 && (bearVotes === 0 || netBullVotes >= 1) && !extremeBookAgainstBull) || quantLongSupported) {
      direction = 'LONG';
    } else if (
      ticker.marketType !== 'SPOT' &&
      ((bearVotes >= 2 && (bullVotes === 0 || -netBullVotes >= 1) && !extremeBookAgainstBear) || quantShortSupported)
    ) {
      direction = 'SHORT';
    }
  }

  const entry = ticker.lastPrice;
  const atr = Math.max(indicators.atr14, entry * 0.01);
  const alphaActive = quantAlpha && quantAlpha.direction === direction && direction !== 'NO_TRADE';
  const stopDist = atr * (alphaActive ? quantAlpha.stopAtrMult : 1.5);
  const tpDist = alphaActive
    ? Math.max(atr * quantAlpha.tpAtrMult, stopDist * Math.max(1.6, riskConfig.minRiskReward))
    : stopDist * Math.max(1.8, riskConfig.minRiskReward);

  const roundPx = (val: number) => Number(val.toFixed(pxDec));
  const rawStopLoss =
    direction === 'SHORT'
      ? roundPx(entry + stopDist)
      : roundPx(Math.max(entry * 0.5, entry - stopDist));
  const rawTp2 =
    direction === 'SHORT'
      ? roundPx(Math.max(entry * 0.1, entry - tpDist))
      : roundPx(entry + tpDist);

  const radar = computeLiquidationRadar({
    candles,
    orderBook,
    ticker,
    atr14: atr,
    riskConfig,
  });

  const radarOptimization =
    direction === 'NO_TRADE'
      ? null
      : optimizeSlTpWithLiquidationRadar({
          side: direction,
          entryPrice: entry,
          stopLoss: rawStopLoss,
          takeProfit: rawTp2,
          atr14: atr,
          minRiskReward: riskConfig.minRiskReward,
          radar,
        });

  const stopLoss = radarOptimization ? radarOptimization.stopLoss : rawStopLoss;
  const tp2 = radarOptimization ? radarOptimization.takeProfit : rawTp2;
  const finalTpDist = Math.abs(tp2 - entry);
  const tp1 =
    direction === 'SHORT'
      ? roundPx(Math.max(entry * 0.2, entry - finalTpDist * 0.65))
      : roundPx(entry + finalTpDist * 0.65);

  const rawLeverage = ticker.marketType === 'SPOT' ? 1 : Math.min(riskConfig.defaultLeverage, riskConfig.maxLeverage);
  const combinedLeverageCap = Math.min(
    spotOiPre.leverageCapMultiplier,
    whaleFlowPre.leverageCapMultiplier,
  );
  const leverage =
    ticker.marketType === 'SPOT'
      ? 1
      : Math.max(1, Math.round(rawLeverage * combinedLeverageCap));
  const signalId = `SIG-${ticker.symbol.replace(/[^A-Z0-9]/g, '')}-${now.getTime()}`;

  const htfAligned =
    quantAlpha?.htfAlignment === 'ALIGNED_BULL' || quantAlpha?.htfAlignment === 'ALIGNED_BEAR';
  const hurstSnapshot = computeHurstRegime(candles);
  const slDistSafe = Math.max(1e-9, Math.abs(entry - stopLoss));
  const nominalRiskReward = Number((Math.abs(tp2 - entry) / slDistSafe).toFixed(2));

  const htfProbShift =
    htfAligned ? 0.04 : quantAlpha?.htfAlignment === 'COUNTER_TREND' ? -0.08 : 0;
  const quantV2Shift =
    (direction === 'LONG' && quantV2.institutionalSignalBias === 'BULLISH') ||
    (direction === 'SHORT' && quantV2.institutionalSignalBias === 'BEARISH')
      ? 0.03
      : (direction === 'LONG' && quantV2.institutionalSignalBias === 'BEARISH') ||
          (direction === 'SHORT' && quantV2.institutionalSignalBias === 'BULLISH')
        ? -0.05
        : 0;
  const fundingFuelShift =
    direction === 'LONG' && spotOiPre.regime === 'LEVERAGED_PUMP_TRAP'
      ? -0.055
      : direction === 'SHORT' && spotOiPre.regime === 'LONG_LIQUIDATION_FLUSH'
        ? -0.045
        : direction === 'LONG' &&
            (spotOiPre.regime === 'ORGANIC_SPOT_BREAKOUT' ||
              spotOiPre.regime === 'SHORT_SQUEEZE_FUEL' ||
              spotOiPre.regime === 'SPOT_ABSORPTION')
          ? 0.032
          : direction === 'SHORT' && spotOiPre.regime === 'ORGANIC_SPOT_SELLOFF'
            ? 0.032
            : direction === 'LONG' && fundingCrowdFuel === 'SHORT_SQUEEZE_FUEL'
              ? 0.025
              : direction === 'LONG' && fundingCrowdFuel === 'LONG_SQUEEZE_RISK'
                ? -0.025
                : direction === 'SHORT' && fundingCrowdFuel === 'LONG_SQUEEZE_RISK'
                  ? 0.02
                  : 0;
  const whaleFlowShift =
    direction === 'LONG' &&
    (whaleFlowPre.phase === 'EARLY_IGNITION_PUMP' || whaleFlowPre.phase === 'SHARK_ACCUMULATION')
      ? 0.03
      : direction === 'SHORT' &&
          (whaleFlowPre.phase === 'COORDINATED_DUMP' || whaleFlowPre.phase === 'WHALE_DISTRIBUTION')
        ? 0.028
        : direction === 'LONG' &&
            (whaleFlowPre.phase === 'SPOOF_PUMP_TRAP' ||
              whaleFlowPre.phase === 'COORDINATED_DUMP' ||
              whaleFlowPre.phase === 'WHALE_DISTRIBUTION')
          ? -0.06
          : direction === 'LONG' && whaleFlowPre.phase === 'RETAIL_FOMO_CHASE'
            ? -0.03
            : 0;
  const analogShift =
    analogMemorySummary &&
    analogMemorySummary.resolvedCount >= 3 &&
    analogMemorySummary.analogWinRatePct !== null &&
    analogMemorySummary.avgSimilarityPct >= 55
      ? Math.max(-0.04, Math.min(0.04, ((analogMemorySummary.analogWinRatePct - 50) / 100) * 0.14))
      : 0;

  const l2SlopeShift =
    hasRealBook && quantV2.vpinMicro.bookDepthSlopeRatio > 0
      ? (direction === 'LONG' &&
          quantV2.vpinMicro.bookDepthSlopeRatio >= 1.35 &&
          quantV2.vpinMicro.microPriceSkewBps >= 0.5) ||
        (direction === 'SHORT' &&
          quantV2.vpinMicro.bookDepthSlopeRatio <= 0.74 &&
          quantV2.vpinMicro.microPriceSkewBps <= -0.5)
        ? 0.02
        : (direction === 'LONG' &&
              quantV2.vpinMicro.bookDepthSlopeRatio <= 0.65 &&
              quantV2.vpinMicro.microPriceSkewBps <= -0.8) ||
            (direction === 'SHORT' &&
              quantV2.vpinMicro.bookDepthSlopeRatio >= 1.54 &&
              quantV2.vpinMicro.microPriceSkewBps >= 0.8)
          ? -0.025
          : 0
      : 0;

  const baseProbFromConfluence = quantAlpha
    ? 0.45 + ((quantAlpha.confluenceScore - 50) / 100) * 0.36
    : Math.min(0.68, (techScore * 0.35 + liqScore * 0.25 + quantEdge * 0.25 + dataQualityScore * 0.15) / 138);
  const blendedBaseProb = telemetry
    ? baseProbFromConfluence * 0.55 + (telemetry.bayesianWinProbPct / 100) * 0.45
    : baseProbFromConfluence;
  const estWinProb = Math.max(
    0.3,
    Math.min(
      0.78,
      blendedBaseProb + htfProbShift + quantV2Shift + fundingFuelShift + whaleFlowShift + analogShift + l2SlopeShift,
    ),
  );

  const quantIntel = computeQuantIntelligenceSnapshot({
    candles,
    orderBook,
    orderBookHistory,
    recentTrades,
    positioningHistory,
    ticker,
    allTickers,
    spotCandles,
    spotTicker,
    derivCandles,
    derivTicker,
    oiHistory,
    btcCandles,
    btcTicker,
    htfAlignment: quantAlpha?.htfAlignment ?? 'NEUTRAL',
    closedOutcomes,
    winProbability: estWinProb,
    riskReward: Math.max(1.05, nominalRiskReward),
    riskConfig,
    accountEquityUsd: riskContext.accountEquityUsd,
  });
  const spotOi = quantIntel.spotOiDivergence ?? spotOiPre;
  const whaleFlow = quantIntel.whaleFlow ?? whaleFlowPre;
  const crossAssetAlpha = quantIntel.crossAssetAlpha;

  const basisConfirmation: 'SPOT_LEAD_BULL' | 'SPOT_LEAD_BEAR' | 'NEUTRAL' =
    quantIntel.crossExchangeRadar && quantIntel.crossExchangeRadar.leadMarketType === 'SPOT'
      ? quantIntel.crossExchangeRadar.leadLagSpreadBps >= 5
        ? 'SPOT_LEAD_BULL'
        : quantIntel.crossExchangeRadar.leadLagSpreadBps <= -5
          ? 'SPOT_LEAD_BEAR'
          : 'NEUTRAL'
      : 'NEUTRAL';

  if (quantAlpha?.alphaTelemetry) {
    quantAlpha.alphaTelemetry = {
      ...quantAlpha.alphaTelemetry,
      fundingCrowdFuel,
      basisConfirmation,
    };
  }

  if (
    direction !== 'NO_TRADE' &&
    analogMemorySummary &&
    analogMemorySummary.resolvedCount >= 5 &&
    analogMemorySummary.analogWinRatePct !== null &&
    analogMemorySummary.analogWinRatePct < 32 &&
    analogMemorySummary.avgSimilarityPct >= 65
  ) {
    conflicts.push(
      `Ký ức mẫu hình tương tự (${analogMemorySummary.resolvedCount} lệnh giống ${analogMemorySummary.avgSimilarityPct.toFixed(0)}%) có Win Rate thấp (${analogMemorySummary.analogWinRatePct.toFixed(1)}%).`,
    );
  }

  const crossAssetShift =
    direction === 'LONG'
      ? crossAssetAlpha?.spilloverVerdict === 'DECOUPLED_ALPHA_LEADER' ||
        crossAssetAlpha?.spilloverVerdict === 'BTC_TAILWIND_ALIGNED'
        ? 0.02
        : crossAssetAlpha?.spilloverVerdict === 'BTC_HEADWIND_TRAP'
          ? -0.03
          : 0
      : direction === 'SHORT' && crossAssetAlpha?.spilloverVerdict === 'BTC_HEADWIND_TRAP'
        ? 0.015
        : 0;
  const effectiveWinProb =
    quantIntel.conformal?.calibrationStatus === 'CONVERGED'
      ? Math.max(0.3, Math.min(0.78, quantIntel.conformal.calibratedWinProbPct / 100 + crossAssetShift * 0.5))
      : Math.max(0.3, Math.min(0.78, estWinProb + crossAssetShift));
  const effectiveSpreadBps =
    hasRealBook && Number.isFinite(orderBook.spreadBps) && orderBook.spreadBps > 0
      ? orderBook.spreadBps
      : Number.isFinite(ticker.spreadBps) && ticker.spreadBps > 0
        ? ticker.spreadBps
        : 2.0;
  const roundTripCostBps =
    DEFAULT_FEE_MODEL.takerFeeBps * 2 +
    DEFAULT_FEE_MODEL.slippageBps +
    effectiveSpreadBps * 0.5;
  const stopDistBps = entry > 0 ? (slDistSafe / entry) * 10_000 : 100;
  const costDragR = Math.max(0.03, Math.min(0.95, roundTripCostBps / Math.max(25, stopDistBps)));
  const evR = Number(
    (effectiveWinProb * nominalRiskReward - (1 - effectiveWinProb) - costDragR).toFixed(2),
  );

  if (quantIntel.crossExchangeRadar?.singleVenueOutlier) {
    conflicts.push(
      `Cảnh báo lệch giá sàn đơn lẻ (${ticker.exchange} lệch > 45 bps so với median liên sàn ${quantIntel.crossExchangeRadar.medianPrice}).`,
    );
  }

  // Post-QuantIntel Signal Verification Gate (blocks negative EV, extreme vol shock, sub-51% win prob, counter-trend, random walk chop, and toxic flow)
  if (direction !== 'NO_TRADE') {
    if (candles.length < 30) {
      conflicts.push(`Thiếu lịch sử nến (${candles.length} < 30 nến) — không đủ mẫu thống kê tin cậy.`);
      direction = 'NO_TRADE';
    } else if (quantV2.garmanKlass.volRegime === 'EXTREME_SHOCK') {
      conflicts.push(
        `Biến động Garman-Klass đang ở mức sốc cực đoan (${quantV2.garmanKlass.expansionRatio}x) — ưu tiên bảo toàn vốn.`,
      );
      direction = 'NO_TRADE';
    } else if (evR <= 0 || !quantIntel.kelly.positiveEdge) {
      conflicts.push(`Kỳ vọng toán học không dương sau phí & trượt giá (EV=${evR.toFixed(2)}R).`);
      direction = 'NO_TRADE';
    } else if (effectiveWinProb < 0.51) {
      conflicts.push(
        `Xác suất thắng định lượng (${(effectiveWinProb * 100).toFixed(1)}%) < 51.0% — không đủ lợi thế vào lệnh.`,
      );
      direction = 'NO_TRADE';
    } else if (
      quantAlpha?.htfAlignment === 'COUNTER_TREND' &&
      (quantAlpha.confluenceScore < 84 || evR < 0.25)
    ) {
      conflicts.push(
        `Tín hiệu ngược pha khung 4H (COUNTER_TREND) không đạt chuẩn Confluence ≥ 84 & EV ≥ +0.25R.`,
      );
      direction = 'NO_TRADE';
    } else if (
      quantIntel.hurst.regimeClass === 'RANDOM_WALK_NOISE' &&
      indicators.adx14 < 25 &&
      quantIntel.microstructure.squeezeState !== 'SQUEEZE_FIRING'
    ) {
      conflicts.push(
        `Thị trường nhiễu ngẫu nhiên (Hurst H=${quantIntel.hurst.hurstExponent.toFixed(2)}, ADX=${indicators.adx14.toFixed(1)} < 25) — ưu tiên đứng ngoài.`,
      );
      direction = 'NO_TRADE';
    } else if (
      direction === 'LONG' &&
      spotOi.regime === 'LEVERAGED_PUMP_TRAP' &&
      spotOi.authenticityScore <= 38
    ) {
      conflicts.push(
        `Bẫy đòn bẩy Perp (Authenticity ${spotOi.authenticityScore}/100): Spot CVD (${spotOi.spotCvdDeltaPct ?? 'N/A'}%) không xác nhận đà kéo Perp/OI — chặn FOMO Long.`,
      );
      direction = 'NO_TRADE';
    } else if (
      direction === 'SHORT' &&
      spotOi.regime === 'LONG_LIQUIDATION_FLUSH' &&
      (quantAlpha?.confluenceScore ?? 50) < 85
    ) {
      conflicts.push(
        `Quét thanh lý Long (OI ${spotOi.oiChangePct ?? 0}%) kèm Spot giữ giá (${spotOi.spotCvdDeltaPct ?? 'N/A'}%) — chặn bán đuổi đáy.`,
      );
      direction = 'NO_TRADE';
    } else if (
      direction === 'LONG' &&
      (whaleFlow.phase === 'SPOOF_PUMP_TRAP' ||
        whaleFlow.phase === 'COORDINATED_DUMP' ||
        (whaleFlow.phase === 'WHALE_DISTRIBUTION' && whaleFlow.manipulationRiskScore >= 65))
    ) {
      conflicts.push(
        `Cảnh báo Bơm/Xả Cá Mập (${whaleFlow.phase} · Risk ${whaleFlow.manipulationRiskScore}/100): ${whaleFlow.rationale}`,
      );
      direction = 'NO_TRADE';
    } else if (
      direction === 'SHORT' &&
      whaleFlow.phase === 'STOP_HUNT_FLUSH' &&
      (quantAlpha?.confluenceScore ?? 50) < 85
    ) {
      conflicts.push(
        `Quét thanh lý Stop-Hunt kèm dòng tiền lớn hấp thụ đáy (${whaleFlow.phase}) — chặn Auto Short đuổi đáy.`,
      );
      direction = 'NO_TRADE';
    } else if (
      direction === 'LONG' &&
      crossAssetAlpha?.spilloverVerdict === 'BTC_HEADWIND_TRAP' &&
      (crossAssetAlpha.betaToBtc ?? 0) >= 0.85 &&
      spotOi.regime !== 'ORGANIC_SPOT_BREAKOUT' &&
      (quantAlpha?.confluenceScore ?? 50) < 86
    ) {
      conflicts.push(
        `Bẫy Gió Ngược BTC (${crossAssetAlpha.summary}) — chặn LONG nhạy Beta cao khi BTC suy yếu.`,
      );
      direction = 'NO_TRADE';
    } else if (
      quantV2.vpinMicro.toxicityRegime === 'TOXIC_FLOW' &&
      quantV2.vpinMicro.bucketCount >= 6 &&
      quantV2.adverseSelectionRisk === 'HIGH' &&
      ((direction === 'LONG' && quantV2.vpinMicro.microPriceSkewBps < -15) ||
        (direction === 'SHORT' && quantV2.vpinMicro.microPriceSkewBps > 15))
    ) {
      conflicts.push(
        `Dòng lệnh độc hại ngược hướng (VPIN=${quantV2.vpinMicro.vpinScore.toFixed(2)}, MicroSkew=${quantV2.vpinMicro.microPriceSkewBps} bps).`,
      );
      direction = 'NO_TRADE';
    } else if (liveStrategyHealth.blockedReason) {
      conflicts.push(liveStrategyHealth.blockedReason);
      direction = 'NO_TRADE';
    } else if (empiricalLosingAll && empiricalBestResult) {
      conflicts.push(
        `Tất cả mô hình Backtest thực nghiệm trên ${ticker.symbol} đều lỗ (PF=${empiricalBestResult.profitFactor.toFixed(2)}, Net=$${empiricalBestResult.netProfitUsd.toFixed(2)}) — tự động đứng ngoài bảo toàn vốn.`,
      );
      direction = 'NO_TRADE';
    }
  }

  const resolvedStrategyName =
    direction === 'NO_TRADE'
      ? 'No-Trade Capital Preservation'
      : quantAlpha && quantAlpha.direction === direction
        ? `Adaptive Confluence Alpha v6 (${quantAlpha.activeSleeve ?? quantAlpha.regimeMode})`
        : `${regime} Consensus Setup`;
  const finalStrategyHealth = resolveStrategyHealthForReport(
    strategyPruningReport,
    resolvedStrategyName,
    ticker.symbol,
  );
  if (direction !== 'NO_TRADE' && finalStrategyHealth.blockedReason) {
    conflicts.push(finalStrategyHealth.blockedReason);
    direction = 'NO_TRADE';
  }

  const councilMeta = computeCouncilMetaWeights({
    votes,
    regime,
    hurst: hurstSnapshot,
    quantV2,
    closedOutcomes,
    htfAlignment: quantAlpha?.htfAlignment,
    dataQualityScore,
    conflictsCount: conflicts.length,
    candlesHasSufficientHistory: candles.length >= 30,
  });

  const conformalScale = quantIntel.conformal?.conformalLeverageScale ?? 1;
  const empiricalPfForAlloc =
    empiricalBestResult && empiricalBestResult.totalTrades >= 3
      ? empiricalBestResult.profitFactor
      : strategyPruningReport?.overallProfitFactor ?? null;
  const dynamicAlloc =
    direction === 'NO_TRADE' || !quantAlpha
      ? { recommendedRiskPct: riskConfig.riskPerTradePct }
      : computeDynamicProfitAllocation({
          baseRiskPct: riskConfig.riskPerTradePct,
          maxRiskPct: riskConfig.maxRiskPerTradePct,
          confluenceScore: quantAlpha.confluenceScore,
          htfAlignment: quantAlpha.htfAlignment,
          winProbability: effectiveWinProb,
          expectedValueR: evR,
          conformalScale,
          spotOiLeverageCap: spotOi.leverageCapMultiplier,
          whaleLeverageCap: Math.min(
            whaleFlow.leverageCapMultiplier,
            crossAssetAlpha?.leverageCapMultiplier ?? 1,
          ),
          strategyHealthScale: finalStrategyHealth.kellyScaleMultiplier,
          portfolioLossStreak: strategyPruningReport?.consecutivePortfolioLosses ?? 0,
          empiricalProfitFactor: empiricalPfForAlloc,
        });
  const calibrationScale = liveCalibrationProfile?.adaptiveRiskMultiplier ?? 1;
  const convictionRiskPct = Number(
    Math.max(0.1, Math.min(riskConfig.maxRiskPerTradePct, dynamicAlloc.recommendedRiskPct * calibrationScale)).toFixed(2),
  );

  // Step 12: Mandatory Deterministic Risk Management Evaluation (bounded strictly <= maxRiskPerTradePct)
  const riskCheck = evaluateOrderRisk(
    {
      symbol: ticker.symbol,
      exchange: ticker.exchange,
      marketType: ticker.marketType,
      side: direction === 'SHORT' ? 'SHORT' : 'LONG',
      orderType: 'LIMIT',
      entryPrice: entry,
      stopLoss,
      takeProfit: tp2,
      leverage,
      riskPctOverride: convictionRiskPct,
      strategyName: `Multi-Agent ${regime}`,
      idempotencyKey: signalId,
      dataStatus: ticker.dataStatus,
      tradingStatus: ticker.tradingStatus,
      tickerTimestampUtc: ticker.timestampUtc,
      requireFreshTimestamp: true,
      nowMs: now.getTime(),
    },
    riskConfig,
    riskContext,
  );

  const rawConfidence = councilMeta.calibratedConfidence + (liveCalibrationProfile?.confidenceOffset ?? 0);
  const confidenceScore = Math.max(5, Math.min(99, Math.round(rawConfidence)));
  if (
    direction !== 'NO_TRADE' &&
    liveCalibrationProfile &&
    liveCalibrationProfile.blockedUtcSessions.includes(liveCalibrationProfile.currentSessionUtc)
  ) {
    conflicts.push(
      `Bộ tự hiệu chuẩn Live ghi nhận phiên UTC ${liveCalibrationProfile.currentSessionUtc} đang có hiệu suất suy giảm (${liveCalibrationProfile.currentSessionMultiplier.toFixed(2)}x size).`,
    );
  }

  let state: TradingSignal['state'] = 'ANALYZING';
  const safetyVetoReason = isCrossedBook
    ? 'L2 OrderBook bị chéo giá (bid >= ask) hoặc mất thanh khoản hợp lệ — chặn rủi ro thực thi.'
    : quantIntel.crossExchangeRadar?.singleVenueOutlier
      ? 'Lệch giá đơn sàn vượt ngưỡng liên sàn — chặn thực thi.'
      : !riskAgentEnabled
        ? 'Risk Management Agent đang tắt — fail-closed chặn vào lệnh.'
        : null;

  if (safetyVetoReason) {
    state = 'REJECTED';
    if (riskCheck.approved) {
      riskCheck.approved = false;
      riskCheck.decision = 'REJECT';
      riskCheck.recommendedQuantity = 0;
      riskCheck.reasons = [...riskCheck.reasons, safetyVetoReason];
    }
  } else if (direction === 'NO_TRADE' || !riskCheck.approved) {
    state = 'REJECTED';
  } else {
    state = 'APPROVED';
  }

  const precisionTier: TradingSignal['precisionTier'] =
    state === 'APPROVED' && confidenceScore >= 70 && conflicts.length === 0
      ? 'HIGH_CONVICTION'
      : state === 'APPROVED'
        ? 'MODERATE'
        : 'REJECTED_PRESERVE_CAPITAL';

  // --- Adversarial Multi-Robot Debate Transcript (7 structured turns) ---
  const imbalancePct = (orderBook.imbalanceRatio * 100).toFixed(1);
  const debateRounds: DebateTurn[] = [
    {
      step: 1,
      phase: 'PROPOSE',
      speakerId: 'TECHNICAL_ANALYSIS',
      speakerName: 'Technical Analysis Robot',
      speakerRole: 'Phân tích cấu trúc giá',
      targetId: 'QUANT_AI',
      targetName: 'Quant AI Robot',
      stance: techStance,
      confidenceDelta: techStance === 'NEUTRAL' ? 0 : 12,
      argument:
        techStance === 'BULLISH'
          ? `Đề xuất kịch bản LONG ${ticker.symbol}: EMA9 (${formatAssetPrice(indicators.ema9)}) > EMA21 (${formatAssetPrice(indicators.ema21)}), Supertrend BULLISH${telemetry?.divergenceSignal === 'BULLISH_DIV' ? ', Phân kỳ tăng RSI/MACD' : ''}${telemetry?.sweepSignal === 'LOW_SWEEP_RECLAIM' ? ', Sweep Reclaim đáy' : ''}${telemetry?.fvgSignal === 'BULLISH_FVG' ? ', Bullish FVG' : ''}.`
          : techStance === 'BEARISH'
            ? `Đề xuất kịch bản SHORT ${ticker.symbol}: EMA9 < EMA21 kèm động lượng MACD âm${telemetry?.divergenceSignal === 'BEARISH_DIV' ? ', Phân kỳ giảm RSI/MACD' : ''}${telemetry?.sweepSignal === 'HIGH_SWEEP_RECLAIM' ? ', Sweep Reclaim đỉnh' : ''}${telemetry?.fvgSignal === 'BEARISH_FVG' ? ', Bearish FVG' : ''}.`
            : `Cấu trúc kỹ thuật ${ticker.symbol} đang trung tính (RSI=${indicators.rsi14.toFixed(1)}), chưa có giao cắt xác nhận rõ nét.`,
      evidenceMetric: `EMA9/21 ${formatAssetPrice(indicators.ema9)}/${formatAssetPrice(indicators.ema21)} · RSI ${indicators.rsi14.toFixed(1)}`,
    },
    {
      step: 2,
      phase: 'CHALLENGE',
      speakerId: 'ORDER_BOOK_LIQUIDITY',
      speakerName: 'Order Book & Liquidity Robot',
      speakerRole: 'Phản biện thanh khoản L2',
      targetId: 'TECHNICAL_ANALYSIS',
      targetName: 'Technical Analysis Robot',
      stance: obStance,
      confidenceDelta: obStance === 'VETO' ? -25 : obStance === techStance ? 8 : -7,
      argument:
        obStance === 'VETO'
          ? `Phản đối! Thanh khoản sổ lệnh quá mỏng (${liqScore}/100) hoặc spread giãn ${orderBook.spreadBps.toFixed(2)} bps, trượt giá sẽ ăn mòn toàn bộ lợi thế kỹ thuật.`
          : techStance === 'BULLISH' && orderBook.imbalanceRatio < 0
            ? `Phản biện: Dù biểu đồ tăng, sổ lệnh L2 đang lệch phía Ask (${imbalancePct}%), cần thận trọng tường bán chặn vùng ${formatAssetPrice(entry * 1.003)}.`
            : `Kiểm chứng L2 & Radar Thanh Lý: Spread ${orderBook.spreadBps.toFixed(2)} bps (${imbalancePct}% imbalance), Stop-Hunt Risk ${radar.stopHuntRiskScore}/100 (${radarOptimization && (radarOptimization.slAdjusted || radarOptimization.tpAdjusted) ? radarOptimization.note : 'SL đặt ngoài vùng quét thanh khoản'}).`,
      evidenceMetric: `Spread ${orderBook.spreadBps.toFixed(2)} bps · LiQ Risk ${radar.stopHuntRiskScore}/100`,
    },
    {
      step: 3,
      phase: 'CHALLENGE',
      speakerId: 'MARKET_REGIME',
      speakerName: 'Market Regime Robot',
      speakerRole: 'Kiểm định bối cảnh vĩ mô',
      targetId: 'QUANT_AI',
      targetName: 'Quant AI Robot',
      stance: regimeStance,
      confidenceDelta: regimeStance === 'VETO' ? -30 : regimeStance === 'NEUTRAL' ? -6 : 9,
      argument:
        regimeStance === 'VETO'
          ? `Cảnh báo khẩn: Thị trường rơi vào chế độ ${regime} (biến động ${ticker.volatility24hPct.toFixed(2)}%), yêu cầu đình chỉ mở vị thế mới!`
          : regime === 'SIDEWAYS' || regime === 'LOW_VOLATILITY'
            ? `Phản biện: Thị trường đang ở pha ${regime}, các tín hiệu phá vỡ rất dễ thành bẫy thanh khoản (fake breakout).`
            : `Xác nhận bối cảnh ${regime} (H=${quantIntel.hurst.hurstExponent.toFixed(2)}, Squeeze=${telemetry?.squeezeState ?? 'EXPANSION'}) ủng hộ giao dịch theo xác suất cao.`,
      evidenceMetric: `Regime ${regime} · Vol24h ${ticker.volatility24hPct.toFixed(2)}%`,
    },
    {
      step: 4,
      phase: 'CHALLENGE',
      speakerId: 'NEWS_SENTIMENT',
      speakerName: 'Sentiment & Funding Robot',
      speakerRole: 'Giám sát Spot CVD, OI & Funding',
      targetId: 'STRATEGY_GENERATION',
      targetName: 'Strategy Generation Robot',
      stance:
        spotOi.regime === 'LEVERAGED_PUMP_TRAP' || spotOi.regime === 'ORGANIC_SPOT_SELLOFF' || (indicators.rsi14 > 68 && techStance === 'BULLISH')
          ? 'BEARISH'
          : spotOi.regime === 'ORGANIC_SPOT_BREAKOUT' ||
              spotOi.regime === 'SHORT_SQUEEZE_FUEL' ||
              spotOi.regime === 'SPOT_ABSORPTION' ||
              (indicators.rsi14 < 32 && techStance === 'BEARISH')
            ? 'BULLISH'
            : 'NEUTRAL',
      confidenceDelta:
        spotOi.regime === 'LEVERAGED_PUMP_TRAP'
          ? -14
          : spotOi.regime === 'ORGANIC_SPOT_BREAKOUT' || spotOi.regime === 'SHORT_SQUEEZE_FUEL'
            ? 8
            : indicators.rsi14 > 68 || indicators.rsi14 < 32
              ? -8
              : 3,
      argument:
        whaleFlow.phase !== 'BALANCED_FLOW' && whaleFlow.phase !== 'INSUFFICIENT_DATA'
          ? `${whaleFlow.rationale} ${spotOi.regime !== 'BALANCED' && spotOi.regime !== 'INSUFFICIENT_DATA' ? `| Spot-OI: ${spotOi.rationale}` : ''}`
          : spotOi.regime !== 'BALANCED' && spotOi.regime !== 'INSUFFICIENT_DATA'
            ? spotOi.rationale
            : indicators.rsi14 > 68
              ? `Phản biện quá mua: RSI14 chạm ${indicators.rsi14.toFixed(1)}, không nên FOMO mua đuổi tại đỉnh sóng — yêu cầu lùi Entry hoặc siết khối lượng.`
              : ticker.fundingRatePct !== null && Math.abs(ticker.fundingRatePct) > 0.05
                ? `Cảnh báo đòn bẩy đông đúc: Funding Rate đạt ${ticker.fundingRatePct.toFixed(4)}%, rủi ro quét thanh lý hai đầu tăng cao.`
                : `Dòng tiền Cá Mập & Spot/Perp cân bằng (Smart ${whaleFlow.smartMoneyScore}/100 · SpotCVD ${spotOi.spotCvdDeltaPct !== null ? `${spotOi.spotCvdDeltaPct}%` : 'N/A'} · ${ticker.fundingRatePct !== null ? `Funding ${ticker.fundingRatePct.toFixed(4)}%` : 'Spot 1x'}).`,
      evidenceMetric: `Whale ${whaleFlow.phase} (${whaleFlow.smartMoneyScore}/100) · SpotCVD ${spotOi.spotCvdDeltaPct !== null ? `${spotOi.spotCvdDeltaPct >= 0 ? '+' : ''}${spotOi.spotCvdDeltaPct}%` : 'N/A'}`,
    },
    {
      step: 5,
      phase: 'REBUTTAL',
      speakerId: 'QUANT_AI',
      speakerName: 'Quant AI Robot',
      speakerRole: 'Trọng tài thống kê & Chi phí',
      targetId: 'ORDER_BOOK_LIQUIDITY',
      targetName: 'Order Book & Liquidity Robot',
      stance: quantStance,
      confidenceDelta: quantEdge >= 68 ? 12 : quantEdge >= 58 ? 4 : -5,
      argument: quantAlpha && quantAlpha.direction !== 'NO_TRADE' && direction !== 'NO_TRADE'
        ? `Adaptive Confluence Alpha v6 (${sleeveTag}): Đạt ${quantAlpha.confluenceScore}/100 điểm (${quantAlpha.passedFactors}/${quantAlpha.totalFactors} nhân tố, BayesWin ${(effectiveWinProb * 100).toFixed(1)}%, Whale ${whaleFlow.phase} ${whaleFlow.smartMoneyScore}/100, Spot-OI ${spotOi.regime} ${spotOi.authenticityScore}/100), đặt SL ${quantAlpha.stopAtrMult}x ATR & kích hoạt bảo vệ hòa vốn +${quantAlpha.breakevenTriggerR}R với R:R=${riskCheck.riskRewardRatio}x.`
        : direction !== 'NO_TRADE' && quantEdge >= 65
          ? `Phản hồi & Tinh chỉnh: ADX14 đạt ${indicators.adx14.toFixed(1)} kèm Confluence ${quantAlpha?.confluenceScore ?? quantEdge}/100 (Whale ${whaleFlow.phase}, Spot-OI ${spotOi.regime}); kỳ vọng R:R=${riskCheck.riskRewardRatio}x, EV=${evR >= 0 ? '+' : ''}${evR.toFixed(2)}R.`
          : `Nhượng bộ phản biện: Confluence ${quantAlpha?.confluenceScore ?? 50}/100, Whale ${whaleFlow.phase} (Risk ${whaleFlow.manipulationRiskScore}/100) & Spot-OI ${spotOi.regime} chưa đủ đồng thuận/EV dương (${evR >= 0 ? '+' : ''}${evR.toFixed(2)}R), ưu tiên giữ vốn với SL tham chiếu ${formatAssetPrice(stopLoss)}.`,
      evidenceMetric: `Confluence ${quantAlpha?.confluenceScore ?? quantEdge}/100 · Whale ${whaleFlow.smartMoneyScore}/100 · R:R ${riskCheck.riskRewardRatio}x`,
    },
    {
      step: 6,
      phase:
        !riskAgentEnabled || !riskCheck.approved || direction === 'NO_TRADE'
          ? 'VETO'
          : 'REBUTTAL',
      speakerId: 'RISK_MANAGEMENT',
      speakerName: 'Risk Management Enforcer',
      speakerRole: 'Kiểm soát rủi ro độc lập AI',
      targetId: 'MASTER_ORCHESTRATOR',
      targetName: 'Master AI Orchestrator',
      stance:
        !riskAgentEnabled || !riskCheck.approved
          ? 'VETO'
          : 'NEUTRAL',
      confidenceDelta: !riskAgentEnabled || !riskCheck.approved ? -40 : direction === 'NO_TRADE' ? 0 : 10,
      argument: !riskAgentEnabled
        ? 'VETO BẮT BUỘC: Risk Management Agent đang tắt — hệ thống từ chối cấp quyền giao dịch.'
        : !riskCheck.approved
          ? `PHỦ QUYẾT (VETO): ${riskCheck.reasons[0] ?? 'Vi phạm giới hạn an toàn vốn.'}`
          : direction === 'NO_TRADE'
            ? `ĐỨNG NGOÀI (STANDBY): Hội đồng AI chưa có đề xuất hướng lệnh đồng thuận (${ticker.symbol}) — Risk Enforcer giữ nguyên trạng thái bảo toàn vốn.`
            : `Phê duyệt định mức ${direction}: KL=${riskCheck.recommendedQuantity} ${ticker.baseAsset} (Rủi ro ${riskCheck.estimatedRiskPct}% <= ${riskConfig.maxRiskPerTradePct}%, Ký quỹ $${riskCheck.requiredMarginUsd}, Đòn bẩy ${leverage}x).`,
      evidenceMetric:
        direction === 'NO_TRADE' && riskCheck.approved && riskAgentEnabled
          ? `STANDBY · Bảo toàn 100% vốn`
          : `Risk ${riskCheck.estimatedRiskPct}% · ${riskCheck.decision}`,
    },
    {
      step: 7,
      phase: 'VERDICT',
      speakerId: 'MASTER_ORCHESTRATOR',
      speakerName: 'Master AI Orchestrator',
      speakerRole: 'Tổng hợp kết luận cuối cùng',
      targetId: 'EXECUTION_AGENT',
      targetName: 'Execution Robot',
      stance:
        state === 'APPROVED'
          ? direction === 'LONG'
            ? 'BULLISH'
            : 'BEARISH'
          : 'VETO',
      confidenceDelta: 0,
      argument:
        state === 'APPROVED'
          ? `KẾT LUẬN ĐỒNG THUẬN (${precisionTier}): Thực thi ${direction} ${ticker.symbol} quanh ${formatAssetPrice(entry)}, SL ${formatAssetPrice(stopLoss)}, TP ${formatAssetPrice(tp2)} (R:R ${riskCheck.riskRewardRatio}x, Độ tin cậy ${confidenceScore}/100).`
          : `KẾT LUẬN BẢO TOÀN VỐN (NO_TRADE): Tạm dừng giao dịch ${ticker.symbol} vì ${conflicts[0] ?? riskCheck.reasons[0] ?? 'chưa đủ đồng thuận đa tác nhân'}.`,
      evidenceMetric: `State ${state} · Conf ${confidenceScore}/100`,
    },
  ];

  const avgBarMinutes =
    candles.length >= 2
      ? Math.max(1, Math.round((candles[candles.length - 1].timestamp - candles[0].timestamp) / Math.max(1, candles.length - 1) / 60_000))
      : 60;
  const resolvedHorizon =
    avgBarMinutes <= 15
      ? '15m – 2H Scalping/Intraday'
      : avgBarMinutes <= 60
        ? '1H – 8H Intraday'
        : '4H – 1D Swing';
  const isProbCalibrated = Boolean(
    quantIntel.conformal?.calibrationStatus === 'CONVERGED' &&
      closedOutcomes &&
      closedOutcomes.length >= 10,
  );

  const executionRoutePlan = computeSmartExecutionRoutePlan({
    orderRequest: {
      symbol: ticker.symbol,
      marketType: ticker.marketType,
      side: direction === 'SHORT' ? 'SHORT' : 'LONG',
      orderType:
        quantV2.vpinMicro.vpinScore >= 0.52 || quantIntel.hurst.regimeClass === 'TRENDING_PERSISTENT'
          ? 'LIMIT'
          : 'MARKET',
      entryPrice: entry,
      quantity: riskCheck.recommendedQuantity,
    },
    orderBook,
    quantV2,
    requestedRoute:
      quantV2.vpinMicro.vpinScore >= 0.55 || riskCheck.requiredMarginUsd >= 350
        ? 'SMART_SLICED'
        : 'DIRECT',
  });

  return {
    id: signalId,
    symbol: ticker.symbol,
    exchange: ticker.exchange,
    marketType: ticker.marketType,
    direction,
    entryRange: [roundPx(entry * 0.999), roundPx(entry * 1.001)],
    stopLoss,
    takeProfitLevels: [tp1, tp2],
    positionSizeQty: riskCheck.recommendedQuantity,
    leverage,
    riskUsd: riskCheck.estimatedRiskUsd,
    rewardUsd: Number((riskCheck.estimatedRiskUsd * riskCheck.riskRewardRatio).toFixed(2)),
    riskReward: riskCheck.riskRewardRatio,
    timeHorizon: resolvedHorizon,
    marketRegime: regime,
    technicalScore: Math.min(95, techScore),
    quantScore: quantEdge,
    liquidityScore: liqScore,
    fundamentalScore,
    sentimentScore,
    dataQualityScore,
    riskScore: riskCheck.approved ? 85 : 15,
    confidenceScore,
    calibratedProbabilityNote: isProbCalibrated
      ? `Hiệu chuẩn thực nghiệm Conformal 90% từ ${closedOutcomes?.length ?? 0} lệnh đóng (Kỳ vọng ${quantIntel.conformal?.calibratedWinProbPct ?? '--'}% [${quantIntel.conformal?.lowerBoundPct ?? '--'}–${quantIntel.conformal?.upperBoundPct ?? '--'}%]).`
      : 'Điểm tổng hợp kết hợp Conformal Interval 90% & Meta-Labeling nội bộ — tích lũy thêm tối thiểu 10 lệnh đóng để hiệu chuẩn thực nghiệm.',
    strategyName:
      direction === 'NO_TRADE'
        ? 'No-Trade Capital Preservation'
        : resolvedStrategyName,
    strategyHealthStatus: finalStrategyHealth.strategyStatus,
    empiricalProfitFactor:
      empiricalBestResult && empiricalBestResult.totalTrades >= 3
        ? Number(empiricalBestResult.profitFactor.toFixed(2))
        : strategyPruningReport?.overallProfitFactor ?? undefined,
    empiricalExpectancyUsd:
      empiricalBestResult && empiricalBestResult.totalTrades > 0
        ? Number((empiricalBestResult.netProfitUsd / empiricalBestResult.totalTrades).toFixed(2))
        : undefined,
    reasoningSummary:
      direction === 'NO_TRADE'
        ? `Không kích hoạt giao dịch do ${conflicts.length > 0 ? conflicts.join(' ') : 'chưa đủ đồng thuận đa tác nhân'}.`
        : `Đồng thuận ${direction} từ Technical (${Math.min(95, techScore)}) & Adaptive Alpha v6 (${quantEdge}/100, Sleeve ${quantAlpha?.activeSleeve ?? 'STANDBY'}${quantAlpha?.htfAlignment ? `, 4H ${quantAlpha.htfAlignment}` : ''}) · Whale ${whaleFlow.phase} (Smart ${whaleFlow.smartMoneyScore}/100 · SpoofRisk ${whaleFlow.manipulationRiskScore}/100) · Spot-OI ${spotOi.regime} (${spotOi.authenticityScore}/100) · Hurst H=${quantIntel.hurst.hurstExponent} · Kalman ${quantV2.kalman.regimeSignal} · Squeeze ${telemetry?.squeezeState ?? 'EXPANSION'}${telemetry && telemetry.divergenceSignal !== 'NONE' ? ` · ${telemetry.divergenceSignal}` : ''}${telemetry && telemetry.sweepSignal !== 'NONE' ? ` · ${telemetry.sweepSignal}` : ''} · Bayes ${(effectiveWinProb * 100).toFixed(1)}% · Route ${executionRoutePlan.routeMode} trên ${ticker.symbol}.`,
    conflictsDetected: conflicts,
    agentVotes: votes,
    debateRounds,
    precisionTier,
    dataSource: ticker.dataStatus,
    timestampUtc: nowIso,
    expiresAtUtc: expiresIso,
    state,
    riskCheck,
    quantAlpha,
    quantIntel,
    councilMeta,
    htfAlignment: quantAlpha?.htfAlignment ?? 'NEUTRAL',
    expectedValueR: evR,
    recommendedRiskPct: convictionRiskPct,
    bestEmpiricalStrategyId: bestEmpiricalStrategy?.id,
    bestEmpiricalStrategyLabel: bestEmpiricalStrategy?.label,
    analogMemorySummary,
    executionRoutePlan,
    provenance: {
      source: ticker.sourceLabel,
      exchange: ticker.exchange,
      marketType: ticker.marketType,
      symbol: ticker.symbol,
      price: ticker.lastPrice,
      quoteTimestampUtc: ticker.timestampUtc,
      dataStatus: ticker.dataStatus,
      qualityStatus:
        tickerReport.valid && ohlcvReport.valid && !isCrossedBook
          ? hasRealBook
            ? 'VERIFIED'
            : 'DEGRADED'
          : ticker.dataStatus === 'LIVE_EXCHANGE' && !isCrossedBook
            ? 'DEGRADED'
            : 'INVALID',
    },
    uncertaintyNote: isProbCalibrated
      ? `Xác suất đã hiệu chuẩn Conformal 90% dựa trên ${closedOutcomes?.length ?? 0} lệnh đóng lịch sử.`
      : 'Điểm tin cậy tổng hợp là chỉ số xếp hạng định lượng nội bộ, KHÔNG phải xác suất thắng đã hiệu chuẩn theo thực nghiệm.',
    invalidationConditions: [
      direction === 'LONG'
        ? `Giá đóng nến 1H phá xuống dưới Stop Loss (${formatAssetPrice(stopLoss)})`
        : direction === 'SHORT'
          ? `Giá đóng nến 1H vượt lên trên Stop Loss (${formatAssetPrice(stopLoss)})`
          : 'Không có đồng thuận đa tác nhân — giữ nguyên trạng thái đứng ngoài',
      'Spread sổ lệnh giãn > 35 bps hoặc feed mất đồng bộ > 30 giây',
      `Tín hiệu hết hạn vào ${expiresIso}`,
    ],
    isProbabilisticConfidenceCalibrated: isProbCalibrated,
  };
}
