import {
  calculateATR,
  calculateBollingerBands,
  calculateEMA,
  calculateMACD,
  calculateRSI,
  calculateSupertrend,
} from './indicators.ts';
import { DEFAULT_FEE_MODEL } from './precision.ts';
import type {
  AdaptiveConfluenceFactor,
  AdaptiveConfluenceSummary,
  AlphaRegimeSleeve,
  BacktestStrategyId,
  Candle,
  CausalAlphaTelemetry,
  CusumBreakSignal,
  GarmanKlassVolRegime,
  HtfAlignment,
  HurstRegimeClass,
  KalmanTrendSignal,
  MarketRegime,
  MarketType,
  OrderBookSnapshot,
  OrderSide,
  SqueezeState,
  TechnicalIndicators,
} from './types.ts';

export const STRATEGY_CATALOG: Array<{
  id: BacktestStrategyId;
  label: string;
  shortLabel: string;
  tier: 'INSTITUTIONAL_ALPHA' | 'QUANT_ELITE';
  description: string;
}> = [
  {
    id: 'ADAPTIVE_CONFLUENCE_ALPHA',
    label: 'Adaptive Confluence Alpha v6 (Omni-Fusion)',
    shortLabel: 'Adaptive Alpha v6',
    tier: 'INSTITUTIONAL_ALPHA',
    description:
      'Chiến lược đa nhân tố 5 lớp v6: EMA/Kalman + Hurst Chop Filter + TTM Squeeze + Liquidity Sweep/FVG + Pivot Divergence + 4H HTF + Chandelier ATR 3 tầng.',
  },
  {
    id: 'KALMAN_CUSUM_MOMENTUM',
    label: 'Kalman-CUSUM Squeeze Engine (Quant V2+)',
    shortLabel: 'Kalman-Squeeze V2',
    tier: 'QUANT_ELITE',
    description:
      'Kết hợp Bộ lọc Kalman Huber + Điểm gãy CUSUM + TTM Squeeze Firing + Signed Volume Delta + Garman-Klass Gate, bắt sóng bứt phá xác suất cao.',
  },
  {
    id: 'QUANT_LIQUIDITY_REVERSION',
    label: 'Liquidity Sweep & Divergence Reversion (StatArb)',
    shortLabel: 'Sweep Divergence',
    tier: 'INSTITUTIONAL_ALPHA',
    description:
      'Bắt đảo chiều tại vùng quét thanh khoản (Sweep Reclaim), hấp thụ râu nến, phân kỳ RSI/MACD & VWAP-Z cực trị; khóa chiều ngược pha khi xu hướng chạy mạnh.',
  },
  {
    id: 'INSTITUTIONAL_ALPHA_ENSEMBLE',
    label: 'Omnisent Elite Ensemble v6 (Regime Meta-Router)',
    shortLabel: 'Elite Ensemble v6',
    tier: 'QUANT_ELITE',
    description:
      'Bộ định tuyến Meta thích nghi theo chế độ Hurst/ADX/Squeeze, hợp nhất Confluence v6 + Kalman-Squeeze + Sweep-Divergence & xác suất Bayes để tối ưu Win Rate & EV.',
  },
];

const STRATEGY_DESCRIPTIONS_EN: Record<BacktestStrategyId, string> = {
  ADAPTIVE_CONFLUENCE_ALPHA:
    '5-layer multi-factor v6 engine: EMA/Kalman + Causal Hurst chop defense + TTM Squeeze + Liquidity Sweep/FVG + RSI/MACD Divergence + 4H HTF + 3-tier Chandelier ATR trailing.',
  KALMAN_CUSUM_MOMENTUM:
    'Huber-Kalman velocity + Symmetric CUSUM breakpoints + TTM Squeeze Firing + Signed Volume Delta + Garman-Klass shock gate for high-precision breakouts.',
  QUANT_LIQUIDITY_REVERSION:
    'Institutional Sweep Reclaim + Absorption Pin-Bar + RSI/MACD Divergence + VWAP Z-Score statistical reversion; blocks counter-trend knife-catching during runaway trends.',
  INSTITUTIONAL_ALPHA_ENSEMBLE:
    'Regime-adaptive meta-router dynamically combining Confluence v6, Kalman-Squeeze, and Sweep-Divergence sleeves with Bayesian win-probability filtering.',
};

export function getStrategyCatalog(locale: 'en' | 'vi' = 'vi') {
  if (locale !== 'en') return STRATEGY_CATALOG;
  return STRATEGY_CATALOG.map((item) => ({
    ...item,
    description: STRATEGY_DESCRIPTIONS_EN[item.id] ?? item.description,
  }));
}

export interface ConfluencePrecomputedSeries {
  ema9: number[];
  ema21: number[];
  ema50: number[];
  ema84: number[];
  ema200: number[];
  rsi14: number[];
  atr14: number[];
  macdHist: number[];
  bbUpper: number[];
  bbLower: number[];
  bbBandwidthPct: number[];
  supertrend: Array<{ direction: 'BULLISH' | 'BEARISH'; value: number }>;
  adxSeries: number[];
  volMean20: number[];
  volZ20: number[];
  vwap24: number[];
  vwapZ24: number[];
  er24: number[];
  hurst36: number[];
  hurstClass: HurstRegimeClass[];
  squeezeState: SqueezeState[];
  squeezeRatio: number[];
  sweepSignal: Array<'LOW_SWEEP_RECLAIM' | 'HIGH_SWEEP_RECLAIM' | 'NONE'>;
  fvgSignal: Array<'BULLISH_FVG' | 'BEARISH_FVG' | 'NONE'>;
  signedDeltaPct: number[];
  absorption: Array<'BULL_ABSORPTION' | 'BEAR_ABSORPTION' | 'NONE'>;
  divergenceSignal: Array<'BULLISH_DIV' | 'BEARISH_DIV' | 'NONE'>;
  synthHtfBias: Array<'BULL' | 'BEAR' | 'NEUTRAL'>;
  gkExpansionRatio: number[];
  gkVolRegime: GarmanKlassVolRegime[];
  kalmanVelPct: number[];
  kalmanInnovZ: number[];
  kalmanTrendSigma: number[];
  kalmanSignal: KalmanTrendSignal[];
  cusumBreak: CusumBreakSignal[];
  cusumBarsSince: number[];
}

function computeCausalProgressiveEma(closes: number[], period: number): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(0);
  if (n === 0) return out;
  const k = 2 / (period + 1);
  let ema = Number.isFinite(closes[0]) ? closes[0] : 0;
  out[0] = ema;
  for (let i = 1; i < n; i++) {
    const px = Number.isFinite(closes[i]) ? closes[i] : ema;
    ema = px * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function computeCausalAdxSeries(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const result: number[] = new Array(n).fill(20);
  if (n < period * 2 + 2) return result;

  const plusDM: number[] = new Array(n).fill(0);
  const minusDM: number[] = new Array(n).fill(0);
  const trList: number[] = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    trList[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close),
    );
  }

  let trSum = 0;
  let plusSum = 0;
  let minusSum = 0;
  for (let i = 1; i <= period; i++) {
    trSum += trList[i];
    plusSum += plusDM[i];
    minusSum += minusDM[i];
  }

  const dxQueue: number[] = [];
  for (let i = period + 1; i < n; i++) {
    trSum = trSum - trSum / period + trList[i];
    plusSum = plusSum - plusSum / period + plusDM[i];
    minusSum = minusSum - minusSum / period + minusDM[i];
    const pDI = trSum > 0 ? (100 * plusSum) / trSum : 0;
    const mDI = trSum > 0 ? (100 * minusSum) / trSum : 0;
    const denom = pDI + mDI;
    const dx = denom > 0 ? (100 * Math.abs(pDI - mDI)) / denom : 0;
    dxQueue.push(dx);
    if (dxQueue.length > period) dxQueue.shift();
    result[i] = dxQueue.reduce((s, v) => s + v, 0) / dxQueue.length;
  }

  return result;
}

