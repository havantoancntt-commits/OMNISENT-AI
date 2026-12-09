import crypto from 'node:crypto';
import {
  appendAuditLog,
  claimNextDueCloudQueueItems,
  enqueueCloudQueueItem,
  getAgents,
  getOpenPositions,
  getPortfolioSummary,
  getRecentIdempotencyKeys,
  getRiskConfig,
  getTradingMode,
  getTodayUsageMetric,
  incrementUsageMetric,
  insertCloudResult,
  insertExecutionLog,
  insertSystemEvent,
  listActiveWebPushSubscriptions,
  listCloudResults,
  listCloudTasks,
  listExecutionLogs,
  listSystemEvents,
  pruneExpiredCloudRecords,
  saveSignal,
  seedDefaultCloudTasksIfEmpty,
  updateCloudQueueItemState,
  upsertCloudTask,
  getCloudQueueSummary,
} from './db.ts';
import {
  acquireDistributedLock,
  inspectCloudInfraReadiness,
  releaseDistributedLock,
} from './dbAdapter.ts';
import { marketFeed } from './marketFeed.ts';
import { whaleTransferCollector } from './whaleTransferCollector.ts';
import { dispatchNotificationEvent, notifyHighEvSignalAsync, notifyWhaleAlertsAsync } from './notificationHub.ts';
import { getOrCreateVapidKeys } from './webPushCrypto.ts';
import { redactSecrets } from './security.ts';
import {
  buildTaskDedupeKey,
  computeNextRunIso,
  DEFAULT_FREE_TIER_LIMITS,
  evaluateFreeTierBudget,
  resolveNextQueueStateOnFailure,
  selectDueScheduledTasks,
} from '../src/engine/cloudTaskEngine.ts';
import { preScreenMarketDirectory, computeMarketBreadth } from '../src/engine/marketScreener.ts';
import { runMultiAgentDecisionPipeline } from '../src/engine/multiAgentPipeline.ts';
import { inferContractFilter } from '../src/engine/precision.ts';
import type {
  AlwaysOnCloudStatusResponse,
  CloudAiResultRecord,
  CloudAiTaskDefinition,
  CloudAiTaskQueueItem,
  CloudTaskType,
  MarketTicker,
} from '../src/engine/types.ts';

interface CloudRuntimeHooks {
  reconcilePortfolio?: () => void;
  onStateChanged?: (reason: string) => void;
}

const hooks: CloudRuntimeHooks = {};
let lastCronRunUtc: string | null = null;
let cloudCycleRunning = false;

export function registerCloudRuntimeHooks(nextHooks: CloudRuntimeHooks): void {
  if (nextHooks.reconcilePortfolio) hooks.reconcilePortfolio = nextHooks.reconcilePortfolio;
  if (nextHooks.onStateChanged) hooks.onStateChanged = nextHooks.onStateChanged;
}

function getQuotaLimits(): { aiDailyLimit: number; pushDailyLimit: number; maxPerRun: number } {
  const aiDailyLimit = Number(process.env.AI_MAX_CALLS_PER_DAY || DEFAULT_FREE_TIER_LIMITS.aiCallsDailyLimit);
  const pushDailyLimit = Number(process.env.PUSH_MAX_PER_DAY || DEFAULT_FREE_TIER_LIMITS.pushDailyLimit);
  const maxPerRun = Number(process.env.CLOUD_CRON_MAX_TASKS_PER_RUN || DEFAULT_FREE_TIER_LIMITS.maxTasksPerCronRun);
  return {
    aiDailyLimit: Number.isFinite(aiDailyLimit) && aiDailyLimit >= 10 ? aiDailyLimit : DEFAULT_FREE_TIER_LIMITS.aiCallsDailyLimit,
    pushDailyLimit: Number.isFinite(pushDailyLimit) && pushDailyLimit >= 10 ? pushDailyLimit : DEFAULT_FREE_TIER_LIMITS.pushDailyLimit,
    maxPerRun: Number.isFinite(maxPerRun) && maxPerRun >= 1 ? Math.min(12, maxPerRun) : DEFAULT_FREE_TIER_LIMITS.maxTasksPerCronRun,
  };
}

