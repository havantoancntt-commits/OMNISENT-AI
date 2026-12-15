import { getSmartPriceDecimals } from './symbolSearch.ts';
import type {
  Candle,
  CusumBreakoutResult,
  CusumBreakSignal,
  GarmanKlassVolRegime,
  GarmanKlassVolResult,
  KalmanFilterResult,
  KalmanTrendSignal,
  MarketTicker,
  OrderBookSnapshot,
  QuantAlgorithmsV2Snapshot,
  VpinMicroPriceResult,
  VpinToxicityRegime,
} from './types.ts';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundPrice(price: number, referencePrice?: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const dec = Math.min(8, getSmartPriceDecimals(referencePrice && referencePrice > 0 ? referencePrice : price));
  return Number(price.toFixed(dec));
}

/**
 * Computes per-bar Garman-Klass (1980) OHLC range variance:
 *   sigma^2_GK = 0.5 * ln(H/L)^2 - (2*ln(2) - 1) * ln(C/O)^2
 * Unbiased minimum-variance volatility estimator using full OHLC path.
 */
function computeGarmanKlassBarVariances(candles: Candle[]): number[] {
  const k = 2 * Math.LN2 - 1; // ~0.38629436
  const variances: number[] = [];
  for (const c of candles) {
    if (
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0
    ) {
      variances.push(1e-6);
      continue;
    }
    const safeHigh = Math.max(c.high, c.low, c.open, c.close);
    const safeLow = Math.min(c.high, c.low, c.open, c.close);
    const u = Math.log(safeHigh / Math.max(safeLow, 1e-12));
    const oToC = Math.log(c.close / c.open);
    const gkVar = Math.max(1e-10, 0.5 * u * u - k * oToC * oToC);
    variances.push(gkVar);
  }
  return variances;
}

function inferBarsPerYear(candles: Candle[]): number {
  const deltas: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const dt = candles[i].timestamp - candles[i - 1].timestamp;
    if (Number.isFinite(dt) && dt >= 60_000 && dt <= 7 * 86_400_000) {
      deltas.push(dt);
    }
  }
  if (deltas.length === 0) return 24 * 365;
  deltas.sort((a, b) => a - b);
  const medianMs = deltas[Math.floor(deltas.length / 2)];
  return clamp((365 * 24 * 3_600_000) / medianMs, 52, 525_600);
}

/**
 * Normal CDF approximation (Abramowitz & Stegun 7.1.26, error < 1.5e-7)
 * used for volatility-standardized Bulk Volume Classification (BVC).
 */
function standardNormalCdf(z: number): number {
  const x = clamp(z, -6, 6);
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}

/**
 * 1. Garman-Klass Range-Based Realized Volatility Estimator
 * Compares short-horizon (10 bars) realized vol against baseline (40 bars) to detect
 * quiet volatility compression vs breakout expansion vs extreme tail shock.
 * Dynamically infers bar interval from candle timestamps for accurate annualization.
 */
