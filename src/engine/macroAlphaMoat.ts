import { computeAllIndicators } from './indicators.ts';
import { getSmartPriceDecimals } from './symbolSearch.ts';
import type {
  Candle,
  ConformalCalibrationResult,
  CrossAssetRelativeAlpha,
  CrossAssetSpilloverVerdict,
  CrossExchangeBasisRadar,
  HtfAlignment,
  HurstRegimeResult,
  InstitutionalEdgeMatrix,
  InstitutionalEdgePillar,
  LiquidationRadarSnapshot,
  MarketTicker,
  MicrostructureIntel,
  OptimalAiTradePlan,
  OrderSide,
  QuantAlgorithmsV2Snapshot,
  RiskConfig,
  SpotOiFundingDivergenceSnapshot,
  TechnicalIndicators,
  WhaleCapitalFlowSnapshot,
} from './types.ts';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function inferMedianBarMs(candles: Candle[]): number {
  const deltas: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const dt = candles[i].timestamp - candles[i - 1].timestamp;
    if (Number.isFinite(dt) && dt >= 60_000 && dt <= 7 * 86_400_000) {
      deltas.push(dt);
    }
  }
  if (deltas.length === 0) return 3_600_000;
  deltas.sort((a, b) => a - b);
  return deltas[Math.floor(deltas.length / 2)];
}

/**
 * Computes Rolling BTC Beta (β), Pearson Correlation (ρ), Relative Strength (bps),
 * Idiosyncratic Alpha (α = r_asset - β * r_btc), and Macro BTC Spillover Shield verdict
 * from strictly timestamp-bucketed OHLCV series.
 */
