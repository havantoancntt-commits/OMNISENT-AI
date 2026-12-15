import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';
import {
  acquireAutoJobLock,
  activateEmergencyStopState,
  appendAgentLog,
  appendAuditLog,
  appendOrderStateEvent,
  applyPortfolioPeriodBaselines,
  checkpointDatabase,
  closePositionAtomically,
  completeAutoJob,
  countRegimeMemories,
  db,
  deactivateWebPushSubscription,
  deletePosition,
  disconnectExchange,
  expireStaleAutoProposals,
  failAutoJob,
  getActiveAuthSessionCount,
  getAgentLogs,
  getAgents,
  getAppStateJson,
  getAuditLogs,
  getAutoExecutionConfig,
  getAutoExecutionRuntimeState,
  getAutoProposals,
  getClosedTradeOutcomes,
  getDatabaseDiagnostics,
  getEmergencyStopState,
  getExchanges,
  getExchangeEncryptedCredentials,
  getLatestPnlSnapshot,
  getLedgerEpoch,
  getOpenPositions,
  getOrderByIdempotencyKeys,
  getOrders,
  getOrderStateEvents,
  getPnlHistory,
  getPortfolioSummary,
  getRecentIdempotencyKeys,
  getRegimeMemories,
  getRegimeMemoriesWithVectors,
  getRiskConfig,
  getSignals,
  getStateRevision,
  getTradingMode,
  getUserSettings,
  hasClaimedAuthCredential,
  hydrateDatabaseFromPostgres,
  bumpStateRevision,
  initDatabase,
  insertOrder,
  listActiveWebPushSubscriptions,
  listAuthCredentials,
  listCloudTasks,
  lookupHttpIdempotency,
  openPositionAtomically,
  pruneExpiredHttpIdempotencyKeys,
  recordPnlSnapshot,
  releaseRejectedIdempotencyKey,
  resetTradingSession,
  rotateExchangeVaultCredentials,
  saveAuthCredential,
  saveAutoExecutionConfig,
  saveAutoExecutionRuntimeState,
  saveExchangeCredentials,
  saveHttpIdempotency,
  savePortfolioSummary,
  saveRiskConfig,
  saveSignal,
  saveUserSettings,
  seedDefaultCloudTasksIfEmpty,
  setAppStateJson,
  setTradingMode,
  unlockEmergencyStopState,
  updateAgent,
  updateAuthCredentialPasswordHash,
  updateExchangeVerificationStatus,
  upsertAutoProposal,
  upsertCloudTask,
  upsertPosition,
  upsertRegimeMemory,
  upsertWebPushSubscription,
  verifyAuditLogChainIntegrity,
} from './server/db.ts';
import {
  decryptSecretPayload,
  encryptSecretPayload,
  isPersistentVaultKeyConfigured,
  isStrictProductionRuntime,
  maskApiKey,
} from './server/cryptoVault.ts';
import { verifyExchangeCredentials } from './server/exchangeAuth.ts';
import {
  isValidMarketInterval,
  marketFeed,
} from './server/marketFeed.ts';
import { whaleTransferCollector } from './server/whaleTransferCollector.ts';
import {
  embedSetupSignatureWithGemini,
  generateMarketBriefingAudio,
  openLiveQuantVoiceSession,
  streamQuantCopilot,
  synthesizeWithGemini,
  type CopilotToolExecutor,
} from './server/geminiService.ts';
import {
  buildMarketSetupSignature,
  rankSimilarMemoryRecords,
  summarizeAnalogEdge,
} from './src/engine/vectorMemory.ts';
import {
  apiCorsMiddleware,
  checkAuthLockoutDistributed,
  clearAllInMemorySessions,
  clearAuthFailuresDistributed,
  createRateLimiter,
  extractBearerOrAdminToken,
  getConfiguredEnvTokens,
  globalErrorMiddleware,
  hashPasswordScrypt,
  isAuthEnforced,
  issueInMemorySessionToken,
  logStructuredEvent,
  recordAuthFailureDistributed,
  redactSecrets,
  requestContextMiddleware,
  requireRole,
  resolveAuthFromHeaders,
  resolveRateLimitStore,
  revokeInMemorySessionToken,
  securityHeadersMiddleware,
  timingSafeTokenEqual,
  validateSecurityStartupConfig,
  verifyPasswordScrypt,
  verifySuppliedTokenDistributed,
  type AuthContext,
  type AuthenticatedRequest,
} from './server/security.ts';
import {
  acquireDistributedLock,
  applyPostgresMigrations,
  getDistributedJsonState,
  getPostgresPool,
  lookupDistributedIdempotency,
  putDistributedJsonState,
  releaseDistributedLock,
  saveDistributedIdempotency,
  verifyPostgresConnection,
  verifyRedisConnection,
} from './server/dbAdapter.ts';
import {
  ensureColdStartHydratedOnce,
  flushPgSyncQueue,
  getPgSyncDiagnostics,
  isPostgresReplicationEnabled,
  pushSqliteSnapshotToPostgres,
} from './server/pgRepository.ts';
import {
  armLiveExecutionGate,
  disarmLiveExecutionGate,
  getLiveExecutionArmStatus,
  isLiveExecutionEnabled,
  LiveExchangeExecutionAdapter,
  PaperSimulatedExecutionAdapter,
  reconcileExecutionState,
  registerLiveArmStateStore,
  setInMemoryLiveArmStateFromExternal,
  type InternalLiveArmState,
} from './server/executionAdapter.ts';
import {
  dispatchNotificationEvent,
  getNotificationChannelConfigSummary,
  getNotificationDeliveryReceipts,
  notifyEmergencyRiskAsync,
  notifyHighEvSignalAsync,
  notifyOrderEventAsync,
  notifyWhaleAlertsAsync,
  rotateNotificationSecretsInVault,
  updateNotificationChannelConfig,
} from './server/notificationHub.ts';
import { getVapidKeyState } from './server/webPushCrypto.ts';
import {
  getAlwaysOnCloudStatus,
  registerCloudRuntimeHooks,
  runAlwaysOnCloudCycle,
} from './server/cloudEngine.ts';
import { validateWebPushSubscriptionInput } from './src/engine/cloudTaskEngine.ts';
import { computeLiveCalibrationProfile } from './src/engine/liveCalibration.ts';
import { computeAllIndicators, detectMarketRegime } from './src/engine/indicators.ts';
import { validateTickerIntegrity } from './src/engine/dataIntegrity.ts';
import {
  clampAutoExecutionConfig,
  evaluateAutoExecutionCandidate,
  resolveTradingModeAfterAutoConfig,
  syncAutoConfigWithRiskConfig,
  syncAutoConfigWithTradingMode,
  validateLiveRequotedAutoOrder,
} from './src/engine/autoExecutionEngine.ts';
import {
  computePortfolioCorrelationGuard,
  computeQuantIntelligenceSnapshot,
} from './src/engine/quantIntelligence.ts';
import { computeSmartExecutionRoutePlan } from './src/engine/institutionalAlphaV3.ts';
import { computeQuantAlgorithmsV2Snapshot } from './src/engine/quantAlgorithms.ts';
import { computeLiquidationRadar } from './src/engine/liquidationRadar.ts';
import {
  classifyFeedFreshness,
  computeCrossVenueBasisBps,
  computeFeedHealthMetrics,
  mergeLiveTickIntoCandles,
  validateLiveQuoteTick,
} from './src/engine/priceFeedGuard.ts';
import { transitionOrderState } from './src/engine/orderStateMachine.ts';
import {
  evaluateOrderRisk,
} from './src/engine/riskEngine.ts';
import {
  benchmarkAllStrategies,
  optimizeStrategyWalkForward,
  runBacktest,
  selectEmpiricalWinningBacktest,
} from './src/engine/backtester.ts';
import {
  computeAdaptiveConfluenceLiveSnapshot,
  STRATEGY_CATALOG,
} from './src/engine/adaptiveConfluence.ts';
import { inferContractFilter } from './src/engine/precision.ts';
import {
  buildDeepVerifiedOpportunity,
  computeMarketBreadth,
  preScreenMarketDirectory,
  rankDeepOpportunities,
} from './src/engine/marketScreener.ts';
import { getExchangeSpec } from './src/engine/exchangeCatalog.ts';
import { computeMarketWideCapitalFlow } from './src/engine/whaleCapitalFlow.ts';
import {
  evaluateStrategyHealthFromOutcomes,
  type BacktestStrategyChoiceMeta,
} from './src/engine/strategyPruner.ts';
import { runMultiAgentDecisionPipeline } from './src/engine/multiAgentPipeline.ts';
import {
  evaluateLivePositionLifecycle,
  matchTickerForPosition,
  validatePositionSlTpUpdate,
} from './src/engine/positionMetrics.ts';
import { findMatchingSignal } from './src/engine/pairSelection.ts';
import type { MarketDirectoryEntry } from './src/engine/symbolSearch.ts';
import type {
  AutoExecutionActivityEntry,
  AutoExecutionConfig,
  AutoExecutionEngineStatus,
  AutoExecutionProposal,
  BacktestConfig,
  BacktestStrategyId,
  Candle,
  ClosePositionReceipt,
  DerivativeOiPoint,
  ExchangeEnvironment,
  ExchangeTradePrint,
  FullMarketOpportunity,
  FullMarketScanResponse,
  MarketTicker,
  MarketType,
  OrderBookSnapshot,
  OrderRequest,
  OrderSide,
  PnlHistoryPoint,
  Position,
  RegimeAnalogSummary,
  RiskCheckResult,
  RiskConfig,
  ScannerAssetUniverse,
  ScannerStrategyFocus,
  SmartOpportunityCandidate,
  TradingMode,
  TradingSignal,
  WhaleCapitalFlowSnapshot,
  WhalePositioningRatioPoint,
} from './src/engine/types.ts';

function getLiveStrategyPruningReport() {
  return evaluateStrategyHealthFromOutcomes(getClosedTradeOutcomes(200));
}

function getLiveCalibrationProfile() {
  return computeLiveCalibrationProfile({
    closedOutcomes: getClosedTradeOutcomes(200),
    regimeMemories: getRegimeMemories(250),
    strategyPruningReport: getLiveStrategyPruningReport(),
  });
}

function computeLocalRegimeAnalogSummary(
  symbol: string,
  regime: string,
): RegimeAnalogSummary | undefined {
  const records = getRegimeMemories(120);
  if (!records || records.length === 0) return undefined;
  const matched = records
    .map((rec) => {
      const sameSym = rec.symbol.toUpperCase() === symbol.toUpperCase();
      const sameReg = rec.regime === regime;
      if (!sameSym && !sameReg) return null;
      const similarity = sameSym && sameReg ? 0.85 : sameReg ? 0.72 : 0.62;
      return {
        ...rec,
        similarity,
        similarityPct: Math.round(similarity * 100),
      };
    })
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
    .slice(0, 6);
  if (matched.length === 0) return undefined;
  return summarizeAnalogEdge(matched);
}

dotenv.config();
initDatabase();
seedDefaultCloudTasksIfEmpty();
registerLiveArmStateStore({
  load: () => getAppStateJson<InternalLiveArmState | null>('live_execution_arm_v1', null),
  save: (state) => setAppStateJson('live_execution_arm_v1', state, true),
});

async function hydrateLiveArmStateFromDistributed(): Promise<void> {
  const ext = await getDistributedJsonState<InternalLiveArmState>('live_execution_arm_v1').catch(() => null);
  if (ext && typeof ext.armed === 'boolean') {
    setInMemoryLiveArmStateFromExternal(ext);
  }
}

async function syncLiveArmStateToDistributed(): Promise<void> {
  const local = getAppStateJson<InternalLiveArmState | null>('live_execution_arm_v1', null);
  if (local) {
    await putDistributedJsonState('live_execution_arm_v1', local, 7200).catch(() => false);
  }
}

if (process.env.OMNISENT_SKIP_LISTEN !== '1') {
  const startupSec = validateSecurityStartupConfig();
  for (const w of startupSec.warnings) {
    console.warn(`[SECURITY NOTICE] ${w}`);
  }
}

export const app = express();
export { createRateLimiter };
const paperExecutionAdapter = new PaperSimulatedExecutionAdapter();
const liveExchangeAdapter = new LiveExchangeExecutionAdapter();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(requestContextMiddleware());
app.use(securityHeadersMiddleware());
app.use('/api', apiCorsMiddleware());
app.use(express.json({ limit: '512kb' }));

// Hydrate SQLite from PostgreSQL on serverless cold start BEFORE RBAC auth checks run
app.use('/api', async (req, _res, next) => {
  if (getPostgresPool() && req.path !== '/health' && !req.path.startsWith('/admin/db/')) {
    await ensureColdStartHydratedOnce(db, 2000);
  }
  next();
});

const rateLimitBackend = resolveRateLimitStore();
const aiRateLimiter = createRateLimiter({ maxRequests: 24, windowMs: 60_000, namespace: 'ai', store: rateLimitBackend.store });
const exchangeRateLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000, namespace: 'exchange', store: rateLimitBackend.store });
const executionRateLimiter = createRateLimiter({ maxRequests: 45, windowMs: 60_000, namespace: 'exec', store: rateLimitBackend.store });
const scanBacktestRateLimiter = createRateLimiter({ maxRequests: 36, windowMs: 60_000, namespace: 'scan', store: rateLimitBackend.store });
const authRateLimiter = createRateLimiter({ maxRequests: 15, windowMs: 60_000, namespace: 'auth', store: rateLimitBackend.store });

const requireTrader = requireRole('TRADER', hasClaimedAuthCredential);
const requireRiskOfficer = requireRole('RISK_OFFICER', hasClaimedAuthCredential);
const requireExchangeAdmin = requireRole('EXCHANGE_ADMIN', hasClaimedAuthCredential);
const requireSystemAdmin = requireRole('SYSTEM_ADMIN', hasClaimedAuthCredential);

