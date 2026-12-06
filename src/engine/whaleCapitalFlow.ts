import type { MarketDirectoryEntry } from './symbolSearch.ts';
import type {
  Candle,
  ExchangeTradePrint,
  L2SpoofRiskAnalysis,
  MarketCapitalFlowPairSignal,
  MarketRotationRegime,
  MarketTicker,
  MarketWideCapitalFlowSnapshot,
  OrderBookLevel,
  OrderBookSnapshot,
  SpotOiFundingDivergenceSnapshot,
  WhaleCapitalFlowSnapshot,
  WhaleFlowPhase,
  WhalePositioningRatioPoint,
} from './types.ts';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function computeCausalClvPct(candles: Candle[], lookback = 8): number {
  if (candles.length < 4) return 0;
  const slice = candles.slice(-Math.min(lookback, candles.length));
  let signedVol = 0;
  let totalVol = 0;
  for (const c of slice) {
    if (!Number.isFinite(c.volume) || c.volume <= 0) continue;
    const range = c.high - c.low;
    const clv =
      range > 1e-12
        ? ((c.close - c.low) - (c.high - c.close)) / range
        : c.close > c.open
          ? 0.5
          : c.close < c.open
            ? -0.5
            : 0;
    signedVol += clamp(clv, -1, 1) * c.volume;
    totalVol += c.volume;
  }
  return totalVol > 0 ? clamp((signedVol / totalVol) * 100, -100, 100) : 0;
}

function resolveBookWalls(levels: OrderBookLevel[]): {
  medianUsd: number;
  wallThresholdUsd: number;
  walls: OrderBookLevel[];
  largestUsd: number | null;
} {
  const valid = levels.filter((l) => Number.isFinite(l.price) && l.price > 0 && Number.isFinite(l.totalUsd) && l.totalUsd > 0);
  if (valid.length === 0) {
    return { medianUsd: 0, wallThresholdUsd: 0, walls: [], largestUsd: null };
  }
  const sorted = valid.map((l) => l.totalUsd).sort((a, b) => a - b);
  const p35 = sorted[Math.floor((sorted.length - 1) * 0.35)];
  const med = median(sorted);
  const baseline = Math.min(med, p35 > 0 ? p35 * 1.25 : med);
  const threshold = Math.max(baseline * 2.8, 5_000);
  const walls = valid.filter((l) => l.totalUsd >= threshold);
  const largestUsd = sorted[sorted.length - 1];
  return { medianUsd: med, wallThresholdUsd: threshold, walls, largestUsd };
}

/**
 * Analyzes L2 order-book depth walls and cross-snapshot wall pulling (spoofing).
 * Detects when abnormally large bid/ask walls vanish between consecutive L2 snapshots
 * without price crossing through those wall levels (classic spoofing / layering behavior).
 */
export function analyzeL2SpoofAndWalls(
  orderBookHistory?: OrderBookSnapshot[],
  currentBook?: OrderBookSnapshot | null,
): L2SpoofRiskAnalysis {
  const history = [...(orderBookHistory ?? [])]
    .filter((b) => b && b.dataStatus !== 'UNAVAILABLE' && b.bids.length > 0 && b.asks.length > 0)
    .sort((a, b) => a.timestampUtc - b.timestampUtc);

  if (
    currentBook &&
    currentBook.dataStatus !== 'UNAVAILABLE' &&
    currentBook.bids.length > 0 &&
    currentBook.asks.length > 0 &&
    (history.length === 0 || history[history.length - 1].timestampUtc < currentBook.timestampUtc)
  ) {
    history.push(currentBook);
  }

  const latest = history[history.length - 1] ?? null;
  if (!latest) {
    return {
      spoofRiskScore: 0,
      wallImbalanceRatio: 0,
      bidWallPullCount: 0,
      askWallPullCount: 0,
      largestBidWallUsd: null,
      largestAskWallUsd: null,
      dominantWallAction: 'INSUFFICIENT_SNAPSHOTS',
    };
  }

  const bidInfo = resolveBookWalls(latest.bids);
  const askInfo = resolveBookWalls(latest.asks);
  const totalBidUsd = latest.bids.reduce((s, b) => s + Math.max(0, b.totalUsd), 0);
  const totalAskUsd = latest.asks.reduce((s, a) => s + Math.max(0, a.totalUsd), 0);
  const totalDepth = totalBidUsd + totalAskUsd;
  const wallImbalanceRatio =
    totalDepth > 0 ? Number(clamp((totalBidUsd - totalAskUsd) / totalDepth, -1, 1).toFixed(3)) : 0;

  let bidWallPullCount = 0;
  let askWallPullCount = 0;

  for (let i = 1; i < history.length; i++) {
    const prev = history[i - 1];
    const curr = history[i];
    const currBestBid = curr.bids[0]?.price ?? 0;
    const currBestAsk = curr.asks[0]?.price ?? 0;
    if (!(currBestBid > 0) || !(currBestAsk > 0)) continue;

    const prevBids = resolveBookWalls(prev.bids);
    const prevAsks = resolveBookWalls(prev.asks);

    // Bid wall vanished even though bestBid never dropped to/through the wall (wall pulled before fill)
    for (const wall of prevBids.walls) {
      if (wall.price < currBestBid * 0.9995) {
        const stillThere = curr.bids.some(
          (b) => Math.abs(b.price - wall.price) / wall.price <= 0.0012 && b.totalUsd >= wall.totalUsd * 0.55,
        );
        if (!stillThere) bidWallPullCount += 1;
      }
    }

    // Ask wall vanished even though bestAsk never climbed to/through the wall
    for (const wall of prevAsks.walls) {
      if (wall.price > currBestAsk * 1.0005) {
        const stillThere = curr.asks.some(
          (a) => Math.abs(a.price - wall.price) / wall.price <= 0.0012 && a.totalUsd >= wall.totalUsd * 0.55,
        );
        if (!stillThere) askWallPullCount += 1;
      }
    }
  }

  const hasMultiSnapshots = history.length >= 2;
  const totalPulls = bidWallPullCount + askWallPullCount;
  const asymmetricImbalanceRisk = Math.abs(wallImbalanceRatio) >= 0.48 ? 18 : Math.abs(wallImbalanceRatio) >= 0.34 ? 10 : 0;
  const spoofRiskScore = Math.round(clamp(totalPulls * 22 + asymmetricImbalanceRisk, 0, 100));

  let dominantWallAction: L2SpoofRiskAnalysis['dominantWallAction'] = 'BALANCED';
  if (bidWallPullCount >= 2 && bidWallPullCount > askWallPullCount) {
    dominantWallAction = 'BID_SPOOF_PULL';
  } else if (askWallPullCount >= 2 && askWallPullCount > bidWallPullCount) {
    dominantWallAction = 'ASK_SPOOF_PULL';
  } else if (!hasMultiSnapshots && Math.abs(wallImbalanceRatio) < 0.3) {
    dominantWallAction = 'INSUFFICIENT_SNAPSHOTS';
  } else if (wallImbalanceRatio >= 0.32 && bidInfo.walls.length > 0) {
    dominantWallAction = 'BID_ABSORPTION_WALL';
  } else if (wallImbalanceRatio <= -0.32 && askInfo.walls.length > 0) {
    dominantWallAction = 'ASK_SUPPRESSION_WALL';
  }

  return {
    spoofRiskScore,
    wallImbalanceRatio,
    bidWallPullCount,
    askWallPullCount,
    largestBidWallUsd: bidInfo.largestUsd !== null ? Math.round(bidInfo.largestUsd) : null,
    largestAskWallUsd: askInfo.largestUsd !== null ? Math.round(askInfo.largestUsd) : null,
    dominantWallAction,
  };
}