export function computeVolumeStatsSeries(
  candles: Candle[],
  window = 20,
): { volMean20: number[]; volZ20: number[] } {
  const n = candles.length;
  const volMean20: number[] = new Array(n).fill(0);
  const volZ20: number[] = new Array(n).fill(0);

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - window + 1);
    const sliceLen = i - start + 1;
    let sum = 0;
    for (let j = start; j <= i; j++) sum += candles[j].volume;
    const mean = sum / sliceLen;
    volMean20[i] = mean;

    if (sliceLen >= 5) {
      let sq = 0;
      for (let j = start; j <= i; j++) {
        const d = candles[j].volume - mean;
        sq += d * d;
      }
      const sd = Math.sqrt(sq / sliceLen);
      volZ20[i] = sd > 0 ? (candles[i].volume - mean) / sd : 0;
    }
  }
  return { volMean20, volZ20 };
}

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeCausalInstitutionalQuantSeries(candles: Candle[]): {
  vwap24: number[];
  vwapZ24: number[];
  er24: number[];
  gkExpansionRatio: number[];
  gkVolRegime: GarmanKlassVolRegime[];
  kalmanVelPct: number[];
  kalmanInnovZ: number[];
  kalmanTrendSigma: number[];
  kalmanSignal: KalmanTrendSignal[];
  cusumBreak: CusumBreakSignal[];
  cusumBarsSince: number[];
} {
  const n = candles.length;
  const vwap24 = new Array<number>(n).fill(0);
  const vwapZ24 = new Array<number>(n).fill(0);
  const er24 = new Array<number>(n).fill(0.35);
  const gkExpansionRatio = new Array<number>(n).fill(1);
  const gkVolRegime = new Array<GarmanKlassVolRegime>(n).fill('NORMAL');
  const kalmanVelPct = new Array<number>(n).fill(0);
  const kalmanInnovZ = new Array<number>(n).fill(0);
  const kalmanTrendSigma = new Array<number>(n).fill(0);
  const kalmanSignal = new Array<KalmanTrendSignal>(n).fill('EQUILIBRIUM');
  const cusumBreak = new Array<CusumBreakSignal>(n).fill('NONE');
  const cusumBarsSince = new Array<number>(n).fill(99);

  if (n === 0) {
    return {
      vwap24,
      vwapZ24,
      er24,
      gkExpansionRatio,
      gkVolRegime,
      kalmanVelPct,
      kalmanInnovZ,
      kalmanTrendSigma,
      kalmanSignal,
      cusumBreak,
      cusumBarsSince,
    };
  }

  // 1. Causal Garman-Klass per-bar variances & rolling 10/40 volatility regime
  const kGk = 2 * Math.LN2 - 1;
  const gkVars = new Array<number>(n).fill(1e-6);
  const gkBaseVolPctSeries = new Array<number>(n).fill(0.5);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0) {
      const safeHigh = Math.max(c.high, c.low, c.open, c.close);
      const safeLow = Math.min(c.high, c.low, c.open, c.close);
      const u = Math.log(safeHigh / Math.max(safeLow, 1e-12));
      const oToC = Math.log(c.close / c.open);
      gkVars[i] = Math.max(1e-10, 0.5 * u * u - kGk * oToC * oToC);
    }
    const shortStart = Math.max(0, i - 9);
    const baseStart = Math.max(0, i - 39);
    let sSum = 0;
    for (let j = shortStart; j <= i; j++) sSum += gkVars[j];
    let bSum = 0;
    for (let j = baseStart; j <= i; j++) bSum += gkVars[j];
    const shortVol = Math.sqrt(Math.max(1e-10, sSum / (i - shortStart + 1)));
    const baseVol = Math.sqrt(Math.max(1e-10, bSum / (i - baseStart + 1)));
    const ratio = clampVal(shortVol / baseVol, 0.25, 4.0);
    const shortVolPct = shortVol * 100;
    gkBaseVolPctSeries[i] = baseVol * 100;
    gkExpansionRatio[i] = Number(ratio.toFixed(2));
    if (ratio >= 1.85 || shortVolPct >= 4.5) gkVolRegime[i] = 'EXTREME_SHOCK';
    else if (ratio >= 1.22) gkVolRegime[i] = 'EXPANSION';
    else if (ratio <= 0.78) gkVolRegime[i] = 'COMPRESSION';
    else gkVolRegime[i] = 'NORMAL';
  }

  // 2. Causal 24-bar VWAP + Z-Score + Kaufman Efficiency Ratio
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - 23);
    let pv = 0;
    let volSum = 0;
    let closeSum = 0;
    const len = i - start + 1;
    for (let j = start; j <= i; j++) {
      const c = candles[j];
      const tp = (c.high + c.low + c.close) / 3;
      const v = Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
      pv += tp * v;
      volSum += v;
      closeSum += c.close;
    }
    const vwap = volSum > 0 ? pv / volSum : closeSum / len;
    vwap24[i] = vwap;

    let meanDiff = 0;
    for (let j = start; j <= i; j++) meanDiff += candles[j].close - vwap;
    meanDiff /= len;
    let varDiff = 0;
    for (let j = start; j <= i; j++) {
      const d = candles[j].close - vwap - meanDiff;
      varDiff += d * d;
    }
    const sd = Math.sqrt(varDiff / len);
    vwapZ24[i] = sd > 1e-12 ? clampVal((candles[i].close - vwap) / sd, -4, 4) : 0;

    if (i >= 4) {
      const erWin = Math.min(24, i);
      const net = Math.abs(candles[i].close - candles[i - erWin].close);
      let path = 0;
      for (let j = i - erWin + 1; j <= i; j++) {
        path += Math.abs(candles[j].close - candles[j - 1].close);
      }
      er24[i] = path > 0 ? clampVal(net / path, 0, 1) : 0;
    }
  }

  // 3. Causal 2-state Constant-Velocity Huber-Kalman Filter
  const firstClose = candles[0].close > 0 ? candles[0].close : 1;
  let x0 = Math.log(firstClose);
  let x1 = 0;
  let runningGkVar = Math.max(1e-7, gkVars[0]);
  let p00 = runningGkVar * 4;
  let p01 = 0;
  let p10 = 0;
  let p11 = runningGkVar * 0.5;

  for (let i = 1; i < n; i++) {
    const closeI = candles[i].close;
    if (!Number.isFinite(closeI) || closeI <= 0) continue;

    const baseStart = Math.max(0, i - 39);
    let bSum = 0;
    for (let j = baseStart; j <= i; j++) bSum += gkVars[j];
    runningGkVar = Math.max(1e-7, bSum / (i - baseStart + 1));
    const q00 = runningGkVar * 0.16;
    const q11 = runningGkVar * 0.045;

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

    const baseObsVar = clampVal(gkVars[i] * 1.15, runningGkVar * 0.35, runningGkVar * 6.0);
    const y = Math.log(closeI);
    const innovation = y - predX0;
    const prelimS = Math.max(1e-10, predP00 + baseObsVar);
    const prelimZ = innovation / Math.sqrt(prelimS);

    const huberExcess = Math.max(0, Math.abs(prelimZ) - 2.0);
    const obsVar = baseObsVar * (1 + huberExcess * huberExcess);
    const S = Math.max(1e-10, predP00 + obsVar);

    const k0 = predP00 / S;
    const k1 = predP10 / S;

    x0 = predX0 + k0 * innovation;
    x1 = predX1 + k1 * innovation;

    p00 = Math.max(1e-12, (1 - k0) * predP00);
    p01 = (1 - k0) * predP01;
    p10 = Math.max(-p00, predP10 - k1 * predP00);
    p11 = Math.max(1e-12, predP11 - k1 * predP01);

    const velPct = clampVal((Math.exp(x1) - 1) * 100, -15, 15);
    const innovZ = clampVal(prelimZ, -5, 5);
    const velStd = Math.sqrt(Math.max(1e-12, p11));
    const trendSig = clampVal(Math.abs(x1) / velStd, 0, 8);

    kalmanVelPct[i] = Number(velPct.toFixed(3));
    kalmanInnovZ[i] = Number(innovZ.toFixed(2));
    kalmanTrendSigma[i] = Number(trendSig.toFixed(2));

    if (Math.abs(innovZ) >= 2.4 && trendSig < 1.35) {
      kalmanSignal[i] = 'MEAN_REVERTING_EXTREME';
    } else if (velPct >= 0.08 && trendSig >= 0.85 && innovZ > -1.2) {
      kalmanSignal[i] = 'IMPULSE_UP';
    } else if (velPct <= -0.08 && trendSig >= 0.85 && innovZ < 1.2) {
      kalmanSignal[i] = 'IMPULSE_DOWN';
    } else if (Math.abs(innovZ) >= 2.2) {
      kalmanSignal[i] = 'MEAN_REVERTING_EXTREME';
    } else {
      kalmanSignal[i] = 'EQUILIBRIUM';
    }
  }

  // 4. Causal Symmetric CUSUM Structural Breakpoints
  const thresholdSigma = 2.2;
  let sPos = 0;
  let sNeg = 0;
  let lastBreakDir: CusumBreakSignal = 'NONE';
  let lastBreakIdx = -1;
  const logRets = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    const prevC = candles[i - 1].close;
    const curC = candles[i].close;
    logRets[i] = prevC > 0 && curC > 0 ? Math.log(curC / prevC) : 0;

    const rStart = Math.max(1, i - 39);
    const rCount = i - rStart + 1;
    let rMean = 0;
    for (let j = rStart; j <= i; j++) rMean += logRets[j];
    rMean /= rCount;
    let rVar = 0;
    for (let j = rStart; j <= i; j++) {
      const d = logRets[j] - rMean;
      rVar += d * d;
    }
    const rStd = Math.sqrt(rVar / Math.max(1, rCount - 1));
    const sigma = Math.max(1e-4, rStd * 0.65 + (gkBaseVolPctSeries[i] / 100) * 0.35);

    const barThresholdSigma =
      gkVolRegime[i] === 'COMPRESSION'
        ? 1.85
        : gkVolRegime[i] === 'EXTREME_SHOCK'
          ? 2.65
          : 2.2;
    const zRet = logRets[i] / sigma;
    sPos = Math.max(0, sPos + zRet);
    sNeg = Math.max(0, sNeg - zRet);

    if (sPos >= barThresholdSigma && sPos >= sNeg) {
      lastBreakDir = 'BULLISH_BREAK';
      lastBreakIdx = i;
      sPos = 0;
      sNeg = 0;
    } else if (sNeg >= barThresholdSigma && sNeg > sPos) {
      lastBreakDir = 'BEARISH_BREAK';
      lastBreakIdx = i;
      sPos = 0;
      sNeg = 0;
    }

    const barsSince = lastBreakIdx >= 0 ? i - lastBreakIdx : 99;
    cusumBarsSince[i] = barsSince;
    cusumBreak[i] = barsSince <= 3 ? lastBreakDir : 'NONE';
  }

  return {
    vwap24,
    vwapZ24,
    er24,
    gkExpansionRatio,
    gkVolRegime,
    kalmanVelPct,
    kalmanInnovZ,
    kalmanTrendSigma,
    kalmanSignal,
    cusumBreak,
    cusumBarsSince,
  };
}

