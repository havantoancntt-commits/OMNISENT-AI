import type { DatabaseSync } from 'node:sqlite';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { OrderStateEvent } from '../src/engine/orderStateMachine.ts';
import type {
  AgentLogEntry,
  AgentState,
  AuditLogEntry,
  AutoExecutionConfig,
  AutoExecutionProposal,
  CloudAiResultRecord,
  CloudAiTaskDefinition,
  CloudAiTaskQueueItem,
  CloudExecutionLogRecord,
  CloudQueueStatus,
  CloudSystemEventRecord,
  CloudTaskType,
  CloudUsageMetricRecord,
  CloudUserSettings,
  PnlHistoryPoint,
  PortfolioSummary,
  Position,
  RegimeMemoryRecord,
  TradingMode,
  TradingSignal,
  WebPushSubscriptionRecord,
} from '../src/engine/types.ts';
import { applyPostgresMigrations, getPostgresPool } from './dbAdapter.ts';

export interface PgQueryable {
  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[]; rowCount?: number | null }>;
}

export interface PgSyncDiagnostics {
  configured: boolean;
  hydratedFromPg: boolean;
  seededPgOnBoot: boolean;
  pendingJobs: number;
  completedJobs: number;
  failedJobs: number;
  droppedJobs: number;
  lastSyncUtc: string | null;
  lastHydrationUtc: string | null;
  lastSyncError: string | null;
}

interface PgSyncJob {
  label: string;
  critical: boolean;
  run: (client: PgQueryable) => Promise<void>;
}

const MAX_PG_QUEUE_SIZE = 1500;
const pgSyncQueue: PgSyncJob[] = [];
let activeDrainPromise: Promise<void> | null = null;
let hydrationOncePromise: Promise<{
  hydrated: boolean;
  seeded: boolean;
  reason?: string;
}> | null = null;

const syncStats = {
  hydratedFromPg: false,
  seededPgOnBoot: false,
  completedJobs: 0,
  failedJobs: 0,
  droppedJobs: 0,
  lastSyncUtc: null as string | null,
  lastHydrationUtc: null as string | null,
  lastSyncError: null as string | null,
};

function sanitizePgError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown PostgreSQL error');
  return raw
    .replace(/(postgres(?:ql)?|redis|rediss):\/\/[^:\s]+:[^@\s]+@/gi, '$1://[REDACTED]:[REDACTED]@')
    .slice(0, 220);
}

function isPoolWithConnect(target: Pool | PgQueryable): target is Pool {
  return typeof (target as Pool).connect === 'function';
}