export function computeGarmanKlassVolatility(
  candles: Candle[],
  shortWin = 10,
  baseWin = 40,
): GarmanKlassVolResult {
  if (candles.length < 6) {
    return {
      shortVolPct: 0,
      baselineVolPct: 0,
      annualizedVolPct: 0,
      expansionRatio: 1,
      volRegime: 'NORMAL',
    };
  }

  const vars = computeGarmanKlassBarVariances(candles);
  const shortSlice = vars.slice(-Math.min(shortWin, vars.length));
  const baseSlice = vars.slice(-Math.min(baseWin, vars.length));

  const shortMeanVar = shortSlice.reduce((s, v) => s + v, 0) / shortSlice.length;
  const baseMeanVar = baseSlice.reduce((s, v) => s + v, 0) / baseSlice.length;

  const shortVolBar = Math.sqrt(Math.max(1e-10, shortMeanVar));
  const baseVolBar = Math.sqrt(Math.max(1e-10, baseMeanVar));

  const expansionRatio = Number(clamp(shortVolBar / baseVolBar, 0.25, 4.0).toFixed(2));
  const shortVolPct = Number((shortVolBar * 100).toFixed(3));
  const baselineVolPct = Number((baseVolBar * 100).toFixed(3));
  const annualFactor = Math.sqrt(inferBarsPerYear(candles));
  const annualizedVolPct = Number(clamp(shortVolBar * annualFactor * 100, 0, 950).toFixed(1));

  let volRegime: GarmanKlassVolRegime = 'NORMAL';
  if (expansionRatio >= 1.85 || shortVolPct >= 4.5) {
    volRegime = 'EXTREME_SHOCK';
  } else if (expansionRatio >= 1.22) {
    volRegime = 'EXPANSION';
  } else if (expansionRatio <= 0.78) {
    volRegime = 'COMPRESSION';
  }

  return {
    shortVolPct,
    baselineVolPct,
    annualizedVolPct,
    expansionRatio,
    volRegime,
  };
}

/**
 * 2. Adaptive 2-State Constant-Velocity Kalman Filter over log-price [level, velocity]^T
 * Measurement noise R_t adapts dynamically via Garman-Klass intrabar variance and Huber
 * outlier-variance gating so single-bar flash wicks are damped while sustained velocity shifts hold cleanly.
 */
export function computeAdaptiveKalmanFilter(
  candles: Candle[],
  gkVol?: GarmanKlassVolResult,
): KalmanFilterResult {
  const valid = candles.filter((c) => Number.isFinite(c.close) && c.close > 0);
  if (valid.length < 4) {
    const px = valid[valid.length - 1]?.close ?? 0;
    return {
      filteredPrice: roundPrice(px),
      velocityPctPerBar: 0,
      innovationZScore: 0,
      trendStrengthSigma: 0,
      regimeSignal: 'EQUILIBRIUM',
    };
  }

  const gkVars = computeGarmanKlassBarVariances(valid);
  const resolvedGk = gkVol ?? computeGarmanKlassVolatility(valid);
  const baseVar = Math.max(1e-7, (resolvedGk.baselineVolPct / 100) ** 2);

  // State x = [logPrice, velocity], covariance P = 2x2
  let x0 = Math.log(valid[0].close);
  let x1 = 0;
  let p00 = baseVar * 4;
  let p01 = 0;
  let p10 = 0;
  let p11 = baseVar * 0.5;

  // Process noise Q: allows smooth drift updates without overfitting single-bar noise
  const q00 = baseVar * 0.16;
  const q11 = baseVar * 0.045;

  let lastInnovationZ = 0;

  for (let i = 1; i < valid.length; i++) {
    // Predict: x_{t|t-1} = F x, P_{t|t-1} = F P F^T + Q with F = [[1, 1], [0, 1]]
    const predX0 = x0 + x1;
    const predX1 = x1;

    const fp00 = p00 + p10;
    const fp01 = p01 + p11;
    const fp10 = p10;
    const fp11 = p11;

    const predP00 = fp00 + fp01 + q00;
    const predP01 = fp01;
    const predP10 = fp10 + fp11;
    const predP11 = fp11 + q11;

    // Adaptive measurement variance R_t from intrabar Garman-Klass range variance
    const baseObsVar = clamp(gkVars[i] * 1.15, baseVar * 0.35, baseVar * 6.0);
    const y = Math.log(valid[i].close);
    const innovation = y - predX0;
    const prelimS = Math.max(1e-10, predP00 + baseObsVar);
    const prelimZ = innovation / Math.sqrt(prelimS);

    // Huber-type outlier inflation dampens isolated wick spikes (> 2 sigma) from distorting trend velocity
    const huberExcess = Math.max(0, Math.abs(prelimZ) - 2.0);
    const obsVar = baseObsVar * (1 + huberExcess * huberExcess);
    const S = Math.max(1e-10, predP00 + obsVar);

    lastInnovationZ = prelimZ;

    // Kalman gain K = P_{t|t-1} H^T / S where H = [1, 0]
    const k0 = predP00 / S;
    const k1 = predP10 / S;

    x0 = predX0 + k0 * innovation;
    x1 = predX1 + k1 * innovation;

    // Joseph-safe covariance update: P = (I - K H) P_{t|t-1}
    p00 = Math.max(1e-12, (1 - k0) * predP00);
    p01 = (1 - k0) * predP01;
    p10 = Math.max(-p00, predP10 - k1 * predP00);
    p11 = Math.max(1e-12, predP11 - k1 * predP01);
  }

  const lastClose = valid[valid.length - 1].close;
  const filteredPrice = roundPrice(Math.exp(x0), lastClose);
  const velocityPctPerBar = Number(clamp((Math.exp(x1) - 1) * 100, -15, 15).toFixed(3));
  const innovationZScore = Number(clamp(lastInnovationZ, -5, 5).toFixed(2));
  const velStd = Math.sqrt(Math.max(1e-12, p11));
  const trendStrengthSigma = Number(clamp(Math.abs(x1) / velStd, 0, 8).toFixed(2));

  let regimeSignal: KalmanTrendSignal = 'EQUILIBRIUM';
  if (Math.abs(innovationZScore) >= 2.4 && trendStrengthSigma < 1.35) {
    regimeSignal = 'MEAN_REVERTING_EXTREME';
  } else if (velocityPctPerBar >= 0.08 && trendStrengthSigma >= 0.85 && innovationZScore > -1.2) {
    regimeSignal = 'IMPULSE_UP';
  } else if (velocityPctPerBar <= -0.08 && trendStrengthSigma >= 0.85 && innovationZScore < 1.2) {
    regimeSignal = 'IMPULSE_DOWN';
  } else if (Math.abs(innovationZScore) >= 2.2) {
    regimeSignal = 'MEAN_REVERTING_EXTREME';
  }

  return {
    filteredPrice,
    velocityPctPerBar,
    innovationZScore,
    trendStrengthSigma,
    regimeSignal,
  };
}