function computeCausalMicrostructureAndDivergenceSeries(params: {
  candles: Candle[];
  atr14: number[];
  bbUpper: number[];
  bbLower: number[];
  rsi14: number[];
  macdHist: number[];
  volMean20: number[];
  ema84: number[];
  ema200: number[];
}): {
  hurst36: number[];
  hurstClass: HurstRegimeClass[];
  squeezeState: SqueezeState[];
  squeezeRatio: number[];
  sweepSignal: Array<'LOW_SWEEP_RECLAIM' | 'HIGH_SWEEP_RECLAIM' | 'NONE'>;
  fvgSignal: Array<'BULLISH_FVG' | 'BEARISH_FVG' | 'NONE'>;
  signedDeltaPct: number[];
  absorption: Array<'BULL_ABSORPTION' | 'BEAR_ABSORPTION' | 'NONE'>;
  divergenceSignal: Array<'BULLISH_DIV' | 'BEARISH_DIV' | 'NONE'>;
  synthHtfBias: Array<'BULL' | 'BEAR' | 'NEUTRAL'>;
} {
  const { candles, atr14, bbUpper, bbLower, rsi14, macdHist, volMean20, ema84, ema200 } = params;
  const n = candles.length;
  const hurst36 = new Array<number>(n).fill(0.5);
  const hurstClass = new Array<HurstRegimeClass>(n).fill('RANDOM_WALK_NOISE');
  const squeezeState = new Array<SqueezeState>(n).fill('NORMAL');
  const squeezeRatio = new Array<number>(n).fill(1.1);
  const sweepSignal = new Array<'LOW_SWEEP_RECLAIM' | 'HIGH_SWEEP_RECLAIM' | 'NONE'>(n).fill('NONE');
  const fvgSignal = new Array<'BULLISH_FVG' | 'BEARISH_FVG' | 'NONE'>(n).fill('NONE');
  const signedDeltaPct = new Array<number>(n).fill(0);
  const absorption = new Array<'BULL_ABSORPTION' | 'BEAR_ABSORPTION' | 'NONE'>(n).fill('NONE');
  const divergenceSignal = new Array<'BULLISH_DIV' | 'BEARISH_DIV' | 'NONE'>(n).fill('NONE');
  const synthHtfBias = new Array<'BULL' | 'BEAR' | 'NEUTRAL'>(n).fill('NEUTRAL');

  if (n === 0) {
    return {
      hurst36,
      hurstClass,
      squeezeState,
      squeezeRatio,
      sweepSignal,
      fvgSignal,
      signedDeltaPct,
      absorption,
      divergenceSignal,
      synthHtfBias,
    };
  }

  const logCloses = candles.map((c) => Math.log(Math.max(1e-12, c.close)));
  const barClv = new Array<number>(n).fill(0);
  let lastSqueezeBar = -99;
  let lastBullFvgBar = -99;
  let lastBullFvgBottom = 0;
  let lastBearFvgBar = -99;
  let lastBearFvgTop = 0;

  for (let i = 0; i < n; i++) {
    const cur = candles[i];
    const range = Math.max(0, cur.high - cur.low);
    const closePos = range > 0 ? (cur.close - cur.low) / range : 0.5;
    barClv[i] = range > 0 ? clampVal(((cur.close - cur.low) - (cur.high - cur.close)) / range, -1, 1) : 0;

    // 1. Causal Rolling Volume-Weighted Signed Delta (trailing 6 bars)
    const dStart = Math.max(0, i - 5);
    let weightedClv = 0;
    let volTot = 0;
    for (let j = dStart; j <= i; j++) {
      const v = candles[j].volume > 0 ? candles[j].volume : 1;
      weightedClv += barClv[j] * v;
      volTot += v;
    }
    signedDeltaPct[i] = Number((volTot > 0 ? (weightedClv / volTot) * 100 : 0).toFixed(1));

    // 2. Causal Absorption Pin-Bar detection
    const volAvg = volMean20[i] > 0 ? volMean20[i] : cur.volume;
    const volRatio = volAvg > 0 ? cur.volume / volAvg : 1;
    const lowerWick = Math.max(0, Math.min(cur.open, cur.close) - cur.low);
    const upperWick = Math.max(0, cur.high - Math.max(cur.open, cur.close));
    if (range > 0 && volRatio >= 1.1) {
      if (lowerWick / range >= 0.42 && closePos >= 0.56) {
        absorption[i] = 'BULL_ABSORPTION';
      } else if (upperWick / range >= 0.42 && closePos <= 0.44) {
        absorption[i] = 'BEAR_ABSORPTION';
      }
    }

    // 3. Causal Variance-Ratio Generalized Hurst H(2) on trailing 36 bars
    if (i >= 14) {
      const win = Math.min(i, 36);
      const start = i - win;
      let var1 = 0;
      let count1 = 0;
      for (let j = start + 1; j <= i; j++) {
        const r1 = logCloses[j] - logCloses[j - 1];
        var1 += r1 * r1;
        count1 += 1;
      }
      var1 /= Math.max(1, count1);

      let var3 = 0;
      let count3 = 0;
      for (let j = start + 3; j <= i; j++) {
        const r3 = logCloses[j] - logCloses[j - 3];
        var3 += r3 * r3;
        count3 += 1;
      }
      var3 /= Math.max(1, count3);

      let hEst = 0.5;
      if (var1 > 1e-12 && var3 > 1e-12) {
        const vr3 = var3 / (3 * var1);
        const hDelta = Math.log(Math.max(0.25, Math.min(3.5, vr3))) / (2 * Math.log(3));
        hEst = clampVal(0.5 + hDelta, 0.2, 0.85);
      }
      hurst36[i] = Number(hEst.toFixed(3));
      hurstClass[i] =
        hEst >= 0.535
          ? 'TRENDING_PERSISTENT'
          : hEst <= 0.455
            ? 'MEAN_REVERTING'
            : 'RANDOM_WALK_NOISE';
    }

    // 4. Causal TTM Volatility Squeeze (BB 20,2 vs KC 20,1.5)
    const bbU = bbUpper[i];
    const bbL = bbLower[i];
    const atr = atr14[i];
    if (Number.isFinite(bbU) && Number.isFinite(bbL) && Number.isFinite(atr) && atr > 0 && cur.close > 0) {
      const bbW = Math.max(0, bbU - bbL);
      const kcW = 3.0 * atr; // +/- 1.5 * ATR
      const ratio = clampVal(bbW / Math.max(kcW, cur.close * 0.0005), 0.3, 3.0);
      squeezeRatio[i] = Number(ratio.toFixed(3));
      if (ratio < 1.0) {
        lastSqueezeBar = i;
        squeezeState[i] = 'ACTIVE_SQUEEZE';
      } else if (i - lastSqueezeBar <= 3 && ratio > (squeezeRatio[Math.max(0, i - 1)] ?? 1) && ratio >= 1.0) {
        squeezeState[i] = 'SQUEEZE_FIRING';
      } else {
        squeezeState[i] = 'NORMAL';
      }
    }

    // 5. Causal Liquidity Sweep & Reclaim over prior 8-bar swing bounds
    if (i >= 6) {
      const lookStart = Math.max(0, i - 8);
      let priorLow = Infinity;
      let priorHigh = -Infinity;
      for (let j = lookStart; j < i; j++) {
        if (candles[j].low < priorLow) priorLow = candles[j].low;
        if (candles[j].high > priorHigh) priorHigh = candles[j].high;
      }
      if (cur.low < priorLow && cur.close > priorLow && closePos >= 0.5) {
        sweepSignal[i] = 'LOW_SWEEP_RECLAIM';
      } else if (cur.high > priorHigh && cur.close < priorHigh && closePos <= 0.5) {
        sweepSignal[i] = 'HIGH_SWEEP_RECLAIM';
      }
    }

    // 6. Causal 3-Candle Fair Value Gap (within trailing 3 bars & unmitigated)
    if (i >= 2) {
      if (candles[i].low > candles[i - 2].high * 1.0005) {
        lastBullFvgBar = i;
        lastBullFvgBottom = candles[i - 2].high;
      } else if (candles[i].high < candles[i - 2].low * 0.9995) {
        lastBearFvgBar = i;
        lastBearFvgTop = candles[i - 2].low;
      }
      if (i - lastBullFvgBar <= 3 && cur.close >= lastBullFvgBottom) {
        fvgSignal[i] = 'BULLISH_FVG';
      } else if (i - lastBearFvgBar <= 3 && cur.close <= lastBearFvgTop) {
        fvgSignal[i] = 'BEARISH_FVG';
      }
    }

    // 7. Causal RSI & MACD Histogram Pivot Divergence ([i-16..i-4] vs [i-3..i])
    if (i >= 18) {
      const recentStart = i - 3;
      const priorStart = Math.max(0, i - 16);
      const priorEnd = i - 4;
      let priorMinLow = Infinity;
      let priorMaxHigh = -Infinity;
      let priorMinRsi = 100;
      let priorMaxRsi = 0;
      let priorMinHist = Infinity;
      let priorMaxHist = -Infinity;

      for (let j = priorStart; j <= priorEnd; j++) {
        if (candles[j].low < priorMinLow) priorMinLow = candles[j].low;
        if (candles[j].high > priorMaxHigh) priorMaxHigh = candles[j].high;
        if (Number.isFinite(rsi14[j]) && rsi14[j] < priorMinRsi) priorMinRsi = rsi14[j];
        if (Number.isFinite(rsi14[j]) && rsi14[j] > priorMaxRsi) priorMaxRsi = rsi14[j];
        if (Number.isFinite(macdHist[j]) && macdHist[j] < priorMinHist) priorMinHist = macdHist[j];
        if (Number.isFinite(macdHist[j]) && macdHist[j] > priorMaxHist) priorMaxHist = macdHist[j];
      }

      let recentMinLow = Infinity;
      let recentMaxHigh = -Infinity;
      let recentMinRsi = 100;
      let recentMaxRsi = 0;
      let recentMinHist = Infinity;
      let recentMaxHist = -Infinity;

      for (let j = recentStart; j <= i; j++) {
        if (candles[j].low < recentMinLow) recentMinLow = candles[j].low;
        if (candles[j].high > recentMaxHigh) recentMaxHigh = candles[j].high;
        if (Number.isFinite(rsi14[j]) && rsi14[j] < recentMinRsi) recentMinRsi = rsi14[j];
        if (Number.isFinite(rsi14[j]) && rsi14[j] > recentMaxRsi) recentMaxRsi = rsi14[j];
        if (Number.isFinite(macdHist[j]) && macdHist[j] < recentMinHist) recentMinHist = macdHist[j];
        if (Number.isFinite(macdHist[j]) && macdHist[j] > recentMaxHist) recentMaxHist = macdHist[j];
      }

      const curRsi = Number.isFinite(rsi14[i]) ? rsi14[i] : 50;
      const bullRsiDiv =
        recentMinLow <= priorMinLow * 1.003 &&
        recentMinRsi >= priorMinRsi + 2.5 &&
        priorMinRsi <= 45;
      const bullMacdDiv =
        recentMinLow <= priorMinLow * 1.003 &&
        priorMinHist < 0 &&
        recentMinHist > priorMinHist * 0.8;

      const bearRsiDiv =
        recentMaxHigh >= priorMaxHigh * 0.997 &&
        recentMaxRsi <= priorMaxRsi - 2.5 &&
        priorMaxRsi >= 55;
      const bearMacdDiv =
        recentMaxHigh >= priorMaxHigh * 0.997 &&
        priorMaxHist > 0 &&
        recentMaxHist < priorMaxHist * 0.8;

      if ((bullRsiDiv || bullMacdDiv) && cur.close >= cur.open && curRsi <= 58) {
        divergenceSignal[i] = 'BULLISH_DIV';
      } else if ((bearRsiDiv || bearMacdDiv) && cur.close <= cur.open && curRsi >= 42) {
        divergenceSignal[i] = 'BEARISH_DIV';
      }
    }

    // 8. Causal Synthetic 4H Macro Bias from progressive EMA84/EMA200 (zero future leak)
    if (i >= 55) {
      const e84 = ema84[i];
      const e84Prev = ema84[Math.max(0, i - 10)];
      const e200 = ema200[i];
      const slope84Pct = e84Prev > 0 ? ((e84 - e84Prev) / e84Prev) * 100 : 0;
      if (e84 > e200 && slope84Pct > 0.08 && cur.close >= e84 * 0.992) {
        synthHtfBias[i] = 'BULL';
      } else if (e84 < e200 && slope84Pct < -0.08 && cur.close <= e84 * 1.008) {
        synthHtfBias[i] = 'BEAR';
      } else {
        synthHtfBias[i] = 'NEUTRAL';
      }
    }
  }

  return {
    hurst36,
    hurstClass,
    squeezeState,
    squeezeRatio,
    sweepSignal,
    fvgSignal,
    signedDeltaPct,
    absorption,
    divergenceSignal,
    synthHtfBias,
  };
}

