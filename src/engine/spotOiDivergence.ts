import type {
  Candle,
  DerivativeOiPoint,
  MarketTicker,
  SpotOiFundingDivergenceSnapshot,
  SpotOiRegime,
} from './types.ts';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isDerivativeMarket(t?: MarketTicker | null): boolean {
  return Boolean(t && (t.marketType === 'PERPETUAL' || t.marketType === 'FUTURES'));
}

function resolveBaseAssetFromSymbol(symbol?: string | null): string {
  if (!symbol) return '';
  const cleaned = symbol.trim().toUpperCase();
  const parts = cleaned.split(/[/-]/);
  return (parts[0] ?? '').trim();
}

/**
 * Computes strictly causal signed Close-Location Volume Delta % over the trailing lookback window.
 * Range: -100% (100% selling pressure) to +100% (100% buying accumulation).
 * Never accesses future bars; tolerates flat bars and sparse histories safely.
 */
export function computeCausalSignedCvdPct(
  candles?: Candle[],
  lookbackBars = 12,
): number | null {
  if (!candles || candles.length < 6) return null;
  const endIdx = candles.length - 1;
  const startIdx = Math.max(0, endIdx - lookbackBars + 1);

  let signedVol = 0;
  let totalVol = 0;

  for (let i = startIdx; i <= endIdx; i++) {
    const c = candles[i];
    if (
      !c ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      !Number.isFinite(c.volume) ||
      c.volume <= 0
    ) {
      continue;
    }
    const range = c.high - c.low;
    const clv =
      range > 1e-12
        ? ((c.close - c.low) - (c.high - c.close)) / range
        : c.close > c.open
          ? 0.55
          : c.close < c.open
            ? -0.55
            : 0;
    const boundedClv = clamp(clv, -1, 1);
    signedVol += boundedClv * c.volume;
    totalVol += c.volume;
  }

  if (totalVol <= 0) return null;
  return Number(clamp((signedVol / totalVol) * 100, -100, 100).toFixed(1));
}

/**
 * Computes real Open Interest percentage delta across chronological exchange OI points.
 * Returns null if fewer than 2 valid chronological snapshots exist — never fabricates OI growth.
 */
export function computeRealOiChangePct(
  oiHistory?: DerivativeOiPoint[],
  lookbackSteps = 12,
): { oiChangePct: number | null; latestOiUsd: number | null; status: 'LIVE_HISTORY' | 'SNAPSHOT_ONLY' | 'UNAVAILABLE' } {
  if (!oiHistory || oiHistory.length === 0) {
    return { oiChangePct: null, latestOiUsd: null, status: 'UNAVAILABLE' };
  }

  const valid = oiHistory
    .filter(
      (p) =>
        p &&
        Number.isFinite(p.timestamp) &&
        p.timestamp > 0 &&
        Number.isFinite(p.openInterestUsd) &&
        p.openInterestUsd > 0,
    )
    .sort((a, b) => a.timestamp - b.timestamp);

  if (valid.length === 0) {
    return { oiChangePct: null, latestOiUsd: null, status: 'UNAVAILABLE' };
  }

  // Deduplicate timestamps keeping the latest observation at each timestamp
  const deduped: DerivativeOiPoint[] = [];
  for (const pt of valid) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timestamp === pt.timestamp) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  }

  const latest = deduped[deduped.length - 1];
  if (deduped.length < 2) {
    return { oiChangePct: null, latestOiUsd: latest.openInterestUsd, status: 'SNAPSHOT_ONLY' };
  }

  const baseIdx = Math.max(0, deduped.length - 1 - lookbackSteps);
  const baseline = deduped[baseIdx];
  if (!(baseline.openInterestUsd > 0) || latest.timestamp <= baseline.timestamp) {
    return { oiChangePct: null, latestOiUsd: latest.openInterestUsd, status: 'SNAPSHOT_ONLY' };
  }

  const rawPct = ((latest.openInterestUsd - baseline.openInterestUsd) / baseline.openInterestUsd) * 100;
  return {
    oiChangePct: Number(clamp(rawPct, -95, 300).toFixed(2)),
    latestOiUsd: latest.openInterestUsd,
    status: 'LIVE_HISTORY',
  };
}

