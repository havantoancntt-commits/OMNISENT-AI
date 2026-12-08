import type { ClosedTradeOutcome } from './institutionalAlphaV3.ts';
import type {
  LiveCalibrationBucket,
  LiveCalibrationProfile,
  RegimeMemoryRecord,
  StrategyPruningReport,
  TradingSessionUtc,
} from './types.ts';

export function classifyTradingSessionUtc(isoOrMs: string | number): TradingSessionUtc {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  const dt = Number.isFinite(ms) ? new Date(ms) : new Date();
  const hour = dt.getUTCHours();
  // ASIA: 00:00-07:59 UTC | EUROPE: 08:00-13:59 UTC | US: 14:00-23:59 UTC
  if (hour < 8) return 'ASIA';
  if (hour < 14) return 'EUROPE';
  return 'US';
}

interface RawBucketAcc {
  key: string;
  label: string;
  tradesCount: number;
  wins: number;
  losses: number;
  grossWinUsd: number;
  grossLossAbsUsd: number;
  sumR: number;
  netPnlUsd: number;
}

const BAYESIAN_PRIOR_MEAN = 0.52;
const BAYESIAN_PRIOR_WEIGHT = 3;

function finalizeBucket(acc: RawBucketAcc): LiveCalibrationBucket {
  const rawWinRatePct =
    acc.tradesCount > 0 ? Number(((acc.wins / acc.tradesCount) * 100).toFixed(1)) : 0;
  const bayesianWinRatePct = Number(
    (
      ((acc.wins + BAYESIAN_PRIOR_WEIGHT * BAYESIAN_PRIOR_MEAN) /
        (acc.tradesCount + BAYESIAN_PRIOR_WEIGHT)) *
      100
    ).toFixed(1),
  );
  const avgRMultiple =
    acc.tradesCount > 0 ? Number((acc.sumR / acc.tradesCount).toFixed(3)) : 0;
  const netPnlUsd = Number(acc.netPnlUsd.toFixed(2));
  const profitFactor =
    acc.grossLossAbsUsd > 0
      ? Number((acc.grossWinUsd / acc.grossLossAbsUsd).toFixed(2))
      : acc.grossWinUsd > 0
        ? 9.99
        : null;

  let edgeVerdict: LiveCalibrationBucket['edgeVerdict'] = 'INSUFFICIENT_SAMPLE';
  if (acc.tradesCount >= 3) {
    if (bayesianWinRatePct >= 54 && avgRMultiple >= 0.05) {
      edgeVerdict = 'STRONG_EDGE';
    } else if (bayesianWinRatePct <= 45 || avgRMultiple <= -0.15) {
      edgeVerdict = 'NEGATIVE_DRAG';
    } else {
      edgeVerdict = 'NEUTRAL';
    }
  }

  return {
    key: acc.key,
    label: acc.label,
    tradesCount: acc.tradesCount,
    wins: acc.wins,
    losses: acc.losses,
    rawWinRatePct,
    bayesianWinRatePct,
    avgRMultiple,
    netPnlUsd,
    profitFactor,
    edgeVerdict,
  };
}

function addOutcomeToBucket(
  map: Map<string, RawBucketAcc>,
  key: string,
  label: string,
  pnlUsd: number,
  rMultiple: number,
): void {
  const acc = map.get(key) ?? {
    key,
    label,
    tradesCount: 0,
    wins: 0,
    losses: 0,
    grossWinUsd: 0,
    grossLossAbsUsd: 0,
    sumR: 0,
    netPnlUsd: 0,
  };
  acc.tradesCount += 1;
  if (pnlUsd >= 0) {
    acc.wins += 1;
    acc.grossWinUsd += pnlUsd;
  } else {
    acc.losses += 1;
    acc.grossLossAbsUsd += Math.abs(pnlUsd);
  }
  acc.sumR += Number.isFinite(rMultiple) ? rMultiple : 0;
  acc.netPnlUsd += pnlUsd;
  map.set(key, acc);
}