export function buildConfluenceSeries(candles: Candle[]): ConfluencePrecomputedSeries {
  const closes = candles.map((c) => c.close);
  const ema9 = calculateEMA(closes, 9);
  const ema21 = calculateEMA(closes, 21);
  const ema50 = computeCausalProgressiveEma(closes, 50);
  const ema84 = computeCausalProgressiveEma(closes, 84);
  const ema200 = computeCausalProgressiveEma(closes, 200);
  const rsi14 = calculateRSI(closes, 14);
  const atr14 = calculateATR(candles, 14);
  const macd = calculateMACD(closes);
  const bb = calculateBollingerBands(closes, 20, 2);
  const supertrend = calculateSupertrend(candles, 10, 3);
  const adxSeries = computeCausalAdxSeries(candles, 14);
  const { volMean20, volZ20 } = computeVolumeStatsSeries(candles, 20);
  const quantSeries = computeCausalInstitutionalQuantSeries(candles);
  const microSeries = computeCausalMicrostructureAndDivergenceSeries({
    candles,
    atr14,
    bbUpper: bb.upper,
    bbLower: bb.lower,
    rsi14,
    macdHist: macd.histogram,
    volMean20,
    ema84,
    ema200,
  });

  return {
    ema9,
    ema21,
    ema50,
    ema84,
    ema200,
    rsi14,
    atr14,
    macdHist: macd.histogram,
    bbUpper: bb.upper,
    bbLower: bb.lower,
    bbBandwidthPct: bb.bandwidthPct,
    supertrend,
    adxSeries,
    volMean20,
    volZ20,
    ...quantSeries,
    ...microSeries,
  };
}

export interface HigherTimeframeBias {
  available: boolean;
  bias: 'BULL' | 'BEAR' | 'NEUTRAL';
  ema21SlopePct: number;
  stDir: 'BULLISH' | 'BEARISH';
}

export function classifyHigherTimeframeBias(htfCandles?: Candle[]): HigherTimeframeBias {
  if (!htfCandles || htfCandles.length < 22) {
    return { available: false, bias: 'NEUTRAL', ema21SlopePct: 0, stDir: 'BULLISH' };
  }
  const closes = htfCandles.map((c) => c.close);
  const ema21 = calculateEMA(closes, 21);
  const ema50 = computeCausalProgressiveEma(closes, 50);
  const st = calculateSupertrend(htfCandles, 10, 3);
  const idx = htfCandles.length - 1;
  const e21 = ema21[idx] ?? closes[idx];
  const e21Prev = ema21[Math.max(0, idx - 3)] ?? e21;
  const e50 = ema50[idx] ?? e21;
  const stDir = st[idx]?.direction ?? 'BULLISH';
  const slopePct = e21Prev > 0 ? ((e21 - e21Prev) / e21Prev) * 100 : 0;
  const lastClose = closes[idx];

  if (e21 > e50 && slopePct > 0.04 && (lastClose >= e21 * 0.99 || stDir === 'BULLISH')) {
    return { available: true, bias: 'BULL', ema21SlopePct: slopePct, stDir };
  }
  if (e21 < e50 && slopePct < -0.04 && (lastClose <= e21 * 1.01 || stDir === 'BEARISH')) {
    return { available: true, bias: 'BEAR', ema21SlopePct: slopePct, stDir };
  }
  return { available: true, bias: 'NEUTRAL', ema21SlopePct: slopePct, stDir };
}

function logisticSigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