/**
 * Spot CVD vs Futures OI-Funding Divergence Engine ("Định Vị Phá Vỡ Thật vs Bẫy Đòn Bẩy").
 * Distinguishes Spot-led organic accumulation/breakout from crowded leverage traps,
 * short squeeze fuel, and forced long liquidation flushes using 100% real Spot/Perp data.
 */
export function computeSpotOiFundingDivergence(params: {
  candles: Candle[];
  ticker?: MarketTicker | null;
  allTickers?: MarketTicker[];
  spotCandles?: Candle[];
  spotTicker?: MarketTicker | null;
  derivCandles?: Candle[];
  derivTicker?: MarketTicker | null;
  oiHistory?: DerivativeOiPoint[];
  lookbackBars?: number;
}): SpotOiFundingDivergenceSnapshot {
  const lookback = Math.max(6, Math.min(24, params.lookbackBars ?? 12));
  const activeTicker = params.ticker ?? null;
  const activeBase =
    activeTicker?.baseAsset?.toUpperCase() || resolveBaseAssetFromSymbol(activeTicker?.symbol);

  const peerSpotFromTickers =
    !params.spotTicker && activeBase && params.allTickers
      ? params.allTickers
          .filter(
            (t) =>
              t.marketType === 'SPOT' &&
              t.lastPrice > 0 &&
              t.dataStatus === 'LIVE_EXCHANGE' &&
              t.baseAsset.toUpperCase() === activeBase &&
              (t.quoteAsset === 'USDT' || t.quoteAsset === 'USD'),
          )
          .sort((a, b) => b.volume24hUsd - a.volume24hUsd)[0] ?? null
      : null;

  const peerDerivFromTickers =
    !params.derivTicker && activeBase && params.allTickers
      ? params.allTickers
          .filter(
            (t) =>
              isDerivativeMarket(t) &&
              t.lastPrice > 0 &&
              t.dataStatus === 'LIVE_EXCHANGE' &&
              t.baseAsset.toUpperCase() === activeBase &&
              (t.quoteAsset === 'USDT' || t.quoteAsset === 'USD'),
          )
          .sort((a, b) => b.volume24hUsd - a.volume24hUsd)[0] ?? null
      : null;

  const activeIsSpot = activeTicker?.marketType === 'SPOT';
  const resolvedSpotTicker =
    params.spotTicker ?? (activeIsSpot ? activeTicker : peerSpotFromTickers);
  const resolvedDerivTicker =
    params.derivTicker ?? (isDerivativeMarket(activeTicker) ? activeTicker : peerDerivFromTickers);

  const effectiveSpotCandles =
    params.spotCandles && params.spotCandles.length >= 6
      ? params.spotCandles
      : activeIsSpot
        ? params.candles
        : undefined;
  const effectivePerpCandles =
    params.derivCandles && params.derivCandles.length >= 6
      ? params.derivCandles
      : !activeIsSpot && activeTicker
        ? params.candles
        : params.candles.length >= 6 && !activeIsSpot
          ? params.candles
          : undefined;

  const spotCvdDeltaPct = computeCausalSignedCvdPct(effectiveSpotCandles, lookback);
  const perpCvdDeltaPct = computeCausalSignedCvdPct(effectivePerpCandles, lookback);

  const spotDataStatus: SpotOiFundingDivergenceSnapshot['spotDataStatus'] =
    spotCvdDeltaPct !== null
      ? activeIsSpot && (!params.spotCandles || params.spotCandles.length < 6)
        ? 'SPOT_SAME_FEED'
        : 'LIVE_SPOT_FEED'
      : 'UNAVAILABLE';

  const spotVsPerpLeadPct =
    spotCvdDeltaPct !== null && perpCvdDeltaPct !== null
      ? Number((spotCvdDeltaPct - perpCvdDeltaPct).toFixed(1))
      : null;

  // Price return over matching lookback window on primary candle series
  let priceReturnWindowPct = 0;
  if (params.candles.length >= 6) {
    const endIdx = params.candles.length - 1;
    const baseIdx = Math.max(0, endIdx - Math.min(lookback, endIdx));
    const startClose = params.candles[baseIdx]?.close ?? 0;
    const endClose = params.candles[endIdx]?.close ?? 0;
    if (startClose > 0 && endClose > 0) {
      priceReturnWindowPct = Number((((endClose - startClose) / startClose) * 100).toFixed(2));
    }
  }

  // Real OI telemetry (strictly non-fabricated)
  const oiStats = computeRealOiChangePct(params.oiHistory, lookback);
  const tickerOiUsd =
    resolvedDerivTicker?.openInterestUsd && resolvedDerivTicker.openInterestUsd > 0
      ? resolvedDerivTicker.openInterestUsd
      : activeTicker && isDerivativeMarket(activeTicker) && activeTicker.openInterestUsd
        ? activeTicker.openInterestUsd
        : null;
  const effectiveOiUsd = oiStats.latestOiUsd ?? tickerOiUsd;
  const openInterestUsdM =
    effectiveOiUsd && effectiveOiUsd > 0 ? Number((effectiveOiUsd / 1_000_000).toFixed(2)) : null;
  const oiDataStatus: SpotOiFundingDivergenceSnapshot['oiDataStatus'] =
    oiStats.status === 'LIVE_HISTORY'
      ? 'LIVE_HISTORY'
      : openInterestUsdM !== null
        ? 'SNAPSHOT_ONLY'
        : 'UNAVAILABLE';

  const fundingRatePct =
    resolvedDerivTicker?.fundingRatePct !== undefined && resolvedDerivTicker?.fundingRatePct !== null
      ? resolvedDerivTicker.fundingRatePct
      : isDerivativeMarket(activeTicker) && activeTicker?.fundingRatePct !== undefined
        ? activeTicker.fundingRatePct
        : null;

  const spotPx = resolvedSpotTicker?.lastPrice ?? 0;
  const derivPx = resolvedDerivTicker?.lastPrice ?? 0;
  const spotPerpBasisBps =
    spotPx > 0 && derivPx > 0 ? Number((((derivPx - spotPx) / spotPx) * 10_000).toFixed(1)) : null;

  const spotVenueLabel = resolvedSpotTicker
    ? `${resolvedSpotTicker.exchange} SPOT`
    : spotCvdDeltaPct !== null
      ? `${activeTicker?.exchange ?? 'Spot'} SPOT`
      : null;
  const derivativesVenueLabel = resolvedDerivTicker
    ? `${resolvedDerivTicker.exchange} ${resolvedDerivTicker.marketType}`
    : isDerivativeMarket(activeTicker)
      ? `${activeTicker!.exchange} ${activeTicker!.marketType}`
      : null;

  if (spotCvdDeltaPct === null && perpCvdDeltaPct === null) {
    return {
      regime: 'INSUFFICIENT_DATA',
      verdictDirection: 'NEUTRAL',
      authenticityScore: 50,
      spotCvdDeltaPct: null,
      perpCvdDeltaPct: null,
      spotVsPerpLeadPct: null,
      priceReturnWindowPct,
      oiChangePct: oiStats.oiChangePct,
      openInterestUsdM,
      fundingRatePct,
      spotPerpBasisBps,
      spotVenueLabel,
      derivativesVenueLabel,
      oiDataStatus,
      spotDataStatus: 'UNAVAILABLE',
      confidenceAdjustment: 0,
      leverageCapMultiplier: 1,
      rationale: 'Chưa đủ lịch sử nến Spot/Perp tối thiểu (6 nến) để đo phân kỳ CVD vs OI-Funding.',
    };
  }

  const oiDelta = oiStats.oiChangePct;
  const hasDerivativesTelemetry =
    fundingRatePct !== null || openInterestUsdM !== null || oiDelta !== null || perpCvdDeltaPct !== null;

  const isSpotPerpBearishDiv =
    spotCvdDeltaPct !== null &&
    perpCvdDeltaPct !== null &&
    spotCvdDeltaPct <= 3 &&
    perpCvdDeltaPct - spotCvdDeltaPct >= 14 &&
    (priceReturnWindowPct >= 0.7 ||
      (oiDelta !== null && oiDelta >= 2.0) ||
      (fundingRatePct !== null && fundingRatePct >= 0.02) ||
      (spotPerpBasisBps !== null && spotPerpBasisBps >= 7));

  const isOiBlowoffWithoutSpot =
    oiDelta !== null &&
    oiDelta >= 6.5 &&
    priceReturnWindowPct >= 1.0 &&
    (spotCvdDeltaPct === null || spotCvdDeltaPct < 9);

  const isOverheatedFundingWithoutSpot =
    ((fundingRatePct !== null && fundingRatePct >= 0.045) ||
      (spotPerpBasisBps !== null && spotPerpBasisBps >= 14)) &&
    priceReturnWindowPct >= 0.5 &&
    (spotCvdDeltaPct === null || spotCvdDeltaPct < 10);

  const isLongLiquidationFlush =
    hasDerivativesTelemetry &&
    priceReturnWindowPct <= -1.2 &&
    ((oiDelta !== null && oiDelta <= -3.5) ||
      (fundingRatePct !== null && fundingRatePct <= -0.025 && (perpCvdDeltaPct ?? 0) <= -10)) &&
    (spotCvdDeltaPct === null ||
      spotCvdDeltaPct >= -4 ||
      (spotVsPerpLeadPct !== null && spotVsPerpLeadPct >= 10));

  const isShortSqueezeFuel =
    hasDerivativesTelemetry &&
    ((fundingRatePct !== null && fundingRatePct <= -0.015) ||
      (spotPerpBasisBps !== null && spotPerpBasisBps <= -8)) &&
    priceReturnWindowPct >= -1.8 &&
    (spotCvdDeltaPct === null || spotCvdDeltaPct >= 1.5 || (spotVsPerpLeadPct !== null && spotVsPerpLeadPct >= 6));

  const isOrganicSpotBreakout =
    spotCvdDeltaPct !== null &&
    spotCvdDeltaPct >= 8 &&
    priceReturnWindowPct >= 0.25 &&
    (spotVsPerpLeadPct === null || spotVsPerpLeadPct >= -8) &&
    (fundingRatePct === null || fundingRatePct < 0.04) &&
    (oiDelta === null || oiDelta >= -2.5);

  const isSpotAbsorption =
    spotCvdDeltaPct !== null &&
    spotCvdDeltaPct >= 10 &&
    priceReturnWindowPct <= 0.25 &&
    priceReturnWindowPct >= -4.5 &&
    (spotVsPerpLeadPct === null || spotVsPerpLeadPct >= 8 || (perpCvdDeltaPct !== null && perpCvdDeltaPct <= 0));

  const isOrganicSpotSelloff =
    spotCvdDeltaPct !== null &&
    spotCvdDeltaPct <= -8 &&
    priceReturnWindowPct <= -0.25 &&
    (fundingRatePct === null || fundingRatePct > -0.035);

  let regime: SpotOiRegime = 'BALANCED';
  let verdictDirection: SpotOiFundingDivergenceSnapshot['verdictDirection'] = 'NEUTRAL';
  let authenticityScore = 54;
  let confidenceAdjustment = 0;
  let leverageCapMultiplier = 1;
  let rationale = '';

  if (isSpotPerpBearishDiv || isOiBlowoffWithoutSpot || isOverheatedFundingWithoutSpot) {
    regime = 'LEVERAGED_PUMP_TRAP';
    verdictDirection = spotCvdDeltaPct !== null && spotCvdDeltaPct <= -6 ? 'SHORT' : 'NEUTRAL';
    const gapPenalty = spotVsPerpLeadPct !== null && spotVsPerpLeadPct < 0 ? Math.min(24, Math.abs(spotVsPerpLeadPct) * 0.7) : 10;
    const oiPenalty = oiDelta !== null && oiDelta > 0 ? Math.min(12, oiDelta * 0.8) : 0;
    authenticityScore = Math.round(clamp(42 - gapPenalty - oiPenalty, 12, 38));
    confidenceAdjustment = authenticityScore <= 24 ? -12 : -9;
    leverageCapMultiplier = 0.5;
    rationale = `Bẫy đòn bẩy Perp: giá ${priceReturnWindowPct >= 0 ? '+' : ''}${priceReturnWindowPct.toFixed(2)}% nhưng Spot CVD (${spotCvdDeltaPct !== null ? `${spotCvdDeltaPct >= 0 ? '+' : ''}${spotCvdDeltaPct}%` : 'N/A'}) hụt hơi so với Perp${oiDelta !== null ? `, OI ${oiDelta >= 0 ? '+' : ''}${oiDelta.toFixed(1)}%` : ''}${fundingRatePct !== null ? `, Funding ${fundingRatePct.toFixed(4)}%` : ''} — hạ đòn bẩy 0.5x và chặn FOMO Long.`;
  } else if (isLongLiquidationFlush) {
    regime = 'LONG_LIQUIDATION_FLUSH';
    verdictDirection = 'LONG';
    authenticityScore = Math.round(clamp(68 + (spotCvdDeltaPct !== null && spotCvdDeltaPct > 0 ? 10 : 0), 65, 86));
    confidenceAdjustment = 4;
    leverageCapMultiplier = 0.85;
    rationale = `Quét thanh lý Long (Deleveraging Flush): giá ${priceReturnWindowPct.toFixed(2)}%${oiDelta !== null ? `, OI xả ${oiDelta.toFixed(1)}%` : ''} trong khi Spot giữ/hấp thụ (${spotCvdDeltaPct !== null ? `${spotCvdDeltaPct >= 0 ? '+' : ''}${spotCvdDeltaPct}%` : 'N/A'}) — tránh bán đuổi đáy.`;
  } else if (isShortSqueezeFuel) {
    regime = 'SHORT_SQUEEZE_FUEL';
    verdictDirection = 'LONG';
    const spotLift = spotCvdDeltaPct !== null ? clamp(spotCvdDeltaPct * 0.35, 0, 14) : 4;
    authenticityScore = Math.round(clamp(72 + spotLift, 70, 92));
    confidenceAdjustment = 7;
    leverageCapMultiplier = 1;
    rationale = `Nhiên liệu Short Squeeze: Funding ${fundingRatePct !== null ? `${fundingRatePct.toFixed(4)}%` : '--'}${spotPerpBasisBps !== null ? ` (Basis ${spotPerpBasisBps.toFixed(1)} bps)` : ''} kèm Spot CVD ${spotCvdDeltaPct !== null ? `${spotCvdDeltaPct >= 0 ? '+' : ''}${spotCvdDeltaPct}%` : 'ổn định'} — phe Short dễ bị ép thanh lý.`;
  } else if (isOrganicSpotBreakout) {
    regime = 'ORGANIC_SPOT_BREAKOUT';
    verdictDirection = 'LONG';
    const leadBonus = spotVsPerpLeadPct !== null && spotVsPerpLeadPct > 0 ? clamp(spotVsPerpLeadPct * 0.35, 0, 12) : 4;
    const healthyOiBonus = oiDelta !== null && oiDelta >= 0.5 && oiDelta <= 15 ? 6 : 0;
    authenticityScore = Math.round(clamp(70 + clamp((spotCvdDeltaPct - 8) * 0.6, 0, 14) + leadBonus + healthyOiBonus, 72, 96));
    confidenceAdjustment = authenticityScore >= 84 ? 10 : 8;
    leverageCapMultiplier = 1;
    rationale = `Phá vỡ thật do Spot dẫn dắt: Spot CVD ${spotCvdDeltaPct! >= 0 ? '+' : ''}${spotCvdDeltaPct}%${perpCvdDeltaPct !== null ? ` vs Perp ${perpCvdDeltaPct >= 0 ? '+' : ''}${perpCvdDeltaPct}%` : ''}${oiDelta !== null ? `, OI ${oiDelta >= 0 ? '+' : ''}${oiDelta.toFixed(1)}%` : ''} — dòng tiền thật xác nhận xu hướng tăng.`;
  } else if (isSpotAbsorption) {
    regime = 'SPOT_ABSORPTION';
    verdictDirection = 'LONG';
    authenticityScore = Math.round(clamp(68 + clamp((spotCvdDeltaPct! - 10) * 0.5, 0, 14), 68, 88));
    confidenceAdjustment = 6;
    leverageCapMultiplier = 1;
    rationale = `Hấp thụ Spot âm thầm: Spot CVD +${spotCvdDeltaPct}% trong khi giá đi ngang/lùi nhẹ (${priceReturnWindowPct.toFixed(2)}%) — dấu hiệu gom hàng thật trước nhịp đảo chiều.`;
  } else if (isOrganicSpotSelloff) {
    regime = 'ORGANIC_SPOT_SELLOFF';
    verdictDirection = 'SHORT';
    authenticityScore = Math.round(clamp(70 + clamp((Math.abs(spotCvdDeltaPct!) - 8) * 0.6, 0, 18), 70, 92));
    confidenceAdjustment = 6;
    leverageCapMultiplier = 1;
    rationale = `Xả hàng Spot thật: Spot CVD ${spotCvdDeltaPct}% kéo giá giảm ${priceReturnWindowPct.toFixed(2)}%${oiDelta !== null ? ` (OI ${oiDelta >= 0 ? '+' : ''}${oiDelta.toFixed(1)}%)` : ''} — lực cung thật áp đảo.`;
  } else {
    regime = 'BALANCED';
    verdictDirection = 'NEUTRAL';
    authenticityScore = spotCvdDeltaPct !== null && perpCvdDeltaPct !== null ? 55 : 50;
    confidenceAdjustment = 0;
    leverageCapMultiplier = fundingRatePct !== null && Math.abs(fundingRatePct) >= 0.045 ? 0.75 : 1;
    rationale = `Cân bằng Spot/Derivatives (Spot CVD ${spotCvdDeltaPct !== null ? `${spotCvdDeltaPct >= 0 ? '+' : ''}${spotCvdDeltaPct}%` : 'N/A'}${perpCvdDeltaPct !== null ? ` · Perp ${perpCvdDeltaPct >= 0 ? '+' : ''}${perpCvdDeltaPct}%` : ''}${oiDelta !== null ? ` · OI ${oiDelta >= 0 ? '+' : ''}${oiDelta.toFixed(1)}%` : ''}).`;
  }

  return {
    regime,
    verdictDirection,
    authenticityScore,
    spotCvdDeltaPct,
    perpCvdDeltaPct,
    spotVsPerpLeadPct,
    priceReturnWindowPct,
    oiChangePct: oiStats.oiChangePct,
    openInterestUsdM,
    fundingRatePct,
    spotPerpBasisBps,
    spotVenueLabel,
    derivativesVenueLabel,
    oiDataStatus,
    spotDataStatus,
    confidenceAdjustment,
    leverageCapMultiplier,
    rationale,
  };
}
