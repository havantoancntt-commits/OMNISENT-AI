import {
  mergeTickerFeedSnapshots,
  repricePortfolioAndPositions,
} from './directPriceSync.ts';
import type {
  AutoExecutionEngineStatus,
  MarketTicker,
  PortfolioSummary,
  Position,
  TradingMode,
} from '../engine/types.ts';

export interface SyncTrackerState {
  lastKnownRevision: number | null;
  lastKnownEpoch: string | null;
  staleCacheRecoveryPending: boolean;
}

export interface ReconcileTelemetryInput {
  currentTickers: readonly MarketTicker[];
  currentPortfolio: PortfolioSummary;
  currentPositions: readonly Position[];
  tracker: SyncTrackerState;
  incomingTickers?: readonly MarketTicker[];
  incomingPortfolio?: PortfolioSummary;
  incomingPositions?: readonly Position[];
  incomingRevision?: number | null;
  incomingEpoch?: string | null;
  forceAuthoritative?: boolean;
  /** True when the payload represents a complete live sync response rather than a partial tick. */
  clearStaleRecovery?: boolean;
}

export interface ReconcileTelemetryOutput {
  tickers: MarketTicker[];
  portfolio: PortfolioSummary;
  positions: Position[];
  tracker: SyncTrackerState;
  acceptedStructuralState: boolean;
  epochChanged: boolean;
  recoveredFromStaleCache: boolean;
}

export function createInitialSyncTracker(seed?: {
  stateRevision?: number | null;
  ledgerEpoch?: string | null;
  hasCachedHydration?: boolean;
}): SyncTrackerState {
  return {
    lastKnownRevision:
      typeof seed?.stateRevision === 'number' && Number.isFinite(seed.stateRevision)
        ? seed.stateRevision
        : null,
    lastKnownEpoch:
      typeof seed?.ledgerEpoch === 'string' && seed.ledgerEpoch.trim().length > 0
        ? seed.ledgerEpoch.trim()
        : null,
    staleCacheRecoveryPending: Boolean(seed?.hasCachedHydration),
  };
}

export function normalizeIncomingRevision(rev: unknown): number | null {
  return typeof rev === 'number' && Number.isFinite(rev) ? rev : null;
}

export function normalizeIncomingEpoch(epoch: unknown): string | null {
  return typeof epoch === 'string' && epoch.trim().length > 0 ? epoch.trim() : null;
}

/**
 * Pure deterministic telemetry reconciliation for App.tsx.
 * Guarantees that transitioning from offline/cached storage back online clears any
 * stale revision, epoch, or skewed ticker timestamp markers without ever blocking live updates.
 */
export function reconcileTelemetryState(
  input: ReconcileTelemetryInput,
): ReconcileTelemetryOutput {
  const cleanRev = normalizeIncomingRevision(input.incomingRevision);
  const cleanEpoch = normalizeIncomingEpoch(input.incomingEpoch);
  const prevEpoch = input.tracker.lastKnownEpoch;
  const prevRev = input.tracker.lastKnownRevision;

  const epochChanged =
    cleanEpoch !== null &&
    ((prevEpoch !== null && cleanEpoch !== prevEpoch) ||
      (prevEpoch === null && cleanRev !== null && prevRev !== null && cleanRev < prevRev));

  const hasAuthoritativeSignal =
    input.incomingPortfolio !== undefined || cleanRev !== null || cleanEpoch !== null;

  const recoveringFromCache =
    input.tracker.staleCacheRecoveryPending &&
    (hasAuthoritativeSignal || Boolean(input.forceAuthoritative));

  const forceAuth = Boolean(input.forceAuthoritative || epochChanged || recoveringFromCache);

  const mergedTickers = input.incomingTickers
    ? mergeTickerFeedSnapshots(input.currentTickers, input.incomingTickers, {
        preferIncomingSnapshot: Boolean(forceAuth || input.tracker.staleCacheRecoveryPending),
      })
    : [...input.currentTickers];

  const isStaleRevision =
    !forceAuth && cleanRev !== null && prevRev !== null && cleanRev < prevRev;

  let nextRevision = prevRev;
  if (forceAuth) {
    // Never retain an obsolete cached revision when recovering or switching epochs.
    nextRevision = cleanRev !== null ? cleanRev : epochChanged || recoveringFromCache ? null : prevRev;
  } else if (cleanRev !== null && !isStaleRevision) {
    nextRevision = cleanRev;
  }

  let nextEpoch = prevEpoch;
  if (cleanEpoch !== null) {
    nextEpoch = cleanEpoch;
  } else if (forceAuth && recoveringFromCache && hasAuthoritativeSignal) {
    nextEpoch = null;
  }

  const nextStaleRecovery =
    input.clearStaleRecovery && (forceAuth || !isStaleRevision)
      ? false
      : input.tracker.staleCacheRecoveryPending;

  const basePortfolio = isStaleRevision
    ? input.currentPortfolio
    : (input.incomingPortfolio ?? input.currentPortfolio);
  const basePositions = isStaleRevision
    ? [...input.currentPositions]
    : (input.incomingPositions ? [...input.incomingPositions] : [...input.currentPositions]);

  const repriced = repricePortfolioAndPositions(basePortfolio, basePositions, mergedTickers);

  return {
    tickers: mergedTickers,
    portfolio: repriced.portfolio,
    positions: repriced.positions,
    tracker: {
      lastKnownRevision: nextRevision,
      lastKnownEpoch: nextEpoch,
      staleCacheRecoveryPending: nextStaleRecovery,
    },
    acceptedStructuralState: !isStaleRevision,
    epochChanged,
    recoveredFromStaleCache: Boolean(recoveringFromCache && !nextStaleRecovery),
  };
}