export function enqueueCloudTaskRun(
  task: CloudAiTaskDefinition,
  options?: { dedupeWindowSec?: number; payloadOverrideJson?: string },
): { enqueued: boolean; item: CloudAiTaskQueueItem } {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const dedupeKey = buildTaskDedupeKey(
    task.id,
    task.taskType,
    nowMs,
    options?.dedupeWindowSec ?? Math.min(300, Math.max(30, task.intervalSec)),
  );
  const item: CloudAiTaskQueueItem = {
    id: `Q-${nowMs}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    taskId: task.id,
    taskType: task.taskType,
    idempotencyKey: dedupeKey,
    status: 'PENDING',
    priority: task.priority,
    payloadJson: options?.payloadOverrideJson ?? task.payloadJson ?? '{}',
    retryCount: 0,
    maxRetries: 3,
    nextRetryAtUtc: nowIso,
    lockedBy: null,
    lockExpiresAtUtc: null,
    createdAtUtc: nowIso,
    startedAtUtc: null,
    completedAtUtc: null,
    lastError: null,
  };
  return enqueueCloudQueueItem(item);
}

async function executeSingleCloudTask(
  item: CloudAiTaskQueueItem,
  taskDef: CloudAiTaskDefinition | undefined,
): Promise<{
  verdict: string;
  confidenceScore: number | null;
  summaryText: string;
  payload: Record<string, unknown>;
  apiCallsUsed: number;
  emitEvent?: {
    eventType: string;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    title: string;
    details: string;
    dedupeKey: string;
  };
}> {
  const symbol = taskDef?.symbol || 'BTC/USDT';
  const exchange = taskDef?.exchange || 'Binance';
  const marketType = taskDef?.marketType || 'PERPETUAL';

  if (item.taskType === 'WHALE_ONCHAIN_POLL') {
    const snap = await whaleTransferCollector.pollOnce();
    const criticalAlerts = snap.alerts.filter((a) => a.severity === 'CRITICAL' || a.severity === 'HIGH');
    if (criticalAlerts.length > 0) {
      notifyWhaleAlertsAsync(criticalAlerts.slice(0, 2));
    }
    return {
      verdict: criticalAlerts.length > 0 ? 'WHALE_SURGE_DETECTED' : 'NOMINAL',
      confidenceScore: criticalAlerts.length > 0 ? 85 : 65,
      summaryText: `Quét on-chain BTC/ETH hoàn tất: ${snap.transfers.length} giao dịch lớn, ${criticalAlerts.length} cảnh báo ưu tiên (Net pressure: $${Math.round(snap.summary.netSmartPressureUsd).toLocaleString('en-US')}).`,
      payload: {
        transfersCount: snap.transfers.length,
        alertsCount: snap.alerts.length,
        netSmartPressureUsd: snap.summary.netSmartPressureUsd,
        btcChain: snap.chainStatus.btc,
        ethChain: snap.chainStatus.eth,
      },
      apiCallsUsed: 2,
      ...(criticalAlerts[0]
        ? {
            emitEvent: {
              eventType: 'CLOUD_WHALE_ALERT',
              severity: criticalAlerts[0].severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
              title: `Cloud On-Chain Alert: ${criticalAlerts[0].asset} ($${Math.round(criticalAlerts[0].amountUsd).toLocaleString('en-US')})`,
              details: criticalAlerts[0].headline,
              dedupeKey: `CEV-WHALE-${criticalAlerts[0].id}`,
            },
          }
        : {}),
    };
  }

  if (item.taskType === 'MARKET_SCAN_DEEP') {
    if (!marketFeed.isLiveFeedActive()) {
      await marketFeed.refreshFeed({ force: true });
    }
    const dir = marketFeed.getMarketDirectory();
    const breadth = computeMarketBreadth(dir);
    const candidates = preScreenMarketDirectory(dir, {
      marketType: 'ALL',
      exchange: 'ALL',
      minVolumeUsd: 2_000_000,
      strategyFocus: 'HIGH_PROFIT_ALPHA',
      assetUniverse: 'CRYPTO',
      limit: 12,
    });
    const top = candidates[0];
    return {
      verdict: top ? `TOP_ALPHA_${top.baseAsset}` : 'SCAN_EMPTY',
      confidenceScore: top ? Math.min(95, Math.max(55, Math.round(top.preScreenScore))) : null,
      summaryText: top
        ? `Quét toàn thị trường ${dir.length} cặp: dẫn đầu ${top.symbol} (${top.exchange} ${top.marketType}) biến động 24h ${top.change24hPct >= 0 ? '+' : ''}${top.change24hPct.toFixed(2)}%, Breadth ${breadth.breadthBullPct.toFixed(0)}% tăng.`
        : `Đã hoàn tất quét ${dir.length} cặp thị trường (chưa có cặp vượt ngưỡng thanh khoản).`,
      payload: {
        directoryCount: dir.length,
        breadthBullPct: breadth.breadthBullPct,
        topCandidates: candidates.slice(0, 5).map((c) => ({
          symbol: c.symbol,
          exchange: c.exchange,
          marketType: c.marketType,
          preScore: c.preScreenScore,
          change24hPct: c.change24hPct,
        })),
      },
      apiCallsUsed: 1,
    };
  }

  if (item.taskType === 'AI_SIGNAL_PIPELINE') {
    if (!marketFeed.isLiveFeedActive()) {
      await marketFeed.refreshFeed({ force: true });
    }
    const targetSym = symbol === 'ALL' ? 'BTC/USDT' : symbol;
    const targetEx = exchange === 'ALL' ? 'Binance' : exchange;
    let ticker: MarketTicker | undefined =
      marketFeed.getTicker(targetSym, marketType, targetEx) ??
      (await marketFeed.activatePair(targetSym, marketType, targetEx)) ??
      undefined;
    if (!ticker) {
      const dir = marketFeed.getMarketDirectory().find((d) => d.symbol === targetSym);
      if (dir) {
        const contract = inferContractFilter(dir.lastPrice, dir.marketType);
        ticker = {
          symbol: dir.symbol,
          baseAsset: dir.baseAsset,
          quoteAsset: dir.quoteAsset,
          exchange: dir.exchange,
          marketType: dir.marketType,
          lastPrice: dir.lastPrice,
          bidPrice: dir.bidPrice,
          askPrice: dir.askPrice,
          change24hPct: dir.change24hPct,
          high24h: dir.high24h ?? dir.lastPrice,
          low24h: dir.low24h ?? dir.lastPrice,
          volume24hUsd: dir.volume24hUsd,
          openInterestUsd: dir.openInterestUsd ?? null,
          fundingRatePct: dir.fundingRatePct ?? null,
          spreadBps: 2,
          volatility24hPct: 2,
          rsi14: null,
          regime: 'UNKNOWN_REGIME',
          liquidityScore: 80,
          dataStatus: 'LIVE_EXCHANGE',
          sourceLabel: `${dir.exchange} Cloud`,
          timestampUtc: Date.now(),
          latencyMs: dir.latencyMs ?? 0,
          tickSize: contract.tickSize,
          lotSize: contract.stepSize,
          minOrderUsd: contract.minNotionalUsd,
          maxLeverage: dir.maxLeverage,
          tradingStatus: 'TRADING',
        };
      }
    }
    if (!ticker) {
      throw new Error(`Không tìm thấy dữ liệu ticker hợp lệ cho ${targetSym}.`);
    }

    const [{ candles }, htfRes, orderBook] = await Promise.all([
      marketFeed.getCandles(ticker.symbol, ticker.marketType, '1h', ticker.exchange),
      marketFeed.getCandles(ticker.symbol, ticker.marketType, '4h', ticker.exchange).catch(() => ({ candles: [] })),
      marketFeed.getOrderBook(ticker.symbol, ticker.marketType, ticker.exchange),
    ]);
    if (candles.length < 30) {
      throw new Error(`Thiếu dữ liệu nến lịch sử 1h cho ${ticker.symbol} (${candles.length} nến).`);
    }

    const portfolio = getPortfolioSummary();
    const signal = runMultiAgentDecisionPipeline({
      ticker,
      candles,
      htfCandles: htfRes.candles,
      orderBook,
      riskConfig: getRiskConfig(),
      riskContext: {
        tradingMode: getTradingMode(),
        accountEquityUsd: portfolio.totalEquityUsd,
        availableBalanceUsd: portfolio.availableBalanceUsd,
        dailyPnlPct: portfolio.dailyPnlPct,
        weeklyPnlPct: portfolio.weeklyPnlPct,
        currentDrawdownPct: portfolio.currentDrawdownPct,
        openPositions: getOpenPositions(),
        recentIdempotencyKeys: getRecentIdempotencyKeys(),
      },
      agents: getAgents(),
      allTickers: marketFeed.getTickers(),
    });
    saveSignal(signal);
    if (signal.state === 'APPROVED' && signal.direction !== 'NO_TRADE') {
      notifyHighEvSignalAsync(signal);
    }
    return {
      verdict: `${signal.direction}_${signal.state}`,
      confidenceScore: signal.confidenceScore,
      summaryText: `Cloud 19-Agent Pipeline ${signal.symbol}: ${signal.direction} (${signal.state}) · Confidence ${signal.confidenceScore}/100 · EV ${(signal.expectedValueR ?? 0).toFixed(2)}R.`,
      payload: {
        signalId: signal.id,
        symbol: signal.symbol,
        direction: signal.direction,
        state: signal.state,
        confidenceScore: signal.confidenceScore,
        expectedValueR: signal.expectedValueR,
        riskReward: signal.riskReward,
      },
      apiCallsUsed: 3,
      ...(signal.state === 'APPROVED' && signal.confidenceScore >= 80
        ? {
            emitEvent: {
              eventType: 'CLOUD_HIGH_EV_SIGNAL',
              severity: 'WARNING',
              title: `Cloud AI Signal: ${signal.symbol} ${signal.direction} (${signal.confidenceScore}/100)`,
              details: `Entry $${signal.entryRange[0]} · SL $${signal.stopLoss} · TP $${signal.takeProfitLevels[0]}`,
              dedupeKey: `CEV-SIG-${signal.symbol}-${signal.direction}-${Math.floor(Date.now() / 1800_000)}`,
            },
          }
        : {}),
    };
  }

  if (item.taskType === 'PORTFOLIO_RECONCILE') {
    if (!marketFeed.isLiveFeedActive()) {
      await marketFeed.refreshFeed({ force: true }).catch(() => null);
    }
    hooks.reconcilePortfolio?.();
    const portfolio = getPortfolioSummary();
    const openPositions = getOpenPositions();
    return {
      verdict: `RECONCILED_${portfolio.mode}`,
      confidenceScore: 100,
      summaryText: `Đối soát danh mục tự động hoàn tất: Equity $${portfolio.totalEquityUsd.toFixed(2)}, ${openPositions.length} vị thế mở, Drawdown ${portfolio.currentDrawdownPct.toFixed(2)}%.`,
      payload: {
        mode: portfolio.mode,
        totalEquityUsd: portfolio.totalEquityUsd,
        openPositionsCount: openPositions.length,
        currentDrawdownPct: portfolio.currentDrawdownPct,
      },
      apiCallsUsed: 0,
    };
  }

  // RETENTION_PRUNE
  const pruned = pruneExpiredCloudRecords(DEFAULT_FREE_TIER_LIMITS.resultRetentionDays);
  return {
    verdict: 'PRUNED_OK',
    confidenceScore: 100,
    summaryText: `Dọn dẹp dữ liệu quá hạn (${DEFAULT_FREE_TIER_LIMITS.resultRetentionDays}d): ${pruned.deletedResults} results, ${pruned.deletedLogs} logs, ${pruned.deletedEvents} events, ${pruned.deletedQueue} queue rows.`,
    payload: pruned,
    apiCallsUsed: 0,
  };
}

export async function runAlwaysOnCloudCycle(
  runnerSource: 'VERCEL_CRON' | 'CLOUDFLARE_CRON' | 'NODE_TIMER' | 'MANUAL_TRIGGER',
  options?: { maxBatch?: number; forceTaskId?: string },
): Promise<{
  ok: boolean;
  lockedOut: boolean;
  runnerId: string;
  enqueuedCount: number;
  processedCount: number;
  succeededCount: number;
  failedCount: number;
  skippedQuotaCount: number;
  durationMs: number;
}> {
  const startedMs = Date.now();
  const runnerId = `${runnerSource}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  seedDefaultCloudTasksIfEmpty();

  if (cloudCycleRunning) {
    insertExecutionLog({
      id: `LOG-${startedMs}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      taskId: options?.forceTaskId ?? null,
      queueId: null,
      runnerId,
      status: 'LOCK_CONTENDED',
      durationMs: 0,
      apiCallsUsed: 0,
      message: `Cloud cycle skipped due to in-process lock (${runnerSource}).`,
      createdAtUtc: new Date(startedMs).toISOString(),
    });
    return {
      ok: true,
      lockedOut: true,
      runnerId,
      enqueuedCount: 0,
      processedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      skippedQuotaCount: 0,
      durationMs: 0,
    };
  }

  const distLock = await acquireDistributedLock('cloud_cron_cycle', runnerId, 28_000);
  if (!distLock.acquired) {
    return {
      ok: true,
      lockedOut: true,
      runnerId,
      enqueuedCount: 0,
      processedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      skippedQuotaCount: 0,
      durationMs: Date.now() - startedMs,
    };
  }

  cloudCycleRunning = true;
  let enqueuedCount = 0;
  let processedCount = 0;
  let succeededCount = 0;
  let failedCount = 0;
  let skippedQuotaCount = 0;

  try {
    const nowMs = Date.now();
    const tasks = listCloudTasks();
    const taskById = new Map(tasks.map((t) => [t.id, t]));

    if (options?.forceTaskId) {
      const forced = taskById.get(options.forceTaskId);
      if (forced) {
        const res = enqueueCloudTaskRun(forced, { dedupeWindowSec: 15 });
        if (res.enqueued) enqueuedCount += 1;
      }
    } else {
      const dueTasks = selectDueScheduledTasks(tasks, nowMs);
      for (const t of dueTasks) {
        const res = enqueueCloudTaskRun(t);
        if (res.enqueued) enqueuedCount += 1;
      }
    }

    const limits = getQuotaLimits();
    const maxBatch = Math.max(1, Math.min(8, options?.maxBatch ?? limits.maxPerRun));
    const claimed = claimNextDueCloudQueueItems(runnerId, maxBatch, DEFAULT_FREE_TIER_LIMITS.defaultLockLeaseMs);

    for (const item of claimed) {
      processedCount += 1;
      const itemStartMs = Date.now();
      const taskDef = taskById.get(item.taskId);
      const budget = evaluateFreeTierBudget({
        usage: getTodayUsageMetric(),
        aiCallsDailyLimit: limits.aiDailyLimit,
        pushDailyLimit: limits.pushDailyLimit,
      });

      const requiresApiBudget = item.taskType === 'AI_SIGNAL_PIPELINE' || item.taskType === 'MARKET_SCAN_DEEP';
      if (requiresApiBudget && budget.quotaPressurePct >= 100) {
        skippedQuotaCount += 1;
        updateCloudQueueItemState({
          ...item,
          status: 'RETRY',
          lockedBy: null,
          lockExpiresAtUtc: null,
          nextRetryAtUtc: new Date(Date.now() + 15 * 60_000).toISOString(),
          lastError: 'Deferred by Free-First daily AI budget ceiling.',
        });
        insertExecutionLog({
          id: `LOG-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
          taskId: item.taskId,
          queueId: item.id,
          runnerId,
          status: 'SKIPPED_QUOTA',
          durationMs: Date.now() - itemStartMs,
          apiCallsUsed: 0,
          message: `Skipped ${item.taskType}: daily AI quota ceiling (${budget.aiCallsUsed}/${budget.aiCallsDailyLimit}) reached.`,
          createdAtUtc: new Date().toISOString(),
        });
        continue;
      }

      try {
        const outcome = await executeSingleCloudTask(item, taskDef);
        const completedIso = new Date().toISOString();
        const expiresIso = new Date(Date.now() + DEFAULT_FREE_TIER_LIMITS.resultRetentionDays * 86_400_000).toISOString();

        const resultRec: CloudAiResultRecord = {
          id: `RES-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
          taskId: item.taskId,
          queueId: item.id,
          taskType: item.taskType,
          symbol: taskDef?.symbol ?? 'BTC/USDT',
          verdict: outcome.verdict,
          confidenceScore: outcome.confidenceScore,
          summaryText: outcome.summaryText,
          payloadJson: JSON.stringify(outcome.payload),
          expiresAtUtc: expiresIso,
          createdAtUtc: completedIso,
        };
        insertCloudResult(resultRec);

        if (outcome.emitEvent) {
          insertSystemEvent({
            id: `EV-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
            eventType: outcome.emitEvent.eventType,
            severity: outcome.emitEvent.severity,
            source: runnerSource,
            title: outcome.emitEvent.title,
            details: outcome.emitEvent.details,
            payloadJson: JSON.stringify(outcome.payload),
            dedupeKey: outcome.emitEvent.dedupeKey,
            createdAtUtc: completedIso,
          });
        }

        updateCloudQueueItemState({
          ...item,
          status: 'COMPLETED',
          lockedBy: null,
          lockExpiresAtUtc: null,
          completedAtUtc: completedIso,
          lastError: null,
        });

        if (taskDef) {
          upsertCloudTask({
            ...taskDef,
            lastRunAtUtc: completedIso,
            lastStatus: 'SUCCESS',
            nextRunAtUtc: computeNextRunIso(Date.now(), taskDef.intervalSec),
            updatedAtUtc: completedIso,
          });
        }

        incrementUsageMetric({
          aiCalls: item.taskType === 'AI_SIGNAL_PIPELINE' ? 1 : 0,
          exchangeProbes: outcome.apiCallsUsed,
          dbWrites: 3,
        });

        insertExecutionLog({
          id: `LOG-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
          taskId: item.taskId,
          queueId: item.id,
          runnerId,
          status: 'SUCCESS',
          durationMs: Date.now() - itemStartMs,
          apiCallsUsed: outcome.apiCallsUsed,
          message: outcome.summaryText.slice(0, 220),
          createdAtUtc: completedIso,
        });

        succeededCount += 1;
      } catch (err) {
        failedCount += 1;
        const nowFailMs = Date.now();
        const failIso = new Date(nowFailMs).toISOString();
        const errMsg = redactSecrets(err instanceof Error ? err.message : 'Cloud task failed').slice(0, 220);
        const nextRetry = resolveNextQueueStateOnFailure({
          retryCount: item.retryCount,
          maxRetries: item.maxRetries,
          nowMs: nowFailMs,
        });

        updateCloudQueueItemState({
          ...item,
          status: nextRetry.status,
          retryCount: nextRetry.nextRetryCount,
          nextRetryAtUtc: nextRetry.nextRetryAtUtc,
          lockedBy: null,
          lockExpiresAtUtc: null,
          completedAtUtc: nextRetry.status === 'DEAD_LETTER' ? failIso : null,
          lastError: errMsg,
        });

        if (taskDef) {
          upsertCloudTask({
            ...taskDef,
            lastRunAtUtc: failIso,
            lastStatus: nextRetry.status === 'DEAD_LETTER' ? 'DEAD_LETTER' : 'RETRY',
            nextRunAtUtc: computeNextRunIso(nowFailMs, taskDef.intervalSec),
            updatedAtUtc: failIso,
          });
        }

        insertExecutionLog({
          id: `LOG-${nowFailMs}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
          taskId: item.taskId,
          queueId: item.id,
          runnerId,
          status: 'FAILED',
          durationMs: nowFailMs - itemStartMs,
          apiCallsUsed: 0,
          message: `${item.taskType} -> ${nextRetry.status}: ${errMsg}`,
          createdAtUtc: failIso,
        });

        if (nextRetry.status === 'DEAD_LETTER') {
          insertSystemEvent({
            id: `EV-${nowFailMs}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
            eventType: 'CLOUD_TASK_DEAD_LETTER',
            severity: 'CRITICAL',
            source: runnerSource,
            title: `Tác vụ nền ${item.taskType} chuyển vào Dead-Letter Queue`,
            details: errMsg,
            payloadJson: JSON.stringify({ queueId: item.id, taskId: item.taskId }),
            dedupeKey: `CEV-DLQ-${item.id}`,
            createdAtUtc: failIso,
          });
          void dispatchNotificationEvent({
            eventType: 'EMERGENCY_RISK',
            priority: 'HIGH',
            dedupeKey: `DLQ-${item.taskId}`,
            title: `OMNISENT Cloud Warning: ${item.taskType} Dead-Letter`,
            body: errMsg,
          });
        }
      }
    }

    lastCronRunUtc = new Date().toISOString();
    if (succeededCount > 0 || failedCount > 0 || enqueuedCount > 0) {
      appendAuditLog({
        category: 'SYSTEM',
        severity: failedCount > 0 ? 'WARNING' : 'INFO',
        actor: runnerSource,
        action: 'CLOUD_CRON_CYCLE',
        details: `Cloud cycle (${runnerId}): enqueued=${enqueuedCount}, processed=${processedCount}, ok=${succeededCount}, failed=${failedCount}, skippedQuota=${skippedQuotaCount}.`,
      });
      hooks.onStateChanged?.('CLOUD_CRON_CYCLE');
    }

    return {
      ok: true,
      lockedOut: false,
      runnerId,
      enqueuedCount,
      processedCount,
      succeededCount,
      failedCount,
      skippedQuotaCount,
      durationMs: Date.now() - startedMs,
    };
  } finally {
    cloudCycleRunning = false;
    await releaseDistributedLock('cloud_cron_cycle', runnerId).catch(() => null);
  }
}

export function getAlwaysOnCloudStatus(): AlwaysOnCloudStatusResponse {
  seedDefaultCloudTasksIfEmpty();
  const isVercelRuntime = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  const limits = getQuotaLimits();
  const usage = getTodayUsageMetric();
  const quota = evaluateFreeTierBudget({
    usage,
    aiCallsDailyLimit: limits.aiDailyLimit,
    pushDailyLimit: limits.pushDailyLimit,
  });
  const vapid = getOrCreateVapidKeys();
  const activeSubs = listActiveWebPushSubscriptions(200);
  const tasks = listCloudTasks();
  const queueSummary = getCloudQueueSummary();
  const recentResults = listCloudResults(12);
  const recentEvents = listSystemEvents(15);
  const recentLogs = listExecutionLogs(15);

  const infra = inspectCloudInfraReadiness();
  const runtimeMode: AlwaysOnCloudStatusResponse['runtimeMode'] = isVercelRuntime
    ? infra.zeroVpsReadiness === 'READY'
      ? 'SERVERLESS_READY'
      : 'SERVERLESS_BLOCKED'
    : 'PERSISTENT_NODE_LOOP';

  return {
    runtimeMode,
    isVercelRuntime,
    cronSecretConfigured: Boolean(process.env.CRON_SECRET?.trim()),
    vapidConfigured: Boolean(vapid.publicKey),
    vapidSource: vapid.source,
    pushSubscriptionsActive: activeSubs.length,
    zeroVpsReadiness: infra.zeroVpsReadiness,
    cloudBindings: infra.cloudBindings,
    zeroVpsBlockers: infra.zeroVpsBlockers,
    tasks,
    queueSummary,
    recentResults,
    recentEvents,
    recentLogs,
    quota,
    lastCronRunUtc: lastCronRunUtc ?? recentLogs[0]?.createdAtUtc ?? null,
    serverUtc: new Date().toISOString(),
  };
}