/**
 * Institutional Comprehensive Whale Capital Flow & Early Pump/Dump Manipulation Detection Engine.
 * Zero-fabrication policy:
 * - Only computes whaleNetFlowUsd / retailNetFlowUsd / takerBuyPct from verified live trade prints (>= 15 trades).
 * - Only populates topTraderLongShortRatio / globalLongShortRatio when real exchange positioning points exist.
 * - Falls back transparently to tapeDataStatus: 'OHLCV_PROXY' or 'UNAVAILABLE' if exchange tape is unavailable.
 */
export function computeWhaleCapitalFlow(params: {
  candles: Candle[];
  ticker?: MarketTicker | null;
  orderBook?: OrderBookSnapshot | null;
  orderBookHistory?: OrderBookSnapshot[];
  recentTrades?: ExchangeTradePrint[];
  positioningHistory?: WhalePositioningRatioPoint[];
  spotOiDivergence?: SpotOiFundingDivergenceSnapshot | null;
}): WhaleCapitalFlowSnapshot {
  const { candles, ticker, spotOiDivergence } = params;
  const spoofAnalysis = analyzeL2SpoofAndWalls(params.orderBookHistory, params.orderBook);

  // Adaptive threshold calibrated by 24h market liquidity ($5k floor for mid/small-caps up to $50k for BTC/ETH)
  const vol24h = ticker?.volume24hUsd && ticker.volume24hUsd > 0 ? ticker.volume24hUsd : 0;
  const whaleThresholdUsd = vol24h > 0 ? Math.round(clamp(vol24h * 0.00015, 5_000, 50_000)) : 25_000;

  const validTrades = [...(params.recentTrades ?? [])]
    .filter(
      (t) =>
        t &&
        Number.isFinite(t.timestamp) &&
        t.timestamp > 0 &&
        Number.isFinite(t.price) &&
        t.price > 0 &&
        Number.isFinite(t.notionalUsd) &&
        t.notionalUsd > 0 &&
        (t.side === 'BUY' || t.side === 'SELL'),
    )
    .sort((a, b) => a.timestamp - b.timestamp);

  const hasLiveTape = validTrades.length >= 15;
  let whaleBuyVolumeUsd: number | null = null;
  let whaleSellVolumeUsd: number | null = null;
  let whaleNetFlowUsd: number | null = null;
  let retailNetFlowUsd: number | null = null;
  let takerBuyPct: number | null = null;
  let tradeVelocityRatio: number | null = null;
  let whaleTradeCount = 0;

  if (hasLiveTape) {
    let wBuy = 0;
    let wSell = 0;
    let rBuy = 0;
    let rSell = 0;
    let totalVolUsd = 0;
    for (const tr of validTrades) {
      totalVolUsd += tr.notionalUsd;
      const isWhale = tr.notionalUsd >= whaleThresholdUsd;
      if (isWhale) {
        whaleTradeCount += 1;
        if (tr.side === 'BUY') wBuy += tr.notionalUsd;
        else wSell += tr.notionalUsd;
      } else {
        if (tr.side === 'BUY') rBuy += tr.notionalUsd;
        else rSell += tr.notionalUsd;
      }
    }
    whaleBuyVolumeUsd = Math.round(wBuy);
    whaleSellVolumeUsd = Math.round(wSell);
    whaleNetFlowUsd = Math.round(wBuy - wSell);
    retailNetFlowUsd = Math.round(rBuy - rSell);
    takerBuyPct = totalVolUsd > 0 ? Number((((wBuy + rBuy) / totalVolUsd) * 100).toFixed(1)) : null;

    // Causal early tape acceleration: notional flow rate in latest 20% trades vs prior 80% trades
    const splitIdx = Math.max(3, Math.floor(validTrades.length * 0.8));
    const baseSlice = validTrades.slice(0, splitIdx);
    const recentSlice = validTrades.slice(splitIdx);
    const baseDurationSec = Math.max(
      1,
      (baseSlice[baseSlice.length - 1].timestamp - baseSlice[0].timestamp) / 1000,
    );
    const recentDurationSec = Math.max(
      1,
      (recentSlice[recentSlice.length - 1].timestamp - recentSlice[0].timestamp) / 1000,
    );
    const baseUsdPerSec = baseSlice.reduce((s, t) => s + t.notionalUsd, 0) / baseDurationSec;
    const recentUsdPerSec = recentSlice.reduce((s, t) => s + t.notionalUsd, 0) / recentDurationSec;
    if (baseUsdPerSec > 0) {
      tradeVelocityRatio = Number(clamp(recentUsdPerSec / baseUsdPerSec, 0.1, 15).toFixed(2));
    }
  }

  // Real Binance Top Trader vs Global Account positioning ratios (strictly non-fabricated)
  const validPos = [...(params.positioningHistory ?? [])]
    .filter((p) => p && Number.isFinite(p.timestamp) && p.timestamp > 0)
    .sort((a, b) => a.timestamp - b.timestamp);
  const latestPos = validPos[validPos.length - 1] ?? null;
  const topTraderLongShortRatio =
    latestPos?.topTraderLongShortRatio !== null && latestPos?.topTraderLongShortRatio !== undefined
      ? Number(latestPos.topTraderLongShortRatio.toFixed(3))
      : null;
  const globalLongShortRatio =
    latestPos?.globalLongShortRatio !== null && latestPos?.globalLongShortRatio !== undefined
      ? Number(latestPos.globalLongShortRatio.toFixed(3))
      : null;
  const smartVsRetailSpread =
    topTraderLongShortRatio !== null && globalLongShortRatio !== null
      ? Number((topTraderLongShortRatio - globalLongShortRatio).toFixed(3))
      : null;
  const positioningStatus: WhaleCapitalFlowSnapshot['positioningStatus'] =
    topTraderLongShortRatio !== null || globalLongShortRatio !== null ? 'LIVE_RATIOS' : 'UNAVAILABLE';

  const tapeDataStatus: WhaleCapitalFlowSnapshot['tapeDataStatus'] = hasLiveTape
    ? 'LIVE_TRADES'
    : candles.length >= 6
      ? 'OHLCV_PROXY'
      : 'UNAVAILABLE';

  if (tapeDataStatus === 'UNAVAILABLE' && positioningStatus === 'UNAVAILABLE' && spoofAnalysis.dominantWallAction === 'INSUFFICIENT_SNAPSHOTS') {
    return {
      phase: 'INSUFFICIENT_DATA',
      verdictDirection: 'NEUTRAL',
      smartMoneyScore: 50,
      manipulationRiskScore: 0,
      earlyDetectionUrgency: 'LOW',
      whaleThresholdUsd,
      whaleNetFlowUsd: null,
      retailNetFlowUsd: null,
      whaleBuyVolumeUsd: null,
      whaleSellVolumeUsd: null,
      whaleTradeCount: 0,
      totalTapeTrades: validTrades.length,
      takerBuyPct: null,
      tradeVelocityRatio: null,
      topTraderLongShortRatio: null,
      globalLongShortRatio: null,
      smartVsRetailSpread: null,
      spoofAnalysis,
      tapeDataStatus: 'UNAVAILABLE',
      positioningStatus: 'UNAVAILABLE',
      confidenceAdjustment: 0,
      leverageCapMultiplier: 1,
      earlySignals: [],
      rationale: 'Chưa đủ dữ liệu Trade Tape, L2 Order Book hoặc Positioning để phân tích dòng tiền cá mập.',
    };
  }

  // Trailing causal candle stats (strictly causal)
  const latestCandle = candles[candles.length - 1];
  const prevCandles = candles.slice(-Math.min(20, candles.length), -1);
  const avgPrevVol =
    prevCandles.length > 0 ? prevCandles.reduce((s, c) => s + Math.max(0, c.volume), 0) / prevCandles.length : 0;
  const barVolSurge = avgPrevVol > 0 && latestCandle ? latestCandle.volume / avgPrevVol : 1;
  const recentRetPct =
    candles.length >= 4 && candles[candles.length - 4].close > 0 && latestCandle
      ? ((latestCandle.close - candles[candles.length - 4].close) / candles[candles.length - 4].close) * 100
      : 0;
  const latestBarRetPct =
    candles.length >= 2 && candles[candles.length - 2].close > 0 && latestCandle
      ? ((latestCandle.close - candles[candles.length - 2].close) / candles[candles.length - 2].close) * 100
      : 0;
  const clvPct = computeCausalClvPct(candles, 8);

  const whaleFlowTotalUsd = (whaleBuyVolumeUsd ?? 0) + (whaleSellVolumeUsd ?? 0);
  const whaleNetSharePct =
    whaleNetFlowUsd !== null && whaleFlowTotalUsd > 0 ? (whaleNetFlowUsd / whaleFlowTotalUsd) * 100 : null;
  const oiDeltaPct = spotOiDivergence?.oiChangePct ?? null;
  const spotLead = spotOiDivergence?.spotVsPerpLeadPct ?? null;

  const earlySignals: string[] = [];

  if (spoofAnalysis.bidWallPullCount >= 2) {
    earlySignals.push(`Rút tường Bid giả (${spoofAnalysis.bidWallPullCount} lần)`);
  }
  if (spoofAnalysis.askWallPullCount >= 2) {
    earlySignals.push(`Rút tường Ask đè giá (${spoofAnalysis.askWallPullCount} lần)`);
  }
  if (hasLiveTape && tradeVelocityRatio !== null && tradeVelocityRatio >= 1.85) {
    earlySignals.push(`Gia tốc lệnh x${tradeVelocityRatio.toFixed(1)}`);
  } else if (barVolSurge >= 1.9) {
    earlySignals.push(`Đột biến Volume nến x${barVolSurge.toFixed(1)}`);
  }
  if (whaleNetFlowUsd !== null && Math.abs(whaleNetFlowUsd) >= whaleThresholdUsd * 1.5) {
    earlySignals.push(
      `Cá mập ròng ${whaleNetFlowUsd >= 0 ? '+' : '-'}$${Math.round(Math.abs(whaleNetFlowUsd) / 1000)}k`,
    );
  }
  if (smartVsRetailSpread !== null && Math.abs(smartVsRetailSpread) >= 0.18) {
    earlySignals.push(
      smartVsRetailSpread > 0
        ? `Top Trader dẫn Long (+${smartVsRetailSpread.toFixed(2)})`
        : `Cá mập nghiêng Short vs Retail (${smartVsRetailSpread.toFixed(2)})`,
    );
  }

  // Classify Whale Flow & Pump/Dump Phase with clear institutional separation
  const isSpoofPumpTrap =
    (spoofAnalysis.dominantWallAction === 'BID_SPOOF_PULL' &&
      (whaleNetFlowUsd === null || whaleNetFlowUsd <= 0)) ||
    (spotOiDivergence?.regime === 'LEVERAGED_PUMP_TRAP' &&
      ((whaleNetFlowUsd !== null && whaleNetFlowUsd < -whaleThresholdUsd * 0.5) ||
        (smartVsRetailSpread !== null && smartVsRetailSpread <= -0.18) ||
        spoofAnalysis.spoofRiskScore >= 40));

  const isCoordinatedDump =
    ((whaleNetSharePct !== null && whaleNetSharePct <= -28 && whaleNetFlowUsd !== null && whaleNetFlowUsd <= -whaleThresholdUsd * 1.5) ||
      (clvPct <= -28 && barVolSurge >= 1.4)) &&
    (recentRetPct <= -0.7 || latestBarRetPct <= -0.5) &&
    (spotOiDivergence?.regime !== 'LONG_LIQUIDATION_FLUSH');

  const isStopHuntFlush =
    (spotOiDivergence?.regime === 'LONG_LIQUIDATION_FLUSH' ||
      (recentRetPct <= -1.2 &&
        ((oiDeltaPct !== null && oiDeltaPct <= -3) ||
          (whaleNetFlowUsd !== null && whaleNetFlowUsd >= whaleThresholdUsd * 0.6) ||
          spoofAnalysis.dominantWallAction === 'BID_ABSORPTION_WALL'))) &&
    clvPct >= -12;

  const isWhaleDistribution =
    !isSpoofPumpTrap &&
    ((whaleNetFlowUsd !== null &&
      whaleNetFlowUsd <= -whaleThresholdUsd &&
      ((retailNetFlowUsd !== null && retailNetFlowUsd > 0) || recentRetPct >= -0.3)) ||
      (smartVsRetailSpread !== null &&
        smartVsRetailSpread <= -0.22 &&
        (globalLongShortRatio ?? 1) >= 1.25 &&
        clvPct <= 5) ||
      (spotLead !== null && spotLead <= -16 && clvPct <= -8 && recentRetPct >= -0.4));

  const isEarlyIgnitionPump =
    !isSpoofPumpTrap &&
    !isWhaleDistribution &&
    ((hasLiveTape &&
      whaleNetSharePct !== null &&
      whaleNetSharePct >= 26 &&
      (whaleNetFlowUsd ?? 0) >= whaleThresholdUsd * 1.2 &&
      ((tradeVelocityRatio !== null && tradeVelocityRatio >= 1.45) ||
        ((takerBuyPct ?? 0) >= 58 && (recentRetPct >= 0.25 || latestBarRetPct >= 0.2)))) ||
      (!hasLiveTape &&
        barVolSurge >= 1.75 &&
        clvPct >= 25 &&
        latestBarRetPct >= 0.45 &&
        (smartVsRetailSpread === null || smartVsRetailSpread >= 0)));

  const isSharkAccumulation =
    !isEarlyIgnitionPump &&
    !isSpoofPumpTrap &&
    !isWhaleDistribution &&
    ((whaleNetFlowUsd !== null &&
      whaleNetFlowUsd >= whaleThresholdUsd * 0.8 &&
      recentRetPct <= 1.2 &&
      recentRetPct >= -3.0) ||
      (smartVsRetailSpread !== null && smartVsRetailSpread >= 0.16 && clvPct >= 8) ||
      (spoofAnalysis.dominantWallAction === 'ASK_SPOOF_PULL' && clvPct >= 5) ||
      spotOiDivergence?.regime === 'SPOT_ABSORPTION');

  const isRetailFomoChase =
    hasLiveTape &&
    (retailNetFlowUsd ?? 0) > whaleThresholdUsd &&
    (whaleNetFlowUsd ?? 0) <= 0 &&
    (takerBuyPct ?? 50) >= 56 &&
    recentRetPct >= 0.6;

  let phase: WhaleFlowPhase = 'BALANCED_FLOW';
  let verdictDirection: WhaleCapitalFlowSnapshot['verdictDirection'] = 'NEUTRAL';
  let smartMoneyScore = 54;
  let manipulationRiskScore = spoofAnalysis.spoofRiskScore;
  let earlyDetectionUrgency: WhaleCapitalFlowSnapshot['earlyDetectionUrgency'] = 'NORMAL';
  let confidenceAdjustment = 0;
  let leverageCapMultiplier = 1;
  let rationale = '';

  const formatSignedWhaleK = (usd: number): string =>
    `${usd >= 0 ? '+' : '-'}$${Math.round(Math.abs(usd) / 1000)}k`;

  if (isSpoofPumpTrap) {
    phase = 'SPOOF_PUMP_TRAP';
    verdictDirection = whaleNetFlowUsd !== null && whaleNetFlowUsd < 0 ? 'SHORT' : 'NEUTRAL';
    manipulationRiskScore = Math.round(clamp(Math.max(spoofAnalysis.spoofRiskScore, 68) + (smartVsRetailSpread && smartVsRetailSpread < 0 ? 12 : 0), 65, 98));
    smartMoneyScore = Math.round(clamp(32 - (manipulationRiskScore - 65) * 0.4, 10, 38));
    earlyDetectionUrgency = 'CRITICAL_EARLY';
    confidenceAdjustment = -14;
    leverageCapMultiplier = 0.45;
    rationale = `Cảnh báo Bẫy Bơm Spoof/Xả ngầm: phát hiện ${spoofAnalysis.bidWallPullCount > 0 ? `rút tường Bid ${spoofAnalysis.bidWallPullCount} lần` : 'bẫy đòn bẩy Perp'} khi cá mập không đỡ giá — chặn FOMO Long và hạ đòn bẩy 0.45x.`;
  } else if (isCoordinatedDump) {
    phase = 'COORDINATED_DUMP';
    verdictDirection = 'SHORT';
    manipulationRiskScore = Math.round(clamp(Math.max(spoofAnalysis.spoofRiskScore, 52) + Math.min(28, Math.abs(whaleNetSharePct ?? clvPct) * 0.4), 45, 92));
    smartMoneyScore = Math.round(clamp(72 + Math.min(20, Math.abs(whaleNetSharePct ?? clvPct) * 0.35), 68, 92));
    earlyDetectionUrgency = (tradeVelocityRatio ?? barVolSurge) >= 1.6 ? 'CRITICAL_EARLY' : 'ELEVATED';
    confidenceAdjustment = 6;
    leverageCapMultiplier = 0.8;
    rationale = `Xả hàng chủ động (Coordinated Dump): áp lực bán áp đảo (${whaleNetFlowUsd !== null ? formatSignedWhaleK(whaleNetFlowUsd) : `CLV ${clvPct.toFixed(1)}%`}) kèm gia tốc thanh khoản — tránh bắt dao rơi.`;
  } else if (isWhaleDistribution) {
    phase = 'WHALE_DISTRIBUTION';
    verdictDirection = 'SHORT';
    manipulationRiskScore = Math.round(clamp(Math.max(spoofAnalysis.spoofRiskScore, 48) + (smartVsRetailSpread !== null && smartVsRetailSpread < 0 ? Math.abs(smartVsRetailSpread) * 40 : 12), 45, 90));
    smartMoneyScore = Math.round(clamp(42 - Math.abs(smartVsRetailSpread ?? 0.2) * 35, 18, 46));
    earlyDetectionUrgency = 'ELEVATED';
    confidenceAdjustment = -10;
    leverageCapMultiplier = 0.55;
    const whaleDetail =
      whaleNetFlowUsd === null
        ? ''
        : whaleNetFlowUsd < 0
          ? ` Whale xả ròng ${formatSignedWhaleK(whaleNetFlowUsd)}`
          : ` lệnh lớn ${formatSignedWhaleK(whaleNetFlowUsd)} nhưng Retail fomo Long áp đảo`;
    rationale = `Cá mập phân phối / lệch pha với đám đông:${whaleDetail}${smartVsRetailSpread !== null ? `, Top/Retail L/S spread ${smartVsRetailSpread.toFixed(2)}` : ''} — rủi ro đảo chiều giảm.`;
  } else if (isStopHuntFlush) {
    phase = 'STOP_HUNT_FLUSH';
    verdictDirection = 'LONG';
    manipulationRiskScore = Math.round(clamp(Math.max(spoofAnalysis.spoofRiskScore, 50), 40, 82));
    smartMoneyScore = Math.round(clamp(70 + (whaleNetFlowUsd && whaleNetFlowUsd > 0 ? 12 : 4), 66, 88));
    earlyDetectionUrgency = 'ELEVATED';
    confidenceAdjustment = 5;
    leverageCapMultiplier = 0.85;
    rationale = `Quét thanh lý Stop-Hunt & Hấp thụ đáy: đòn bẩy bị rũ bỏ (${recentRetPct.toFixed(2)}%) nhưng dòng tiền lớn âm thầm hứng lệnh (${whaleNetFlowUsd !== null ? formatSignedWhaleK(whaleNetFlowUsd) : `CLV ${clvPct.toFixed(1)}%`}).`;
  } else if (isEarlyIgnitionPump) {
    phase = 'EARLY_IGNITION_PUMP';
    verdictDirection = 'LONG';
    manipulationRiskScore = Math.round(clamp(spoofAnalysis.spoofRiskScore * 0.7, 10, 55));
    smartMoneyScore = Math.round(clamp(78 + Math.min(18, (whaleNetSharePct ?? clvPct) * 0.25), 76, 97));
    earlyDetectionUrgency = 'CRITICAL_EARLY';
    confidenceAdjustment = 11;
    leverageCapMultiplier = 1;
    rationale = `Phát hiện sớm Cá mập Kích hoạt Bơm thật: dòng tiền lớn mua ròng${whaleNetFlowUsd !== null ? ` ${formatSignedWhaleK(whaleNetFlowUsd)}` : ''}${tradeVelocityRatio !== null ? `, tốc độ lệnh x${tradeVelocityRatio.toFixed(2)}` : ` (Vol x${barVolSurge.toFixed(2)})`} — xác nhận lực đẩy sớm.`;
  } else if (isSharkAccumulation) {
    phase = 'SHARK_ACCUMULATION';
    verdictDirection = 'LONG';
    manipulationRiskScore = Math.round(clamp(spoofAnalysis.spoofRiskScore * 0.8, 12, 58));
    smartMoneyScore = Math.round(clamp(72 + (smartVsRetailSpread && smartVsRetailSpread > 0 ? smartVsRetailSpread * 35 : 6), 68, 92));
    earlyDetectionUrgency = 'ELEVATED';
    confidenceAdjustment = 8;
    leverageCapMultiplier = 1;
    rationale = `Cá mập Gom hàng âm thầm (Shark Accumulation): giá đi ngang/nén nhưng Smart Money mua ròng${whaleNetFlowUsd !== null ? ` ${formatSignedWhaleK(whaleNetFlowUsd)}` : ''}${smartVsRetailSpread !== null ? ` · Top/Retail ${smartVsRetailSpread >= 0 ? '+' : ''}${smartVsRetailSpread.toFixed(2)}` : ''}.`;
  } else if (isRetailFomoChase) {
    phase = 'RETAIL_FOMO_CHASE';
    verdictDirection = 'NEUTRAL';
    manipulationRiskScore = Math.round(clamp(Math.max(spoofAnalysis.spoofRiskScore, 42), 35, 76));
    smartMoneyScore = 40;
    earlyDetectionUrgency = 'NORMAL';
    confidenceAdjustment = -5;
    leverageCapMultiplier = 0.7;
    rationale = `Retail mua đuổi FOMO (+$${Math.round((retailNetFlowUsd ?? 0) / 1000)}k) trong khi dòng tiền Cá mập đứng ngoài/bán nhẹ — tránh mua đuôi giá cao.`;
  } else {
    phase = 'BALANCED_FLOW';
    verdictDirection = 'NEUTRAL';
    smartMoneyScore = 55;
    manipulationRiskScore = spoofAnalysis.spoofRiskScore;
    earlyDetectionUrgency = 'LOW';
    confidenceAdjustment = 0;
    leverageCapMultiplier = 1;
    rationale = `Dòng tiền cân bằng (${tapeDataStatus === 'LIVE_TRADES' ? `${validTrades.length} lệnh live · Buy ${takerBuyPct?.toFixed(1) ?? '--'}%` : 'OHLCV + L2 Proxy'}${spoofAnalysis.spoofRiskScore > 0 ? ` · Spoof ${spoofAnalysis.spoofRiskScore}/100` : ''}).`;
  }

  return {
    phase,
    verdictDirection,
    smartMoneyScore,
    manipulationRiskScore,
    earlyDetectionUrgency,
    whaleThresholdUsd,
    whaleNetFlowUsd,
    retailNetFlowUsd,
    whaleBuyVolumeUsd,
    whaleSellVolumeUsd,
    whaleTradeCount,
    totalTapeTrades: validTrades.length,
    takerBuyPct,
    tradeVelocityRatio,
    topTraderLongShortRatio,
    globalLongShortRatio,
    smartVsRetailSpread,
    spoofAnalysis,
    tapeDataStatus,
    positioningStatus,
    confidenceAdjustment,
    leverageCapMultiplier,
    earlySignals,
    rationale,
  };
}