/**
 * 3. VPIN (Volume-Synchronized Probability of Informed Trading) via volatility-standardized
 *    Bulk Volume Classification (Easley-Lopez de Prado-O'Hara) + Authentic L2 Weighted Micro-Price.
 */
export function computeVpinAndMicroPrice(
  candles: Candle[],
  orderBook?: OrderBookSnapshot | null,
  ticker?: MarketTicker | null,
): VpinMicroPriceResult {
  const recent = candles.slice(-36).filter((c) => Number.isFinite(c.volume) && c.volume > 0 && c.close > 0);
  const targetBuckets = 12;

  let vpinScore = 0;
  let bucketCount = 0;

  const totalVolume = recent.reduce((sum, c) => sum + c.volume, 0);
  if (recent.length >= 6 && totalVolume > 0) {
    // Estimate bar return std dev for volatility-standardized BVC
    const barChanges: number[] = [];
    for (let i = 0; i < recent.length; i++) {
      const c = recent[i];
      if (c.open > 0) {
        barChanges.push(Math.log(c.close / c.open));
      }
      if (i > 0 && recent[i - 1].close > 0) {
        barChanges.push(Math.log(c.close / recent[i - 1].close));
      }
    }
    const meanSq =
      barChanges.length > 0
        ? barChanges.reduce((s, r) => s + r * r, 0) / barChanges.length
        : 1e-6;
    const sigmaRet = Math.max(0.001, Math.sqrt(meanSq));

    const bucketSize = totalVolume / targetBuckets;
    let curFill = 0;
    let curBuy = 0;
    let curSell = 0;
    const imbalances: number[] = [];

    for (let i = 0; i < recent.length; i++) {
      const c = recent[i];
      const ocRet = c.open > 0 ? Math.log(c.close / c.open) : 0;
      const ccRet = i > 0 && recent[i - 1].close > 0 ? Math.log(c.close / recent[i - 1].close) : ocRet;
      const bvcProb = standardNormalCdf((0.6 * ocRet + 0.4 * ccRet) / sigmaRet);

      const range = c.high - c.low;
      const rangeLocProb = range > 1e-12 ? clamp((c.close - c.low) / range, 0.04, 0.96) : 0.5;
      const buyProb = clamp(0.65 * bvcProb + 0.35 * rangeLocProb, 0.03, 0.97);

      let remVol = c.volume;
      while (remVol > 1e-9 && imbalances.length < targetBuckets) {
        const needed = bucketSize - curFill;
        const take = Math.min(remVol, needed);
        curBuy += take * buyProb;
        curSell += take * (1 - buyProb);
        curFill += take;
        remVol -= take;

        if (curFill >= bucketSize - 1e-9) {
          imbalances.push(Math.abs(curBuy - curSell) / bucketSize);
          curFill = 0;
          curBuy = 0;
          curSell = 0;
        }
      }
    }

    if (imbalances.length > 0) {
      bucketCount = imbalances.length;
      const rawVpin = imbalances.reduce((s, v) => s + v, 0) / imbalances.length;
      vpinScore = Number(clamp(rawVpin, 0.02, 0.99).toFixed(3));
    }
  }

  let toxicityRegime: VpinToxicityRegime = 'CLEAN_FLOW';
  if (bucketCount > 0 && vpinScore >= 0.68) {
    toxicityRegime = 'TOXIC_FLOW';
  } else if (bucketCount > 0 && vpinScore >= 0.45) {
    toxicityRegime = 'ELEVATED';
  }

  // L2 Weighted Micro-Price = (P_ask * Q_bid + P_bid * Q_ask) / (Q_bid + Q_ask)
  // Computed strictly from real positive top-of-book depth; never fabricates Q_bid = 1 / Q_ask = 1.
  const bestBid = orderBook?.bids?.[0];
  const bestAsk = orderBook?.asks?.[0];
  const fallbackPx = ticker?.lastPrice ?? candles[candles.length - 1]?.close ?? 0;
  const hasRealL2Top =
    Boolean(
      orderBook &&
        orderBook.dataStatus !== 'UNAVAILABLE' &&
        bestBid &&
        bestAsk &&
        bestBid.price > 0 &&
        bestAsk.price >= bestBid.price &&
        bestBid.quantity > 0 &&
        bestAsk.quantity > 0,
    );

  const pBid = hasRealL2Top
    ? bestBid!.price
    : ticker?.bidPrice && ticker.bidPrice > 0
      ? ticker.bidPrice
      : fallbackPx;
  const pAsk = hasRealL2Top
    ? bestAsk!.price
    : ticker?.askPrice && ticker.askPrice >= pBid
      ? ticker.askPrice
      : fallbackPx;

  const midPrice = pBid > 0 && pAsk > 0 ? (pBid + pAsk) / 2 : fallbackPx;
  const rawMicroPrice = hasRealL2Top
    ? (pAsk * bestBid!.quantity + pBid * bestAsk!.quantity) / (bestBid!.quantity + bestAsk!.quantity)
    : midPrice;
  const microPrice = roundPrice(rawMicroPrice, fallbackPx);
  const microPriceSkewBps =
    hasRealL2Top && midPrice > 0
      ? Number(clamp(((rawMicroPrice - midPrice) / midPrice) * 10_000, -150, 150).toFixed(2))
      : 0;

  const top3BidNotional = hasRealL2Top
    ? (orderBook?.bids ?? []).slice(0, 3).reduce((sum, lvl) => sum + lvl.price * lvl.quantity, 0)
    : 0;
  const top3AskNotional = hasRealL2Top
    ? (orderBook?.asks ?? []).slice(0, 3).reduce((sum, lvl) => sum + lvl.price * lvl.quantity, 0)
    : 0;
  const bookDepthSlopeRatio =
    top3BidNotional > 0 && top3AskNotional > 0
      ? Number(clamp(top3BidNotional / top3AskNotional, 0.1, 10).toFixed(2))
      : 0;

  return {
    vpinScore,
    toxicityRegime,
    bucketCount,
    microPrice,
    microPriceSkewBps,
    bookDepthSlopeRatio,
  };
}

