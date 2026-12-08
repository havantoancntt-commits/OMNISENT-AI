import type {
  CloudAiTaskDefinition,
  CloudAiTaskQueueItem,
  CloudQueueStatus,
  CloudTaskType,
  CloudUsageMetricRecord,
  FreeTierQuotaStatus,
} from './types.ts';

export const DEFAULT_FREE_TIER_LIMITS = {
  aiCallsDailyLimit: 240,
  pushDailyLimit: 400,
  maxTasksPerCronRun: 4,
  defaultLockLeaseMs: 25_000,
  baseRetryBackoffMs: 15_000,
  maxRetryBackoffMs: 15 * 60_000,
  resultRetentionDays: 7,
  logRetentionDays: 7,
} as const;

const VALID_TASK_TYPES = new Set<CloudTaskType>([
  'MARKET_SCAN_DEEP',
  'WHALE_ONCHAIN_POLL',
  'AI_SIGNAL_PIPELINE',
  'PORTFOLIO_RECONCILE',
  'RETENTION_PRUNE',
]);

export function isValidCloudTaskType(val: string): val is CloudTaskType {
  return VALID_TASK_TYPES.has(val as CloudTaskType);
}

/**
 * Deterministic deduplication key bucketed by time window so overlapping
 * Vercel Cron + Cloudflare Cron + manual client pings never enqueue duplicate runs.
 */
export function buildTaskDedupeKey(
  taskId: string,
  taskType: CloudTaskType,
  nowMs: number,
  windowSec = 60,
): string {
  const safeWindowSec = Math.max(15, Math.min(86_400, Math.trunc(windowSec)));
  const bucket = Math.floor(nowMs / (safeWindowSec * 1000));
  return `${taskType}:${taskId}:${bucket}`;
}

export function computeNextRunIso(nowMs: number, intervalSec: number): string {
  const safeInterval = Math.max(30, Math.min(86_400, Math.trunc(intervalSec)));
  return new Date(nowMs + safeInterval * 1000).toISOString();
}

export function computeRetryBackoffMs(
  retryCount: number,
  baseMs: number = DEFAULT_FREE_TIER_LIMITS.baseRetryBackoffMs,
  maxMs: number = DEFAULT_FREE_TIER_LIMITS.maxRetryBackoffMs,
): number {
  const exp = Math.min(8, Math.max(0, Math.trunc(retryCount)));
  return Math.min(maxMs, Math.max(1000, baseMs * Math.pow(2, exp)));
}

export function resolveNextQueueStateOnFailure(params: {
  retryCount: number;
  maxRetries: number;
  nowMs: number;
}): {
  status: Extract<CloudQueueStatus, 'RETRY' | 'DEAD_LETTER'>;
  nextRetryCount: number;
  nextRetryAtUtc: string;
} {
  const nextRetryCount = params.retryCount + 1;
  if (nextRetryCount > params.maxRetries) {
    return {
      status: 'DEAD_LETTER',
      nextRetryCount,
      nextRetryAtUtc: new Date(params.nowMs).toISOString(),
    };
  }
  const backoffMs = computeRetryBackoffMs(nextRetryCount - 1);
  return {
    status: 'RETRY',
    nextRetryCount,
    nextRetryAtUtc: new Date(params.nowMs + backoffMs).toISOString(),
  };
}

export function isQueueItemDue(
  item: Pick<CloudAiTaskQueueItem, 'status' | 'nextRetryAtUtc' | 'lockExpiresAtUtc'>,
  nowMs: number,
): boolean {
  if (item.status === 'PENDING' || item.status === 'RETRY') {
    const retryMs = Date.parse(item.nextRetryAtUtc);
    return !Number.isFinite(retryMs) || retryMs <= nowMs;
  }
  if (item.status === 'RUNNING') {
    const lockExpMs = item.lockExpiresAtUtc ? Date.parse(item.lockExpiresAtUtc) : NaN;
    return Number.isFinite(lockExpMs) && lockExpMs <= nowMs;
  }
  return false;
}

export function selectDueScheduledTasks(
  tasks: readonly CloudAiTaskDefinition[],
  nowMs: number,
): CloudAiTaskDefinition[] {
  return tasks
    .filter((task) => {
      if (!task.enabled) return false;
      const nextMs = Date.parse(task.nextRunAtUtc);
      return !Number.isFinite(nextMs) || nextMs <= nowMs;
    })
    .sort((a, b) => a.priority - b.priority);
}

export function evaluateFreeTierBudget(params: {
  usage: CloudUsageMetricRecord | null;
  aiCallsDailyLimit?: number;
  pushDailyLimit?: number;
  metricDate?: string;
}): FreeTierQuotaStatus {
  const metricDate = params.metricDate ?? params.usage?.metricDate ?? new Date().toISOString().slice(0, 10);
  const aiLimit = Math.max(10, params.aiCallsDailyLimit ?? DEFAULT_FREE_TIER_LIMITS.aiCallsDailyLimit);
  const pushLimit = Math.max(10, params.pushDailyLimit ?? DEFAULT_FREE_TIER_LIMITS.pushDailyLimit);
  const aiUsed = Math.max(0, params.usage?.aiCallsCount ?? 0);
  const pushUsed = Math.max(0, params.usage?.pushSentCount ?? 0);
  const probesUsed = Math.max(0, params.usage?.exchangeProbesCount ?? 0);
  const dbWritesUsed = Math.max(0, params.usage?.dbWritesCount ?? 0);

  const aiPct = (aiUsed / aiLimit) * 100;
  const pushPct = (pushUsed / pushLimit) * 100;
  const quotaPressurePct = Math.min(100, Math.max(0, Math.round(Math.max(aiPct, pushPct))));
  const throttleLowPriority = quotaPressurePct >= 85;

  return {
    metricDate,
    aiCallsUsed: aiUsed,
    aiCallsDailyLimit: aiLimit,
    pushSentUsed: pushUsed,
    pushDailyLimit: pushLimit,
    exchangeProbesUsed: probesUsed,
    dbWritesUsed,
    quotaPressurePct,
    throttleLowPriority,
    tierNote:
      quotaPressurePct >= 100
        ? 'Free-First daily ceiling reached — non-critical AI/push tasks deferred cleanly.'
        : throttleLowPriority
          ? 'Approaching daily Free-First ceiling (>=85%) — prioritizing critical risk/alert tasks.'
          : 'Operating strictly inside Free-First Serverless quota envelope.',
  };
}

export function validateWebPushSubscriptionInput(raw: unknown): {
  valid: boolean;
  endpoint?: string;
  p256dh?: string;
  authSecret?: string;
  error?: string;
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Missing subscription payload.' };
  }
  const obj = raw as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  const p256dh = typeof obj.keys?.p256dh === 'string' ? obj.keys.p256dh.trim() : '';
  const authSecret = typeof obj.keys?.auth === 'string' ? obj.keys.auth.trim() : '';

  if (!endpoint) {
    return { valid: false, error: 'Missing push endpoint URL.' };
  }
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return { valid: false, error: 'Push endpoint must use HTTPS.' };
    }
    // Block RFC1918 / link-local SSRF targets unless explicit local loopback test
    if (
      /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(parsed.hostname)
    ) {
      return { valid: false, error: 'Private network push endpoints are rejected.' };
    }
  } catch {
    return { valid: false, error: 'Invalid push endpoint URL.' };
  }

  if (p256dh.length < 32 || authSecret.length < 16) {
    return { valid: false, error: 'Invalid Web Push encryption keys (p256dh/auth).' };
  }

  return { valid: true, endpoint, p256dh, authSecret };
}
