import type {
  MarketTicker,
  MarketType,
  OrderSide,
  QuantIntelligenceSnapshot,
  RegimeAnalogSummary,
  RegimeMemoryMatch,
  RegimeMemoryRecord,
  TechnicalIndicators,
  TradingSignal,
} from './types';

export function buildMarketSetupSignature(params: {
  ticker: MarketTicker;
  indicators?: TechnicalIndicators | null;
  signal?: TradingSignal | null;
  quantIntel?: QuantIntelligenceSnapshot | null;
}): string {
  const { ticker, indicators, signal, quantIntel } = params;
  const qi = quantIntel ?? signal?.quantIntel ?? null;
  const v2 = qi?.quantV2 ?? null;
  const parts: string[] = [
    `PAIR=${ticker.symbol}`,
    `MKT=${ticker.marketType}`,
    `EXCHANGE=${ticker.exchange}`,
    `REGIME=${signal?.marketRegime ?? ticker.regime}`,
    `CHG24H=${ticker.change24hPct.toFixed(2)}%`,
    `SPREAD_BPS=${ticker.spreadBps.toFixed(2)}`,
    `LIQ_SCORE=${Math.round(ticker.liquidityScore)}`,
    `FUNDING=${ticker.fundingRatePct !== null ? `${ticker.fundingRatePct.toFixed(4)}%` : 'NA'}`,
  ];

  if (indicators) {
    const emaSpreadPct =
      indicators.ema21 > 0
        ? (((indicators.ema9 - indicators.ema21) / indicators.ema21) * 100).toFixed(3)
        : '0';
    parts.push(
      `RSI14=${indicators.rsi14.toFixed(1)}`,
      `ADX14=${indicators.adx14.toFixed(1)}`,
      `EMA9_21_SPREAD=${emaSpreadPct}%`,
      `MACD_HIST=${indicators.macd.histogram.toFixed(4)}`,
      `BB_WIDTH=${indicators.bollinger.bandwidthPct.toFixed(2)}%`,
      `SUPERTREND=${indicators.supertrend.direction}`,
    );
  }

  if (qi) {
    parts.push(
      `HURST=${qi.hurst.hurstExponent.toFixed(3)}:${qi.hurst.regimeClass}`,
      `KAUFMAN_ER=${qi.hurst.efficiencyRatio.toFixed(3)}`,
      `SQUEEZE=${qi.microstructure.squeezeState}:${qi.microstructure.squeezeCompressionRatio.toFixed(2)}`,
      `VWAP_Z=${qi.microstructure.vwapZScore.toFixed(2)}`,
      `ORDER_FLOW=${qi.microstructure.orderFlowBias}`,
      `OB_IMB=${qi.microstructure.orderBookImbalancePct.toFixed(1)}%`,
      `FVG=${qi.microstructure.fvgSignal}`,
      `SWEEP=${qi.microstructure.liquiditySweep}`,
      `Q_KELLY=${qi.kelly.quarterKellyPct.toFixed(2)}%`,
      `EDGE_SCORE=${qi.compositeEdgeScore}`,
    );
  }

  if (v2) {
    parts.push(
      `KALMAN=${v2.kalman.regimeSignal}:${v2.kalman.velocityPctPerBar.toFixed(3)}%`,
      `GK_VOL=${v2.garmanKlass.volRegime}:${v2.garmanKlass.expansionRatio.toFixed(2)}x`,
      `VPIN=${v2.vpinMicro.toxicityRegime}:${v2.vpinMicro.vpinScore.toFixed(2)}`,
      `CUSUM=${v2.cusum.breakSignal}`,
    );
  }

  if (signal) {
    parts.push(
      `SIGNAL_DIR=${signal.direction}`,
      `HTF=${signal.htfAlignment ?? 'NEUTRAL'}`,
      `RR=${signal.riskReward.toFixed(2)}`,
      `EV_R=${(signal.expectedValueR ?? 0).toFixed(2)}`,
      `CONFLUENCE=${signal.quantAlpha?.confluenceScore ?? signal.quantScore}`,
    );
  }

  return parts.join(' | ');
}