export function shouldTriggerFullHydration(params: {
  hasHydratedFullState: boolean;
  agentCount: number;
  epochChanged: boolean;
  staleCacheRecoveryPending: boolean;
  incomingRevision: number | null;
  previousRevision: number | null;
}): boolean {
  if (!params.hasHydratedFullState || params.agentCount === 0) return true;
  if (params.epochChanged || params.staleCacheRecoveryPending) return true;
  if (
    params.incomingRevision !== null &&
    params.previousRevision !== null &&
    params.incomingRevision !== params.previousRevision
  ) {
    return true;
  }
  return false;
}

export const SYNC_PULSE_MIN_VISIBLE_MS = 850;

export interface SyncPulseState {
  inFlightCount: number;
  lastPulseStartedAtMs: number | null;
  holdActive: boolean;
}

export function createInitialSyncPulseState(): SyncPulseState {
  return {
    inFlightCount: 0,
    lastPulseStartedAtMs: null,
    holdActive: false,
  };
}

export function beginSyncPulseState(
  state: SyncPulseState,
  nowMs: number,
): SyncPulseState {
  return {
    inFlightCount: state.inFlightCount + 1,
    lastPulseStartedAtMs:
      state.inFlightCount === 0 && !state.holdActive
        ? nowMs
        : (state.lastPulseStartedAtMs ?? nowMs),
    holdActive: true,
  };
}

export function endSyncPulseState(
  state: SyncPulseState,
  nowMs: number,
  minVisibleMs = SYNC_PULSE_MIN_VISIBLE_MS,
): { next: SyncPulseState; remainingHoldMs: number } {
  const nextCount = Math.max(0, state.inFlightCount - 1);
  if (nextCount > 0) {
    return {
      next: {
        ...state,
        inFlightCount: nextCount,
        holdActive: true,
      },
      remainingHoldMs: 0,
    };
  }
  const startedAt = state.lastPulseStartedAtMs ?? nowMs;
  const elapsed = Math.max(0, nowMs - startedAt);
  const remainingHoldMs = Math.max(0, minVisibleMs - elapsed);
  return {
    next: {
      inFlightCount: 0,
      lastPulseStartedAtMs: remainingHoldMs > 0 ? startedAt : null,
      holdActive: remainingHoldMs > 0,
    },
    remainingHoldMs,
  };
}

export function expireSyncPulseHoldState(state: SyncPulseState): SyncPulseState {
  if (state.inFlightCount > 0) {
    return state;
  }
  return {
    inFlightCount: 0,
    lastPulseStartedAtMs: null,
    holdActive: false,
  };
}

export function isSyncPulseVisible(state: SyncPulseState): boolean {
  return state.inFlightCount > 0 || state.holdActive;
}

export type DataFreshnessGrade =
  | 'REALTIME_SYNCED'
  | 'WARM_CACHE_RECOVERED'
  | 'CACHED_OFFLINE'
  | 'STALE_RECOVERY';

export type DataFreshnessTransition =
  | 'BOOT_CACHE_TO_LIVE'
  | 'OFFLINE_TO_LIVE'
  | 'LIVE_TICK'
  | 'OFFLINE_CACHE';

export interface DataFreshnessSample {
  id: number;
  transition: DataFreshnessTransition;
  cachedTimestampMs: number | null;
  liveTimestampMs: number;
  cacheToLiveDeltaMs: number | null;
  reconcileDurationMs: number;
  recordedAtMs: number;
}