export function evaluateAdaptiveConfluenceAtBar(params: {
  candles: Candle[];
  series: ConfluencePrecomputedSeries;
  index: number;
  marketType: MarketType;
  regimeHint?: MarketRegime;
  orderBook?: OrderBookSnapshot;
  htfBias?: HigherTimeframeBias;
}): AdaptiveConfluenceSummary {
  const { candles, series, index, marketType, regimeHint, orderBook, htfBias } = params;
  const cur = candles[index];
  const prev = candles[Math.max(0, index - 1)];

  const ema9 = Number.isFinite(series.ema9[index]) ? series.ema9[index] : cur.close;
  const ema21 = Number.isFinite(series.ema21[index]) ? series.ema21[index] : cur.close;
  const ema21Prev5 = Number.isFinite(series.ema21[Math.max(0, index - 5)])
    ? series.ema21[Math.max(0, index - 5)]
    : ema21;
  const ema50 = Number.isFinite(series.ema50[index]) ? series.ema50[index] : ema21;
  const ema200 = Number.isFinite(series.ema200[index]) ? series.ema200[index] : ema50;
  const rsi = Number.isFinite(series.rsi14[index]) ? series.rsi14[index] : 50;
  const atr =
    Number.isFinite(series.atr14[index]) && series.atr14[index] > 0
      ? series.atr14[index]
      : Math.max(cur.high - cur.low, cur.close * 0.005);
  const histCur = Number.isFinite(series.macdHist[index]) ? series.macdHist[index] : 0;
  const histPrev = Number.isFinite(series.macdHist[Math.max(0, index - 1)])
    ? series.macdHist[Math.max(0, index - 1)]
    : histCur;
  const bbUp = Number.isFinite(series.bbUpper[index]) ? series.bbUpper[index] : cur.close;
  const bbLow = Number.isFinite(series.bbLower[index]) ? series.bbLower[index] : cur.close;
  const bbBw = Number.isFinite(series.bbBandwidthPct[index]) ? series.bbBandwidthPct[index] : 0;
  const stDir = series.supertrend[index]?.direction ?? 'BULLISH';
  const adx = series.adxSeries[index] ?? 0;
  const hasVolume = cur.volume > 0 && series.volMean20[index] > 0;
  const volMean = hasVolume ? series.volMean20[index] : 0;
  const volRatio = hasVolume ? cur.volume / volMean : 0;
  const volZ = hasVolume ? (series.volZ20[index] ?? 0) : 0;

  const kalmanVelPct = series.kalmanVelPct[index] ?? 0;
  const kalmanSignal = series.kalmanSignal[index] ?? 'EQUILIBRIUM';
  const gkRegime = series.gkVolRegime[index] ?? 'NORMAL';
  const cusumBreak = series.cusumBreak[index] ?? 'NONE';
  const vwapZ24 = series.vwapZ24[index] ?? 0;
  const er24 = series.er24[index] ?? 0.35;
  const hurstH = series.hurst36[index] ?? 0.5;
  const hurstClass = series.hurstClass[index] ?? 'RANDOM_WALK_NOISE';
  const squeezeState = series.squeezeState[index] ?? 'NORMAL';
  const squeezeRatio = series.squeezeRatio[index] ?? 1.1;
  const sweep = series.sweepSignal[index] ?? 'NONE';
  const fvg = series.fvgSignal[index] ?? 'NONE';
  const signedDeltaPct = series.signedDeltaPct[index] ?? 0;
  const absorption = series.absorption[index] ?? 'NONE';
  const divergence = series.divergenceSignal[index] ?? 'NONE';

  // Effective HTF: real 4H candles if supplied, else causal synthetic 4H EMA84/200 when history >= 55 bars
  const effectiveHtf: HigherTimeframeBias = htfBias?.available
    ? htfBias
    : index >= 55
      ? {
          available: true,
          bias: series.synthHtfBias[index] ?? 'NEUTRAL',
          ema21SlopePct: 0,
          stDir,
        }
      : { available: false, bias: 'NEUTRAL', ema21SlopePct: 0, stDir };

  const ema21SlopePct = ema21Prev5 > 0 ? ((ema21 - ema21Prev5) / ema21Prev5) * 100 : 0;
  const isTrendMode = adx >= 18 || (hurstClass === 'TRENDING_PERSISTENT' && adx >= 15);
  const barRange = Math.max(0, cur.high - cur.low);
  const rangeAtr = atr > 0 ? barRange / atr : 1;
  const distEma21Atr = atr > 0 ? (cur.close - ema21) / atr : 0;
  const bbSpan = Math.max(bbUp - bbLow, cur.close * 0.0005, 1e-12);
  const pctB = (cur.close - bbLow) / bbSpan;

  const isBullCandle = cur.close > cur.open;
  const isBearCandle = cur.close < cur.open;
  const closePos = barRange > 0 ? (cur.close - cur.low) / barRange : 0.5;
  const upperWickRatio = barRange > 0 ? (cur.high - Math.max(cur.open, cur.close)) / barRange : 0;
  const lowerWickRatio = barRange > 0 ? (Math.min(cur.open, cur.close) - cur.low) / barRange : 0;
  const bullWickRejected = upperWickRatio > 0.58 && closePos < 0.42;
  const bearWickRejected = lowerWickRatio > 0.58 && closePos > 0.58;
  const bullFomoOverextended = distEma21Atr > 1.85 || vwapZ24 > 2.55;
  const bearFomoOverextended = distEma21Atr < -1.85 || vwapZ24 < -2.55;

  // --- Factor 1: Multi-Horizon Trend, Hurst Persistence & Kalman Alignment (0-20) ---
  let trendBull = 0;
  let trendBear = 0;
  if (ema21 > ema50 && ema21SlopePct > 0.02) {
    trendBull =
      14 +
      (cur.close > ema200 ? 3 : 0) +
      (ema9 > ema21 ? 2 : 0) +
      (kalmanVelPct > 0.03 ? 1 : 0) +
      (hurstClass === 'TRENDING_PERSISTENT' ? 2 : 0);
  } else if (
    (!isTrendMode || sweep === 'LOW_SWEEP_RECLAIM' || divergence === 'BULLISH_DIV') &&
    er24 <= 0.48 &&
    rsi <= 44 &&
    isBullCandle
  ) {
    trendBull = sweep === 'LOW_SWEEP_RECLAIM' || divergence === 'BULLISH_DIV' ? 14 : 12;
  }

  if (ema21 < ema50 && ema21SlopePct < -0.02) {
    trendBear =
      14 +
      (cur.close < ema200 ? 3 : 0) +
      (ema9 < ema21 ? 2 : 0) +
      (kalmanVelPct < -0.03 ? 1 : 0) +
      (hurstClass === 'TRENDING_PERSISTENT' ? 2 : 0);
  } else if (
    (!isTrendMode || sweep === 'HIGH_SWEEP_RECLAIM' || divergence === 'BEARISH_DIV') &&
    er24 <= 0.48 &&
    rsi >= 56 &&
    isBearCandle
  ) {
    trendBear = sweep === 'HIGH_SWEEP_RECLAIM' || divergence === 'BEARISH_DIV' ? 14 : 12;
  }

  // --- Factor 2: Institutional Value Zone, Squeeze Ignition, FVG & Sweep Reclaim (0-20) ---
  let zoneBull = 0;
  let zoneBear = 0;
  const bullSweepOrFvg = sweep === 'LOW_SWEEP_RECLAIM' || fvg === 'BULLISH_FVG';
  const bearSweepOrFvg = sweep === 'HIGH_SWEEP_RECLAIM' || fvg === 'BEARISH_FVG';

  if (isTrendMode) {
    const touchedValueBull =
      cur.low <= ema21 * 1.006 || prev.low <= ema21 * 1.006 || cur.low <= ema9 * 1.002;
    if (
      distEma21Atr >= -0.75 &&
      distEma21Atr <= 1.15 &&
      (touchedValueBull || bullSweepOrFvg) &&
      isBullCandle &&
      closePos >= 0.5 &&
      rsi >= 39 &&
      rsi <= 69 &&
      vwapZ24 <= 2.35
    ) {
      zoneBull = 20;
    } else if (
      squeezeState === 'SQUEEZE_FIRING' &&
      ema9 > ema21 &&
      isBullCandle &&
      closePos >= 0.55 &&
      distEma21Atr >= 0 &&
      distEma21Atr <= 1.65 &&
      rsi <= 71
    ) {
      zoneBull = 18; // Explosive TTM Squeeze breakout firing above EMA stack
    } else if (
      distEma21Atr >= -0.45 &&
      distEma21Atr <= 1.35 &&
      (touchedValueBull || bullSweepOrFvg) &&
      isBullCandle &&
      rsi <= 69
    ) {
      zoneBull = 14 + (bullSweepOrFvg ? 3 : 0);
    } else if (
      ema9 > ema21 &&
      ema21 > ema50 &&
      adx >= 20 &&
      distEma21Atr >= 0 &&
      distEma21Atr <= 1.3 &&
      isBullCandle &&
      closePos >= 0.54 &&
      rsi >= 45 &&
      rsi <= 69
    ) {
      zoneBull = 15;
    }

    const touchedValueBear =
      cur.high >= ema21 * 0.994 || prev.high >= ema21 * 0.994 || cur.high >= ema9 * 0.998;
    if (
      distEma21Atr <= 0.75 &&
      distEma21Atr >= -1.15 &&
      (touchedValueBear || bearSweepOrFvg) &&
      isBearCandle &&
      closePos <= 0.5 &&
      rsi <= 61 &&
      rsi >= 31 &&
      vwapZ24 >= -2.35
    ) {
      zoneBear = 20;
    } else if (
      squeezeState === 'SQUEEZE_FIRING' &&
      ema9 < ema21 &&
      isBearCandle &&
      closePos <= 0.45 &&
      distEma21Atr <= 0 &&
      distEma21Atr >= -1.65 &&
      rsi >= 29
    ) {
      zoneBear = 18;
    } else if (
      distEma21Atr <= 0.45 &&
      distEma21Atr >= -1.35 &&
      (touchedValueBear || bearSweepOrFvg) &&
      isBearCandle &&
      rsi >= 31
    ) {
      zoneBear = 14 + (bearSweepOrFvg ? 3 : 0);
    } else if (
      ema9 < ema21 &&
      ema21 < ema50 &&
      adx >= 20 &&
      distEma21Atr <= 0 &&
      distEma21Atr >= -1.3 &&
      isBearCandle &&
      closePos <= 0.46 &&
      rsi <= 55 &&
      rsi >= 31
    ) {
      zoneBear = 15;
    }
  } else {
    if ((pctB <= 0.3 || sweep === 'LOW_SWEEP_RECLAIM') && rsi <= 42 && isBullCandle && closePos >= 0.5) {
      zoneBull = 20;
    } else if ((pctB <= 0.38 || vwapZ24 <= -0.95) && rsi <= 44 && isBullCandle) {
      zoneBull = 14;
    }
    if ((pctB >= 0.7 || sweep === 'HIGH_SWEEP_RECLAIM') && rsi >= 58 && isBearCandle && closePos <= 0.5) {
      zoneBear = 20;
    } else if ((pctB >= 0.62 || vwapZ24 >= 0.95) && rsi >= 56 && isBearCandle) {
      zoneBear = 14;
    }
  }

  if (bullWickRejected || bullFomoOverextended) {
    zoneBull = Math.max(0, zoneBull - (bullWickRejected ? 6 : 4));
  }
  if (bearWickRejected || bearFomoOverextended) {
    zoneBear = Math.max(0, zoneBear - (bearWickRejected ? 6 : 4));
  }

  zoneBull = Math.min(20, zoneBull);
  zoneBear = Math.min(20, zoneBear);

  // --- Factor 3: Momentum Inflection, Kalman Impulse, CUSUM & Pivot Divergence (0-20) ---
  let momBull = 0;
  let momBear = 0;
  if (histCur > histPrev) momBull += 9;
  if (histCur > 0) momBull += 4;
  if (stDir === 'BULLISH') momBull += 5;
  if (kalmanSignal === 'IMPULSE_UP') momBull += 2;
  else if (kalmanSignal === 'IMPULSE_DOWN') momBull = Math.max(0, momBull - 4);
  if (cusumBreak === 'BULLISH_BREAK') momBull += 2;
  if (divergence === 'BULLISH_DIV') momBull += 5;
  else if (divergence === 'BEARISH_DIV') momBull = Math.max(0, momBull - 4);

  if (histCur < histPrev) momBear += 9;
  if (histCur < 0) momBear += 4;
  if (stDir === 'BEARISH') momBear += 5;
  if (kalmanSignal === 'IMPULSE_DOWN') momBear += 2;
  else if (kalmanSignal === 'IMPULSE_UP') momBear = Math.max(0, momBear - 4);
  if (cusumBreak === 'BEARISH_BREAK') momBear += 2;
  if (divergence === 'BEARISH_DIV') momBear += 5;
  else if (divergence === 'BULLISH_DIV') momBear = Math.max(0, momBear - 4);

  momBull = Math.min(20, momBull);
  momBear = Math.min(20, momBear);

  // --- Factor 4: Volume Participation Z-Score, Signed Delta & Absorption (0-20) ---
  let volBull = 0;
  let volBear = 0;
  if (!hasVolume) {
    volBull = isBullCandle ? 7 : 0;
    volBear = isBearCandle ? 7 : 0;
  } else {
    if (isBullCandle) {
      volBull = volRatio >= 0.85 ? (volZ >= 0.35 ? 18 : 15) : volRatio >= 0.65 ? 10 : 5;
    } else if (volRatio >= 1.05 && closePos >= 0.56) {
      volBull = 11;
    }
    if (signedDeltaPct >= 14) volBull += 2;
    if (absorption === 'BULL_ABSORPTION') volBull += 3;

    if (isBearCandle) {
      volBear = volRatio >= 0.85 ? (volZ >= 0.35 ? 18 : 15) : volRatio >= 0.65 ? 10 : 5;
    } else if (volRatio >= 1.05 && closePos <= 0.44) {
      volBear = 11;
    }
    if (signedDeltaPct <= -14) volBear += 2;
    if (absorption === 'BEAR_ABSORPTION') volBear += 3;
  }

  volBull = Math.min(20, volBull);
  volBear = Math.min(20, volBear);

  // --- Factor 5: Garman-Klass Volatility, Hurst Chop Filter & Order Book Gate (0-20) ---
  const panicRegime = regimeHint === 'PANIC_MARKET' || regimeHint === 'LIQUIDITY_CRISIS';
  const hasRealBook = Boolean(
    orderBook &&
      orderBook.dataStatus !== 'UNAVAILABLE' &&
      orderBook.bids.length > 0 &&
      orderBook.asks.length > 0 &&
      orderBook.bids[0].price > 0 &&
      orderBook.asks[0].price > orderBook.bids[0].price,
  );
  const spreadBad = hasRealBook && orderBook ? orderBook.spreadBps >= 25 : false;
  const gkShock = gkRegime === 'EXTREME_SHOCK' && rangeAtr > 2.2;
  const shockVeto = panicRegime || rangeAtr > 3.2 || spreadBad || gkShock;

  const isLowEdgeChop =
    hurstClass === 'RANDOM_WALK_NOISE' &&
    adx < 17.5 &&
    er24 < 0.18 &&
    squeezeState !== 'SQUEEZE_FIRING' &&
    sweep === 'NONE' &&
    divergence === 'NONE';

  let gateBull = 0;
  let gateBear = 0;
  if (!shockVeto) {
    let baseGate =
      rangeAtr <= 2.4 && bbBw >= 0.8 && bbBw <= 14 ? 20 : rangeAtr <= 3.0 ? 13 : 8;
    if (isLowEdgeChop) {
      baseGate = Math.max(6, baseGate - 8);
    }
    const bookBonusBull =
      hasRealBook && orderBook
        ? orderBook.imbalanceRatio > 0.12
          ? 0
          : orderBook.imbalanceRatio < -0.35
            ? -8
            : 0
        : 0;
    const bookBonusBear =
      hasRealBook && orderBook
        ? orderBook.imbalanceRatio < -0.12
          ? 0
          : orderBook.imbalanceRatio > 0.35
            ? -8
            : 0
        : 0;
    gateBull = Math.max(0, baseGate + bookBonusBull);
    gateBear = Math.max(0, baseGate + bookBonusBear);
  }

  const htfBullBonus = effectiveHtf.available
    ? effectiveHtf.bias === 'BULL'
      ? 4
      : effectiveHtf.bias === 'BEAR'
        ? -6
        : 0
    : 0;
  const htfBearBonus = effectiveHtf.available
    ? effectiveHtf.bias === 'BEAR'
      ? 4
      : effectiveHtf.bias === 'BULL'
        ? -6
        : 0
    : 0;

  const cappedTrendBull = Math.min(20, trendBull);
  const cappedTrendBear = Math.min(20, trendBear);

  const bullScore = Math.max(
    0,
    Math.min(100, cappedTrendBull + zoneBull + momBull + volBull + gateBull + htfBullBonus),
  );
  const bearScore = Math.max(
    0,
    Math.min(100, cappedTrendBear + zoneBear + momBear + volBear + gateBear + htfBearBonus),
  );

  // Counter-HTF filter: require elite confluence (>=84) to trade against higher-timeframe structural flow
  const minLongScore = effectiveHtf.available && effectiveHtf.bias === 'BEAR' ? 84 : 71;
  const minShortScore = effectiveHtf.available && effectiveHtf.bias === 'BULL' ? 84 : 71;

  let direction: OrderSide | 'NO_TRADE' = 'NO_TRADE';
  if (!shockVeto) {
    if (
      !bullWickRejected &&
      !bullFomoOverextended &&
      bullScore >= minLongScore &&
      cappedTrendBull >= 12 &&
      zoneBull >= 13 &&
      bullScore - bearScore >= 21 &&
      bearScore <= 45
    ) {
      direction = 'LONG';
    } else if (
      marketType !== 'SPOT' &&
      !bearWickRejected &&
      !bearFomoOverextended &&
      bearScore >= minShortScore &&
      cappedTrendBear >= 12 &&
      zoneBear >= 13 &&
      bearScore - bullScore >= 21 &&
      bullScore <= 45
    ) {
      direction = 'SHORT';
    }
  }

  const activeSide: OrderSide =
    direction === 'SHORT' || (direction === 'NO_TRADE' && bearScore > bullScore)
      ? 'SHORT'
      : 'LONG';
  const activeScore = activeSide === 'LONG' ? bullScore : bearScore;

  let htfAlignment: HtfAlignment = 'NEUTRAL';
  if (effectiveHtf.available) {
    if (effectiveHtf.bias === 'BULL') {
      htfAlignment = activeSide === 'LONG' ? 'ALIGNED_BULL' : 'COUNTER_TREND';
    } else if (effectiveHtf.bias === 'BEAR') {
      htfAlignment = activeSide === 'SHORT' ? 'ALIGNED_BEAR' : 'COUNTER_TREND';
    }
  }

  const htfAligned = htfAlignment === 'ALIGNED_BULL' || htfAlignment === 'ALIGNED_BEAR';
  const isBreakoutSleeve =
    squeezeState === 'SQUEEZE_FIRING' ||
    (cusumBreak !== 'NONE' && ((activeSide === 'LONG' && cusumBreak === 'BULLISH_BREAK') || (activeSide === 'SHORT' && cusumBreak === 'BEARISH_BREAK')));
  const isSweepReversionSleeve =
    !isTrendMode ||
    (activeSide === 'LONG' && (sweep === 'LOW_SWEEP_RECLAIM' || divergence === 'BULLISH_DIV')) ||
    (activeSide === 'SHORT' && (sweep === 'HIGH_SWEEP_RECLAIM' || divergence === 'BEARISH_DIV'));

  const activeSleeve: AlphaRegimeSleeve = shockVeto
    ? 'STANDBY'
    : isBreakoutSleeve && isTrendMode
      ? 'SQUEEZE_BREAKOUT'
      : isSweepReversionSleeve && !isTrendMode
        ? 'SWEEP_REVERSION'
        : isTrendMode
          ? 'TREND_PULLBACK'
          : 'SWEEP_REVERSION';

  const stopAtrMult = isBreakoutSleeve ? 1.65 : isTrendMode ? 1.7 : 1.55;
  const tpAtrMult = htfAligned
    ? isBreakoutSleeve
      ? 2.75
      : isTrendMode
        ? 2.55
        : 2.35
    : isTrendMode
      ? 2.35
      : 2.15;
  const breakevenTriggerR = 0.95;

  // Bayesian Log-Odds probability over orthogonal causal features (bounds strictly 30%..78%)
  const divAligned =
    (activeSide === 'LONG' && divergence === 'BULLISH_DIV') ||
    (activeSide === 'SHORT' && divergence === 'BEARISH_DIV');
  const sweepAligned =
    (activeSide === 'LONG' && sweep === 'LOW_SWEEP_RECLAIM') ||
    (activeSide === 'SHORT' && sweep === 'HIGH_SWEEP_RECLAIM');
  const fvgAligned =
    (activeSide === 'LONG' && fvg === 'BULLISH_FVG') ||
    (activeSide === 'SHORT' && fvg === 'BEARISH_FVG');

  const logOdds =
    -0.12 +
    ((activeScore - 50) / 22) * 0.45 +
    (htfAligned ? 0.22 : htfAlignment === 'COUNTER_TREND' ? -0.45 : 0) +
    (hurstClass === 'TRENDING_PERSISTENT' && isTrendMode ? 0.14 : isLowEdgeChop ? -0.35 : 0) +
    (divAligned ? 0.2 : 0) +
    (sweepAligned ? 0.18 : 0) +
    (fvgAligned ? 0.12 : 0) +
    (isBreakoutSleeve ? 0.16 : 0);
  const winProbProxy = Number(clampVal(logisticSigmoid(logOdds), 0.3, 0.78).toFixed(4));

  const plannedR = stopAtrMult > 0 ? tpAtrMult / stopAtrMult : 1.5;
  const liveSpreadBps =
    hasRealBook && orderBook && Number.isFinite(orderBook.spreadBps) && orderBook.spreadBps > 0
      ? orderBook.spreadBps
      : 2.0;
  const roundTripCostBps =
    DEFAULT_FEE_MODEL.takerFeeBps * 2 + DEFAULT_FEE_MODEL.slippageBps + liveSpreadBps * 0.5;
  const stopDistBps = cur.close > 0 ? ((stopAtrMult * atr) / cur.close) * 10_000 : 100;
  const costDragR = Math.max(0.03, Math.min(0.95, roundTripCostBps / Math.max(25, stopDistBps)));
  const expectedValueR = Number((winProbProxy * plannedR - (1 - winProbProxy) - costDragR).toFixed(2));
  const recommendedRiskPct =
    direction === 'NO_TRADE'
      ? 0.25
      : activeScore >= 82 && htfAligned
        ? 0.75
        : activeScore >= 74
          ? 0.55
          : 0.4;

  const regimeMode: AdaptiveConfluenceSummary['regimeMode'] = shockVeto
    ? 'STANDBY'
    : isTrendMode
      ? 'TREND_PULLBACK'
      : 'MEAN_REVERSION';

  const factors: AdaptiveConfluenceFactor[] = [
    {
      id: 'TREND',
      label: 'Trend Hierarchy (EMA21/50/200 + Kalman + Hurst + 4H)',
      score: activeSide === 'LONG' ? cappedTrendBull : cappedTrendBear,
      maxScore: 20,
      passed: (activeSide === 'LONG' ? cappedTrendBull : cappedTrendBear) >= 12,
      detail: `Slope5=${ema21SlopePct.toFixed(2)}%, ADX=${adx.toFixed(1)}, H=${hurstH.toFixed(2)}, Kal=${kalmanVelPct >= 0 ? '+' : ''}${kalmanVelPct.toFixed(2)}%${effectiveHtf.available ? `, HTF=${effectiveHtf.bias}` : ''}`,
    },
    {
      id: 'VALUE_ZONE',
      label: isTrendMode ? 'Value Zone, Squeeze & Sweep/FVG' : 'Sweep Reversion %B & VWAP-Z',
      score: activeSide === 'LONG' ? zoneBull : zoneBear,
      maxScore: 20,
      passed: (activeSide === 'LONG' ? zoneBull : zoneBear) >= 13,
      detail: `DistEMA21=${distEma21Atr.toFixed(2)} ATR, VWAP-Z=${vwapZ24.toFixed(2)}, Sqz=${squeezeState}${sweep !== 'NONE' ? `, ${sweep}` : ''}${fvg !== 'NONE' ? `, ${fvg}` : ''}`,
    },
    {
      id: 'MOMENTUM',
      label: 'MACD Inflection, Supertrend & Pivot Divergence',
      score: activeSide === 'LONG' ? momBull : momBear,
      maxScore: 20,
      passed: (activeSide === 'LONG' ? momBull : momBear) >= 12,
      detail: `Hist ${histCur - histPrev >= 0 ? '↑' : '↓'}, ST=${stDir}${divergence !== 'NONE' ? `, ${divergence}` : ''}${cusumBreak !== 'NONE' ? `, ${cusumBreak}` : ''}`,
    },
    {
      id: 'VOLUME',
      label: 'Volume Z-Score, Signed Delta & Absorption',
      score: activeSide === 'LONG' ? volBull : volBear,
      maxScore: 20,
      passed: (activeSide === 'LONG' ? volBull : volBear) >= 14,
      detail: hasVolume
        ? `Vol=${volRatio.toFixed(2)}x (Z=${volZ.toFixed(2)}, Δ=${signedDeltaPct >= 0 ? '+' : ''}${signedDeltaPct}%${absorption !== 'NONE' ? `, ${absorption}` : ''})`
        : 'No volume data',
    },
    {
      id: 'VOLATILITY_GATE',
      label: 'Garman-Klass, Hurst Chop & Liquidity Gate',
      score: activeSide === 'LONG' ? gateBull : gateBear,
      maxScore: 20,
      passed: !shockVeto && (activeSide === 'LONG' ? gateBull : gateBear) >= 13,
      detail: shockVeto
        ? `VETO: Range=${rangeAtr.toFixed(2)}x ATR (${gkRegime})`
        : `Range=${rangeAtr.toFixed(2)}x ATR, GK=${gkRegime}, BW=${bbBw.toFixed(1)}%${isLowEdgeChop ? ' (CHOP_DAMPED)' : ''}`,
    },
  ];

  const passedFactors = factors.filter((f) => f.passed).length;

  const alphaTelemetry: CausalAlphaTelemetry = {
    hurstExponent: hurstH,
    hurstRegime: hurstClass,
    efficiencyRatio: Number(er24.toFixed(2)),
    squeezeState,
    squeezeCompressionRatio: squeezeRatio,
    divergenceSignal: divergence,
    sweepSignal: sweep,
    fvgSignal: fvg,
    signedVolumeDeltaPct: signedDeltaPct,
    smartAbsorption: absorption,
    kalmanSignal,
    cusumBreak,
    gkVolRegime: gkRegime,
    activeSleeve,
    bayesianWinProbPct: Number((winProbProxy * 100).toFixed(1)),
  };

  return {
    strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
    strategyName: 'Adaptive Confluence Alpha v6',
    regimeMode,
    activeSleeve,
    direction,
    confluenceScore: activeScore,
    bullScore,
    bearScore,
    passedFactors,
    totalFactors: factors.length,
    shockVeto,
    stopAtrMult,
    tpAtrMult,
    breakevenTriggerR,
    htfAlignment,
    expectedValueR,
    recommendedRiskPct,
    factors,
    alphaTelemetry,
  };
}

