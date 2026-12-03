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
  BacktestStrategyId,
  Candle,
  CusumBreakSignal,
  GarmanKlassVolRegime,
  HtfAlignment,
  KalmanTrendSignal,
  MarketRegime,
  MarketType,
  OrderBookSnapshot,
  OrderSide,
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
    label: 'Adaptive Confluence Alpha v5 (Institutional)',
    shortLabel: 'Adaptive Alpha v5',
    tier: 'INSTITUTIONAL_ALPHA',
    description:
      'Chiến lược đa nhân tố 5 lớp + Kalman/VWAP + 4H/1H HTF + Chandelier Trailing ATR 3 tầng (+0.95R Hòa vốn, +1.35R Khóa lãi, +1.80R Trailing) tối ưu Win Rate & Profit Factor.',
  },
  {
    id: 'KALMAN_CUSUM_MOMENTUM',
    label: 'Kalman-CUSUM Breakout Engine (Quant V2)',
    shortLabel: 'Kalman-CUSUM V2',
    tier: 'QUANT_ELITE',
    description:
      'Kết hợp Bộ lọc Kalman Huber loại nhiễu râu nến + Điểm gãy cấu trúc CUSUM + VWAP + Garman-Klass Volatility Gate, bắt sóng bứt phá xác suất thắng cao.',
  },
  {
    id: 'QUANT_LIQUIDITY_REVERSION',
    label: 'Quant Liquidity Mean-Reversion (StatArb)',
    shortLabel: 'Liquidity Reversion',
    tier: 'INSTITUTIONAL_ALPHA',
    description:
      'Hồi quy thống kê VWAP-Z & Bollinger %B tại vùng quét thanh khoản có nến xác nhận, tự động khóa chiều ngược pha khi xu hướng ADX/Kalman chạy mạnh.',
  },
  {
    id: 'INSTITUTIONAL_ALPHA_ENSEMBLE',
    label: 'Omnisent Elite Ensemble v5 (Multi-Alpha)',
    shortLabel: 'Elite Ensemble v5',
    tier: 'QUANT_ELITE',
    description:
      'Hợp nhất đồng thuận đa lõi (Confluence v5 + Kalman-CUSUM + Liquidity Reversion + Garman-Klass) chỉ vào lệnh khi ≥ 2 mô hình định lượng cùng xác nhận.',
  },
];

