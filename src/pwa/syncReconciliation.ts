import {
  mergeTickerFeedSnapshots,
  repricePortfolioAndPositions,
} from './directPriceSync.ts';
import type {
  MarketTicker,
  PortfolioSummary,
  Position,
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