export interface DataFreshnessMetrics {
  cachedTimestampMs: number | null;
  liveTimestampMs: number | null;
  cacheToLiveDeltaMs: number | null;
  recoveryElapsedMs: number | null;
  reconcileDurationMs: number;
  liveAgeMs: number | null;
  grade: DataFreshnessGrade;
  reconcileCount: number;
  lastTransition: DataFreshnessTransition | null;
  history: DataFreshnessSample[];
}

export function createInitialDataFreshnessMetrics(seed: {
  cachedTimestampMs?: number | null;
  nowMs: number;
}): DataFreshnessMetrics {
  const cachedTs =
    typeof seed.cachedTimestampMs === 'number' &&
    Number.isFinite(seed.cachedTimestampMs) &&
    seed.cachedTimestampMs > 0
      ? seed.cachedTimestampMs
      : null;
  return {
    cachedTimestampMs: cachedTs,
    liveTimestampMs: null,
    cacheToLiveDeltaMs: null,
    recoveryElapsedMs: null,
    reconcileDurationMs: 0,
    liveAgeMs: cachedTs !== null ? Math.max(0, seed.nowMs - cachedTs) : null,
    grade: cachedTs !== null ? 'CACHED_OFFLINE' : 'STALE_RECOVERY',
    reconcileCount: 0,
    lastTransition: cachedTs !== null ? 'OFFLINE_CACHE' : null,
    history: [],
  };
}

export function markDataFreshnessOffline(
  prev: DataFreshnessMetrics,
  nowMs: number,
  cachedFallbackMs?: number | null,
): DataFreshnessMetrics {
  const baselineCachedMs =
    prev.liveTimestampMs ??
    prev.cachedTimestampMs ??
    (typeof cachedFallbackMs === 'number' && Number.isFinite(cachedFallbackMs) && cachedFallbackMs > 0
      ? cachedFallbackMs
      : nowMs);
  return {
    ...prev,
    cachedTimestampMs: baselineCachedMs,
    liveAgeMs: Math.max(0, nowMs - baselineCachedMs),
    grade: 'CACHED_OFFLINE',
    lastTransition: 'OFFLINE_CACHE',
  };
}