const STRATEGY_DESCRIPTIONS_EN: Record<BacktestStrategyId, string> = {
  ADAPTIVE_CONFLUENCE_ALPHA:
    '5-layer multi-factor engine + Kalman/VWAP + 4H/1H HTF alignment + 3-tier Chandelier ATR trailing (+0.95R breakeven, +1.35R step lock, +1.80R ATR trail) optimized for Win Rate & Profit Factor.',
  KALMAN_CUSUM_MOMENTUM:
    'Combines Huber-Kalman velocity drift + Symmetric CUSUM structural breakpoints + VWAP anchor + Garman-Klass shock gate for high-win-rate directional breakouts.',
  QUANT_LIQUIDITY_REVERSION:
    'Regime-gated VWAP Z-Score & Bollinger %B statistical sweep reversion with rejection candle confirmation; blocks counter-trend knife-catching during runaway trends.',
  INSTITUTIONAL_ALPHA_ENSEMBLE:
    'Multi-alpha consensus meta-strategy fusing Adaptive Confluence v5, Kalman-CUSUM, Liquidity Reversion & Garman-Klass volatility filtering for institutional consistency.',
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
  gkExpansionRatio: number[];
  gkVolRegime: GarmanKlassVolRegime[];
  kalmanVelPct: number[];
  kalmanInnovZ: number[];
  kalmanTrendSigma: number[];
  kalmanSignal: KalmanTrendSignal[];
  cusumBreak: CusumBreakSignal[];
  cusumBarsSince: number[];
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

    // Causal rolling baseline variance over last up to 40 bars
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

    const zRet = logRets[i] / sigma;
    sPos = Math.max(0, sPos + zRet);
    sNeg = Math.max(0, sNeg - zRet);

    if (sPos >= thresholdSigma && sPos >= sNeg) {
      lastBreakDir = 'BULLISH_BREAK';
      lastBreakIdx = i;
      sPos = 0;
      sNeg = 0;
    } else if (sNeg >= thresholdSigma && sNeg > sPos) {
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

export function buildConfluenceSeries(candles: Candle[]): ConfluencePrecomputedSeries {
  const closes = candles.map((c) => c.close);
  const ema9 = calculateEMA(closes, 9);
  const ema21 = calculateEMA(closes, 21);
  const ema50 = calculateEMA(closes, Math.min(50, Math.max(21, closes.length - 2)));
  const ema200 = calculateEMA(closes, Math.min(200, Math.max(30, closes.length - 2)));
  const rsi14 = calculateRSI(closes, 14);
  const atr14 = calculateATR(candles, 14);
  const macd = calculateMACD(closes);
  const bb = calculateBollingerBands(closes, 20, 2);
  const supertrend = calculateSupertrend(candles, 10, 3);
  const adxSeries = computeCausalAdxSeries(candles, 14);
  const { volMean20, volZ20 } = computeVolumeStatsSeries(candles, 20);
  const quantSeries = computeCausalInstitutionalQuantSeries(candles);

  return {
    ema9,
    ema21,
    ema50,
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
  const ema50 = calculateEMA(closes, Math.min(50, Math.max(21, closes.length - 2)));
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
  const vwapZ24 = series.vwapZ24[index] ?? 0;
  const er24 = series.er24[index] ?? 0.35;

  const ema21SlopePct = ema21Prev5 > 0 ? ((ema21 - ema21Prev5) / ema21Prev5) * 100 : 0;
  const isTrendMode = adx >= 18.5;
  const barRange = Math.max(0, cur.high - cur.low);
  const rangeAtr = atr > 0 ? barRange / atr : 1;
  const distEma21Atr = atr > 0 ? (cur.close - ema21) / atr : 0;
  const bbSpan = Math.max(bbUp - bbLow, cur.close * 0.0005, 1e-12);
  const pctB = (cur.close - bbLow) / bbSpan;

  const isBullCandle = cur.close > cur.open;
  const isBearCandle = cur.close < cur.open;
  const closePos = barRange > 0 ? (cur.close - cur.low) / barRange : 0.5;

  // --- Factor 1: Multi-Horizon Trend & Kalman Alignment (0-20) ---
  let trendBull = 0;
  let trendBear = 0;
  if (ema21 > ema50 && ema21SlopePct > 0.02) {
    trendBull =
      14 +
      (cur.close > ema200 ? 4 : 0) +
      (ema9 > ema21 ? 2 : 0) +
      (kalmanVelPct > 0.03 ? 2 : 0);
  } else if (!isTrendMode && er24 <= 0.42 && rsi <= 39 && isBullCandle) {
    trendBull = 12; // Mean-reversion stabilization allowance in non-trending regime
  }

  if (ema21 < ema50 && ema21SlopePct < -0.02) {
    trendBear =
      14 +
      (cur.close < ema200 ? 4 : 0) +
      (ema9 < ema21 ? 2 : 0) +
      (kalmanVelPct < -0.03 ? 2 : 0);
  } else if (!isTrendMode && er24 <= 0.42 && rsi >= 61 && isBearCandle) {
    trendBear = 12;
  }

  // --- Factor 2: Institutional Pullback / Mean-Reversion Value Zone (0-20) ---
  let zoneBull = 0;
  let zoneBear = 0;
  if (isTrendMode) {
    const touchedValueBull =
      cur.low <= ema21 * 1.006 || prev.low <= ema21 * 1.006 || cur.low <= ema9 * 1.002;
    if (
      distEma21Atr >= -0.75 &&
      distEma21Atr <= 1.1 &&
      touchedValueBull &&
      isBullCandle &&
      closePos >= 0.5 &&
      rsi >= 40 &&
      rsi <= 68 &&
      vwapZ24 <= 2.35
    ) {
      zoneBull = 20;
    } else if (
      distEma21Atr >= -0.4 &&
      distEma21Atr <= 1.3 &&
      touchedValueBull &&
      isBullCandle &&
      rsi <= 68
    ) {
      zoneBull = 14;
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
      distEma21Atr >= -1.1 &&
      touchedValueBear &&
      isBearCandle &&
      closePos <= 0.5 &&
      rsi <= 60 &&
      rsi >= 32 &&
      vwapZ24 >= -2.35
    ) {
      zoneBear = 20;
    } else if (
      distEma21Atr <= 0.4 &&
      distEma21Atr >= -1.3 &&
      touchedValueBear &&
      isBearCandle &&
      rsi >= 32
    ) {
      zoneBear = 14;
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
    if (pctB <= 0.28 && rsi <= 39 && isBullCandle && closePos >= 0.5) {
      zoneBull = 20;
    } else if (pctB <= 0.36 && rsi <= 42 && isBullCandle) {
      zoneBull = 13;
    }
    if (pctB >= 0.72 && rsi >= 61 && isBearCandle && closePos <= 0.5) {
      zoneBear = 20;
    } else if (pctB >= 0.64 && rsi >= 58 && isBearCandle) {
      zoneBear = 13;
    }
  }

  // --- Factor 3: Momentum Inflection, Kalman Impulse & Supertrend (0-20) ---
  let momBull = 0;
  let momBear = 0;
  if (histCur > histPrev) momBull += 10;
  if (histCur > 0) momBull += 4;
  if (stDir === 'BULLISH') momBull += 6;
  if (kalmanSignal === 'IMPULSE_UP') momBull = Math.min(20, momBull + 2);
  else if (kalmanSignal === 'IMPULSE_DOWN') momBull = Math.max(0, momBull - 4);

  if (histCur < histPrev) momBear += 10;
  if (histCur < 0) momBear += 4;
  if (stDir === 'BEARISH') momBear += 6;
  if (kalmanSignal === 'IMPULSE_DOWN') momBear = Math.min(20, momBear + 2);
  else if (kalmanSignal === 'IMPULSE_UP') momBear = Math.max(0, momBear - 4);

  // --- Factor 4: Volume Participation Z-Score (0-20) ---
  let volBull = 0;
  let volBear = 0;
  if (!hasVolume) {
    volBull = isBullCandle ? 6 : 0;
    volBear = isBearCandle ? 6 : 0;
  } else {
    if (isBullCandle) {
      volBull = volRatio >= 0.85 ? (volZ >= 0.35 ? 20 : 15) : volRatio >= 0.65 ? 10 : 5;
    } else if (volRatio >= 1.1 && closePos >= 0.58) {
      volBull = 10;
    }
    if (isBearCandle) {
      volBear = volRatio >= 0.85 ? (volZ >= 0.35 ? 20 : 15) : volRatio >= 0.65 ? 10 : 5;
    } else if (volRatio >= 1.1 && closePos <= 0.42) {
      volBear = 10;
    }
  }

  // --- Factor 5: Volatility Regime & Garman-Klass Shock Filter (0-20) ---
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

  let gateBull = 0;
  let gateBear = 0;
  if (!shockVeto) {
    const baseGate =
      rangeAtr <= 2.4 && bbBw >= 0.8 && bbBw <= 14 ? 20 : rangeAtr <= 3.0 ? 13 : 8;
    const bookBonusBull =
      hasRealBook && orderBook
        ? orderBook.imbalanceRatio > 0.1
          ? 0
          : orderBook.imbalanceRatio < -0.35
            ? -8
            : 0
        : 0;
    const bookBonusBear =
      hasRealBook && orderBook
        ? orderBook.imbalanceRatio < -0.1
          ? 0
          : orderBook.imbalanceRatio > 0.35
            ? -8
            : 0
        : 0;
    gateBull = Math.max(0, baseGate + bookBonusBull);
    gateBear = Math.max(0, baseGate + bookBonusBear);
  }

  const htfBullBonus = htfBias?.available
    ? htfBias.bias === 'BULL'
      ? 4
      : htfBias.bias === 'BEAR'
        ? -6
        : 0
    : 0;
  const htfBearBonus = htfBias?.available
    ? htfBias.bias === 'BEAR'
      ? 4
      : htfBias.bias === 'BULL'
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

  // Counter-HTF filter: require elite confluence (>=84) to trade against 4H structural flow
  const minLongScore = htfBias?.available && htfBias.bias === 'BEAR' ? 84 : 71;
  const minShortScore = htfBias?.available && htfBias.bias === 'BULL' ? 84 : 71;

  let direction: OrderSide | 'NO_TRADE' = 'NO_TRADE';
  if (!shockVeto) {
    if (
      bullScore >= minLongScore &&
      cappedTrendBull >= 12 &&
      zoneBull >= 13 &&
      bullScore - bearScore >= 22 &&
      bearScore <= 44
    ) {
      direction = 'LONG';
    } else if (
      marketType !== 'SPOT' &&
      bearScore >= minShortScore &&
      cappedTrendBear >= 12 &&
      zoneBear >= 13 &&
      bearScore - bullScore >= 22 &&
      bullScore <= 44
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
  if (htfBias?.available) {
    if (htfBias.bias === 'BULL') {
      htfAlignment = activeSide === 'LONG' ? 'ALIGNED_BULL' : 'COUNTER_TREND';
    } else if (htfBias.bias === 'BEAR') {
      htfAlignment = activeSide === 'SHORT' ? 'ALIGNED_BEAR' : 'COUNTER_TREND';
    }
  }

  const htfAligned = htfAlignment === 'ALIGNED_BULL' || htfAlignment === 'ALIGNED_BEAR';
  const stopAtrMult = isTrendMode ? 1.7 : 1.55;
  const tpAtrMult = htfAligned ? (isTrendMode ? 2.55 : 2.35) : isTrendMode ? 2.35 : 2.15;
  const breakevenTriggerR = 0.95;

  const winProbProxy = Math.max(
    0.3,
    Math.min(
      0.76,
      0.46 +
        ((activeScore - 50) / 100) * 0.36 +
        (htfAligned ? 0.04 : htfAlignment === 'COUNTER_TREND' ? -0.08 : 0),
    ),
  );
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
      label: 'Trend Hierarchy (EMA21/50/200 + Kalman + 4H)',
      score: activeSide === 'LONG' ? cappedTrendBull : cappedTrendBear,
      maxScore: 20,
      passed: (activeSide === 'LONG' ? cappedTrendBull : cappedTrendBear) >= 12,
      detail: `Slope5=${ema21SlopePct.toFixed(2)}%, ADX=${adx.toFixed(1)}, Kal=${kalmanVelPct >= 0 ? '+' : ''}${kalmanVelPct.toFixed(2)}%${htfBias?.available ? `, 4H=${htfBias.bias}` : ''}`,
    },
    {
      id: 'VALUE_ZONE',
      label: isTrendMode ? 'Value Pullback & VWAP Zone' : 'Mean-Reversion %B & VWAP-Z',
      score: activeSide === 'LONG' ? zoneBull : zoneBear,
      maxScore: 20,
      passed: (activeSide === 'LONG' ? zoneBull : zoneBear) >= 13,
      detail: isTrendMode
        ? `DistEMA21=${distEma21Atr.toFixed(2)} ATR, VWAP-Z=${vwapZ24.toFixed(2)}`
        : `BB %B=${(pctB * 100).toFixed(0)}%, RSI=${rsi.toFixed(1)}, VWAP-Z=${vwapZ24.toFixed(2)}`,
    },
    {
      id: 'MOMENTUM',
      label: 'MACD Inflection & Supertrend',
      score: activeSide === 'LONG' ? momBull : momBear,
      maxScore: 20,
      passed: (activeSide === 'LONG' ? momBull : momBear) >= 12,
      detail: `Hist ${histCur - histPrev >= 0 ? '↑' : '↓'}, ST=${stDir}`,
    },
    {
      id: 'VOLUME',
      label: 'Volume Participation Z-Score',
      score: activeSide === 'LONG' ? volBull : volBear,
      maxScore: 20,
      passed: (activeSide === 'LONG' ? volBull : volBear) >= 14,
      detail: hasVolume ? `Vol=${volRatio.toFixed(2)}x avg (Z=${volZ.toFixed(2)})` : 'No volume data',
    },
    {
      id: 'VOLATILITY_GATE',
      label: 'Garman-Klass & Shock Gate',
      score: activeSide === 'LONG' ? gateBull : gateBear,
      maxScore: 20,
      passed: !shockVeto && (activeSide === 'LONG' ? gateBull : gateBear) >= 13,
      detail: shockVeto
        ? `VETO: Range=${rangeAtr.toFixed(2)}x ATR (${gkRegime})`
        : `Range=${rangeAtr.toFixed(2)}x ATR, GK=${gkRegime}, BW=${bbBw.toFixed(1)}%`,
    },
  ];

  const passedFactors = factors.filter((f) => f.passed).length;

  return {
    strategyId: 'ADAPTIVE_CONFLUENCE_ALPHA',
    strategyName: 'Adaptive Confluence Alpha v5',
    regimeMode,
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

  // Sleeve B: Kalman-CUSUM Institutional Breakout Engine
  let kalmanSide: OrderSide | null = null;
  if (shockGate && (adx >= 18.5 || er24 >= 0.25 || kalmanTrendSigma >= 0.9)) {
    const bullImpulse =
      kalmanVel > 0.03 &&
      (kalmanSignal === 'IMPULSE_UP' || (ema9 > ema21 && ema21 > ema50));
    const bullBreak =
      cusumBreak === 'BULLISH_BREAK' ||
      cusumBarsSince <= 3 ||
      (histCur > histPrev && histCur > 0);
    if (
      bullImpulse &&
      bullBreak &&
      cur.close >= vwap24 * 0.996 &&
      stDir === 'BULLISH' &&
      isBullCandle &&
      closePos >= 0.48 &&
      rsi >= 43 &&
      rsi <= 72 &&
      distEma21Atr <= 1.75
    ) {
      kalmanSide = 'LONG';
    } else if (marketType !== 'SPOT') {
      const bearImpulse =
        kalmanVel < -0.03 &&
        (kalmanSignal === 'IMPULSE_DOWN' || (ema9 < ema21 && ema21 < ema50));
      const bearBreak =
        cusumBreak === 'BEARISH_BREAK' ||
        (cusumBarsSince <= 3 && histCur < 0) ||
        (histCur < histPrev && histCur < 0);
      if (
        bearImpulse &&
        bearBreak &&
        cur.close <= vwap24 * 1.004 &&
        stDir === 'BEARISH' &&
        isBearCandle &&
        closePos <= 0.52 &&
        rsi <= 57 &&
        rsi >= 28 &&
        distEma21Atr >= -1.75
      ) {
        kalmanSide = 'SHORT';
      }
    }
  }

  if (strategyId === 'KALMAN_CUSUM_MOMENTUM') {
    return {
      side: kalmanSide,
      stopAtrMult: Math.max(baseStopAtrMult, 1.55),
      tpAtrMult: Math.max(baseTpAtrMult, 2.35),
    };
  }

  // Sleeve C: Quant Liquidity Mean-Reversion (regime-gated against runaway trends)
  let revSide: OrderSide | null = null;
  if (shockGate && rangeAtr <= 2.75) {
    const lowWindow = candles.slice(Math.max(0, index - 4), index);
    const priorLow = lowWindow.length > 0 ? Math.min(...lowWindow.map((c) => c.low)) : cur.low;
    const priorHigh = lowWindow.length > 0 ? Math.max(...lowWindow.map((c) => c.high)) : cur.high;

    const runawayBear = adx >= 29 && ema21 < ema50 && kalmanSignal === 'IMPULSE_DOWN';
    const runawayBull = adx >= 29 && ema21 > ema50 && kalmanSignal === 'IMPULSE_UP';

    const longSweepReclaim = cur.low < priorLow && cur.close > priorLow;
    const shortSweepReclaim = cur.high > priorHigh && cur.close < priorHigh;

    if (
      !runawayBear &&
      (pctB <= 0.28 || vwapZ24 <= -1.05) &&
      rsi <= 41 &&
      ((isBullCandle && closePos >= 0.52) || longSweepReclaim) &&
      (histCur >= histPrev || cur.close > prev.close || kalmanInnovZ <= -1.2)
    ) {
      revSide = 'LONG';
    } else if (
      marketType !== 'SPOT' &&
      !runawayBull &&
      (pctB >= 0.72 || vwapZ24 >= 1.05) &&
      rsi >= 59 &&
      ((isBearCandle && closePos <= 0.48) || shortSweepReclaim) &&
      (histCur <= histPrev || cur.close < prev.close || kalmanInnovZ >= 1.2)
    ) {
      revSide = 'SHORT';
    }
  }

  if (strategyId === 'QUANT_LIQUIDITY_REVERSION') {
    return {
      side: revSide,
      stopAtrMult: Math.max(baseStopAtrMult, 1.55),
      tpAtrMult: Math.max(baseTpAtrMult, 2.15),
    };
  }

  // Sleeve D: Omnisent Elite Ensemble v5 (multi-alpha institutional consensus)
  if (!confluenceSnap.shockVeto && shockGate) {
    const bullConsensus =
      (confluenceSnap.direction === 'LONG' ? 2.0 : confluenceSnap.bullScore >= 66 ? 1.0 : 0) +
      (kalmanSide === 'LONG' ? 2.0 : 0) +
      (revSide === 'LONG' ? 1.5 : 0) +
      (kalmanVel > 0.03 ? 0.75 : 0) +
      (stDir === 'BULLISH' ? 0.5 : 0);
    const bearConsensus =
      (confluenceSnap.direction === 'SHORT' ? 2.0 : confluenceSnap.bearScore >= 66 ? 1.0 : 0) +
      (kalmanSide === 'SHORT' ? 2.0 : 0) +
      (revSide === 'SHORT' ? 1.5 : 0) +
      (kalmanVel < -0.03 ? 0.75 : 0) +
      (stDir === 'BEARISH' ? 0.5 : 0);

    if (
      bullConsensus >= 2.75 &&
      bearConsensus <= 1.0 &&
      confluenceSnap.bullScore - confluenceSnap.bearScore >= 16
    ) {
      return {
        side: 'LONG',
        stopAtrMult: Math.max(baseStopAtrMult, 1.65),
        tpAtrMult: Math.max(baseTpAtrMult, 2.4),
      };
    }
    if (
      marketType !== 'SPOT' &&
      bearConsensus >= 2.75 &&
      bullConsensus <= 1.0 &&
      confluenceSnap.bearScore - confluenceSnap.bullScore >= 16
    ) {
      return {
        side: 'SHORT',
        stopAtrMult: Math.max(baseStopAtrMult, 1.65),
        tpAtrMult: Math.max(baseTpAtrMult, 2.4),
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
      strategyName: 'Adaptive Confluence Alpha v5',
      regimeMode: 'STANDBY',
      direction: 'NO_TRADE',
      confluenceScore: 0,
      bullScore: 0,
      bearScore: 0,
      passedFactors: 0,
      totalFactors: 5,
      shockVeto: true,
      stopAtrMult: 1.7,
      tpAtrMult: 2.55,
      breakevenTriggerR: 0.55,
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