/**
 * Aggregates live tickers + market directory + deep whale signals into an institutional
 * Market-Wide Capital Flow & Rotation Matrix (Spot vs Perp, Majors vs Alts, Exchange Venues, Early Whale Anomalies).
 */
export function computeMarketWideCapitalFlow(params: {
  tickers: MarketTicker[];
  directoryEntries?: MarketDirectoryEntry[];
  whaleSignalsByPair?: Record<string, WhaleCapitalFlowSnapshot>;
  nowMs?: number;
}): MarketWideCapitalFlowSnapshot {
  const { tickers, directoryEntries = [], whaleSignalsByPair = {}, nowMs = Date.now() } = params;
  const MAJORS = new Set(['BTC', 'ETH', 'SOL', 'BNB', 'XRP']);

  const liveTickers = tickers.filter(
    (t) => t && t.dataStatus === 'LIVE_EXCHANGE' && t.lastPrice > 0 && Number.isFinite(t.volume24hUsd) && t.volume24hUsd > 0,
  );

  // Merge ticker snapshot with richer 24h market directory metrics when available (deduped by symbol|marketType|exchange)
  const mergedMap = new Map<string, MarketCapitalFlowPairSignal>();
  let spotVol = 0;
  let perpVol = 0;
  let spotWeightedMove = 0;
  let perpWeightedMove = 0;
  let majorsWeightedMove = 0;
  let majorsVol = 0;
  let altsWeightedMove = 0;
  let altsVol = 0;

  const venueBuckets = new Map<
    string,
    { exchange: string; volumeUsd: number; weightedChange: number; weightedFlow: number }
  >();

  const registerPair = (input: {
    symbol: string;
    baseAsset: string;
    exchange: string;
    marketType: MarketTicker['marketType'];
    lastPrice: number;
    change24hPct: number;
    volume24hUsd: number;
    spreadBps: number;
    rangePositionPct?: number;
    fundingRatePct?: number | null;
    openInterestUsd?: number | null;
    rsi14?: number;
  }) => {
    const key = `${input.symbol.toUpperCase()}|${input.marketType}|${input.exchange.toUpperCase()}`;
    const whale =
      whaleSignalsByPair[key] ??
      whaleSignalsByPair[`${input.symbol.toUpperCase()}|${input.marketType}`] ??
      null;

    const isSpot = input.marketType === 'SPOT';
    if (isSpot) {
      spotVol += input.volume24hUsd;
      spotWeightedMove += input.change24hPct * input.volume24hUsd;
    } else {
      perpVol += input.volume24hUsd;
      perpWeightedMove += input.change24hPct * input.volume24hUsd;
    }

    const base = input.baseAsset.toUpperCase();
    if (MAJORS.has(base)) {
      majorsVol += input.volume24hUsd;
      majorsWeightedMove += input.change24hPct * input.volume24hUsd;
    } else {
      altsVol += input.volume24hUsd;
      altsWeightedMove += input.change24hPct * input.volume24hUsd;
    }

    // Score directional capital flow from real 24h price-volume impulse, range close position, funding & live whale tape
    const rangeBias = input.rangePositionPct !== undefined ? (input.rangePositionPct - 50) * 0.45 : 0;
    const impulseBias = clamp(input.change24hPct * 4.2, -45, 45);
    const spreadPenalty = input.spreadBps > 20 ? -8 : 0;
    const fundingCrowdAdjust =
      input.fundingRatePct !== null && input.fundingRatePct !== undefined && input.fundingRatePct >= 0.045
        ? -10
        : input.fundingRatePct !== null && input.fundingRatePct !== undefined && input.fundingRatePct <= -0.02
          ? 8
          : 0;
    const whaleBonus = whale
      ? whale.phase === 'EARLY_IGNITION_PUMP' || whale.phase === 'SHARK_ACCUMULATION'
        ? 22
        : whale.phase === 'SPOOF_PUMP_TRAP' || whale.phase === 'COORDINATED_DUMP' || whale.phase === 'WHALE_DISTRIBUTION'
          ? -24
          : 0
      : 0;

    const flowScore = Math.round(clamp(impulseBias + rangeBias + fundingCrowdAdjust + whaleBonus + spreadPenalty, -100, 100));
    const smartMoneyScore = whale
      ? whale.smartMoneyScore
      : Math.round(clamp(50 + flowScore * 0.35 + (isSpot ? 5 : 0), 12, 92));
    const manipulationRiskScore = whale
      ? whale.manipulationRiskScore
      : input.fundingRatePct !== null && input.fundingRatePct !== undefined && input.fundingRatePct >= 0.045 && input.change24hPct >= 3
        ? 64
        : input.spreadBps >= 20
          ? 52
          : 18;

    const inferredPhase: WhaleFlowPhase = whale
      ? whale.phase
      : input.change24hPct >= 3.5 && input.fundingRatePct !== null && input.fundingRatePct !== undefined && input.fundingRatePct >= 0.045
        ? 'SPOOF_PUMP_TRAP'
        : input.change24hPct >= 3.2 && (input.rangePositionPct ?? 50) >= 72
          ? 'EARLY_IGNITION_PUMP'
          : input.change24hPct <= -3.5 && (input.rangePositionPct ?? 50) <= 28
            ? 'COORDINATED_DUMP'
            : input.change24hPct >= 1.2 && isSpot
              ? 'SHARK_ACCUMULATION'
              : 'BALANCED_FLOW';

    const volumeSurgeRatio = whale?.tradeVelocityRatio ?? (input.volume24hUsd >= 250_000_000 && Math.abs(input.change24hPct) >= 3 ? Number((1 + Math.abs(input.change24hPct) * 0.25).toFixed(2)) : null);

    let earlyAlertTag: string | null = null;
    if (inferredPhase === 'EARLY_IGNITION_PUMP') {
      earlyAlertTag = `CÁ MẬP BƠM SỚM (${input.change24hPct >= 0 ? '+' : ''}${input.change24hPct.toFixed(1)}%)`;
    } else if (inferredPhase === 'SPOOF_PUMP_TRAP') {
      earlyAlertTag = 'BẪY BƠM ĐÒN BẨY / SPOOF';
    } else if (inferredPhase === 'COORDINATED_DUMP') {
      earlyAlertTag = `XẢ MẠNH (${input.change24hPct.toFixed(1)}%)`;
    } else if (inferredPhase === 'SHARK_ACCUMULATION' && (smartMoneyScore >= 68 || Math.abs(input.change24hPct) >= 2.2)) {
      earlyAlertTag = 'GOM HÀNG ÂM THẦM';
    } else if (inferredPhase === 'STOP_HUNT_FLUSH') {
      earlyAlertTag = 'QUÉT STOP-HUNT ĐÁY';
    } else if (inferredPhase === 'WHALE_DISTRIBUTION') {
      earlyAlertTag = 'PHÂN PHỐI ĐỈNH';
    }

    const row: MarketCapitalFlowPairSignal = {
      symbol: input.symbol,
      baseAsset: input.baseAsset,
      exchange: input.exchange,
      marketType: input.marketType,
      lastPrice: input.lastPrice,
      change24hPct: Number(input.change24hPct.toFixed(2)),
      volume24hUsd: Math.round(input.volume24hUsd),
      flowScore,
      smartMoneyScore,
      manipulationRiskScore,
      whalePhase: inferredPhase,
      volumeSurgeRatio,
      fundingRatePct: input.fundingRatePct ?? null,
      openInterestUsd: input.openInterestUsd ?? null,
      whaleNetFlowUsd: whale?.whaleNetFlowUsd ?? null,
      earlyAlertTag,
    };

    const existing = mergedMap.get(key);
    if (!existing || whale || row.volume24hUsd > existing.volume24hUsd) {
      mergedMap.set(key, row);
    }

    const venueKey = input.exchange;
    const vb = venueBuckets.get(venueKey) ?? {
      exchange: venueKey,
      volumeUsd: 0,
      weightedChange: 0,
      weightedFlow: 0,
    };
    vb.volumeUsd += input.volume24hUsd;
    vb.weightedChange += input.change24hPct * input.volume24hUsd;
    vb.weightedFlow += flowScore * input.volume24hUsd;
    venueBuckets.set(venueKey, vb);
  };

  for (const t of liveTickers) {
    registerPair({
      symbol: t.symbol,
      baseAsset: t.baseAsset,
      exchange: t.exchange,
      marketType: t.marketType,
      lastPrice: t.lastPrice,
      change24hPct: t.change24hPct,
      volume24hUsd: t.volume24hUsd,
      spreadBps: t.spreadBps,
      fundingRatePct: t.fundingRatePct,
      openInterestUsd: t.openInterestUsd,
      rsi14: t.rsi14 ?? undefined,
    });
  }

  for (const entry of directoryEntries) {
    const key = `${entry.symbol.toUpperCase()}|${entry.marketType}|${entry.exchange.toUpperCase()}`;
    if (mergedMap.has(key)) continue;
    if (!(entry.lastPrice > 0) || !(entry.volume24hUsd > 0)) continue;
    const spreadBps =
      entry.lastPrice > 0 && entry.askPrice >= entry.bidPrice && entry.bidPrice > 0
        ? ((entry.askPrice - entry.bidPrice) / entry.lastPrice) * 10_000
        : 0;
    const rangePositionPct =
      entry.high24h && entry.low24h && entry.high24h > entry.low24h
        ? ((entry.lastPrice - entry.low24h) / (entry.high24h - entry.low24h)) * 100
        : 50;
    registerPair({
      symbol: entry.symbol,
      baseAsset: entry.baseAsset,
      exchange: entry.exchange,
      marketType: entry.marketType,
      lastPrice: entry.lastPrice,
      change24hPct: entry.change24hPct,
      volume24hUsd: entry.volume24hUsd,
      spreadBps,
      rangePositionPct,
      fundingRatePct: entry.fundingRatePct,
      openInterestUsd: entry.openInterestUsd,
    });
  }

  const allPairs = Array.from(mergedMap.values());
  const totalVolume24hUsd = Math.round(spotVol + perpVol);
  const spotVolumeSharePct = totalVolume24hUsd > 0 ? Number(((spotVol / totalVolume24hUsd) * 100).toFixed(1)) : 0;
  const perpVolumeSharePct = totalVolume24hUsd > 0 ? Number(((perpVol / totalVolume24hUsd) * 100).toFixed(1)) : 0;
  const avgSpotMove = spotVol > 0 ? spotWeightedMove / spotVol : 0;
  const avgPerpMove = perpVol > 0 ? perpWeightedMove / perpVol : 0;
  const spotLeadBiasPct = Number((avgSpotMove - avgPerpMove).toFixed(2));
  const majorsNetFlowBiasPct = majorsVol > 0 ? Number((majorsWeightedMove / majorsVol).toFixed(2)) : 0;
  const altcoinsNetFlowBiasPct = altsVol > 0 ? Number((altsWeightedMove / altsVol).toFixed(2)) : 0;

  let rotationRegime: MarketRotationRegime = 'CHOPPY_ROTATION';
  if (majorsNetFlowBiasPct >= 0.8 && altcoinsNetFlowBiasPct >= 1.1) {
    rotationRegime = altcoinsNetFlowBiasPct > majorsNetFlowBiasPct + 0.6 ? 'RISK_ON_ALT_ROTATION' : 'BROAD_INFLOW';
  } else if (majorsNetFlowBiasPct >= 0.3 && altcoinsNetFlowBiasPct <= -0.3) {
    rotationRegime = 'BTC_DOMINANCE_SIPHON';
  } else if (altcoinsNetFlowBiasPct >= 1.2 && majorsNetFlowBiasPct >= -0.4) {
    rotationRegime = 'RISK_ON_ALT_ROTATION';
  } else if (majorsNetFlowBiasPct <= -0.8 && altcoinsNetFlowBiasPct <= -1.0) {
    rotationRegime = 'RISK_OFF_OUTFLOW';
  }

  const venueFlows = Array.from(venueBuckets.values())
    .map((v) => ({
      exchange: v.exchange,
      volume24hUsd: Math.round(v.volumeUsd),
      sharePct: totalVolume24hUsd > 0 ? Number(((v.volumeUsd / totalVolume24hUsd) * 100).toFixed(1)) : 0,
      avgChange24hPct: v.volumeUsd > 0 ? Number((v.weightedChange / v.volumeUsd).toFixed(2)) : 0,
      flowBiasScore: v.volumeUsd > 0 ? Math.round(v.weightedFlow / v.volumeUsd) : 0,
    }))
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd);

  const topInflows = [...allPairs]
    .filter((p) => p.flowScore > 0)
    .sort((a, b) => b.flowScore * Math.log10(Math.max(10_000, b.volume24hUsd)) - a.flowScore * Math.log10(Math.max(10_000, a.volume24hUsd)))
    .slice(0, 8);

  const topOutflows = [...allPairs]
    .filter((p) => p.flowScore < 0)
    .sort((a, b) => a.flowScore * Math.log10(Math.max(10_000, a.volume24hUsd)) - b.flowScore * Math.log10(Math.max(10_000, b.volume24hUsd)))
    .slice(0, 8);

  const earlyWhaleAnomalies = [...allPairs]
    .filter((p) => p.earlyAlertTag !== null)
    .sort((a, b) => {
      const priorityA =
        (a.whalePhase === 'SPOOF_PUMP_TRAP' || a.whalePhase === 'EARLY_IGNITION_PUMP' ? 40 : 20) +
        Math.max(a.manipulationRiskScore, a.smartMoneyScore) * 0.5 +
        Math.abs(a.change24hPct) * 3;
      const priorityB =
        (b.whalePhase === 'SPOOF_PUMP_TRAP' || b.whalePhase === 'EARLY_IGNITION_PUMP' ? 40 : 20) +
        Math.max(b.manipulationRiskScore, b.smartMoneyScore) * 0.5 +
        Math.abs(b.change24hPct) * 3;
      return priorityB - priorityA;
    })
    .slice(0, 10);

  const summaryText =
    `Regime ${rotationRegime}: Majors ${majorsNetFlowBiasPct >= 0 ? '+' : ''}${majorsNetFlowBiasPct}% · Alts ${altcoinsNetFlowBiasPct >= 0 ? '+' : ''}${altcoinsNetFlowBiasPct}% · Spot ${spotVolumeSharePct}% / Perp ${perpVolumeSharePct}% · ${earlyWhaleAnomalies.length} cảnh báo dòng tiền cá mập sớm.`;

  return {
    computedAtUtc: new Date(nowMs).toISOString(),
    pairsEvaluated: allPairs.length,
    totalVolume24hUsd,
    spotVolumeSharePct,
    perpVolumeSharePct,
    spotLeadBiasPct,
    majorsNetFlowBiasPct,
    altcoinsNetFlowBiasPct,
    rotationRegime,
    venueFlows,
    topInflows,
    topOutflows,
    earlyWhaleAnomalies,
    summaryText,
  };
}
