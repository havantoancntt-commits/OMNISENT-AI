import type {
  BacktestResult,
  BacktestStrategyId,
  HtfAlignment,
  StrategyBenchmarkEntry,
  StrategyHealthRecord,
  StrategyPruningReport,
  StrategySurvivalStatus,
  SymbolPerformanceRecord,
} from './types.ts';

export interface ClosedStrategyOutcome {
  symbol: string;
  pnlUsd: number;
  rMultiple: number;
  closedAtUtc: string;
  strategyName?: string | null;
}

export interface BacktestSurvivalClassification {
  survivalStatus: 'ELITE' | 'VIABLE' | 'PRUNED_LOSING';
  pruneReason: string | null;
  expectancyR: number;
  calmarRatio: number;
}

export function normalizeStrategyGroupId(rawStrategy?: string | null): {
  id: string;
  label: string;
} {
  const raw = String(rawStrategy || '').trim();
  const upper = raw.toUpperCase();

  if (
    upper.includes('INSTITUTIONAL_ALPHA_ENSEMBLE') ||
    upper.includes('ENSEMBLE') ||
    upper.includes('OMNISENT ELITE')
  ) {
    return {
      id: 'INSTITUTIONAL_ALPHA_ENSEMBLE',
      label: 'Omnisent Elite Ensemble v6',
    };
  }
  if (
    upper.includes('KALMAN_CUSUM') ||
    upper.includes('SQUEEZE_BREAKOUT') ||
    upper.includes('KALMAN')
  ) {
    return {
      id: 'KALMAN_CUSUM_MOMENTUM',
      label: 'Kalman-CUSUM Squeeze Breakout',
    };
  }
  if (
    upper.includes('QUANT_LIQUIDITY_REVERSION') ||
    upper.includes('SWEEP_REVERSION') ||
    upper.includes('REVERSION')
  ) {
    return {
      id: 'QUANT_LIQUIDITY_REVERSION',
      label: 'Liquidity Sweep & Pivot Reversion',
    };
  }
  if (
    upper.includes('ADAPTIVE_CONFLUENCE_ALPHA') ||
    upper.includes('ADAPTIVE CONFLUENCE') ||
    upper.includes('TREND_PULLBACK')
  ) {
    return {
      id: 'ADAPTIVE_CONFLUENCE_ALPHA',
      label: 'Adaptive Confluence Alpha v6',
    };
  }
  if (upper.includes('CONSENSUS SETUP') || upper.includes('MULTI-AGENT')) {
    return {
      id: 'MULTI_AGENT_CONSENSUS',
      label: 'Multi-Agent Consensus Setup',
    };
  }
  if (!raw) {
    return {
      id: 'UNATTRIBUTED',
      label: 'Unattributed Execution',
    };
  }
  // Strip bracketed close reason suffix (e.g. "[STOP_LOSS]") and prefix ("AutoAlpha · ")
  const cleaned = raw
    .replace(/\s*\[(MANUAL_CLOSE|STOP_LOSS|TAKE_PROFIT|TRAILING_PROFIT)\]\s*/gi, '')
    .replace(/^(AutoAlpha|AutoPrecision|Smart Run)\s*·\s*/i, '')
    .trim();
  return {
    id: cleaned.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 48) || 'CUSTOM',
    label: cleaned || raw,
  };
}