function stableJsonString(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(stableJsonString).join(',')}]`;
  const rec = val as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJsonString(rec[k])}`).join(',')}}`;
}

const isVercelRuntime = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);

let lastIdemPruneMs = 0;

type IdempotentLocals = {
  __recordIdempotency?: (body: unknown) => void;
};

function httpIdempotencyMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const method = req.method.toUpperCase();
  if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH' && method !== 'DELETE') {
    next();
    return;
  }
  const rawHeader = req.headers['x-idempotency-key'] ?? req.headers['idempotency-key'];
  const clientKey = typeof rawHeader === 'string' ? rawHeader.trim() : '';
  if (!clientKey) {
    next();
    return;
  }

  const fullPath = `${req.baseUrl || ''}${req.path || ''}` || req.originalUrl.split('?')[0] || '/';
  const storageKey = `${method}:${fullPath}:${clientKey.slice(0, 140)}`;
  const requestHash = crypto
    .createHash('sha256')
    .update(`${method}:${fullPath}:${stableJsonString(req.body ?? {})}`, 'utf8')
    .digest('hex');

  void (async () => {
    try {
      if (Date.now() - lastIdemPruneMs > 10 * 60_000) {
        lastIdemPruneMs = Date.now();
        pruneExpiredHttpIdempotencyKeys();
      }

      const existing =
        (await lookupDistributedIdempotency(storageKey).catch(() => null)) ??
        lookupHttpIdempotency(storageKey);

      if (existing) {
        if (existing.requestHash !== requestHash) {
          res.status(409).json({
            ok: false,
            code: 'IDEMPOTENCY_KEY_CONFLICT',
            error: 'X-Idempotency-Key đã được sử dụng cho một payload khác.',
          });
          return;
        }
        res.setHeader('X-Idempotent-Replay', 'true');
        try {
          res.status(existing.statusCode).json(JSON.parse(existing.responseJson));
        } catch {
          res.status(existing.statusCode).send(existing.responseJson);
        }
        return;
      }

      const originalJson = res.json.bind(res);
      let recorded = false;
      const recordResponsePayload = (body: unknown) => {
        if (recorded) return;
        recorded = true;
        const status = res.statusCode || 200;
        if (status >= 200 && status < 500 && status !== 401 && status !== 403 && status !== 429) {
          try {
            const serialized = JSON.stringify(body ?? {});
            const rec = saveHttpIdempotency({
              key: storageKey,
              method,
              path: fullPath,
              requestHash,
              statusCode: status,
              responseJson: serialized,
              ttlSec: 86_400,
            });
            void saveDistributedIdempotency(rec, 86_400).catch(() => false);
          } catch {
            // ignore non-serializable idempotency response capture
          }
        }
      };

      (res.locals as IdempotentLocals).__recordIdempotency = recordResponsePayload;
      res.json = ((body: unknown) => {
        recordResponsePayload(body);
        return originalJson(body);
      }) as express.Response['json'];

      next();
    } catch {
      next();
    }
  })();
}

app.use('/api/auth/login', authRateLimiter);
app.use('/api/auth/claim', authRateLimiter);
app.use('/api/auth/revoke-all', authRateLimiter, requireSystemAdmin);
app.use('/api/auth/rotate-passphrase', authRateLimiter, requireSystemAdmin);
app.use('/api/ai', aiRateLimiter, requireTrader);
app.use('/api/exchanges/test', exchangeRateLimiter, requireExchangeAdmin);
app.use('/api/exchanges/connect', exchangeRateLimiter, requireExchangeAdmin);
app.use('/api/exchanges/:id/verify', exchangeRateLimiter, requireExchangeAdmin);
app.use('/api/exchanges/verify-all', exchangeRateLimiter, requireExchangeAdmin);
app.use('/api/exchanges/:id/disconnect', exchangeRateLimiter, requireExchangeAdmin);
app.use('/api/notifications/config', exchangeRateLimiter, requireExchangeAdmin, httpIdempotencyMiddleware);
app.use('/api/notifications/test', exchangeRateLimiter, requireExchangeAdmin);
app.use('/api/notifications/push/subscribe', exchangeRateLimiter, requireTrader, httpIdempotencyMiddleware);
app.use('/api/notifications/push/unsubscribe', exchangeRateLimiter, requireTrader);
app.use('/api/notifications/push/subscriptions', exchangeRateLimiter, requireTrader);
app.use('/api/notifications/push/vapid-key', exchangeRateLimiter);
app.use('/api/execution/live-status', requireTrader);
app.use('/api/execution/live-arm', authRateLimiter, requireSystemAdmin);
app.use('/api/execution/live-disarm', requireRiskOfficer);
app.use('/api/sync/workspace-export', requireSystemAdmin);
app.use('/api/sync/workspace-import', requireSystemAdmin, httpIdempotencyMiddleware);
app.use('/api/orders/preview', executionRateLimiter, requireTrader);
app.use('/api/orders', executionRateLimiter, requireTrader);
app.use('/api/positions', executionRateLimiter, requireTrader);
app.use('/api/run/smart', executionRateLimiter, requireTrader);
app.use('/api/pipeline/run', scanBacktestRateLimiter, requireTrader);
app.use('/api/market/select', scanBacktestRateLimiter, requireTrader);
app.use('/api/mode', requireRiskOfficer);
app.use('/api/emergency-stop', requireRiskOfficer);
app.use('/api/risk/config', requireRiskOfficer);
app.use('/api/execution/reconcile', requireRiskOfficer);
app.use('/api/session/reset', requireSystemAdmin);
app.use('/api/auto-trade/config', requireRiskOfficer);
app.use('/api/auto-trade/cycle', requireTrader);
app.use('/api/auto-trade/proposals', requireTrader);
app.use('/api/agents/:id/action', requireSystemAdmin);
app.use('/api/market/scan', scanBacktestRateLimiter);
app.use('/api/backtest', scanBacktestRateLimiter);
app.use('/api/audit-logs', scanBacktestRateLimiter, requireTrader);
app.use('/api/analytics', scanBacktestRateLimiter, requireTrader);
app.use('/api/admin', exchangeRateLimiter, requireSystemAdmin);
app.use('/api/portfolio', requireTrader);
app.use('/api/cloud/status', scanBacktestRateLimiter);
app.use('/api/cloud/tasks', exchangeRateLimiter, requireTrader, httpIdempotencyMiddleware);
app.use('/api/settings/user', executionRateLimiter, requireTrader, httpIdempotencyMiddleware);

let initialBenchmarkCandlesWarmed = false;
async function ensureFreshServerFeed(options?: {
  allowStaleRefresh?: boolean;
  maxWaitMs?: number;
}): Promise<void> {
  if (process.env.OMNISENT_SKIP_LISTEN === '1') return;
  const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  const feedEmpty = !marketFeed.isLiveFeedActive();
  const feedStaleOnServerless =
    Boolean(options?.allowStaleRefresh) && isVercel && marketFeed.getFeedAgeMs() > 2800;

  if (!feedEmpty && !feedStaleOnServerless) return;

  try {
    const defaultBudgetMs = isVercel ? (feedEmpty ? 2800 : 2200) : feedEmpty ? 450 : 250;
    const budgetMs = options?.maxWaitMs ?? defaultBudgetMs;
    const refreshPromise = marketFeed.refreshFeed({ force: feedEmpty }).catch(() => {});
    if (budgetMs > 0) {
      await Promise.race([
        refreshPromise,
        new Promise<void>((resolve) => setTimeout(resolve, budgetMs)),
      ]);
    }
    if (!initialBenchmarkCandlesWarmed && marketFeed.isLiveFeedActive()) {
      initialBenchmarkCandlesWarmed = true;
      if (isVercel) {
        await Promise.race([
          marketFeed.warmBenchmarkCandles(),
          new Promise<void>((resolve) => setTimeout(resolve, 1200)),
        ]);
      } else {
        void marketFeed.warmBenchmarkCandles();
      }
    }
  } catch {
    // Non-fatal fallback; next cycle retries cleanly
  }
}

const PUBLIC_CACHEABLE_API_PATHS = new Set([
  '/health',
  '/market/tickers',
  '/market/scan',
  '/market/candles',
  '/market/orderbook',
  '/market/quote',
  '/market/search',
]);

app.use('/api', async (req, res, next) => {
  const isPublicGet = req.method === 'GET' && PUBLIC_CACHEABLE_API_PATHS.has(req.path);
  if (isPublicGet) {
    res.setHeader('Cache-Control', 'public, max-age=3, s-maxage=5, stale-while-revalidate=15');
    res.setHeader('Vary', 'Accept-Encoding');
  } else {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Vary', 'Accept-Encoding, Authorization');
  }

  // On Vercel serverless, drain queued PostgreSQL writes before sending mutating JSON responses
  if (
    (process.env.VERCEL || process.env.VERCEL_ENV) &&
    req.method !== 'GET' &&
    req.method !== 'OPTIONS' &&
    req.path !== '/ai/copilot/stream' &&
    isPostgresReplicationEnabled()
  ) {
    const prevJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.headersSent) return prevJson(body);
      void flushPgSyncQueue(2500)
        .catch(() => null)
        .finally(() => {
          if (!res.headersSent) {
            prevJson(body);
          }
        });
      return res;
    }) as typeof res.json;
  }

  // Fast gzip compression for JSON payloads >= 1536 bytes on Node runtimes when client accepts gzip
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (
    !isVercelRuntime &&
    acceptEnc.includes('gzip') &&
    req.path !== '/ai/copilot/stream'
  ) {
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return originalJson(body);
      }
      const serialized = JSON.stringify(body);
      if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') < 1536) {
        return originalJson(body);
      }
      try {
        // Ensure idempotency capture sees the uncompressed JSON payload before gzip short-circuiting
        (res.locals as IdempotentLocals).__recordIdempotency?.(body);
        const compressed = zlib.gzipSync(Buffer.from(serialized, 'utf8'), { level: 1 });
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', String(compressed.length));
        return res.send(compressed);
      } catch {
        return originalJson(body);
      }
    }) as typeof res.json;
  }

  const skipFeedWait =
    req.path === '/health' ||
    req.path.startsWith('/auth/') ||
    req.path.startsWith('/audit-logs') ||
    req.path.startsWith('/analytics') ||
    req.path.startsWith('/admin/db/') ||
    req.path === '/exchanges';
  if (!skipFeedWait) {
    const allowStaleRefresh =
      req.path === '/sync/bootstrap' || req.path === '/market/tickers';
    const maxWaitMs = req.path === '/sync/bootstrap' && !isVercelRuntime ? 350 : undefined;
    await ensureFreshServerFeed({ allowStaleRefresh, maxWaitMs });
  }
  next();
});

function getLiveStitchedCandles(
  candles: Candle[],
  ticker: MarketTicker | null | undefined,
  interval: string,
): Candle[] {
  if (!ticker || ticker.dataStatus !== 'LIVE_EXCHANGE' || !Number.isFinite(ticker.lastPrice) || ticker.lastPrice <= 0) {
    return candles;
  }
  return mergeLiveTickIntoCandles(candles, ticker.lastPrice, ticker.timestampUtc, interval);
}

async function refreshFreshTickerForExecution(
  symbol: string,
  marketType?: MarketType,
  exchange?: string,
): Promise<MarketTicker | undefined> {
  const cached = marketFeed.getTicker(symbol, marketType, exchange);
  const nowMs = Date.now();
  const needsRefresh =
    !cached ||
    cached.lastPrice <= 0 ||
    cached.dataStatus !== 'LIVE_EXCHANGE' ||
    !Number.isFinite(cached.timestampUtc) ||
    cached.timestampUtc <= 0 ||
    nowMs - cached.timestampUtc > 2500;

  if (!needsRefresh) {
    return cached;
  }

  try {
    const refreshed = await Promise.race([
      (async () => {
        const q = await marketFeed.refreshPairQuote(symbol, marketType, exchange);
        if (q && q.lastPrice > 0) return q;
        return await marketFeed.activatePair(symbol, marketType, exchange);
      })(),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 2500)),
    ]);
    if (refreshed && refreshed.lastPrice > 0) {
      return refreshed;
    }
  } catch {
    // fallback to latest cached ticker if still present
  }

  return marketFeed.getTicker(symbol, marketType, exchange) ?? cached;
}

// Helper to recompute portfolio equity, mark-to-market positions, and record real PnL snapshots
function syncPortfolioAndPositions(options?: {
  eventTag?: string;
  forceRecord?: boolean;
  skipSnapshotWriteIfUnchanged?: boolean;
}): {
  portfolio: ReturnType<typeof getPortfolioSummary>;
  positions: Position[];
  latestPnlPoint: PnlHistoryPoint | null;
} {
  const initialPortfolio = getPortfolioSummary();
  const portfolio = { ...initialPortfolio };
  const positions = getOpenPositions();
  marketFeed.setPinnedPairs(positions);
  const tickers = marketFeed.getTickers();
  const riskConfig = getRiskConfig();
  const nowCheckMs = Date.now();

  let unrealizedSum = 0;
  let usedMarginSum = 0;
  let autoClosed = false;
  let positionsDirty = false;
  const updatedPositions: Position[] = [];

  for (const pos of positions) {
    const ticker = matchTickerForPosition(pos, tickers);
    const hasLiveMark = Boolean(ticker && ticker.lastPrice > 0);
    const markPrice = hasLiveMark && ticker ? ticker.lastPrice : pos.markPrice;
    const isFreshQuote = Boolean(
      ticker && ticker.timestampUtc > 0 && nowCheckMs - ticker.timestampUtc <= 45_000,
    );
    const quoteHealth = ticker
      ? validateLiveQuoteTick({
          lastPrice: ticker.lastPrice,
          bidPrice: ticker.bidPrice,
          askPrice: ticker.askPrice,
          timestampMs: ticker.timestampUtc,
        })
      : { valid: false };
    const canEvaluateTriggers = Boolean(
      ticker &&
        ticker.dataStatus === 'LIVE_EXCHANGE' &&
        isFreshQuote &&
        quoteHealth.valid,
    );

    const lifecycle = evaluateLivePositionLifecycle({
      position: pos,
      markPrice,
      canEvaluateTriggers,
    });

    if (lifecycle.closed && lifecycle.closePrice !== undefined) {
      const actionTag =
        lifecycle.closeReason === 'TAKE_PROFIT'
          ? 'AUTO_TAKE_PROFIT'
          : lifecycle.closeReason === 'TRAILING_PROFIT'
            ? 'AUTO_TRAILING_PROFIT_EXIT'
            : 'AUTO_STOP_LOSS';

      const closedRes = closePositionAtomically({
        positionId: pos.id,
        resolveClosePrice: () => lifecycle.closePrice!,
        closeReason: lifecycle.closeReason ?? 'STOP_LOSS',
        idempotencyPrefix: 'CLOSE',
        actor: 'EXIT_STRATEGY',
        auditAction: actionTag,
        auditSeverity: lifecycle.closeReason === 'STOP_LOSS' ? 'WARNING' : 'INFO',
      });
      if (closedRes.closed) {
        autoClosed = true;
        const freshPort = getPortfolioSummary();
        portfolio.realizedPnlUsd = freshPort.realizedPnlUsd;
        portfolio.totalFeesUsd = freshPort.totalFeesUsd;
        portfolio.winCount = freshPort.winCount;
        portfolio.lossCount = freshPort.lossCount;
        portfolio.totalClosedTrades = freshPort.totalClosedTrades;
        portfolio.winRatePct = freshPort.winRatePct;
        portfolio.peakEquityUsd = Math.max(portfolio.peakEquityUsd, freshPort.peakEquityUsd);
      }
      continue;
    }

    if (lifecycle.trailingStage === 'BREAKEVEN_ARMED') {
      appendAuditLog({
        category: 'RISK',
        severity: 'INFO',
        actor: 'EXIT_STRATEGY',
        action: 'AUTO_BREAKEVEN_ARMED',
        details: `Tự động khóa hòa vốn (+0.95R -> +0.20R) ${pos.symbol} ${pos.side}: SL -> $${lifecycle.nextStopLoss} (Mark $${markPrice}).`,
      });
    } else if (
      lifecycle.trailingStage === 'STEP_LOCK_055R' ||
      lifecycle.trailingStage === 'CHANDELIER_55PCT'
    ) {
      appendAuditLog({
        category: 'RISK',
        severity: 'INFO',
        actor: 'EXIT_STRATEGY',
        action: 'AUTO_TRAILING_SL_UPDATED',
        details: `Dời Trailing Stop (${lifecycle.trailingStage}) ${pos.symbol} ${pos.side}: SL -> $${lifecycle.nextStopLoss} (Mark $${markPrice}).`,
      });
    }

    const updated: Position = {
      ...pos,
      markPrice,
      stopLoss: lifecycle.nextStopLoss,
      unrealizedPnlUsd: lifecycle.unrealizedPnlUsd,
      unrealizedPnlPct: lifecycle.unrealizedPnlPct,
    };
    const posChanged =
      updated.markPrice !== pos.markPrice ||
      updated.stopLoss !== pos.stopLoss ||
      updated.unrealizedPnlUsd !== pos.unrealizedPnlUsd ||
      updated.unrealizedPnlPct !== pos.unrealizedPnlPct;
    if (posChanged) {
      upsertPosition(updated);
      positionsDirty = true;
    }
    updatedPositions.push(updated);
    unrealizedSum += updated.unrealizedPnlUsd;
    usedMarginSum += updated.marginUsd;
  }

  const totalEquity = Number(
    (portfolio.initialEquityUsd + portfolio.realizedPnlUsd + unrealizedSum).toFixed(2),
  );
  portfolio.totalEquityUsd = totalEquity;
  portfolio.unrealizedPnlUsd = Number(unrealizedSum.toFixed(2));
  portfolio.usedMarginUsd = Number(usedMarginSum.toFixed(2));
  portfolio.availableBalanceUsd = Number(
    Math.max(0, totalEquity - usedMarginSum).toFixed(2),
  );
  if (totalEquity > portfolio.peakEquityUsd) {
    portfolio.peakEquityUsd = totalEquity;
  }
  const dd =
    portfolio.peakEquityUsd > 0
      ? ((portfolio.peakEquityUsd - totalEquity) / portfolio.peakEquityUsd) * 100
      : 0;
  portfolio.currentDrawdownPct = Number(Math.max(0, dd).toFixed(2));
  Object.assign(portfolio, applyPortfolioPeriodBaselines(portfolio, nowCheckMs));

  // Automatic Drawdown Circuit Breaker
  let circuitBreakerTripped = false;
  if (
    portfolio.currentDrawdownPct >= riskConfig.maxDrawdownPct &&
    getTradingMode() !== 'EMERGENCY_STOP'
  ) {
    circuitBreakerTripped = true;
    const reason = `Drawdown ${portfolio.currentDrawdownPct}% đạt ngưỡng ${riskConfig.maxDrawdownPct}% — tự động kích hoạt EMERGENCY_STOP.`;
    disarmLiveExecutionGate();
    void syncLiveArmStateToDistributed();
    activateEmergencyStopState(reason, 'RISK_MANAGEMENT');
    notifyEmergencyRiskAsync(reason);
    portfolio.mode = 'EMERGENCY_STOP';
    saveAutoExecutionConfig(
      syncAutoConfigWithTradingMode('EMERGENCY_STOP', getAutoExecutionConfig()),
    );
    autoExecRuntime.lastSummary = `Circuit Breaker kích hoạt tại Drawdown ${portfolio.currentDrawdownPct}% (>= ${riskConfig.maxDrawdownPct}%) — đã tự động khóa Auto-Execution.`;
    persistAutoRuntimeState();
    appendAuditLog({
      category: 'EMERGENCY',
      severity: 'CRITICAL',
      actor: 'RISK_MANAGEMENT',
      action: 'DRAWDOWN_CIRCUIT_BREAKER',
      details: `${reason} Đã tắt Auto-Execution.`,
    });
  }

  const portfolioChanged =
    autoClosed ||
    circuitBreakerTripped ||
    positionsDirty ||
    portfolio.totalEquityUsd !== initialPortfolio.totalEquityUsd ||
    portfolio.unrealizedPnlUsd !== initialPortfolio.unrealizedPnlUsd ||
    portfolio.usedMarginUsd !== initialPortfolio.usedMarginUsd ||
    portfolio.availableBalanceUsd !== initialPortfolio.availableBalanceUsd ||
    portfolio.peakEquityUsd !== initialPortfolio.peakEquityUsd ||
    portfolio.currentDrawdownPct !== initialPortfolio.currentDrawdownPct ||
    portfolio.dailyPnlPct !== initialPortfolio.dailyPnlPct ||
    portfolio.weeklyPnlPct !== initialPortfolio.weeklyPnlPct ||
    portfolio.dailyBaselineDateUtc !== initialPortfolio.dailyBaselineDateUtc ||
    portfolio.dailyBaselineEquityUsd !== initialPortfolio.dailyBaselineEquityUsd ||
    portfolio.weeklyBaselineIsoWeek !== initialPortfolio.weeklyBaselineIsoWeek ||
    portfolio.weeklyBaselineEquityUsd !== initialPortfolio.weeklyBaselineEquityUsd ||
    portfolio.mode !== initialPortfolio.mode;

  if (portfolioChanged) {
    savePortfolioSummary(portfolio);
  }

  const nowMs = Date.now();
  const prevSnap = getLatestPnlSnapshot();
  const netPnl = Number((portfolio.realizedPnlUsd + portfolio.unrealizedPnlUsd).toFixed(2));
  const changed =
    !prevSnap ||
    prevSnap.realizedPnlUsd !== portfolio.realizedPnlUsd ||
    prevSnap.unrealizedPnlUsd !== portfolio.unrealizedPnlUsd ||
    prevSnap.openPositionsCount !== updatedPositions.length;
  const elapsedMs = prevSnap ? nowMs - prevSnap.timestampMs : Infinity;

  let latestPnlPoint = prevSnap;
  const routineMinIntervalMs = options?.skipSnapshotWriteIfUnchanged ? 8000 : 1500;
  if (
    options?.forceRecord ||
    autoClosed ||
    circuitBreakerTripped ||
    (changed && elapsedMs >= routineMinIntervalMs) ||
    elapsedMs >= 16_000
  ) {
    const point: PnlHistoryPoint = {
      timestampMs: nowMs,
      timestampUtc: new Date(nowMs).toISOString(),
      realizedPnlUsd: portfolio.realizedPnlUsd,
      unrealizedPnlUsd: portfolio.unrealizedPnlUsd,
      netPnlUsd: netPnl,
      totalEquityUsd: portfolio.totalEquityUsd,
      openPositionsCount: updatedPositions.length,
      eventTag: circuitBreakerTripped ? 'EMERGENCY_STOP' : autoClosed ? 'AUTO_SL_TP' : options?.eventTag,
    };
    recordPnlSnapshot(point);
    latestPnlPoint = point;
  }

  if (circuitBreakerTripped && !isBroadcastingTick) {
    autoExecRuntime.broadcastAutoStatus?.();
  } else if (autoClosed && !circuitBreakerTripped) {
    const autoCfg = getAutoExecutionConfig();
    if (
      autoCfg.enabled &&
      autoCfg.maintainActivePositions &&
      getTradingMode() === 'FULL_AUTO' &&
      updatedPositions.length < autoCfg.targetActivePositions
    ) {
      scheduleAutonomousReplenishment(2200);
    }
  }

  if (autoClosed) {
    marketFeed.setPinnedPairs(updatedPositions);
  }

  return { portfolio, positions: updatedPositions, latestPnlPoint };
}

// --- API Routes ---

app.get('/api/auth/status', (req, res) => {
  const auth = resolveAuthFromHeaders(req.headers, hasClaimedAuthCredential);
  res.json({
    authEnforced: isAuthEnforced(hasClaimedAuthCredential),
    hasClaimedCredential: hasClaimedAuthCredential(),
    strictProduction: isStrictProductionRuntime(),
    liveExecutionEnabled: isLiveExecutionEnabled(),
    authenticated: auth.authenticated,
    role: auth.role,
    actor: auth.actor,
    method: auth.method,
    activeSessionsCount: auth.authenticated ? getActiveAuthSessionCount() : null,
  });
});

app.post('/api/auth/claim', (req, res) => {
  if (getConfiguredEnvTokens().length > 0 || hasClaimedAuthCredential()) {
    res.status(409).json({
      error: 'Hệ thống đã được cấu hình khóa xác thực điều hành. Vui lòng sử dụng /api/auth/login.',
    });
    return;
  }
  const passphrase = String(req.body?.passphrase || '').trim();
  const actor = String(req.body?.actor || 'SYSTEM_OPERATOR')
    .trim()
    .slice(0, 48) || 'SYSTEM_OPERATOR';
  if (passphrase.length < 10) {
    res.status(400).json({
      error: 'Mật khẩu quản trị phải có tối thiểu 10 ký tự.',
    });
    return;
  }
  const passwordHash = hashPasswordScrypt(passphrase);
  saveAuthCredential({
    id: `CRED-${Date.now()}`,
    actor,
    role: 'SYSTEM_ADMIN',
    passwordHash,
  });
  const session = issueInMemorySessionToken(actor, 'SYSTEM_ADMIN');
  appendAuditLog({
    category: 'SECURITY',
    severity: 'INFO',
    actor,
    action: 'AUTH_CLAIM_INITIAL_ADMIN',
    details: `Khởi tạo thông tin xác thực SYSTEM_ADMIN (scrypt) cho ${actor}.`,
  });
  res.json({ ok: true, ...session });
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const lockout = await checkAuthLockoutDistributed(clientIp);
    if (lockout.locked) {
      res.setHeader('Retry-After', String(lockout.retryAfterSec));
      res.status(429).json({
        error: `Tạm khóa đăng nhập do nhập sai nhiều lần. Vui lòng thử lại sau ${lockout.retryAfterSec}s.`,
        code: 'AUTH_LOCKED_OUT',
        retryAfterSec: lockout.retryAfterSec,
      });
      return;
    }

    const secret = String(req.body?.token ?? req.body?.passphrase ?? '').trim();
    if (!secret) {
      res.status(400).json({ error: 'Vui lòng nhập Token hoặc mật khẩu điều hành.' });
      return;
    }

    for (const envEntry of getConfiguredEnvTokens()) {
      if (timingSafeTokenEqual(envEntry.token, secret)) {
        await clearAuthFailuresDistributed(clientIp);
        const session = issueInMemorySessionToken(envEntry.actor, envEntry.role);
        appendAuditLog({
          category: 'SECURITY',
          severity: 'INFO',
          actor: envEntry.actor,
          action: 'AUTH_SESSION_ISSUED',
          details: `Đăng nhập phiên điều hành bằng env token (${envEntry.role}).`,
        });
        res.json({ ok: true, ...session });
        return;
      }
    }

    const creds = listAuthCredentials();
    for (const cred of creds) {
      if (verifyPasswordScrypt(secret, cred.passwordHash)) {
        await clearAuthFailuresDistributed(clientIp);
        const role =
          cred.role === 'RISK_OFFICER' ||
          cred.role === 'EXCHANGE_ADMIN' ||
          cred.role === 'TRADER' ||
          cred.role === 'SYSTEM_ADMIN'
            ? cred.role
            : 'SYSTEM_ADMIN';
        const session = issueInMemorySessionToken(cred.actor, role);
        appendAuditLog({
          category: 'SECURITY',
          severity: 'INFO',
          actor: cred.actor,
          action: 'AUTH_SESSION_ISSUED',
          details: `Đăng nhập phiên điều hành (${role}).`,
        });
        res.json({ ok: true, ...session });
        return;
      }
    }

    const failure = await recordAuthFailureDistributed(clientIp);
    if (failure.justLocked) {
      appendAuditLog({
        category: 'SECURITY',
        severity: 'CRITICAL',
        actor: 'AUTH_GUARD',
        action: 'AUTH_BRUTE_FORCE_LOCKOUT',
        details: `Tạm khóa đăng nhập ${failure.retryAfterSec}s sau ${failure.failures} lần nhập sai thông tin xác thực liên tiếp.`,
      });
    }
    if (failure.locked) {
      res.setHeader('Retry-After', String(failure.retryAfterSec));
      res.status(429).json({
        error: `Nhập sai thông tin xác thực quá số lần cho phép. Tạm khóa trong ${failure.retryAfterSec}s.`,
        code: 'AUTH_LOCKED_OUT',
        retryAfterSec: failure.retryAfterSec,
      });
      return;
    }

    res.status(401).json({ error: 'Token hoặc mật khẩu điều hành không chính xác.' });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/logout', (req, res) => {
  const supplied = extractBearerOrAdminToken(req.headers);
  const revoked = revokeInMemorySessionToken(supplied);
  res.json({ ok: true, revoked });
});

app.post('/api/auth/revoke-all', (req, res) => {
  const auth = (req as AuthenticatedRequest).auth;
  const beforeCount = getActiveAuthSessionCount();
  clearAllInMemorySessions();
  appendAuditLog({
    category: 'SECURITY',
    severity: 'WARNING',
    actor: auth?.actor ?? 'SYSTEM_ADMIN',
    action: 'AUTH_ALL_SESSIONS_REVOKED',
    details: `Thu hồi toàn bộ ${beforeCount} phiên điều hành đang hoạt động.`,
  });
  res.json({
    ok: true,
    revokedAll: true,
    revokedCount: beforeCount,
    activeSessionsCount: getActiveAuthSessionCount(),
  });
});

app.post('/api/auth/rotate-passphrase', (req, res) => {
  const auth = (req as AuthenticatedRequest).auth;
  const currentPassphrase = String(req.body?.currentPassphrase ?? '').trim();
  const newPassphrase = String(req.body?.newPassphrase ?? '').trim();
  if (!currentPassphrase || !newPassphrase) {
    res.status(400).json({ error: 'Vui lòng cung cấp mật khẩu hiện tại và mật khẩu mới.' });
    return;
  }
  if (newPassphrase.length < 10) {
    res.status(400).json({ error: 'Mật khẩu mới phải có tối thiểu 10 ký tự.' });
    return;
  }
  if (newPassphrase === currentPassphrase) {
    res.status(400).json({ error: 'Mật khẩu mới phải khác mật khẩu hiện tại.' });
    return;
  }

  const creds = listAuthCredentials();
  if (creds.length === 0) {
    res.status(409).json({
      error: 'Chưa có mật khẩu cục bộ được claim trong cơ sở dữ liệu (hệ thống đang dùng env token hoặc dev-open).',
    });
    return;
  }

  const matched = creds.find((c) => verifyPasswordScrypt(currentPassphrase, c.passwordHash));
  if (!matched) {
    res.status(401).json({ error: 'Mật khẩu hiện tại không chính xác.' });
    return;
  }

  const updatedHash = hashPasswordScrypt(newPassphrase);
  updateAuthCredentialPasswordHash(matched.id, updatedHash);
  clearAllInMemorySessions();
  const nextRole =
    matched.role === 'RISK_OFFICER' ||
    matched.role === 'EXCHANGE_ADMIN' ||
    matched.role === 'TRADER' ||
    matched.role === 'SYSTEM_ADMIN'
      ? matched.role
      : 'SYSTEM_ADMIN';
  const nextSession = issueInMemorySessionToken(matched.actor, nextRole);
  appendAuditLog({
    category: 'SECURITY',
    severity: 'WARNING',
    actor: auth?.actor ?? matched.actor,
    action: 'AUTH_PASSPHRASE_ROTATED',
    details: `Xoay vòng mật khẩu scrypt cho ${matched.actor} và thu hồi toàn bộ phiên cũ.`,
  });
  res.json({ ok: true, ...nextSession });
});

app.get('/api/health', async (req, res) => {
  if (req.query.probe === '1') {
    await Promise.all([
      verifyPostgresConnection(2000).catch(() => null),
      verifyRedisConnection(1500).catch(() => null),
    ]);
  }
  const mode = getTradingMode();
  const tickers = marketFeed.getTickers();
  const integrityReports = tickers.slice(0, 6).map((t) => validateTickerIntegrity(t));
  const validCount = integrityReports.filter((r) => r.valid).length;
  const autoStatus = buildAutoExecutionStatus();
  res.json({
    status: 'OK',
    tradingMode: mode,
    liveExchangeFeed: marketFeed.isLiveFeedActive(),
    liveExecutionEnabled: isLiveExecutionEnabled(),
    wsSupported: !isVercelRuntime,
    feedAgeMs: Number.isFinite(marketFeed.getFeedAgeMs()) ? marketFeed.getFeedAgeMs() : null,
    dataIntegrityHealthy: validCount === integrityReports.length,
    uptimeSec: Math.round(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    geminiConfigured:
      Boolean(process.env.GEMINI_API_KEY) &&
      process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
    vaultPersistentKeyConfigured: isPersistentVaultKeyConfigured(),
    strictVaultProduction: isStrictProductionRuntime(),
    adminAuthEnabled: isAuthEnforced(hasClaimedAuthCredential),
    authEnforced: isAuthEnforced(hasClaimedAuthCredential),
    rateLimitBackend: rateLimitBackend.modeLabel,
    connectedDevicesCount: autoExecRuntime.getConnectedDevicesCount?.() ?? 0,
    liveArmStatus: getLiveExecutionArmStatus({
      exchanges: buildMergedExchanges(),
      authEnforced: isAuthEnforced(hasClaimedAuthCredential),
    }),
    emergencyStop: getEmergencyStopState(),
    scheduler: {
      state: autoStatus.schedulerState,
      workerHeartbeatUtc: autoStatus.workerHeartbeatUtc,
      lastSchedulerError: autoStatus.lastSchedulerError,
      isServerlessRuntime: autoStatus.isServerlessRuntime,
    },
    database: getDatabaseDiagnostics(),
    cloudEngine: (() => {
      const st = getAlwaysOnCloudStatus();
      return {
        runtimeMode: st.runtimeMode,
        zeroVpsReadiness: st.zeroVpsReadiness,
        cloudBindings: st.cloudBindings,
        zeroVpsBlockers: st.zeroVpsBlockers,
        tasksCount: st.tasks.length,
        queuePending: st.queueSummary.pending + st.queueSummary.retry,
        deadLetter: st.queueSummary.deadLetter,
        quotaPressurePct: st.quota.quotaPressurePct,
        pushSubscriptionsActive: st.pushSubscriptionsActive,
        vapidConfigured: st.vapidConfigured,
        vapidSource: st.vapidSource,
        lastCronRunUtc: st.lastCronRunUtc,
      };
    })(),
    timestampUtc: new Date().toISOString(),
  });
});

app.get('/api/sync/bootstrap', async (req, res) => {
  const auth = resolveAuthFromHeaders(req.headers, hasClaimedAuthCredential);
  const authEnforced = isAuthEnforced(hasClaimedAuthCredential);
  const allowPrivate = !authEnforced || auth.authenticated;
  const full =
    String(req.query.full || '') === '1' ||
    String(req.query.full || '').toLowerCase() === 'true';

  const tickers = marketFeed.getTickers();
  const serverUtc = new Date().toISOString();

  if (!allowPrivate) {
    res.json({
      stateRevision: getStateRevision(),
      ledgerEpoch: getLedgerEpoch(),
      tradingMode: null,
      liveFeedActive: marketFeed.isLiveFeedActive(),
      liveExecutionEnabled: isLiveExecutionEnabled(),
      authEnforced,
      authenticated: false,
      emergencyStop: getEmergencyStopState(),
      wsSupported: !isVercelRuntime,
      feedAgeMs: Number.isFinite(marketFeed.getFeedAgeMs()) ? marketFeed.getFeedAgeMs() : null,
      feedHealth: computeFeedHealthMetrics(tickers),
      tickers,
      totalDirectoryCount: marketFeed.getDirectoryCount(),
      portfolio: null,
      positions: [],
      autoExecutionStatus: null,
      ...(full
        ? {
            agents: getAgents(),
            signals: getSignals(20),
          }
        : {}),
      serverUtc,
    });
    return;
  }

  const { portfolio, positions } = syncPortfolioAndPositions({
    skipSnapshotWriteIfUnchanged: true,
  });

  if (!full) {
    res.json({
      stateRevision: getStateRevision(),
      ledgerEpoch: getLedgerEpoch(),
      tradingMode: getTradingMode(),
      liveFeedActive: marketFeed.isLiveFeedActive(),
      liveExecutionEnabled: isLiveExecutionEnabled(),
      authEnforced,
      authenticated: auth.authenticated,
      emergencyStop: getEmergencyStopState(),
      wsSupported: !isVercelRuntime,
      feedAgeMs: Number.isFinite(marketFeed.getFeedAgeMs()) ? marketFeed.getFeedAgeMs() : null,
      feedHealth: computeFeedHealthMetrics(tickers),
      tickers,
      totalDirectoryCount: marketFeed.getDirectoryCount(),
      portfolio,
      positions,
      autoExecutionStatus: buildAutoExecutionStatus(),
      serverUtc,
    });
    return;
  }

  const targetSymbols = Array.from(
    new Set([
      ...positions.map((p) => p.symbol),
      'BTC/USDT',
      'ETH/USDT',
      'SOL/USDT',
    ]),
  ).slice(0, 5);
  const candlesBySymbol: Record<string, Candle[]> = {};
  const missingSymbols: string[] = [];
  for (const sym of targetSymbols) {
    const pos = positions.find((p) => p.symbol === sym);
    const tkr = marketFeed.getTicker(sym, pos?.marketType ?? 'PERPETUAL', pos?.exchange);
    const cached = marketFeed.peekCachedCandles(
      sym,
      pos?.marketType ?? tkr?.marketType ?? 'PERPETUAL',
      '1h',
      pos?.exchange ?? tkr?.exchange,
    );
    if (cached.length > 0) {
      candlesBySymbol[sym] = cached;
    } else {
      missingSymbols.push(sym);
    }
  }
  if (missingSymbols.length > 0 && process.env.OMNISENT_SKIP_LISTEN !== '1') {
    for (const sym of missingSymbols) {
      const pos = positions.find((p) => p.symbol === sym);
      const tkr = marketFeed.getTicker(sym, pos?.marketType ?? 'PERPETUAL', pos?.exchange);
      void marketFeed
        .getCandles(sym, pos?.marketType ?? tkr?.marketType ?? 'PERPETUAL', '1h', pos?.exchange ?? tkr?.exchange)
        .catch(() => null);
    }
  }
  const riskConfigNow = getRiskConfig();
  const correlationGuard = computePortfolioCorrelationGuard({
    positions,
    candlesBySymbol,
    portfolio,
    riskConfig: riskConfigNow,
  });

  res.json({
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
    tradingMode: getTradingMode(),
    liveFeedActive: marketFeed.isLiveFeedActive(),
    liveExecutionEnabled: isLiveExecutionEnabled(),
    authEnforced,
    authenticated: auth.authenticated,
    emergencyStop: getEmergencyStopState(),
    wsSupported: !isVercelRuntime,
    feedAgeMs: Number.isFinite(marketFeed.getFeedAgeMs()) ? marketFeed.getFeedAgeMs() : null,
    feedHealth: computeFeedHealthMetrics(tickers),
    tickers,
    totalDirectoryCount: marketFeed.getDirectoryCount(),
    portfolio,
    positions,
    pnlHistory: getPnlHistory(360),
    orders: getOrders(50),
    riskConfig: riskConfigNow,
    correlationGuard,
    agents: getAgents(),
    agentLogs: getAgentLogs(undefined, 40),
    signals: getSignals(20),
    exchanges: buildMergedExchanges(),
    auditLogs: getAuditLogs(80),
    autoExecutionStatus: buildAutoExecutionStatus(),
    serverUtc,
  });
});

app.get('/api/market/tickers', (_req, res) => {
  const tickers = marketFeed.getTickers();
  const integrity = tickers.map((t) => validateTickerIntegrity(t));
  res.json({
    tickers,
    totalDirectoryCount: marketFeed.getDirectoryCount(),
    feedHealth: computeFeedHealthMetrics(tickers),
    integritySummary: {
      total: integrity.length,
      valid: integrity.filter((r) => r.valid).length,
      anomalies: integrity.filter((r) => !r.valid).slice(0, 10),
    },
    liveFeedActive: marketFeed.isLiveFeedActive(),
    wsSupported: !isVercelRuntime,
    serverUtc: new Date().toISOString(),
  });
});

app.get('/api/market/quote', async (req, res) => {
  const symbol = String(req.query.symbol || 'BTC/USDT').slice(0, 40);
  const marketType = (String(req.query.marketType || 'PERPETUAL') as MarketType);
  const exchange = req.query.exchange ? String(req.query.exchange).slice(0, 32) : undefined;
  let ticker = marketFeed.getTicker(symbol, marketType, exchange);
  const staleOrMissing = !ticker || ticker.lastPrice <= 0 || Date.now() - ticker.timestampUtc > 2000;
  if (staleOrMissing) {
    ticker = (await marketFeed.refreshPairQuote(symbol, marketType, exchange)) ?? ticker;
  }
  if (!ticker) {
    res.status(404).json({ error: `Không tìm thấy dữ liệu giá cho ${symbol}.` });
    return;
  }
  const allTickers = marketFeed.getTickers();
  res.json({
    ticker,
    freshness: classifyFeedFreshness(ticker.timestampUtc),
    basis: computeCrossVenueBasisBps(allTickers, ticker),
    serverUtc: new Date().toISOString(),
  });
});

app.get('/api/market/search', async (req, res) => {
  const q = String(req.query.q || '').slice(0, 80);
  const rawMarket = String(req.query.marketType || 'ALL').toUpperCase();
  const marketType =
    rawMarket === 'SPOT' || rawMarket === 'PERPETUAL' ? (rawMarket as MarketType) : 'ALL';
  const exchange = String(req.query.exchange || 'ALL').slice(0, 32);
  const rawSort = String(req.query.sort || 'relevance').toLowerCase();
  const sort =
    rawSort === 'volume' || rawSort === 'gainer' || rawSort === 'loser' ? rawSort : 'relevance';
  const limit = Math.min(60, Math.max(1, Number(req.query.limit || 32) || 32));

  const { results, totalIndexed } = await marketFeed.searchMarkets(q, {
    marketType,
    exchange,
    sort,
    limit,
  });

  res.json({
    results,
    totalIndexed,
    activeCount: marketFeed.getTickers().length,
    serverUtc: new Date().toISOString(),
  });
});

app.post('/api/market/select', async (req, res) => {
  const symbol = String(req.body?.symbol || '').trim();
  const rawMarket = req.body?.marketType ? String(req.body.marketType).toUpperCase() : undefined;
  const marketType =
    rawMarket === 'SPOT' || rawMarket === 'PERPETUAL' ? (rawMarket as MarketType) : undefined;
  const exchange = req.body?.exchange ? String(req.body.exchange) : undefined;

  if (!symbol) {
    res.status(400).json({ error: 'Vui lòng cung cấp mã coin hoặc cặp giao dịch.' });
    return;
  }

  const ticker = await marketFeed.activatePair(symbol, marketType, exchange);
  if (!ticker || ticker.lastPrice <= 0) {
    res.status(404).json({
      error: `Không tìm thấy dữ liệu giá thực tế đang giao dịch cho ${symbol} trên các sàn hỗ trợ.`,
    });
    return;
  }

  res.json({
    ticker,
    tickers: marketFeed.getTickers(),
    totalDirectoryCount: marketFeed.getDirectoryCount(),
    serverUtc: new Date().toISOString(),
  });
});

const latestWhaleSignalsByPair = new Map<string, { snapshot: WhaleCapitalFlowSnapshot; updatedAtMs: number }>();

function recordWhaleSignalObservation(
  symbol: string,
  marketType: MarketType,
  exchange: string | undefined,
  snapshot: WhaleCapitalFlowSnapshot | undefined,
): void {
  if (!snapshot || snapshot.phase === 'INSUFFICIENT_DATA') return;
  const ex = (exchange || 'BINANCE').toUpperCase();
  const key = `${symbol.toUpperCase()}|${marketType}|${ex}`;
  if (latestWhaleSignalsByPair.has(key)) latestWhaleSignalsByPair.delete(key);
  latestWhaleSignalsByPair.set(key, { snapshot, updatedAtMs: Date.now() });
  while (latestWhaleSignalsByPair.size > 120) {
    const oldest = latestWhaleSignalsByPair.keys().next().value;
    if (oldest === undefined) break;
    latestWhaleSignalsByPair.delete(oldest);
  }
}

function getFreshWhaleSignalsMap(maxAgeMs = 15 * 60_000): Record<string, WhaleCapitalFlowSnapshot> {
  const now = Date.now();
  const out: Record<string, WhaleCapitalFlowSnapshot> = {};
  for (const [k, v] of latestWhaleSignalsByPair.entries()) {
    if (now - v.updatedAtMs <= maxAgeMs) {
      out[k] = v.snapshot;
    }
  }
  return out;
}

async function resolveSpotAndDerivativeContext(params: {
  ticker?: MarketTicker | null;
  symbol: string;
  marketType: MarketType;
  exchange?: string;
  interval: string;
  primaryCandles: Candle[];
}): Promise<{
  spotTicker: MarketTicker | null;
  spotCandles: Candle[];
  derivTicker: MarketTicker | null;
  derivCandles: Candle[];
  oiHistory: DerivativeOiPoint[];
  btcTicker: MarketTicker | null;
  btcCandles: Candle[];
  recentTrades: ExchangeTradePrint[];
  positioningHistory: WhalePositioningRatioPoint[];
  orderBookHistory: OrderBookSnapshot[];
}> {
  const { ticker, symbol, marketType, exchange, interval, primaryCandles } = params;
  const allTickers = marketFeed.getTickers();
  const dir = marketFeed.getMarketDirectory();
  const baseAsset = (ticker?.baseAsset || symbol.split('/')[0] || '').trim().toUpperCase();
  const quotePref = (ticker?.quoteAsset || 'USDT').trim().toUpperCase();

  const pickPeerTicker = (targetMarket: 'SPOT' | 'PERPETUAL'): MarketTicker | null => {
    const liveMatches = allTickers.filter(
      (t) =>
        t.marketType === targetMarket &&
        t.dataStatus === 'LIVE_EXCHANGE' &&
        t.lastPrice > 0 &&
        t.baseAsset.toUpperCase() === baseAsset &&
        (t.quoteAsset === quotePref || t.quoteAsset === 'USDT' || t.quoteAsset === 'USD'),
    );
    if (liveMatches.length > 0) {
      return [...liveMatches].sort((a, b) => {
        const aExact = a.quoteAsset === quotePref ? 1 : 0;
        const bExact = b.quoteAsset === quotePref ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return b.volume24hUsd - a.volume24hUsd;
      })[0];
    }
    const dirMatch = dir
      .filter(
        (d) =>
          d.marketType === targetMarket &&
          d.lastPrice > 0 &&
          d.baseAsset.toUpperCase() === baseAsset &&
          (d.quoteAsset === quotePref || d.quoteAsset === 'USDT' || d.quoteAsset === 'USD'),
      )
      .sort((a, b) => b.volume24hUsd - a.volume24hUsd)[0];
    if (!dirMatch) return null;
    return {
      symbol: dirMatch.symbol,
      baseAsset: dirMatch.baseAsset,
      quoteAsset: dirMatch.quoteAsset,
      exchange: dirMatch.exchange,
      marketType: dirMatch.marketType,
      lastPrice: dirMatch.lastPrice,
      bidPrice: dirMatch.bidPrice || dirMatch.lastPrice,
      askPrice: dirMatch.askPrice || dirMatch.lastPrice,
      change24hPct: dirMatch.change24hPct,
      high24h: dirMatch.high24h ?? dirMatch.lastPrice,
      low24h: dirMatch.low24h ?? dirMatch.lastPrice,
      volume24hUsd: dirMatch.volume24hUsd,
      openInterestUsd: dirMatch.openInterestUsd ?? null,
      fundingRatePct: dirMatch.fundingRatePct ?? null,
      spreadBps: 0,
      volatility24hPct: 0,
      rsi14: null,
      regime: 'UNKNOWN_REGIME',
      liquidityScore: 60,
      dataStatus: 'LIVE_EXCHANGE',
      sourceLabel: `${dirMatch.exchange} Directory`,
      timestampUtc: dirMatch.updatedAtMs ?? Date.now(),
      latencyMs: dirMatch.latencyMs ?? 0,
      tickSize: 0.01,
      lotSize: 0.001,
      minOrderUsd: 10,
      maxLeverage: dirMatch.maxLeverage,
      tradingStatus: 'TRADING',
    };
  };

  const isSpotActive = marketType === 'SPOT';
  const spotTicker = isSpotActive ? (ticker ?? null) : pickPeerTicker('SPOT');
  const derivTicker = !isSpotActive ? (ticker ?? null) : pickPeerTicker('PERPETUAL');
  const isBtcSelf = baseAsset === 'BTC' || baseAsset === 'WBTC';
  const btcTicker = isBtcSelf
    ? (ticker ?? null)
    : allTickers.find(
        (t) =>
          t.baseAsset === 'BTC' &&
          t.dataStatus === 'LIVE_EXCHANGE' &&
          t.marketType === (isSpotActive ? 'SPOT' : 'PERPETUAL'),
      ) ??
      allTickers.find((t) => t.baseAsset === 'BTC' && t.dataStatus === 'LIVE_EXCHANGE') ??
      null;

  const spotQuerySym = spotTicker?.symbol ?? `${baseAsset}/USDT`;
  const derivQuerySym = derivTicker?.symbol ?? `${baseAsset}/USDT`;

  const [spotCandlesRes, derivCandlesRes, oiHistory, whaleCtx, btcCandlesRes] = await Promise.all([
    isSpotActive
      ? Promise.resolve({ candles: primaryCandles })
      : marketFeed
          .getCandles(spotQuerySym, 'SPOT', interval, spotTicker?.exchange)
          .catch(() => ({ candles: [] as Candle[] })),
    !isSpotActive
      ? Promise.resolve({ candles: primaryCandles })
      : derivTicker
        ? marketFeed
            .getCandles(derivQuerySym, 'PERPETUAL', interval, derivTicker.exchange)
            .catch(() => ({ candles: [] as Candle[] }))
        : Promise.resolve({ candles: [] as Candle[] }),
    derivTicker || !isSpotActive
      ? marketFeed
          .getOpenInterestHistory(
            derivTicker?.symbol ?? symbol,
            derivTicker?.marketType ?? (isSpotActive ? 'PERPETUAL' : marketType),
            interval,
            derivTicker?.exchange ?? exchange,
          )
          .catch(() => [] as DerivativeOiPoint[])
      : Promise.resolve([] as DerivativeOiPoint[]),
    marketFeed
      .getWhaleFlowContext(symbol, marketType, exchange)
      .catch(() => ({
        recentTrades: [] as ExchangeTradePrint[],
        positioningHistory: [] as WhalePositioningRatioPoint[],
        orderBookHistory: [] as OrderBookSnapshot[],
      })),
    isBtcSelf
      ? Promise.resolve({ candles: primaryCandles })
      : marketFeed
          .getCandles(
            btcTicker?.symbol ?? 'BTC/USDT',
            btcTicker?.marketType ?? (isSpotActive ? 'SPOT' : 'PERPETUAL'),
            interval,
            btcTicker?.exchange,
          )
          .catch(() => ({ candles: [] as Candle[] })),
  ]);

  const stitchedSpot =
    !isSpotActive && spotCandlesRes.candles.length > 0 && spotTicker
      ? getLiveStitchedCandles(spotCandlesRes.candles, spotTicker, interval)
      : spotCandlesRes.candles;
  const stitchedDeriv =
    isSpotActive && derivCandlesRes.candles.length > 0 && derivTicker
      ? getLiveStitchedCandles(derivCandlesRes.candles, derivTicker, interval)
      : derivCandlesRes.candles;
  const stitchedBtc =
    !isBtcSelf && btcCandlesRes.candles.length > 0 && btcTicker
      ? getLiveStitchedCandles(btcCandlesRes.candles, btcTicker, interval)
      : btcCandlesRes.candles;

  return {
    spotTicker,
    spotCandles: stitchedSpot,
    derivTicker,
    derivCandles: stitchedDeriv,
    oiHistory,
    btcTicker,
    btcCandles: stitchedBtc,
    recentTrades: whaleCtx.recentTrades,
    positioningHistory: whaleCtx.positioningHistory,
    orderBookHistory: whaleCtx.orderBookHistory,
  };
}

app.get('/api/market/candles', async (req, res) => {
  const symbol = String(req.query.symbol || 'BTC/USDT');
  const marketType = (String(req.query.marketType || 'PERPETUAL') as MarketType);
  const interval = String(req.query.interval || '1h');
  if (!isValidMarketInterval(interval)) {
    res.status(400).json({ error: `Khung thời gian '${interval}' không được hỗ trợ.` });
    return;
  }
  const exchange = req.query.exchange ? String(req.query.exchange) : undefined;
  const [{ candles, status, source }, book] = await Promise.all([
    marketFeed.getCandles(symbol, marketType, interval, exchange),
    marketFeed.getOrderBook(symbol, marketType, exchange).catch(() => null),
  ]);
  if (candles.length === 0) {
    res.status(503).json({
      error: `Không thể lấy nến OHLCV thực tế từ sàn cho ${symbol}.`,
      symbol,
      marketType,
      exchange: exchange ?? null,
      interval,
      status,
      source,
      candles: [],
      indicators: null,
      quantIntel: null,
    });
    return;
  }
  const ticker = marketFeed.getTicker(symbol, marketType, exchange);
  const liveCandles = getLiveStitchedCandles(candles, ticker, interval);
  const indicators = computeAllIndicators(liveCandles);
  const riskConfig = getRiskConfig();
  const portfolio = getPortfolioSummary();
  const matchedSignal = ticker ? findMatchingSignal(getSignals(40), ticker) : undefined;
  const [htfRes, spotOiCtx] = await Promise.all([
    interval === '1h'
      ? marketFeed.getCandles(symbol, marketType, '4h', exchange).catch(() => ({ candles: [] }))
      : Promise.resolve({ candles: [] as Candle[] }),
    resolveSpotAndDerivativeContext({
      ticker,
      symbol,
      marketType,
      exchange,
      interval,
      primaryCandles: liveCandles,
    }),
  ]);
  const htfCandles = htfRes.candles;
  const confluenceSnap = computeAdaptiveConfluenceLiveSnapshot({
    candles: liveCandles,
    htfCandles,
    indicators,
    regime: detectMarketRegime(indicators, ticker?.lastPrice ?? liveCandles[liveCandles.length - 1].close, ticker?.volatility24hPct ?? 0),
    marketType,
    orderBook: book ?? undefined,
  });
  const derivedRiskReward =
    matchedSignal && matchedSignal.riskReward > 0
      ? matchedSignal.riskReward
      : confluenceSnap.stopAtrMult > 0
        ? Math.max(riskConfig.minRiskReward, Number((confluenceSnap.tpAtrMult / confluenceSnap.stopAtrMult).toFixed(2)))
        : Math.max(1.6, riskConfig.minRiskReward);
  const derivedWinProb =
    matchedSignal && matchedSignal.quantIntel?.conformal?.calibratedWinProbPct
      ? Math.max(0.25, Math.min(0.75, matchedSignal.quantIntel.conformal.calibratedWinProbPct / 100))
      : Math.max(
          0.25,
          Math.min(
            0.72,
            0.36 +
              ((confluenceSnap.confluenceScore - 50) / 100) * 0.34 +
              (confluenceSnap.htfAlignment === 'ALIGNED_BULL' || confluenceSnap.htfAlignment === 'ALIGNED_BEAR'
                ? 0.04
                : confluenceSnap.htfAlignment === 'COUNTER_TREND'
                  ? -0.06
                  : 0),
          ),
        );
  const quantIntel = computeQuantIntelligenceSnapshot({
    candles: liveCandles,
    orderBook: book,
    orderBookHistory: spotOiCtx.orderBookHistory,
    recentTrades: spotOiCtx.recentTrades,
    positioningHistory: spotOiCtx.positioningHistory,
    ticker,
    allTickers: marketFeed.getTickers(),
    spotCandles: spotOiCtx.spotCandles,
    spotTicker: spotOiCtx.spotTicker,
    derivCandles: spotOiCtx.derivCandles,
    derivTicker: spotOiCtx.derivTicker,
    oiHistory: spotOiCtx.oiHistory,
    btcCandles: spotOiCtx.btcCandles,
    btcTicker: spotOiCtx.btcTicker,
    htfAlignment: confluenceSnap.htfAlignment,
    closedOutcomes: getClosedTradeOutcomes(60),
    winProbability: derivedWinProb,
    riskReward: derivedRiskReward,
    riskConfig,
    accountEquityUsd: portfolio.totalEquityUsd,
  });
  recordWhaleSignalObservation(symbol, marketType, ticker?.exchange ?? exchange, quantIntel.whaleFlow);
  res.json({
    symbol,
    marketType,
    exchange: exchange ?? null,
    interval,
    status,
    source,
    candles: liveCandles,
    indicators,
    quantIntel,
  });
});

app.get('/api/market/capital-flow', (_req, res) => {
  try {
    const marketFlow = computeMarketWideCapitalFlow({
      tickers: marketFeed.getTickers(),
      directoryEntries: marketFeed.getMarketDirectory(),
      whaleSignalsByPair: getFreshWhaleSignalsMap(),
    });
    res.json(marketFlow);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Lỗi khi tổng hợp dòng tiền thị trường.' });
  }
});

app.get('/api/market/whale-transfers', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const forceRefresh = String(req.query.refresh || '') === '1';
    const current = whaleTransferCollector.getSnapshot();
    const snapshot =
      forceRefresh || current.transfers.length === 0
        ? await whaleTransferCollector.pollOnce()
        : current;
    res.json(snapshot);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Lỗi khi quét chuyển khoản cá mập on-chain.' });
  }
});

app.get('/api/market/orderbook', async (req, res) => {
  const symbol = String(req.query.symbol || 'BTC/USDT');
  const marketType = (String(req.query.marketType || 'PERPETUAL') as MarketType);
  const exchange = req.query.exchange ? String(req.query.exchange) : undefined;
  const book = await marketFeed.getOrderBook(symbol, marketType, exchange);
  res.json(book);
});

app.get('/api/market/liquidation-radar', async (req, res) => {
  const symbol = String(req.query.symbol || 'BTC/USDT');
  const marketType = (String(req.query.marketType || 'PERPETUAL') as MarketType);
  const interval = String(req.query.interval || '1h');
  if (!isValidMarketInterval(interval)) {
    res.status(400).json({ code: 'INVALID_INTERVAL', error: `Khung thời gian '${interval}' không được hỗ trợ.` });
    return;
  }
  const exchange = req.query.exchange ? String(req.query.exchange) : undefined;
  const [{ candles, status, source }, book] = await Promise.all([
    marketFeed.getCandles(symbol, marketType, interval, exchange),
    marketFeed.getOrderBook(symbol, marketType, exchange).catch(() => null),
  ]);
  if (candles.length === 0) {
    res.status(503).json({
      error: `Không thể lấy dữ liệu nến để quét vùng thanh lý cho ${symbol}.`,
      symbol,
      marketType,
      exchange: exchange ?? null,
      status,
      source,
      liquidationRadar: null,
    });
    return;
  }
  const ticker = marketFeed.getTicker(symbol, marketType, exchange);
  const liveCandles = getLiveStitchedCandles(candles, ticker, interval);
  const indicators = computeAllIndicators(liveCandles);
  const riskConfig = getRiskConfig();
  const liquidationRadar = computeLiquidationRadar({
    candles: liveCandles,
    orderBook: book,
    ticker,
    atr14: indicators.atr14,
    riskConfig,
  });
  res.json({
    symbol,
    marketType,
    exchange: exchange ?? null,
    interval,
    status,
    source,
    ticker,
    indicators,
    liquidationRadar,
  });
});

function directoryEntryToMarketTicker(
  entry: MarketDirectoryEntry,
  spreadBps: number,
  volatilityPct: number,
  liquidityScore: number,
): MarketTicker {
  const quoteTs = entry.updatedAtMs ?? 0;
  const ageMs = quoteTs > 0 ? Math.max(0, Date.now() - quoteTs) : Number.POSITIVE_INFINITY;
  const hasPrice = Number.isFinite(entry.lastPrice) && entry.lastPrice > 0;
  const status = !hasPrice
    ? 'UNAVAILABLE'
    : ageMs <= 120_000
      ? 'LIVE_EXCHANGE'
      : 'STALE';
  const contract = inferContractFilter(entry.lastPrice, entry.marketType);
  return {
    symbol: entry.symbol,
    baseAsset: entry.baseAsset,
    quoteAsset: entry.quoteAsset,
    exchange: entry.exchange,
    marketType: entry.marketType,
    lastPrice: entry.lastPrice,
    bidPrice: entry.bidPrice,
    askPrice: entry.askPrice,
    change24hPct: entry.change24hPct,
    high24h: entry.high24h ?? entry.lastPrice,
    low24h: entry.low24h ?? entry.lastPrice,
    volume24hUsd: entry.volume24hUsd,
    openInterestUsd: entry.openInterestUsd ?? null,
    fundingRatePct: entry.fundingRatePct ?? null,
    spreadBps,
    volatility24hPct: volatilityPct,
    rsi14: null,
    regime: 'UNKNOWN_REGIME',
    liquidityScore,
    dataStatus: status,
    sourceLabel: `${entry.exchange} Full-Market Scanner`,
    timestampUtc: quoteTs > 0 ? quoteTs : Date.now(),
    latencyMs: entry.latencyMs ?? 0,
    tickSize: contract.tickSize,
    lotSize: contract.stepSize,
    minOrderUsd: contract.minNotionalUsd,
    maxLeverage: entry.maxLeverage,
    tradingStatus: 'TRADING',
  };
}

interface FullMarketScanResultBundle {
  response: FullMarketScanResponse;
  bestRaw?: { ticker: MarketTicker; signal: TradingSignal };
  rankedRaw?: Array<{ opp: FullMarketOpportunity; ticker: MarketTicker; signal: TradingSignal }>;
}

const fullMarketScanCache = new Map<
  string,
  { expiresAtMs: number; data: FullMarketScanResultBundle }
>();
const inFlightFullMarketScans = new Map<string, Promise<FullMarketScanResultBundle>>();
const MAX_FULL_SCAN_CACHE_ENTRIES = 24;

async function runFullMarketAlphaScan(params: {
  scanMode: 'FAST' | 'DEEP';
  marketType?: MarketType | 'ALL';
  exchange?: string;
  minVolumeUsd?: number;
  strategyFocus?: ScannerStrategyFocus;
  direction?: OrderSide | 'ALL';
  assetUniverse?: ScannerAssetUniverse;
  onlyApproved?: boolean;
  limit?: number;
  forceRefresh?: boolean;
}): Promise<FullMarketScanResultBundle> {
  const marketType = params.marketType ?? 'ALL';
  const exchange = params.exchange ?? 'ALL';
  const minVolumeUsd = Number.isFinite(params.minVolumeUsd) ? Math.max(0, Number(params.minVolumeUsd)) : 1_000_000;
  const strategyFocus = params.strategyFocus ?? 'HIGH_PROFIT_ALPHA';
  const direction = params.direction ?? 'ALL';
  const assetUniverse: ScannerAssetUniverse = params.assetUniverse === 'ALL' ? 'ALL' : 'CRYPTO';
  const onlyApproved = Boolean(params.onlyApproved);
  const requestedLimit = Math.min(40, Math.max(6, params.limit ?? (params.scanMode === 'DEEP' ? 24 : 24)));
  const cacheKey = `${params.scanMode}|${marketType}|${exchange}|${minVolumeUsd}|${strategyFocus}|${direction}|${assetUniverse}|${onlyApproved}|${requestedLimit}|rev:${getStateRevision()}|mode:${getTradingMode()}`;

  const now = Date.now();
  if (!params.forceRefresh) {
    const cached = fullMarketScanCache.get(cacheKey);
    if (cached && cached.expiresAtMs > now) {
      return cached.data;
    }
    const active = inFlightFullMarketScans.get(cacheKey);
    if (active) {
      return active;
    }
  }

  const execPromise = runFullMarketAlphaScanUncached({
    scanMode: params.scanMode,
    marketType,
    exchange,
    minVolumeUsd,
    strategyFocus,
    direction,
    assetUniverse,
    onlyApproved,
    requestedLimit,
  }).then((result) => {
    const ttlMs = params.scanMode === 'FAST' ? 8_000 : 25_000;
    if (fullMarketScanCache.has(cacheKey)) {
      fullMarketScanCache.delete(cacheKey);
    }
    fullMarketScanCache.set(cacheKey, {
      expiresAtMs: Date.now() + ttlMs,
      data: result,
    });
    while (fullMarketScanCache.size > MAX_FULL_SCAN_CACHE_ENTRIES) {
      const oldest = fullMarketScanCache.keys().next().value;
      if (oldest === undefined) break;
      fullMarketScanCache.delete(oldest);
    }
    return result;
  });

  inFlightFullMarketScans.set(cacheKey, execPromise);
  try {
    return await execPromise;
  } finally {
    inFlightFullMarketScans.delete(cacheKey);
  }
}

async function runFullMarketAlphaScanUncached(params: {
  scanMode: 'FAST' | 'DEEP';
  marketType: MarketType | 'ALL';
  exchange: string;
  minVolumeUsd: number;
  strategyFocus: ScannerStrategyFocus;
  direction: OrderSide | 'ALL';
  assetUniverse: ScannerAssetUniverse;
  onlyApproved: boolean;
  requestedLimit: number;
}): Promise<FullMarketScanResultBundle> {
  const t0 = Date.now();
  let directory = marketFeed.getMarketDirectory();
  if (directory.length === 0) {
    await marketFeed.refreshFeed();
    directory = marketFeed.getMarketDirectory();
  }
  if (directory.length === 0) {
    directory = marketFeed
      .getTickers()
      .filter((t) => t.lastPrice > 0)
      .map((t) => ({
        symbol: t.symbol,
        baseAsset: t.baseAsset,
        quoteAsset: t.quoteAsset,
        exchange: (t.exchange === 'Bybit' || t.exchange === 'OKX' || t.exchange === 'Kraken' || t.exchange === 'Coinbase Advanced'
          ? t.exchange
          : 'Binance') as MarketDirectoryEntry['exchange'],
        exchangeId: (t.exchange.toLowerCase().includes('bybit')
          ? 'bybit'
          : t.exchange.toLowerCase().includes('okx')
            ? 'okx'
            : t.exchange.toLowerCase().includes('kraken')
              ? 'kraken'
              : t.exchange.toLowerCase().includes('coinbase')
                ? 'coinbase'
                : 'binance') as MarketDirectoryEntry['exchangeId'],
        marketType: t.marketType,
        nativeSymbol: t.symbol.replace('/', ''),
        lastPrice: t.lastPrice,
        bidPrice: t.bidPrice,
        askPrice: t.askPrice,
        change24hPct: t.change24hPct,
        volume24hUsd: t.volume24hUsd,
        maxLeverage: t.maxLeverage,
        high24h: t.high24h,
        low24h: t.low24h,
        fundingRatePct: t.fundingRatePct,
        openInterestUsd: t.openInterestUsd,
        updatedAtMs: t.timestampUtc,
        latencyMs: t.latencyMs,
      }));
  }

  const {
    marketType,
    exchange,
    minVolumeUsd,
    strategyFocus,
    direction,
    assetUniverse,
    onlyApproved,
    requestedLimit,
  } = params;

  const breadth = computeMarketBreadth(directory);
  const stage1 = preScreenMarketDirectory(directory, {
    marketType,
    exchange,
    minVolumeUsd,
    strategyFocus,
    assetUniverse,
    dedupeBySymbol: true,
    limit: requestedLimit,
  });

  if (params.scanMode === 'FAST') {
    const filteredFast =
      direction === 'ALL' ? stage1 : stage1.filter((s) => s.direction === direction);
    const fastMarketFlow = computeMarketWideCapitalFlow({
      tickers: marketFeed.getTickers(),
      directoryEntries: directory,
      whaleSignalsByPair: getFreshWhaleSignalsMap(),
    });
    return {
      response: {
        scanMode: 'FAST',
        filters: {
          marketType,
          exchange,
          minVolumeUsd,
          strategyFocus,
          direction,
          assetUniverse,
          onlyApproved: false,
        },
        breadth,
        stage1CandidatesCount: stage1.length,
        deepEvaluatedCount: 0,
        approvedCount: 0,
        durationMs: Math.max(1, Date.now() - t0),
        scannedAtUtc: new Date().toISOString(),
        opportunities: filteredFast.map((o, idx) => ({ ...o, rank: idx + 1 })),
        marketFlow: fastMarketFlow,
      },
    };
  }

  // Stage 2: Deep Multi-Timeframe (1H + 4H + L2 Book + Empirical 160-bar Backtest) in bounded batches of 6.
  const riskConfig = getRiskConfig();
  const effectiveMode = getTradingMode();
  const screenerRiskMode: TradingMode =
    effectiveMode === 'ANALYSIS_ONLY' ? 'PAPER' : effectiveMode;
  const agents = getAgents();
  const { portfolio, positions } = syncPortfolioAndPositions();
  const recentIdempKeys = getRecentIdempotencyKeys();

  const evaluatedResults: Array<{
    cand: FullMarketOpportunity;
    opp: FullMarketOpportunity;
    ticker: MarketTicker;
    signal: TradingSignal;
    candles1h: Candle[];
    orderBook: OrderBookSnapshot;
  }> = [];

  const batchSize = 6;
  const stage2DeadlineMs = t0 + 13_500;
  for (let i = 0; i < stage1.length; i += batchSize) {
    if (i > 0 && Date.now() >= stage2DeadlineMs) {
      break;
    }
    const batch = stage1.slice(i, i + batchSize);
    const batchSettled = await Promise.all(
      batch.map(async (cand) => {
        try {
          const dirMatch = directory.find(
            (d) =>
              d.symbol === cand.symbol &&
              d.marketType === cand.marketType &&
              d.exchange === cand.exchange,
          );
          const [{ candles }, htfRes, orderBook] = await Promise.all([
            marketFeed.getCandles(cand.symbol, cand.marketType, '1h', cand.exchange),
            marketFeed.getCandles(cand.symbol, cand.marketType, '4h', cand.exchange).catch(() => ({ candles: [] })),
            marketFeed.getOrderBook(cand.symbol, cand.marketType, cand.exchange),
          ]);
          if (candles.length < 24) return null;

          const existingLiveTicker = marketFeed.getTicker(cand.symbol, cand.marketType, cand.exchange);
          const baseTicker =
            existingLiveTicker ??
            directoryEntryToMarketTicker(
              dirMatch ?? {
                symbol: cand.symbol,
                baseAsset: cand.baseAsset,
                quoteAsset: cand.quoteAsset,
                exchange: cand.exchange as MarketDirectoryEntry['exchange'],
                exchangeId: cand.exchangeId as MarketDirectoryEntry['exchangeId'],
                marketType: cand.marketType,
                nativeSymbol: cand.symbol.replace('/', ''),
                lastPrice: cand.lastPrice,
                bidPrice: cand.bidPrice,
                askPrice: cand.askPrice,
                change24hPct: cand.change24hPct,
                volume24hUsd: cand.volume24hUsd,
                maxLeverage: cand.maxLeverage,
                high24h: cand.lastPrice,
                low24h: cand.lastPrice,
                fundingRatePct: cand.fundingRatePct,
                openInterestUsd: cand.openInterestUsd,
                updatedAtMs: Date.now(),
                latencyMs: 0,
              },
              cand.spreadBps,
              cand.volatility24hPct,
              cand.liquidityScore,
            );

          // Synchronize live L2 Order Book top-of-book & latest candle close for directory-discovered coins
          const bestBid = orderBook.bids[0]?.price ?? 0;
          const bestAsk = orderBook.asks[0]?.price ?? 0;
          const validL2Book = bestBid > 0 && bestAsk >= bestBid;
          const obMid = validL2Book ? (bestBid + bestAsk) / 2 : 0;
          const latestCandleClose = candles[candles.length - 1]?.close ?? 0;

          const syncedPrice =
            existingLiveTicker && existingLiveTicker.lastPrice > 0
              ? existingLiveTicker.lastPrice
              : obMid > 0
                ? obMid
                : latestCandleClose > 0
                  ? latestCandleClose
                  : baseTicker.lastPrice;
          const syncedBid =
            existingLiveTicker && existingLiveTicker.bidPrice > 0
              ? existingLiveTicker.bidPrice
              : validL2Book
                ? bestBid
                : baseTicker.bidPrice;
          const syncedAsk =
            existingLiveTicker && existingLiveTicker.askPrice >= syncedBid
              ? existingLiveTicker.askPrice
              : validL2Book
                ? bestAsk
                : baseTicker.askPrice;
          const syncedSpreadBps =
            syncedPrice > 0 && syncedAsk >= syncedBid && syncedBid > 0
              ? Number((((syncedAsk - syncedBid) / syncedPrice) * 10_000).toFixed(2))
              : baseTicker.spreadBps;

          const syncedBaseTicker: MarketTicker = {
            ...baseTicker,
            lastPrice: syncedPrice,
            bidPrice: syncedBid,
            askPrice: syncedAsk,
            spreadBps: syncedSpreadBps,
          };

          const liveCandles = getLiveStitchedCandles(candles, syncedBaseTicker, '1h');
          const ind = computeAllIndicators(liveCandles);
          const candleSlice24 = liveCandles.slice(-24);
          const candleHigh24 = candleSlice24.length > 0 ? Math.max(...candleSlice24.map((c) => c.high)) : syncedBaseTicker.high24h;
          const candleLow24 = candleSlice24.length > 0 ? Math.min(...candleSlice24.map((c) => c.low)) : syncedBaseTicker.low24h;
          const derivedVolPct =
            syncedBaseTicker.lastPrice > 0 && candleHigh24 >= candleLow24
              ? Number((((candleHigh24 - candleLow24) / syncedBaseTicker.lastPrice) * 100).toFixed(2))
              : cand.volatility24hPct;
          const liveTicker: MarketTicker = {
            ...syncedBaseTicker,
            high24h: Math.max(syncedBaseTicker.high24h, candleHigh24),
            low24h: syncedBaseTicker.low24h > 0 ? Math.min(syncedBaseTicker.low24h, candleLow24) : candleLow24,
            volatility24hPct: derivedVolPct > 0 ? derivedVolPct : cand.volatility24hPct,
            rsi14: Number(ind.rsi14.toFixed(1)),
            regime: detectMarketRegime(ind, syncedBaseTicker.lastPrice, derivedVolPct > 0 ? derivedVolPct : cand.volatility24hPct),
            timestampUtc: validL2Book ? Math.max(syncedBaseTicker.timestampUtc, orderBook.timestampUtc) : syncedBaseTicker.timestampUtc,
          };

          let backtestRes = null;
          let bestEmpiricalStrategy: { id: BacktestStrategyId; label: string } | undefined;
          let empiricalBestResult: BacktestStrategyChoiceMeta | undefined;
          if (candles.length >= 45) {
            try {
              const empirical = selectEmpiricalWinningBacktest(
                candles,
                {
                  symbol: cand.symbol,
                  timeframe: '1h',
                  marketType: cand.marketType,
                  initialCapitalUsd: 10_000,
                  riskPerTradePct: riskConfig.riskPerTradePct,
                  leverage: cand.marketType === 'SPOT' ? 1 : Math.min(riskConfig.defaultLeverage, cand.maxLeverage),
                  feeRateBps: 5,
                  slippageBps: 3,
                  fundingRatePer8hPct: cand.marketType === 'PERPETUAL' ? 0.01 : 0,
                  stopLossAtrMult: 1.65,
                  takeProfitAtrMult: 2.75,
                  monteCarloRuns: 15,
                  useTrailingProfitLock: true,
                },
                `${cand.exchange} 1h Live`,
              );
              backtestRes = empirical.bestResult;
              bestEmpiricalStrategy = {
                id: empirical.bestStrategyId,
                label: empirical.bestStrategyLabel,
              };
              empiricalBestResult = {
                id: empirical.bestStrategyId,
                winRatePct: empirical.bestResult.winRatePct,
                profitFactor: empirical.bestResult.profitFactor,
                netProfitUsd: empirical.bestResult.netProfitUsd,
                totalTrades: empirical.bestResult.totalTrades,
                allLosingRegime: empirical.allLosingRegime,
              };
            } catch {
              backtestRes = null;
            }
          }

          const spotOiCtx = await resolveSpotAndDerivativeContext({
            ticker: liveTicker,
            symbol: liveTicker.symbol,
            marketType: liveTicker.marketType,
            exchange: liveTicker.exchange,
            interval: '1h',
            primaryCandles: liveCandles,
          });
          const livePruningReport = getLiveStrategyPruningReport();

          const signal = runMultiAgentDecisionPipeline({
            ticker: liveTicker,
            candles: liveCandles,
            htfCandles: htfRes.candles,
            orderBook,
            orderBookHistory: spotOiCtx.orderBookHistory,
            recentTrades: spotOiCtx.recentTrades,
            positioningHistory: spotOiCtx.positioningHistory,
            riskConfig,
            riskContext: {
              tradingMode: screenerRiskMode,
              accountEquityUsd: portfolio.totalEquityUsd,
              availableBalanceUsd: portfolio.availableBalanceUsd,
              dailyPnlPct: portfolio.dailyPnlPct,
              weeklyPnlPct: portfolio.weeklyPnlPct,
              currentDrawdownPct: portfolio.currentDrawdownPct,
              openPositions: positions,
              recentIdempotencyKeys: recentIdempKeys,
            },
            agents,
            allTickers: marketFeed.getTickers(),
            spotCandles: spotOiCtx.spotCandles,
            spotTicker: spotOiCtx.spotTicker,
            derivCandles: spotOiCtx.derivCandles,
            derivTicker: spotOiCtx.derivTicker,
            oiHistory: spotOiCtx.oiHistory,
            btcCandles: spotOiCtx.btcCandles,
            btcTicker: spotOiCtx.btcTicker,
            closedOutcomes: getClosedTradeOutcomes(60),
            analogMemorySummary: computeLocalRegimeAnalogSummary(liveTicker.symbol, liveTicker.regime),
            bestEmpiricalStrategy,
            strategyPruningReport: livePruningReport,
            empiricalBestResult,
            liveCalibrationProfile: getLiveCalibrationProfile(),
          });
          recordWhaleSignalObservation(
            liveTicker.symbol,
            liveTicker.marketType,
            liveTicker.exchange,
            signal.quantIntel?.whaleFlow,
          );

          const opp = buildDeepVerifiedOpportunity({
            stage1: cand,
            signal,
            backtest: backtestRes,
            liveTicker,
            winningStrategyId: bestEmpiricalStrategy?.id,
            winningStrategyLabel: bestEmpiricalStrategy?.label,
          });
          return { cand, opp, ticker: liveTicker, signal, candles1h: liveCandles, orderBook };
        } catch {
          return null;
        }
      }),
    );

    for (const item of batchSettled) {
      if (item) evaluatedResults.push(item);
    }
  }

  // Stage 2B: Multi-Timeframe Tactical 15m + 1H Verification when 1H+4H yields < 2 APPROVED setups
  const approved1hCount = evaluatedResults.filter(
    (r) => r.signal.state === 'APPROVED' && r.signal.direction !== 'NO_TRADE',
  ).length;
  if (approved1hCount < 2 && evaluatedResults.length > 0) {
    const nonApprovedPool = [...evaluatedResults]
      .filter((r) => !(r.signal.state === 'APPROVED' && r.signal.direction !== 'NO_TRADE'))
      .sort((a, b) => b.opp.compositeAlphaScore - a.opp.compositeAlphaScore)
      .slice(0, 6);

    await Promise.all(
      nonApprovedPool.map(async (item) => {
        try {
          const res15m = await marketFeed.getCandles(
            item.ticker.symbol,
            item.ticker.marketType,
            '15m',
            item.ticker.exchange,
          );
          if (res15m.candles.length < 30) return;
          const live15m = getLiveStitchedCandles(res15m.candles, item.ticker, '15m');
          const spotOiCtx15m = await resolveSpotAndDerivativeContext({
            ticker: item.ticker,
            symbol: item.ticker.symbol,
            marketType: item.ticker.marketType,
            exchange: item.ticker.exchange,
            interval: '15m',
            primaryCandles: live15m,
          });
          const sig15m = runMultiAgentDecisionPipeline({
            ticker: item.ticker,
            candles: live15m,
            htfCandles: item.candles1h,
            orderBook: item.orderBook,
            orderBookHistory: spotOiCtx15m.orderBookHistory,
            recentTrades: spotOiCtx15m.recentTrades,
            positioningHistory: spotOiCtx15m.positioningHistory,
            riskConfig,
            riskContext: {
              tradingMode: screenerRiskMode,
              accountEquityUsd: portfolio.totalEquityUsd,
              availableBalanceUsd: portfolio.availableBalanceUsd,
              dailyPnlPct: portfolio.dailyPnlPct,
              weeklyPnlPct: portfolio.weeklyPnlPct,
              currentDrawdownPct: portfolio.currentDrawdownPct,
              openPositions: positions,
              recentIdempotencyKeys: recentIdempKeys,
            },
            agents,
            allTickers: marketFeed.getTickers(),
            spotCandles: spotOiCtx15m.spotCandles,
            spotTicker: spotOiCtx15m.spotTicker,
            derivCandles: spotOiCtx15m.derivCandles,
            derivTicker: spotOiCtx15m.derivTicker,
            oiHistory: spotOiCtx15m.oiHistory,
            btcCandles: spotOiCtx15m.btcCandles,
            btcTicker: spotOiCtx15m.btcTicker,
            closedOutcomes: getClosedTradeOutcomes(60),
            strategyPruningReport: getLiveStrategyPruningReport(),
          });
          recordWhaleSignalObservation(
            item.ticker.symbol,
            item.ticker.marketType,
            item.ticker.exchange,
            sig15m.quantIntel?.whaleFlow,
          );

          if (sig15m.state === 'APPROVED' && sig15m.direction !== 'NO_TRADE') {
            let bt15m = null;
            let winStrat15m: { id: BacktestStrategyId; label: string } | undefined;
            if (res15m.candles.length >= 45) {
              try {
                const emp15m = selectEmpiricalWinningBacktest(
                  live15m,
                  {
                    symbol: item.ticker.symbol,
                    timeframe: '15m',
                    marketType: item.ticker.marketType,
                    initialCapitalUsd: 10_000,
                    riskPerTradePct: riskConfig.riskPerTradePct,
                    leverage:
                      item.ticker.marketType === 'SPOT'
                        ? 1
                        : Math.min(riskConfig.defaultLeverage, item.ticker.maxLeverage),
                    feeRateBps: 5,
                    slippageBps: 3,
                    fundingRatePer8hPct: item.ticker.marketType === 'PERPETUAL' ? 0.01 : 0,
                    stopLossAtrMult: 1.55,
                    takeProfitAtrMult: 2.6,
                    monteCarloRuns: 15,
                    useTrailingProfitLock: true,
                  },
                  `${item.ticker.exchange} 15m Live`,
                );
                bt15m = emp15m.bestResult;
                winStrat15m = { id: emp15m.bestStrategyId, label: emp15m.bestStrategyLabel };
              } catch {
                bt15m = null;
              }
            }
            const tacticalSignal: TradingSignal = {
              ...sig15m,
              timeHorizon: '15m + 1H HTF',
              bestEmpiricalStrategyId: winStrat15m?.id ?? sig15m.bestEmpiricalStrategyId,
              bestEmpiricalStrategyLabel: winStrat15m?.label ?? sig15m.bestEmpiricalStrategyLabel,
            };
            const tacticalOpp = buildDeepVerifiedOpportunity({
              stage1: item.cand,
              signal: tacticalSignal,
              backtest: bt15m,
              liveTicker: item.ticker,
              winningStrategyId: winStrat15m?.id,
              winningStrategyLabel: winStrat15m?.label,
            });
            item.signal = tacticalSignal;
            item.opp = {
              ...tacticalOpp,
              backtestWinRatePct: bt15m ? tacticalOpp.backtestWinRatePct : item.opp.backtestWinRatePct,
              backtestProfitFactor: bt15m ? tacticalOpp.backtestProfitFactor : item.opp.backtestProfitFactor,
              backtestReturnPct: bt15m ? tacticalOpp.backtestReturnPct : item.opp.backtestReturnPct,
              backtestTradesCount: bt15m ? tacticalOpp.backtestTradesCount : item.opp.backtestTradesCount,
              reasoningSummary: `[15m+1H] ${sig15m.reasoningSummary}`,
            };
          }
        } catch {
          // non-fatal tactical fallback
        }
      }),
    );
  }

  const allEvaluatedOpps = evaluatedResults.map((r) => r.opp);
  const approvedCount = allEvaluatedOpps.filter(
    (o) => o.signalState === 'APPROVED' && o.direction !== 'NO_TRADE',
  ).length;
  const ranked = rankDeepOpportunities(allEvaluatedOpps, direction, onlyApproved);

  const topOpp = ranked[0];
  const topRaw = topOpp
    ? evaluatedResults.find(
        (r) =>
          r.opp.symbol === topOpp.symbol &&
          r.opp.marketType === topOpp.marketType &&
          r.opp.exchange === topOpp.exchange,
      )
    : evaluatedResults[0];

  const evaluatedByKey = new Map(
    evaluatedResults.map((r) => [`${r.opp.symbol}|${r.opp.marketType}|${r.opp.exchange}`, r]),
  );
  const rankedRaw = ranked
    .map((o) => evaluatedByKey.get(`${o.symbol}|${o.marketType}|${o.exchange}`))
    .filter((item): item is {
      cand: FullMarketOpportunity;
      opp: FullMarketOpportunity;
      ticker: MarketTicker;
      signal: TradingSignal;
      candles1h: Candle[];
      orderBook: OrderBookSnapshot;
    } => Boolean(item));

  const deepMarketFlow = computeMarketWideCapitalFlow({
    tickers: marketFeed.getTickers(),
    directoryEntries: directory,
    whaleSignalsByPair: getFreshWhaleSignalsMap(),
  });

  return {
    response: {
      scanMode: 'DEEP',
      filters: {
        marketType,
        exchange,
        minVolumeUsd,
        strategyFocus,
        direction,
        assetUniverse,
        onlyApproved,
      },
      breadth,
      stage1CandidatesCount: stage1.length,
      deepEvaluatedCount: evaluatedResults.length,
      approvedCount,
      durationMs: Math.max(1, Date.now() - t0),
      scannedAtUtc: new Date().toISOString(),
      opportunities: ranked,
      marketFlow: deepMarketFlow,
    },
    bestRaw: topRaw ? { ticker: topRaw.ticker, signal: topRaw.signal } : undefined,
    rankedRaw: rankedRaw.map((r) => ({ opp: r.opp, ticker: r.ticker, signal: r.signal })),
  };
}

app.get('/api/market/scan', async (req, res) => {
  try {
    const rawMarket = String(req.query.marketType || 'ALL').toUpperCase();
    const marketType =
      rawMarket === 'SPOT' || rawMarket === 'PERPETUAL' ? (rawMarket as MarketType) : 'ALL';
    const exchange = String(req.query.exchange || 'ALL');
    const minVolumeUsd = Number(req.query.minVolumeUsd ?? 1_000_000);
    const strategyFocus = String(req.query.strategyFocus || 'HIGH_PROFIT_ALPHA') as ScannerStrategyFocus;
    const rawDir = String(req.query.direction || 'ALL').toUpperCase();
    const direction = rawDir === 'LONG' || rawDir === 'SHORT' ? (rawDir as OrderSide) : 'ALL';
    const assetUniverse: ScannerAssetUniverse =
      String(req.query.assetUniverse || 'CRYPTO').toUpperCase() === 'ALL' ? 'ALL' : 'CRYPTO';
    const onlyApproved = String(req.query.onlyApproved || '').toLowerCase() === 'true';
    const limit = Number(req.query.limit ?? 20);

    const { response } = await runFullMarketAlphaScan({
      scanMode: 'FAST',
      marketType,
      exchange,
      minVolumeUsd,
      strategyFocus,
      direction,
      assetUniverse,
      onlyApproved,
      limit,
    });
    res.json(response);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Lỗi khi quét thị trường.' });
  }
});

app.post('/api/market/scan', async (req, res) => {
  try {
    const scanMode = String(req.body?.mode || 'DEEP').toUpperCase() === 'FAST' ? 'FAST' : 'DEEP';
    const rawMarket = String(req.body?.marketType || 'ALL').toUpperCase();
    const marketType =
      rawMarket === 'SPOT' || rawMarket === 'PERPETUAL' ? (rawMarket as MarketType) : 'ALL';
    const exchange = String(req.body?.exchange || 'ALL');
    const minVolumeUsd = Number(req.body?.minVolumeUsd ?? 1_000_000);
    const strategyFocus = String(req.body?.strategyFocus || 'HIGH_PROFIT_ALPHA') as ScannerStrategyFocus;
    const rawDir = String(req.body?.direction || 'ALL').toUpperCase();
    const direction = rawDir === 'LONG' || rawDir === 'SHORT' ? (rawDir as OrderSide) : 'ALL';
    const assetUniverse: ScannerAssetUniverse =
      String(req.body?.assetUniverse || 'CRYPTO').toUpperCase() === 'ALL' ? 'ALL' : 'CRYPTO';
    const onlyApproved = Boolean(req.body?.onlyApproved);
    const limit = Number(req.body?.limit ?? (scanMode === 'DEEP' ? 24 : 24));
    const forceRefresh = Boolean(req.body?.force);

    const { response } = await runFullMarketAlphaScan({
      scanMode,
      marketType,
      exchange,
      minVolumeUsd,
      strategyFocus,
      direction,
      assetUniverse,
      onlyApproved,
      limit,
      forceRefresh,
    });

    if (scanMode === 'DEEP') {
      appendAuditLog({
        category: 'AGENT',
        severity: 'INFO',
        actor: 'MARKET_SCANNER',
        action: 'FULL_MARKET_DEEP_SCAN',
        details: `Quét ${response.breadth.totalScannedPairs} cặp toàn thị trường -> kiểm định ${response.deepEvaluatedCount} cặp (1H+4H+15m+Backtest), tìm thấy ${response.approvedCount} tín hiệu đạt chuẩn Risk Engine trong ${response.durationMs}ms.`,
      });
    }

    res.json(response);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Lỗi khi quét sâu toàn thị trường.' });
  }
});

app.get('/api/agents', (_req, res) => {
  res.json({
    agents: getAgents(),
    logs: getAgentLogs(undefined, 40),
  });
});

app.post('/api/agents/:id/action', (req, res) => {
  const { id } = req.params;
  const action = String(req.body?.action || '').toUpperCase();
  const agents = getAgents();
  const target = agents.find((a) => a.id === id);
  if (!target) {
    res.status(404).json({ error: 'Không tìm thấy Agent.' });
    return;
  }

  const nowIso = new Date().toISOString();
  if (action === 'DISABLE') {
    target.enabled = false;
    target.status = 'DISABLED';
  } else if (action === 'ENABLE' || action === 'START' || action === 'RESTART') {
    target.enabled = true;
    target.status = 'ONLINE';
    target.healthPct = 100;
  } else if (action === 'STOP') {
    target.status = 'OFFLINE';
  } else {
    res.status(400).json({ error: 'Hành động không hợp lệ.' });
    return;
  }
  target.lastActivityUtc = nowIso;
  updateAgent(target);

  appendAgentLog({
    agentId: target.id,
    level: 'INFO',
    message: `Thực thi lệnh ${action} bởi người dùng.`,
  });
  appendAuditLog({
    category: 'AGENT',
    severity: 'INFO',
    actor: 'USER',
    action: `AGENT_${action}`,
    details: `${target.name} (${target.id}) chuyển trạng thái sang ${target.status}.`,
  });
  autoExecRuntime.broadcastAutoStatus?.();

  res.json({ agent: target, stateRevision: getStateRevision(), ledgerEpoch: getLedgerEpoch() });
});

app.post('/api/pipeline/run', async (req, res) => {
  const symbol = String(req.body?.symbol || 'BTC/USDT');
  const marketType = (String(req.body?.marketType || 'PERPETUAL') as MarketType);
  const exchange = req.body?.exchange ? String(req.body.exchange) : undefined;
  const ticker =
    marketFeed.getTicker(symbol, marketType, exchange) ??
    (await marketFeed.activatePair(symbol, marketType, exchange));
  if (!ticker) {
    res.status(404).json({ error: `Không tìm thấy thị trường cho ${symbol}.` });
    return;
  }

  const t0 = Date.now();
  const [{ candles }, htfRes, orderBook] = await Promise.all([
    marketFeed.getCandles(ticker.symbol, ticker.marketType, '1h', ticker.exchange),
    marketFeed.getCandles(ticker.symbol, ticker.marketType, '4h', ticker.exchange).catch(() => ({ candles: [] })),
    marketFeed.getOrderBook(ticker.symbol, ticker.marketType, ticker.exchange),
  ]);
  if (candles.length === 0) {
    res.status(503).json({ error: `Chưa có dữ liệu OHLCV thực tế từ sàn cho ${symbol}.` });
    return;
  }

  const riskConfig = getRiskConfig();
  const { portfolio, positions } = syncPortfolioAndPositions();
  const agents = getAgents();
  const liveCandles = getLiveStitchedCandles(candles, ticker, '1h');

  let bestEmpiricalStrategy: { id: BacktestStrategyId; label: string } | undefined;
  let empiricalBestResult: BacktestStrategyChoiceMeta | undefined;
  if (liveCandles.length >= 45) {
    try {
      const empirical = selectEmpiricalWinningBacktest(
        liveCandles,
        {
          symbol: ticker.symbol,
          timeframe: '1h',
          marketType: ticker.marketType,
          initialCapitalUsd: 10_000,
          riskPerTradePct: riskConfig.riskPerTradePct,
          leverage: ticker.marketType === 'SPOT' ? 1 : Math.min(riskConfig.defaultLeverage, ticker.maxLeverage),
          feeRateBps: 5,
          slippageBps: 3,
          fundingRatePer8hPct: ticker.marketType === 'PERPETUAL' ? 0.01 : 0,
          stopLossAtrMult: 1.65,
          takeProfitAtrMult: 2.75,
          monteCarloRuns: 15,
          useTrailingProfitLock: true,
        },
        `${ticker.exchange} 1h Live`,
      );
      bestEmpiricalStrategy = {
        id: empirical.bestStrategyId,
        label: empirical.bestStrategyLabel,
      };
      empiricalBestResult = {
        id: empirical.bestStrategyId,
        winRatePct: empirical.bestResult.winRatePct,
        profitFactor: empirical.bestResult.profitFactor,
        netProfitUsd: empirical.bestResult.netProfitUsd,
        totalTrades: empirical.bestResult.totalTrades,
        allLosingRegime: empirical.allLosingRegime,
      };
    } catch {
      bestEmpiricalStrategy = undefined;
    }
  }

  const spotOiCtx = await resolveSpotAndDerivativeContext({
    ticker,
    symbol: ticker.symbol,
    marketType: ticker.marketType,
    exchange: ticker.exchange,
    interval: '1h',
    primaryCandles: liveCandles,
  });

  const signal = runMultiAgentDecisionPipeline({
    ticker,
    candles: liveCandles,
    htfCandles: htfRes.candles,
    orderBook,
    orderBookHistory: spotOiCtx.orderBookHistory,
    recentTrades: spotOiCtx.recentTrades,
    positioningHistory: spotOiCtx.positioningHistory,
    riskConfig,
    riskContext: {
      tradingMode: getTradingMode(),
      accountEquityUsd: portfolio.totalEquityUsd,
      availableBalanceUsd: portfolio.availableBalanceUsd,
      dailyPnlPct: portfolio.dailyPnlPct,
      weeklyPnlPct: portfolio.weeklyPnlPct,
      currentDrawdownPct: portfolio.currentDrawdownPct,
      openPositions: positions,
      recentIdempotencyKeys: getRecentIdempotencyKeys(),
    },
    agents,
    allTickers: marketFeed.getTickers(),
    spotCandles: spotOiCtx.spotCandles,
    spotTicker: spotOiCtx.spotTicker,
    derivCandles: spotOiCtx.derivCandles,
    derivTicker: spotOiCtx.derivTicker,
    oiHistory: spotOiCtx.oiHistory,
    btcCandles: spotOiCtx.btcCandles,
    btcTicker: spotOiCtx.btcTicker,
    closedOutcomes: getClosedTradeOutcomes(60),
    analogMemorySummary: computeLocalRegimeAnalogSummary(ticker.symbol, ticker.regime),
    bestEmpiricalStrategy,
    strategyPruningReport: getLiveStrategyPruningReport(),
    empiricalBestResult,
    liveCalibrationProfile: getLiveCalibrationProfile(),
  });
  recordWhaleSignalObservation(ticker.symbol, ticker.marketType, ticker.exchange, signal.quantIntel?.whaleFlow);

  const elapsedMs = Math.max(1, Date.now() - t0);
  const nowIso = new Date().toISOString();
  for (const ag of agents) {
    if (!ag.enabled) continue;
    ag.latencyMs = ag.id === 'MARKET_DATA' ? ticker.latencyMs : elapsedMs;
    ag.evalCount = (ag.evalCount ?? 0) + 1;
    ag.lastActivityUtc = nowIso;
    const vote = signal.agentVotes.find((v) => v.agentId === ag.id);
    if (vote) {
      ag.lastOutput = `${ticker.symbol}: ${vote.stance} (${vote.score}/100) — ${vote.rationale}`;
    } else if (ag.id === 'MASTER_ORCHESTRATOR') {
      ag.lastOutput = `Pipeline ${ticker.symbol}: ${signal.direction} (${signal.confidenceScore}/100) · ${signal.state}`;
    }
    updateAgent(ag);
  }

  saveSignal(signal);
  notifyHighEvSignalAsync(signal);
  appendAgentLog({
    agentId: 'MASTER_ORCHESTRATOR',
    level: signal.state === 'APPROVED' ? 'INFO' : 'WARN',
    message: `Pipeline ${ticker.symbol} (${ticker.marketType} · ${ticker.exchange}): ${signal.direction} · State=${signal.state} · Risk=${signal.riskCheck.decision}`,
  });
  appendAuditLog({
    category: 'AGENT',
    severity: 'INFO',
    actor: 'MASTER_ORCHESTRATOR',
    action: 'PIPELINE_EVALUATION',
    details: `Đánh giá ${ticker.symbol} (${ticker.exchange}): ${signal.direction}, R:R=${signal.riskReward}, Risk=${signal.riskCheck.decision}.`,
  });
  autoExecRuntime.broadcastAutoStatus?.();

  res.json({ signal, stateRevision: getStateRevision(), ledgerEpoch: getLedgerEpoch() });
});

app.post('/api/ai/synthesize', async (req, res) => {
  const symbol = String(req.body?.symbol || 'BTC/USDT');
  const marketType = (String(req.body?.marketType || 'PERPETUAL') as MarketType);
  const exchange = req.body?.exchange ? String(req.body.exchange) : undefined;
  const locale = req.body?.locale === 'en' ? 'en' : 'vi';
  const ticker =
    marketFeed.getTicker(symbol, marketType, exchange) ??
    (await marketFeed.activatePair(symbol, marketType, exchange));
  if (!ticker) {
    res.status(404).json({ error: `Không tìm thấy ${symbol}.` });
    return;
  }

  const [{ candles }, htfRes, orderBook] = await Promise.all([
    marketFeed.getCandles(ticker.symbol, ticker.marketType, '1h', ticker.exchange),
    marketFeed.getCandles(ticker.symbol, ticker.marketType, '4h', ticker.exchange).catch(() => ({ candles: [] })),
    marketFeed.getOrderBook(ticker.symbol, ticker.marketType, ticker.exchange),
  ]);
  if (candles.length === 0) {
    res.status(503).json({ error: `Chưa có dữ liệu OHLCV thực tế từ sàn cho ${symbol}.` });
    return;
  }
  const liveCandles = getLiveStitchedCandles(candles, ticker, '1h');
  const indicators = computeAllIndicators(liveCandles);
  const { portfolio, positions } = syncPortfolioAndPositions();

  const spotOiCtxSynth = await resolveSpotAndDerivativeContext({
    ticker,
    symbol: ticker.symbol,
    marketType: ticker.marketType,
    exchange: ticker.exchange,
    interval: '1h',
    primaryCandles: liveCandles,
  });

  const signal = runMultiAgentDecisionPipeline({
    ticker,
    candles: liveCandles,
    htfCandles: htfRes.candles,
    orderBook,
    orderBookHistory: spotOiCtxSynth.orderBookHistory,
    recentTrades: spotOiCtxSynth.recentTrades,
    positioningHistory: spotOiCtxSynth.positioningHistory,
    riskConfig: getRiskConfig(),
    riskContext: {
      tradingMode: getTradingMode(),
      accountEquityUsd: portfolio.totalEquityUsd,
      availableBalanceUsd: portfolio.availableBalanceUsd,
      dailyPnlPct: portfolio.dailyPnlPct,
      weeklyPnlPct: portfolio.weeklyPnlPct,
      currentDrawdownPct: portfolio.currentDrawdownPct,
      openPositions: positions,
      recentIdempotencyKeys: getRecentIdempotencyKeys(),
    },
    agents: getAgents(),
    allTickers: marketFeed.getTickers(),
    spotCandles: spotOiCtxSynth.spotCandles,
    spotTicker: spotOiCtxSynth.spotTicker,
    derivCandles: spotOiCtxSynth.derivCandles,
    derivTicker: spotOiCtxSynth.derivTicker,
    oiHistory: spotOiCtxSynth.oiHistory,
    btcCandles: spotOiCtxSynth.btcCandles,
    btcTicker: spotOiCtxSynth.btcTicker,
    closedOutcomes: getClosedTradeOutcomes(60),
    analogMemorySummary: computeLocalRegimeAnalogSummary(ticker.symbol, ticker.regime),
    strategyPruningReport: getLiveStrategyPruningReport(),
  });
  recordWhaleSignalObservation(ticker.symbol, ticker.marketType, ticker.exchange, signal.quantIntel?.whaleFlow);

  const synthesis = await synthesizeWithGemini({
    ticker,
    indicators,
    signal,
    quantIntel: signal.quantIntel,
    locale,
  });
  if (synthesis.status === 'OK') {
    appendAgentLog({
      agentId: 'MASTER_ORCHESTRATOR',
      level: 'INFO',
      message: `Gemini 4 Hydrogen (${synthesis.thinkingLevel ?? 'XHIGH'}) + Decisions API ${symbol}: ${synthesis.recommendedAction}`,
    });
    // Best-effort semantic memory capture via gemini-embedding-2
    void (async () => {
      try {
        const signature = buildMarketSetupSignature({
          ticker,
          indicators,
          signal,
          quantIntel: signal.quantIntel,
        });
        const emb = await embedSetupSignatureWithGemini({ text: signature, locale });
        if (emb.status === 'OK' && emb.embedding) {
          upsertRegimeMemory({
            id: `MEM-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
            symbol: ticker.symbol,
            exchange: ticker.exchange,
            marketType: ticker.marketType,
            regime: signal.marketRegime,
            direction: signal.direction,
            confluenceScore: signal.quantAlpha?.confluenceScore ?? signal.quantScore,
            outcomeStatus: positions.some((p) => p.symbol === ticker.symbol) ? 'OPEN' : 'ANALYZED',
            realizedNetUsd: null,
            rMultiple: null,
            summaryText: synthesis.executiveThesis
              ? `${signature} || THESIS=${synthesis.executiveThesis.slice(0, 220)}`
              : signature,
            embedding: emb.embedding,
            createdAtUtc: new Date().toISOString(),
          });
        }
      } catch {
        // non-blocking memory indexing
      }
    })();
  }
  res.json({ synthesis, signal });
});