/**
 * Strictly causal bar-by-bar evaluator across all 4 institutional high-win-rate strategies.
 * Uses only bars [0..index] — zero look-ahead.
 */
export function evaluateInstitutionalStrategyAtBar(params: {
  strategyId: BacktestStrategyId;
  candles: Candle[];
  series: ConfluencePrecomputedSeries;
  index: number;
  marketType: MarketType;
  baseStopAtrMult: number;
  baseTpAtrMult: number;
}): {
  side: OrderSide | null;
  stopAtrMult: number;
  tpAtrMult: number;
} {
  const {
    strategyId,
    candles,
    series,
    index,
    marketType,
    baseStopAtrMult,
    baseTpAtrMult,
  } = params;

  const cur = candles[index];
  const prev = candles[Math.max(0, index - 1)];
  const ema9 = Number.isFinite(series.ema9[index]) ? series.ema9[index] : cur.close;
  const ema21 = Number.isFinite(series.ema21[index]) ? series.ema21[index] : cur.close;
  const ema50 = Number.isFinite(series.ema50[index]) ? series.ema50[index] : ema21;
  const rsi = Number.isFinite(series.rsi14[index]) ? series.rsi14[index] : 50;
  const atr =
    Number.isFinite(series.atr14[index]) && series.atr14[index] > 0
      ? series.atr14[index]
      : Math.max(cur.high - cur.low, cur.close * 0.005);
  const histCur = Number.isFinite(series.macdHist[index]) ? series.macdHist[index] : 0;
  const histPrev = Number.isFinite(series.macdHist[Math.max(0, index - 1)])
    ? series.macdHist[Math.max(0, index - 1)]
    : histCur;
  const bbUp = Number.isFinite(series.bbUpper[index]) ? series.bbUpper[index] : cur.close;
  const bbLow = Number.isFinite(series.bbLower[index]) ? series.bbLower[index] : cur.close;
  const stDir = series.supertrend[index]?.direction ?? 'BULLISH';
  const adx = series.adxSeries[index] ?? 20;
  const vwap24 = series.vwap24[index] > 0 ? series.vwap24[index] : ema21;
  const vwapZ24 = series.vwapZ24[index] ?? 0;
  const er24 = series.er24[index] ?? 0.35;
  const hurstClass = series.hurstClass[index] ?? 'RANDOM_WALK_NOISE';
  const squeezeState = series.squeezeState[index] ?? 'NORMAL';
  const sweep = series.sweepSignal[index] ?? 'NONE';
  const fvg = series.fvgSignal[index] ?? 'NONE';
  const signedDelta = series.signedDeltaPct[index] ?? 0;
  const absorption = series.absorption[index] ?? 'NONE';
  const divergence = series.divergenceSignal[index] ?? 'NONE';
  const gkRatio = series.gkExpansionRatio[index] ?? 1;
  const gkRegime = series.gkVolRegime[index] ?? 'NORMAL';
  const kalmanVel = series.kalmanVelPct[index] ?? 0;
  const kalmanInnovZ = series.kalmanInnovZ[index] ?? 0;
  const kalmanTrendSigma = series.kalmanTrendSigma[index] ?? 0;
  const kalmanSignal = series.kalmanSignal[index] ?? 'EQUILIBRIUM';
  const cusumBreak = series.cusumBreak[index] ?? 'NONE';
  const cusumBarsSince = series.cusumBarsSince[index] ?? 99;

  const barRange = Math.max(0, cur.high - cur.low);
  const rangeAtr = atr > 0 ? barRange / atr : 1;
  const distEma21Atr = atr > 0 ? (cur.close - ema21) / atr : 0;
  const bbSpan = Math.max(bbUp - bbLow, cur.close * 0.0005, 1e-12);
  const pctB = (cur.close - bbLow) / bbSpan;
  const isBullCandle = cur.close > cur.open;
  const isBearCandle = cur.close < cur.open;
  const closePos = barRange > 0 ? (cur.close - cur.low) / barRange : 0.5;
  const upperWickRatio = barRange > 0 ? (cur.high - Math.max(cur.open, cur.close)) / barRange : 0;
  const lowerWickRatio = barRange > 0 ? (Math.min(cur.open, cur.close) - cur.low) / barRange : 0;
  const bullWickSafe = !(upperWickRatio > 0.54 && closePos < 0.44);
  const bearWickSafe = !(lowerWickRatio > 0.54 && closePos > 0.56);
  const shockGate = rangeAtr <= 2.95 && gkRatio < 1.9 && gkRegime !== 'EXTREME_SHOCK';

  const confluenceSnap = evaluateAdaptiveConfluenceAtBar({
    candles,
    series,
    index,
    marketType,
  });

  if (strategyId === 'ADAPTIVE_CONFLUENCE_ALPHA') {
    if (confluenceSnap.direction === 'LONG' || confluenceSnap.direction === 'SHORT') {
      return {
        side: confluenceSnap.direction,
        stopAtrMult: Math.max(baseStopAtrMult, confluenceSnap.stopAtrMult),
        tpAtrMult: Math.max(baseTpAtrMult, confluenceSnap.tpAtrMult),
      };
    }
    return { side: null, stopAtrMult: baseStopAtrMult, tpAtrMult: baseTpAtrMult };
  }

  // Sleeve B: Kalman-CUSUM Squeeze Breakout Engine
  let kalmanSide: OrderSide | null = null;
  if (
    shockGate &&
    (adx >= 18 || er24 >= 0.22 || kalmanTrendSigma >= 0.9 || squeezeState === 'SQUEEZE_FIRING')
  ) {
    const bullImpulse =
      kalmanVel > 0.03 &&
      (kalmanSignal === 'IMPULSE_UP' || (ema9 > ema21 && ema21 > ema50));
    const bullBreak =
      cusumBreak === 'BULLISH_BREAK' ||
      cusumBarsSince <= 3 ||
      squeezeState === 'SQUEEZE_FIRING' ||
      (histCur > histPrev && histCur > 0);
    if (
      bullImpulse &&
      bullBreak &&
      bullWickSafe &&
      cur.close >= vwap24 * 0.996 &&
      stDir === 'BULLISH' &&
      isBullCandle &&
      closePos >= 0.5 &&
      rsi >= 43 &&
      rsi <= 70 &&
      distEma21Atr <= 1.75 &&
      signedDelta >= -15 &&
      divergence !== 'BEARISH_DIV'
    ) {
      kalmanSide = 'LONG';
    } else if (marketType !== 'SPOT') {
      const bearImpulse =
        kalmanVel < -0.03 &&
        (kalmanSignal === 'IMPULSE_DOWN' || (ema9 < ema21 && ema21 < ema50));
      const bearBreak =
        cusumBreak === 'BEARISH_BREAK' ||
        (cusumBarsSince <= 3 && histCur < 0) ||
        squeezeState === 'SQUEEZE_FIRING' ||
        (histCur < histPrev && histCur < 0);
      if (
        bearImpulse &&
        bearBreak &&
        bearWickSafe &&
        cur.close <= vwap24 * 1.004 &&
        stDir === 'BEARISH' &&
        isBearCandle &&
        closePos <= 0.5 &&
        rsi <= 57 &&
        rsi >= 30 &&
        distEma21Atr >= -1.75 &&
        signedDelta <= 15 &&
        divergence !== 'BULLISH_DIV'
      ) {
        kalmanSide = 'SHORT';
      }
    }
  }

  if (strategyId === 'KALMAN_CUSUM_MOMENTUM') {
    return {
      side: kalmanSide,
      stopAtrMult: Math.max(baseStopAtrMult, squeezeState === 'SQUEEZE_FIRING' ? 1.65 : 1.55),
      tpAtrMult: Math.max(baseTpAtrMult, squeezeState === 'SQUEEZE_FIRING' ? 2.65 : 2.35),
    };
  }

  // Sleeve C: Liquidity Sweep & Pivot Divergence Mean-Reversion (strictly guarded against runaway trend knife-catching)
  let revSide: OrderSide | null = null;
  if (shockGate && rangeAtr <= 2.75) {
    const longSweepReclaim = sweep === 'LOW_SWEEP_RECLAIM' || absorption === 'BULL_ABSORPTION';
    const shortSweepReclaim = sweep === 'HIGH_SWEEP_RECLAIM' || absorption === 'BEAR_ABSORPTION';

    const runawayBear =
      (adx >= 25 && ema21 < ema50 && kalmanSignal === 'IMPULSE_DOWN') ||
      (hurstClass === 'TRENDING_PERSISTENT' && ema21 < ema50 && !longSweepReclaim && divergence !== 'BULLISH_DIV');
    const runawayBull =
      (adx >= 25 && ema21 > ema50 && kalmanSignal === 'IMPULSE_UP') ||
      (hurstClass === 'TRENDING_PERSISTENT' && ema21 > ema50 && !shortSweepReclaim && divergence !== 'BEARISH_DIV');

    if (
      !runawayBear &&
      bullWickSafe &&
      (pctB <= 0.28 || vwapZ24 <= -1.05 || divergence === 'BULLISH_DIV' || longSweepReclaim) &&
      rsi <= 43 &&
      ((isBullCandle && closePos >= 0.52) || longSweepReclaim) &&
      (histCur >= histPrev || cur.close > prev.close || kalmanInnovZ <= -1.2 || divergence === 'BULLISH_DIV')
    ) {
      revSide = 'LONG';
    } else if (
      marketType !== 'SPOT' &&
      !runawayBull &&
      bearWickSafe &&
      (pctB >= 0.72 || vwapZ24 >= 1.05 || divergence === 'BEARISH_DIV' || shortSweepReclaim) &&
      rsi >= 57 &&
      ((isBearCandle && closePos <= 0.48) || shortSweepReclaim) &&
      (histCur <= histPrev || cur.close < prev.close || kalmanInnovZ >= 1.2 || divergence === 'BEARISH_DIV')
    ) {
      revSide = 'SHORT';
    }
  }

  if (strategyId === 'QUANT_LIQUIDITY_REVERSION') {
    return {
      side: revSide,
      stopAtrMult: Math.max(baseStopAtrMult, 1.55),
      tpAtrMult: Math.max(baseTpAtrMult, 2.25),
    };
  }

  // Sleeve D: Omnisent Elite Ensemble v6 (Regime-Adaptive Meta-Router)
  if (!confluenceSnap.shockVeto && shockGate) {
    const isTrendingRegime = hurstClass === 'TRENDING_PERSISTENT' || adx >= 21;
    const bullRegimeBoost =
      (isTrendingRegime && kalmanSide === 'LONG' ? 0.55 : 0) +
      (!isTrendingRegime && revSide === 'LONG' ? 0.45 : 0) +
      (divergence === 'BULLISH_DIV' ? 0.55 : 0) +
      (sweep === 'LOW_SWEEP_RECLAIM' || fvg === 'BULLISH_FVG' ? 0.45 : 0) +
      (squeezeState === 'SQUEEZE_FIRING' && ema9 > ema21 ? 0.45 : 0);
    const bearRegimeBoost =
      (isTrendingRegime && kalmanSide === 'SHORT' ? 0.55 : 0) +
      (!isTrendingRegime && revSide === 'SHORT' ? 0.45 : 0) +
      (divergence === 'BEARISH_DIV' ? 0.55 : 0) +
      (sweep === 'HIGH_SWEEP_RECLAIM' || fvg === 'BEARISH_FVG' ? 0.45 : 0) +
      (squeezeState === 'SQUEEZE_FIRING' && ema9 < ema21 ? 0.45 : 0);

    const bullConsensus =
      (confluenceSnap.direction === 'LONG' ? 2.0 : confluenceSnap.bullScore >= 66 ? 1.0 : 0) +
      (kalmanSide === 'LONG' ? 1.9 : 0) +
      (revSide === 'LONG' ? 1.55 : 0) +
      (kalmanVel > 0.03 ? 0.65 : 0) +
      (stDir === 'BULLISH' ? 0.45 : 0) +
      bullRegimeBoost;
    const bearConsensus =
      (confluenceSnap.direction === 'SHORT' ? 2.0 : confluenceSnap.bearScore >= 66 ? 1.0 : 0) +
      (kalmanSide === 'SHORT' ? 1.9 : 0) +
      (revSide === 'SHORT' ? 1.55 : 0) +
      (kalmanVel < -0.03 ? 0.65 : 0) +
      (stDir === 'BEARISH' ? 0.45 : 0) +
      bearRegimeBoost;

    const bayesProb = confluenceSnap.alphaTelemetry?.bayesianWinProbPct ?? 50;

    if (
      bullWickSafe &&
      bullConsensus >= 2.9 &&
      bearConsensus <= 1.1 &&
      confluenceSnap.bullScore - confluenceSnap.bearScore >= 17 &&
      bayesProb >= 52.5
    ) {
      return {
        side: 'LONG',
        stopAtrMult: Math.max(baseStopAtrMult, squeezeState === 'SQUEEZE_FIRING' ? 1.7 : 1.65),
        tpAtrMult: Math.max(baseTpAtrMult, confluenceSnap.htfAlignment === 'ALIGNED_BULL' ? 2.65 : 2.4),
      };
    }
    if (
      marketType !== 'SPOT' &&
      bearWickSafe &&
      bearConsensus >= 2.9 &&
      bullConsensus <= 1.1 &&
      confluenceSnap.bearScore - confluenceSnap.bullScore >= 17 &&
      bayesProb >= 52.5
    ) {
      return {
        side: 'SHORT',
        stopAtrMult: Math.max(baseStopAtrMult, squeezeState === 'SQUEEZE_FIRING' ? 1.7 : 1.65),
        tpAtrMult: Math.max(baseTpAtrMult, confluenceSnap.htfAlignment === 'ALIGNED_BEAR' ? 2.65 : 2.4),
      };
    }
  }

  return { side: null, stopAtrMult: baseStopAtrMult, tpAtrMult: baseTpAtrMult };
}