export function computeCrossAssetRelativeAlpha(params: {
  symbol: string;
  candles: Candle[];
  btcCandles?: Candle[];
  ticker?: MarketTicker | null;
  btcTicker?: MarketTicker | null;
  spotOiDivergence?: SpotOiFundingDivergenceSnapshot;
}): CrossAssetRelativeAlpha {
  const cleanSym = (params.symbol || '').trim().toUpperCase();
  const baseAsset = cleanSym.split('/')[0] || '';
  const benchmarkSymbol = params.btcTicker?.symbol ?? 'BTC/USDT';

  const inferBtcTrend = (): 'BULLISH' | 'BEARISH' | 'NEUTRAL' => {
    const bc = params.btcCandles ?? [];
    if (bc.length >= 22) {
      const btcInd = computeAllIndicators(bc);
      const lastBtc = bc[bc.length - 1].close;
      if (
        btcInd.ema9 > btcInd.ema21 &&
        lastBtc >= btcInd.ema21 &&
        (btcInd.macd.histogram > 0 || btcInd.rsi14 > 54)
      ) {
        return 'BULLISH';
      }
      if (
        btcInd.ema9 < btcInd.ema21 &&
        lastBtc <= btcInd.ema21 &&
        (btcInd.macd.histogram < 0 || btcInd.rsi14 < 46)
      ) {
        return 'BEARISH';
      }
    }
    if (params.btcTicker) {
      if (params.btcTicker.regime.includes('BULL') || params.btcTicker.change24hPct >= 2.2) {
        return 'BULLISH';
      }
      if (params.btcTicker.regime.includes('BEAR') || params.btcTicker.change24hPct <= -2.2) {
        return 'BEARISH';
      }
    }
    return 'NEUTRAL';
  };

  const btcTrendDirection = inferBtcTrend();

  if (baseAsset === 'BTC' || baseAsset === 'WBTC') {
    const assetRet =
      params.candles.length >= 24
        ? ((params.candles[params.candles.length - 1].close -
            params.candles[Math.max(0, params.candles.length - 24)].close) /
            Math.max(1e-9, params.candles[Math.max(0, params.candles.length - 24)].close)) *
          100
        : params.ticker?.change24hPct ?? null;

    return {
      benchmarkSymbol,
      betaToBtc: 1,
      correlationToBtc: 1,
      overlapBars: params.candles.length,
      assetReturnWindowPct: assetRet !== null ? Number(assetRet.toFixed(2)) : null,
      btcReturnWindowPct: assetRet !== null ? Number(assetRet.toFixed(2)) : null,
      idiosyncraticAlphaPct: 0,
      relativeStrengthBps: 0,
      btcTrendDirection,
      spilloverVerdict: 'BENCHMARK_SELF',
      leverageCapMultiplier: 1,
      confidenceAdjustment: 0,
      summary: `${cleanSym} là tài sản chuẩn dẫn dắt vĩ mô (β=1.00 · Xu hướng BTC: ${btcTrendDirection}).`,
    };
  }

  const assetCandles = params.candles;
  const btcCandles = params.btcCandles ?? [];
  if (assetCandles.length < 16 || btcCandles.length < 16) {
    return {
      benchmarkSymbol,
      betaToBtc: null,
      correlationToBtc: null,
      overlapBars: 0,
      assetReturnWindowPct: null,
      btcReturnWindowPct: null,
      idiosyncraticAlphaPct: null,
      relativeStrengthBps: null,
      btcTrendDirection,
      spilloverVerdict: 'INSUFFICIENT_DATA',
      leverageCapMultiplier: 1,
      confidenceAdjustment: 0,
      summary: `Chưa đủ dữ liệu nến đồng bộ với ${benchmarkSymbol} để đo Beta & Spillover Alpha.`,
    };
  }

  const bucketMs = Math.max(inferMedianBarMs(assetCandles), inferMedianBarMs(btcCandles));
  const toMap = (series: Candle[]) => {
    const map = new Map<number, number>();
    for (const c of series) {
      if (!Number.isFinite(c.timestamp) || !Number.isFinite(c.close) || c.close <= 0) continue;
      map.set(Math.round(c.timestamp / bucketMs) * bucketMs, c.close);
    }
    return map;
  };

  const mapA = toMap(assetCandles);
  const mapB = toMap(btcCandles);
  const commonTs = [...mapA.keys()].filter((ts) => mapB.has(ts)).sort((a, b) => a - b);

  const alignedPairs: Array<{ a: number; b: number }> = [];
  for (const ts of commonTs.slice(-72)) {
    const ca = mapA.get(ts)!;
    const cb = mapB.get(ts)!;
    alignedPairs.push({ a: ca, b: cb });
  }

  if (alignedPairs.length < 15) {
    return {
      benchmarkSymbol,
      betaToBtc: null,
      correlationToBtc: null,
      overlapBars: alignedPairs.length,
      assetReturnWindowPct: null,
      btcReturnWindowPct: null,
      idiosyncraticAlphaPct: null,
      relativeStrengthBps: null,
      btcTrendDirection,
      spilloverVerdict: 'INSUFFICIENT_DATA',
      leverageCapMultiplier: 1,
      confidenceAdjustment: 0,
      summary: `Số nến trùng khớp timestamp với BTC (${alignedPairs.length} < 15) chưa đủ đo Beta đáng tin cậy.`,
    };
  }

  const retA: number[] = [];
  const retB: number[] = [];
  for (let i = 1; i < alignedPairs.length; i += 1) {
    retA.push(Math.log(alignedPairs[i].a / alignedPairs[i - 1].a));
    retB.push(Math.log(alignedPairs[i].b / alignedPairs[i - 1].b));
  }

  const n = retA.length;
  const meanA = retA.reduce((s, x) => s + x, 0) / n;
  const meanB = retB.reduce((s, x) => s + x, 0) / n;
  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = retA[i] - meanA;
    const db = retB[i] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }

  const rawBeta = varB > 1e-12 ? cov / varB : 1;
  const betaToBtc = Number(clamp(rawBeta, -1.5, 3.5).toFixed(2));
  const denomCorr = Math.sqrt(varA * varB);
  const correlationToBtc = denomCorr > 1e-12 ? Number(clamp(cov / denomCorr, -1, 1).toFixed(3)) : 0;

  const winLookback = Math.min(24, alignedPairs.length);
  const startPair = alignedPairs[alignedPairs.length - winLookback];
  const endPair = alignedPairs[alignedPairs.length - 1];
  const assetReturnWindowPct = Number((((endPair.a - startPair.a) / startPair.a) * 100).toFixed(2));
  const btcReturnWindowPct = Number((((endPair.b - startPair.b) / startPair.b) * 100).toFixed(2));
  const idiosyncraticAlphaPct = Number(
    (assetReturnWindowPct - betaToBtc * btcReturnWindowPct).toFixed(2),
  );
  const relativeStrengthBps = Math.round((assetReturnWindowPct - btcReturnWindowPct) * 100);

  const spotConfirmBull =
    params.spotOiDivergence?.regime === 'ORGANIC_SPOT_BREAKOUT' ||
    params.spotOiDivergence?.regime === 'SHORT_SQUEEZE_FUEL' ||
    params.spotOiDivergence?.regime === 'SPOT_ABSORPTION';

  let spilloverVerdict: CrossAssetSpilloverVerdict = 'CORRELATED_NEUTRAL';
  if (
    assetReturnWindowPct > 0.6 &&
    idiosyncraticAlphaPct >= 1.2 &&
    (btcReturnWindowPct <= 0.25 || correlationToBtc < 0.48 || spotConfirmBull)
  ) {
    spilloverVerdict = 'DECOUPLED_ALPHA_LEADER';
  } else if (
    btcTrendDirection === 'BEARISH' &&
    btcReturnWindowPct <= -1.0 &&
    betaToBtc >= 0.72 &&
    idiosyncraticAlphaPct < 0.8
  ) {
    spilloverVerdict = 'BTC_HEADWIND_TRAP';
  } else if (
    btcTrendDirection === 'BULLISH' &&
    btcReturnWindowPct >= 0.8 &&
    correlationToBtc >= 0.45 &&
    idiosyncraticAlphaPct >= -0.6
  ) {
    spilloverVerdict = 'BTC_TAILWIND_ALIGNED';
  }

  let leverageCapMultiplier = 1;
  let confidenceAdjustment = 0;
  if (spilloverVerdict === 'BTC_HEADWIND_TRAP') {
    leverageCapMultiplier = 0.65;
    confidenceAdjustment = -10;
  } else if (spilloverVerdict === 'DECOUPLED_ALPHA_LEADER') {
    leverageCapMultiplier = 1;
    confidenceAdjustment = 6;
  } else if (spilloverVerdict === 'BTC_TAILWIND_ALIGNED') {
    leverageCapMultiplier = betaToBtc > 1.75 ? 0.85 : 1;
    confidenceAdjustment = 4;
  } else if (Math.abs(betaToBtc) > 1.75) {
    leverageCapMultiplier = 0.8;
  }

  const summary =
    spilloverVerdict === 'DECOUPLED_ALPHA_LEADER'
      ? `Dẫn dắt tách pha BTC: α=${idiosyncraticAlphaPct >= 0 ? '+' : ''}${idiosyncraticAlphaPct}% (β=${betaToBtc}, ρ=${correlationToBtc.toFixed(2)}, RS=${relativeStrengthBps >= 0 ? '+' : ''}${relativeStrengthBps} bps).`
      : spilloverVerdict === 'BTC_HEADWIND_TRAP'
        ? `Cảnh báo gió ngược BTC (${btcReturnWindowPct}%): ${cleanSym} có β=${betaToBtc} (ρ=${correlationToBtc.toFixed(2)}), α=${idiosyncraticAlphaPct}% — rủi ro sập lây khi BTC suy yếu.`
        : spilloverVerdict === 'BTC_TAILWIND_ALIGNED'
          ? `Thuận gió BTC (${btcReturnWindowPct >= 0 ? '+' : ''}${btcReturnWindowPct}%): β=${betaToBtc}, α=${idiosyncraticAlphaPct >= 0 ? '+' : ''}${idiosyncraticAlphaPct}% hỗ trợ tiếp diễn xu hướng.`
          : `Đồng biến trung tính với BTC (β=${betaToBtc}, ρ=${correlationToBtc.toFixed(2)}, α=${idiosyncraticAlphaPct >= 0 ? '+' : ''}${idiosyncraticAlphaPct}%).`;

  return {
    benchmarkSymbol,
    betaToBtc,
    correlationToBtc,
    overlapBars: alignedPairs.length,
    assetReturnWindowPct,
    btcReturnWindowPct,
    idiosyncraticAlphaPct,
    relativeStrengthBps,
    btcTrendDirection,
    spilloverVerdict,
    leverageCapMultiplier,
    confidenceAdjustment,
    summary,
  };
}