async function buildAiLiveTools(params: {
  ticker: MarketTicker;
  locale: 'en' | 'vi';
}): Promise<{
  tools: CopilotToolExecutor;
  portfolio: ReturnType<typeof getPortfolioSummary>;
  positions: Position[];
  signal: TradingSignal | undefined;
  quantIntel: ReturnType<typeof computeQuantIntelligenceSnapshot> | null;
  indicators: ReturnType<typeof computeAllIndicators> | null;
}> {
  const { ticker, locale } = params;
  const [{ candles }, orderBook] = await Promise.all([
    marketFeed.getCandles(ticker.symbol, ticker.marketType, '1h', ticker.exchange).catch(() => ({ candles: [] as Candle[] })),
    marketFeed.getOrderBook(ticker.symbol, ticker.marketType, ticker.exchange).catch(() => ({
      symbol: ticker.symbol,
      exchange: ticker.exchange,
      timestampUtc: Date.now(),
      bids: [],
      asks: [],
      spreadBps: ticker.spreadBps,
      imbalanceRatio: 0,
      dataStatus: ticker.dataStatus,
    })),
  ]);
  const liveCandles = getLiveStitchedCandles(candles, ticker, '1h');
  const { portfolio, positions } = syncPortfolioAndPositions();
  const riskConfig = getRiskConfig();
  const signal = findMatchingSignal(getSignals(40), ticker) ?? undefined;
  const indicators = liveCandles.length >= 15 ? computeAllIndicators(liveCandles) : null;
  const aiConfluence = indicators
    ? computeAdaptiveConfluenceLiveSnapshot({
        candles: liveCandles,
        indicators,
        regime: detectMarketRegime(indicators, ticker.lastPrice, ticker.volatility24hPct),
        marketType: ticker.marketType,
        orderBook,
      })
    : null;
  const aiDerivedRr =
    signal && signal.riskReward > 0
      ? signal.riskReward
      : aiConfluence && aiConfluence.stopAtrMult > 0
        ? Math.max(riskConfig.minRiskReward, Number((aiConfluence.tpAtrMult / aiConfluence.stopAtrMult).toFixed(2)))
        : Math.max(1.6, riskConfig.minRiskReward);
  const aiDerivedWinProb =
    signal?.quantIntel?.conformal?.calibratedWinProbPct
      ? Math.max(0.25, Math.min(0.75, signal.quantIntel.conformal.calibratedWinProbPct / 100))
      : aiConfluence
        ? Math.max(0.25, Math.min(0.72, 0.36 + ((aiConfluence.confluenceScore - 50) / 100) * 0.34))
        : 0.45;
  const aiSpotOiCtx =
    liveCandles.length >= 15
      ? await resolveSpotAndDerivativeContext({
          ticker,
          symbol: ticker.symbol,
          marketType: ticker.marketType,
          exchange: ticker.exchange,
          interval: '1h',
          primaryCandles: liveCandles,
        })
      : null;
  const quantIntel =
    liveCandles.length >= 15
      ? computeQuantIntelligenceSnapshot({
          candles: liveCandles,
          orderBook,
          orderBookHistory: aiSpotOiCtx?.orderBookHistory,
          recentTrades: aiSpotOiCtx?.recentTrades,
          positioningHistory: aiSpotOiCtx?.positioningHistory,
          ticker,
          allTickers: marketFeed.getTickers(),
          spotCandles: aiSpotOiCtx?.spotCandles,
          spotTicker: aiSpotOiCtx?.spotTicker,
          derivCandles: aiSpotOiCtx?.derivCandles,
          derivTicker: aiSpotOiCtx?.derivTicker,
          oiHistory: aiSpotOiCtx?.oiHistory,
          btcCandles: aiSpotOiCtx?.btcCandles,
          btcTicker: aiSpotOiCtx?.btcTicker,
          htfAlignment: aiConfluence?.htfAlignment ?? 'NEUTRAL',
          closedOutcomes: getClosedTradeOutcomes(60),
          winProbability: aiDerivedWinProb,
          riskReward: aiDerivedRr,
          riskConfig,
          accountEquityUsd: portfolio.totalEquityUsd,
        })
      : null;

  const tools: CopilotToolExecutor = {
    getLiveMarketSnapshot: (reqSym) => {
      const target =
        (reqSym ? marketFeed.getTicker(reqSym, ticker.marketType) : null) ??
        (reqSym ? marketFeed.getTicker(reqSym) : null) ??
        ticker;
      return {
        symbol: target.symbol,
        exchange: target.exchange,
        marketType: target.marketType,
        lastPrice: target.lastPrice,
        change24hPct: target.change24hPct,
        volume24hUsd: target.volume24hUsd,
        spreadBps: target.spreadBps,
        fundingRatePct: target.fundingRatePct,
        liquidityScore: target.liquidityScore,
        regime: target.regime,
        rsi14: target.rsi14,
        orderBookImbalancePct: Number((orderBook.imbalanceRatio * 100).toFixed(2)),
        dataStatus: target.dataStatus,
      };
    },
    getQuantMicrostructure: () => ({
      symbol: ticker.symbol,
      quantIntel,
      signalSummary: signal
        ? {
            direction: signal.direction,
            state: signal.state,
            confidenceScore: signal.confidenceScore,
            expectedValueR: signal.expectedValueR,
            riskReward: signal.riskReward,
            htfAlignment: signal.htfAlignment,
          }
        : null,
    }),
    getPortfolioRiskState: () => ({
      tradingMode: getTradingMode(),
      portfolio,
      openPositionsCount: positions.length,
      openPositions: positions.map((p) => ({
        symbol: p.symbol,
        side: p.side,
        leverage: p.leverage,
        unrealizedPnlUsd: p.unrealizedPnlUsd,
        stopLoss: p.stopLoss,
        takeProfit: p.takeProfit,
      })),
      riskLimits: {
        maxRiskPerTradePct: riskConfig.maxRiskPerTradePct,
        maxLeverage: riskConfig.maxLeverage,
        maxDrawdownPct: riskConfig.maxDrawdownPct,
        allowMartingale: riskConfig.allowMartingale,
      },
    }),
    findSimilarHistoricalSetups: async (reqSym) => {
      const stored = getRegimeMemoriesWithVectors(200);
      if (stored.length === 0) {
        return { status: 'EMPTY', totalIndexed: 0, matches: [] };
      }
      const target =
        (reqSym ? marketFeed.getTicker(reqSym, ticker.marketType) : null) ??
        (reqSym ? marketFeed.getTicker(reqSym) : null) ??
        ticker;
      const sigText = buildMarketSetupSignature({
        ticker: target,
        indicators: target.symbol === ticker.symbol ? indicators : null,
        signal: target.symbol === ticker.symbol ? signal : null,
        quantIntel: target.symbol === ticker.symbol ? quantIntel : null,
      });
      const emb = await embedSetupSignatureWithGemini({ text: sigText, locale });
      if (emb.status !== 'OK' || !emb.embedding) {
        return {
          status: emb.status,
          errorMessage: emb.errorMessage,
          totalIndexed: stored.length,
          matches: [],
        };
      }
      const matches = rankSimilarMemoryRecords(emb.embedding, stored, {
        topK: 4,
        minSimilarity: 0.45,
      });
      return {
        status: 'OK',
        totalIndexed: stored.length,
        summary: summarizeAnalogEdge(matches),
        matches: matches.map((m) => ({
          symbol: m.symbol,
          regime: m.regime,
          direction: m.direction,
          similarityPct: m.similarityPct,
          outcomeStatus: m.outcomeStatus,
          rMultiple: m.rMultiple,
          createdAtUtc: m.createdAtUtc,
        })),
      };
    },
  };

  return { tools, portfolio, positions, signal, quantIntel, indicators };
}