function resolveLiveTimestampMs(params: {
  incomingServerUtc?: string | null;
  incomingTickers?: readonly MarketTicker[];
  nowMs: number;
}): number {
  if (typeof params.incomingServerUtc === 'string' && params.incomingServerUtc.trim().length > 0) {
    const parsed = Date.parse(params.incomingServerUtc);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  if (params.incomingTickers && params.incomingTickers.length > 0) {
    let latestTickerTs = 0;
    for (const tk of params.incomingTickers) {
      if (
        typeof tk.timestampUtc === 'number' &&
        Number.isFinite(tk.timestampUtc) &&
        tk.timestampUtc > latestTickerTs &&
        tk.timestampUtc <= params.nowMs + 10_000
      ) {
        latestTickerTs = tk.timestampUtc;
      }
    }
    if (latestTickerTs > 0) {
      return latestTickerTs;
    }
  }
  return params.nowMs;
}

export function recordReconciliationFreshness(
  prev: DataFreshnessMetrics,
  params: {
    nowMs: number;
    incomingServerUtc?: string | null;
    incomingTickers?: readonly MarketTicker[];
    reconcileDurationMs: number;
    transition?: Exclude<DataFreshnessTransition, 'OFFLINE_CACHE'>;
    offlineStartedAtMs?: number | null;
    cachedTimestampMsOverride?: number | null;
  },
): DataFreshnessMetrics {
  const transition: Exclude<DataFreshnessTransition, 'OFFLINE_CACHE'> =
    params.transition ?? 'LIVE_TICK';
  const liveTsMs = resolveLiveTimestampMs({
    incomingServerUtc: params.incomingServerUtc,
    incomingTickers: params.incomingTickers,
    nowMs: params.nowMs,
  });

  const baselineCachedMs =
    params.cachedTimestampMsOverride !== undefined
      ? params.cachedTimestampMsOverride
      : prev.cachedTimestampMs;

  const isRecoveryTransition =
    transition === 'BOOT_CACHE_TO_LIVE' || transition === 'OFFLINE_TO_LIVE';

  const computedDeltaMs =
    isRecoveryTransition && baselineCachedMs !== null && Number.isFinite(baselineCachedMs)
      ? Math.abs(Math.round(liveTsMs - baselineCachedMs))
      : prev.cacheToLiveDeltaMs;

  const recoveryElapsedMs =
    typeof params.offlineStartedAtMs === 'number' && Number.isFinite(params.offlineStartedAtMs)
      ? Math.max(0, Math.round(params.nowMs - params.offlineStartedAtMs))
      : prev.recoveryElapsedMs;

  const cleanReconcileDurationMs = Math.max(
    0,
    Number(params.reconcileDurationMs.toFixed(2)),
  );
  const liveAgeMs = Math.max(0, Math.round(params.nowMs - liveTsMs));

  let grade: DataFreshnessGrade;
  if (liveAgeMs > 15_000) {
    grade = 'STALE_RECOVERY';
  } else if (isRecoveryTransition && computedDeltaMs !== null) {
    grade = 'WARM_CACHE_RECOVERED';
  } else {
    grade = 'REALTIME_SYNCED';
  }

  const nextCount = prev.reconcileCount + 1;
  const shouldAppendSample =
    isRecoveryTransition || prev.history.length === 0 || nextCount % 5 === 0;
  const nextHistory: DataFreshnessSample[] = shouldAppendSample
    ? [
        {
          id: nextCount,
          transition,
          cachedTimestampMs: baselineCachedMs,
          liveTimestampMs: liveTsMs,
          cacheToLiveDeltaMs: computedDeltaMs,
          reconcileDurationMs: cleanReconcileDurationMs,
          recordedAtMs: params.nowMs,
        },
        ...prev.history,
      ].slice(0, 12)
    : prev.history;

  return {
    cachedTimestampMs: baselineCachedMs,
    liveTimestampMs: liveTsMs,
    cacheToLiveDeltaMs: computedDeltaMs,
    recoveryElapsedMs,
    reconcileDurationMs: cleanReconcileDurationMs,
    liveAgeMs,
    grade,
    reconcileCount: nextCount,
    lastTransition: transition,
    history: nextHistory,
  };
}

export function formatFreshnessDuration(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '--';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const totalWholeSec = Math.floor(totalSec);
  if (totalWholeSec < 3600) {
    const mins = Math.floor(totalWholeSec / 60);
    const secs = totalWholeSec % 60;
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  const hours = Math.floor(totalWholeSec / 3600);
  const mins = Math.floor((totalWholeSec % 3600) / 60);
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export interface AutoCycleCountdownState {
  visible: boolean;
  status: 'RUNNING_NOW' | 'QUEUED' | 'DUE' | 'PAUSED';
  remainingMs: number;
  remainingSeconds: number;
  totalIntervalMs: number;
  progressPct: number;
  formatted: string;
}

export function computeAutoCycleCountdown(
  status: AutoExecutionEngineStatus | null | undefined,
  tradingMode: TradingMode,
  nowMs: number,
): AutoCycleCountdownState {
  const intervalSeconds = status?.config?.scanIntervalSeconds ?? 30;
  const totalIntervalMs = Math.max(5_000, intervalSeconds * 1000);

  if (!status || !status.engineRunning || tradingMode === 'EMERGENCY_STOP') {
    return {
      visible: false,
      status: 'PAUSED',
      remainingMs: 0,
      remainingSeconds: 0,
      totalIntervalMs,
      progressPct: 0,
      formatted: '--',
    };
  }

  if (status.cycleInProgress) {
    return {
      visible: true,
      status: 'RUNNING_NOW',
      remainingMs: 0,
      remainingSeconds: 0,
      totalIntervalMs,
      progressPct: 100,
      formatted: 'LIVE',
    };
  }

  const parsedNextMs = status.nextCycleAtUtc ? Date.parse(status.nextCycleAtUtc) : NaN;
  const parsedLastMs = status.lastCycleAtUtc ? Date.parse(status.lastCycleAtUtc) : NaN;
  const targetMs = Number.isFinite(parsedNextMs)
    ? parsedNextMs
    : Number.isFinite(parsedLastMs)
      ? parsedLastMs + totalIntervalMs
      : nowMs + totalIntervalMs;

  const remainingMs = Math.max(0, targetMs - nowMs);
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const clampedRemaining = Math.min(remainingMs, totalIntervalMs);
  const progressPct = Math.min(
    100,
    Math.max(0, Math.round(((totalIntervalMs - clampedRemaining) / totalIntervalMs) * 100)),
  );

  if (remainingMs <= 0) {
    return {
      visible: true,
      status: 'DUE',
      remainingMs: 0,
      remainingSeconds: 0,
      totalIntervalMs,
      progressPct: 100,
      formatted: '00:00',
    };
  }

  const mins = Math.floor(remainingSeconds / 60);
  const secs = remainingSeconds % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return {
    visible: true,
    status: 'QUEUED',
    remainingMs,
    remainingSeconds,
    totalIntervalMs,
    progressPct,
    formatted,
  };
}