/**
 * 4. Marcos López de Prado Symmetric CUSUM Structural Breakpoint Filter
 * Detects cumulative volatility-normalized structural mean shifts without lagging EMA crossovers.
 */
export function computeCusumStructuralBreak(
  candles: Candle[],
  thresholdMultiple = 2.2,
): CusumBreakoutResult {
  const valid = candles.filter((c) => Number.isFinite(c.close) && c.close > 0);
  const thresholdSigma = Number(clamp(thresholdMultiple, 1.2, 4.5).toFixed(2));
  if (valid.length < 10) {
    return {
      breakSignal: 'NONE',
      posCusum: 0,
      negCusum: 0,
      thresholdSigma,
      barsSinceBreak: null,
    };
  }

  const slice = valid.slice(-48);
  const returns: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    returns.push(Math.log(slice[i].close / slice[i - 1].close));
  }
  const meanRet = returns.reduce((s, r) => s + r, 0) / returns.length;
  const variance =
    returns.reduce((s, r) => s + (r - meanRet) ** 2, 0) / Math.max(1, returns.length - 1);
  const gk = computeGarmanKlassVolatility(slice, 10, 40);
  const sigma = Math.max(1e-4, Math.sqrt(variance) * 0.65 + (gk.baselineVolPct / 100) * 0.35);

  let sPos = 0;
  let sNeg = 0;
  let lastBreakDir: CusumBreakSignal = 'NONE';
  let lastBreakBarIdx = -1;

  for (let i = 0; i < returns.length; i++) {
    const zRet = returns[i] / sigma;
    sPos = Math.max(0, sPos + zRet);
    sNeg = Math.max(0, sNeg - zRet);

    if (sPos >= thresholdSigma && sPos >= sNeg) {
      lastBreakDir = 'BULLISH_BREAK';
      lastBreakBarIdx = i;
      sPos = 0;
      sNeg = 0;
    } else if (sNeg >= thresholdSigma && sNeg > sPos) {
      lastBreakDir = 'BEARISH_BREAK';
      lastBreakBarIdx = i;
      sPos = 0;
      sNeg = 0;
    }
  }

  const barsSinceBreak = lastBreakBarIdx >= 0 ? returns.length - 1 - lastBreakBarIdx : null;
  const activeBreakSignal: CusumBreakSignal =
    barsSinceBreak !== null && barsSinceBreak <= 3 ? lastBreakDir : 'NONE';

  return {
    breakSignal: activeBreakSignal,
    posCusum: Number(sPos.toFixed(2)),
    negCusum: Number(sNeg.toFixed(2)),
    thresholdSigma,
    barsSinceBreak,
  };
}