app.get('/api/ai/memory', (_req, res) => {
  res.json({
    totalCount: countRegimeMemories(),
    memories: getRegimeMemories(24),
  });
});

app.post('/api/ai/memory/index', async (req, res) => {
  const symbol = String(req.body?.symbol || 'BTC/USDT');
  const marketType = (String(req.body?.marketType || 'PERPETUAL') as MarketType);
  const exchange = req.body?.exchange ? String(req.body.exchange) : undefined;
  const locale = req.body?.locale === 'en' ? 'en' : 'vi';

  const ticker =
    marketFeed.getTicker(symbol, marketType, exchange) ??
    (await marketFeed.activatePair(symbol, marketType, exchange));
  if (!ticker) {
    res.status(404).json({ error: `Không tìm thấy ${symbol}.` });
    return;
  }

  const ctx = await buildAiLiveTools({ ticker, locale });
  const signature = buildMarketSetupSignature({
    ticker,
    indicators: ctx.indicators,
    signal: ctx.signal,
    quantIntel: ctx.quantIntel,
  });

  const emb = await embedSetupSignatureWithGemini({ text: signature, locale });
  if (emb.status !== 'OK' || !emb.embedding) {
    res.json({
      status: emb.status,
      model: emb.model,
      errorMessage: emb.errorMessage,
      totalCount: countRegimeMemories(),
    });
    return;
  }

  const record = {
    id: `MEM-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    symbol: ticker.symbol,
    exchange: ticker.exchange,
    marketType: ticker.marketType,
    regime: ctx.signal?.marketRegime ?? ticker.regime,
    direction: ctx.signal?.direction ?? ('NO_TRADE' as const),
    confluenceScore: ctx.signal?.quantAlpha?.confluenceScore ?? ctx.signal?.quantScore ?? 0,
    outcomeStatus: ctx.positions.some((p) => p.symbol === ticker.symbol)
      ? ('OPEN' as const)
      : ('ANALYZED' as const),
    realizedNetUsd: null,
    rMultiple: null,
    summaryText: signature,
    createdAtUtc: new Date().toISOString(),
  };

  upsertRegimeMemory({ ...record, embedding: emb.embedding });
  res.json({
    status: 'OK',
    model: emb.model,
    dimensions: emb.dimensions,
    record,
    totalCount: countRegimeMemories(),
  });
});

app.post('/api/ai/memory/search', async (req, res) => {
  const symbol = String(req.body?.symbol || 'BTC/USDT');
  const marketType = (String(req.body?.marketType || 'PERPETUAL') as MarketType);
  const exchange = req.body?.exchange ? String(req.body.exchange) : undefined;
  const locale = req.body?.locale === 'en' ? 'en' : 'vi';

  const ticker =
    marketFeed.getTicker(symbol, marketType, exchange) ??
    (await marketFeed.activatePair(symbol, marketType, exchange));
  if (!ticker) {
    res.status(404).json({ error: `Không tìm thấy ${symbol}.` });
    return;
  }

  const stored = getRegimeMemoriesWithVectors(250);
  if (stored.length === 0) {
    res.json({
      status: 'OK',
      model: 'gemini-embedding-2',
      totalIndexed: 0,
      matches: [],
      summary: summarizeAnalogEdge([]),
    });
    return;
  }

  const ctx = await buildAiLiveTools({ ticker, locale });
  const signature = buildMarketSetupSignature({
    ticker,
    indicators: ctx.indicators,
    signal: ctx.signal,
    quantIntel: ctx.quantIntel,
  });

  const emb = await embedSetupSignatureWithGemini({ text: signature, locale });
  if (emb.status !== 'OK' || !emb.embedding) {
    res.json({
      status: emb.status,
      model: emb.model,
      errorMessage: emb.errorMessage,
      totalIndexed: stored.length,
      matches: [],
      summary: summarizeAnalogEdge([]),
    });
    return;
  }

  const matches = rankSimilarMemoryRecords(emb.embedding, stored, {
    topK: 6,
    minSimilarity: 0.4,
  });
  res.json({
    status: 'OK',
    model: emb.model,
    totalIndexed: stored.length,
    querySignature: signature,
    matches,
    summary: summarizeAnalogEdge(matches),
  });
});

app.post('/api/ai/briefing-tts', async (req, res) => {
  const symbol = String(req.body?.symbol || 'BTC/USDT');
  const marketType = (String(req.body?.marketType || 'PERPETUAL') as MarketType);
  const exchange = req.body?.exchange ? String(req.body.exchange) : undefined;
  const locale = req.body?.locale === 'en' ? 'en' : 'vi';
  const thesisText = req.body?.thesisText ? String(req.body.thesisText) : undefined;
  const rawVoice = String(req.body?.voiceName || 'Kore');
  const voiceName = (['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'].includes(rawVoice)
    ? rawVoice
    : 'Kore') as 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

  const ticker =
    marketFeed.getTicker(symbol, marketType, exchange) ??
    (await marketFeed.activatePair(symbol, marketType, exchange));
  if (!ticker) {
    res.status(404).json({ error: `Không tìm thấy ${symbol}.` });
    return;
  }

  const signal = findMatchingSignal(getSignals(40), ticker) ?? null;
  const briefing = await generateMarketBriefingAudio({
    ticker,
    signal,
    thesisText,
    locale,
    voiceName,
  });
  res.json({ briefing });
});

app.post('/api/ai/copilot/stream', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  const symbol = String(req.body?.symbol || 'BTC/USDT');
  const marketType = (String(req.body?.marketType || 'PERPETUAL') as MarketType);
  const exchange = req.body?.exchange ? String(req.body.exchange) : undefined;
  const locale = req.body?.locale === 'en' ? 'en' : 'vi';
  const history = Array.isArray(req.body?.history)
    ? (req.body.history as Array<{ role: 'user' | 'model'; text: string }>)
    : [];

  if (!question) {
    res.status(400).json({ error: locale === 'en' ? 'Question is required.' : 'Vui lòng nhập câu hỏi.' });
    return;
  }

  const ticker =
    marketFeed.getTicker(symbol, marketType, exchange) ??
    (await marketFeed.activatePair(symbol, marketType, exchange));
  if (!ticker) {
    res.status(404).json({ error: `Symbol ${symbol} unavailable.` });
    return;
  }

  const ctx = await buildAiLiveTools({ ticker, locale });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  await streamQuantCopilot({
    question,
    symbol: ticker.symbol,
    marketType: ticker.marketType,
    exchange: ticker.exchange,
    locale,
    history,
    contextSnapshot: {
      ticker,
      portfolio: ctx.portfolio,
      positions: ctx.positions,
      signal: ctx.signal,
      quantIntel: ctx.quantIntel,
    },
    tools: ctx.tools,
    handlers: {
      onMeta: (meta) => sendEvent({ type: 'meta', ...meta }),
      onToolCall: (tool) => sendEvent({ type: 'tool', ...tool }),
      onDelta: (text) => sendEvent({ type: 'delta', text }),
      onDone: (payload) => {
        sendEvent({ type: 'done', ...payload });
        res.end();
      },
      onError: (err) => {
        sendEvent({ type: 'error', ...err });
        res.end();
      },
    },
  });
});

// --- Autonomous 9-Gate Auto-Execution Engine ---

const persistedAutoState = getAutoExecutionRuntimeState();

const autoExecRuntime: {
  cycleInProgress: boolean;
  lastCycleAtMs: number | null;
  lastScanDurationMs: number | null;
  lastSummary: string;
  recentExecutionTimestampsMs: number[];
  symbolCooldowns: Record<string, number>;
  recentActivity: AutoExecutionActivityEntry[];
  autoTradesTotalCount: number;
  broadcastAutoStatus: (() => void) | null;
  broadcastStateSync: ((reason: string) => void) | null;
  getConnectedDevicesCount: (() => number) | null;
  replenishTimer: ReturnType<typeof setTimeout> | null;
  workerHeartbeatMs: number | null;
  lastSchedulerError: string | null;
} = {
  cycleInProgress: false,
  lastCycleAtMs: persistedAutoState.lastCycleAtUtc
    ? Date.parse(persistedAutoState.lastCycleAtUtc) || null
    : null,
  lastScanDurationMs: persistedAutoState.lastScanDurationMs,
  lastSummary: persistedAutoState.lastSummary,
  recentExecutionTimestampsMs: [...persistedAutoState.hourlyTradeTimestamps],
  symbolCooldowns: { ...persistedAutoState.symbolCooldowns },
  recentActivity: [],
  autoTradesTotalCount: persistedAutoState.autoTradesTotalCount,
  broadcastAutoStatus: null,
  broadcastStateSync: null,
  getConnectedDevicesCount: null,
  replenishTimer: null,
  workerHeartbeatMs: null,
  lastSchedulerError: null,
};

function persistAutoRuntimeState(): void {
  saveAutoExecutionRuntimeState({
    lastCycleAtUtc: autoExecRuntime.lastCycleAtMs
      ? new Date(autoExecRuntime.lastCycleAtMs).toISOString()
      : null,
    lastScanDurationMs: autoExecRuntime.lastScanDurationMs,
    lastSummary: autoExecRuntime.lastSummary,
    autoTradesTotalCount: autoExecRuntime.autoTradesTotalCount,
    hourlyTradeTimestamps: autoExecRuntime.recentExecutionTimestampsMs.slice(-100),
    symbolCooldowns: autoExecRuntime.symbolCooldowns,
  });
}

let isBroadcastingTick = false;

export function clearAutonomousReplenishmentTimer(): void {
  if (autoExecRuntime.replenishTimer) {
    clearTimeout(autoExecRuntime.replenishTimer);
    autoExecRuntime.replenishTimer = null;
  }
}

function scheduleAutonomousReplenishment(delayMs = 1800): void {
  clearAutonomousReplenishmentTimer();
  if (process.env.OMNISENT_SKIP_LISTEN === '1') return;
  autoExecRuntime.replenishTimer = setTimeout(() => {
    autoExecRuntime.replenishTimer = null;
    const cfg = getAutoExecutionConfig();
    const mode = getTradingMode();
    if (!cfg.enabled || (mode !== 'FULL_AUTO' && mode !== 'SEMI_AUTO')) return;
    void runAutonomousExecutionCycle('SCHEDULER');
  }, delayMs);
  autoExecRuntime.replenishTimer.unref?.();
}

function pruneAndCountHourlyTrades(nowMs = Date.now()): number {
  const cutoff = nowMs - 3_600_000;
  autoExecRuntime.recentExecutionTimestampsMs = autoExecRuntime.recentExecutionTimestampsMs.filter(
    (ts) => ts >= cutoff,
  );
  return autoExecRuntime.recentExecutionTimestampsMs.length;
}

function recordAutoActivity(entry: Omit<AutoExecutionActivityEntry, 'id' | 'timestampUtc'>): void {
  const item: AutoExecutionActivityEntry = {
    id: `ACT-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    timestampUtc: new Date().toISOString(),
    ...entry,
  };
  autoExecRuntime.recentActivity = [item, ...autoExecRuntime.recentActivity].slice(0, 25);
}

function buildCachedCandlesBySymbol(positions: Position[]): Record<string, Candle[]> {
  const syms = Array.from(
    new Set([...positions.map((p) => p.symbol), 'BTC/USDT', 'ETH/USDT', 'SOL/USDT']),
  ).slice(0, 5);
  const out: Record<string, Candle[]> = {};
  for (const sym of syms) {
    const pos = positions.find((p) => p.symbol === sym);
    const tkr = marketFeed.getTicker(sym, pos?.marketType ?? 'PERPETUAL', pos?.exchange);
    const cached = marketFeed.peekCachedCandles(
      sym,
      pos?.marketType ?? tkr?.marketType ?? 'PERPETUAL',
      '1h',
      pos?.exchange ?? tkr?.exchange,
    );
    if (cached.length > 0) out[sym] = cached;
  }
  return out;
}

function executeRiskVerifiedPaperOrder(params: {
  orderReq: OrderRequest;
  riskConfig?: RiskConfig;
  riskContext?: import('./src/engine/types.ts').RiskContext;
  riskCheck: RiskCheckResult;
  markPrice: number;
  actor: string;
  auditAction: string;
  smartPlan?: import('./src/engine/types.ts').SmartExecutionRoutePlan;
}): {
  orderId: string;
  position: Position;
  execPrice: number;
  feeUsd: number;
  lifecycleState: string;
  smartPlan?: import('./src/engine/types.ts').SmartExecutionRoutePlan;
} {
  const { orderReq, markPrice, actor, auditAction, smartPlan } = params;
  const portfolioState = getPortfolioSummary();
  const riskConfig = params.riskConfig ?? getRiskConfig();
  const riskContext = params.riskContext ?? {
    tradingMode: getTradingMode(),
    accountEquityUsd: portfolioState.totalEquityUsd,
    availableBalanceUsd: portfolioState.availableBalanceUsd,
    dailyPnlPct: portfolioState.dailyPnlPct,
    weeklyPnlPct: portfolioState.weeklyPnlPct,
    currentDrawdownPct: portfolioState.currentDrawdownPct,
    openPositions: getOpenPositions(),
    recentIdempotencyKeys: getRecentIdempotencyKeys(200),
  };

  const existingSameKey = getOrderByIdempotencyKeys([orderReq.idempotencyKey]);
  if (existingSameKey && existingSameKey.status !== 'REJECTED') {
    throw new Error(
      `Idempotency key "${orderReq.idempotencyKey}" đã được thực thi trước đó (Order ${existingSameKey.id}).`,
    );
  }

  const fill = paperExecutionAdapter.executeOrder({
    orderRequest: {
      ...orderReq,
      requireFreshTimestamp: orderReq.requireFreshTimestamp ?? true,
    },
    riskConfig,
    riskContext,
    actor,
    smartPlan,
  });

  if (!fill.ok || !fill.position) {
    releaseRejectedIdempotencyKey(fill.orderRecord.idempotencyKey);
    insertOrder(fill.orderRecord);
    for (const evt of fill.events) {
      appendOrderStateEvent(evt);
    }
    throw new Error(fill.error || 'Paper Simulated Execution Adapter rejected order.');
  }

  const finalPosition: Position = {
    ...fill.position,
    markPrice:
      Number.isFinite(markPrice) && markPrice > 0 ? markPrice : fill.executedPrice,
  };

  releaseRejectedIdempotencyKey(fill.orderRecord.idempotencyKey);
  openPositionAtomically({
    order: fill.orderRecord,
    position: finalPosition,
    feeUsd: fill.feeUsd,
    auditActor: actor,
    auditAction,
    auditDetails: `Khớp lệnh PAPER_SIMULATOR ${orderReq.side} ${fill.executedQty} ${orderReq.symbol} @ $${fill.executedPrice} (R:R ${fill.riskCheck.riskRewardRatio}, Fee $${fill.feeUsd}${fill.smartPlan?.routeMode === 'SMART_SLICED' ? `, SmartSliced ${fill.smartPlan.sliceCount}x` : ''}).`,
  });
  for (const evt of fill.events) {
    appendOrderStateEvent(evt);
  }
  marketFeed.setPinnedPairs(getOpenPositions());
  notifyOrderEventAsync({
    action: 'OPENED',
    symbol: orderReq.symbol,
    side: orderReq.side,
    quantity: fill.executedQty,
    price: fill.executedPrice,
    venue: 'PAPER_SIMULATOR',
    exchange: orderReq.exchange,
  });

  return {
    orderId: fill.orderId,
    position: finalPosition,
    execPrice: fill.executedPrice,
    feeUsd: fill.feeUsd,
    lifecycleState: fill.lifecycleState,
    smartPlan: fill.smartPlan,
  };
}

function buildAutoExecutionStatus(): AutoExecutionEngineStatus {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  expireStaleAutoProposals(nowIso);
  const config = getAutoExecutionConfig();
  const tradingMode = getTradingMode();
  const tradesExecutedLastHour = pruneAndCountHourlyTrades(nowMs);

  const activeCooldowns: Record<string, string> = {};
  for (const [sym, untilMs] of Object.entries(autoExecRuntime.symbolCooldowns)) {
    if (untilMs > nowMs) {
      activeCooldowns[sym] = new Date(untilMs).toISOString();
    } else {
      delete autoExecRuntime.symbolCooldowns[sym];
    }
  }

  const engineRunning =
    config.enabled && (tradingMode === 'FULL_AUTO' || tradingMode === 'SEMI_AUTO');
  const nextCycleMs =
    engineRunning && autoExecRuntime.lastCycleAtMs
      ? autoExecRuntime.lastCycleAtMs + config.scanIntervalSeconds * 1000
      : engineRunning
        ? nowMs + config.scanIntervalSeconds * 1000
        : null;

  let schedulerState: AutoExecutionEngineStatus['schedulerState'] = 'WORKER_OFFLINE';
  if (autoExecRuntime.lastSchedulerError) {
    schedulerState = 'SCHEDULER_FAILED';
  } else if (isVercelRuntime) {
    const recentlyCycled =
      autoExecRuntime.lastCycleAtMs !== null &&
      nowMs - autoExecRuntime.lastCycleAtMs <= config.scanIntervalSeconds * 2 * 1000;
    schedulerState = !engineRunning
      ? 'SCHEDULER_PAUSED'
      : recentlyCycled
        ? 'SCHEDULER_ACTIVE'
        : 'WORKER_OFFLINE';
  } else if (!engineRunning) {
    schedulerState = 'SCHEDULER_PAUSED';
  } else if (autoExecRuntime.cycleInProgress) {
    schedulerState = 'SCHEDULER_ACTIVE';
  } else if (
    autoExecRuntime.workerHeartbeatMs !== null &&
    nowMs - autoExecRuntime.workerHeartbeatMs <= 35_000
  ) {
    schedulerState = 'WORKER_HEALTHY';
  } else {
    schedulerState = 'WORKER_OFFLINE';
  }

  return {
    config,
    tradingMode,
    engineRunning,
    cycleInProgress: autoExecRuntime.cycleInProgress,
    schedulerState,
    workerHeartbeatUtc: autoExecRuntime.workerHeartbeatMs
      ? new Date(autoExecRuntime.workerHeartbeatMs).toISOString()
      : null,
    lastSchedulerError: autoExecRuntime.lastSchedulerError,
    isServerlessRuntime: isVercelRuntime,
    lastCycleAtUtc: autoExecRuntime.lastCycleAtMs
      ? new Date(autoExecRuntime.lastCycleAtMs).toISOString()
      : null,
    nextCycleAtUtc: nextCycleMs ? new Date(nextCycleMs).toISOString() : null,
    lastScanDurationMs: autoExecRuntime.lastScanDurationMs,
    lastSummary: autoExecRuntime.lastSummary,
    tradesExecutedLastHour,
    autoTradesTotalCount: autoExecRuntime.autoTradesTotalCount,
    symbolCooldowns: activeCooldowns,
    recentActivity: autoExecRuntime.recentActivity,
    pendingProposals: getAutoProposals('PENDING', 15),
    strategyPruning: getLiveStrategyPruningReport(),
  };
}

async function runAutonomousExecutionCycle(
  trigger: 'SCHEDULER' | 'MANUAL_TRIGGER' | 'CRON_TRIGGER',
): Promise<AutoExecutionEngineStatus> {
  if (autoExecRuntime.cycleInProgress) {
    return buildAutoExecutionStatus();
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  expireStaleAutoProposals(nowIso);

  const config = getAutoExecutionConfig();
  const tradingMode = getTradingMode();

  if (tradingMode === 'EMERGENCY_STOP') {
    autoExecRuntime.lastSummary =
      'EMERGENCY_STOP đang kích hoạt — động cơ Auto-Execution tạm khóa toàn bộ lệnh mới.';
    if (trigger === 'MANUAL_TRIGGER') {
      recordAutoActivity({
        symbol: 'SYSTEM',
        exchange: 'ALL',
        side: 'NO_TRADE',
        action: 'BLOCKED',
        reason: autoExecRuntime.lastSummary,
      });
    }
    return buildAutoExecutionStatus();
  }

  if (
    (trigger === 'SCHEDULER' || trigger === 'CRON_TRIGGER') &&
    (!config.enabled || (tradingMode !== 'FULL_AUTO' && tradingMode !== 'SEMI_AUTO'))
  ) {
    return buildAutoExecutionStatus();
  }

  const lockOwner = `cycle_${crypto.randomUUID()}`;
  const distLock = await acquireDistributedLock('auto-exec-cycle', lockOwner, 30_000);
  if (!distLock.acquired) {
    autoExecRuntime.lastSummary = distLock.degraded
      ? `Chu kỳ Auto-Execution bị tạm khóa fail-closed (${distLock.reason ?? 'REDIS_DEGRADED'}).`
      : 'Chu kỳ Auto-Execution đang được instance khác thực thi (distributed lock active).';
    return buildAutoExecutionStatus();
  }

  autoExecRuntime.cycleInProgress = true;
  autoExecRuntime.workerHeartbeatMs = Date.now();
  autoExecRuntime.lastSchedulerError = null;
  const t0 = Date.now();
  const cycleEpoch = getLedgerEpoch();
  const isCycleCancelled = (): boolean => {
    if (getLedgerEpoch() !== cycleEpoch) return true;
    const liveMode = getTradingMode();
    if (liveMode === 'EMERGENCY_STOP') return true;
    if (trigger === 'SCHEDULER') {
      const liveCfg = getAutoExecutionConfig();
      if (!liveCfg.enabled || (liveMode !== 'FULL_AUTO' && liveMode !== 'SEMI_AUTO')) {
        return true;
      }
    }
    return false;
  };

  try {
    const effectiveEvalMode: TradingMode =
      tradingMode === 'ANALYSIS_ONLY' ? config.executionMode : tradingMode;

    const fullScan = await runFullMarketAlphaScan({
      scanMode: 'DEEP',
      marketType: 'ALL',
      minVolumeUsd: config.minVolume24hUsd,
      strategyFocus: 'HIGH_PROFIT_ALPHA',
      assetUniverse: 'CRYPTO',
      limit: 28,
    });

    const { portfolio, positions } = syncPortfolioAndPositions();
    const riskConfig = getRiskConfig();
    const strategyPruningReport = getLiveStrategyPruningReport();
    const recentIdempKeys = getRecentIdempotencyKeys(200);
    const candlesBySymbol: Record<string, Candle[]> = {};

    const candidateRaw = (fullScan.rankedRaw ?? []).slice(0, 16);
    await Promise.all([
      ...positions.map(async (p) => {
        if (candlesBySymbol[p.symbol]) return;
        const c = await marketFeed.getCandles(p.symbol, p.marketType, '1h', p.exchange).catch(() => null);
        if (c && c.candles.length > 0) candlesBySymbol[p.symbol] = c.candles;
      }),
      ...candidateRaw.map(async (item) => {
        if (candlesBySymbol[item.ticker.symbol]) return;
        const c = await marketFeed
          .getCandles(item.ticker.symbol, item.ticker.marketType, '1h', item.ticker.exchange)
          .catch(() => null);
        if (c && c.candles.length > 0) candlesBySymbol[item.ticker.symbol] = c.candles;
      }),
    ]);

    const survivalOrder = (status?: string) =>
      status === 'ELITE' ? 2 : status === 'PRUNED_LOSING' ? 0 : 1;
    let actionable = candidateRaw
      .filter((item) => item.signal.direction !== 'NO_TRADE' && item.signal.state === 'APPROVED')
      .sort((a, b) => {
        const tierDiff =
          survivalOrder(b.opp.backtestSurvivalStatus) - survivalOrder(a.opp.backtestSurvivalStatus);
        if (tierDiff !== 0) return tierDiff;
        if (b.opp.compositeAlphaScore !== a.opp.compositeAlphaScore) {
          return b.opp.compositeAlphaScore - a.opp.compositeAlphaScore;
        }
        return (b.opp.backtestProfitFactor ?? 0) - (a.opp.backtestProfitFactor ?? 0);
      });

    // Multi-Timeframe Tactical 15m + 1H Rescue Scout when 1H bar has 0 approved setups
    if (actionable.length === 0 && candidateRaw.length > 0) {
      const agents = getAgents();
      const tacticalPool = candidateRaw.slice(0, 10);
      const tacticalResults = await Promise.all(
        tacticalPool.map(async (item) => {
          try {
            const [res15m, orderBook] = await Promise.all([
              marketFeed.getCandles(item.ticker.symbol, item.ticker.marketType, '15m', item.ticker.exchange),
              marketFeed.getOrderBook(item.ticker.symbol, item.ticker.marketType, item.ticker.exchange),
            ]);
            if (res15m.candles.length < 30) return null;
            const candles1h = candlesBySymbol[item.ticker.symbol] ?? [];
            const tacticalSpotOiCtx = await resolveSpotAndDerivativeContext({
              ticker: item.ticker,
              symbol: item.ticker.symbol,
              marketType: item.ticker.marketType,
              exchange: item.ticker.exchange,
              interval: '15m',
              primaryCandles: res15m.candles,
            });
            const sig15m = runMultiAgentDecisionPipeline({
              ticker: item.ticker,
              candles: res15m.candles,
              htfCandles: candles1h,
              orderBook,
              orderBookHistory: tacticalSpotOiCtx.orderBookHistory,
              recentTrades: tacticalSpotOiCtx.recentTrades,
              positioningHistory: tacticalSpotOiCtx.positioningHistory,
              riskConfig,
              riskContext: {
                tradingMode: effectiveEvalMode,
                accountEquityUsd: portfolio.totalEquityUsd,
                availableBalanceUsd: portfolio.availableBalanceUsd,
                dailyPnlPct: portfolio.dailyPnlPct,
                weeklyPnlPct: portfolio.weeklyPnlPct,
                currentDrawdownPct: portfolio.currentDrawdownPct,
                openPositions: getOpenPositions(),
                recentIdempotencyKeys: recentIdempKeys,
              },
              agents,
              allTickers: marketFeed.getTickers(),
              spotCandles: tacticalSpotOiCtx.spotCandles,
              spotTicker: tacticalSpotOiCtx.spotTicker,
              derivCandles: tacticalSpotOiCtx.derivCandles,
              derivTicker: tacticalSpotOiCtx.derivTicker,
              oiHistory: tacticalSpotOiCtx.oiHistory,
              btcCandles: tacticalSpotOiCtx.btcCandles,
              btcTicker: tacticalSpotOiCtx.btcTicker,
              closedOutcomes: getClosedTradeOutcomes(60),
              strategyPruningReport,
            });
            if (sig15m.direction === 'NO_TRADE' || sig15m.state !== 'APPROVED') return null;
            const tacticalSignal: TradingSignal = {
              ...sig15m,
              timeHorizon: '15m Tactical · 1H HTF',
            };
            const tacticalOpp = buildDeepVerifiedOpportunity({
              stage1: {
                ...item.opp,
                deepVerified: false,
              },
              signal: tacticalSignal,
              backtest: null,
            });
            return {
              ...item,
              signal: tacticalSignal,
              opp: {
                ...tacticalOpp,
                reasoningSummary: `[15m+1H] ${sig15m.reasoningSummary}`,
              },
            };
          } catch {
            return null;
          }
        }),
      );
      actionable = tacticalResults.filter((r): r is NonNullable<typeof r> => Boolean(r));
    }

    let executedCount = 0;
    let proposedCount = 0;
    const slotCap = Math.min(config.maxSimultaneousAutoPositions, riskConfig.maxOpenPositions);
    const desiredActiveSlots = config.maintainActivePositions
      ? Math.min(slotCap, Math.max(1, config.targetActivePositions))
      : 1;

    const executeOrStageCandidate = async (
      item: (typeof actionable)[number],
      allowTacticalFallback: boolean,
    ): Promise<'EXECUTED' | 'PROPOSED' | 'SKIPPED'> => {
      const currentOpen = getOpenPositions();
      const hourlyCount = pruneAndCountHourlyTrades(Date.now());
      const latestPortfolio = syncPortfolioAndPositions().portfolio;
      const evalResult = evaluateAutoExecutionCandidate({
        config,
        tradingMode: effectiveEvalMode,
        opportunity: item.opp,
        ticker: item.ticker,
        signal: item.signal,
        riskConfig,
        portfolio: latestPortfolio,
        openPositions: currentOpen,
        candlesBySymbol,
        tradesExecutedLastHour: hourlyCount,
        cooldownUntilMs: autoExecRuntime.symbolCooldowns[item.ticker.symbol] ?? 0,
        recentIdempotencyKeys: getRecentIdempotencyKeys(200),
        allowTacticalFallback,
        strategyPruningReport,
        liveCalibrationProfile: getLiveCalibrationProfile(),
        nowMs: Date.now(),
      });

      if (!evalResult.passed) {
        if (!allowTacticalFallback) {
          recordAutoActivity({
            symbol: item.ticker.symbol,
            exchange: item.ticker.exchange,
            side: item.signal.direction,
            action: 'SKIPPED',
            reason: evalResult.gateFailures[0] || 'Không đạt đủ 9 màng lọc định lượng.',
            alphaScore: item.opp.compositeAlphaScore,
            expectedValueR: item.opp.expectedValueR,
            tier: 'CORE_9_GATE',
          });
        }
        return 'SKIPPED';
      }

      saveSignal(item.signal);

      if (isCycleCancelled()) {
        return 'SKIPPED';
      }

      if (config.executionMode === 'FULL_AUTO' && effectiveEvalMode === 'FULL_AUTO') {
        if (getTradingMode() === 'ANALYSIS_ONLY') {
          autoExecRuntime.lastSummary = `Tìm thấy ${item.ticker.symbol} đạt chuẩn — đang ở ANALYSIS_ONLY nên giữ nguyên tắc không khớp lệnh.`;
          return 'SKIPPED';
        }

        const liveTicker = await refreshFreshTickerForExecution(
          item.ticker.symbol,
          item.ticker.marketType,
          item.ticker.exchange,
        );
        if (isCycleCancelled()) {
          return 'SKIPPED';
        }
        const minRrFloor =
          evalResult.executionTier === 'CORE_9_GATE'
            ? Math.max(config.minRiskReward, riskConfig.minRiskReward)
            : riskConfig.minRiskReward;
        const requote = validateLiveRequotedAutoOrder({
          orderRequest: evalResult.orderRequest,
          liveTicker,
          referenceEntryPrice: item.ticker.lastPrice,
          minRiskReward: minRrFloor,
          maxDriftPct: 1.2,
          maxSpreadBps: 25,
          maxQuoteAgeMs: 15_000,
          nowMs: Date.now(),
        });
        if (!requote.ok) {
          recordAutoActivity({
            symbol: item.ticker.symbol,
            exchange: item.ticker.exchange,
            side: evalResult.orderRequest.side,
            action: 'SKIPPED',
            reason: requote.reason || 'Giá live biến động vượt ngưỡng an toàn trước khi khớp.',
            alphaScore: item.opp.compositeAlphaScore,
            expectedValueR: item.opp.expectedValueR,
            tier: evalResult.executionTier,
          });
          return 'SKIPPED';
        }

        const freshState = syncPortfolioAndPositions();
        const freshRiskContext = {
          tradingMode: effectiveEvalMode,
          accountEquityUsd: freshState.portfolio.totalEquityUsd,
          availableBalanceUsd: freshState.portfolio.availableBalanceUsd,
          dailyPnlPct: freshState.portfolio.dailyPnlPct,
          weeklyPnlPct: freshState.portfolio.weeklyPnlPct,
          currentDrawdownPct: freshState.portfolio.currentDrawdownPct,
          openPositions: freshState.positions,
          recentIdempotencyKeys: getRecentIdempotencyKeys(200),
        };
        const freshRiskCheck = evaluateOrderRisk(
          requote.updatedOrderRequest,
          riskConfig,
          freshRiskContext,
        );
        if (!freshRiskCheck.approved) {
          recordAutoActivity({
            symbol: item.ticker.symbol,
            exchange: item.ticker.exchange,
            side: requote.updatedOrderRequest.side,
            action: 'SKIPPED',
            reason: freshRiskCheck.reasons[0] || 'Risk Engine từ chối sau khi cập nhật giá live.',
            alphaScore: item.opp.compositeAlphaScore,
            expectedValueR: item.opp.expectedValueR,
            tier: evalResult.executionTier,
          });
          return 'SKIPPED';
        }

        const jobLock = acquireAutoJobLock({
          idempotencyKey: requote.updatedOrderRequest.idempotencyKey,
          lockOwner: 'AUTO_EXECUTION_ENGINE',
          leaseMs: 20_000,
          payload: {
            symbol: requote.updatedOrderRequest.symbol,
            marketType: requote.updatedOrderRequest.marketType,
            side: requote.updatedOrderRequest.side,
          },
        });
        if (!jobLock.acquired) {
          return 'SKIPPED';
        }

        let filled;
        try {
          filled = executeRiskVerifiedPaperOrder({
            orderReq: requote.updatedOrderRequest,
            riskConfig,
            riskContext: freshRiskContext,
            riskCheck: freshRiskCheck,
            markPrice: liveTicker!.lastPrice,
            actor: 'AUTO_EXECUTION_ENGINE',
            auditAction:
              evalResult.executionTier === 'CORE_9_GATE'
                ? 'AUTO_EXEC_ORDER_FILLED'
                : 'AUTO_PRECISION_ORDER_FILLED',
          });
          completeAutoJob(jobLock.jobId);
        } catch (execErr) {
          const reason = execErr instanceof Error ? execErr.message : 'Execution failed';
          failAutoJob(jobLock.jobId, reason);
          recordAutoActivity({
            symbol: item.ticker.symbol,
            exchange: item.ticker.exchange,
            side: requote.updatedOrderRequest.side,
            action: 'SKIPPED',
            reason,
            alphaScore: item.opp.compositeAlphaScore,
            expectedValueR: item.opp.expectedValueR,
            tier: evalResult.executionTier,
          });
          return 'SKIPPED';
        }

        const execNowMs = Date.now();
        autoExecRuntime.recentExecutionTimestampsMs.push(execNowMs);
        autoExecRuntime.autoTradesTotalCount += 1;
        autoExecRuntime.symbolCooldowns[item.ticker.symbol] =
          execNowMs + config.cooldownMinutesPerSymbol * 60_000;
        executedCount += 1;

        const tierLabel = evalResult.executionTier === 'CORE_9_GATE' ? '9-Gate Core' : 'Precision Continuity';
        const msg = `Auto FULL_AUTO [${tierLabel}] khớp ${requote.updatedOrderRequest.side} ${filled.position.quantity} ${item.ticker.symbol} @ $${filled.execPrice} (Alpha ${item.opp.compositeAlphaScore.toFixed(1)}, EV +${item.opp.expectedValueR.toFixed(2)}R, Risk ${evalResult.effectiveRiskPct}%).`;
        autoExecRuntime.lastSummary = msg;
        persistAutoRuntimeState();

        recordAutoActivity({
          symbol: item.ticker.symbol,
          exchange: item.ticker.exchange,
          side: requote.updatedOrderRequest.side,
          action: 'EXECUTED',
          reason: msg,
          alphaScore: item.opp.compositeAlphaScore,
          expectedValueR: item.opp.expectedValueR,
          tier: evalResult.executionTier,
        });
        appendAgentLog({
          agentId: 'EXECUTION_AGENT',
          level: 'INFO',
          message: msg,
        });
        syncPortfolioAndPositions({ eventTag: 'ORDER_FILLED', forceRecord: true });
        return 'EXECUTED';
      }

      // SEMI_AUTO mode: stage verified proposal for trader 1-click confirmation
      if (isCycleCancelled()) {
        return 'SKIPPED';
      }
      const existingPending = getAutoProposals('PENDING', 20).find(
        (p) =>
          p.symbol === item.ticker.symbol &&
          p.exchange === item.ticker.exchange &&
          p.side === evalResult.orderRequest.side,
      );
      if (!existingPending) {
        const propNow = Date.now();
        const proposal: AutoExecutionProposal = {
          id: `PROP-${propNow}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
          symbol: item.ticker.symbol,
          exchange: item.ticker.exchange,
          marketType: item.ticker.marketType,
          side: evalResult.orderRequest.side,
          entryPrice: item.ticker.lastPrice,
          stopLoss: evalResult.orderRequest.stopLoss,
          takeProfit: evalResult.orderRequest.takeProfit,
          leverage: evalResult.orderRequest.leverage,
          recommendedQuantity: evalResult.riskCheck.recommendedQuantity,
          recommendedRiskPct: evalResult.effectiveRiskPct,
          requiredMarginUsd: evalResult.riskCheck.requiredMarginUsd,
          confluenceScore: item.opp.confluenceScore,
          expectedValueR: item.opp.expectedValueR,
          riskReward: item.signal.riskReward,
          winProbabilityPct: Number((evalResult.winProbabilityEstimate * 100).toFixed(1)),
          compositeAlphaScore: item.opp.compositeAlphaScore,
          hurstRegime: item.signal.quantIntel?.hurst.regimeClass ?? 'TRENDING_PERSISTENT',
          orderFlowBias: item.signal.quantIntel?.microstructure.orderFlowBias ?? 'NEUTRAL',
          htfAlignment: item.opp.htfAlignment,
          maxSameSideCorrelation: evalResult.maxSameSideCorrelation,
          strategyName: evalResult.orderRequest.strategyName || 'Autonomous Alpha',
          reasoningSummary: item.opp.reasoningSummary,
          status: 'PENDING',
          createdAtUtc: new Date(propNow).toISOString(),
          expiresAtUtc: new Date(propNow + 30 * 60_000).toISOString(),
        };
        upsertAutoProposal(proposal);
        proposedCount += 1;

        recordAutoActivity({
          symbol: item.ticker.symbol,
          exchange: item.ticker.exchange,
          side: evalResult.orderRequest.side,
          action: 'PROPOSED',
          reason: `Đề xuất SEMI_AUTO: Alpha ${item.opp.compositeAlphaScore.toFixed(1)} · EV +${item.opp.expectedValueR.toFixed(2)}R · Win ${(evalResult.winProbabilityEstimate * 100).toFixed(0)}%.`,
          alphaScore: item.opp.compositeAlphaScore,
          expectedValueR: item.opp.expectedValueR,
          tier: evalResult.executionTier,
        });
        appendAuditLog({
          category: 'AGENT',
          severity: 'INFO',
          actor: 'AUTO_EXECUTION_ENGINE',
          action: 'SEMI_AUTO_PROPOSAL_STAGED',
          details: `Đề xuất SEMI_AUTO ${proposal.symbol} ${proposal.side} @ $${proposal.entryPrice} (Alpha ${proposal.compositeAlphaScore}).`,
        });
        return 'PROPOSED';
      }
      return 'SKIPPED';
    };

    if (actionable.length === 0) {
      autoExecRuntime.lastSummary = `Đã quét ${fullScan.response.deepEvaluatedCount} cặp 1H+4H+15m (${fullScan.response.breadth.totalScannedPairs} cặp toàn sàn): Chưa có setup đạt chuẩn Risk & Alpha.`;
      recordAutoActivity({
        symbol: fullScan.rankedRaw?.[0]?.ticker.symbol ?? 'MARKET',
        exchange: fullScan.rankedRaw?.[0]?.ticker.exchange ?? 'MULTI',
        side: 'NO_TRADE',
        action: 'SKIPPED',
        reason: 'Chưa có cặp nào đồng thời đạt Signal APPROVED trên khung 1H hoặc 15m.',
      });
    } else {
      const executedPairKeys = new Set<string>(
        getOpenPositions().map((p) => `${p.symbol.toUpperCase()}|${p.marketType}`),
      );
      // Pass 1: Strict 9-Gate Core Alpha across uncorrelated open slots
      for (const item of actionable) {
        if (config.executionMode === 'FULL_AUTO' && getOpenPositions().length >= desiredActiveSlots) break;
        if (config.executionMode === 'SEMI_AUTO' && proposedCount >= 2) break;
        const pairKey = `${item.ticker.symbol.toUpperCase()}|${item.ticker.marketType}`;
        if (executedPairKeys.has(pairKey)) continue;
        const outcome = await executeOrStageCandidate(item, false);
        if (outcome === 'EXECUTED') executedPairKeys.add(pairKey);
      }

      // Pass 2: Precision Continuity Tier (paused automatically on 2+ consecutive losses)
      if (
        config.maintainActivePositions &&
        strategyPruningReport.consecutivePortfolioLosses < 2 &&
        config.executionMode === 'FULL_AUTO' &&
        effectiveEvalMode === 'FULL_AUTO' &&
        tradingMode !== 'ANALYSIS_ONLY' &&
        getOpenPositions().length < desiredActiveSlots
      ) {
        for (const item of actionable) {
          if (getOpenPositions().length >= desiredActiveSlots) break;
          const pairKey = `${item.ticker.symbol.toUpperCase()}|${item.ticker.marketType}`;
          if (executedPairKeys.has(pairKey)) continue;
          const outcome = await executeOrStageCandidate(item, true);
          if (outcome === 'EXECUTED') executedPairKeys.add(pairKey);
        }
      }

      if (executedCount === 0 && proposedCount > 0) {
        autoExecRuntime.lastSummary = `Đã sàng lọc ${actionable.length} cơ hội và đưa ${proposedCount} đề xuất vào hàng đợi SEMI_AUTO chờ xác nhận.`;
      } else if (executedCount === 0 && proposedCount === 0) {
        const openCnt = getOpenPositions().length;
        autoExecRuntime.lastSummary =
          openCnt >= desiredActiveSlots
            ? `Đang duy trì ${openCnt}/${desiredActiveSlots} vị thế tối ưu — giám sát Trailing Stop & Take Profit.`
            : `Đã kiểm tra ${actionable.length} tín hiệu APPROVED nhưng chưa có setup vượt qua màng lọc định lượng.`;
      }
    }
  } catch (err) {
    const errMsg = redactSecrets(err instanceof Error ? err.message : 'Lỗi kết nối sàn');
    autoExecRuntime.lastSchedulerError = errMsg;
    autoExecRuntime.lastSummary = `Chu kỳ Auto-Execution tạm hoãn: ${errMsg}`;
    logStructuredEvent('WARN', 'AUTO_EXEC_CYCLE_ERROR', { trigger, message: errMsg });
  } finally {
    autoExecRuntime.cycleInProgress = false;
    autoExecRuntime.workerHeartbeatMs = Date.now();
    await releaseDistributedLock('auto-exec-cycle', lockOwner).catch(() => {});
    if (getLedgerEpoch() === cycleEpoch) {
      autoExecRuntime.lastCycleAtMs = Date.now();
      autoExecRuntime.lastScanDurationMs = Math.max(1, Date.now() - t0);
      persistAutoRuntimeState();
    }
    autoExecRuntime.broadcastAutoStatus?.();
  }

  return buildAutoExecutionStatus();
}

app.get('/api/auto-trade/status', requireTrader, (_req, res) => {
  res.json({ ...buildAutoExecutionStatus(), stateRevision: getStateRevision(), ledgerEpoch: getLedgerEpoch() });
});

app.post('/api/auto-trade/config', (req, res) => {
  const currentCfg = getAutoExecutionConfig();
  const clampedCfg = clampAutoExecutionConfig(req.body as Partial<AutoExecutionConfig>, currentCfg);
  const nextCfg = syncAutoConfigWithRiskConfig(clampedCfg, getRiskConfig());
  const currentMode = getTradingMode();

  if (nextCfg.enabled && currentMode === 'EMERGENCY_STOP') {
    res.status(400).json({
      error: 'Không thể bật Auto-Execution khi hệ thống đang ở EMERGENCY_STOP. Hãy khôi phục chế độ trước.',
    });
    return;
  }

  if (nextCfg.enabled && nextCfg.executionMode === 'FULL_AUTO') {
    const tickers = marketFeed.getTickers();
    const healthy = tickers.slice(0, 4).every((t) => validateTickerIntegrity(t).valid);
    if (!healthy) {
      res.status(400).json({
        error: 'Không thể kích hoạt FULL_AUTO khi dữ liệu thị trường Live Exchange chưa ổn định.',
      });
      return;
    }
  }

  saveAutoExecutionConfig(nextCfg);

  const resolvedMode = resolveTradingModeAfterAutoConfig(currentMode, nextCfg);
  if (resolvedMode !== currentMode) {
    setTradingMode(resolvedMode);
  }

  autoExecRuntime.lastSummary = nextCfg.enabled
    ? `Auto-Execution (${nextCfg.executionMode}) đã kích hoạt · Confluence ≥ ${nextCfg.minConfluenceScore} · EV ≥ +${nextCfg.minExpectedValueR}R.`
    : 'Đã tạm tắt động cơ Auto-Execution (Standby).';

  appendAuditLog({
    category: 'SYSTEM',
    severity: 'INFO',
    actor: 'USER',
    action: 'UPDATE_AUTO_EXEC_CONFIG',
    details: `Cập nhật Auto-Execution: enabled=${nextCfg.enabled}, mode=${nextCfg.executionMode}, minConf=${nextCfg.minConfluenceScore}, minEV=${nextCfg.minExpectedValueR}R, maxHr=${nextCfg.maxTradesPerHour}.`,
  });

  autoExecRuntime.broadcastAutoStatus?.();
  if (nextCfg.enabled) {
    scheduleAutonomousReplenishment(600);
  } else {
    clearAutonomousReplenishmentTimer();
  }
  res.json({
    ...buildAutoExecutionStatus(),
    tradingMode: getTradingMode(),
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.post('/api/auto-trade/cycle', async (_req, res) => {
  const status = await runAutonomousExecutionCycle('MANUAL_TRIGGER');
  const { portfolio, positions } = syncPortfolioAndPositions();
  autoExecRuntime.broadcastAutoStatus?.();
  res.json({
    status,
    portfolio,
    positions,
    signals: getSignals(20),
    orders: getOrders(50),
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.post('/api/auto-trade/cron', async (req, res) => {
  const configuredCronSecret = process.env.CRON_SECRET?.trim() ?? '';
  const bearer = extractBearerOrAdminToken(req.headers);
  const cronHeader =
    typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'].trim() : '';
  const suppliedCron = cronHeader || bearer;

  if (configuredCronSecret) {
    if (!timingSafeTokenEqual(configuredCronSecret, suppliedCron)) {
      res.status(401).json({ error: 'CRON_SECRET không hợp lệ hoặc bị thiếu.', code: 'CRON_AUTH_REQUIRED' });
      return;
    }
  } else {
    const auth = await verifySuppliedTokenDistributed(suppliedCron);
    const enforced = isAuthEnforced(hasClaimedAuthCredential);
    if (enforced && (!auth.authenticated || (auth.role !== 'TRADER' && auth.role !== 'SYSTEM_ADMIN'))) {
      res.status(401).json({ error: 'Yêu cầu xác thực để kích hoạt cron chu kỳ Auto-Execution.', code: 'AUTH_REQUIRED' });
      return;
    }
  }

  const status = await runAutonomousExecutionCycle('CRON_TRIGGER');
  if (isPostgresReplicationEnabled()) {
    await flushPgSyncQueue(2500).catch(() => null);
  }
  res.json({
    ok: true,
    schedulerState: status.schedulerState,
    status,
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.post('/api/auto-trade/proposals/:id/approve', async (req, res) => {
  const { id } = req.params;
  const proposal = getAutoProposals(undefined, 50).find((p) => p.id === id);
  if (!proposal || proposal.status !== 'PENDING') {
    res.status(404).json({ error: 'Đề xuất không tồn tại hoặc đã được xử lý/hết hạn.' });
    return;
  }

  const mode = getTradingMode();
  if (mode === 'EMERGENCY_STOP') {
    res.status(400).json({ error: 'EMERGENCY_STOP đang bật — không thể duyệt lệnh.' });
    return;
  }
  const cfgSnapshot = getAutoExecutionConfig();
  if (mode === 'ANALYSIS_ONLY') {
    setTradingMode(cfgSnapshot.enabled ? 'SEMI_AUTO' : 'PAPER');
  }

  const ticker = await refreshFreshTickerForExecution(
    proposal.symbol,
    proposal.marketType,
    proposal.exchange,
  );
  if (!ticker || ticker.lastPrice <= 0) {
    res.status(503).json({ error: 'Không lấy được giá LIVE_EXCHANGE hiện tại cho đề xuất này.' });
    return;
  }

  const { portfolio, positions } = syncPortfolioAndPositions();
  const existingPair = positions.find(
    (p) =>
      p.symbol.toUpperCase() === proposal.symbol.toUpperCase() &&
      p.marketType === proposal.marketType,
  );
  if (existingPair) {
    res.status(409).json({
      error: `Đã có vị thế ${existingPair.side} đang mở cho ${proposal.symbol} (${proposal.marketType}) — hủy trùng lặp.`,
      portfolio,
      positions,
      stateRevision: getStateRevision(),
      ledgerEpoch: getLedgerEpoch(),
    });
    return;
  }
  const riskConfig = getRiskConfig();
  const baseOrderReq: OrderRequest = {
    symbol: proposal.symbol,
    exchange: proposal.exchange,
    marketType: proposal.marketType,
    side: proposal.side,
    orderType: 'MARKET',
    entryPrice: ticker.lastPrice,
    stopLoss: proposal.stopLoss,
    takeProfit: proposal.takeProfit,
    leverage: proposal.leverage,
    riskPctOverride: proposal.recommendedRiskPct,
    strategyName: proposal.strategyName,
    idempotencyKey: `PROP-EXEC-${proposal.id}`,
    dataStatus: ticker.dataStatus,
    tradingStatus: ticker.tradingStatus,
    tickerTimestampUtc: ticker.timestampUtc,
    requireFreshTimestamp: true,
    nowMs: Date.now(),
  };

  const requote = validateLiveRequotedAutoOrder({
    orderRequest: baseOrderReq,
    liveTicker: ticker,
    referenceEntryPrice: proposal.entryPrice,
    minRiskReward: riskConfig.minRiskReward,
    maxDriftPct: 1.5,
    maxSpreadBps: 25,
    maxQuoteAgeMs: 15_000,
    nowMs: Date.now(),
  });
  if (!requote.ok) {
    res.status(400).json({
      error: requote.reason || 'Giá live đã thay đổi vượt ngưỡng an toàn cho đề xuất này.',
      portfolio,
      positions,
      stateRevision: getStateRevision(),
      ledgerEpoch: getLedgerEpoch(),
    });
    return;
  }

  const orderReq = requote.updatedOrderRequest;
  const riskContext = {
    tradingMode: getTradingMode(),
    accountEquityUsd: portfolio.totalEquityUsd,
    availableBalanceUsd: portfolio.availableBalanceUsd,
    dailyPnlPct: portfolio.dailyPnlPct,
    weeklyPnlPct: portfolio.weeklyPnlPct,
    currentDrawdownPct: portfolio.currentDrawdownPct,
    openPositions: positions,
    recentIdempotencyKeys: getRecentIdempotencyKeys(200),
  };

  const riskCheck = evaluateOrderRisk(orderReq, riskConfig, riskContext);

  if (!riskCheck.approved) {
    res.status(400).json({ error: riskCheck.reasons[0] || 'Risk Engine từ chối khớp đề xuất.' });
    return;
  }

  let filled;
  try {
    filled = executeRiskVerifiedPaperOrder({
      orderReq,
      riskConfig,
      riskContext,
      riskCheck,
      markPrice: ticker.lastPrice,
      actor: 'SEMI_AUTO_APPROVAL',
      auditAction: 'SEMI_AUTO_PROPOSAL_EXECUTED',
    });
  } catch (err) {
    const latest = syncPortfolioAndPositions();
    res.status(409).json({
      error: err instanceof Error ? redactSecrets(err.message) : 'Không thể khớp đề xuất do thay đổi trạng thái vị thế.',
      portfolio: latest.portfolio,
      positions: latest.positions,
      stateRevision: getStateRevision(),
      ledgerEpoch: getLedgerEpoch(),
    });
    return;
  }

  const cfg = getAutoExecutionConfig();
  const nowMs = Date.now();
  autoExecRuntime.recentExecutionTimestampsMs.push(nowMs);
  autoExecRuntime.autoTradesTotalCount += 1;
  autoExecRuntime.symbolCooldowns[proposal.symbol] =
    nowMs + cfg.cooldownMinutesPerSymbol * 60_000;

  upsertAutoProposal({
    ...proposal,
    status: 'EXECUTED',
    executedOrderId: filled.orderId,
  });

  const msg = `Đã duyệt SEMI_AUTO & khớp ${proposal.side} ${filled.position.quantity} ${proposal.symbol} @ $${filled.execPrice}.`;
  autoExecRuntime.lastSummary = msg;
  persistAutoRuntimeState();
  recordAutoActivity({
    symbol: proposal.symbol,
    exchange: proposal.exchange,
    side: proposal.side,
    action: 'EXECUTED',
    reason: msg,
    alphaScore: proposal.compositeAlphaScore,
    expectedValueR: proposal.expectedValueR,
  });

  const synced = syncPortfolioAndPositions({ eventTag: 'ORDER_FILLED', forceRecord: true });
  autoExecRuntime.broadcastAutoStatus?.();
  res.json({
    orderId: filled.orderId,
    executionVenue: 'PAPER_SIMULATOR',
    isSimulated: true,
    lifecycleState: filled.lifecycleState,
    status: buildAutoExecutionStatus(),
    portfolio: synced.portfolio,
    positions: synced.positions,
    pnlPoint: synced.latestPnlPoint,
    orders: getOrders(50),
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.post('/api/auto-trade/proposals/:id/reject', (req, res) => {
  const { id } = req.params;
  const proposal = getAutoProposals(undefined, 50).find((p) => p.id === id);
  if (!proposal || proposal.status !== 'PENDING') {
    res.status(404).json({ error: 'Đề xuất không tồn tại hoặc đã xử lý.' });
    return;
  }
  upsertAutoProposal({ ...proposal, status: 'REJECTED' });
  recordAutoActivity({
    symbol: proposal.symbol,
    exchange: proposal.exchange,
    side: proposal.side,
    action: 'SKIPPED',
    reason: 'Trader từ chối đề xuất SEMI_AUTO.',
    alphaScore: proposal.compositeAlphaScore,
  });
  appendAuditLog({
    category: 'ORDER',
    severity: 'INFO',
    actor: 'USER',
    action: 'SEMI_AUTO_PROPOSAL_REJECTED',
    details: `Từ chối đề xuất SEMI_AUTO ${proposal.symbol} ${proposal.side}.`,
  });
  res.json({ status: buildAutoExecutionStatus(), stateRevision: getStateRevision(), ledgerEpoch: getLedgerEpoch() });
});

app.post('/api/session/reset', (req, res) => {
  const requestedMode = req.body?.mode as TradingMode | undefined;
  const targetMode: TradingMode =
    requestedMode === 'ANALYSIS_ONLY' ||
    requestedMode === 'PAPER' ||
    requestedMode === 'SEMI_AUTO' ||
    requestedMode === 'FULL_AUTO'
      ? requestedMode
      : 'PAPER';

  clearAutonomousReplenishmentTimer();
  resetTradingSession(targetMode);
  autoExecRuntime.recentExecutionTimestampsMs = [];
  autoExecRuntime.symbolCooldowns = {};
  autoExecRuntime.recentActivity = [];
  autoExecRuntime.autoTradesTotalCount = 0;
  autoExecRuntime.lastCycleAtMs = null;
  autoExecRuntime.lastScanDurationMs = null;
  autoExecRuntime.lastSummary =
    targetMode === 'FULL_AUTO'
      ? 'Đã reset phiên làm việc ($100,000) — FULL_AUTO đang quét thị trường để mở lệnh tối ưu.'
      : `Đã reset phiên làm việc sạch ($100,000 · ${targetMode}).`;
  persistAutoRuntimeState();

  const { portfolio, positions } = syncPortfolioAndPositions();
  autoExecRuntime.broadcastAutoStatus?.();
  if (targetMode === 'FULL_AUTO' || targetMode === 'SEMI_AUTO') {
    scheduleAutonomousReplenishment(500);
  }
  res.json({
    ok: true,
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
    tradingMode: getTradingMode(),
    portfolio,
    positions,
    pnlHistory: getPnlHistory(360),
    orders: getOrders(50),
    signals: getSignals(20),
    agents: getAgents(),
    autoExecutionStatus: buildAutoExecutionStatus(),
  });
});

app.post('/api/run/smart', async (req, res) => {
  const runMode = String(req.body?.mode || 'SMART_SCAN_BEST') as
    | 'ANALYZE_SINGLE'
    | 'SMART_SCAN_BEST'
    | 'ANALYZE_AND_PAPER_EXECUTE';
  const requestedSymbol = String(req.body?.symbol || '');
  const requestedMarket = req.body?.marketType as MarketType | undefined;
  const includeGemini = Boolean(req.body?.includeGemini);

  const currentMode = getTradingMode();
  const riskConfig = getRiskConfig();
  const agents = getAgents();
  const { portfolio, positions } = syncPortfolioAndPositions();

  let allTickers = marketFeed.getTickers();
  if (allTickers.every((t) => t.lastPrice <= 0)) {
    await marketFeed.refreshFeed().catch(() => {});
    allTickers = marketFeed.getTickers();
  }
  let effectiveMode = currentMode;
  if (runMode === 'ANALYZE_AND_PAPER_EXECUTE' && currentMode === 'ANALYSIS_ONLY') {
    setTradingMode('PAPER');
    saveAutoExecutionConfig(syncAutoConfigWithTradingMode('PAPER', getAutoExecutionConfig()));
    effectiveMode = 'PAPER';
  }

  const recentIdempKeys = getRecentIdempotencyKeys();
  const smartRunT0 = Date.now();
  let evaluated: Array<{
    ticker: MarketTicker;
    signal: TradingSignal;
    opportunityScore: number;
  }> = [];
  let opportunities: SmartOpportunityCandidate[] = [];
  let fullScanResponse: FullMarketScanResponse | null = null;
  let scanCandidatesCount = 1;
  let totalUniverseScanned = marketFeed.getDirectoryCount();

  if (runMode === 'SMART_SCAN_BEST' || runMode === 'ANALYZE_AND_PAPER_EXECUTE') {
    // True Two-Stage Full-Market Scan across ALL multi-exchange indexed coins
    const fullScan = await runFullMarketAlphaScan({
      scanMode: 'DEEP',
      marketType: 'ALL',
      minVolumeUsd: 2_000_000,
      strategyFocus: 'HIGH_PROFIT_ALPHA',
      assetUniverse: 'CRYPTO',
      limit: 20,
    });
    fullScanResponse = fullScan.response;
    scanCandidatesCount = fullScan.response.deepEvaluatedCount || fullScan.response.stage1CandidatesCount;
    totalUniverseScanned = fullScan.response.breadth.totalScannedPairs;

    if (fullScan.bestRaw) {
      await marketFeed
        .activatePair(
          fullScan.bestRaw.ticker.symbol,
          fullScan.bestRaw.ticker.marketType,
          fullScan.bestRaw.ticker.exchange,
        )
        .catch(() => null);
    }

    opportunities = fullScan.response.opportunities.slice(0, 12).map((opp) => ({
      rank: opp.rank,
      symbol: opp.symbol,
      exchange: opp.exchange,
      marketType: opp.marketType,
      lastPrice: opp.lastPrice,
      change24hPct: opp.change24hPct,
      direction: opp.direction,
      state: opp.signalState === 'PRE_SCREEN' ? 'DETECTED' : opp.signalState,
      confidenceScore: opp.confluenceScore,
      confluenceScore: opp.confluenceScore,
      htfAlignment: opp.htfAlignment,
      riskReward: opp.riskReward,
      expectedValueR: opp.expectedValueR,
      opportunityScore: opp.compositeAlphaScore,
      reasoningSummary: opp.reasoningSummary,
    }));

    if (fullScan.bestRaw) {
      evaluated = [
        {
          ticker: fullScan.bestRaw.ticker,
          signal: fullScan.bestRaw.signal,
          opportunityScore: fullScan.response.opportunities[0]?.compositeAlphaScore ?? 0,
        },
      ];
    }
  } else {
    const requestedExchange = req.body?.exchange ? String(req.body.exchange) : undefined;
    const liveTickers = allTickers.filter((t) => t.lastPrice > 0 && t.dataStatus === 'LIVE_EXCHANGE');
    const primaryMatch = requestedSymbol
      ? (marketFeed.getTicker(requestedSymbol, requestedMarket, requestedExchange) ??
        (await marketFeed.activatePair(requestedSymbol, requestedMarket, requestedExchange)))
      : undefined;

    const candidateList: MarketTicker[] = [];
    const seenKeys = new Set<string>();
    const pushCandidate = (t?: MarketTicker | null) => {
      if (!t || t.lastPrice <= 0) return;
      const k = `${t.symbol}|${t.marketType}|${t.exchange}`;
      if (seenKeys.has(k)) return;
      seenKeys.add(k);
      candidateList.push(t);
    };

    pushCandidate(primaryMatch);
    if (requestedSymbol) {
      for (const alt of liveTickers.filter(
        (t) => t.symbol.toUpperCase() === requestedSymbol.toUpperCase(),
      )) {
        pushCandidate(alt);
      }
    }
    for (const live of [...liveTickers].sort((a, b) => b.volume24hUsd - a.volume24hUsd).slice(0, 6)) {
      pushCandidate(live);
    }

    if (candidateList.length === 0 && !primaryMatch && allTickers.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy thị trường khả dụng để chạy.' });
      return;
    }

    for (const candidate of candidateList) {
      const [{ candles }, htfRes, orderBook] = await Promise.all([
        marketFeed.getCandles(candidate.symbol, candidate.marketType, '1h', candidate.exchange),
        marketFeed
          .getCandles(candidate.symbol, candidate.marketType, '4h', candidate.exchange)
          .catch(() => ({ candles: [] })),
        marketFeed.getOrderBook(candidate.symbol, candidate.marketType, candidate.exchange),
      ]);
      if (candles.length === 0) continue;

      const liveCandles = getLiveStitchedCandles(candles, candidate, '1h');
      const smartSpotOiCtx = await resolveSpotAndDerivativeContext({
        ticker: candidate,
        symbol: candidate.symbol,
        marketType: candidate.marketType,
        exchange: candidate.exchange,
        interval: '1h',
        primaryCandles: liveCandles,
      });
      const sig = runMultiAgentDecisionPipeline({
        ticker: candidate,
        candles: liveCandles,
        htfCandles: htfRes.candles,
        orderBook,
        orderBookHistory: smartSpotOiCtx.orderBookHistory,
        recentTrades: smartSpotOiCtx.recentTrades,
        positioningHistory: smartSpotOiCtx.positioningHistory,
        riskConfig,
        riskContext: {
          tradingMode: effectiveMode,
          accountEquityUsd: portfolio.totalEquityUsd,
          availableBalanceUsd: portfolio.availableBalanceUsd,
          dailyPnlPct: portfolio.dailyPnlPct,
          weeklyPnlPct: portfolio.weeklyPnlPct,
          currentDrawdownPct: portfolio.currentDrawdownPct,
          openPositions: positions,
          recentIdempotencyKeys: recentIdempKeys,
        },
        agents,
        allTickers: marketFeed.getTickers(),
        spotCandles: smartSpotOiCtx.spotCandles,
        spotTicker: smartSpotOiCtx.spotTicker,
        derivCandles: smartSpotOiCtx.derivCandles,
        derivTicker: smartSpotOiCtx.derivTicker,
        oiHistory: smartSpotOiCtx.oiHistory,
        btcCandles: smartSpotOiCtx.btcCandles,
        btcTicker: smartSpotOiCtx.btcTicker,
        closedOutcomes: getClosedTradeOutcomes(60),
        analogMemorySummary: computeLocalRegimeAnalogSummary(candidate.symbol, candidate.regime),
        strategyPruningReport: getLiveStrategyPruningReport(),
      });
      const score = Number((sig.confidenceScore * 2 + (sig.expectedValueR ?? 0) * 40).toFixed(1));
      evaluated = [
        {
          ticker: candidate,
          signal: sig,
          opportunityScore: score,
        },
      ];
      opportunities = [
        {
          rank: 1,
          symbol: candidate.symbol,
          exchange: candidate.exchange,
          marketType: candidate.marketType,
          lastPrice: candidate.lastPrice,
          change24hPct: candidate.change24hPct,
          direction: sig.direction,
          state: sig.state,
          confidenceScore: sig.confidenceScore,
          confluenceScore: sig.quantAlpha?.confluenceScore ?? sig.quantScore,
          htfAlignment: sig.htfAlignment ?? 'NEUTRAL',
          riskReward: sig.riskReward,
          expectedValueR: sig.expectedValueR ?? 0,
          opportunityScore: score,
          reasoningSummary: sig.reasoningSummary,
        },
      ];
      break;
    }
  }

  const best = evaluated[0];
  if (!best) {
    res.status(503).json({ error: 'Chưa nhận được dữ liệu thực tế từ sàn để hoàn tất Smart Run.' });
    return;
  }

  const { ticker: chosenTicker, signal } = best;
  saveSignal(signal);

  const smartElapsedMs = Math.max(1, Date.now() - smartRunT0);
  const nowIso = new Date().toISOString();
  for (const ag of agents) {
    if (!ag.enabled) continue;
    const vote = signal.agentVotes.find((v) => v.agentId === ag.id);
    ag.lastActivityUtc = nowIso;
    ag.latencyMs = ag.id === 'MARKET_DATA' ? chosenTicker.latencyMs : smartElapsedMs;
    ag.evalCount = (ag.evalCount ?? 0) + 1;
    if (vote) {
      ag.lastOutput = `${chosenTicker.symbol}: ${vote.stance} (${vote.score}/100) — ${vote.rationale}`;
    } else if (ag.id === 'MASTER_ORCHESTRATOR') {
      ag.lastOutput = `Smart Run ${chosenTicker.symbol}: ${signal.direction} (${signal.confidenceScore}/100) · ${signal.state}`;
    }
    updateAgent(ag);
  }

  let autoExecuted = false;
  let executionMessage = 'Chỉ phân tích tín hiệu (không tự vào lệnh).';
  let executedOrderId: string | null = null;

  if (runMode === 'ANALYZE_AND_PAPER_EXECUTE') {
    if (effectiveMode === 'EMERGENCY_STOP') {
      executionMessage = 'EMERGENCY_STOP đang bật — Risk Engine khóa toàn bộ lệnh mới.';
    } else if (
      signal.state === 'APPROVED' &&
      signal.riskCheck.approved &&
      signal.direction !== 'NO_TRADE'
    ) {
      const liveTicker = await refreshFreshTickerForExecution(
        chosenTicker.symbol,
        chosenTicker.marketType,
        chosenTicker.exchange,
      );
      const idempotencyKey = `SMARTRUN-${signal.id}`;
      const baseOrderReq: OrderRequest = {
        symbol: chosenTicker.symbol,
        exchange: chosenTicker.exchange,
        marketType: chosenTicker.marketType,
        side: signal.direction,
        orderType: 'MARKET',
        executionRoute: signal.executionRoutePlan?.routeMode ?? 'DIRECT',
        entryPrice: liveTicker?.lastPrice ?? chosenTicker.lastPrice,
        stopLoss: signal.stopLoss,
        takeProfit: signal.takeProfitLevels[1] ?? signal.takeProfitLevels[0],
        leverage: signal.leverage,
        riskPctOverride: signal.recommendedRiskPct,
        strategyName: `Smart Run · ${signal.strategyName}`,
        idempotencyKey,
        dataStatus: liveTicker?.dataStatus ?? chosenTicker.dataStatus,
        tradingStatus: liveTicker?.tradingStatus ?? chosenTicker.tradingStatus,
        tickerTimestampUtc: liveTicker?.timestampUtc ?? chosenTicker.timestampUtc,
        requireFreshTimestamp: true,
        nowMs: Date.now(),
      };
      const requote = validateLiveRequotedAutoOrder({
        orderRequest: baseOrderReq,
        liveTicker: liveTicker ?? chosenTicker,
        referenceEntryPrice: chosenTicker.lastPrice,
        minRiskReward: riskConfig.minRiskReward,
        maxDriftPct: 1.5,
        maxSpreadBps: 25,
        maxQuoteAgeMs: 15_000,
        nowMs: Date.now(),
      });

      if (!requote.ok) {
        executionMessage = requote.reason || 'Giá live biến động vượt ngưỡng an toàn — giữ vốn.';
      } else {
        const orderReq = requote.updatedOrderRequest;
        const freshPortfolioState = syncPortfolioAndPositions();
        const smartRiskCtx = {
          tradingMode: effectiveMode,
          accountEquityUsd: freshPortfolioState.portfolio.totalEquityUsd,
          availableBalanceUsd: freshPortfolioState.portfolio.availableBalanceUsd,
          dailyPnlPct: freshPortfolioState.portfolio.dailyPnlPct,
          weeklyPnlPct: freshPortfolioState.portfolio.weeklyPnlPct,
          currentDrawdownPct: freshPortfolioState.portfolio.currentDrawdownPct,
          openPositions: freshPortfolioState.positions,
          recentIdempotencyKeys: getRecentIdempotencyKeys(200),
        };
        const riskCheck = evaluateOrderRisk(orderReq, riskConfig, smartRiskCtx);

        if (riskCheck.approved) {
          try {
            const filled = executeRiskVerifiedPaperOrder({
              orderReq,
              riskConfig,
              riskContext: smartRiskCtx,
              riskCheck,
              markPrice: (liveTicker ?? chosenTicker).lastPrice,
              actor: 'SMART_RUN',
              auditAction: 'SMART_RUN_PAPER_ORDER_FILLED',
            });

            const smartExecNow = Date.now();
            const autoCfg = getAutoExecutionConfig();
            autoExecRuntime.recentExecutionTimestampsMs.push(smartExecNow);
            autoExecRuntime.symbolCooldowns[chosenTicker.symbol] =
              smartExecNow + autoCfg.cooldownMinutesPerSymbol * 60_000;
            persistAutoRuntimeState();

            autoExecuted = true;
            executedOrderId = filled.orderId;
            executionMessage = `Đã khớp lệnh PAPER ${orderReq.side} ${filled.position.quantity} ${orderReq.symbol} @ $${filled.execPrice} qua Risk Engine.`;
          } catch (execErr) {
            executionMessage =
              execErr instanceof Error ? execErr.message : 'Không thể khớp lệnh Smart Run.';
          }
        } else {
          executionMessage = riskCheck.reasons[0] || 'Risk Engine từ chối mở lệnh.';
        }
      }
    } else {
      executionMessage = `Tín hiệu ở trạng thái ${signal.state} (${signal.direction}) — Risk Engine giữ vốn, không vào lệnh.`;
    }
  }

  let synthesis = null;
  if (includeGemini) {
    const smartLocale = req.body?.locale === 'en' ? 'en' : 'vi';
    const { candles } = await marketFeed.getCandles(chosenTicker.symbol, chosenTicker.marketType, '1h', chosenTicker.exchange);
    const liveCandles = getLiveStitchedCandles(candles, chosenTicker, '1h');
    const indicators = computeAllIndicators(liveCandles);
    synthesis = await synthesizeWithGemini({
      ticker: chosenTicker,
      indicators,
      signal,
      quantIntel: signal.quantIntel,
      locale: smartLocale,
    });
  }

  appendAgentLog({
    agentId: 'MASTER_ORCHESTRATOR',
    level: signal.state === 'APPROVED' ? 'INFO' : 'WARN',
    message: `Smart Run (${runMode}, ${scanCandidatesCount}/${totalUniverseScanned} cặp): Chọn ${chosenTicker.symbol} · ${signal.direction} (${signal.confidenceScore}/100) · ${executionMessage}`,
  });
  appendAuditLog({
    category: 'AGENT',
    severity: 'INFO',
    actor: 'SMART_RUN',
    action: runMode,
    details: `${chosenTicker.symbol}: ${signal.direction} (${signal.state}). ${executionMessage}`,
  });

  const synced = syncPortfolioAndPositions(
    autoExecuted ? { eventTag: 'ORDER_FILLED', forceRecord: true } : undefined,
  );
  if (autoExecuted || effectiveMode !== currentMode) {
    autoExecRuntime.broadcastAutoStatus?.();
  }
  res.json({
    signal,
    chosenSymbol: chosenTicker.symbol,
    chosenMarketType: chosenTicker.marketType,
    chosenExchange: chosenTicker.exchange,
    scanCandidatesCount,
    totalUniverseScanned,
    opportunities,
    fullScan: fullScanResponse,
    autoExecuted,
    executedOrderId,
    executionMessage,
    synthesis,
    tradingMode: getTradingMode(),
    portfolio: synced.portfolio,
    positions: synced.positions,
    pnlPoint: synced.latestPnlPoint,
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.get('/api/signals', (_req, res) => {
  res.json({ signals: getSignals(20) });
});

app.get('/api/portfolio', async (_req, res) => {
  const { portfolio, positions } = syncPortfolioAndPositions();
  const targetSymbols = Array.from(
    new Set([
      ...positions.map((p) => p.symbol),
      'BTC/USDT',
      'ETH/USDT',
      'SOL/USDT',
    ]),
  ).slice(0, 5);
  const candlesBySymbol: Record<string, Candle[]> = {};
  await Promise.all(
    targetSymbols.map(async (sym) => {
      const pos = positions.find((p) => p.symbol === sym);
      const tkr = marketFeed.getTicker(sym, pos?.marketType ?? 'PERPETUAL', pos?.exchange);
      const resCandles = await marketFeed
        .getCandles(sym, pos?.marketType ?? tkr?.marketType ?? 'PERPETUAL', '1h', pos?.exchange ?? tkr?.exchange)
        .catch(() => ({ candles: [] as Candle[] }));
      if (resCandles.candles.length > 0) {
        candlesBySymbol[sym] = resCandles.candles;
      }
    }),
  );
  const riskConfigNow = getRiskConfig();
  const correlationGuard = computePortfolioCorrelationGuard({
    positions,
    candlesBySymbol,
    portfolio,
    riskConfig: riskConfigNow,
  });

  res.json({
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
    portfolio,
    positions,
    pnlHistory: getPnlHistory(360),
    orders: getOrders(50),
    riskConfig: riskConfigNow,
    correlationGuard,
  });
});

app.post('/api/orders/preview', async (req, res) => {
  const body = req.body as Partial<OrderRequest>;
  const sym = String(body.symbol || 'BTC/USDT');
  const ticker = await refreshFreshTickerForExecution(sym, body.marketType, body.exchange);
  if (!ticker) {
    res.status(404).json({ error: 'Không tìm thấy cặp giao dịch.' });
    return;
  }

  const { portfolio, positions } = syncPortfolioAndPositions();
  const riskConfig = getRiskConfig();
  const orderType = body.orderType === 'LIMIT' || body.orderType === 'STOP' ? body.orderType : 'MARKET';
  const rawEntry = Number(body.entryPrice);
  const entryPrice =
    orderType === 'MARKET'
      ? ticker.lastPrice
      : Number.isFinite(rawEntry) && rawEntry > 0
        ? rawEntry
        : ticker.lastPrice;
  const rawSl = Number(body.stopLoss);
  const rawTp = Number(body.takeProfit);
  const rawLev = Number(body.leverage);
  const rawQty = Number(body.quantity);
  const executionRoute = body.executionRoute === 'SMART_SLICED' ? 'SMART_SLICED' : 'DIRECT';
  const orderReq: OrderRequest = {
    symbol: ticker.symbol,
    exchange: ticker.exchange,
    marketType: ticker.marketType,
    side: body.side === 'SHORT' ? 'SHORT' : 'LONG',
    orderType,
    entryPrice,
    stopLoss: Number.isFinite(rawSl) ? rawSl : 0,
    takeProfit: Number.isFinite(rawTp) ? rawTp : 0,
    leverage: Number.isFinite(rawLev) && rawLev > 0 ? rawLev : riskConfig.defaultLeverage,
    quantity: Number.isFinite(rawQty) && rawQty > 0 ? rawQty : undefined,
    strategyName: body.strategyName || 'Manual Discretionary',
    idempotencyKey: String(body.idempotencyKey || `PREVIEW-${Date.now()}`),
    dataStatus: ticker.dataStatus,
    tradingStatus: ticker.tradingStatus,
    tickerTimestampUtc: ticker.timestampUtc,
    requireFreshTimestamp: true,
    nowMs: Date.now(),
    executionRoute,
  };

  const check = evaluateOrderRisk(orderReq, riskConfig, {
    tradingMode: getTradingMode(),
    accountEquityUsd: portfolio.totalEquityUsd,
    availableBalanceUsd: portfolio.availableBalanceUsd,
    dailyPnlPct: portfolio.dailyPnlPct,
    weeklyPnlPct: portfolio.weeklyPnlPct,
    currentDrawdownPct: portfolio.currentDrawdownPct,
    openPositions: positions,
    recentIdempotencyKeys: [], // preview ignores idempotency uniqueness
  });

  const book = await marketFeed.getOrderBook(ticker.symbol, ticker.marketType, ticker.exchange).catch(() => null);
  const cachedCandles = marketFeed.peekCachedCandles(ticker.symbol, ticker.marketType, '1h', ticker.exchange);
  const quantV2 = cachedCandles.length >= 16
    ? computeQuantAlgorithmsV2Snapshot({ candles: cachedCandles, orderBook: book, ticker })
    : null;
  const smartExecutionPlan = computeSmartExecutionRoutePlan({
    orderRequest: {
      symbol: orderReq.symbol,
      marketType: orderReq.marketType,
      side: orderReq.side,
      orderType: orderReq.orderType,
      entryPrice: orderReq.entryPrice,
      quantity: check.recommendedQuantity,
    },
    orderBook: book,
    quantV2,
    requestedRoute: executionRoute,
  });

  res.json({ riskCheck: check, order: orderReq, smartExecutionPlan });
});

app.get('/api/orders/:id/events', (req, res) => {
  const orderId = String(req.params.id || '').trim();
  if (!orderId) {
    res.status(400).json({ error: 'Order ID is required.' });
    return;
  }
  res.json({
    orderId,
    events: getOrderStateEvents(orderId),
  });
});

app.get('/api/execution/reconcile', (_req, res) => {
  const { portfolio, positions } = syncPortfolioAndPositions({ skipSnapshotWriteIfUnchanged: true });
  const orders = getOrders(100);
  res.json(
    reconcileExecutionState({
      portfolio,
      positions,
      orders,
      tickers: marketFeed.getTickers(),
    }),
  );
});

app.post('/api/execution/reconcile', (req, res) => {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'RISK_OFFICER';
  const { portfolio, positions } = syncPortfolioAndPositions({ forceRecord: false });
  const orders = getOrders(100);
  const report = reconcileExecutionState({
    portfolio,
    positions,
    orders,
    tickers: marketFeed.getTickers(),
  });
  appendAuditLog({
    category: 'RISK',
    severity: report.status === 'CLEAN' ? 'INFO' : 'WARNING',
    actor,
    action: 'EXECUTION_RECONCILIATION',
    details: `${report.status}: delta=$${report.equityDeltaUsd}, open=${report.openPositionsCount}, reconRequired=${report.reconciliationRequiredOrderIds.length}.`,
  });
  res.json(report);
});

app.post('/api/orders', async (req, res) => {
  const body = req.body as Partial<OrderRequest>;
  const sym = String(body.symbol || '');
  const ticker = await refreshFreshTickerForExecution(sym, body.marketType, body.exchange);
  if (!ticker) {
    res.status(404).json({ error: 'Không tìm thấy cặp giao dịch hợp lệ.' });
    return;
  }

  const quoteHealth = validateLiveQuoteTick({
    lastPrice: ticker.lastPrice,
    bidPrice: ticker.bidPrice,
    askPrice: ticker.askPrice,
    timestampMs: ticker.timestampUtc,
  });
  if (!quoteHealth.valid) {
    res.status(503).json({
      error: `Từ chối khớp lệnh: nguồn giá ${ticker.symbol} (${ticker.marketType}) không đạt chuẩn (${quoteHealth.reason ?? 'UNSAFE_QUOTE'}).`,
      ticker,
    });
    return;
  }

  const mode = getTradingMode();
  const { portfolio, positions } = syncPortfolioAndPositions();
  const riskConfig = getRiskConfig();
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'EXECUTION_AGENT';

  const rawIdemKey = String(body.idempotencyKey || '').trim();
  const idempotencyKey =
    rawIdemKey || `ORD-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const existingIdemOrder = getOrderByIdempotencyKeys([idempotencyKey]);
  if (existingIdemOrder && existingIdemOrder.status !== 'REJECTED') {
    res.status(409).json({
      error: `Idempotency key "${idempotencyKey}" đã được thực thi trước đó (Order ${existingIdemOrder.id}). Từ chối để chống trùng lặp lệnh.`,
      duplicateIdempotency: true,
      orderId: existingIdemOrder.id,
      order: existingIdemOrder,
    });
    return;
  }

  const orderType = body.orderType === 'LIMIT' || body.orderType === 'STOP' ? body.orderType : 'MARKET';
  const rawEntry = Number(body.entryPrice);
  if (orderType === 'MARKET' && Number.isFinite(rawEntry) && rawEntry > 0 && ticker.lastPrice > 0) {
    const driftPct = (Math.abs(ticker.lastPrice - rawEntry) / rawEntry) * 100;
    if (driftPct > 2.5) {
      res.status(409).json({
        error: `Giá thị trường ${ticker.symbol} đã biến động ${driftPct.toFixed(2)}% ($${rawEntry} -> $${ticker.lastPrice}). Vui lòng xác nhận lại mức giá mới nhất.`,
        latestPrice: ticker.lastPrice,
        driftPct: Number(driftPct.toFixed(2)),
        ticker,
      });
      return;
    }
  }
  const entryPrice =
    orderType === 'MARKET'
      ? ticker.lastPrice
      : Number.isFinite(rawEntry) && rawEntry > 0
        ? rawEntry
        : ticker.lastPrice;
  const rawSl = Number(body.stopLoss);
  const rawTp = Number(body.takeProfit);
  const rawLev = Number(body.leverage);
  const rawQty = Number(body.quantity);

  const executionRoute = body.executionRoute === 'SMART_SLICED' ? 'SMART_SLICED' : 'DIRECT';
  const orderReq: OrderRequest = {
    symbol: ticker.symbol,
    exchange: ticker.exchange,
    marketType: ticker.marketType,
    side: body.side === 'SHORT' ? 'SHORT' : 'LONG',
    orderType,
    entryPrice,
    stopLoss: Number.isFinite(rawSl) ? rawSl : 0,
    takeProfit: Number.isFinite(rawTp) ? rawTp : 0,
    leverage: Number.isFinite(rawLev) && rawLev > 0 ? rawLev : riskConfig.defaultLeverage,
    quantity: Number.isFinite(rawQty) && rawQty > 0 ? rawQty : undefined,
    strategyName: body.strategyName || 'Manual / Semi-Auto Setup',
    idempotencyKey,
    dataStatus: ticker.dataStatus,
    tradingStatus: ticker.tradingStatus,
    tickerTimestampUtc: ticker.timestampUtc,
    requireFreshTimestamp: true,
    nowMs: Date.now(),
    executionRoute,
  };

  const riskContext = {
    tradingMode: mode,
    accountEquityUsd: portfolio.totalEquityUsd,
    availableBalanceUsd: portfolio.availableBalanceUsd,
    dailyPnlPct: portfolio.dailyPnlPct,
    weeklyPnlPct: portfolio.weeklyPnlPct,
    currentDrawdownPct: portfolio.currentDrawdownPct,
    openPositions: positions,
    recentIdempotencyKeys: getRecentIdempotencyKeys(200),
  };

  const riskCheck = evaluateOrderRisk(orderReq, riskConfig, riskContext);
  const nowIso = new Date().toISOString();

  if (!riskCheck.approved) {
    const rejOrderId = `ORD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    releaseRejectedIdempotencyKey(idempotencyKey);
    insertOrder({
      id: rejOrderId,
      idempotencyKey,
      symbol: orderReq.symbol,
      exchange: orderReq.exchange,
      marketType: orderReq.marketType,
      side: orderReq.side,
      orderType: orderReq.orderType,
      quantity: riskCheck.recommendedQuantity,
      price: orderReq.entryPrice,
      stopLoss: orderReq.stopLoss,
      takeProfit: orderReq.takeProfit,
      leverage: orderReq.leverage,
      feesUsd: 0,
      slippageUsd: 0,
      status: 'REJECTED',
      lifecycleState: 'RISK_REJECTED',
      mode: 'PAPER',
      strategyName: orderReq.strategyName || 'Manual',
      riskDecision: riskCheck.decision,
      createdAtUtc: nowIso,
    });
    appendOrderStateEvent(
      transitionOrderState({
        orderId: rejOrderId,
        fromState: null,
        toState: 'CREATED',
        reason: 'Khởi tạo lệnh PAPER_SIMULATOR',
        actor,
        nowIso,
      }),
    );
    appendOrderStateEvent(
      transitionOrderState({
        orderId: rejOrderId,
        fromState: 'CREATED',
        toState: 'VALIDATING',
        reason: 'Kiểm định Deterministic Risk Engine',
        actor: 'RISK_MANAGEMENT',
        nowIso,
      }),
    );
    appendOrderStateEvent(
      transitionOrderState({
        orderId: rejOrderId,
        fromState: 'VALIDATING',
        toState: 'RISK_REJECTED',
        reason: riskCheck.reasons[0] || 'Risk Engine từ chối lệnh.',
        actor: 'RISK_MANAGEMENT',
        nowIso,
      }),
    );
    appendAuditLog({
      category: 'RISK',
      severity: 'WARNING',
      actor: 'RISK_MANAGEMENT',
      action: 'ORDER_REJECTED',
      details: `Từ chối lệnh ${orderReq.symbol} ${orderReq.side}: ${riskCheck.reasons.join(' ')}`,
    });
    res.status(400).json({ error: riskCheck.reasons[0] || 'Risk Engine từ chối lệnh.', riskCheck, orderId: rejOrderId });
    return;
  }

  let smartPlan;
  if (executionRoute === 'SMART_SLICED') {
    const book = await marketFeed.getOrderBook(ticker.symbol, ticker.marketType, ticker.exchange).catch(() => null);
    const cachedCandles = marketFeed.peekCachedCandles(ticker.symbol, ticker.marketType, '1h', ticker.exchange);
    const quantV2 = cachedCandles.length >= 16
      ? computeQuantAlgorithmsV2Snapshot({ candles: cachedCandles, orderBook: book, ticker })
      : null;
    smartPlan = computeSmartExecutionRoutePlan({
      orderRequest: {
        symbol: orderReq.symbol,
        marketType: orderReq.marketType,
        side: orderReq.side,
        orderType: orderReq.orderType,
        entryPrice: orderReq.entryPrice,
        quantity: riskCheck.recommendedQuantity,
      },
      orderBook: book,
      quantV2,
      requestedRoute: executionRoute,
    });
  }

  const requestedLiveVenue = (req.body as { executionVenue?: string } | undefined)?.executionVenue === 'LIVE_EXCHANGE';
  let liveFillResult: Awaited<ReturnType<typeof liveExchangeAdapter.executeOrder>> | null = null;
  let filled: ReturnType<typeof executeRiskVerifiedPaperOrder> | null = null;

  if (requestedLiveVenue) {
    await hydrateLiveArmStateFromDistributed();
    const exRecord = getExchangeEncryptedCredentials(ticker.exchange.toLowerCase());
    if (!exRecord || !exRecord.encryptedCredentials) {
      res.status(400).json({
        error: `Sàn ${ticker.exchange.toUpperCase()} chưa nạp API Key vào Security Vault để thực thi Live.`,
      });
      return;
    }
    try {
      const dec = decryptSecretPayload(exRecord.encryptedCredentials);
      liveFillResult = await liveExchangeAdapter.executeOrder({
        orderRequest: orderReq,
        riskConfig,
        riskContext,
        credentials: {
          exchangeId: exRecord.id,
          environment: exRecord.environment,
          apiKey: dec.apiKey,
          apiSecret: dec.apiSecret,
          passphrase: dec.passphrase,
          withdrawalBlocked: exRecord.permissions.withdrawalBlocked !== false,
        },
        actor,
        smartPlan,
      });
      if (!liveFillResult.ok) {
        res.status(400).json({
          error: liveFillResult.error || 'Sàn hoặc Risk Engine từ chối lệnh Live.',
          riskCheck: liveFillResult.riskCheck,
        });
        return;
      }
      if (liveFillResult.position) {
        releaseRejectedIdempotencyKey(liveFillResult.orderRecord.idempotencyKey);
        openPositionAtomically({
          order: liveFillResult.orderRecord,
          position: liveFillResult.position,
          feeUsd: liveFillResult.feeUsd,
          auditActor: actor,
          auditAction: 'LIVE_EXCHANGE_ORDER_FILLED',
          auditDetails: `Khớp lệnh LIVE (${exRecord.id.toUpperCase()} ${exRecord.environment}) ${orderReq.side} ${liveFillResult.executedQty} ${orderReq.symbol} @ $${liveFillResult.executedPrice} · ExchangeOrderId=${liveFillResult.exchangeOrderId ?? 'N/A'}`,
        });
        for (const evt of liveFillResult.events) {
          appendOrderStateEvent(evt);
        }
        marketFeed.setPinnedPairs(getOpenPositions());
        notifyOrderEventAsync({
          action: 'OPENED',
          symbol: orderReq.symbol,
          side: orderReq.side,
          quantity: liveFillResult.executedQty,
          price: liveFillResult.executedPrice,
          venue: 'LIVE_EXCHANGE',
          exchange: exRecord.id,
        });
      } else {
        insertOrder(liveFillResult.orderRecord);
        for (const evt of liveFillResult.events) {
          appendOrderStateEvent(evt);
        }
        appendAuditLog({
          category: 'ORDER',
          severity: 'INFO',
          actor,
          action: 'LIVE_EXCHANGE_ORDER_ACKNOWLEDGED',
          details: `Lệnh LIVE (${exRecord.id.toUpperCase()} ${exRecord.environment}) ${orderReq.side} ${orderReq.quantity} ${orderReq.symbol} đang chờ khớp trên sàn · ExchangeOrderId=${liveFillResult.exchangeOrderId ?? 'N/A'}`,
        });
      }
    } catch (liveErr) {
      res.status(403).json({
        error:
          liveErr instanceof Error
            ? redactSecrets(liveErr.message)
            : 'Cổng Live Execution từ chối khớp lệnh.',
      });
      return;
    }
  } else {
    try {
      // Execute in Paper Ledger via unified risk-verified executor
      filled = executeRiskVerifiedPaperOrder({
        orderReq,
        riskConfig,
        riskContext,
        riskCheck,
        markPrice: ticker.lastPrice,
        actor,
        auditAction: 'PAPER_ORDER_FILLED',
        smartPlan,
      });
    } catch (err) {
      const latest = syncPortfolioAndPositions();
      res.status(409).json({
        error: err instanceof Error ? redactSecrets(err.message) : 'Không thể khớp lệnh do xung đột trạng thái hoặc giới hạn rủi ro.',
        portfolio: latest.portfolio,
        positions: latest.positions,
        stateRevision: getStateRevision(),
        ledgerEpoch: getLedgerEpoch(),
      });
      return;
    }
  }

  const synced = syncPortfolioAndPositions({ eventTag: 'ORDER_FILLED', forceRecord: true });
  const updatedCorrelationGuard = computePortfolioCorrelationGuard({
    positions: synced.positions,
    candlesBySymbol: buildCachedCandlesBySymbol(synced.positions),
    portfolio: synced.portfolio,
    riskConfig,
  });
  autoExecRuntime.broadcastAutoStatus?.();
  autoExecRuntime.broadcastStateSync?.('ORDER_FILLED');
  res.json({
    orderId: liveFillResult ? liveFillResult.orderId : filled!.orderId,
    exchangeOrderId: liveFillResult?.exchangeOrderId ?? null,
    executionVenue: liveFillResult ? 'LIVE_EXCHANGE' : 'PAPER_SIMULATOR',
    isSimulated: !liveFillResult,
    lifecycleState: liveFillResult ? liveFillResult.lifecycleState : filled!.lifecycleState,
    position: liveFillResult ? (liveFillResult.position ?? null) : filled!.position,
    ticker,
    riskCheck,
    smartExecutionPlan: liveFillResult ? (liveFillResult.smartPlan ?? null) : (filled!.smartPlan ?? null),
    portfolio: synced.portfolio,
    positions: synced.positions,
    correlationGuard: updatedCorrelationGuard,
    orders: getOrders(50),
    pnlPoint: synced.latestPnlPoint,
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.patch('/api/positions/:id', async (req, res) => {
  const { id } = req.params;
  const positions = getOpenPositions();
  const pos = positions.find((p) => p.id === id);
  if (!pos) {
    res.status(404).json({ error: 'Không tìm thấy vị thế đang mở.' });
    return;
  }

  const ticker = await refreshFreshTickerForExecution(pos.symbol, pos.marketType, pos.exchange);
  const currentPos: Position =
    ticker && ticker.lastPrice > 0 ? { ...pos, markPrice: ticker.lastPrice } : pos;

  const nextSl = Number(req.body?.stopLoss ?? currentPos.stopLoss);
  const nextTp = Number(req.body?.takeProfit ?? currentPos.takeProfit);
  const check = validatePositionSlTpUpdate(currentPos, nextSl, nextTp);
  if (!check.valid) {
    res.status(400).json({ error: check.reason || 'Thông số SL/TP không hợp lệ.' });
    return;
  }

  const updated: Position = {
    ...currentPos,
    stopLoss: check.stopLoss,
    takeProfit: check.takeProfit,
  };
  upsertPosition(updated);
  bumpStateRevision();

  appendAuditLog({
    category: 'RISK',
    severity: 'INFO',
    actor: 'USER',
    action: 'UPDATE_SL_TP',
    details: `Cập nhật ${updated.symbol} ${updated.side}: SL=$${updated.stopLoss}, TP=$${updated.takeProfit}.`,
  });

  const synced = syncPortfolioAndPositions();
  const syncedPosition = synced.positions.find((p) => p.id === id) ?? updated;
  autoExecRuntime.broadcastAutoStatus?.();
  res.json({
    position: syncedPosition,
    portfolio: synced.portfolio,
    positions: synced.positions,
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.post('/api/positions/:id/close', async (req, res) => {
  const { id } = req.params;
  const existingPos = getOpenPositions().find((p) => p.id === id);
  if (existingPos) {
    await refreshFreshTickerForExecution(
      existingPos.symbol,
      existingPos.marketType,
      existingPos.exchange,
    );
  }

  const closeResult = closePositionAtomically({
    positionId: id,
    resolveClosePrice: (pos) => {
      const matched = matchTickerForPosition(pos, marketFeed.getTickers());
      return matched && matched.lastPrice > 0 ? matched.lastPrice : pos.markPrice;
    },
    closeReason: 'MANUAL_CLOSE',
    idempotencyPrefix: 'CLOSE-MANUAL',
    actor: 'USER',
    auditAction: 'CLOSE_POSITION',
  });

  if (!closeResult.closed) {
    const recentCloseOrder = getOrderByIdempotencyKeys([
      `CLOSE-${id}`,
      `CLOSE-MANUAL-${id}`,
    ]);
    const syncedAuthoritative = syncPortfolioAndPositions();
    if (recentCloseOrder) {
      res.status(409).json({
        ok: false,
        alreadyClosed: true,
        error: `Vị thế ${recentCloseOrder.symbol} vừa được hệ thống tự động tất toán ở mức $${recentCloseOrder.price}.`,
        portfolio: syncedAuthoritative.portfolio,
        positions: syncedAuthoritative.positions,
        stateRevision: getStateRevision(),
        ledgerEpoch: getLedgerEpoch(),
      });
      return;
    }
    res.status(404).json({
      ok: false,
      alreadyClosed: true,
      error: 'Không tìm thấy vị thế đang mở hoặc vị thế vừa được đóng.',
      portfolio: syncedAuthoritative.portfolio,
      positions: syncedAuthoritative.positions,
      stateRevision: getStateRevision(),
      ledgerEpoch: getLedgerEpoch(),
    });
    return;
  }

  const pos = closeResult.position;
  const receipt: ClosePositionReceipt = {
    positionId: pos.id,
    symbol: pos.symbol,
    exchange: pos.exchange,
    marketType: pos.marketType,
    side: pos.side,
    leverage: pos.leverage,
    quantity: pos.quantity,
    entryPrice: pos.entryPrice,
    closePrice: closeResult.closePrice,
    grossPnlUsd: closeResult.grossPnlUsd,
    closeFeeUsd: closeResult.closeFeeUsd,
    realizedNetUsd: closeResult.realizedNetUsd,
    rMultiple: closeResult.rMultiple,
    closeReason: 'MANUAL_CLOSE',
    closedAtUtc: closeResult.closedAtUtc,
  };

  const autoCfg = getAutoExecutionConfig();
  autoExecRuntime.symbolCooldowns[pos.symbol] =
    Date.now() + Math.min(10, autoCfg.cooldownMinutesPerSymbol) * 60_000;

  const synced = syncPortfolioAndPositions({ eventTag: 'POSITION_CLOSED', forceRecord: true });
  notifyOrderEventAsync({
    action: 'CLOSED',
    symbol: pos.symbol,
    side: pos.side,
    quantity: pos.quantity,
    price: closeResult.closePrice,
    venue: pos.strategyName.includes('[LIVE ') ? 'LIVE_EXCHANGE' : 'PAPER_SIMULATOR',
    exchange: pos.exchange,
    realizedNetUsd: closeResult.realizedNetUsd,
    rMultiple: closeResult.rMultiple,
  });
  autoExecRuntime.broadcastAutoStatus?.();
  autoExecRuntime.broadcastStateSync?.('POSITION_CLOSED');
  if (
    autoCfg.enabled &&
    autoCfg.maintainActivePositions &&
    getTradingMode() === 'FULL_AUTO' &&
    synced.positions.length < autoCfg.targetActivePositions
  ) {
    scheduleAutonomousReplenishment(1200);
  }
  res.json({
    ok: true,
    closedNetPnlUsd: closeResult.realizedNetUsd,
    receipt,
    portfolio: synced.portfolio,
    positions: synced.positions,
    pnlPoint: synced.latestPnlPoint,
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

app.post('/api/risk/config', (req, res) => {
  const current = getRiskConfig();
  const body = req.body as Partial<RiskConfig>;
  const maxRiskPerTradePct = clampFinite(
    body.maxRiskPerTradePct,
    0.1,
    3,
    current.maxRiskPerTradePct,
  );
  const riskPerTradePct = Math.min(
    maxRiskPerTradePct,
    clampFinite(body.riskPerTradePct, 0.05, 2, current.riskPerTradePct),
  );
  const maxLeverage = Math.round(clampFinite(body.maxLeverage, 1, 10, current.maxLeverage));
  const defaultLeverage = Math.min(
    maxLeverage,
    Math.round(clampFinite(body.defaultLeverage, 1, 10, current.defaultLeverage)),
  );
  const weeklyLossLimitPct = clampFinite(
    body.weeklyLossLimitPct,
    1,
    20,
    current.weeklyLossLimitPct,
  );
  const dailyLossLimitPct = Math.min(
    weeklyLossLimitPct,
    clampFinite(body.dailyLossLimitPct, 0.5, 10, current.dailyLossLimitPct),
  );
  const next: RiskConfig = {
    riskPerTradePct,
    maxRiskPerTradePct,
    dailyLossLimitPct,
    weeklyLossLimitPct,
    maxDrawdownPct: clampFinite(body.maxDrawdownPct, 2, 25, current.maxDrawdownPct),
    defaultLeverage,
    maxLeverage,
    maxOpenPositions: Math.round(
      clampFinite(body.maxOpenPositions, 1, 10, current.maxOpenPositions),
    ),
    minRiskReward: clampFinite(body.minRiskReward, 1.0, 5, current.minRiskReward),
    allowMartingale: false,
    requireStopLoss: true,
    maxSingleAssetExposurePct: clampFinite(
      body.maxSingleAssetExposurePct,
      10,
      50,
      current.maxSingleAssetExposurePct,
    ),
  };
  saveRiskConfig(next);
  const syncedAutoCfg = syncAutoConfigWithRiskConfig(getAutoExecutionConfig(), next);
  saveAutoExecutionConfig(syncedAutoCfg);
  appendAuditLog({
    category: 'RISK',
    severity: 'INFO',
    actor: 'USER',
    action: 'UPDATE_RISK_CONFIG',
    details: `Cập nhật cấu hình rủi ro: Risk/trade=${next.riskPerTradePct}%, MaxLev=${next.maxLeverage}x, DailyLimit=${next.dailyLossLimitPct}%, MaxDD=${next.maxDrawdownPct}%, MaxAssetExp=${next.maxSingleAssetExposurePct}%.`,
  });
  autoExecRuntime.broadcastAutoStatus?.();
  res.json({
    riskConfig: next,
    autoExecutionStatus: buildAutoExecutionStatus(),
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.post('/api/mode', (req, res) => {
  const requested = String(req.body?.mode || '') as TradingMode;
  const allowed: TradingMode[] = ['ANALYSIS_ONLY', 'PAPER', 'SEMI_AUTO', 'FULL_AUTO', 'EMERGENCY_STOP'];
  if (!allowed.includes(requested)) {
    res.status(400).json({ error: 'Chế độ giao dịch không hợp lệ.' });
    return;
  }

  const currentMode = getTradingMode();
  const emergencyState = getEmergencyStopState();
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'USER';

  // Emergency-Stop Unlock Governance: cannot leave EMERGENCY_STOP without explicit confirmation & unlock reason
  if ((currentMode === 'EMERGENCY_STOP' || emergencyState.active) && requested !== 'EMERGENCY_STOP') {
    const confirmEmergencyReset = req.body?.confirmEmergencyReset === true;
    const unlockReason = String(req.body?.unlockReason || '').trim();
    if (!confirmEmergencyReset || unlockReason.length < 3) {
      res.status(400).json({
        error:
          'Đang khóa EMERGENCY_STOP: yêu cầu confirmEmergencyReset=true và lý do mở khóa (unlockReason >= 3 ký tự).',
        code: 'EMERGENCY_UNLOCK_GOVERNANCE_REQUIRED',
        emergencyStop: emergencyState,
      });
      return;
    }
    unlockEmergencyStopState(unlockReason, actor);
    appendAuditLog({
      category: 'EMERGENCY',
      severity: 'WARNING',
      actor,
      action: 'EMERGENCY_STOP_UNLOCKED',
      details: `Mở khóa EMERGENCY_STOP chuyển sang ${requested}. Lý do: ${unlockReason}`,
    });
  }

  if (requested === 'FULL_AUTO') {
    const tickers = marketFeed.getTickers();
    const healthy =
      tickers.length > 0 && tickers.slice(0, 4).every((t) => validateTickerIntegrity(t).valid);
    if (!healthy) {
      res.status(400).json({ error: 'Không thể bật FULL_AUTO khi dữ liệu thị trường chưa hợp lệ.' });
      return;
    }
  }

  if (requested === 'EMERGENCY_STOP') {
    const reason = String(req.body?.reason || 'Chuyển chế độ sang EMERGENCY_STOP').trim();
    disarmLiveExecutionGate();
    activateEmergencyStopState(reason, actor);
    notifyEmergencyRiskAsync(reason);
  } else {
    setTradingMode(requested);
  }

  const syncedAuto = syncAutoConfigWithTradingMode(requested, getAutoExecutionConfig());
  saveAutoExecutionConfig(syncedAuto);
  if (requested === 'FULL_AUTO' || requested === 'SEMI_AUTO') {
    autoExecRuntime.lastSummary = `Auto-Execution (${requested}) đã kích hoạt · Confluence ≥ ${syncedAuto.minConfluenceScore} · EV ≥ +${syncedAuto.minExpectedValueR}R.`;
  } else if (requested === 'EMERGENCY_STOP') {
    autoExecRuntime.lastSummary = 'EMERGENCY STOP đã kích hoạt — khóa toàn bộ Auto-Execution.';
  } else {
    autoExecRuntime.lastSummary = `Đã chuyển chế độ sang ${requested} — Auto-Execution tạm dừng ở Standby.`;
  }
  persistAutoRuntimeState();

  appendAuditLog({
    category: requested === 'EMERGENCY_STOP' ? 'EMERGENCY' : 'SYSTEM',
    severity: requested === 'EMERGENCY_STOP' ? 'CRITICAL' : 'INFO',
    actor,
    action: 'SET_TRADING_MODE',
    details: `Chuyển chế độ hệ thống sang ${requested}.`,
  });
  autoExecRuntime.broadcastAutoStatus?.();
  autoExecRuntime.broadcastStateSync?.('MODE_CHANGED');
  if (requested === 'FULL_AUTO' || requested === 'SEMI_AUTO') {
    scheduleAutonomousReplenishment(600);
  }
  res.json({
    tradingMode: requested,
    emergencyStop: getEmergencyStopState(),
    autoExecutionStatus: buildAutoExecutionStatus(),
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.post('/api/emergency-stop', (req, res) => {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'USER';
  const reason =
    String(req.body?.reason || '').trim() ||
    'Người dùng kích hoạt EMERGENCY STOP — khóa toàn bộ lệnh mới.';
  clearAutonomousReplenishmentTimer();
  disarmLiveExecutionGate();
  const emergencyStop = activateEmergencyStopState(reason, actor);
  notifyEmergencyRiskAsync(reason);
  const currentAuto = getAutoExecutionConfig();
  saveAutoExecutionConfig({ ...currentAuto, enabled: false });
  autoExecRuntime.lastSummary = 'EMERGENCY STOP đã kích hoạt — khóa toàn bộ Auto-Execution.';
  persistAutoRuntimeState();
  appendAuditLog({
    category: 'EMERGENCY',
    severity: 'CRITICAL',
    actor,
    action: 'EMERGENCY_STOP_TRIGGERED',
    details: `${reason} Khóa toàn bộ lệnh mới, giữ giám sát các vị thế hiện hữu.`,
  });
  autoExecRuntime.broadcastAutoStatus?.();
  autoExecRuntime.broadcastStateSync?.('EMERGENCY_STOP');
  res.json({
    tradingMode: 'EMERGENCY_STOP',
    emergencyStop,
    portfolio: getPortfolioSummary(),
    autoExecutionStatus: buildAutoExecutionStatus(),
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.post('/api/backtest', async (req, res) => {
  try {
    const body = req.body as Partial<BacktestConfig> & { exchange?: string };
    const symbol = String(body.symbol || 'BTC/USDT');
    const timeframe = String(body.timeframe || '1h');
    if (!isValidMarketInterval(timeframe)) {
      res.status(400).json({ code: 'INVALID_INTERVAL', error: `Khung thời gian '${timeframe}' không được hỗ trợ.` });
      return;
    }
    const marketType = (body.marketType || 'PERPETUAL') as MarketType;
    const exchange = body.exchange ? String(body.exchange) : undefined;

    const { candles, source } = await marketFeed.getCandles(symbol, marketType, timeframe, exchange);
    if (candles.length === 0) {
      res.status(503).json({
        error: `Không lấy được dữ liệu OHLCV lịch sử thực tế từ sàn cho ${symbol} (${timeframe}).`,
      });
      return;
    }
    const ticker = marketFeed.getTicker(symbol, marketType, exchange);
    const defaultFunding =
      marketType === 'SPOT' ? 0 : (ticker?.fundingRatePct ?? 0);
    const stopLossAtrMult = clampFinite(body.stopLossAtrMult, 0.5, 5, 1.5);
    const takeProfitAtrMult = Math.max(
      stopLossAtrMult,
      clampFinite(body.takeProfitAtrMult, 1, 10, 2.5),
    );
    const validStrategyIds = new Set<BacktestStrategyId>(
      STRATEGY_CATALOG.map((s) => s.id),
    );
    const requestedStrategy = String(body.strategyId || 'ADAPTIVE_CONFLUENCE_ALPHA') as BacktestStrategyId;
    const strategyId: BacktestStrategyId = validStrategyIds.has(requestedStrategy)
      ? requestedStrategy
      : 'ADAPTIVE_CONFLUENCE_ALPHA';
    const config: BacktestConfig = {
      symbol,
      timeframe,
      strategyId,
      marketType,
      initialCapitalUsd: clampFinite(body.initialCapitalUsd, 100, 100_000_000, 10_000),
      riskPerTradePct: clampFinite(body.riskPerTradePct, 0.1, 5, 0.5),
      leverage: Math.round(clampFinite(body.leverage, 1, 10, 2)),
      feeRateBps: clampFinite(body.feeRateBps, 0, 50, 5),
      slippageBps: clampFinite(body.slippageBps, 0, 50, 3),
      fundingRatePer8hPct: clampFinite(body.fundingRatePer8hPct, -0.5, 0.5, defaultFunding),
      stopLossAtrMult,
      takeProfitAtrMult,
      monteCarloRuns: Math.round(clampFinite(body.monteCarloRuns, 10, 500, 100)),
      useTrailingProfitLock:
        typeof body.useTrailingProfitLock === 'boolean' ? body.useTrailingProfitLock : undefined,
    };

    const result = runBacktest(candles, config, source);
    appendAuditLog({
      category: 'AGENT',
      severity: 'INFO',
      actor: 'STRATEGY_VALIDATION',
      action: 'RUN_BACKTEST',
      details: `Backtest ${config.strategyId} trên ${symbol} (${timeframe}): ${result.totalTrades} lệnh, WinRate=${result.winRatePct}%, PF=${result.profitFactor}, MaxDD=${result.maxDrawdownPct}%.`,
    });
    res.json({ result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? redactSecrets(err.message) : 'Backtest thất bại.' });
  }
});

app.post('/api/backtest/benchmark', async (req, res) => {
  try {
    const body = req.body as Partial<BacktestConfig> & { exchange?: string };
    const symbol = String(body.symbol || 'BTC/USDT');
    const timeframe = String(body.timeframe || '1h');
    if (!isValidMarketInterval(timeframe)) {
      res.status(400).json({ code: 'INVALID_INTERVAL', error: `Khung thời gian '${timeframe}' không được hỗ trợ.` });
      return;
    }
    const marketType = (body.marketType || 'PERPETUAL') as MarketType;
    const exchange = body.exchange ? String(body.exchange) : undefined;

    const { candles, source } = await marketFeed.getCandles(symbol, marketType, timeframe, exchange);
    if (candles.length === 0) {
      res.status(503).json({
        error: `Không lấy được dữ liệu OHLCV lịch sử thực tế từ sàn cho ${symbol} (${timeframe}).`,
      });
      return;
    }
    const ticker = marketFeed.getTicker(symbol, marketType, exchange);
    const defaultFunding =
      marketType === 'SPOT' ? 0 : (ticker?.fundingRatePct ?? 0);
    const stopLossAtrMult = clampFinite(body.stopLossAtrMult, 0.5, 5, 1.5);
    const takeProfitAtrMult = Math.max(
      stopLossAtrMult,
      clampFinite(body.takeProfitAtrMult, 1, 10, 2.5),
    );
    const benchmark = benchmarkAllStrategies(
      candles,
      {
        symbol,
        timeframe,
        marketType,
        initialCapitalUsd: clampFinite(body.initialCapitalUsd, 100, 100_000_000, 10_000),
        riskPerTradePct: clampFinite(body.riskPerTradePct, 0.1, 5, 0.5),
        leverage: Math.round(clampFinite(body.leverage, 1, 10, 2)),
        feeRateBps: clampFinite(body.feeRateBps, 0, 50, 5),
        slippageBps: clampFinite(body.slippageBps, 0, 50, 3),
        fundingRatePer8hPct: clampFinite(body.fundingRatePer8hPct, -0.5, 0.5, defaultFunding),
        stopLossAtrMult,
        takeProfitAtrMult,
        monteCarloRuns: Math.round(clampFinite(body.monteCarloRuns, 10, 500, 100)),
        useTrailingProfitLock:
          typeof body.useTrailingProfitLock === 'boolean' ? body.useTrailingProfitLock : undefined,
      },
      source,
    );
    appendAuditLog({
      category: 'AGENT',
      severity: 'INFO',
      actor: 'STRATEGY_VALIDATION',
      action: 'BENCHMARK_ALL_STRATEGIES',
      details: `Benchmark ${benchmark.entries.length} chiến lược Alpha trên ${symbol} (${timeframe}): Top WinRate=${benchmark.bestWinRateStrategyId}, Top Composite=${benchmark.bestCompositeStrategyId}.`,
    });
    res.json({ benchmark });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? redactSecrets(err.message) : 'Benchmark chiến lược thất bại.' });
  }
});

app.post('/api/backtest/optimize', async (req, res) => {
  try {
    const body = req.body as Partial<BacktestConfig> & { exchange?: string };
    const symbol = String(body.symbol || 'BTC/USDT');
    const timeframe = String(body.timeframe || '1h');
    if (!isValidMarketInterval(timeframe)) {
      res.status(400).json({ code: 'INVALID_INTERVAL', error: `Khung thời gian '${timeframe}' không được hỗ trợ.` });
      return;
    }
    const marketType = (body.marketType || 'PERPETUAL') as MarketType;
    const exchange = body.exchange ? String(body.exchange) : undefined;

    const { candles, source } = await marketFeed.getCandles(symbol, marketType, timeframe, exchange);
    if (candles.length < 40) {
      res.status(503).json({
        error: `Không đủ dữ liệu OHLCV lịch sử thực tế (>=40 nến) từ sàn cho ${symbol} (${timeframe}).`,
      });
      return;
    }
    const ticker = marketFeed.getTicker(symbol, marketType, exchange);
    const defaultFunding =
      marketType === 'SPOT' ? 0 : (ticker?.fundingRatePct ?? 0);

    const optimization = optimizeStrategyWalkForward(
      candles,
      {
        symbol,
        timeframe,
        marketType,
        initialCapitalUsd: clampFinite(body.initialCapitalUsd, 100, 100_000_000, 10_000),
        riskPerTradePct: clampFinite(body.riskPerTradePct, 0.1, 5, 0.5),
        leverage: Math.round(clampFinite(body.leverage, 1, 10, 2)),
        feeRateBps: clampFinite(body.feeRateBps, 0, 50, 5),
        slippageBps: clampFinite(body.slippageBps, 0, 50, 3),
        fundingRatePer8hPct: clampFinite(body.fundingRatePer8hPct, -0.5, 0.5, defaultFunding),
        monteCarloRuns: Math.round(clampFinite(body.monteCarloRuns, 10, 500, 80)),
      },
      source,
    );

    appendAuditLog({
      category: 'AGENT',
      severity: 'INFO',
      actor: 'STRATEGY_VALIDATION',
      action: 'WALK_FORWARD_OPTIMIZE',
      details: `Tối ưu Walk-Forward ${symbol} (${timeframe}): Đã thử ${optimization.candidatesEvaluated} cấu hình -> Top=${optimization.bestStrategyId} (SL ${optimization.bestStopLossAtrMult}x / TP ${optimization.bestTakeProfitAtrMult}x, OOS WinRate=${optimization.outOfSampleResult.winRatePct}%, PF=${optimization.outOfSampleResult.profitFactor}).`,
    });

    res.json({ optimization });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? redactSecrets(err.message) : 'Walk-Forward Optimization thất bại.' });
  }
});

function buildMergedExchanges() {
  const telemetryById = new Map(
    marketFeed.getExchangeTelemetry().map((t) => [t.exchangeId, t]),
  );
  return getExchanges().map((ex) => {
    const live = telemetryById.get(ex.id);
    if (!live) {
      return {
        ...ex,
        apiLatencyMs: ex.hasApiKeyConfigured ? ex.apiLatencyMs : 0,
        wsStatus: ex.hasApiKeyConfigured ? ex.wsStatus : 'OFFLINE',
        dataHealth: ex.hasApiKeyConfigured ? ex.dataHealth : 'UNKNOWN',
      };
    }
    return {
      ...ex,
      apiStatus: live.apiStatus,
      wsStatus: ex.hasApiKeyConfigured ? ex.wsStatus : live.wsStatus,
      apiLatencyMs: ex.hasApiKeyConfigured && ex.apiLatencyMs > 0 ? ex.apiLatencyMs : live.apiLatencyMs,
      lastSyncUtc: live.lastSyncUtc,
      dataHealth: ex.hasApiKeyConfigured ? ex.dataHealth : live.dataHealth,
    };
  });
}

app.get('/api/exchanges', requireTrader, (_req, res) => {
  res.json({ exchanges: buildMergedExchanges() });
});

app.post('/api/exchanges/test', async (req, res) => {
  try {
    const { exchangeId, apiKey, apiSecret, passphrase, environment, allowWithdrawal } =
      req.body as {
        exchangeId?: string;
        apiKey?: string;
        apiSecret?: string;
        passphrase?: string;
        environment?: ExchangeEnvironment;
        allowWithdrawal?: boolean;
      };

    if (
      !exchangeId ||
      !apiKey ||
      !apiSecret ||
      apiKey.trim().length < 8 ||
      apiSecret.trim().length < 8
    ) {
      res.status(400).json({
        error: 'Vui lòng nhập Exchange ID, API Key và API Secret hợp lệ (>= 8 ký tự).',
      });
      return;
    }

    const cleanId = exchangeId.trim().toLowerCase();
    const spec = getExchangeSpec(cleanId);
    const exchangeExists = getExchanges().some((ex) => ex.id === cleanId);
    if (!exchangeExists) {
      res.status(404).json({ error: `Sàn "${exchangeId}" không nằm trong danh sách hỗ trợ.` });
      return;
    }

    if (allowWithdrawal === true) {
      appendAuditLog({
        category: 'SECURITY',
        severity: 'CRITICAL',
        actor: 'CYBERSECURITY',
        action: 'BLOCK_WITHDRAWAL_KEY',
        details: `Chặn kiểm tra API Key cho ${spec.name} vì cờ withdrawal đang bật.`,
      });
      res.status(403).json({
        error: 'Chính sách bảo mật: Hệ thống không chấp nhận API Key có quyền rút tiền.',
      });
      return;
    }

    if (spec.requiresPassphrase && (!passphrase || passphrase.trim().length === 0)) {
      res.status(400).json({
        error: `${spec.name} bắt buộc phải có API Passphrase để ký xác thực.`,
      });
      return;
    }

    const reqEnv: ExchangeEnvironment =
      environment === 'TESTNET' && spec.supportsTestnet ? 'TESTNET' : 'MAINNET';

    const verification = await verifyExchangeCredentials({
      exchangeId: cleanId,
      apiKey: apiKey.trim(),
      apiSecret: apiSecret.trim(),
      passphrase: passphrase?.trim(),
      environment: reqEnv,
    });

    if (verification.outcome === 'WITHDRAWAL_DETECTED') {
      appendAuditLog({
        category: 'SECURITY',
        severity: 'CRITICAL',
        actor: 'CYBERSECURITY',
        action: 'BLOCK_WITHDRAWAL_KEY',
        details: `Phát hiện quyền rút tiền trực tiếp từ API ${spec.name} (${maskApiKey(apiKey)}). Đã từ chối.`,
      });
      res.status(403).json({ error: verification.message, verification });
      return;
    }

    appendAuditLog({
      category: 'SECURITY',
      severity: verification.ok ? 'INFO' : 'WARNING',
      actor: 'CYBERSECURITY',
      action: 'EXCHANGE_AUTH_PROBE',
      details: `Kiểm tra xác thực ${spec.name} [${reqEnv}] (${maskApiKey(apiKey)}): ${verification.outcome} (${verification.latencyMs}ms).`,
    });

    res.json({ verification });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? redactSecrets(err.message) : 'Lỗi kiểm tra xác thực sàn giao dịch.',
    });
  }
});

app.post('/api/exchanges/connect', async (req, res) => {
  try {
    const {
      exchangeId,
      apiKey,
      apiSecret,
      passphrase,
      spotTrade,
      futuresTrade,
      allowWithdrawal,
      environment,
      allowUnverifiedVaultStage,
    } = req.body as {
      exchangeId?: string;
      apiKey?: string;
      apiSecret?: string;
      passphrase?: string;
      spotTrade?: boolean;
      futuresTrade?: boolean;
      allowWithdrawal?: boolean;
      environment?: ExchangeEnvironment;
      allowUnverifiedVaultStage?: boolean;
    };

    if (
      !exchangeId ||
      !apiKey ||
      !apiSecret ||
      apiKey.trim().length < 8 ||
      apiSecret.trim().length < 8
    ) {
      res.status(400).json({
        error: 'Vui lòng nhập đầy đủ Exchange ID, API Key và API Secret hợp lệ (>= 8 ký tự).',
      });
      return;
    }

    const cleanId = exchangeId.trim().toLowerCase();
    const spec = getExchangeSpec(cleanId);
    const exchangeExists = getExchanges().some((ex) => ex.id === cleanId);
    if (!exchangeExists) {
      res.status(404).json({ error: `Sàn giao dịch "${exchangeId}" không nằm trong danh sách hỗ trợ.` });
      return;
    }

    if (allowWithdrawal === true) {
      appendAuditLog({
        category: 'SECURITY',
        severity: 'CRITICAL',
        actor: 'CYBERSECURITY',
        action: 'BLOCK_WITHDRAWAL_KEY',
        details: `Chặn lưu API Key cho ${spec.name} vì phát hiện cờ cấp quyền rút tiền.`,
      });
      res.status(403).json({
        error: 'Chính sách bảo mật: Hệ thống nghiêm cấm API Key có quyền rút tiền.',
      });
      return;
    }

    if (spec.requiresPassphrase && (!passphrase || passphrase.trim().length === 0)) {
      res.status(400).json({
        error: `${spec.name} bắt buộc phải nhập Passphrase khi kết nối API Key.`,
      });
      return;
    }

    const reqEnv: ExchangeEnvironment =
      environment === 'TESTNET' && spec.supportsTestnet ? 'TESTNET' : 'MAINNET';

    const verification = await verifyExchangeCredentials({
      exchangeId: cleanId,
      apiKey: apiKey.trim(),
      apiSecret: apiSecret.trim(),
      passphrase: passphrase?.trim(),
      environment: reqEnv,
    });

    if (verification.outcome === 'WITHDRAWAL_DETECTED') {
      appendAuditLog({
        category: 'SECURITY',
        severity: 'CRITICAL',
        actor: 'CYBERSECURITY',
        action: 'BLOCK_WITHDRAWAL_KEY',
        details: `Chặn lưu API Key ${spec.name} (${maskApiKey(apiKey)}) vì sàn xác nhận đang bật quyền rút tiền.`,
      });
      res.status(403).json({ error: verification.message, verification });
      return;
    }

    if (verification.outcome === 'AUTH_FAILED') {
      appendAuditLog({
        category: 'SECURITY',
        severity: 'WARNING',
        actor: 'CYBERSECURITY',
        action: 'VAULT_CONNECT_REJECTED',
        details: `Từ chối lưu API Key ${spec.name} [${reqEnv}] (${maskApiKey(apiKey)}): ${verification.message}`,
      });
      res.status(401).json({ error: verification.message, verification });
      return;
    }

    if (verification.outcome === 'REGION_OR_NETWORK_RESTRICTED' && !allowUnverifiedVaultStage) {
      res.status(422).json({
        error: `${verification.message} Bạn có thể chọn "Lưu tạm ở trạng thái chưa xác thực từ xa" để mã hóa Vault hoặc đổi sang Testnet/Sàn khác.`,
        canStageUnverified: true,
        verification,
      });
      return;
    }

    const encrypted = encryptSecretPayload({
      apiKey: apiKey.trim(),
      apiSecret: apiSecret.trim(),
      passphrase: passphrase?.trim(),
    });
    const masked = maskApiKey(apiKey);
    const nowIso = new Date().toISOString();

    const finalSpot = verification.detectedPermissions
      ? Boolean(spotTrade) && verification.detectedPermissions.spotTrade
      : Boolean(spotTrade);
    const finalFutures = verification.detectedPermissions
      ? Boolean(futuresTrade) && verification.detectedPermissions.futuresTrade
      : Boolean(futuresTrade);

    saveExchangeCredentials({
      exchangeId: cleanId,
      encryptedCredentials: encrypted,
      maskedApiKey: masked,
      spotTrade: finalSpot,
      futuresTrade: finalFutures,
      environment: reqEnv,
      verificationStatus: verification.verificationStatus,
      lastVerifiedUtc: verification.ok ? nowIso : null,
      verificationNote: verification.message,
      latencyMs: verification.latencyMs,
      accountEquitySummaryUsd: verification.detectedEquityUsd ?? null,
    });

    appendAuditLog({
      category: 'SECURITY',
      severity: verification.ok ? 'INFO' : 'WARNING',
      actor: 'CYBERSECURITY',
      action: verification.ok ? 'VAULT_KEY_VERIFIED_AND_STORED' : 'VAULT_KEY_STAGED_UNVERIFIED',
      details: `Mã hóa AES-256-GCM và lưu API Key (${masked}) cho ${spec.name} [${reqEnv}] -> ${verification.verificationStatus}. Quyền rút tiền đã khóa.`,
    });

    res.json({ exchanges: buildMergedExchanges(), verification });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? redactSecrets(err.message) : 'Lỗi mã hóa và lưu khóa vào Security Vault.',
    });
  }
});

app.post('/api/exchanges/:id/verify', async (req, res) => {
  try {
    const cleanId = req.params.id.trim().toLowerCase();
    const record = getExchangeEncryptedCredentials(cleanId);
    if (!record) {
      res.status(404).json({ error: `Không tìm thấy sàn "${cleanId}".` });
      return;
    }
    if (!record.encryptedCredentials) {
      res.status(400).json({ error: `Sàn ${cleanId} chưa có API Key trong Security Vault.` });
      return;
    }

    const creds = decryptSecretPayload(record.encryptedCredentials);
    const verification = await verifyExchangeCredentials({
      exchangeId: cleanId,
      apiKey: creds.apiKey,
      apiSecret: creds.apiSecret,
      passphrase: creds.passphrase,
      environment: record.environment,
    });

    if (verification.outcome === 'WITHDRAWAL_DETECTED') {
      disconnectExchange(cleanId);
      appendAuditLog({
        category: 'SECURITY',
        severity: 'CRITICAL',
        actor: 'CYBERSECURITY',
        action: 'AUTO_REVOKE_WITHDRAWAL_KEY',
        details: `Tự động thu hồi khóa ${cleanId} (${record.maskedApiKey}) vì phát hiện quyền rút tiền vừa được bật.`,
      });
      res.status(403).json({
        error: verification.message,
        verification,
        exchanges: buildMergedExchanges(),
      });
      return;
    }

    const nowIso = new Date().toISOString();
    updateExchangeVerificationStatus({
      exchangeId: cleanId,
      verificationStatus: verification.verificationStatus,
      lastVerifiedUtc: verification.ok ? nowIso : null,
      verificationNote: verification.message,
      latencyMs: verification.latencyMs,
      accountEquitySummaryUsd: verification.detectedEquityUsd ?? null,
    });

    appendAuditLog({
      category: 'SECURITY',
      severity: verification.ok ? 'INFO' : 'WARNING',
      actor: 'CYBERSECURITY',
      action: 'VAULT_KEY_REVERIFIED',
      details: `Kiểm tra lại khóa ${cleanId} [${record.environment}] (${record.maskedApiKey}): ${verification.verificationStatus} (${verification.latencyMs}ms).`,
    });

    res.json({ verification, exchanges: buildMergedExchanges() });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? redactSecrets(err.message) : 'Lỗi kiểm tra lại API Key.',
    });
  }
});

app.post('/api/exchanges/verify-all', async (_req, res) => {
  try {
    const configured = getExchanges().filter((ex) => ex.hasApiKeyConfigured);
    const results: Array<{ exchangeId: string; verificationStatus: string; message: string }> = [];

    for (const ex of configured) {
      const record = getExchangeEncryptedCredentials(ex.id);
      if (!record?.encryptedCredentials) continue;
      const creds = decryptSecretPayload(record.encryptedCredentials);
      const verification = await verifyExchangeCredentials({
        exchangeId: ex.id,
        apiKey: creds.apiKey,
        apiSecret: creds.apiSecret,
        passphrase: creds.passphrase,
        environment: record.environment,
      });

      if (verification.outcome === 'WITHDRAWAL_DETECTED') {
        disconnectExchange(ex.id);
        appendAuditLog({
          category: 'SECURITY',
          severity: 'CRITICAL',
          actor: 'CYBERSECURITY',
          action: 'AUTO_REVOKE_WITHDRAWAL_KEY',
          details: `Batch Verify tự động thu hồi khóa ${ex.name} vì phát hiện quyền rút tiền.`,
        });
        results.push({
          exchangeId: ex.id,
          verificationStatus: 'REVOKED_WITHDRAWAL',
          message: verification.message,
        });
        continue;
      }

      updateExchangeVerificationStatus({
        exchangeId: ex.id,
        verificationStatus: verification.verificationStatus,
        lastVerifiedUtc: verification.ok ? new Date().toISOString() : null,
        verificationNote: verification.message,
        latencyMs: verification.latencyMs,
        accountEquitySummaryUsd: verification.detectedEquityUsd ?? null,
      });

      results.push({
        exchangeId: ex.id,
        verificationStatus: verification.verificationStatus,
        message: verification.message,
      });
    }

    appendAuditLog({
      category: 'SECURITY',
      severity: 'INFO',
      actor: 'CYBERSECURITY',
      action: 'VAULT_BATCH_REVERIFY',
      details: `Kiểm tra đồng loạt ${results.length} kết nối API Key trong Security Vault.`,
    });

    res.json({ results, exchanges: buildMergedExchanges() });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? redactSecrets(err.message) : 'Lỗi kiểm tra đồng loạt Security Vault.',
    });
  }
});

app.post('/api/exchanges/:id/disconnect', (req, res) => {
  const { id } = req.params;
  disconnectExchange(id);
  appendAuditLog({
    category: 'SECURITY',
    severity: 'INFO',
    actor: 'CYBERSECURITY',
    action: 'VAULT_KEY_REVOKED',
    details: `Thu hồi và xóa API Key cho sàn ${id}.`,
  });
  res.json({ exchanges: buildMergedExchanges(), stateRevision: getStateRevision(), ledgerEpoch: getLedgerEpoch() });
});

app.get('/api/audit-logs', (_req, res) => {
  res.json({ logs: getAuditLogs(80) });
});

app.get('/api/audit-logs/verify', (_req, res) => {
  const verification = verifyAuditLogChainIntegrity();
  res.json({
    ...verification,
    ledgerEpoch: getLedgerEpoch(),
    stateRevision: getStateRevision(),
    verifiedAtUtc: new Date().toISOString(),
  });
});

app.get('/api/analytics/verified-track-record', (_req, res) => {
  const portfolio = getPortfolioSummary();
  const orders = getOrders(500);
  const openPositions = getOpenPositions();
  const closedOutcomes = getClosedTradeOutcomes(500);
  const pnlHistory = getPnlHistory(720);
  const regimeMemories = getRegimeMemories(400);
  const auditIntegrity = verifyAuditLogChainIntegrity();
  const executionMode = getTradingMode();
  const liveExecutionEnabled = isLiveExecutionEnabled();

  const wins = closedOutcomes.filter((t) => t.pnlUsd >= 0);
  const losses = closedOutcomes.filter((t) => t.pnlUsd < 0);
  const grossProfitUsd = wins.reduce((sum, t) => sum + t.pnlUsd, 0);
  const grossLossAbsUsd = Math.abs(losses.reduce((sum, t) => sum + t.pnlUsd, 0));
  const totalNetUsd = closedOutcomes.reduce((sum, t) => sum + t.pnlUsd, 0);
  const closedCount = closedOutcomes.length;

  const winRatePct =
    closedCount > 0 ? Number(((wins.length / closedCount) * 100).toFixed(2)) : null;
  const profitFactor =
    closedCount > 0 && grossLossAbsUsd > 0
      ? Number((grossProfitUsd / grossLossAbsUsd).toFixed(3))
      : null;
  const expectancyUsd =
    closedCount > 0 ? Number((totalNetUsd / closedCount).toFixed(2)) : null;
  const expectancyR =
    closedCount > 0
      ? Number((closedOutcomes.reduce((sum, t) => sum + t.rMultiple, 0) / closedCount).toFixed(3))
      : null;
  const avgWinUsd =
    wins.length > 0 ? Number((grossProfitUsd / wins.length).toFixed(2)) : null;
  const avgLossUsd =
    losses.length > 0 ? Number((-grossLossAbsUsd / losses.length).toFixed(2)) : null;
  const bestTradeUsd =
    closedCount > 0 ? Number(Math.max(...closedOutcomes.map((t) => t.pnlUsd)).toFixed(2)) : null;
  const worstTradeUsd =
    closedCount > 0 ? Number(Math.min(...closedOutcomes.map((t) => t.pnlUsd)).toFixed(2)) : null;

  let peakEq = portfolio.initialEquityUsd;
  let curveMaxDdPct = 0;
  for (const pt of pnlHistory) {
    if (pt.totalEquityUsd > peakEq) peakEq = pt.totalEquityUsd;
    if (peakEq > 0) {
      const dd = ((peakEq - pt.totalEquityUsd) / peakEq) * 100;
      if (dd > curveMaxDdPct) curveMaxDdPct = dd;
    }
  }
  const maxObservedDrawdownPct = Number(
    Math.max(portfolio.currentDrawdownPct, curveMaxDdPct).toFixed(2),
  );

  let sharpeProxy: number | null = null;
  if (pnlHistory.length >= 10) {
    const returns: number[] = [];
    for (let i = 1; i < pnlHistory.length; i += 1) {
      const prevEq = pnlHistory[i - 1].totalEquityUsd;
      const curEq = pnlHistory[i].totalEquityUsd;
      if (prevEq > 0 && Number.isFinite(curEq)) {
        returns.push((curEq - prevEq) / prevEq);
      }
    }
    if (returns.length >= 9) {
      const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
      const variance =
        returns.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, returns.length - 1);
      const stdDev = Math.sqrt(variance);
      if (stdDev > 1e-9) {
        sharpeProxy = Number(((mean / stdDev) * Math.sqrt(returns.length)).toFixed(3));
      }
    }
  }

  const regimeMap = new Map<
    string,
    { regime: string; tradesCount: number; wins: number; losses: number; sumR: number; netPnlUsd: number }
  >();
  for (const mem of regimeMemories) {
    if (mem.outcomeStatus !== 'WIN' && mem.outcomeStatus !== 'LOSS') continue;
    const bucket = regimeMap.get(mem.regime) ?? {
      regime: mem.regime,
      tradesCount: 0,
      wins: 0,
      losses: 0,
      sumR: 0,
      netPnlUsd: 0,
    };
    bucket.tradesCount += 1;
    if (mem.outcomeStatus === 'WIN') bucket.wins += 1;
    else bucket.losses += 1;
    bucket.sumR += Number(mem.rMultiple ?? 0);
    bucket.netPnlUsd += Number(mem.realizedNetUsd ?? 0);
    regimeMap.set(mem.regime, bucket);
  }
  const regimeEdgeBreakdown = Array.from(regimeMap.values()).map((b) => ({
    regime: b.regime,
    tradesCount: b.tradesCount,
    wins: b.wins,
    losses: b.losses,
    winRatePct: Number(((b.wins / b.tradesCount) * 100).toFixed(1)),
    avgRMultiple: Number((b.sumR / b.tradesCount).toFixed(3)),
    netPnlUsd: Number(b.netPnlUsd.toFixed(2)),
  }));

  const sampleSize = {
    closedTradesCount: closedCount,
    openPositionsCount: openPositions.length,
    totalOrdersCount: orders.length,
    filledOrdersCount: orders.filter((o) => o.status === 'FILLED').length,
    rejectedOrdersCount: orders.filter((o) => o.status === 'REJECTED').length,
    pnlSnapshotsCount: pnlHistory.length,
    regimeMemoriesCount: regimeMemories.length,
  };

  const performance = {
    initialEquityUsd: portfolio.initialEquityUsd,
    currentEquityUsd: portfolio.totalEquityUsd,
    realizedPnlUsd: portfolio.realizedPnlUsd,
    unrealizedPnlUsd: portfolio.unrealizedPnlUsd,
    totalFeesUsd: portfolio.totalFeesUsd,
    winCount: wins.length,
    lossCount: losses.length,
    winRatePct,
    profitFactor,
    expectancyUsd,
    expectancyR,
    avgWinUsd,
    avgLossUsd,
    bestTradeUsd,
    worstTradeUsd,
    maxObservedDrawdownPct,
    sharpeProxy,
  };

  const statisticalConfidence =
    closedCount >= 100
      ? 'HIGH_SAMPLE'
      : closedCount >= 30
        ? 'MODERATE_SAMPLE'
        : 'INSUFFICIENT_SAMPLE';

  const ledgerEpoch = getLedgerEpoch();
  const stateRevision = getStateRevision();
  const proofDigestSha256 = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        ledgerEpoch,
        stateRevision,
        executionMode,
        sampleSize,
        performance,
        latestAuditHash: auditIntegrity.latestHash,
      }),
      'utf8',
    )
    .digest('hex');

  const liveCalibration = computeLiveCalibrationProfile({
    closedOutcomes,
    regimeMemories,
    strategyPruningReport: evaluateStrategyHealthFromOutcomes(closedOutcomes),
  });

  res.json({
    verifiedFromLedger: true,
    executionMode,
    liveExecutionEnabled,
    ledgerEpoch,
    stateRevision,
    statisticalConfidence,
    sampleSize,
    performance,
    strategyHealth: evaluateStrategyHealthFromOutcomes(closedOutcomes),
    regimeEdgeBreakdown,
    liveCalibration,
    auditSeal: {
      chainValid: auditIntegrity.valid,
      checkedEntries: auditIntegrity.checkedCount,
      brokenIds: auditIntegrity.brokenIds,
      latestAuditHash: auditIntegrity.latestHash,
      proofDigestSha256,
    },
    disclaimer: liveExecutionEnabled
      ? 'Số liệu tổng hợp trực tiếp từ sổ cái SQLite/PostgreSQL. Kết quả quá khứ không đảm bảo lợi nhuận tương lai.'
      : 'Số liệu trích xuất 100% từ các lệnh PAPER đã khớp theo giá thị trường thật (chế độ Live Execution đang khóa an toàn).',
    generatedAtUtc: new Date().toISOString(),
  });
});

app.get('/api/analytics/calibration', (_req, res) => {
  res.json({
    calibration: getLiveCalibrationProfile(),
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.get('/api/analytics/strategy-health', (_req, res) => {
  res.json({
    strategyHealth: getLiveStrategyPruningReport(),
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

// --- Multi-Channel Smart Alert Console (Telegram / Discord / Web Push) ---

app.get('/api/notifications/config', (_req, res) => {
  res.json({
    config: getNotificationChannelConfigSummary(),
    receipts: getNotificationDeliveryReceipts(30),
    stateRevision: getStateRevision(),
  });
});

app.post('/api/notifications/config', (req, res) => {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'EXCHANGE_ADMIN';
  try {
    const config = updateNotificationChannelConfig(req.body ?? {});
    bumpStateRevision();
    appendAuditLog({
      category: 'SECURITY',
      severity: 'INFO',
      actor,
      action: 'NOTIFICATION_CHANNELS_UPDATED',
      details: `Cập nhật kênh cảnh báo đa nền tảng: Telegram=${config.telegramEnabled ? 'ON' : 'OFF'}, Discord=${config.discordEnabled ? 'ON' : 'OFF'}, WebPush=${config.webPushEnabled ? 'ON' : 'OFF'}, Priority=${config.minPriority}, Cooldown=${config.cooldownSec}s.`,
    });
    autoExecRuntime.broadcastStateSync?.('NOTIFICATION_CONFIG_UPDATED');
    res.json({
      ok: true,
      config,
      receipts: getNotificationDeliveryReceipts(30),
      stateRevision: getStateRevision(),
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? redactSecrets(err.message) : 'Cấu hình kênh cảnh báo không hợp lệ.',
    });
  }
});

app.post('/api/notifications/test', async (req, res) => {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'EXCHANGE_ADMIN';
  const result = await dispatchNotificationEvent({
    eventType: 'SYSTEM_TEST',
    priority: 'INFO',
    dedupeKey: `TEST-${Date.now()}`,
    title: 'OMNISENT AI · Kiểm tra kênh cảnh báo thời gian thực',
    body: `Kết nối cảnh báo đa kênh hoạt động ổn định.\nOperator: ${actor}\nUTC: ${new Date().toISOString()}`,
  });
  res.json({
    ok: result.dispatched,
    results: result.results,
    receipts: getNotificationDeliveryReceipts(30),
  });
});

// --- Web Push (VAPID RFC 8291/8292) & Zero-VPS Always-On Cloud Engine API ---

app.get('/api/notifications/push/vapid-key', async (req, res) => {
  const vapidState = getVapidKeyState();
  if (!vapidState.available || !vapidState.bundle) {
    res.status(503).json({
      ok: false,
      code: 'PUSH_VAPID_NOT_CONFIGURED',
      source: vapidState.source,
      error: vapidState.error || 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be configured in production.',
    });
    return;
  }
  const vapid = vapidState.bundle;
  if (isPostgresReplicationEnabled() && getPgSyncDiagnostics().pendingJobs > 0) {
    await flushPgSyncQueue(1500).catch(() => null);
  }
  const auth = resolveAuthFromHeaders(req.headers, hasClaimedAuthCredential);
  if (!auth.authenticated) {
    res.json({
      ok: true,
      publicKey: vapid.publicKey,
      source: vapid.source,
    });
    return;
  }
  const activeSubs = listActiveWebPushSubscriptions(200);
  res.json({
    ok: true,
    publicKey: vapid.publicKey,
    source: vapid.source,
    activeSubscriptionsCount: activeSubs.length,
    subscriptions: activeSubs.map((s) => ({
      id: s.id,
      platform: s.platform,
      actor: s.actor,
      lastDeliveredAtUtc: s.lastDeliveredAtUtc,
      updatedAtUtc: s.updatedAtUtc,
    })),
  });
});

app.get('/api/notifications/push/subscriptions', (_req, res) => {
  const activeSubs = listActiveWebPushSubscriptions(200);
  res.json({
    ok: true,
    activeSubscriptionsCount: activeSubs.length,
    subscriptions: activeSubs.map((s) => ({
      id: s.id,
      platform: s.platform,
      actor: s.actor,
      lastDeliveredAtUtc: s.lastDeliveredAtUtc,
      updatedAtUtc: s.updatedAtUtc,
    })),
  });
});

app.post('/api/notifications/push/subscribe', async (req, res) => {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'OPERATOR';
  const vapidState = getVapidKeyState();
  if (!vapidState.available || !vapidState.bundle) {
    res.status(503).json({
      ok: false,
      code: 'PUSH_VAPID_NOT_CONFIGURED',
      source: vapidState.source,
      error: vapidState.error || 'Cannot register Web Push subscription without persistent VAPID keys in production.',
    });
    return;
  }
  const check = validateWebPushSubscriptionInput(req.body?.subscription ?? req.body);
  if (!check.valid || !check.endpoint || !check.p256dh || !check.authSecret) {
    res.status(400).json({ ok: false, error: check.error || 'Push subscription payload invalid.' });
    return;
  }
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 180);
  const platform = String(req.body?.platform || (userAgent.includes('Android') ? 'android' : 'web')).slice(0, 48);
  const record = upsertWebPushSubscription({
    endpoint: check.endpoint,
    p256dh: check.p256dh,
    authSecret: check.authSecret,
    userAgent,
    platform,
    actor,
  });
  // Auto-enable Web Push channel once user subscribes a device
  const currentCfg = getNotificationChannelConfigSummary();
  if (!currentCfg.webPushEnabled) {
    updateNotificationChannelConfig({ webPushEnabled: true });
  }
  appendAuditLog({
    category: 'SECURITY',
    severity: 'INFO',
    actor,
    action: 'WEB_PUSH_SUBSCRIBED',
    details: `Đăng ký thiết bị Web Push (${record.id} · ${record.platform}).`,
  });
  if (isPostgresReplicationEnabled()) {
    await flushPgSyncQueue(2000).catch(() => null);
  }
  res.json({
    ok: true,
    subscriptionId: record.id,
    activeSubscriptionsCount: listActiveWebPushSubscriptions(200).length,
    config: getNotificationChannelConfigSummary(),
  });
});

app.post('/api/notifications/push/unsubscribe', async (req, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
  if (!endpoint) {
    res.status(400).json({ ok: false, error: 'Missing subscription endpoint.' });
    return;
  }
  const removed = deactivateWebPushSubscription(endpoint);
  if (removed && isPostgresReplicationEnabled()) {
    await flushPgSyncQueue(2000).catch(() => null);
  }
  const activeCount = listActiveWebPushSubscriptions(200).length;
  res.json({ ok: true, removed, activeSubscriptionsCount: activeCount });
});

app.get('/api/cloud/status', (_req, res) => {
  res.json(getAlwaysOnCloudStatus());
});

app.post('/api/cloud/tasks', async (req, res) => {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'TRADER';
  const taskId = typeof req.body?.taskId === 'string' ? req.body.taskId.trim() : '';
  const tasks = listCloudTasks();
  const target = tasks.find((t) => t.id === taskId);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Cloud task không tồn tại.' });
    return;
  }
  if (typeof req.body?.enabled === 'boolean' || typeof req.body?.intervalSec === 'number') {
    const nextInterval =
      typeof req.body?.intervalSec === 'number' && Number.isFinite(req.body.intervalSec)
        ? Math.max(60, Math.min(86_400, Math.round(req.body.intervalSec)))
        : target.intervalSec;
    const nextEnabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : target.enabled;
    upsertCloudTask({
      ...target,
      enabled: nextEnabled,
      intervalSec: nextInterval,
      updatedAtUtc: new Date().toISOString(),
    });
  }
  let triggerSummary: Awaited<ReturnType<typeof runAlwaysOnCloudCycle>> | null = null;
  if (req.body?.runNow === true) {
    triggerSummary = await runAlwaysOnCloudCycle('MANUAL_TRIGGER', { forceTaskId: target.id, maxBatch: 1 });
  }
  appendAuditLog({
    category: 'SYSTEM',
    severity: 'INFO',
    actor,
    action: 'CLOUD_TASK_UPDATED',
    details: `Cập nhật Cloud Task ${target.id} (${target.taskType}): runNow=${Boolean(req.body?.runNow)}.`,
  });
  res.json({
    ok: true,
    triggerSummary,
    status: getAlwaysOnCloudStatus(),
  });
});

async function handleCloudCronRequest(req: express.Request, res: express.Response): Promise<void> {
  const configuredCronSecret = process.env.CRON_SECRET?.trim() ?? '';
  const bearer = extractBearerOrAdminToken(req.headers);
  const cronHeader =
    typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'].trim() : '';
  const suppliedCron = cronHeader || bearer;

  if (configuredCronSecret) {
    if (!timingSafeTokenEqual(configuredCronSecret, suppliedCron)) {
      res.status(401).json({ ok: false, error: 'CRON_SECRET không hợp lệ hoặc bị thiếu.', code: 'CRON_AUTH_REQUIRED' });
      return;
    }
  } else {
    const auth = await verifySuppliedTokenDistributed(suppliedCron);
    const enforced = isAuthEnforced(hasClaimedAuthCredential);
    if (enforced && (!auth.authenticated || (auth.role !== 'TRADER' && auth.role !== 'SYSTEM_ADMIN'))) {
      res.status(401).json({ ok: false, error: 'Yêu cầu xác thực để kích hoạt Cloud Cron.', code: 'AUTH_REQUIRED' });
      return;
    }
  }

  const sourceHeader = String(req.headers['x-cloud-runner'] || '').toUpperCase();
  const runnerSource =
    sourceHeader === 'CLOUDFLARE_CRON'
      ? 'CLOUDFLARE_CRON'
      : req.method === 'GET'
        ? 'VERCEL_CRON'
        : 'MANUAL_TRIGGER';
  const maxBatch =
    typeof req.body?.maxBatch === 'number' && Number.isFinite(req.body.maxBatch)
      ? Math.max(1, Math.min(8, Math.round(req.body.maxBatch)))
      : undefined;

  const cycleResult = await runAlwaysOnCloudCycle(runnerSource, { maxBatch });

  // If FULL_AUTO / SEMI_AUTO is armed, chain an auto-execution cycle cleanly inside the same serverless cron window
  const autoCfg = getAutoExecutionConfig();
  const mode = getTradingMode();
  let autoCycleTriggered = false;
  if (autoCfg.enabled && (mode === 'FULL_AUTO' || mode === 'SEMI_AUTO')) {
    await runAutonomousExecutionCycle('CRON_TRIGGER');
    autoCycleTriggered = true;
  }

  if (isPostgresReplicationEnabled()) {
    await flushPgSyncQueue(2500).catch(() => null);
  }

  res.json({
    ok: true,
    cycleResult,
    autoCycleTriggered,
    cloudStatus: getAlwaysOnCloudStatus(),
    stateRevision: getStateRevision(),
  });
}

app.get('/api/cloud/cron', (req, res) => {
  void handleCloudCronRequest(req, res);
});

app.post('/api/cloud/cron', (req, res) => {
  void handleCloudCronRequest(req, res);
});

app.get('/api/settings/user', (_req, res) => {
  res.json({ ok: true, settings: getUserSettings('default') });
});

function handleUpdateUserSettings(req: express.Request, res: express.Response): void {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'OPERATOR';
  const prev = getUserSettings('default');
  const raw = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const nextLocale = raw.locale === 'en' || raw.locale === 'vi' ? raw.locale : prev.locale;
  const nextTimezone =
    typeof raw.timezone === 'string' && raw.timezone.trim()
      ? raw.timezone.trim().slice(0, 64)
      : prev.timezone;
  const nextSymbol =
    typeof raw.defaultSymbol === 'string' && /^[A-Z0-9/-]{3,24}$/i.test(raw.defaultSymbol.trim())
      ? raw.defaultSymbol.trim().toUpperCase()
      : prev.defaultSymbol;
  const nextWhaleMin = clampFinite(raw.whaleAlertMinUsd, 50_000, 100_000_000, prev.whaleAlertMinUsd);
  const nextBgSync =
    typeof raw.backgroundSyncEnabled === 'boolean'
      ? raw.backgroundSyncEnabled
      : prev.backgroundSyncEnabled;
  const nextLowBw =
    typeof raw.lowBandwidthMode === 'boolean' ? raw.lowBandwidthMode : prev.lowBandwidthMode;

  const next = saveUserSettings({
    id: 'default',
    actor,
    locale: nextLocale,
    timezone: nextTimezone,
    defaultSymbol: nextSymbol,
    whaleAlertMinUsd: nextWhaleMin,
    backgroundSyncEnabled: nextBgSync,
    lowBandwidthMode: nextLowBw,
    updatedAtUtc: new Date().toISOString(),
  });
  res.json({ ok: true, settings: next, stateRevision: getStateRevision() });
}

app.post('/api/settings/user', handleUpdateUserSettings);
app.put('/api/settings/user', handleUpdateUserSettings);

// --- Live Execution 2-Step Passphrase Arming Gate ---

app.get('/api/execution/live-status', async (_req, res) => {
  await hydrateLiveArmStateFromDistributed();
  res.json(
    getLiveExecutionArmStatus({
      exchanges: buildMergedExchanges(),
      authEnforced: isAuthEnforced(hasClaimedAuthCredential),
    }),
  );
});

app.post('/api/execution/live-arm', async (req, res) => {
  await hydrateLiveArmStateFromDistributed();
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'SYSTEM_ADMIN';
  const exchangeId = String(req.body?.exchangeId || '').trim().toLowerCase();
  const passphrase = String(req.body?.passphrase || '').trim();
  const ttlMinutes = Number(req.body?.ttlMinutes ?? 30);

  if (!passphrase) {
    res.status(400).json({ ok: false, error: 'Yêu cầu nhập mật khẩu / token xác thực để mở khóa cổng Live 2 lớp.' });
    return;
  }

  let verifiedOperator = false;
  const creds = listAuthCredentials();
  if (creds.some((c) => verifyPasswordScrypt(passphrase, c.passwordHash))) {
    verifiedOperator = true;
  } else if (getConfiguredEnvTokens().some((e) => timingSafeTokenEqual(e.token, passphrase))) {
    verifiedOperator = true;
  } else if (!isAuthEnforced(hasClaimedAuthCredential) && passphrase === 'ARM LIVE') {
    verifiedOperator = true;
  }

  if (!verifiedOperator) {
    appendAuditLog({
      category: 'SECURITY',
      severity: 'CRITICAL',
      actor,
      action: 'LIVE_ARM_AUTH_FAILED',
      details: `Từ chối mở khóa Live Execution trên ${exchangeId.toUpperCase()}: mật khẩu xác nhận 2 lớp không khớp.`,
    });
    res.status(401).json({
      ok: false,
      error: !isAuthEnforced(hasClaimedAuthCredential)
        ? 'Xác nhận 2 lớp không đúng (chế độ Dev nhập đúng cụm "ARM LIVE" hoặc thiết lập mật khẩu quản trị scrypt).'
        : 'Mật khẩu xác thực điều hành 2 lớp không chính xác.',
    });
    return;
  }

  const armed = armLiveExecutionGate({
    exchangeId,
    exchanges: buildMergedExchanges(),
    actor,
    ttlMinutes,
  });
  if (!armed.ok) {
    res.status(400).json(armed);
    return;
  }

  await syncLiveArmStateToDistributed();
  appendAuditLog({
    category: 'SECURITY',
    severity: 'WARNING',
    actor,
    action: 'LIVE_EXECUTION_ARMED',
    details: `Mở khóa cổng 2 lớp Live Execution cho sàn ${armed.status.armedExchangeId?.toUpperCase()} (${armed.status.armedEnvironment}, hiệu lực ${Math.round(armed.status.remainingSeconds / 60)} phút).`,
  });
  autoExecRuntime.broadcastStateSync?.('LIVE_GATE_ARMED');
  res.json({ ok: true, status: armed.status });
});

app.post('/api/execution/live-disarm', async (req, res) => {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'RISK_OFFICER';
  disarmLiveExecutionGate();
  await syncLiveArmStateToDistributed();
  appendAuditLog({
    category: 'SECURITY',
    severity: 'INFO',
    actor,
    action: 'LIVE_EXECUTION_DISARMED',
    details: 'Đã ngắt khóa cổng Live Execution, quay về an toàn Paper-only.',
  });
  autoExecRuntime.broadcastStateSync?.('LIVE_GATE_DISARMED');
  res.json({
    ok: true,
    status: getLiveExecutionArmStatus({
      exchanges: buildMergedExchanges(),
      authEnforced: isAuthEnforced(hasClaimedAuthCredential),
    }),
  });
});

// --- Multi-Device Workspace Sync Snapshot Export / Import ---

app.get('/api/sync/workspace-export', (_req, res) => {
  const payload = {
    schemaVersion: 1,
    exportedAtUtc: new Date().toISOString(),
    ledgerEpoch: getLedgerEpoch(),
    stateRevision: getStateRevision(),
    tradingMode: getTradingMode(),
    riskConfig: getRiskConfig(),
    autoExecutionConfig: getAutoExecutionConfig(),
    notificationPreferences: getNotificationChannelConfigSummary(),
  };
  const integrityHash = crypto
    .createHash('sha256')
    .update(stableJsonString(payload), 'utf8')
    .digest('hex');
  res.json({
    ...payload,
    integrityHash,
  });
});

app.post('/api/sync/workspace-import', (req, res) => {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'SYSTEM_ADMIN';
  const body = req.body as Partial<{
    schemaVersion: number;
    exportedAtUtc: string;
    ledgerEpoch: string;
    stateRevision: number;
    tradingMode: TradingMode;
    riskConfig: Partial<RiskConfig>;
    autoExecutionConfig: Partial<AutoExecutionConfig>;
    notificationPreferences: unknown;
    integrityHash: string;
  }>;
  if (!body || (typeof body.riskConfig !== 'object' && typeof body.autoExecutionConfig !== 'object')) {
    res.status(400).json({ ok: false, error: 'Snapshot đồng bộ workspace không hợp lệ.' });
    return;
  }

  const providedHash = typeof body.integrityHash === 'string' ? body.integrityHash.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{64}$/.test(providedHash)) {
    res.status(400).json({
      ok: false,
      code: 'INTEGRITY_SIGNATURE_REQUIRED',
      error: 'Thiếu hoặc sai định dạng chữ ký SHA-256 (integrityHash) của Workspace Snapshot.',
    });
    return;
  }

  const { integrityHash: _omitted, ...unsignedPayload } = body;
  const expectedCanonicalHash = crypto
    .createHash('sha256')
    .update(stableJsonString(unsignedPayload), 'utf8')
    .digest('hex');
  const expectedLegacyHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(unsignedPayload), 'utf8')
    .digest('hex');
  const validHash =
    timingSafeTokenEqual(expectedCanonicalHash, providedHash) ||
    timingSafeTokenEqual(expectedLegacyHash, providedHash);
  if (!validHash) {
    res.status(400).json({
      ok: false,
      code: 'INTEGRITY_MISMATCH',
      error: 'Chữ ký SHA-256 của Workspace Snapshot không khớp — từ chối khôi phục.',
    });
    return;
  }

  if (body.riskConfig && typeof body.riskConfig === 'object') {
    const cur = getRiskConfig();
    saveRiskConfig({
      ...cur,
      riskPerTradePct: clampFinite(body.riskConfig.riskPerTradePct, 0.05, 2, cur.riskPerTradePct),
      maxRiskPerTradePct: clampFinite(body.riskConfig.maxRiskPerTradePct, 0.1, 3, cur.maxRiskPerTradePct),
      dailyLossLimitPct: clampFinite(body.riskConfig.dailyLossLimitPct, 0.5, 10, cur.dailyLossLimitPct),
      weeklyLossLimitPct: clampFinite(body.riskConfig.weeklyLossLimitPct, 1, 20, cur.weeklyLossLimitPct),
      maxDrawdownPct: clampFinite(body.riskConfig.maxDrawdownPct, 2, 25, cur.maxDrawdownPct),
      defaultLeverage: Math.round(clampFinite(body.riskConfig.defaultLeverage, 1, 10, cur.defaultLeverage)),
      maxLeverage: Math.round(clampFinite(body.riskConfig.maxLeverage, 1, 10, cur.maxLeverage)),
      maxOpenPositions: Math.round(clampFinite(body.riskConfig.maxOpenPositions, 1, 10, cur.maxOpenPositions)),
      minRiskReward: clampFinite(body.riskConfig.minRiskReward, 1, 5, cur.minRiskReward),
      maxSingleAssetExposurePct: clampFinite(
        body.riskConfig.maxSingleAssetExposurePct,
        10,
        50,
        cur.maxSingleAssetExposurePct,
      ),
      allowMartingale: false,
      requireStopLoss: true,
    });
  }

  if (body.autoExecutionConfig && typeof body.autoExecutionConfig === 'object') {
    const clampedAuto = clampAutoExecutionConfig(body.autoExecutionConfig, getAutoExecutionConfig());
    const syncedAuto = syncAutoConfigWithRiskConfig(clampedAuto, getRiskConfig());
    saveAutoExecutionConfig({ ...syncedAuto, enabled: false });
  }

  bumpStateRevision();
  appendAuditLog({
    category: 'SYSTEM',
    severity: 'INFO',
    actor,
    action: 'WORKSPACE_SYNC_IMPORTED',
    details: 'Khôi phục & đồng bộ cấu hình rủi ro và Auto-Execution từ Workspace Snapshot.',
  });
  autoExecRuntime.broadcastStateSync?.('WORKSPACE_IMPORTED');
  res.json({
    ok: true,
    riskConfig: getRiskConfig(),
    autoExecutionConfig: getAutoExecutionConfig(),
    stateRevision: getStateRevision(),
    ledgerEpoch: getLedgerEpoch(),
  });
});

app.post('/api/admin/db/migrate', async (_req, res) => {
  if (!getPostgresPool()) {
    res.status(503).json({
      ok: false,
      code: 'POSTGRES_NOT_CONFIGURED',
      error: 'DATABASE_URL chưa được cấu hình — hệ thống đang chạy ở chế độ SQLite WAL cục bộ.',
      diagnostics: getDatabaseDiagnostics(),
    });
    return;
  }

  try {
    const migration = await applyPostgresMigrations();
    const hydration = await hydrateDatabaseFromPostgres();
    const probe = await verifyPostgresConnection(3000);
    appendAuditLog({
      category: 'SYSTEM',
      severity: 'INFO',
      actor: 'SYSTEM_ADMIN',
      action: 'POSTGRES_MIGRATION_EXECUTED',
      details: `Áp dụng PostgreSQL migration (v${migration.currentVersion}), hydrated=${hydration.hydrated}, seeded=${hydration.seeded}.`,
    });
    res.json({
      ok: true,
      migration,
      hydration,
      probe,
      diagnostics: getDatabaseDiagnostics(),
    });
  } catch (err) {
    const probe = await verifyPostgresConnection(2000).catch(() => null);
    res.status(503).json({
      ok: false,
      code: 'POSTGRES_MIGRATION_FAILED',
      error: 'Không thể kết nối hoặc áp dụng migration lên PostgreSQL.',
      detail: redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 200),
      probe,
      diagnostics: getDatabaseDiagnostics(),
    });
  }
});

app.post('/api/admin/db/sync', async (_req, res) => {
  if (!getPostgresPool()) {
    res.status(503).json({
      ok: false,
      code: 'POSTGRES_NOT_CONFIGURED',
      error: 'DATABASE_URL chưa được cấu hình — không thể đồng bộ lên PostgreSQL.',
      pgSync: getPgSyncDiagnostics(),
    });
    return;
  }

  try {
    const flushed = await flushPgSyncQueue(5000);
    const snapshotSync = await pushSqliteSnapshotToPostgres(db);
    const probe = await verifyPostgresConnection(3000);
    appendAuditLog({
      category: 'SYSTEM',
      severity: 'INFO',
      actor: 'SYSTEM_ADMIN',
      action: 'POSTGRES_MANUAL_SYNC',
      details: `Đồng bộ snapshot SQLite -> PostgreSQL (${snapshotSync.rowsSynced} bản ghi, flushed=${flushed.flushed}).`,
    });
    res.json({
      ok: true,
      flushed,
      snapshotSync,
      probe,
      pgSync: getPgSyncDiagnostics(),
    });
  } catch (err) {
    res.status(503).json({
      ok: false,
      code: 'POSTGRES_SYNC_FAILED',
      error: 'Đồng bộ PostgreSQL thất bại.',
      detail: redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 200),
      pgSync: getPgSyncDiagnostics(),
    });
  }
});

app.post('/api/admin/vault/rotate', (req, res) => {
  const actor = (req as AuthenticatedRequest).auth?.actor ?? 'SYSTEM_ADMIN';
  try {
    const exchangeRotation = rotateExchangeVaultCredentials(process.env);
    const notifRotation = rotateNotificationSecretsInVault(process.env);
    const hasFailure =
      exchangeRotation.failedExchangeIds.length > 0 || notifRotation.failed;
    appendAuditLog({
      category: 'SECURITY',
      severity: hasFailure ? 'WARNING' : 'INFO',
      actor,
      action: 'VAULT_KEYS_ROTATED',
      details: `Xoay khóa AES-256-GCM Vault sang kid=${exchangeRotation.activeKid}: rotatedExchanges=${exchangeRotation.rotatedExchanges}, skippedExchanges=${exchangeRotation.skippedExchanges}, notificationRotated=${notifRotation.rotated}, failed=${exchangeRotation.failedExchangeIds.length + (notifRotation.failed ? 1 : 0)}.`,
    });
    res.status(hasFailure ? 207 : 200).json({
      ok: !hasFailure,
      activeKid: exchangeRotation.activeKid,
      rotatedExchanges: exchangeRotation.rotatedExchanges,
      skippedExchanges: exchangeRotation.skippedExchanges,
      failedExchangeIds: exchangeRotation.failedExchangeIds,
      notificationSecretsRotated: notifRotation.rotated,
      notificationSecretsFailed: notifRotation.failed,
      stateRevision: getStateRevision(),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: redactSecrets(err instanceof Error ? err.message : 'Vault key rotation failed.'),
    });
  }
});

app.use(globalErrorMiddleware());

// --- Server & Vite Middleware Setup ---

export function attachWebSocketServers(server: http.Server): {
  wss: WebSocketServer;
  liveVoiceWss: WebSocketServer;
  broadcastTick: () => void;
  broadcastFastPriceTick: () => void;
  broadcastWhaleTransfers: (
    whaleTransferFeed: ReturnType<typeof whaleTransferCollector.getSnapshot>,
    newAlerts: ReturnType<typeof whaleTransferCollector.getSnapshot>['alerts'],
  ) => void;
  broadcastStateSync: (reason: string) => void;
} {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const liveVoiceWss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

  wss.on('error', () => {
    // non-fatal WebSocketServer error
  });
  liveVoiceWss.on('error', () => {
    // non-fatal Live Voice WebSocketServer error
  });

  const wsAuthMap = new WeakMap<WebSocket, AuthContext>();

  const buildScopedTelemetryPayload = (
    type: 'TELEMETRY_UPDATE' | 'PRICE_TICK_UPDATE',
    authenticated: boolean,
    snapshot: ReturnType<typeof syncPortfolioAndPositions>,
    correlationGuard?: ReturnType<typeof computePortfolioCorrelationGuard>,
  ): string => {
    const base = {
      type,
      tickers: marketFeed.getTickers(),
      liveFeedActive: marketFeed.isLiveFeedActive(),
      stateRevision: getStateRevision(),
      ledgerEpoch: getLedgerEpoch(),
      connectedDevicesCount: wss.clients.size,
      serverUtc: new Date().toISOString(),
    };
    if (!authenticated) {
      return JSON.stringify({
        ...base,
        authenticated: false,
        tradingMode: null,
        portfolio: null,
        positions: [],
        pnlPoint: null,
        ...(type === 'TELEMETRY_UPDATE'
          ? {
              correlationGuard: null,
              autoExecutionStatus: null,
              whaleTransferFeed: whaleTransferCollector.getSnapshot(),
            }
          : {}),
      });
    }
    return JSON.stringify({
      ...base,
      authenticated: true,
      tradingMode: getTradingMode(),
      portfolio: snapshot.portfolio,
      positions: snapshot.positions,
      pnlPoint: snapshot.latestPnlPoint,
      ...(type === 'TELEMETRY_UPDATE'
        ? {
            correlationGuard: correlationGuard ?? null,
            autoExecutionStatus: buildAutoExecutionStatus(),
            whaleTransferFeed: whaleTransferCollector.getSnapshot(),
          }
        : {}),
    });
  };

  liveVoiceWss.on('connection', async (clientWs, req) => {
    let activeBridge: Awaited<ReturnType<typeof openLiveQuantVoiceSession>> = null;
    clientWs.on('error', () => {
      activeBridge?.close();
    });

    const reqUrl = new URL(req.url || '/ws/live-voice', 'http://localhost');
    const symbol = reqUrl.searchParams.get('symbol') || 'BTC/USDT';
    const marketType = (reqUrl.searchParams.get('marketType') || 'PERPETUAL') as MarketType;
    const exchange = reqUrl.searchParams.get('exchange') || undefined;
    const locale = reqUrl.searchParams.get('locale') === 'en' ? 'en' : 'vi';

    const sendWsJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        try {
          clientWs.send(JSON.stringify(payload));
        } catch {
          // ignore closed client socket
        }
      }
    };

    let authCtx = resolveAuthFromHeaders(req.headers, hasClaimedAuthCredential);
    const enforced = isAuthEnforced(hasClaimedAuthCredential);
    if (!authCtx.authenticated) {
      const headerToken = extractBearerOrAdminToken(req.headers);
      if (headerToken) {
        authCtx = await verifySuppliedTokenDistributed(headerToken);
      }
    }

    if (enforced && !authCtx.authenticated) {
      const authenticatedViaFrame = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          cleanup();
          resolve(false);
        }, 3000);

        const onEarlyClose = () => {
          cleanup();
          resolve(false);
        };

        const onAuthMessage = (raw: unknown) => {
          void (async () => {
            try {
              const parsed = JSON.parse(String(raw)) as { type?: string; token?: string };
              if (parsed.type === 'AUTH' && typeof parsed.token === 'string') {
                const verified = await verifySuppliedTokenDistributed(parsed.token);
                if (verified.authenticated) {
                  authCtx = verified;
                  cleanup();
                  resolve(true);
                  return;
                }
              }
            } catch {
              // ignore non-auth / malformed frame before auth
            }
          })();
        };

        const cleanup = () => {
          clearTimeout(timer);
          clientWs.off('message', onAuthMessage);
          clientWs.off('close', onEarlyClose);
        };

        clientWs.on('message', onAuthMessage);
        clientWs.on('close', onEarlyClose);
      });

      if (!authenticatedViaFrame || !authCtx.authenticated) {
        sendWsJson({
          type: 'error',
          status: 'UNAUTHORIZED',
          message: locale === 'en' ? 'WebSocket authentication required.' : 'Yêu cầu xác thực WebSocket Live Voice.',
        });
        clientWs.close(1008, 'UNAUTHORIZED');
        return;
      }
    }

    sendWsJson({ type: 'AUTH_ACK', authenticated: authCtx.authenticated, role: authCtx.role });

    try {
      const ticker =
        marketFeed.getTicker(symbol, marketType, exchange) ??
        (await marketFeed.activatePair(symbol, marketType, exchange)) ??
        marketFeed.getTickers()[0];
      if (!ticker) {
        sendWsJson({
          type: 'error',
          status: 'ERROR',
          message: locale === 'en' ? 'No active ticker available.' : 'Chưa có dữ liệu cặp giao dịch.',
        });
        clientWs.close();
        return;
      }

      const ctx = await buildAiLiveTools({ ticker, locale });
      activeBridge = await openLiveQuantVoiceSession({
        symbol: ticker.symbol,
        marketType: ticker.marketType,
        exchange: ticker.exchange,
        locale,
        tools: ctx.tools,
        callbacks: {
          onReady: (meta) => sendWsJson({ type: 'ready', ...meta }),
          onAudioChunk: (audio) => sendWsJson({ type: 'audio', audio }),
          onInputTranscript: (text) => sendWsJson({ type: 'inputTranscript', text }),
          onOutputTranscript: (text) => sendWsJson({ type: 'outputTranscript', text }),
          onToolCall: (tool) => sendWsJson({ type: 'tool', ...tool }),
          onInteractionStatus: (status) => sendWsJson({ type: 'interactionStatus', status }),
          onInterrupted: () => sendWsJson({ type: 'interrupted' }),
          onError: (err) => sendWsJson({ type: 'error', ...err }),
          onClose: () => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.close();
            }
          },
        },
      });

      clientWs.on('message', (raw) => {
        if (!activeBridge) return;
        try {
          const msg = JSON.parse(raw.toString()) as {
            type?: string;
            data?: string;
            text?: string;
          };
          if (msg.type === 'audio' && typeof msg.data === 'string') {
            activeBridge.sendAudioChunk(msg.data);
          } else if (msg.type === 'text' && typeof msg.text === 'string') {
            activeBridge.sendTextPrompt(msg.text);
          }
        } catch {
          // ignore malformed audio/text frame
        }
      });

      clientWs.on('close', () => {
        activeBridge?.close();
        activeBridge = null;
      });
    } catch {
      activeBridge?.close();
      clientWs.close();
    }
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {
      // ignore aborted upgrade sockets
    });
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      if (reqUrl.pathname === '/ws' || reqUrl.pathname === '/ws/live-voice') {
        // Strict security guardrail: NEVER allow ?token= query parameters on WebSocket URLs
        if (reqUrl.searchParams.has('token')) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nX-Auth-Error: URL_TOKEN_FORBIDDEN\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        if (reqUrl.pathname === '/ws/live-voice') {
          liveVoiceWss.handleUpgrade(req, socket, head, (ws) => {
            liveVoiceWss.emit('connection', ws, req);
          });
        } else {
          const initialAuth = resolveAuthFromHeaders(req.headers, hasClaimedAuthCredential);
          wss.handleUpgrade(req, socket, head, (ws) => {
            wsAuthMap.set(ws, initialAuth);
            wss.emit('connection', ws, req);
          });
        }
      } else if (req.headers['sec-websocket-protocol'] !== 'vite-hmr') {
        socket.destroy();
      }
    } catch {
      socket.destroy();
    }
  });

  const broadcastTick = () => {
    if (wss.clients.size === 0 || isBroadcastingTick) return;
    isBroadcastingTick = true;
    try {
      const snapshot = syncPortfolioAndPositions();
      const correlationGuard = computePortfolioCorrelationGuard({
        positions: snapshot.positions,
        candlesBySymbol: buildCachedCandlesBySymbol(snapshot.positions),
        portfolio: snapshot.portfolio,
        riskConfig: getRiskConfig(),
      });
      const enforced = isAuthEnforced(hasClaimedAuthCredential);
      let publicPayload: string | null = null;
      let privatePayload: string | null = null;

      for (const client of wss.clients) {
        if (client.readyState !== WebSocket.OPEN) continue;
        const auth = wsAuthMap.get(client);
        const allowPrivate = !enforced || Boolean(auth?.authenticated);
        if (allowPrivate) {
          if (!privatePayload) {
            privatePayload = buildScopedTelemetryPayload('TELEMETRY_UPDATE', true, snapshot, correlationGuard);
          }
          client.send(privatePayload);
        } else {
          if (!publicPayload) {
            publicPayload = buildScopedTelemetryPayload('TELEMETRY_UPDATE', false, snapshot);
          }
          client.send(publicPayload);
        }
      }
    } finally {
      isBroadcastingTick = false;
    }
  };

  const broadcastStateSync = (reason: string) => {
    if (wss.clients.size === 0) return;
    const payload = JSON.stringify({
      type: 'STATE_REVISION_SYNC',
      reason,
      stateRevision: getStateRevision(),
      ledgerEpoch: getLedgerEpoch(),
      connectedDevicesCount: wss.clients.size,
      serverUtc: new Date().toISOString(),
    });
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      try {
        client.send(payload);
      } catch {
        // ignore closed client socket
      }
    }
  };

  autoExecRuntime.broadcastAutoStatus = broadcastTick;
  autoExecRuntime.broadcastStateSync = broadcastStateSync;
  autoExecRuntime.getConnectedDevicesCount = () => wss.clients.size;

  wss.on('connection', (ws) => {
    ws.on('error', () => {
      // ignore abrupt client socket disconnect errors
    });

    const sendCurrentTelemetry = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const enforced = isAuthEnforced(hasClaimedAuthCredential);
      const auth = wsAuthMap.get(ws);
      const allowPrivate = !enforced || Boolean(auth?.authenticated);
      const snapshot = syncPortfolioAndPositions();
      const correlationGuard = allowPrivate
        ? computePortfolioCorrelationGuard({
            positions: snapshot.positions,
            candlesBySymbol: buildCachedCandlesBySymbol(snapshot.positions),
            portfolio: snapshot.portfolio,
            riskConfig: getRiskConfig(),
          })
        : undefined;
      try {
        ws.send(buildScopedTelemetryPayload('TELEMETRY_UPDATE', allowPrivate, snapshot, correlationGuard));
      } catch {
        // ignore closed client socket
      }
    };

    ws.on('message', (raw) => {
      void (async () => {
        try {
          const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };
          if (msg.type === 'AUTH' && typeof msg.token === 'string') {
            const auth = await verifySuppliedTokenDistributed(msg.token);
            if (auth.authenticated) {
              wsAuthMap.set(ws, auth);
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'AUTH_ACK', authenticated: true, role: auth.role }));
              }
              sendCurrentTelemetry();
            } else if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'AUTH_ACK', authenticated: false }));
            }
          }
        } catch {
          // ignore non-JSON frames
        }
      })();
    });

    sendCurrentTelemetry();
  });

  // Fast 1s sub-second WebSocket price & SL/TP lifecycle tick fanout when real-time exchange frames arrive
  const broadcastFastPriceTick = () => {
    if (wss.clients.size === 0 || isBroadcastingTick) return;
    const hasPriceUpdates = marketFeed.consumePriceDirty();
    const hasOpenPositions = getOpenPositions().length > 0;
    if (!hasPriceUpdates && !hasOpenPositions) return;

    isBroadcastingTick = true;
    try {
      const snapshot = syncPortfolioAndPositions({
        skipSnapshotWriteIfUnchanged: true,
      });
      const enforced = isAuthEnforced(hasClaimedAuthCredential);
      let publicPayload: string | null = null;
      let privatePayload: string | null = null;

      for (const client of wss.clients) {
        if (client.readyState !== WebSocket.OPEN) continue;
        const auth = wsAuthMap.get(client);
        const allowPrivate = !enforced || Boolean(auth?.authenticated);
        if (allowPrivate) {
          if (!privatePayload) {
            privatePayload = buildScopedTelemetryPayload('PRICE_TICK_UPDATE', true, snapshot);
          }
          client.send(privatePayload);
        } else {
          if (!publicPayload) {
            publicPayload = buildScopedTelemetryPayload('PRICE_TICK_UPDATE', false, snapshot);
          }
          client.send(publicPayload);
        }
      }
    } finally {
      isBroadcastingTick = false;
    }
  };

  const broadcastWhaleTransfers = (
    whaleTransferFeed: ReturnType<typeof whaleTransferCollector.getSnapshot>,
    newAlerts: ReturnType<typeof whaleTransferCollector.getSnapshot>['alerts'],
  ) => {
    if (newAlerts.length > 0) {
      notifyWhaleAlertsAsync(newAlerts);
    }
    if (wss.clients.size === 0) return;
    const payload = JSON.stringify({
      type: 'WHALE_TRANSFER_ALERT',
      whaleTransferFeed,
      newAlerts,
      serverUtc: new Date().toISOString(),
    });
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      try {
        client.send(payload);
      } catch {
        // ignore closed client socket
      }
    }
  };

  return { wss, liveVoiceWss, broadcastTick, broadcastFastPriceTick, broadcastWhaleTransfers, broadcastStateSync };
}

async function startServer() {
  const server = http.createServer(app);
  const { broadcastTick, broadcastFastPriceTick, broadcastWhaleTransfers } =
    attachWebSocketServers(server);

  setInterval(broadcastFastPriceTick, 1000);

  // Periodic feed refresh every 8s (matches 7s probe floor without hitting rate limits)
  setInterval(async () => {
    await marketFeed.refreshFeed();
    broadcastTick();
  }, 8000);

  // Autonomous 9-Gate Auto-Execution Scheduler (evaluates when FULL_AUTO / SEMI_AUTO is armed)
  autoExecRuntime.workerHeartbeatMs = Date.now();
  setInterval(async () => {
    autoExecRuntime.workerHeartbeatMs = Date.now();
    const cfg = getAutoExecutionConfig();
    const mode = getTradingMode();
    if (!cfg.enabled || (mode !== 'FULL_AUTO' && mode !== 'SEMI_AUTO')) return;
    const elapsed = autoExecRuntime.lastCycleAtMs
      ? Date.now() - autoExecRuntime.lastCycleAtMs
      : cfg.scanIntervalSeconds * 1000;
    if (elapsed >= cfg.scanIntervalSeconds * 1000) {
      await runAutonomousExecutionCycle('SCHEDULER');
    }
  }, 10_000);

  registerCloudRuntimeHooks({
    reconcilePortfolio: () => {
      syncPortfolioAndPositions();
    },
    onStateChanged: (reason) => {
      autoExecRuntime.broadcastStateSync?.(reason);
    },
  });

  // Always-On Cloud Scheduler cadence in persistent Node dev/runtime (serverless deployments use /api/cloud/cron)
  const cloudLoopTimer = setInterval(() => {
    void runAlwaysOnCloudCycle('NODE_TIMER', { maxBatch: 2 }).catch(() => null);
  }, 120_000);
  cloudLoopTimer.unref?.();

  if (process.env.NODE_ENV !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server },
        ws: disableHmr ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (base === 'index.html') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (base === 'sw.js') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Service-Worker-Allowed', '/');
          } else if (base === 'manifest.webmanifest') {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/assets/') ||
        /\.(?:js|mjs|css|map|png|jpg|jpeg|svg|ico|webp|woff2?|json|webmanifest)$/i.test(req.path)
      ) {
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`OMNISENT AI Command Center listening on http://0.0.0.0:${port}`);
  });

  // Periodic WAL checkpoint every 5 minutes and graceful TRUNCATE checkpoint on shutdown
  const walCheckpointTimer = setInterval(() => {
    checkpointDatabase('PASSIVE');
  }, 5 * 60 * 1000);
  walCheckpointTimer.unref?.();

  const gracefulShutdown = () => {
    clearInterval(walCheckpointTimer);
    clearAutonomousReplenishmentTimer();
    whaleTransferCollector.stop();
    void flushPgSyncQueue(1500);
    checkpointDatabase('TRUNCATE');
    try {
      server.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.once('SIGTERM', gracefulShutdown);
  process.once('SIGINT', gracefulShutdown);

  // Run initial PostgreSQL hydration/probe, exchange feed probe, real-time Exchange WS streams, and 1h OHLCV warmup immediately
  // without blocking HTTP port binding so preview & health checks never stall during cold start.
  void (async () => {
    try {
      if (getPostgresPool()) {
        await hydrateDatabaseFromPostgres().catch(() => null);
      }
      await verifyPostgresConnection(2500).catch(() => null);
      await marketFeed.refreshFeed();
      whaleTransferCollector.start((whaleFeed, newAlerts) => {
        broadcastWhaleTransfers(whaleFeed, newAlerts);
      }, 14_000);
      await marketFeed.ensurePinnedPairsActivated(getOpenPositions());
      marketFeed.startRealtimeStreams();
      broadcastTick();
      await marketFeed.warmTopCandles();
    } catch {
      // Periodic 8s refresh and WS reconnect loops continue automatically
    }

    const bootCfg = getAutoExecutionConfig();
    const bootMode = getTradingMode();
    if (bootCfg.enabled && (bootMode === 'FULL_AUTO' || bootMode === 'SEMI_AUTO')) {
      autoExecRuntime.lastSummary = `Auto-Execution (${bootMode}) đang khởi chạy chu kỳ quét thị trường...`;
      scheduleAutonomousReplenishment(1200);
    }
  })();
}

if (!isVercelRuntime && !process.env.OMNISENT_SKIP_LISTEN) {
  startServer().catch((err) => {
    console.error('Failed to start OMNISENT AI server:', err);
    process.exit(1);
  });
}

export default app;