export function computeLiveCalibrationProfile(params: {
  closedOutcomes: ClosedTradeOutcome[];
  regimeMemories?: RegimeMemoryRecord[];
  strategyPruningReport?: StrategyPruningReport;
  nowMs?: number;
}): LiveCalibrationProfile {
  const { closedOutcomes, regimeMemories = [], nowMs = Date.now() } = params;
  const totalTrades = closedOutcomes.length;
  const currentSessionUtc = classifyTradingSessionUtc(nowMs);

  const sessionMap = new Map<string, RawBucketAcc>();
  for (const s of ['ASIA', 'EUROPE', 'US'] as const) {
    sessionMap.set(s, {
      key: s,
      label: s === 'ASIA' ? 'Phiên Á (00–08 UTC)' : s === 'EUROPE' ? 'Phiên Âu (08–14 UTC)' : 'Phiên Mỹ (14–24 UTC)',
      tradesCount: 0,
      wins: 0,
      losses: 0,
      grossWinUsd: 0,
      grossLossAbsUsd: 0,
      sumR: 0,
      netPnlUsd: 0,
    });
  }

  const symbolMap = new Map<string, RawBucketAcc>();
  let totalWins = 0;
  let totalSumR = 0;
  for (const outcome of closedOutcomes) {
    const sess = classifyTradingSessionUtc(outcome.closedAtUtc ?? nowMs);
    const sessLabel = sessionMap.get(sess)!.label;
    const rVal = Number.isFinite(outcome.rMultiple) ? Number(outcome.rMultiple) : 0;
    const sym = (outcome.symbol ?? 'UNKNOWN').toUpperCase();
    addOutcomeToBucket(sessionMap, sess, sessLabel, outcome.pnlUsd, rVal);
    addOutcomeToBucket(symbolMap, sym, sym, outcome.pnlUsd, rVal);
    if (outcome.pnlUsd >= 0) totalWins += 1;
    totalSumR += rVal;
  }

  const dirMap = new Map<string, RawBucketAcc>();
  for (const d of ['LONG', 'SHORT'] as const) {
    dirMap.set(d, {
      key: d,
      label: d,
      tradesCount: 0,
      wins: 0,
      losses: 0,
      grossWinUsd: 0,
      grossLossAbsUsd: 0,
      sumR: 0,
      netPnlUsd: 0,
    });
  }
  for (const mem of regimeMemories) {
    if (mem.outcomeStatus !== 'WIN' && mem.outcomeStatus !== 'LOSS') continue;
    if (mem.direction !== 'LONG' && mem.direction !== 'SHORT') continue;
    addOutcomeToBucket(
      dirMap,
      mem.direction,
      mem.direction,
      Number(mem.realizedNetUsd ?? (mem.outcomeStatus === 'WIN' ? 1 : -1)),
      Number(mem.rMultiple ?? (mem.outcomeStatus === 'WIN' ? 1 : -1)),
    );
  }

  const overallBayesianWinRatePct = Number(
    (
      ((totalWins + BAYESIAN_PRIOR_WEIGHT * BAYESIAN_PRIOR_MEAN) /
        (totalTrades + BAYESIAN_PRIOR_WEIGHT)) *
      100
    ).toFixed(1),
  );
  const overallAvgR = totalTrades > 0 ? totalSumR / totalTrades : 0;

  const sessions = Array.from(sessionMap.values()).map(finalizeBucket);
  const directions = Array.from(dirMap.values()).map(finalizeBucket);
  const topSymbols = Array.from(symbolMap.values())
    .map(finalizeBucket)
    .sort((a, b) => b.netPnlUsd - a.netPnlUsd)
    .slice(0, 6);

  const blockedUtcSessions: TradingSessionUtc[] = sessions
    .filter((s) => s.tradesCount >= 5 && s.bayesianWinRatePct < 42 && s.avgRMultiple < -0.15)
    .map((s) => s.key as TradingSessionUtc);

  const currentSessBucket = sessions.find((s) => s.key === currentSessionUtc);
  let currentSessionMultiplier = 1;
  if (currentSessBucket && currentSessBucket.tradesCount >= 3) {
    if (blockedUtcSessions.includes(currentSessionUtc)) {
      currentSessionMultiplier = 0.65;
    } else if (currentSessBucket.edgeVerdict === 'STRONG_EDGE') {
      currentSessionMultiplier = 1.1;
    } else if (currentSessBucket.edgeVerdict === 'NEGATIVE_DRAG') {
      currentSessionMultiplier = 0.8;
    }
  }

  // Bounded adaptive risk multiplier [0.50 .. 1.25] from Bayesian edge + session fit
  let adaptiveRiskMultiplier = 1.0;
  let confidenceOffset = 0;

  if (totalTrades >= 3) {
    const winDelta = (overallBayesianWinRatePct - 52) / 100; // e.g., +0.10 if 62%
    const rDelta = Math.max(-0.4, Math.min(0.6, overallAvgR)) * 0.28;
    const rawMult = (1 + winDelta * 1.4 + rDelta) * currentSessionMultiplier;
    adaptiveRiskMultiplier = Number(Math.max(0.5, Math.min(1.25, rawMult)).toFixed(2));
    confidenceOffset = Math.round(Math.max(-10, Math.min(8, winDelta * 45 + overallAvgR * 4)));
  }

  const status: LiveCalibrationProfile['status'] =
    totalTrades >= 20 ? 'CONVERGED' : totalTrades >= 5 ? 'CALIBRATING' : 'COLLECTING';

  const calibrationNotes: string[] = [];
  if (totalTrades === 0) {
    calibrationNotes.push(
      'Chưa có lệnh đã đóng trong sổ cái hiện tại — dùng hệ số chuẩn 1.00x (Bayesian Prior 52%).',
    );
  } else {
    calibrationNotes.push(
      `Đã hiệu chuẩn trên ${totalTrades} lệnh đóng: Bayesian WinRate ${overallBayesianWinRatePct}% · Adaptive Risk ${adaptiveRiskMultiplier.toFixed(2)}x.`,
    );
    if (blockedUtcSessions.length > 0) {
      calibrationNotes.push(
        `Cảnh báo khung giờ UTC suy giảm hiệu suất: ${blockedUtcSessions.join(', ')} (tự động giảm tải size/risk).`,
      );
    }
    const bestDir = directions
      .filter((d) => d.tradesCount >= 2)
      .sort((a, b) => b.bayesianWinRatePct - a.bayesianWinRatePct)[0];
    if (bestDir) {
      calibrationNotes.push(
        `Hướng tối ưu gần đây: ${bestDir.label} (${bestDir.bayesianWinRatePct}% Bayesian · ${bestDir.avgRMultiple >= 0 ? '+' : ''}${bestDir.avgRMultiple}R).`,
      );
    }
  }

  return {
    status,
    sampleTradesCount: totalTrades,
    overallBayesianWinRatePct,
    adaptiveRiskMultiplier,
    confidenceOffset,
    currentSessionUtc,
    currentSessionMultiplier,
    blockedUtcSessions,
    sessions,
    directions,
    topSymbols,
    calibrationNotes,
    generatedAtUtc: new Date(nowMs).toISOString(),
  };
}