export function computeAdaptiveConfluenceLiveSnapshot(params: {
  candles: Candle[];
  htfCandles?: Candle[];
  indicators: TechnicalIndicators;
  regime: MarketRegime;
  marketType: MarketType;
  orderBook?: OrderBookSnapshot;
}): AdaptiveConfluenceSummary {
  const { candles, htfCandles, regime, marketType, orderBook } = params;
  if (candles.length < 15) {
    return {
      strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
      strategyName: 'Adaptive Confluence Alpha v6',
      regimeMode: 'STANDBY',
      activeSleeve: 'STANDBY',
      direction: 'NO_TRADE',
      confluenceScore: 0,
      bullScore: 0,
      bearScore: 0,
      passedFactors: 0,
      totalFactors: 5,
      shockVeto: true,
      stopAtrMult: 1.7,
      tpAtrMult: 2.55,
      breakevenTriggerR: 0.95,
      htfAlignment: 'NEUTRAL',
      expectedValueR: -0.2,
      recommendedRiskPct: 0.25,
      factors: [],
    };
  }
  const series = buildConfluenceSeries(candles);
  const htfBias = classifyHigherTimeframeBias(htfCandles);
  const lastIdx = candles.length - 1;
  const currentSnap = evaluateAdaptiveConfluenceAtBar({
    candles,
    series,
    index: lastIdx,
    marketType,
    regimeHint: regime,
    orderBook,
    htfBias,
  });

  if (currentSnap.direction !== 'NO_TRADE' || currentSnap.shockVeto || candles.length < 22) {
    return currentSnap;
  }

  // Fallback to most recently closed bar (lastIdx - 1) if still within valid entry proximity & un-invalidated
  const prevSnap = evaluateAdaptiveConfluenceAtBar({
    candles,
    series,
    index: lastIdx - 1,
    marketType,
    regimeHint: regime,
    orderBook,
    htfBias,
  });
  if (prevSnap.direction === 'NO_TRADE' || prevSnap.shockVeto) {
    return currentSnap;
  }

  const curBar = candles[lastIdx];
  const prevBar = candles[lastIdx - 1];
  const curAtr = Math.max(series.atr14[lastIdx] || 0, curBar.close * 0.01);
  const priceDrift = Math.abs(curBar.close - prevBar.close);
  const stillAlignedWithPrev =
    prevSnap.direction === 'LONG'
      ? curBar.close >= prevBar.low && priceDrift <= curAtr * 0.85 && currentSnap.bullScore >= 60
      : curBar.close <= prevBar.high && priceDrift <= curAtr * 0.85 && currentSnap.bearScore >= 60;

  return stillAlignedWithPrev ? prevSnap : currentSnap;
}