export async function withPgRepoTransaction<T>(
  target: Pool | PgQueryable,
  fn: (client: PgQueryable) => Promise<T>,
): Promise<T> {
  if (isPoolWithConnect(target)) {
    const client: PoolClient = await target.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      client.release();
    }
  }

  await target.query('BEGIN');
  try {
    const result = await fn(target);
    await target.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await target.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export function isPostgresReplicationEnabled(): boolean {
  if (process.env.OMNISENT_DISABLE_PG_SYNC === '1') return false;
  return Boolean(getPostgresPool());
}

export function getPgSyncDiagnostics(): PgSyncDiagnostics {
  return {
    configured: Boolean(getPostgresPool()),
    hydratedFromPg: syncStats.hydratedFromPg,
    seededPgOnBoot: syncStats.seededPgOnBoot,
    pendingJobs: pgSyncQueue.length,
    completedJobs: syncStats.completedJobs,
    failedJobs: syncStats.failedJobs,
    droppedJobs: syncStats.droppedJobs,
    lastSyncUtc: syncStats.lastSyncUtc,
    lastHydrationUtc: syncStats.lastHydrationUtc,
    lastSyncError: syncStats.lastSyncError,
  };
}

// --- Parameterized PostgreSQL Transactional Writers ---

export async function upsertAppStateInPg(
  q: PgQueryable,
  key: string,
  rawJsonValue: string,
  updatedAtUtc = new Date().toISOString(),
): Promise<void> {
  let jsonValue = rawJsonValue;
  try {
    JSON.parse(rawJsonValue);
  } catch {
    jsonValue = JSON.stringify(rawJsonValue);
  }
  await q.query(
    `INSERT INTO app_state (key, value, updated_at)
     VALUES ($1, $2::jsonb, $3::timestamptz)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    [key, jsonValue, updatedAtUtc],
  );
}

export async function upsertPositionInPg(q: PgQueryable, pos: Position): Promise<void> {
  await q.query(
    `INSERT INTO positions (
       id, symbol, exchange, market_type, side, quantity, entry_price, mark_price,
       stop_loss, initial_stop_loss, take_price, leverage, margin_usd,
       unrealized_pnl_usd, unrealized_pnl_pct, liquidation_price, funding_paid_usd,
       strategy_name, mode, opened_at_utc
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8,
       $9, $10, $11, $12, $13,
       $14, $15, $16, $17,
       $18, $19, $20::timestamptz
     )
     ON CONFLICT (id) DO UPDATE SET
       mark_price = EXCLUDED.mark_price,
       stop_loss = EXCLUDED.stop_loss,
       initial_stop_loss = COALESCE(EXCLUDED.initial_stop_loss, positions.initial_stop_loss),
       take_price = EXCLUDED.take_price,
       unrealized_pnl_usd = EXCLUDED.unrealized_pnl_usd,
       unrealized_pnl_pct = EXCLUDED.unrealized_pnl_pct,
       liquidation_price = EXCLUDED.liquidation_price,
       funding_paid_usd = EXCLUDED.funding_paid_usd`,
    [
      pos.id,
      pos.symbol,
      pos.exchange,
      pos.marketType,
      pos.side,
      pos.quantity,
      pos.entryPrice,
      pos.markPrice,
      pos.stopLoss,
      pos.initialStopLoss ?? pos.stopLoss,
      pos.takeProfit,
      pos.leverage,
      pos.marginUsd,
      pos.unrealizedPnlUsd,
      pos.unrealizedPnlPct,
      pos.liquidationPrice ?? null,
      pos.fundingPaidUsd,
      pos.strategyName,
      pos.mode,
      pos.openedAtUtc,
    ],
  );
}

export async function deletePositionInPg(q: PgQueryable, positionId: string): Promise<void> {
  await q.query('DELETE FROM positions WHERE id = $1', [positionId]);
}

export async function insertOrderInPg(
  q: PgQueryable,
  order: {
    id: string;
    idempotencyKey: string;
    symbol: string;
    exchange: string;
    marketType: string;
    side: string;
    orderType: string;
    quantity: number;
    price: number;
    stopLoss: number;
    takeProfit: number;
    leverage: number;
    feesUsd: number;
    slippageUsd: number;
    status: string;
    lifecycleState?: string;
    mode: string;
    strategyName: string;
    riskDecision: string;
    createdAtUtc: string;
  },
): Promise<void> {
  await q.query(
    `INSERT INTO orders (
       id, idempotency_key, symbol, exchange, market_type, side, order_type,
       quantity, price, stop_loss, take_profit, leverage, fees_usd, slippage_usd,
       status, lifecycle_state, mode, strategy_name, risk_decision, created_at_utc
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7,
       $8, $9, $10, $11, $12, $13, $14,
       $15, $16, $17, $18, $19, $20::timestamptz
     )
     ON CONFLICT (id) DO NOTHING`,
    [
      order.id,
      order.idempotencyKey,
      order.symbol,
      order.exchange,
      order.marketType,
      order.side,
      order.orderType,
      order.quantity,
      order.price,
      order.stopLoss,
      order.takeProfit,
      order.leverage,
      order.feesUsd,
      order.slippageUsd,
      order.status,
      order.lifecycleState ?? (order.status === 'FILLED' ? 'FILLED' : order.status === 'REJECTED' ? 'RISK_REJECTED' : 'CREATED'),
      order.mode,
      order.strategyName,
      order.riskDecision,
      order.createdAtUtc,
    ],
  );
}

export async function appendOrderStateEventInPg(
  q: PgQueryable,
  event: OrderStateEvent,
): Promise<void> {
  await q.query(
    `INSERT INTO order_state_events (
       id, order_id, from_state, to_state, reason, actor, metadata_json, timestamp_utc
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::timestamptz)
     ON CONFLICT (id) DO NOTHING`,
    [
      event.id,
      event.orderId,
      event.fromState ?? null,
      event.toState,
      event.reason,
      event.actor,
      event.metadataJson ?? null,
      event.timestampUtc,
    ],
  );
}

export async function appendAuditLogInPg(
  q: PgQueryable,
  entry: AuditLogEntry,
): Promise<void> {
  await q.query(
    `INSERT INTO audit_logs (
       id, category, severity, actor, action, details, timestamp_utc, prev_hash, record_hash
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9)
     ON CONFLICT (id) DO NOTHING`,
    [
      entry.id,
      entry.category,
      entry.severity,
      entry.actor,
      entry.action,
      entry.details,
      entry.timestampUtc,
      entry.prevHash ?? null,
      entry.recordHash ?? null,
    ],
  );
}

export async function upsertSignalInPg(q: PgQueryable, signal: TradingSignal): Promise<void> {
  await q.query(
    `INSERT INTO signals (id, symbol, exchange, payload_json, created_at_utc)
     VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)
     ON CONFLICT (id) DO UPDATE SET payload_json = EXCLUDED.payload_json, created_at_utc = EXCLUDED.created_at_utc`,
    [signal.id, signal.symbol, signal.exchange, JSON.stringify(signal), signal.timestampUtc],
  );
}

export async function upsertAgentInPg(q: PgQueryable, agent: AgentState): Promise<void> {
  await q.query(
    `INSERT INTO agent_registry (id, payload_json)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (id) DO UPDATE SET payload_json = EXCLUDED.payload_json`,
    [agent.id, JSON.stringify(agent)],
  );
}

export async function appendAgentLogInPg(q: PgQueryable, log: AgentLogEntry): Promise<void> {
  await q.query(
    `INSERT INTO agent_logs (id, agent_id, level, message, timestamp_utc)
     VALUES ($1, $2, $3, $4, $5::timestamptz)
     ON CONFLICT (id) DO NOTHING`,
    [log.id, log.agentId, log.level, log.message, log.timestampUtc],
  );
}

export async function insertPnlSnapshotInPg(q: PgQueryable, point: PnlHistoryPoint): Promise<void> {
  await q.query(
    `INSERT INTO pnl_snapshots (
       timestamp_ms, timestamp_utc, realized_pnl_usd, unrealized_pnl_usd,
       net_pnl_usd, total_equity_usd, open_positions_count, event_tag
     ) VALUES ($1, $2::timestamptz, $3, $4, $5, $6, $7, $8)`,
    [
      point.timestampMs,
      point.timestampUtc,
      point.realizedPnlUsd,
      point.unrealizedPnlUsd,
      point.netPnlUsd,
      point.totalEquityUsd,
      point.openPositionsCount,
      point.eventTag ?? null,
    ],
  );
}

export async function upsertAutoProposalInPg(
  q: PgQueryable,
  proposal: AutoExecutionProposal,
): Promise<void> {
  await q.query(
    `INSERT INTO auto_proposals (id, symbol, status, created_at_utc, expires_at_utc, payload_json)
     VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6::jsonb)
     ON CONFLICT (id) DO UPDATE SET
       status = EXCLUDED.status,
       expires_at_utc = EXCLUDED.expires_at_utc,
       payload_json = EXCLUDED.payload_json`,
    [
      proposal.id,
      proposal.symbol,
      proposal.status,
      proposal.createdAtUtc,
      proposal.expiresAtUtc,
      JSON.stringify(proposal),
    ],
  );
}

export async function upsertAutoExecutionStateInPg(
  q: PgQueryable,
  key: string,
  payloadJson: string,
  updatedAtUtc = new Date().toISOString(),
): Promise<void> {
  await q.query(
    `INSERT INTO auto_execution_state (key, payload_json, updated_at_utc)
     VALUES ($1, $2::jsonb, $3::timestamptz)
     ON CONFLICT (key) DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_at_utc = EXCLUDED.updated_at_utc`,
    [key, payloadJson, updatedAtUtc],
  );
}

export async function upsertEmergencyStopInPg(
  q: PgQueryable,
  state: {
    active: boolean;
    lockedAtUtc: string | null;
    reason: string | null;
    triggeredBy: string | null;
    unlockedAtUtc: string | null;
    unlockedBy: string | null;
  },
): Promise<void> {
  await q.query(
    `INSERT INTO emergency_stop_state (
       id, active, locked_at_utc, reason, triggered_by, unlocked_at_utc, unlocked_by
     ) VALUES (1, $1, $2::timestamptz, $3, $4, $5::timestamptz, $6)
     ON CONFLICT (id) DO UPDATE SET
       active = EXCLUDED.active,
       locked_at_utc = EXCLUDED.locked_at_utc,
       reason = EXCLUDED.reason,
       triggered_by = EXCLUDED.triggered_by,
       unlocked_at_utc = EXCLUDED.unlocked_at_utc,
       unlocked_by = EXCLUDED.unlocked_by`,
    [
      state.active,
      state.lockedAtUtc,
      state.reason,
      state.triggeredBy,
      state.unlockedAtUtc,
      state.unlockedBy,
    ],
  );
}

export async function upsertAuthCredentialInPg(
  q: PgQueryable,
  cred: {
    id: string;
    actor: string;
    role: string;
    passwordHash: string;
    createdAtUtc: string;
  },
): Promise<void> {
  await q.query(
    `INSERT INTO auth_credentials (id, actor, role, password_hash, created_at_utc)
     VALUES ($1, $2, $3, $4, $5::timestamptz)
     ON CONFLICT (id) DO UPDATE SET
       actor = EXCLUDED.actor,
       role = EXCLUDED.role,
       password_hash = EXCLUDED.password_hash`,
    [cred.id, cred.actor, cred.role, cred.passwordHash, cred.createdAtUtc],
  );
}

export async function upsertAuthSessionInPg(
  q: PgQueryable,
  sess: {
    tokenHash: string;
    actor: string;
    role: string;
    expiresAtMs: number;
    createdAtUtc?: string;
  },
): Promise<void> {
  await q.query('DELETE FROM auth_sessions WHERE expires_at_ms <= $1', [Date.now()]);
  await q.query(
    `INSERT INTO auth_sessions (token_hash, actor, role, expires_at_ms, created_at_utc)
     VALUES ($1, $2, $3, $4, $5::timestamptz)
     ON CONFLICT (token_hash) DO UPDATE SET
       actor = EXCLUDED.actor,
       role = EXCLUDED.role,
       expires_at_ms = EXCLUDED.expires_at_ms`,
    [
      sess.tokenHash,
      sess.actor,
      sess.role,
      sess.expiresAtMs,
      sess.createdAtUtc ?? new Date().toISOString(),
    ],
  );
}

export async function deleteAuthSessionInPg(q: PgQueryable, tokenHash: string): Promise<void> {
  await q.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash]);
}

export async function clearAuthSessionsInPg(q: PgQueryable): Promise<void> {
  await q.query('DELETE FROM auth_sessions');
}

export async function upsertRegimeMemoryInPg(
  q: PgQueryable,
  record: RegimeMemoryRecord & { embedding: number[] },
): Promise<void> {
  await q.query(
    `INSERT INTO regime_memories (
       id, symbol, exchange, market_type, regime, direction, confluence_score,
       outcome_status, realized_net_usd, r_multiple, summary_text, embedding_json, created_at_utc
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::timestamptz)
     ON CONFLICT (id) DO UPDATE SET
       outcome_status = EXCLUDED.outcome_status,
       realized_net_usd = EXCLUDED.realized_net_usd,
       r_multiple = EXCLUDED.r_multiple,
       summary_text = EXCLUDED.summary_text,
       embedding_json = EXCLUDED.embedding_json`,
    [
      record.id,
      record.symbol,
      record.exchange,
      record.marketType,
      record.regime,
      record.direction,
      record.confluenceScore,
      record.outcomeStatus,
      record.realizedNetUsd,
      record.rMultiple,
      record.summaryText,
      JSON.stringify(record.embedding),
      record.createdAtUtc,
    ],
  );
}

export async function updateRegimeMemoryOutcomeInPg(
  q: PgQueryable,
  params: {
    symbol: string;
    marketType: string;
    outcomeStatus: string;
    realizedNetUsd: number;
    rMultiple: number;
  },
): Promise<void> {
  await q.query(
    `UPDATE regime_memories
     SET outcome_status = $1, realized_net_usd = $2, r_multiple = $3
     WHERE id = (
       SELECT id FROM regime_memories
       WHERE UPPER(symbol) = UPPER($4) AND market_type = $5 AND outcome_status IN ('OPEN', 'ANALYZED')
       ORDER BY created_at_utc DESC
       LIMIT 1
     )`,
    [
      params.outcomeStatus,
      params.realizedNetUsd,
      params.rMultiple,
      params.symbol,
      params.marketType,
    ],
  );
}

export async function upsertExchangeRowInPg(
  q: PgQueryable,
  row: {
    id: string;
    name: string;
    connectionStatus: string;
    apiStatus: string;
    supportedMarketsJson: string;
    wsStatus: string;
    apiLatencyMs: number;
    lastSyncUtc: string;
    dataHealth: string;
    makerFeeBps: number;
    takerFeeBps: number;
    encryptedCredentials: string | null;
    maskedApiKey: string | null;
    permissionsJson: string;
    environment: string;
    verificationStatus: string;
    lastVerifiedUtc: string | null;
    verificationNote: string | null;
    accountEquitySummaryUsd: number | null;
  },
): Promise<void> {
  await q.query(
    `INSERT INTO exchange_registry (
       id, name, connection_status, api_status, supported_markets, ws_status,
       api_latency_ms, last_sync_utc, data_health, maker_fee_bps, taker_fee_bps,
       encrypted_credentials, masked_api_key, permissions_json, environment,
       verification_status, last_verified_utc, verification_note, account_equity_summary_usd
     ) VALUES (
       $1, $2, $3, $4, $5::jsonb, $6,
       $7, $8::timestamptz, $9, $10, $11,
       $12, $13, $14::jsonb, $15,
       $16, $17::timestamptz, $18, $19
     )
     ON CONFLICT (id) DO UPDATE SET
       connection_status = EXCLUDED.connection_status,
       api_status = EXCLUDED.api_status,
       supported_markets = EXCLUDED.supported_markets,
       ws_status = EXCLUDED.ws_status,
       api_latency_ms = EXCLUDED.api_latency_ms,
       last_sync_utc = EXCLUDED.last_sync_utc,
       data_health = EXCLUDED.data_health,
       encrypted_credentials = EXCLUDED.encrypted_credentials,
       masked_api_key = EXCLUDED.masked_api_key,
       permissions_json = EXCLUDED.permissions_json,
       environment = EXCLUDED.environment,
       verification_status = EXCLUDED.verification_status,
       last_verified_utc = EXCLUDED.last_verified_utc,
       verification_note = EXCLUDED.verification_note,
       account_equity_summary_usd = EXCLUDED.account_equity_summary_usd`,
    [
      row.id,
      row.name,
      row.connectionStatus,
      row.apiStatus,
      row.supportedMarketsJson,
      row.wsStatus,
      row.apiLatencyMs,
      row.lastSyncUtc,
      row.dataHealth,
      row.makerFeeBps,
      row.takerFeeBps,
      row.encryptedCredentials,
      row.maskedApiKey,
      row.permissionsJson,
      row.environment,
      row.verificationStatus,
      row.lastVerifiedUtc,
      row.verificationNote,
      row.accountEquitySummaryUsd,
    ],
  );
}

export async function syncOpenPositionTxInPg(
  q: PgQueryable,
  params: {
    order: Parameters<typeof insertOrderInPg>[1];
    position: Position;
    portfolio: PortfolioSummary;
    auditEntry: AuditLogEntry;
    stateRevision: number;
  },
): Promise<void> {
  await insertOrderInPg(q, params.order);
  await upsertPositionInPg(q, params.position);
  const nowIso = new Date().toISOString();
  await upsertAppStateInPg(q, 'portfolio_summary', JSON.stringify(params.portfolio), nowIso);
  await upsertAppStateInPg(q, 'state_revision', String(params.stateRevision), nowIso);
  await appendAuditLogInPg(q, params.auditEntry);
}

export async function syncClosePositionTxInPg(
  q: PgQueryable,
  params: {
    positionId: string;
    closeOrder?: Parameters<typeof insertOrderInPg>[1];
    closeOrderEvent?: OrderStateEvent;
    portfolio: PortfolioSummary;
    auditEntry: AuditLogEntry;
    regimeOutcome?: {
      symbol: string;
      marketType: string;
      outcomeStatus: string;
      realizedNetUsd: number;
      rMultiple: number;
    };
    stateRevision: number;
  },
): Promise<void> {
  await deletePositionInPg(q, params.positionId);
  if (params.closeOrder) {
    await insertOrderInPg(q, params.closeOrder);
  }
  if (params.closeOrderEvent) {
    await appendOrderStateEventInPg(q, params.closeOrderEvent);
  }
  const nowIso = new Date().toISOString();
  await upsertAppStateInPg(q, 'portfolio_summary', JSON.stringify(params.portfolio), nowIso);
  await upsertAppStateInPg(q, 'state_revision', String(params.stateRevision), nowIso);
  await appendAuditLogInPg(q, params.auditEntry);
  if (params.regimeOutcome) {
    await updateRegimeMemoryOutcomeInPg(q, params.regimeOutcome);
  }
}

export async function syncResetTradingSessionTxInPg(
  q: PgQueryable,
  params: {
    mode: TradingMode;
    autoConfig: AutoExecutionConfig;
    portfolio: PortfolioSummary;
    pnlPoint: PnlHistoryPoint;
    agents: AgentState[];
    ledgerEpoch: string;
    stateRevision: number;
    auditEntry: AuditLogEntry;
  },
): Promise<void> {
  await q.query('DELETE FROM order_state_events');
  await q.query('DELETE FROM positions');
  await q.query('DELETE FROM orders');
  await q.query('DELETE FROM signals');
  await q.query('DELETE FROM agent_logs');
  await q.query('DELETE FROM pnl_snapshots');
  await q.query('DELETE FROM auto_proposals');
  await q.query('DELETE FROM auto_jobs');
  await q.query('DELETE FROM auto_execution_state');
  await q.query('DELETE FROM regime_memories');
  await q.query(
    `UPDATE emergency_stop_state
     SET active = FALSE, unlocked_at_utc = $1::timestamptz, unlocked_by = 'SESSION_RESET'
     WHERE id = 1`,
    [params.pnlPoint.timestampUtc],
  );
  await upsertAppStateInPg(q, 'trading_mode', JSON.stringify(params.mode), params.pnlPoint.timestampUtc);
  await upsertAppStateInPg(q, 'auto_exec_config', JSON.stringify(params.autoConfig), params.pnlPoint.timestampUtc);
  await upsertAppStateInPg(q, 'portfolio_summary', JSON.stringify(params.portfolio), params.pnlPoint.timestampUtc);
  await upsertAppStateInPg(q, 'ledger_epoch', JSON.stringify(params.ledgerEpoch), params.pnlPoint.timestampUtc);
  await upsertAppStateInPg(q, 'state_revision', String(params.stateRevision), params.pnlPoint.timestampUtc);
  await insertPnlSnapshotInPg(q, params.pnlPoint);
  for (const ag of params.agents) {
    await upsertAgentInPg(q, ag);
  }
  await appendAuditLogInPg(q, params.auditEntry);
}

export async function upsertUserSettingsInPg(
  q: PgQueryable,
  settings: CloudUserSettings,
): Promise<void> {
  await q.query(
    `INSERT INTO user_settings (id, actor, preferences_json, updated_at_utc)
     VALUES ($1, $2, $3::jsonb, $4::timestamptz)
     ON CONFLICT (id) DO UPDATE SET
       actor = EXCLUDED.actor,
       preferences_json = EXCLUDED.preferences_json,
       updated_at_utc = EXCLUDED.updated_at_utc`,
    [settings.id, settings.actor, JSON.stringify(settings), settings.updatedAtUtc],
  );
}

export async function upsertCloudTaskInPg(
  q: PgQueryable,
  task: CloudAiTaskDefinition,
): Promise<void> {
  await q.query(
    `INSERT INTO ai_tasks (
       id, task_type, symbol, exchange, market_type, interval, schedule_cron, interval_sec,
       enabled, priority, payload_json, next_run_at_utc, last_run_at_utc, last_status, updated_at_utc
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::timestamptz,$13::timestamptz,$14,$15::timestamptz)
     ON CONFLICT (id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       interval_sec = EXCLUDED.interval_sec,
       schedule_cron = EXCLUDED.schedule_cron,
       priority = EXCLUDED.priority,
       payload_json = EXCLUDED.payload_json,
       next_run_at_utc = EXCLUDED.next_run_at_utc,
       last_run_at_utc = EXCLUDED.last_run_at_utc,
       last_status = EXCLUDED.last_status,
       updated_at_utc = EXCLUDED.updated_at_utc`,
    [
      task.id,
      task.taskType,
      task.symbol,
      task.exchange,
      task.marketType,
      task.interval,
      task.scheduleCron,
      task.intervalSec,
      task.enabled,
      task.priority,
      task.payloadJson ?? '{}',
      task.nextRunAtUtc,
      task.lastRunAtUtc,
      task.lastStatus,
      task.updatedAtUtc,
    ],
  );
}

export async function upsertCloudQueueItemInPg(
  q: PgQueryable,
  item: CloudAiTaskQueueItem,
): Promise<void> {
  await q.query(
    `INSERT INTO ai_task_queue (
       id, task_id, task_type, idempotency_key, status, priority, payload_json,
       retry_count, max_retries, next_retry_at_utc, locked_by, lock_expires_at_utc,
       created_at_utc, started_at_utc, completed_at_utc, last_error
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::timestamptz,$11,$12::timestamptz,$13::timestamptz,$14::timestamptz,$15::timestamptz,$16)
     ON CONFLICT (id) DO UPDATE SET
       status = EXCLUDED.status,
       retry_count = EXCLUDED.retry_count,
       next_retry_at_utc = EXCLUDED.next_retry_at_utc,
       locked_by = EXCLUDED.locked_by,
       lock_expires_at_utc = EXCLUDED.lock_expires_at_utc,
       started_at_utc = EXCLUDED.started_at_utc,
       completed_at_utc = EXCLUDED.completed_at_utc,
       last_error = EXCLUDED.last_error`,
    [
      item.id,
      item.taskId,
      item.taskType,
      item.idempotencyKey,
      item.status,
      item.priority,
      item.payloadJson,
      item.retryCount,
      item.maxRetries,
      item.nextRetryAtUtc,
      item.lockedBy,
      item.lockExpiresAtUtc,
      item.createdAtUtc,
      item.startedAtUtc,
      item.completedAtUtc,
      item.lastError,
    ],
  );
}

export async function insertCloudResultInPg(
  q: PgQueryable,
  rec: CloudAiResultRecord,
): Promise<void> {
  await q.query(
    `INSERT INTO ai_results (
       id, task_id, queue_id, task_type, symbol, verdict, confidence_score,
       summary_text, payload_json, expires_at_utc, created_at_utc
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::timestamptz,$11::timestamptz)
     ON CONFLICT (id) DO NOTHING`,
    [
      rec.id,
      rec.taskId,
      rec.queueId,
      rec.taskType,
      rec.symbol,
      rec.verdict,
      rec.confidenceScore,
      rec.summaryText,
      rec.payloadJson,
      rec.expiresAtUtc,
      rec.createdAtUtc,
    ],
  );
}

export async function insertSystemEventInPg(
  q: PgQueryable,
  ev: CloudSystemEventRecord,
): Promise<void> {
  await q.query(
    `INSERT INTO system_events (
       id, event_type, severity, source, title, details, payload_json, dedupe_key, created_at_utc
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9::timestamptz)
     ON CONFLICT DO NOTHING`,
    [
      ev.id,
      ev.eventType,
      ev.severity,
      ev.source,
      ev.title,
      ev.details,
      ev.payloadJson,
      ev.dedupeKey,
      ev.createdAtUtc,
    ],
  );
}

export async function insertExecutionLogInPg(
  q: PgQueryable,
  log: CloudExecutionLogRecord,
): Promise<void> {
  await q.query(
    `INSERT INTO execution_logs (
       id, task_id, queue_id, runner_id, status, duration_ms, api_calls_used, message, created_at_utc
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz)
     ON CONFLICT (id) DO NOTHING`,
    [
      log.id,
      log.taskId,
      log.queueId,
      log.runnerId,
      log.status,
      log.durationMs,
      log.apiCallsUsed,
      log.message,
      log.createdAtUtc,
    ],
  );
}

export async function upsertUsageMetricInPg(
  q: PgQueryable,
  metric: CloudUsageMetricRecord,
): Promise<void> {
  await q.query(
    `INSERT INTO usage_metrics (
       metric_date, scope, ai_calls_count, exchange_probes_count,
       push_sent_count, db_writes_count, estimated_units, updated_at_utc
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz)
     ON CONFLICT (metric_date, scope) DO UPDATE SET
       ai_calls_count = EXCLUDED.ai_calls_count,
       exchange_probes_count = EXCLUDED.exchange_probes_count,
       push_sent_count = EXCLUDED.push_sent_count,
       db_writes_count = EXCLUDED.db_writes_count,
       estimated_units = EXCLUDED.estimated_units,
       updated_at_utc = EXCLUDED.updated_at_utc`,
    [
      metric.metricDate,
      metric.scope,
      metric.aiCallsCount,
      metric.exchangeProbesCount,
      metric.pushSentCount,
      metric.dbWritesCount,
      metric.estimatedUnits,
      metric.updatedAtUtc,
    ],
  );
}

export async function upsertWebPushSubscriptionInPg(
  q: PgQueryable,
  sub: WebPushSubscriptionRecord,
): Promise<void> {
  await q.query(
    `INSERT INTO web_push_subscriptions (
       id, endpoint, p256dh, auth_secret, user_agent, platform, actor,
       enabled, failure_count, last_delivered_at_utc, created_at_utc, updated_at_utc
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz,$11::timestamptz,$12::timestamptz)
     ON CONFLICT (endpoint) DO UPDATE SET
       p256dh = EXCLUDED.p256dh,
       auth_secret = EXCLUDED.auth_secret,
       user_agent = EXCLUDED.user_agent,
       platform = EXCLUDED.platform,
       actor = EXCLUDED.actor,
       enabled = EXCLUDED.enabled,
       failure_count = EXCLUDED.failure_count,
       last_delivered_at_utc = EXCLUDED.last_delivered_at_utc,
       updated_at_utc = EXCLUDED.updated_at_utc`,
    [
      sub.id,
      sub.endpoint,
      sub.p256dh,
      sub.authSecret,
      sub.userAgent,
      sub.platform,
      sub.actor,
      sub.enabled,
      sub.failureCount,
      sub.lastDeliveredAtUtc,
      sub.createdAtUtc,
      sub.updatedAtUtc,
    ],
  );
}

// --- Background Queue & Flush ---

async function drainPgSyncQueue(): Promise<void> {
  const pool = getPostgresPool();
  if (!pool) {
    pgSyncQueue.length = 0;
    return;
  }

  while (pgSyncQueue.length > 0) {
    const job = pgSyncQueue.shift();
    if (!job) break;
    try {
      await withPgRepoTransaction(pool, job.run);
      syncStats.completedJobs += 1;
      syncStats.lastSyncUtc = new Date().toISOString();
      syncStats.lastSyncError = null;
    } catch (err) {
      syncStats.failedJobs += 1;
      syncStats.lastSyncError = `${job.label}: ${sanitizePgError(err)}`;
    }
  }
}

export function enqueuePgSync(
  label: string,
  run: (client: PgQueryable) => Promise<void>,
  options?: { critical?: boolean },
): void {
  if (!isPostgresReplicationEnabled()) return;

  if (pgSyncQueue.length >= MAX_PG_QUEUE_SIZE) {
    const dropIdx = pgSyncQueue.findIndex((item) => !item.critical);
    if (dropIdx >= 0) {
      pgSyncQueue.splice(dropIdx, 1);
      syncStats.droppedJobs += 1;
    } else if (!options?.critical) {
      syncStats.droppedJobs += 1;
      return;
    }
  }

  pgSyncQueue.push({
    label,
    critical: options?.critical ?? true,
    run,
  });

  if (!activeDrainPromise) {
    activeDrainPromise = drainPgSyncQueue().finally(() => {
      activeDrainPromise = null;
    });
  }
}

export async function flushPgSyncQueue(timeoutMs = 5000): Promise<{
  flushed: boolean;
  pendingRemaining: number;
  lastSyncError: string | null;
}> {
  if (!activeDrainPromise && pgSyncQueue.length > 0 && isPostgresReplicationEnabled()) {
    activeDrainPromise = drainPgSyncQueue().finally(() => {
      activeDrainPromise = null;
    });
  }
  if (activeDrainPromise) {
    await Promise.race([
      activeDrainPromise,
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }
  return {
    flushed: pgSyncQueue.length === 0,
    pendingRemaining: pgSyncQueue.length,
    lastSyncError: syncStats.lastSyncError,
  };
}

// --- Authoritative Full Snapshot Sync & Cold-Start Hydration ---

function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim()) return value;
  return new Date().toISOString();
}

export async function pushSqliteSnapshotToPostgres(
  sqliteDb: DatabaseSync,
  targetOverride?: Pool | PgQueryable,
): Promise<{ tablesSynced: number; rowsSynced: number }> {
  const target = targetOverride ?? getPostgresPool();
  if (!target) {
    throw new Error('PostgreSQL DATABASE_URL is not configured.');
  }

  let rowsSynced = 0;
  await withPgRepoTransaction(target, async (q) => {
    const appRows = sqliteDb
      .prepare('SELECT key, value, updated_at FROM app_state')
      .all() as Array<{ key: string; value: string; updated_at: string }>;
    for (const r of appRows) {
      await upsertAppStateInPg(q, r.key, r.value, r.updated_at);
      rowsSynced += 1;
    }

    const exRows = sqliteDb
      .prepare('SELECT * FROM exchange_registry')
      .all() as Array<{
      id: string;
      name: string;
      connection_status: string;
      api_status: string;
      supported_markets: string;
      ws_status: string;
      api_latency_ms: number;
      last_sync_utc: string;
      data_health: string;
      maker_fee_bps: number;
      taker_fee_bps: number;
      encrypted_credentials: string | null;
      masked_api_key: string | null;
      permissions_json: string;
      environment: string | null;
      verification_status: string | null;
      last_verified_utc: string | null;
      verification_note: string | null;
      account_equity_summary_usd: number | null;
    }>;
    for (const ex of exRows) {
      await upsertExchangeRowInPg(q, {
        id: ex.id,
        name: ex.name,
        connectionStatus: ex.connection_status,
        apiStatus: ex.api_status,
        supportedMarketsJson: ex.supported_markets,
        wsStatus: ex.ws_status,
        apiLatencyMs: ex.api_latency_ms,
        lastSyncUtc: ex.last_sync_utc,
        dataHealth: ex.data_health,
        makerFeeBps: ex.maker_fee_bps,
        takerFeeBps: ex.taker_fee_bps,
        encryptedCredentials: ex.encrypted_credentials,
        maskedApiKey: ex.masked_api_key,
        permissionsJson: ex.permissions_json,
        environment: ex.environment ?? 'MAINNET',
        verificationStatus: ex.verification_status ?? 'NOT_CONFIGURED',
        lastVerifiedUtc: ex.last_verified_utc,
        verificationNote: ex.verification_note,
        accountEquitySummaryUsd: ex.account_equity_summary_usd,
      });
      rowsSynced += 1;
    }

    const agentRows = sqliteDb
      .prepare('SELECT id, payload_json FROM agent_registry')
      .all() as Array<{ id: string; payload_json: string }>;
    for (const ag of agentRows) {
      await upsertAgentInPg(q, JSON.parse(ag.payload_json) as AgentState);
      rowsSynced += 1;
    }

    const orderRows = sqliteDb
      .prepare('SELECT * FROM orders ORDER BY created_at_utc ASC')
      .all() as Array<{
      id: string;
      idempotency_key: string;
      symbol: string;
      exchange: string;
      market_type: string;
      side: string;
      order_type: string;
      quantity: number;
      price: number;
      stop_loss: number;
      take_profit: number;
      leverage: number;
      fees_usd: number;
      slippage_usd: number;
      status: string;
      lifecycle_state: string | null;
      mode: string;
      strategy_name: string;
      risk_decision: string;
      created_at_utc: string;
    }>;
    for (const o of orderRows) {
      await insertOrderInPg(q, {
        id: o.id,
        idempotencyKey: o.idempotency_key,
        symbol: o.symbol,
        exchange: o.exchange,
        marketType: o.market_type,
        side: o.side,
        orderType: o.order_type,
        quantity: o.quantity,
        price: o.price,
        stopLoss: o.stop_loss,
        takeProfit: o.take_profit,
        leverage: o.leverage,
        feesUsd: o.fees_usd,
        slippageUsd: o.slippage_usd,
        status: o.status,
        lifecycleState: o.lifecycle_state ?? 'FILLED',
        mode: o.mode,
        strategyName: o.strategy_name,
        riskDecision: o.risk_decision,
        createdAtUtc: o.created_at_utc,
      });
      rowsSynced += 1;
    }

    const posRows = sqliteDb.prepare('SELECT * FROM positions').all() as Array<{
      id: string;
      symbol: string;
      exchange: string;
      market_type: string;
      side: string;
      quantity: number;
      entry_price: number;
      mark_price: number;
      stop_loss: number;
      initial_stop_loss: number | null;
      take_price: number;
      leverage: number;
      margin_usd: number;
      unrealized_pnl_usd: number;
      unrealized_pnl_pct: number;
      liquidation_price: number | null;
      funding_paid_usd: number;
      strategy_name: string;
      mode: string;
      opened_at_utc: string;
    }>;
    for (const p of posRows) {
      await upsertPositionInPg(q, {
        id: p.id,
        symbol: p.symbol,
        exchange: p.exchange,
        marketType: p.market_type as Position['marketType'],
        side: p.side as Position['side'],
        quantity: p.quantity,
        entryPrice: p.entry_price,
        markPrice: p.mark_price,
        stopLoss: p.stop_loss,
        initialStopLoss: p.initial_stop_loss ?? undefined,
        takeProfit: p.take_price,
        leverage: p.leverage,
        marginUsd: p.margin_usd,
        unrealizedPnlUsd: p.unrealized_pnl_usd,
        unrealizedPnlPct: p.unrealized_pnl_pct,
        liquidationPrice: p.liquidation_price,
        fundingPaidUsd: p.funding_paid_usd,
        strategyName: p.strategy_name,
        mode: p.mode as Position['mode'],
        openedAtUtc: p.opened_at_utc,
      });
      rowsSynced += 1;
    }

    const auditRows = sqliteDb
      .prepare('SELECT * FROM audit_logs ORDER BY rowid ASC LIMIT 500')
      .all() as Array<{
      id: string;
      category: string;
      severity: string;
      actor: string;
      action: string;
      details: string;
      timestamp_utc: string;
      prev_hash?: string | null;
      record_hash?: string | null;
    }>;
    for (const a of auditRows) {
      await appendAuditLogInPg(q, {
        id: a.id,
        category: a.category as AuditLogEntry['category'],
        severity: a.severity as AuditLogEntry['severity'],
        actor: a.actor,
        action: a.action,
        details: a.details,
        timestampUtc: a.timestamp_utc,
        prevHash: a.prev_hash ?? null,
        recordHash: a.record_hash ?? null,
      });
      rowsSynced += 1;
    }

    const credRows = sqliteDb
      .prepare('SELECT * FROM auth_credentials')
      .all() as Array<{
      id: string;
      actor: string;
      role: string;
      password_hash: string;
      created_at_utc: string;
    }>;
    for (const c of credRows) {
      await upsertAuthCredentialInPg(q, {
        id: c.id,
        actor: c.actor,
        role: c.role,
        passwordHash: c.password_hash,
        createdAtUtc: c.created_at_utc,
      });
      rowsSynced += 1;
    }

    const sessRows = sqliteDb
      .prepare('SELECT * FROM auth_sessions WHERE expires_at_ms > ?')
      .all(Date.now()) as Array<{
      token_hash: string;
      actor: string;
      role: string;
      expires_at_ms: number;
      created_at_utc: string;
    }>;
    for (const s of sessRows) {
      await upsertAuthSessionInPg(q, {
        tokenHash: s.token_hash,
        actor: s.actor,
        role: s.role,
        expiresAtMs: s.expires_at_ms,
        createdAtUtc: s.created_at_utc,
      });
      rowsSynced += 1;
    }

    const memRows = sqliteDb
      .prepare('SELECT * FROM regime_memories ORDER BY created_at_utc DESC LIMIT 400')
      .all() as Array<{
      id: string;
      symbol: string;
      exchange: string;
      market_type: string;
      regime: string;
      direction: string;
      confluence_score: number;
      outcome_status: string;
      realized_net_usd: number | null;
      r_multiple: number | null;
      summary_text: string;
      embedding_json: string;
      created_at_utc: string;
    }>;
    for (const m of memRows) {
      await upsertRegimeMemoryInPg(q, {
        id: m.id,
        symbol: m.symbol,
        exchange: m.exchange,
        marketType: m.market_type as RegimeMemoryRecord['marketType'],
        regime: m.regime,
        direction: m.direction as RegimeMemoryRecord['direction'],
        confluenceScore: m.confluence_score,
        outcomeStatus: m.outcome_status as RegimeMemoryRecord['outcomeStatus'],
        realizedNetUsd: m.realized_net_usd,
        rMultiple: m.r_multiple,
        summaryText: m.summary_text,
        embedding: JSON.parse(m.embedding_json) as number[],
        createdAtUtc: m.created_at_utc,
      });
      rowsSynced += 1;
    }

    const emRow = sqliteDb
      .prepare('SELECT * FROM emergency_stop_state WHERE id = 1')
      .get() as
      | {
          active: number;
          locked_at_utc: string | null;
          reason: string | null;
          triggered_by: string | null;
          unlocked_at_utc: string | null;
          unlocked_by: string | null;
        }
      | undefined;
    if (emRow) {
      await upsertEmergencyStopInPg(q, {
        active: emRow.active === 1,
        lockedAtUtc: emRow.locked_at_utc,
        reason: emRow.reason,
        triggeredBy: emRow.triggered_by,
        unlockedAtUtc: emRow.unlocked_at_utc,
        unlockedBy: emRow.unlocked_by,
      });
      rowsSynced += 1;
    }

    const userSettingsRows = sqliteDb
      .prepare('SELECT id, actor, preferences_json, updated_at_utc FROM user_settings')
      .all() as Array<{
      id: string;
      actor: string;
      preferences_json: string;
      updated_at_utc: string;
    }>;
    for (const s of userSettingsRows) {
      const parsed = JSON.parse(s.preferences_json) as Partial<CloudUserSettings>;
      await upsertUserSettingsInPg(q, {
        id: s.id,
        actor: s.actor,
        locale: parsed.locale === 'en' ? 'en' : 'vi',
        timezone: parsed.timezone ?? 'UTC',
        defaultSymbol: parsed.defaultSymbol ?? 'BTC/USDT',
        whaleAlertMinUsd: Number(parsed.whaleAlertMinUsd ?? 250_000),
        backgroundSyncEnabled: parsed.backgroundSyncEnabled !== false,
        lowBandwidthMode: Boolean(parsed.lowBandwidthMode),
        updatedAtUtc: s.updated_at_utc,
      });
      rowsSynced += 1;
    }

    const taskRows = sqliteDb
      .prepare('SELECT * FROM ai_tasks ORDER BY priority ASC, id ASC')
      .all() as Array<Record<string, unknown>>;
    for (const t of taskRows) {
      await upsertCloudTaskInPg(q, {
        id: String(t.id),
        taskType: String(t.task_type) as CloudTaskType,
        symbol: String(t.symbol),
        exchange: String(t.exchange),
        marketType: (String(t.market_type) as CloudAiTaskDefinition['marketType']) || 'PERPETUAL',
        interval: String(t.interval),
        scheduleCron: String(t.schedule_cron),
        intervalSec: Number(t.interval_sec),
        enabled: Number(t.enabled) === 1,
        priority: Number(t.priority),
        payloadJson: String(t.payload_json ?? '{}'),
        nextRunAtUtc: String(t.next_run_at_utc),
        lastRunAtUtc: t.last_run_at_utc ? String(t.last_run_at_utc) : null,
        lastStatus: String(t.last_status),
        updatedAtUtc: String(t.updated_at_utc),
      });
      rowsSynced += 1;
    }

    const queueRows = sqliteDb
      .prepare('SELECT * FROM ai_task_queue ORDER BY created_at_utc DESC LIMIT 300')
      .all() as Array<Record<string, unknown>>;
    for (const qi of queueRows) {
      await upsertCloudQueueItemInPg(q, {
        id: String(qi.id),
        taskId: String(qi.task_id),
        taskType: String(qi.task_type) as CloudTaskType,
        idempotencyKey: String(qi.idempotency_key),
        status: String(qi.status) as CloudQueueStatus,
        priority: Number(qi.priority),
        payloadJson: String(qi.payload_json ?? '{}'),
        retryCount: Number(qi.retry_count),
        maxRetries: Number(qi.max_retries),
        nextRetryAtUtc: String(qi.next_retry_at_utc),
        lockedBy: qi.locked_by ? String(qi.locked_by) : null,
        lockExpiresAtUtc: qi.lock_expires_at_utc ? String(qi.lock_expires_at_utc) : null,
        createdAtUtc: String(qi.created_at_utc),
        startedAtUtc: qi.started_at_utc ? String(qi.started_at_utc) : null,
        completedAtUtc: qi.completed_at_utc ? String(qi.completed_at_utc) : null,
        lastError: qi.last_error ? String(qi.last_error) : null,
      });
      rowsSynced += 1;
    }

    const resultRows = sqliteDb
      .prepare('SELECT * FROM ai_results ORDER BY created_at_utc DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;
    for (const rr of resultRows) {
      await insertCloudResultInPg(q, {
        id: String(rr.id),
        taskId: String(rr.task_id),
        queueId: rr.queue_id ? String(rr.queue_id) : null,
        taskType: String(rr.task_type) as CloudTaskType,
        symbol: String(rr.symbol),
        verdict: String(rr.verdict),
        confidenceScore: rr.confidence_score != null ? Number(rr.confidence_score) : null,
        summaryText: String(rr.summary_text),
        payloadJson: String(rr.payload_json ?? '{}'),
        expiresAtUtc: String(rr.expires_at_utc),
        createdAtUtc: String(rr.created_at_utc),
      });
      rowsSynced += 1;
    }

    const sysEventRows = sqliteDb
      .prepare('SELECT * FROM system_events ORDER BY created_at_utc DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;
    for (const ev of sysEventRows) {
      await insertSystemEventInPg(q, {
        id: String(ev.id),
        eventType: String(ev.event_type),
        severity: (String(ev.severity) as CloudSystemEventRecord['severity']) || 'INFO',
        source: String(ev.source),
        title: String(ev.title),
        details: String(ev.details),
        payloadJson: String(ev.payload_json ?? '{}'),
        dedupeKey: ev.dedupe_key ? String(ev.dedupe_key) : null,
        createdAtUtc: String(ev.created_at_utc),
      });
      rowsSynced += 1;
    }

    const execLogRows = sqliteDb
      .prepare('SELECT * FROM execution_logs ORDER BY created_at_utc DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;
    for (const lg of execLogRows) {
      await insertExecutionLogInPg(q, {
        id: String(lg.id),
        taskId: lg.task_id ? String(lg.task_id) : null,
        queueId: lg.queue_id ? String(lg.queue_id) : null,
        runnerId: String(lg.runner_id),
        status: (String(lg.status) as CloudExecutionLogRecord['status']) || 'SUCCESS',
        durationMs: Number(lg.duration_ms),
        apiCallsUsed: Number(lg.api_calls_used),
        message: String(lg.message),
        createdAtUtc: String(lg.created_at_utc),
      });
      rowsSynced += 1;
    }

    const usageRows = sqliteDb
      .prepare('SELECT * FROM usage_metrics ORDER BY metric_date DESC LIMIT 30')
      .all() as Array<Record<string, unknown>>;
    for (const u of usageRows) {
      await upsertUsageMetricInPg(q, {
        metricDate: String(u.metric_date),
        scope: String(u.scope),
        aiCallsCount: Number(u.ai_calls_count),
        exchangeProbesCount: Number(u.exchange_probes_count),
        pushSentCount: Number(u.push_sent_count),
        dbWritesCount: Number(u.db_writes_count),
        estimatedUnits: Number(u.estimated_units),
        updatedAtUtc: String(u.updated_at_utc),
      });
      rowsSynced += 1;
    }

    const pushRows = sqliteDb
      .prepare('SELECT * FROM web_push_subscriptions ORDER BY updated_at_utc DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;
    for (const sub of pushRows) {
      await upsertWebPushSubscriptionInPg(q, {
        id: String(sub.id),
        endpoint: String(sub.endpoint),
        p256dh: String(sub.p256dh),
        authSecret: String(sub.auth_secret),
        userAgent: String(sub.user_agent ?? ''),
        platform: String(sub.platform ?? 'web'),
        actor: String(sub.actor ?? 'OPERATOR'),
        enabled: Number(sub.enabled) === 1,
        failureCount: Number(sub.failure_count),
        lastDeliveredAtUtc: sub.last_delivered_at_utc ? String(sub.last_delivered_at_utc) : null,
        createdAtUtc: String(sub.created_at_utc),
        updatedAtUtc: String(sub.updated_at_utc),
      });
      rowsSynced += 1;
    }
  });

  syncStats.lastSyncUtc = new Date().toISOString();
  syncStats.lastSyncError = null;
  return { tablesSynced: 17, rowsSynced };
}

export async function hydrateSqliteFromPostgres(
  sqliteDb: DatabaseSync,
  options?: { pool?: Pool | PgQueryable; skipMigrations?: boolean },
): Promise<{ hydrated: boolean; seeded: boolean; reason?: string }> {
  const target = options?.pool ?? getPostgresPool();
  if (!target) {
    return { hydrated: false, seeded: false, reason: 'POSTGRES_NOT_CONFIGURED' };
  }

  try {
    if (!options?.skipMigrations && !options?.pool) {
      await applyPostgresMigrations();
    }

    const appRows = (
      await target.query<{ key: string; value: unknown; updated_at: unknown }>(
        'SELECT key, value, updated_at FROM app_state',
      )
    ).rows;
    const credCountRes = await target.query<{ c: number }>(
      'SELECT COUNT(*)::int AS c FROM auth_credentials',
    );
    const pgHasPersistedState =
      appRows.some((r) => r.key === 'portfolio_summary' || r.key === 'ledger_epoch') ||
      Number(credCountRes.rows[0]?.c ?? 0) > 0;

    if (!pgHasPersistedState) {
      await pushSqliteSnapshotToPostgres(sqliteDb, target);
      syncStats.seededPgOnBoot = true;
      syncStats.lastHydrationUtc = new Date().toISOString();
      return { hydrated: false, seeded: true, reason: 'SEEDED_EMPTY_POSTGRES' };
    }

    const [
      exchangesRes,
      positionsRes,
      ordersRes,
      signalsRes,
      agentsRes,
      auditRes,
      pnlRes,
      proposalsRes,
      autoStateRes,
      emergencyRes,
      credsRes,
      sessionsRes,
      memoriesRes,
      userSettingsRes,
      aiTasksRes,
      aiQueueRes,
      aiResultsRes,
      systemEventsRes,
      executionLogsRes,
      usageMetricsRes,
      pushSubsRes,
    ] = await Promise.all([
      target.query<Record<string, unknown>>('SELECT * FROM exchange_registry'),
      target.query<Record<string, unknown>>('SELECT * FROM positions ORDER BY opened_at_utc DESC'),
      target.query<Record<string, unknown>>('SELECT * FROM orders ORDER BY created_at_utc DESC LIMIT 500'),
      target.query<Record<string, unknown>>('SELECT * FROM signals ORDER BY created_at_utc DESC LIMIT 100'),
      target.query<Record<string, unknown>>('SELECT * FROM agent_registry'),
      target.query<Record<string, unknown>>('SELECT * FROM audit_logs ORDER BY timestamp_utc ASC, id ASC LIMIT 500'),
      target.query<Record<string, unknown>>('SELECT * FROM pnl_snapshots ORDER BY timestamp_ms DESC LIMIT 720'),
      target.query<Record<string, unknown>>('SELECT * FROM auto_proposals ORDER BY created_at_utc DESC LIMIT 100'),
      target.query<Record<string, unknown>>('SELECT * FROM auto_execution_state'),
      target.query<Record<string, unknown>>('SELECT * FROM emergency_stop_state WHERE id = 1'),
      target.query<Record<string, unknown>>('SELECT * FROM auth_credentials'),
      target.query<Record<string, unknown>>('SELECT * FROM auth_sessions WHERE expires_at_ms > $1', [Date.now()]),
      target.query<Record<string, unknown>>('SELECT * FROM regime_memories ORDER BY created_at_utc DESC LIMIT 400'),
      target.query<Record<string, unknown>>('SELECT * FROM user_settings'),
      target.query<Record<string, unknown>>('SELECT * FROM ai_tasks ORDER BY priority ASC, id ASC'),
      target.query<Record<string, unknown>>('SELECT * FROM ai_task_queue ORDER BY created_at_utc DESC LIMIT 300'),
      target.query<Record<string, unknown>>('SELECT * FROM ai_results ORDER BY created_at_utc DESC LIMIT 200'),
      target.query<Record<string, unknown>>('SELECT * FROM system_events ORDER BY created_at_utc DESC LIMIT 200'),
      target.query<Record<string, unknown>>('SELECT * FROM execution_logs ORDER BY created_at_utc DESC LIMIT 200'),
      target.query<Record<string, unknown>>('SELECT * FROM usage_metrics ORDER BY metric_date DESC LIMIT 30'),
      target.query<Record<string, unknown>>('SELECT * FROM web_push_subscriptions ORDER BY updated_at_utc DESC LIMIT 200'),
    ]);

    sqliteDb.exec('BEGIN IMMEDIATE;');
    try {
      const insApp = sqliteDb.prepare(
        'INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)',
      );
      for (const r of appRows) {
        const serialized = typeof r.value === 'string' ? r.value : JSON.stringify(r.value);
        insApp.run(r.key, serialized, toIsoTimestamp(r.updated_at));
      }

      if (exchangesRes.rows.length > 0) {
        const insEx = sqliteDb.prepare(`
          INSERT OR REPLACE INTO exchange_registry (
            id, name, connection_status, api_status, supported_markets, ws_status,
            api_latency_ms, last_sync_utc, data_health, maker_fee_bps, taker_fee_bps,
            encrypted_credentials, masked_api_key, permissions_json,
            environment, verification_status, last_verified_utc, verification_note, account_equity_summary_usd
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of exchangesRes.rows) {
          insEx.run(
            String(r.id),
            String(r.name),
            String(r.connection_status),
            String(r.api_status),
            typeof r.supported_markets === 'string' ? r.supported_markets : JSON.stringify(r.supported_markets),
            String(r.ws_status),
            Number(r.api_latency_ms ?? 0),
            toIsoTimestamp(r.last_sync_utc),
            String(r.data_health),
            Number(r.maker_fee_bps ?? 0),
            Number(r.taker_fee_bps ?? 0),
            r.encrypted_credentials ? String(r.encrypted_credentials) : null,
            r.masked_api_key ? String(r.masked_api_key) : null,
            typeof r.permissions_json === 'string' ? r.permissions_json : JSON.stringify(r.permissions_json),
            String(r.environment ?? 'MAINNET'),
            String(r.verification_status ?? 'NOT_CONFIGURED'),
            r.last_verified_utc ? toIsoTimestamp(r.last_verified_utc) : null,
            r.verification_note ? String(r.verification_note) : null,
            typeof r.account_equity_summary_usd === 'number' ? r.account_equity_summary_usd : null,
          );
        }
      }

      sqliteDb.exec('DELETE FROM positions;');
      const insPos = sqliteDb.prepare(`
        INSERT OR REPLACE INTO positions (
          id, symbol, exchange, market_type, side, quantity, entry_price, mark_price,
          stop_loss, initial_stop_loss, take_price, leverage, margin_usd, unrealized_pnl_usd, unrealized_pnl_pct,
          liquidation_price, funding_paid_usd, strategy_name, mode, opened_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of positionsRes.rows) {
        insPos.run(
          String(r.id),
          String(r.symbol),
          String(r.exchange),
          String(r.market_type),
          String(r.side),
          Number(r.quantity),
          Number(r.entry_price),
          Number(r.mark_price),
          Number(r.stop_loss),
          r.initial_stop_loss != null ? Number(r.initial_stop_loss) : null,
          Number(r.take_price),
          Number(r.leverage),
          Number(r.margin_usd),
          Number(r.unrealized_pnl_usd),
          Number(r.unrealized_pnl_pct),
          r.liquidation_price != null ? Number(r.liquidation_price) : null,
          Number(r.funding_paid_usd ?? 0),
          String(r.strategy_name),
          String(r.mode),
          toIsoTimestamp(r.opened_at_utc),
        );
      }

      if (ordersRes.rows.length > 0) {
        sqliteDb.exec('DELETE FROM orders;');
        const insOrd = sqliteDb.prepare(`
          INSERT OR REPLACE INTO orders (
            id, idempotency_key, symbol, exchange, market_type, side, order_type,
            quantity, price, stop_loss, take_profit, leverage, fees_usd, slippage_usd,
            status, lifecycle_state, mode, strategy_name, risk_decision, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of ordersRes.rows) {
          insOrd.run(
            String(r.id),
            String(r.idempotency_key),
            String(r.symbol),
            String(r.exchange),
            String(r.market_type),
            String(r.side),
            String(r.order_type),
            Number(r.quantity),
            Number(r.price),
            Number(r.stop_loss),
            Number(r.take_profit),
            Number(r.leverage),
            Number(r.fees_usd ?? 0),
            Number(r.slippage_usd ?? 0),
            String(r.status),
            String(r.lifecycle_state ?? 'FILLED'),
            String(r.mode),
            String(r.strategy_name),
            String(r.risk_decision),
            toIsoTimestamp(r.created_at_utc),
          );
        }
      }

      if (signalsRes.rows.length > 0) {
        sqliteDb.exec('DELETE FROM signals;');
        const insSig = sqliteDb.prepare(
          'INSERT OR REPLACE INTO signals (id, symbol, exchange, payload_json, created_at_utc) VALUES (?, ?, ?, ?, ?)',
        );
        for (const r of signalsRes.rows) {
          insSig.run(
            String(r.id),
            String(r.symbol),
            String(r.exchange),
            typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(r.payload_json),
            toIsoTimestamp(r.created_at_utc),
          );
        }
      }

      if (agentsRes.rows.length > 0) {
        const insAg = sqliteDb.prepare('INSERT OR REPLACE INTO agent_registry (id, payload_json) VALUES (?, ?)');
        for (const r of agentsRes.rows) {
          insAg.run(
            String(r.id),
            typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(r.payload_json),
          );
        }
      }

      if (auditRes.rows.length > 0) {
        sqliteDb.exec(`
          DROP TRIGGER IF EXISTS trg_audit_logs_immutable_update;
          DROP TRIGGER IF EXISTS trg_audit_logs_immutable_delete;
          DELETE FROM audit_logs;
        `);
        const insAud = sqliteDb.prepare(
          'INSERT INTO audit_logs (id, category, severity, actor, action, details, timestamp_utc, prev_hash, record_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        );
        for (const r of auditRes.rows) {
          insAud.run(
            String(r.id),
            String(r.category),
            String(r.severity),
            String(r.actor),
            String(r.action),
            String(r.details),
            toIsoTimestamp(r.timestamp_utc),
            r.prev_hash ? String(r.prev_hash) : null,
            r.record_hash ? String(r.record_hash) : null,
          );
        }
        sqliteDb.exec(`
          CREATE TRIGGER IF NOT EXISTS trg_audit_logs_immutable_update
          BEFORE UPDATE ON audit_logs
          BEGIN
            SELECT RAISE(ABORT, 'audit_logs is strictly append-only (UPDATE forbidden)');
          END;
          CREATE TRIGGER IF NOT EXISTS trg_audit_logs_immutable_delete
          BEFORE DELETE ON audit_logs
          BEGIN
            SELECT RAISE(ABORT, 'audit_logs is strictly append-only (DELETE forbidden)');
          END;
        `);
      }

      if (pnlRes.rows.length > 0) {
        sqliteDb.exec('DELETE FROM pnl_snapshots;');
        const insPnl = sqliteDb.prepare(`
          INSERT INTO pnl_snapshots (
            timestamp_ms, timestamp_utc, realized_pnl_usd, unrealized_pnl_usd,
            net_pnl_usd, total_equity_usd, open_positions_count, event_tag
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of [...pnlRes.rows].reverse()) {
          insPnl.run(
            Number(r.timestamp_ms),
            toIsoTimestamp(r.timestamp_utc),
            Number(r.realized_pnl_usd),
            Number(r.unrealized_pnl_usd),
            Number(r.net_pnl_usd),
            Number(r.total_equity_usd),
            Number(r.open_positions_count),
            r.event_tag ? String(r.event_tag) : null,
          );
        }
      }

      if (proposalsRes.rows.length > 0) {
        const insProp = sqliteDb.prepare(
          'INSERT OR REPLACE INTO auto_proposals (id, symbol, status, created_at_utc, expires_at_utc, payload_json) VALUES (?, ?, ?, ?, ?, ?)',
        );
        for (const r of proposalsRes.rows) {
          insProp.run(
            String(r.id),
            String(r.symbol),
            String(r.status),
            toIsoTimestamp(r.created_at_utc),
            toIsoTimestamp(r.expires_at_utc),
            typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(r.payload_json),
          );
        }
      }

      for (const r of autoStateRes.rows) {
        sqliteDb
          .prepare('INSERT OR REPLACE INTO auto_execution_state (key, payload_json, updated_at_utc) VALUES (?, ?, ?)')
          .run(
            String(r.key),
            typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(r.payload_json),
            toIsoTimestamp(r.updated_at_utc),
          );
      }

      const em = emergencyRes.rows[0];
      if (em) {
        sqliteDb
          .prepare(
            `INSERT OR REPLACE INTO emergency_stop_state (
               id, active, locked_at_utc, reason, triggered_by, unlocked_at_utc, unlocked_by
             ) VALUES (1, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            em.active ? 1 : 0,
            em.locked_at_utc ? toIsoTimestamp(em.locked_at_utc) : null,
            em.reason ? String(em.reason) : null,
            em.triggered_by ? String(em.triggered_by) : null,
            em.unlocked_at_utc ? toIsoTimestamp(em.unlocked_at_utc) : null,
            em.unlocked_by ? String(em.unlocked_by) : null,
          );
      }

      for (const r of credsRes.rows) {
        sqliteDb
          .prepare(
            'INSERT OR REPLACE INTO auth_credentials (id, actor, role, password_hash, created_at_utc) VALUES (?, ?, ?, ?, ?)',
          )
          .run(
            String(r.id),
            String(r.actor),
            String(r.role),
            String(r.password_hash),
            toIsoTimestamp(r.created_at_utc),
          );
      }

      for (const r of sessionsRes.rows) {
        sqliteDb
          .prepare(
            'INSERT OR REPLACE INTO auth_sessions (token_hash, actor, role, expires_at_ms, created_at_utc) VALUES (?, ?, ?, ?, ?)',
          )
          .run(
            String(r.token_hash),
            String(r.actor),
            String(r.role),
            Number(r.expires_at_ms),
            toIsoTimestamp(r.created_at_utc),
          );
      }

      if (memoriesRes.rows.length > 0) {
        const insMem = sqliteDb.prepare(`
          INSERT OR REPLACE INTO regime_memories (
            id, symbol, exchange, market_type, regime, direction, confluence_score,
            outcome_status, realized_net_usd, r_multiple, summary_text, embedding_json, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of memoriesRes.rows) {
          insMem.run(
            String(r.id),
            String(r.symbol),
            String(r.exchange),
            String(r.market_type),
            String(r.regime),
            String(r.direction),
            Number(r.confluence_score),
            String(r.outcome_status),
            r.realized_net_usd != null ? Number(r.realized_net_usd) : null,
            r.r_multiple != null ? Number(r.r_multiple) : null,
            String(r.summary_text),
            typeof r.embedding_json === 'string' ? r.embedding_json : JSON.stringify(r.embedding_json),
            toIsoTimestamp(r.created_at_utc),
          );
        }
      }

      if (userSettingsRes.rows.length > 0) {
        const insUs = sqliteDb.prepare(
          'INSERT OR REPLACE INTO user_settings (id, actor, preferences_json, updated_at_utc) VALUES (?, ?, ?, ?)',
        );
        for (const r of userSettingsRes.rows) {
          insUs.run(
            String(r.id),
            String(r.actor),
            typeof r.preferences_json === 'string'
              ? r.preferences_json
              : JSON.stringify(r.preferences_json),
            toIsoTimestamp(r.updated_at_utc),
          );
        }
      }

      if (aiTasksRes.rows.length > 0) {
        const insTask = sqliteDb.prepare(`
          INSERT OR REPLACE INTO ai_tasks (
            id, task_type, symbol, exchange, market_type, interval, schedule_cron, interval_sec,
            enabled, priority, payload_json, next_run_at_utc, last_run_at_utc, last_status, updated_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of aiTasksRes.rows) {
          insTask.run(
            String(r.id),
            String(r.task_type),
            String(r.symbol),
            String(r.exchange),
            String(r.market_type),
            String(r.interval),
            String(r.schedule_cron),
            Number(r.interval_sec),
            r.enabled ? 1 : 0,
            Number(r.priority),
            typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(r.payload_json ?? {}),
            toIsoTimestamp(r.next_run_at_utc),
            r.last_run_at_utc ? toIsoTimestamp(r.last_run_at_utc) : null,
            String(r.last_status),
            toIsoTimestamp(r.updated_at_utc),
          );
        }
      }

      if (aiQueueRes.rows.length > 0) {
        const insQueue = sqliteDb.prepare(`
          INSERT OR REPLACE INTO ai_task_queue (
            id, task_id, task_type, idempotency_key, status, priority, payload_json,
            retry_count, max_retries, next_retry_at_utc, locked_by, lock_expires_at_utc,
            created_at_utc, started_at_utc, completed_at_utc, last_error
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of aiQueueRes.rows) {
          insQueue.run(
            String(r.id),
            String(r.task_id),
            String(r.task_type),
            String(r.idempotency_key),
            String(r.status),
            Number(r.priority),
            typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(r.payload_json ?? {}),
            Number(r.retry_count),
            Number(r.max_retries),
            toIsoTimestamp(r.next_retry_at_utc),
            r.locked_by ? String(r.locked_by) : null,
            r.lock_expires_at_utc ? toIsoTimestamp(r.lock_expires_at_utc) : null,
            toIsoTimestamp(r.created_at_utc),
            r.started_at_utc ? toIsoTimestamp(r.started_at_utc) : null,
            r.completed_at_utc ? toIsoTimestamp(r.completed_at_utc) : null,
            r.last_error ? String(r.last_error) : null,
          );
        }
      }

      if (aiResultsRes.rows.length > 0) {
        const insRes = sqliteDb.prepare(`
          INSERT OR REPLACE INTO ai_results (
            id, task_id, queue_id, task_type, symbol, verdict, confidence_score,
            summary_text, payload_json, expires_at_utc, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of aiResultsRes.rows) {
          insRes.run(
            String(r.id),
            String(r.task_id),
            r.queue_id ? String(r.queue_id) : null,
            String(r.task_type),
            String(r.symbol),
            String(r.verdict),
            r.confidence_score != null ? Number(r.confidence_score) : null,
            String(r.summary_text),
            typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(r.payload_json ?? {}),
            toIsoTimestamp(r.expires_at_utc),
            toIsoTimestamp(r.created_at_utc),
          );
        }
      }

      if (systemEventsRes.rows.length > 0) {
        const insEv = sqliteDb.prepare(`
          INSERT OR REPLACE INTO system_events (
            id, event_type, severity, source, title, details, payload_json, dedupe_key, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of systemEventsRes.rows) {
          insEv.run(
            String(r.id),
            String(r.event_type),
            String(r.severity),
            String(r.source),
            String(r.title),
            String(r.details),
            typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(r.payload_json ?? {}),
            r.dedupe_key ? String(r.dedupe_key) : null,
            toIsoTimestamp(r.created_at_utc),
          );
        }
      }

      if (executionLogsRes.rows.length > 0) {
        const insLog = sqliteDb.prepare(`
          INSERT OR REPLACE INTO execution_logs (
            id, task_id, queue_id, runner_id, status, duration_ms, api_calls_used, message, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of executionLogsRes.rows) {
          insLog.run(
            String(r.id),
            r.task_id ? String(r.task_id) : null,
            r.queue_id ? String(r.queue_id) : null,
            String(r.runner_id),
            String(r.status),
            Number(r.duration_ms),
            Number(r.api_calls_used),
            String(r.message),
            toIsoTimestamp(r.created_at_utc),
          );
        }
      }

      if (usageMetricsRes.rows.length > 0) {
        const insUsage = sqliteDb.prepare(`
          INSERT OR REPLACE INTO usage_metrics (
            metric_date, scope, ai_calls_count, exchange_probes_count,
            push_sent_count, db_writes_count, estimated_units, updated_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of usageMetricsRes.rows) {
          insUsage.run(
            String(r.metric_date),
            String(r.scope),
            Number(r.ai_calls_count),
            Number(r.exchange_probes_count),
            Number(r.push_sent_count),
            Number(r.db_writes_count),
            Number(r.estimated_units),
            toIsoTimestamp(r.updated_at_utc),
          );
        }
      }

      if (pushSubsRes.rows.length > 0) {
        const insPush = sqliteDb.prepare(`
          INSERT OR REPLACE INTO web_push_subscriptions (
            id, endpoint, p256dh, auth_secret, user_agent, platform, actor,
            enabled, failure_count, last_delivered_at_utc, created_at_utc, updated_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of pushSubsRes.rows) {
          insPush.run(
            String(r.id),
            String(r.endpoint),
            String(r.p256dh),
            String(r.auth_secret),
            String(r.user_agent ?? ''),
            String(r.platform ?? 'web'),
            String(r.actor ?? 'OPERATOR'),
            r.enabled ? 1 : 0,
            Number(r.failure_count),
            r.last_delivered_at_utc ? toIsoTimestamp(r.last_delivered_at_utc) : null,
            toIsoTimestamp(r.created_at_utc),
            toIsoTimestamp(r.updated_at_utc),
          );
        }
      }

      sqliteDb.exec('COMMIT;');
    } catch (err) {
      try {
        sqliteDb.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    syncStats.hydratedFromPg = true;
    syncStats.lastHydrationUtc = new Date().toISOString();
    syncStats.lastSyncError = null;
    return { hydrated: true, seeded: false };
  } catch (err) {
    syncStats.lastSyncError = `hydrate: ${sanitizePgError(err)}`;
    return { hydrated: false, seeded: false, reason: syncStats.lastSyncError };
  }
}

export async function ensureColdStartHydratedOnce(
  sqliteDb: DatabaseSync,
  timeoutMs = 2500,
): Promise<void> {
  if (!getPostgresPool()) return;
  if (!hydrationOncePromise) {
    hydrationOncePromise = hydrateSqliteFromPostgres(sqliteDb).catch((err) => ({
      hydrated: false,
      seeded: false,
      reason: sanitizePgError(err),
    }));
  }
  await Promise.race([
    hydrationOncePromise,
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}