/**
 * Synthesizes all 4 institutional Quant V2 algorithms into a coherent directional bias,
 * adverse-selection protection flag, and bounded composite edge adjustment.
 */
export function computeQuantAlgorithmsV2Snapshot(params: {
  candles: Candle[];
  orderBook?: OrderBookSnapshot | null;
  ticker?: MarketTicker | null;
}): QuantAlgorithmsV2Snapshot {
  const garmanKlass = computeGarmanKlassVolatility(params.candles);
  const kalman = computeAdaptiveKalmanFilter(params.candles, garmanKlass);
  const vpinMicro = computeVpinAndMicroPrice(params.candles, params.orderBook, params.ticker);
  const adaptiveCusumSigma =
    garmanKlass.volRegime === 'COMPRESSION'
      ? 1.85
      : garmanKlass.volRegime === 'EXTREME_SHOCK'
        ? 2.65
        : 2.2;
  const cusum = computeCusumStructuralBreak(params.candles, adaptiveCusumSigma);

  let bullWeight = 0;
  let bearWeight = 0;

  if (kalman.regimeSignal === 'IMPULSE_UP') bullWeight += 2;
  else if (kalman.regimeSignal === 'IMPULSE_DOWN') bearWeight += 2;
  else if (kalman.regimeSignal === 'MEAN_REVERTING_EXTREME') {
    if (kalman.innovationZScore > 0) bearWeight += 1;
    else if (kalman.innovationZScore < 0) bullWeight += 1;
  }

  if (cusum.breakSignal === 'BULLISH_BREAK') bullWeight += 2;
  else if (cusum.breakSignal === 'BEARISH_BREAK') bearWeight += 2;

  if (vpinMicro.microPriceSkewBps >= 0.8 && vpinMicro.bookDepthSlopeRatio >= 1.25) {
    bullWeight += 1;
  } else if (vpinMicro.microPriceSkewBps <= -0.8 && vpinMicro.bookDepthSlopeRatio <= 0.8) {
    bearWeight += 1;
  }

  const institutionalSignalBias: QuantAlgorithmsV2Snapshot['institutionalSignalBias'] =
    bullWeight >= 2 && bullWeight >= bearWeight + 1
      ? 'BULLISH'
      : bearWeight >= 2 && bearWeight >= bullWeight + 1
        ? 'BEARISH'
        : 'NEUTRAL';

  const spreadBps = params.orderBook?.spreadBps ?? params.ticker?.spreadBps ?? 0;
  const shockOrStretch =
    garmanKlass.volRegime === 'EXTREME_SHOCK' ||
    spreadBps >= 18 ||
    kalman.regimeSignal === 'MEAN_REVERTING_EXTREME';

  const adverseSelectionRisk: QuantAlgorithmsV2Snapshot['adverseSelectionRisk'] =
    vpinMicro.toxicityRegime === 'TOXIC_FLOW' && shockOrStretch
      ? 'HIGH'
      : vpinMicro.toxicityRegime === 'TOXIC_FLOW' ||
          garmanKlass.volRegime === 'EXTREME_SHOCK' ||
          vpinMicro.toxicityRegime === 'ELEVATED'
        ? 'MODERATE'
        : 'LOW';

  let edgeDeltaScore = 0;
  if (kalman.regimeSignal === 'IMPULSE_UP' || kalman.regimeSignal === 'IMPULSE_DOWN') {
    edgeDeltaScore += 4;
  } else if (kalman.regimeSignal === 'MEAN_REVERTING_EXTREME') {
    edgeDeltaScore -= 3;
  }

  if (cusum.breakSignal !== 'NONE') {
    edgeDeltaScore += 5;
  }

  if (garmanKlass.volRegime === 'EXPANSION' || garmanKlass.volRegime === 'COMPRESSION') {
    edgeDeltaScore += 3;
  } else if (garmanKlass.volRegime === 'EXTREME_SHOCK') {
    edgeDeltaScore -= 6;
  }

  if (adverseSelectionRisk === 'HIGH') {
    edgeDeltaScore -= 7;
  } else if (vpinMicro.toxicityRegime === 'CLEAN_FLOW' && institutionalSignalBias !== 'NEUTRAL') {
    edgeDeltaScore += 2;
  }

  return {
    kalman,
    garmanKlass,
    vpinMicro,
    cusum,
    institutionalSignalBias,
    adverseSelectionRisk,
    edgeDeltaScore: Math.round(clamp(edgeDeltaScore, -12, 14)),
  };
}