function computeTrailingLossStreak(chronologicalDescOutcomes: ClosedStrategyOutcome[]): number {
  let streak = 0;
  for (const item of chronologicalDescOutcomes) {
    if (item.pnlUsd < 0) {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
}

function summarizeBucketMetrics(itemsDesc: ClosedStrategyOutcome[]) {
  const tradesCount = itemsDesc.length;
  const wins = itemsDesc.filter((t) => t.pnlUsd >= 0);
  const losses = itemsDesc.filter((t) => t.pnlUsd < 0);
  const grossWin = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const grossLossAbs = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
  const netPnlUsd = itemsDesc.reduce((s, t) => s + t.pnlUsd, 0);
  const winRatePct = tradesCount > 0 ? (wins.length / tradesCount) * 100 : 0;
  const profitFactor =
    grossLossAbs > 0 ? grossWin / grossLossAbs : grossWin > 0 ? 10 : 0;
  const expectancyR =
    tradesCount > 0
      ? itemsDesc.reduce((s, t) => s + (Number.isFinite(t.rMultiple) ? t.rMultiple : 0), 0) /
        tradesCount
      : 0;
  const expectancyUsd = tradesCount > 0 ? netPnlUsd / tradesCount : 0;
  const consecutiveLosses = computeTrailingLossStreak(itemsDesc);
  return {
    tradesCount,
    winCount: wins.length,
    lossCount: losses.length,
    winRatePct: Number(winRatePct.toFixed(1)),
    profitFactor: Number(Math.min(99, profitFactor).toFixed(2)),
    expectancyR: Number(expectancyR.toFixed(3)),
    expectancyUsd: Number(expectancyUsd.toFixed(2)),
    netPnlUsd: Number(netPnlUsd.toFixed(2)),
    consecutiveLosses,
  };
}

function classifyLiveHealthStatus(metrics: {
  tradesCount: number;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
  netPnlUsd: number;
  consecutiveLosses: number;
}): {
  status: StrategySurvivalStatus;
  kellyScaleMultiplier: number;
  pruneReason: string | null;
} {
  const { tradesCount, winRatePct, profitFactor, expectancyR, netPnlUsd, consecutiveLosses } =
    metrics;

  if (consecutiveLosses >= 4) {
    return {
      status: 'PRUNED_LOSING',
      kellyScaleMultiplier: 0,
      pruneReason: `Tự động loại bỏ: chuỗi ${consecutiveLosses} lệnh thua liên tiếp (bảo toàn vốn).`,
    };
  }

  if (
    tradesCount >= 5 &&
    (profitFactor < 0.9 || expectancyR < -0.08 || (winRatePct < 36 && netPnlUsd < 0))
  ) {
    return {
      status: 'PRUNED_LOSING',
      kellyScaleMultiplier: 0,
      pruneReason: `Tự động loại bỏ hệ thống thua lỗ: PF=${profitFactor.toFixed(2)}, EV=${expectancyR.toFixed(2)}R, Win=${winRatePct.toFixed(1)}% (${tradesCount} lệnh).`,
    };
  }

  if (tradesCount < 3) {
    if (consecutiveLosses >= 2) {
      return {
        status: 'THROTTLED',
        kellyScaleMultiplier: 0.55,
        pruneReason: `Giảm tốc 0.55x sau ${consecutiveLosses} lệnh thua gần nhất.`,
      };
    }
    return {
      status: 'INSUFFICIENT_SAMPLE',
      kellyScaleMultiplier: 1.0,
      pruneReason: null,
    };
  }

  if (profitFactor < 1.15 || expectancyR <= 0 || winRatePct < 45 || consecutiveLosses >= 2) {
    return {
      status: 'THROTTLED',
      kellyScaleMultiplier: 0.5,
      pruneReason: `Hiệu suất biên/suy giảm (PF=${profitFactor.toFixed(2)}, EV=${expectancyR >= 0 ? '+' : ''}${expectancyR.toFixed(2)}R, Streak=${consecutiveLosses}L) — giảm 50% khối lượng.`,
    };
  }

  if (
    tradesCount >= 4 &&
    profitFactor >= 1.5 &&
    expectancyR >= 0.2 &&
    winRatePct >= 55 &&
    consecutiveLosses === 0
  ) {
    return {
      status: 'ELITE_ALPHA',
      kellyScaleMultiplier: 1.25,
      pruneReason: null,
    };
  }

  return {
    status: 'ACTIVE',
    kellyScaleMultiplier: 1.0,
    pruneReason: null,
  };
}

/**
 * Evaluates all closed ledger outcomes chronologically to surface elite surviving strategies
 * and quarantine / prune persistently losing strategies or toxic symbols automatically.
 */
export function evaluateStrategyHealthFromOutcomes(
  outcomes: ClosedStrategyOutcome[],
  nowIso = new Date().toISOString(),
): StrategyPruningReport {
  const orderedDesc = [...outcomes].sort((a, b) => {
    const ta = Date.parse(a.closedAtUtc || '');
    const tb = Date.parse(b.closedAtUtc || '');
    if (Number.isFinite(tb) && Number.isFinite(ta) && tb !== ta) {
      return tb - ta;
    }
    return 0;
  });

  if (orderedDesc.length === 0) {
    return {
      totalClosedTrades: 0,
      overallWinRatePct: null,
      overallProfitFactor: null,
      overallExpectancyR: null,
      overallNetPnlUsd: 0,
      consecutivePortfolioLosses: 0,
      eliteStrategyIds: [],
      throttledStrategyIds: [],
      prunedStrategyIds: [],
      prunedSymbols: [],
      strategies: [],
      symbols: [],
      summaryText:
        'Chưa có lệnh đóng trong epoch hiện tại — bộ lọc Backtest Empirical Pruning vẫn đang kiểm soát từng cặp theo lịch sử nến sống.',
      computedAtUtc: nowIso,
    };
  }

  const overall = summarizeBucketMetrics(orderedDesc);

  // Group by normalized strategy family
  const stratBuckets = new Map<
    string,
    { label: string; items: ClosedStrategyOutcome[] }
  >();
  for (const item of orderedDesc) {
    const norm = normalizeStrategyGroupId(item.strategyName);
    const existing = stratBuckets.get(norm.id);
    if (existing) {
      existing.items.push(item);
    } else {
      stratBuckets.set(norm.id, { label: norm.label, items: [item] });
    }
  }

  const strategies: StrategyHealthRecord[] = [];
  for (const [id, bucket] of stratBuckets.entries()) {
    const m = summarizeBucketMetrics(bucket.items);
    const cls = classifyLiveHealthStatus(m);
    strategies.push({
      strategyGroupId: id,
      strategyLabel: bucket.label,
      ...m,
      status: cls.status,
      kellyScaleMultiplier: cls.kellyScaleMultiplier,
      pruneReason: cls.pruneReason,
    });
  }

  const statusPriority: Record<StrategySurvivalStatus, number> = {
    ELITE_ALPHA: 4,
    ACTIVE: 3,
    INSUFFICIENT_SAMPLE: 2,
    THROTTLED: 1,
    PRUNED_LOSING: 0,
  };
  strategies.sort((a, b) => {
    const sp = statusPriority[b.status] - statusPriority[a.status];
    if (sp !== 0) return sp;
    if (b.profitFactor !== a.profitFactor) return b.profitFactor - a.profitFactor;
    return b.netPnlUsd - a.netPnlUsd;
  });

  // Group by symbol to catch structurally losing / toxic instruments
  const symBuckets = new Map<string, ClosedStrategyOutcome[]>();
  for (const item of orderedDesc) {
    const key = item.symbol.toUpperCase();
    const list = symBuckets.get(key) ?? [];
    list.push(item);
    symBuckets.set(key, list);
  }
  const symbols: SymbolPerformanceRecord[] = [];
  for (const [symbol, list] of symBuckets.entries()) {
    const m = summarizeBucketMetrics(list);
    let status: StrategySurvivalStatus = 'INSUFFICIENT_SAMPLE';
    let pruneReason: string | null = null;
    if (m.consecutiveLosses >= 3) {
      status = 'PRUNED_LOSING';
      pruneReason = `Cặp ${symbol} thua ${m.consecutiveLosses} lệnh liên tiếp — tạm cách ly khỏi Auto Execution.`;
    } else if (m.tradesCount >= 4 && (m.profitFactor < 0.85 || m.expectancyR < -0.1) && m.consecutiveLosses >= 2) {
      status = 'PRUNED_LOSING';
      pruneReason = `Cặp ${symbol} kỳ vọng âm kéo dài (PF=${m.profitFactor.toFixed(2)}, EV=${m.expectancyR.toFixed(2)}R).`;
    } else if (m.tradesCount >= 3 && m.profitFactor < 1.1) {
      status = 'THROTTLED';
      pruneReason = `Cặp ${symbol} hiệu suất yếu (PF=${m.profitFactor.toFixed(2)}) — hạ tỷ trọng.`;
    } else if (m.tradesCount >= 3 && m.profitFactor >= 1.5 && m.winRatePct >= 55) {
      status = 'ELITE_ALPHA';
    } else if (m.tradesCount >= 2) {
      status = 'ACTIVE';
    }
    symbols.push({
      symbol,
      tradesCount: m.tradesCount,
      winRatePct: m.winRatePct,
      profitFactor: m.profitFactor,
      expectancyR: m.expectancyR,
      netPnlUsd: m.netPnlUsd,
      consecutiveLosses: m.consecutiveLosses,
      status,
      pruneReason,
    });
  }
  symbols.sort((a, b) => b.netPnlUsd - a.netPnlUsd);

  const eliteStrategyIds = strategies
    .filter((s) => s.status === 'ELITE_ALPHA')
    .map((s) => s.strategyGroupId);
  const throttledStrategyIds = strategies
    .filter((s) => s.status === 'THROTTLED')
    .map((s) => s.strategyGroupId);
  const prunedStrategyIds = strategies
    .filter((s) => s.status === 'PRUNED_LOSING')
    .map((s) => s.strategyGroupId);
  const prunedSymbols = symbols
    .filter((s) => s.status === 'PRUNED_LOSING')
    .map((s) => s.symbol);

  const summaryText =
    prunedStrategyIds.length > 0 || prunedSymbols.length > 0
      ? `Đã tự động loại bỏ ${prunedStrategyIds.length} hệ thống thua lỗ & ${prunedSymbols.length} cặp suy giảm; ưu tiên ${eliteStrategyIds.length} hệ thống Elite (Win ${overall.winRatePct}%, PF ${overall.profitFactor}).`
      : `Hội đồng chiến lược khỏe mạnh (${overall.tradesCount} lệnh đóng, Win ${overall.winRatePct}%, PF ${overall.profitFactor}, EV ${overall.expectancyR >= 0 ? '+' : ''}${overall.expectancyR}R).`;

  return {
    totalClosedTrades: overall.tradesCount,
    overallWinRatePct: overall.winRatePct,
    overallProfitFactor: overall.profitFactor,
    overallExpectancyR: overall.expectancyR,
    overallNetPnlUsd: overall.netPnlUsd,
    consecutivePortfolioLosses: overall.consecutiveLosses,
    eliteStrategyIds,
    throttledStrategyIds,
    prunedStrategyIds,
    prunedSymbols,
    strategies,
    symbols,
    summaryText,
    computedAtUtc: nowIso,
  };
}

/**
 * Classifies a strategy's backtest performance on a specific pair/timeframe to automatically
 * prune losing strategies (`PF < 1.0`, negative net profit, or unacceptable win-rate decay).
 */
export function classifyBacktestSurvival(
  result: BacktestResult,
): BacktestSurvivalClassification {
  const initialCap = Math.max(1, result.config?.initialCapitalUsd || 10_000);
  const baseRiskUsd = Math.max(1, initialCap * ((result.config?.riskPerTradePct || 0.5) / 100));
  const expectancyR = Number((result.expectancyUsd / baseRiskUsd).toFixed(3));
  const calmarRatio =
    result.maxDrawdownPct > 0.05
      ? Number((result.totalReturnPct / result.maxDrawdownPct).toFixed(2))
      : Number(result.totalReturnPct.toFixed(2));

  if (result.totalTrades === 0) {
    return {
      survivalStatus: 'VIABLE',
      pruneReason: null,
      expectancyR,
      calmarRatio,
    };
  }

  if (result.totalTrades === 2 && result.netProfitUsd <= 0 && result.profitFactor < 0.85) {
    return {
      survivalStatus: 'PRUNED_LOSING',
      pruneReason: `Kỳ vọng âm sớm (${result.totalTrades} lệnh, PF ${result.profitFactor}, Net $${result.netProfitUsd}).`,
      expectancyR,
      calmarRatio,
    };
  }

  if (result.totalTrades >= 3) {
    if (result.netProfitUsd <= 0 || result.profitFactor < 1.0) {
      return {
        survivalStatus: 'PRUNED_LOSING',
        pruneReason: `Loại bỏ do kỳ vọng lỗ (PF ${result.profitFactor.toFixed(2)} < 1.00, Net $${result.netProfitUsd.toFixed(2)}).`,
        expectancyR,
        calmarRatio,
      };
    }
    if (result.winRatePct < 42 && result.profitFactor < 1.2) {
      return {
        survivalStatus: 'PRUNED_LOSING',
        pruneReason: `Tỷ lệ thắng thấp (${result.winRatePct}% < 42% với PF ${result.profitFactor.toFixed(2)}).`,
        expectancyR,
        calmarRatio,
      };
    }
    if (
      result.profitFactor >= 1.45 &&
      result.winRatePct >= 55 &&
      result.netProfitUsd > 0 &&
      result.expectancyUsd > 0
    ) {
      return {
        survivalStatus: 'ELITE',
        pruneReason: null,
        expectancyR,
        calmarRatio,
      };
    }
  }

  return {
    survivalStatus: 'VIABLE',
    pruneReason: null,
    expectancyR,
    calmarRatio,
  };
}

export function filterViableBacktestEntries(entries: StrategyBenchmarkEntry[]): {
  viableEntries: StrategyBenchmarkEntry[];
  prunedEntries: StrategyBenchmarkEntry[];
  allLosingRegime: boolean;
} {
  const viableEntries = entries.filter((e) => e.survivalStatus !== 'PRUNED_LOSING');
  const prunedEntries = entries.filter((e) => e.survivalStatus === 'PRUNED_LOSING');
  const significantTraded = entries.filter((e) => e.result.totalTrades >= 3);
  const allLosingRegime =
    significantTraded.length >= 2 &&
    viableEntries.filter((e) => e.result.totalTrades > 0).length === 0;

  return {
    viableEntries,
    prunedEntries,
    allLosingRegime,
  };
}

/**
 * Computes institutional optimal position risk percentage by scaling up verified Elite setups
 * with aligned HTF + healthy Profit Factor + clean order flow, and aggressively scaling down
 * throttled or streak-damaged regimes. Always bounded strictly inside [minFloor, maxRiskPct].
 */
export function computeDynamicProfitAllocation(params: {
  baseRiskPct: number;
  maxRiskPct: number;
  confluenceScore: number;
  htfAlignment?: HtfAlignment;
  winProbability: number; // 0..1
  expectedValueR: number;
  conformalScale?: number;
  spotOiLeverageCap?: number;
  whaleLeverageCap?: number;
  strategyHealthScale?: number;
  portfolioLossStreak?: number;
  empiricalProfitFactor?: number | null;
}): {
  recommendedRiskPct: number;
  profitMultiplier: number;
  allocationTier: 'ELITE_COMPOUND' | 'STANDARD' | 'DEFENSIVE_THROTTLED';
} {
  const {
    baseRiskPct,
    maxRiskPct,
    confluenceScore,
    htfAlignment,
    winProbability,
    expectedValueR,
    conformalScale = 1,
    spotOiLeverageCap = 1,
    whaleLeverageCap = 1,
    strategyHealthScale = 1,
    portfolioLossStreak = 0,
    empiricalProfitFactor = null,
  } = params;

  const htfAligned = htfAlignment === 'ALIGNED_BULL' || htfAlignment === 'ALIGNED_BEAR';
  const isEliteSetup =
    confluenceScore >= 80 &&
    htfAligned &&
    winProbability >= 0.58 &&
    expectedValueR >= 0.3 &&
    portfolioLossStreak === 0 &&
    (empiricalProfitFactor === null || empiricalProfitFactor >= 1.35);

  const convictionMult = isEliteSetup
    ? 1.32
    : confluenceScore >= 74 && expectedValueR >= 0.2
      ? 1.08
      : 0.84;

  const empiricalBoost =
    empiricalProfitFactor !== null && empiricalProfitFactor >= 1.65 && winProbability >= 0.6
      ? 1.12
      : empiricalProfitFactor !== null && empiricalProfitFactor < 1.05
        ? 0.72
        : 1.0;

  const streakDamper =
    portfolioLossStreak >= 3
      ? 0.55
      : portfolioLossStreak === 2
        ? 0.72
        : portfolioLossStreak === 1
          ? 0.9
          : 1.0;

  const rawMultiplier =
    convictionMult *
    empiricalBoost *
    streakDamper *
    conformalScale *
    Math.max(0.25, strategyHealthScale) *
    Math.min(spotOiLeverageCap, whaleLeverageCap);

  const clampedMult = Math.max(0.4, Math.min(1.45, rawMultiplier));
  const minFloor = Math.min(baseRiskPct * 0.4, maxRiskPct);
  const recommendedRiskPct = Number(
    Math.max(minFloor, Math.min(maxRiskPct, baseRiskPct * clampedMult)).toFixed(2),
  );

  const allocationTier: 'ELITE_COMPOUND' | 'STANDARD' | 'DEFENSIVE_THROTTLED' =
    isEliteSetup && clampedMult >= 1.15
      ? 'ELITE_COMPOUND'
      : clampedMult <= 0.8
        ? 'DEFENSIVE_THROTTLED'
        : 'STANDARD';

  return {
    recommendedRiskPct,
    profitMultiplier: Number(clampedMult.toFixed(2)),
    allocationTier,
  };
}

export function resolveStrategyHealthForReport(
  report: StrategyPruningReport | undefined,
  strategyNameOrId: string | undefined,
  symbol?: string,
): {
  strategyStatus: StrategySurvivalStatus;
  symbolStatus: StrategySurvivalStatus;
  kellyScaleMultiplier: number;
  blockedReason: string | null;
} {
  if (!report || report.totalClosedTrades === 0) {
    return {
      strategyStatus: 'INSUFFICIENT_SAMPLE',
      symbolStatus: 'INSUFFICIENT_SAMPLE',
      kellyScaleMultiplier: 1.0,
      blockedReason: null,
    };
  }

  const norm = normalizeStrategyGroupId(strategyNameOrId);
  const stratRec = report.strategies.find((s) => s.strategyGroupId === norm.id);
  const symRec = symbol
    ? report.symbols.find((s) => s.symbol.toUpperCase() === symbol.toUpperCase())
    : undefined;

  const strategyStatus: StrategySurvivalStatus = stratRec?.status ?? 'INSUFFICIENT_SAMPLE';
  const symbolStatus: StrategySurvivalStatus = symRec?.status ?? 'INSUFFICIENT_SAMPLE';

  if (strategyStatus === 'PRUNED_LOSING') {
    return {
      strategyStatus,
      symbolStatus,
      kellyScaleMultiplier: 0,
      blockedReason:
        stratRec?.pruneReason ??
        `Hệ thống ${norm.label} đã bị loại bỏ tự động do hiệu suất thực tế thua lỗ.`,
    };
  }
  if (symbolStatus === 'PRUNED_LOSING') {
    return {
      strategyStatus,
      symbolStatus,
      kellyScaleMultiplier: 0,
      blockedReason:
        symRec?.pruneReason ??
        `Cặp ${symbol} đang bị cách ly tự động do chuỗi thua lỗ kéo dài.`,
    };
  }

  const symMult =
    symbolStatus === 'THROTTLED' ? 0.65 : symbolStatus === 'ELITE_ALPHA' ? 1.1 : 1.0;
  const kellyScaleMultiplier = Number(
    Math.min(1.35, (stratRec?.kellyScaleMultiplier ?? 1.0) * symMult).toFixed(2),
  );

  return {
    strategyStatus,
    symbolStatus,
    kellyScaleMultiplier,
    blockedReason: null,
  };
}

export type BacktestStrategyChoiceMeta = {
  id: BacktestStrategyId;
  winRatePct: number;
  profitFactor: number;
  netProfitUsd: number;
  totalTrades: number;
  allLosingRegime?: boolean;
};