function pillarStatusFromScore(score: number): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  if (score >= 16) return 'BULLISH';
  if (score <= -16) return 'BEARISH';
  return 'NEUTRAL';
}

/**
 * Unifies all 8 quantitative, microstructure, whale, macro BTC spillover & conformal pillars
 * into a single deterministic decision matrix + 1-click optimal execution trade plan.
 */
export function computeInstitutionalEdgeMatrix(params: {
  ticker?: MarketTicker | null;
  candles: Candle[];
  indicators?: TechnicalIndicators | null;
  htfAlignment?: HtfAlignment;
  hurst: HurstRegimeResult;
  microstructure: MicrostructureIntel;
  quantV2: QuantAlgorithmsV2Snapshot;
  conformal: ConformalCalibrationResult;
  crossExchangeRadar?: CrossExchangeBasisRadar;
  spotOiDivergence?: SpotOiFundingDivergenceSnapshot;
  whaleFlow?: WhaleCapitalFlowSnapshot;
  crossAssetAlpha?: CrossAssetRelativeAlpha;
  liquidationRadar?: LiquidationRadarSnapshot;
  riskConfig: RiskConfig;
}): InstitutionalEdgeMatrix {
  const {
    ticker,
    candles,
    indicators: providedIndicators,
    htfAlignment = 'NEUTRAL',
    hurst,
    microstructure,
    quantV2,
    conformal,
    crossExchangeRadar,
    spotOiDivergence,
    whaleFlow,
    crossAssetAlpha,
    liquidationRadar,
    riskConfig,
  } = params;

  const ind =
    providedIndicators ?? (candles.length >= 15 ? computeAllIndicators(candles) : null);

  // Pillar 1: Trend & HTF Structure + Kalman (18%)
  let trendScore = 0;
  if (htfAlignment === 'ALIGNED_BULL') trendScore += 45;
  else if (htfAlignment === 'ALIGNED_BEAR') trendScore -= 45;
  else if (htfAlignment === 'COUNTER_TREND') trendScore *= 0.4;

  if (quantV2.kalman.regimeSignal === 'IMPULSE_UP') trendScore += 35;
  else if (quantV2.kalman.regimeSignal === 'IMPULSE_DOWN') trendScore -= 35;
  else if (quantV2.kalman.regimeSignal === 'MEAN_REVERTING_EXTREME') {
    trendScore += quantV2.kalman.innovationZScore < 0 ? 18 : -18;
  }

  if (ind) {
    if (ind.ema9 > ind.ema21 && ind.supertrend.direction === 'BULLISH') trendScore += 22;
    else if (ind.ema9 < ind.ema21 && ind.supertrend.direction === 'BEARISH') trendScore -= 22;
  }
  trendScore = Math.round(clamp(trendScore, -100, 100));

  // Pillar 2: Hurst Persistence & TTM Squeeze (12%)
  let hurstScore = 0;
  const biasSign =
    trendScore !== 0
      ? Math.sign(trendScore)
      : quantV2.institutionalSignalBias === 'BULLISH'
        ? 1
        : quantV2.institutionalSignalBias === 'BEARISH'
          ? -1
          : 0;
  if (hurst.regimeClass === 'TRENDING_PERSISTENT') {
    hurstScore = biasSign * 60;
  } else if (hurst.regimeClass === 'MEAN_REVERTING') {
    hurstScore =
      microstructure.vwapZScore <= -1.2
        ? 55
        : microstructure.vwapZScore >= 1.2
          ? -55
          : biasSign * 20;
  } else {
    hurstScore = 0;
  }
  if (microstructure.squeezeState === 'SQUEEZE_FIRING') {
    hurstScore += biasSign * 30;
  } else if (microstructure.squeezeState === 'ACTIVE_SQUEEZE') {
    hurstScore = Math.round(hurstScore * 0.75);
  }
  hurstScore = Math.round(clamp(hurstScore, -100, 100));

  // Pillar 3: Order Book Depth & VPIN Micro-Price (14%)
  let obScore = 0;
  if (microstructure.orderFlowBias === 'ALIGNED_BULL') obScore += 55;
  else if (microstructure.orderFlowBias === 'ALIGNED_BEAR') obScore -= 55;
  else if (microstructure.orderFlowBias === 'BULLISH_ABSORPTION') obScore += 45;
  else if (microstructure.orderFlowBias === 'BEARISH_DISTRIBUTION') obScore -= 45;
  obScore += clamp(quantV2.vpinMicro.microPriceSkewBps * 4, -35, 35);
  if (quantV2.vpinMicro.toxicityRegime === 'TOXIC_FLOW') {
    obScore = Math.round(obScore * 0.45);
  }
  obScore = Math.round(clamp(obScore, -100, 100));

  // Pillar 4: Spot vs Perp CVD & OI Divergence (16%)
  let spotOiScore = 0;
  if (spotOiDivergence && spotOiDivergence.regime !== 'INSUFFICIENT_DATA') {
    const authFactor = clamp(spotOiDivergence.authenticityScore / 100, 0.3, 1);
    if (spotOiDivergence.regime === 'ORGANIC_SPOT_BREAKOUT') spotOiScore = 88 * authFactor;
    else if (spotOiDivergence.regime === 'SHORT_SQUEEZE_FUEL') spotOiScore = 76 * authFactor;
    else if (spotOiDivergence.regime === 'SPOT_ABSORPTION') spotOiScore = 62 * authFactor;
    else if (spotOiDivergence.regime === 'LONG_LIQUIDATION_FLUSH') spotOiScore = 38 * authFactor;
    else if (spotOiDivergence.regime === 'ORGANIC_SPOT_SELLOFF') spotOiScore = -85 * authFactor;
    else if (spotOiDivergence.regime === 'LEVERAGED_PUMP_TRAP') spotOiScore = -72;
  }
  spotOiScore = Math.round(clamp(spotOiScore, -100, 100));

  // Pillar 5: Whale Tape, Spoof & Positioning Flow (14%)
  let whaleScore = 0;
  if (whaleFlow && whaleFlow.phase !== 'INSUFFICIENT_DATA') {
    if (whaleFlow.phase === 'EARLY_IGNITION_PUMP') whaleScore = 88;
    else if (whaleFlow.phase === 'SHARK_ACCUMULATION') whaleScore = 72;
    else if (whaleFlow.phase === 'STOP_HUNT_FLUSH') whaleScore = 54;
    else if (whaleFlow.phase === 'SPOOF_PUMP_TRAP') whaleScore = -84;
    else if (whaleFlow.phase === 'COORDINATED_DUMP') whaleScore = -88;
    else if (whaleFlow.phase === 'WHALE_DISTRIBUTION') whaleScore = -68;
    else if (whaleFlow.phase === 'RETAIL_FOMO_CHASE') whaleScore = -32;
  }
  whaleScore = Math.round(clamp(whaleScore, -100, 100));

  // Pillar 6: Cross-Asset BTC Beta & Spillover Alpha (10%)
  let macroScore = 0;
  if (crossAssetAlpha && crossAssetAlpha.spilloverVerdict !== 'INSUFFICIENT_DATA') {
    if (crossAssetAlpha.spilloverVerdict === 'DECOUPLED_ALPHA_LEADER') macroScore = 82;
    else if (crossAssetAlpha.spilloverVerdict === 'BTC_TAILWIND_ALIGNED') macroScore = 64;
    else if (crossAssetAlpha.spilloverVerdict === 'BTC_HEADWIND_TRAP') macroScore = -76;
    else if (crossAssetAlpha.spilloverVerdict === 'BENCHMARK_SELF') {
      macroScore =
        crossAssetAlpha.btcTrendDirection === 'BULLISH'
          ? 52
          : crossAssetAlpha.btcTrendDirection === 'BEARISH'
            ? -52
            : 0;
    }
  }
  macroScore = Math.round(clamp(macroScore, -100, 100));

  // Pillar 7: Garman-Klass Volatility & CUSUM Structural Break (8%)
  let volCusumScore = 0;
  if (quantV2.cusum.breakSignal === 'BULLISH_BREAK') volCusumScore += 65;
  else if (quantV2.cusum.breakSignal === 'BEARISH_BREAK') volCusumScore -= 65;
  if (microstructure.liquiditySweep === 'LOW_SWEEP_RECLAIM') volCusumScore += 30;
  else if (microstructure.liquiditySweep === 'HIGH_SWEEP_RECLAIM') volCusumScore -= 30;
  if (quantV2.garmanKlass.volRegime === 'EXTREME_SHOCK') {
    volCusumScore = Math.round(volCusumScore * 0.25);
  }
  volCusumScore = Math.round(clamp(volCusumScore, -100, 100));

  // Pillar 8: Conformal Calibration & Cross-Exchange Basis (8%)
  const safeCalWinPct = Number.isFinite(conformal.calibratedWinProbPct)
    ? conformal.calibratedWinProbPct
    : 50;
  const edgeProbDelta = (safeCalWinPct - 50) * 3.2;
  let conformalScore = biasSign !== 0 ? biasSign * clamp(edgeProbDelta, -40, 80) : 0;
  if (crossExchangeRadar && crossExchangeRadar.leadMarketType === 'SPOT') {
    if (crossExchangeRadar.leadLagSpreadBps >= 5) conformalScore += 25;
    else if (crossExchangeRadar.leadLagSpreadBps <= -5) conformalScore -= 25;
  }
  if (crossExchangeRadar?.singleVenueOutlier) {
    conformalScore = 0;
  }
  conformalScore = Number.isFinite(conformalScore)
    ? Math.round(clamp(conformalScore, -100, 100))
    : 0;

  const pillars: InstitutionalEdgePillar[] = [
    {
      id: 'TREND_HTF',
      weightPct: 18,
      score: trendScore,
      status: pillarStatusFromScore(trendScore),
      metricSummary: `4H ${htfAlignment} · Kalman ${quantV2.kalman.velocityPctPerBar >= 0 ? '+' : ''}${quantV2.kalman.velocityPctPerBar.toFixed(2)}%/bar`,
    },
    {
      id: 'HURST_SQUEEZE',
      weightPct: 12,
      score: hurstScore,
      status: pillarStatusFromScore(hurstScore),
      metricSummary: `H=${hurst.hurstExponent.toFixed(2)} · Sq ${microstructure.squeezeCompressionRatio.toFixed(2)}x`,
    },
    {
      id: 'ORDERBOOK_VPIN',
      weightPct: 14,
      score: obScore,
      status: pillarStatusFromScore(obScore),
      metricSummary: `VPIN ${(quantV2.vpinMicro.vpinScore * 100).toFixed(0)}% · Skew ${quantV2.vpinMicro.microPriceSkewBps >= 0 ? '+' : ''}${quantV2.vpinMicro.microPriceSkewBps.toFixed(1)} bps`,
    },
    {
      id: 'SPOT_OI_CVD',
      weightPct: 16,
      score: spotOiScore,
      status: pillarStatusFromScore(spotOiScore),
      metricSummary: spotOiDivergence
        ? `${spotOiDivergence.regime} (${spotOiDivergence.authenticityScore}/100)`
        : 'N/A',
    },
    {
      id: 'WHALE_FLOW',
      weightPct: 14,
      score: whaleScore,
      status: pillarStatusFromScore(whaleScore),
      metricSummary: whaleFlow
        ? `${whaleFlow.phase} (${whaleFlow.smartMoneyScore}/100)`
        : 'N/A',
    },
    {
      id: 'MACRO_BTC_ALPHA',
      weightPct: 10,
      score: macroScore,
      status: pillarStatusFromScore(macroScore),
      metricSummary:
        crossAssetAlpha && crossAssetAlpha.betaToBtc !== null
          ? `β=${crossAssetAlpha.betaToBtc.toFixed(2)} · α=${(crossAssetAlpha.idiosyncraticAlphaPct ?? 0) >= 0 ? '+' : ''}${(crossAssetAlpha.idiosyncraticAlphaPct ?? 0).toFixed(1)}%`
          : 'N/A',
    },
    {
      id: 'VOLATILITY_CUSUM',
      weightPct: 8,
      score: volCusumScore,
      status: pillarStatusFromScore(volCusumScore),
      metricSummary: `${quantV2.garmanKlass.volRegime} · ${quantV2.cusum.breakSignal}`,
    },
    {
      id: 'CONFORMAL_BASIS',
      weightPct: 8,
      score: conformalScore,
      status: pillarStatusFromScore(conformalScore),
      metricSummary: `Win ${conformal.calibratedWinProbPct.toFixed(1)}% · ${crossExchangeRadar?.leadVenue ?? 'Venue'}`,
    },
  ];

  const netConvictionScore = Math.round(
    clamp(
      pillars.reduce((sum, p) => sum + (p.score * p.weightPct) / 100, 0),
      -100,
      100,
    ),
  );

  const isSpot = ticker?.marketType === 'SPOT';
  const recommendedSide: InstitutionalEdgeMatrix['recommendedSide'] =
    netConvictionScore >= 16
      ? 'LONG'
      : netConvictionScore <= -16 && !isSpot
        ? 'SHORT'
        : 'NEUTRAL';

  const alignedWeight = pillars
    .filter((p) => {
      if (recommendedSide === 'LONG') return p.score > 12;
      if (recommendedSide === 'SHORT') return p.score < -12;
      return Math.abs(p.score) <= 18;
    })
    .reduce((sum, p) => sum + p.weightPct, 0);
  const pillarAgreementPct = Math.round(clamp(alignedWeight, 0, 100));

  const riskWarnings: string[] = [];
  if (crossAssetAlpha?.spilloverVerdict === 'BTC_HEADWIND_TRAP') {
    riskWarnings.push(crossAssetAlpha.summary);
  }
  if (quantV2.vpinMicro.toxicityRegime === 'TOXIC_FLOW') {
    riskWarnings.push(
      `VPIN ${(quantV2.vpinMicro.vpinScore * 100).toFixed(0)}% TOXIC_FLOW — cảnh báo trượt giá bất lợi.`,
    );
  }
  if (quantV2.garmanKlass.volRegime === 'EXTREME_SHOCK') {
    riskWarnings.push(`Biến động sốc Garman-Klass ${quantV2.garmanKlass.expansionRatio.toFixed(2)}x.`);
  }
  if (spotOiDivergence?.regime === 'LEVERAGED_PUMP_TRAP') {
    riskWarnings.push(spotOiDivergence.rationale);
  }
  if (whaleFlow?.phase === 'SPOOF_PUMP_TRAP' || whaleFlow?.phase === 'COORDINATED_DUMP') {
    riskWarnings.push(whaleFlow.rationale);
  }
  if (crossExchangeRadar?.singleVenueOutlier) {
    riskWarnings.push('Lệch giá sàn đơn lẻ vượt 45 bps so với median.');
  }

  const avgBarMinutes =
    candles.length >= 2
      ? Math.max(
          1,
          Math.round(
            (candles[candles.length - 1].timestamp - candles[0].timestamp) /
              Math.max(1, candles.length - 1) /
              60_000,
          ),
        )
      : 60;
  const recommendedHorizon: InstitutionalEdgeMatrix['recommendedHorizon'] =
    avgBarMinutes <= 15
      ? '15m-2H Scalp'
      : avgBarMinutes <= 60
        ? '1H-8H Intraday'
        : '4H-1D Swing';

  const executionUrgency: InstitutionalEdgeMatrix['executionUrgency'] =
    riskWarnings.length >= 2 ||
    quantV2.garmanKlass.volRegime === 'EXTREME_SHOCK' ||
    recommendedSide === 'NEUTRAL'
      ? 'DEFENSIVE_WAIT'
      : Math.abs(netConvictionScore) >= 42 &&
          pillarAgreementPct >= 56 &&
          microstructure.squeezeState === 'SQUEEZE_FIRING'
        ? 'IMMEDIATE'
        : 'PATIENT_LIMIT';

  const effectiveLeverageMultiplier = Number(
    clamp(
      conformal.conformalLeverageScale *
        (spotOiDivergence?.leverageCapMultiplier ?? 1) *
        (whaleFlow?.leverageCapMultiplier ?? 1) *
        (crossAssetAlpha?.leverageCapMultiplier ?? 1),
      0.35,
      1.05,
    ).toFixed(2),
  );

  let optimalTradePlan: OptimalAiTradePlan | null = null;
  const refPrice = ticker?.lastPrice ?? candles[candles.length - 1]?.close ?? 0;
  if (refPrice > 0) {
    const planSide: OrderSide =
      recommendedSide === 'SHORT' && !isSpot ? 'SHORT' : 'LONG';
    const dec = getSmartPriceDecimals(refPrice);
    const atr = Math.max(ind?.atr14 ?? refPrice * 0.014, refPrice * 0.008);
    const useZeroStopHunt = Boolean(liquidationRadar);
    const sl = useZeroStopHunt
      ? planSide === 'LONG'
        ? liquidationRadar!.recommendedLongSl
        : liquidationRadar!.recommendedShortSl
      : Number(
          (planSide === 'LONG' ? Math.max(refPrice * 0.5, refPrice - atr * 1.65) : refPrice + atr * 1.65).toFixed(
            dec,
          ),
        );
    const minRr = Math.max(1.6, riskConfig.minRiskReward);
    const rawTp = useZeroStopHunt
      ? planSide === 'LONG'
        ? liquidationRadar!.recommendedLongTp
        : liquidationRadar!.recommendedShortTp
      : Number(
          (planSide === 'LONG'
            ? refPrice + Math.abs(refPrice - sl) * Math.max(2.1, minRr)
            : Math.max(refPrice * 0.2, refPrice - Math.abs(sl - refPrice) * Math.max(2.1, minRr))
          ).toFixed(dec),
        );
    const riskDist = Math.max(1e-9, Math.abs(refPrice - sl));
    const ensuredTp =
      Math.abs(rawTp - refPrice) / riskDist < minRr
        ? Number(
            (planSide === 'LONG' ? refPrice + riskDist * minRr : Math.max(refPrice * 0.2, refPrice - riskDist * minRr)).toFixed(
              dec,
            ),
          )
        : Number(rawTp.toFixed(dec));
    const rr = Number((Math.abs(ensuredTp - refPrice) / riskDist).toFixed(2));
    const recLev = isSpot
      ? 1
      : Math.max(
          1,
          Math.min(
            riskConfig.maxLeverage,
            Math.round(riskConfig.defaultLeverage * effectiveLeverageMultiplier),
          ),
        );
    const useSmartSliced =
      quantV2.vpinMicro.vpinScore >= 0.48 || executionUrgency === 'PATIENT_LIMIT';

    optimalTradePlan = {
      side: planSide,
      orderType: executionUrgency === 'IMMEDIATE' ? 'MARKET' : 'LIMIT',
      entryPrice: Number(refPrice.toFixed(dec)),
      stopLoss: Number(sl.toFixed(dec)),
      takeProfit: ensuredTp,
      riskReward: rr,
      recommendedLeverage: recLev,
      executionRoute: useSmartSliced ? 'SMART_SLICED' : 'DIRECT',
      zeroStopHuntApplied: useZeroStopHunt,
      rationale: `${planSide} (${recommendedSide === 'NEUTRAL' ? 'Kế hoạch tham chiếu né thanh lý' : `Đồng thuận ${pillarAgreementPct}% · Conviction ${netConvictionScore >= 0 ? '+' : ''}${netConvictionScore}`}) · R:R 1:${rr} · ${recLev}x · Route ${useSmartSliced ? 'SMART_SLICED' : 'DIRECT'}`,
    };
  }

  return {
    netConvictionScore,
    pillarAgreementPct,
    recommendedSide,
    recommendedHorizon,
    executionUrgency,
    effectiveLeverageMultiplier,
    pillars,
    optimalTradePlan,
    riskWarnings,
  };
}