export function cosineSimilarity(vecA: readonly number[], vecB: readonly number[]): number {
  const len = Math.min(vecA.length, vecB.length);
  if (len === 0 || vecA.length !== vecB.length) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < len; i += 1) {
    const a = vecA[i];
    const b = vecB[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }

  if (normA <= 0 || normB <= 0) return 0;
  const sim = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(-1, Math.min(1, Number(sim.toFixed(6))));
}

export function rankSimilarMemoryRecords(
  queryEmbedding: readonly number[],
  records: ReadonlyArray<RegimeMemoryRecord & { embedding: number[] }>,
  options?: {
    topK?: number;
    minSimilarity?: number;
    excludeId?: string;
    symbolFilter?: string;
    marketTypeFilter?: MarketType;
    directionFilter?: OrderSide | 'NO_TRADE';
  },
): RegimeMemoryMatch[] {
  const topK = Math.max(1, Math.min(20, options?.topK ?? 5));
  const minSimilarity = options?.minSimilarity ?? 0.35;

  const scored: RegimeMemoryMatch[] = [];
  for (const rec of records) {
    if (options?.excludeId && rec.id === options.excludeId) continue;
    if (options?.symbolFilter && rec.symbol.toUpperCase() !== options.symbolFilter.toUpperCase()) {
      continue;
    }
    if (options?.marketTypeFilter && rec.marketType !== options.marketTypeFilter) {
      continue;
    }
    if (options?.directionFilter && rec.direction !== options.directionFilter) {
      continue;
    }

    const sim = cosineSimilarity(queryEmbedding, rec.embedding);
    if (sim < minSimilarity) continue;

    scored.push({
      id: rec.id,
      symbol: rec.symbol,
      exchange: rec.exchange,
      marketType: rec.marketType,
      regime: rec.regime,
      direction: rec.direction,
      confluenceScore: rec.confluenceScore,
      outcomeStatus: rec.outcomeStatus,
      realizedNetUsd: rec.realizedNetUsd,
      rMultiple: rec.rMultiple,
      summaryText: rec.summaryText,
      createdAtUtc: rec.createdAtUtc,
      similarity: sim,
      similarityPct: Number((sim * 100).toFixed(1)),
    });
  }

  scored.sort((a, b) => {
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    return b.createdAtUtc.localeCompare(a.createdAtUtc);
  });

  return scored.slice(0, topK);
}

export function summarizeAnalogEdge(matches: ReadonlyArray<RegimeMemoryMatch>): RegimeAnalogSummary {
  if (matches.length === 0) {
    return {
      matchCount: 0,
      resolvedCount: 0,
      winCount: 0,
      lossCount: 0,
      analogWinRatePct: null,
      avgRMultiple: null,
      avgSimilarityPct: 0,
      topMatchSymbol: null,
    };
  }

  const resolved = matches.filter((m) => m.outcomeStatus === 'WIN' || m.outcomeStatus === 'LOSS');
  const winCount = resolved.filter((m) => m.outcomeStatus === 'WIN').length;
  const lossCount = resolved.filter((m) => m.outcomeStatus === 'LOSS').length;
  const rValues = resolved
    .map((m) => m.rMultiple)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const avgSimilarity =
    matches.reduce((acc, m) => acc + m.similarityPct, 0) / matches.length;

  return {
    matchCount: matches.length,
    resolvedCount: resolved.length,
    winCount,
    lossCount,
    analogWinRatePct:
      resolved.length > 0 ? Number(((winCount / resolved.length) * 100).toFixed(1)) : null,
    avgRMultiple:
      rValues.length > 0
        ? Number((rValues.reduce((a, b) => a + b, 0) / rValues.length).toFixed(2))
        : null,
    avgSimilarityPct: Number(avgSimilarity.toFixed(1)),
    topMatchSymbol: matches[0]?.symbol ?? null,
  };
}
