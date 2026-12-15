import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  clampAutoExecutionConfig,
  DEFAULT_AUTO_EXECUTION_CONFIG,
  syncAutoConfigWithTradingMode,
} from '../src/engine/autoExecutionEngine.ts';
import { createInitialAgentRegistry } from '../src/engine/multiAgentPipeline.ts';
import type { OrderStateEvent } from '../src/engine/orderStateMachine.ts';
import { dedupeSignalsByPair } from '../src/engine/pairSelection.ts';
import { computeSingleLegCloseFee } from '../src/engine/precision.ts';
import { DEFAULT_RISK_CONFIG } from '../src/engine/riskEngine.ts';
import { resolveStorageBackendStatus, type StorageBackendStatus } from './dbAdapter.ts';
import { getActiveVaultKeyId, rotateEncryptedSecretPayload } from './cryptoVault.ts';
import {
  appendAgentLogInPg,
  appendAuditLogInPg,
  appendOrderStateEventInPg,
  clearAuthSessionsInPg,
  deleteAuthSessionInPg,
  deletePositionInPg,
  enqueuePgSync,
  getPgSyncDiagnostics,
  hydrateSqliteFromPostgres,
  insertCloudResultInPg,
  insertExecutionLogInPg,
  insertOrderInPg,
  insertPnlSnapshotInPg,
  insertSystemEventInPg,
  isPostgresReplicationEnabled,
  syncClosePositionTxInPg,
  syncOpenPositionTxInPg,
  syncResetTradingSessionTxInPg,
  updateRegimeMemoryOutcomeInPg,
  upsertAgentInPg,
  upsertAppStateInPg,
  upsertAuthCredentialInPg,
  upsertAuthSessionInPg,
  upsertAutoExecutionStateInPg,
  upsertAutoProposalInPg,
  upsertCloudQueueItemInPg,
  upsertCloudTaskInPg,
  upsertEmergencyStopInPg,
  upsertExchangeRowInPg,
  upsertPositionInPg,
  upsertRegimeMemoryInPg,
  upsertSignalInPg,
  upsertUsageMetricInPg,
  upsertUserSettingsInPg,
  upsertWebPushSubscriptionInPg,
  type PgSyncDiagnostics,
} from './pgRepository.ts';
import type {
  AgentLogEntry,
  AgentState,
  AuditLogEntry,
  AutoExecutionConfig,
  AutoExecutionProposal,
  AutoProposalStatus,
  CloudAiResultRecord,
  CloudAiTaskDefinition,
  CloudAiTaskQueueItem,
  CloudExecutionLogRecord,
  CloudQueueStatus,
  CloudSystemEventRecord,
  CloudTaskType,
  CloudUsageMetricRecord,
  CloudUserSettings,
  ExchangeEnvironment,
  ExchangeInfo,
  ExchangeVerificationStatus,
  OrderRecord,
  PnlHistoryPoint,
  PortfolioSummary,
  Position,
  RegimeMemoryOutcomeStatus,
  RegimeMemoryRecord,
  RiskConfig,
  TradingMode,
  TradingSignal,
  WebPushSubscriptionRecord,
} from '../src/engine/types.ts';

function resolveWritableDataDir(): string {
  if (process.env.OMNISENT_DATA_DIR) {
    const customDir = path.resolve(process.env.OMNISENT_DATA_DIR);
    fs.mkdirSync(customDir, { recursive: true });
    return customDir;
  }
  const preferredDir = path.resolve(process.cwd(), '.data');
  if (!process.env.VERCEL && !process.env.VERCEL_ENV) {
    try {
      if (!fs.existsSync(preferredDir)) {
        fs.mkdirSync(preferredDir, { recursive: true });
      }
      fs.accessSync(preferredDir, fs.constants.W_OK);
      return preferredDir;
    } catch {
      // Fall through to OS temp dir if workspace cwd is read-only
    }
  }
  const tmpDir = path.join(os.tmpdir(), 'omnisent-data');
  if (!fs.existsSync(tmpDir)) {
    fs.mkdirSync(tmpDir, { recursive: true });
  }
  return tmpDir;
}

const DATA_DIR = resolveWritableDataDir();
const DB_PATH = path.join(DATA_DIR, 'omnisent.db');

function removeOrQuarantineDbFiles(
  dbPath: string,
  quarantineSuffix: string | null,
): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const src = `${dbPath}${suffix}`;
    if (!fs.existsSync(src)) continue;
    if (quarantineSuffix && (suffix === '' || suffix === '-wal')) {
      try {
        fs.renameSync(src, `${src}${quarantineSuffix}`);
        continue;
      } catch {
        // fall through to unlink
      }
    }
    try {
      fs.unlinkSync(src);
    } catch {
      // ignore cleanup error
    }
  }
}

function pruneOldDbSidecars(dbPath: string, marker: string, keepLatest = 2): void {
  try {
    const dir = path.dirname(dbPath);
    const base = path.basename(dbPath);
    const entries = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith(`${base}${marker}`))
      .sort()
      .reverse();
    for (const stale of entries.slice(keepLatest)) {
      try {
        fs.unlinkSync(path.join(dir, stale));
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

export function openDatabaseWithRecovery(dbPath: string): DatabaseSync {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // If the primary DB image is absent or 0 bytes (e.g. partial delete/reset),
  // purge orphaned WAL/SHM/journal sidecars BEFORE SQLite opens it so stale frames are never replayed.
  if (!fs.existsSync(dbPath) || fs.statSync(dbPath).size === 0) {
    removeOrQuarantineDbFiles(dbPath, null);
  }

  const attempt = new DatabaseSync(dbPath);
  try {
    attempt.exec('PRAGMA busy_timeout = 5000;');
    const check = attempt.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
    if (check?.quick_check !== 'ok') {
      throw new Error(`SQLite quick_check failed: ${check?.quick_check ?? 'unknown'}`);
    }
    attempt.prepare('SELECT COUNT(*) as c FROM sqlite_master;').get();
    return attempt;
  } catch (err) {
    try {
      attempt.close();
    } catch {
      // ignore close failure on corrupt handle
    }
    const quarantineSuffix = `.corrupt.${Date.now()}`;
    removeOrQuarantineDbFiles(dbPath, quarantineSuffix);
    pruneOldDbSidecars(dbPath, '.corrupt.', 2);
    console.warn(
      `[DB] Detected malformed SQLite image (${err instanceof Error ? err.message : String(err)}); quarantined and created fresh database.`,
    );
    const fresh = new DatabaseSync(dbPath);
    fresh.exec('PRAGMA busy_timeout = 5000;');
    return fresh;
  }
}

export const db = openDatabaseWithRecovery(DB_PATH);

export function checkpointDatabase(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): void {
  try {
    db.exec(`PRAGMA wal_checkpoint(${mode});`);
  } catch {
    // ignore checkpoint errors during teardown
  }
}

let stateRevision = 1;
let ledgerEpoch = '';

function readPersistedStateRevision(): number {
  try {
    const row = db
      .prepare('SELECT value FROM app_state WHERE key = ?')
      .get('state_revision') as { value: string } | undefined;
    const parsed = row ? Number(row.value) : NaN;
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.trunc(parsed);
    }
  } catch {
    // ignore before table init
  }
  return stateRevision;
}

function persistStateRevision(rev: number): void {
  try {
    db.prepare('INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'state_revision',
      String(rev),
      new Date().toISOString(),
    );
  } catch {
    // ignore before table init
  }
}

export function getLedgerEpoch(): string {
  try {
    const row = db
      .prepare('SELECT value FROM app_state WHERE key = ?')
      .get('ledger_epoch') as { value: string } | undefined;
    if (row?.value) {
      const unwrapped = row.value.startsWith('"')
        ? safeJsonParse<string>(row.value, row.value)
        : row.value;
      ledgerEpoch = unwrapped;
      return ledgerEpoch;
    }
    if (ledgerEpoch) return ledgerEpoch;
    const created = crypto.randomUUID();
    db.prepare('INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'ledger_epoch',
      created,
      new Date().toISOString(),
    );
    ledgerEpoch = created;
    return created;
  } catch {
    if (!ledgerEpoch) ledgerEpoch = crypto.randomUUID();
    return ledgerEpoch;
  }
}

export function rotateLedgerEpoch(): string {
  const nextEpoch = crypto.randomUUID();
  ledgerEpoch = nextEpoch;
  try {
    db.prepare('INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'ledger_epoch',
      nextEpoch,
      new Date().toISOString(),
    );
  } catch {
    // ignore before table init
  }
  return nextEpoch;
}

export function getStateRevision(): number {
  stateRevision = readPersistedStateRevision();
  return stateRevision;
}

export function bumpStateRevision(): number {
  const current = Math.max(stateRevision, readPersistedStateRevision());
  stateRevision = current + 1;
  persistStateRevision(stateRevision);
  return stateRevision;
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getAppStateJson<T>(key: string, fallback: T): T {
  try {
    const row = db
      .prepare('SELECT value FROM app_state WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? safeJsonParse<T>(row.value, fallback) : fallback;
  } catch {
    return fallback;
  }
}

export function setAppStateJson<T>(key: string, value: T, criticalPg = false): void {
  const nowIso = new Date().toISOString();
  const serialized = JSON.stringify(value);
  db.prepare('INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
    key,
    serialized,
    nowIso,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(
      `setAppStateJson:${key}`,
      (q) => upsertAppStateInPg(q, key, serialized, nowIso),
      { critical: criticalPg },
    );
  }
}

let transactionDepth = 0;
export function runInTransaction<T>(fn: () => T): T {
  if (transactionDepth > 0) {
    transactionDepth += 1;
    try {
      return fn();
    } finally {
      transactionDepth -= 1;
    }
  }
  db.exec('BEGIN IMMEDIATE;');
  transactionDepth = 1;
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    transactionDepth = 0;
  }
}

let suppressPgPerOpSyncDepth = 0;

function runWithBatchPgSync<T>(fn: () => T): T {
  suppressPgPerOpSyncDepth += 1;
  try {
    return fn();
  } finally {
    suppressPgPerOpSyncDepth -= 1;
  }
}

export async function hydrateDatabaseFromPostgres(): Promise<{
  hydrated: boolean;
  seeded: boolean;
  reason?: string;
}> {
  return hydrateSqliteFromPostgres(db);
}

export function getDatabaseDiagnostics(): {
  healthy: boolean;
  journalMode: string;
  isEphemeralStorage: boolean;
  dataDir: string;
  schemaVersion: number;
  openPositions: number;
  totalOrders: number;
  deadLetterJobs: number;
  storageBackend: StorageBackendStatus;
  pgSync: PgSyncDiagnostics;
} {
  const check = db.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
  const journal = db.prepare('PRAGMA journal_mode;').get() as { journal_mode?: string } | undefined;
  const posCount = (db.prepare('SELECT COUNT(*) as c FROM positions').get() as { c: number }).c;
  const ordCount = (db.prepare('SELECT COUNT(*) as c FROM orders').get() as { c: number }).c;
  let schemaVersion = 0;
  let deadLetterJobs = 0;
  try {
    const verRow = db.prepare('SELECT MAX(version) as v FROM schema_migrations').get() as
      | { v?: number | null }
      | undefined;
    schemaVersion = Number(verRow?.v ?? 0);
  } catch {
    schemaVersion = 0;
  }
  try {
    deadLetterJobs = (
      db.prepare("SELECT COUNT(*) as c FROM auto_jobs WHERE status = 'DEAD_LETTER'").get() as { c: number }
    ).c;
  } catch {
    deadLetterJobs = 0;
  }
  const normalizedTmp = path.resolve(os.tmpdir());
  const isEphemeralStorage =
    Boolean(process.env.VERCEL || process.env.VERCEL_ENV) ||
    path.resolve(DATA_DIR).startsWith(normalizedTmp);
  return {
    healthy: check?.quick_check === 'ok',
    journalMode: journal?.journal_mode ?? 'unknown',
    isEphemeralStorage,
    dataDir: DATA_DIR,
    schemaVersion,
    openPositions: posCount,
    totalOrders: ordCount,
    deadLetterJobs,
    storageBackend: resolveStorageBackendStatus(),
    pgSync: getPgSyncDiagnostics(),
  };
}

export function initDatabase(): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16000;
    PRAGMA wal_autocheckpoint = 1000;

    CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exchange_registry (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      connection_status TEXT NOT NULL,
      api_status TEXT NOT NULL,
      supported_markets TEXT NOT NULL,
      ws_status TEXT NOT NULL,
      api_latency_ms INTEGER NOT NULL,
      last_sync_utc TEXT NOT NULL,
      data_health TEXT NOT NULL,
      maker_fee_bps REAL NOT NULL,
      taker_fee_bps REAL NOT NULL,
      encrypted_credentials TEXT,
      masked_api_key TEXT,
      permissions_json TEXT NOT NULL,
      environment TEXT NOT NULL DEFAULT 'MAINNET',
      verification_status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
      last_verified_utc TEXT,
      verification_note TEXT,
      account_equity_summary_usd REAL
    );

    CREATE TABLE IF NOT EXISTS positions (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      exchange TEXT NOT NULL,
      market_type TEXT NOT NULL,
      side TEXT NOT NULL,
      quantity REAL NOT NULL,
      entry_price REAL NOT NULL,
      mark_price REAL NOT NULL,
      stop_loss REAL NOT NULL,
      take_price REAL NOT NULL,
      leverage REAL NOT NULL,
      margin_usd REAL NOT NULL,
      unrealized_pnl_usd REAL NOT NULL,
      unrealized_pnl_pct REAL NOT NULL,
      liquidation_price REAL,
      funding_paid_usd REAL NOT NULL,
      strategy_name TEXT NOT NULL,
      mode TEXT NOT NULL,
      opened_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE NOT NULL,
      symbol TEXT NOT NULL,
      exchange TEXT NOT NULL,
      market_type TEXT NOT NULL,
      side TEXT NOT NULL,
      order_type TEXT NOT NULL,
      quantity REAL NOT NULL,
      price REAL NOT NULL,
      stop_loss REAL NOT NULL,
      take_profit REAL NOT NULL,
      leverage REAL NOT NULL,
      fees_usd REAL NOT NULL,
      slippage_usd REAL NOT NULL,
      status TEXT NOT NULL,
      lifecycle_state TEXT NOT NULL DEFAULT 'FILLED',
      mode TEXT NOT NULL,
      strategy_name TEXT NOT NULL,
      risk_decision TEXT NOT NULL,
      created_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS signals (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      exchange TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_registry (
      id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_logs (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      timestamp_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      severity TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      timestamp_utc TEXT NOT NULL,
      prev_hash TEXT,
      record_hash TEXT
    );

    CREATE TABLE IF NOT EXISTS pnl_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp_ms INTEGER NOT NULL,
      timestamp_utc TEXT NOT NULL,
      realized_pnl_usd REAL NOT NULL,
      unrealized_pnl_usd REAL NOT NULL,
      net_pnl_usd REAL NOT NULL,
      total_equity_usd REAL NOT NULL,
      open_positions_count INTEGER NOT NULL,
      event_tag TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_pnl_snapshots_ts ON pnl_snapshots (timestamp_ms);

    CREATE TABLE IF NOT EXISTS auto_proposals (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at_utc TEXT NOT NULL,
      expires_at_utc TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_positions_opened_at ON positions (opened_at_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders (created_at_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders (status, created_at_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_symbol_mkt ON orders (symbol, market_type, created_at_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_signals_created_at ON signals (created_at_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_signals_pair_created ON signals (symbol, exchange, created_at_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_logs_ts ON agent_logs (timestamp_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_logs_agent_ts ON agent_logs (agent_id, timestamp_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs (timestamp_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_auto_proposals_status_created ON auto_proposals (status, created_at_utc DESC);

    CREATE TABLE IF NOT EXISTS regime_memories (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      exchange TEXT NOT NULL,
      market_type TEXT NOT NULL,
      regime TEXT NOT NULL,
      direction TEXT NOT NULL,
      confluence_score REAL NOT NULL,
      outcome_status TEXT NOT NULL DEFAULT 'ANALYZED',
      realized_net_usd REAL,
      r_multiple REAL,
      summary_text TEXT NOT NULL,
      embedding_json TEXT NOT NULL,
      created_at_utc TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_regime_memories_created ON regime_memories (created_at_utc DESC);
    CREATE INDEX IF NOT EXISTS idx_regime_memories_pair ON regime_memories (symbol, market_type, created_at_utc DESC);

    CREATE TABLE IF NOT EXISTS http_idempotency_keys (
      key TEXT PRIMARY KEY,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at_utc TEXT NOT NULL,
      expires_at_utc TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_http_idempotency_exp ON http_idempotency_keys (expires_at_utc);
  `);

  try {
    const integrity = db.prepare('PRAGMA quick_check;').all() as Array<{ quick_check?: string }>;
    if (integrity.length !== 1 || integrity[0]?.quick_check !== 'ok') {
      db.exec('REINDEX;');
      db.exec('VACUUM;');
    }
  } catch (err) {
    console.warn(
      '[DB] Startup integrity check/repair warning:',
      err instanceof Error ? err.message : String(err),
    );
  }

  const nowIso = new Date().toISOString();
  const todayUtc = getUtcDateKey();
  const weekUtc = getIsoWeekKey();

  const existingMode = db.prepare('SELECT value FROM app_state WHERE key = ?').get('trading_mode');
  if (!existingMode) {
    db.prepare('INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'trading_mode',
      JSON.stringify('PAPER'),
      nowIso,
    );
  }

  const existingRisk = db.prepare('SELECT value FROM app_state WHERE key = ?').get('risk_config');
  if (!existingRisk) {
    db.prepare('INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'risk_config',
      JSON.stringify(DEFAULT_RISK_CONFIG),
      nowIso,
    );
  }

  const existingAutoCfg = db.prepare('SELECT value FROM app_state WHERE key = ?').get('auto_exec_config');
  if (!existingAutoCfg) {
    db.prepare('INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'auto_exec_config',
      JSON.stringify(DEFAULT_AUTO_EXECUTION_CONFIG),
      nowIso,
    );
  }

  const existingRevision = db
    .prepare('SELECT value FROM app_state WHERE key = ?')
    .get('state_revision') as { value: string } | undefined;
  if (!existingRevision) {
    stateRevision = 1;
    db.prepare('INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'state_revision',
      '1',
      nowIso,
    );
  } else {
    const parsedRev = Number(existingRevision.value);
    stateRevision = Number.isFinite(parsedRev) && parsedRev >= 1 ? Math.trunc(parsedRev) : 1;
  }

  const existingEpoch = db
    .prepare('SELECT value FROM app_state WHERE key = ?')
    .get('ledger_epoch') as { value: string } | undefined;
  if (!existingEpoch?.value) {
    const initialEpoch = crypto.randomUUID();
    ledgerEpoch = initialEpoch;
    db.prepare('INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'ledger_epoch',
      initialEpoch,
      nowIso,
    );
  } else {
    ledgerEpoch = existingEpoch.value;
  }

  const existingPortfolio = db
    .prepare('SELECT value FROM app_state WHERE key = ?')
    .get('portfolio_summary');
  if (!existingPortfolio) {
    const initialPortfolio: PortfolioSummary = {
      mode: 'PAPER',
      initialEquityUsd: 100_000,
      totalEquityUsd: 100_000,
      availableBalanceUsd: 100_000,
      usedMarginUsd: 0,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      totalFeesUsd: 0,
      dailyPnlPct: 0,
      weeklyPnlPct: 0,
      dailyBaselineEquityUsd: 100_000,
      dailyBaselineDateUtc: todayUtc,
      weeklyBaselineEquityUsd: 100_000,
      weeklyBaselineIsoWeek: weekUtc,
      peakEquityUsd: 100_000,
      currentDrawdownPct: 0,
      winCount: 0,
      lossCount: 0,
      totalClosedTrades: 0,
      winRatePct: null,
    };
    db.prepare('INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'portfolio_summary',
      JSON.stringify(initialPortfolio),
      nowIso,
    );
  }

  const snapCount = db.prepare('SELECT COUNT(*) as c FROM pnl_snapshots').get() as { c: number };
  if (snapCount.c === 0) {
    const portRow = getPortfolioSummary();
    const openCnt = (db.prepare('SELECT COUNT(*) as c FROM positions').get() as { c: number }).c;
    const nowMs = Date.now();
    recordPnlSnapshot({
      timestampMs: nowMs,
      timestampUtc: new Date(nowMs).toISOString(),
      realizedPnlUsd: portRow.realizedPnlUsd,
      unrealizedPnlUsd: portRow.unrealizedPnlUsd,
      netPnlUsd: Number((portRow.realizedPnlUsd + portRow.unrealizedPnlUsd).toFixed(2)),
      totalEquityUsd: portRow.totalEquityUsd,
      openPositionsCount: openCnt,
      eventTag: 'SESSION_BOOT',
    });
  }

  // Safe SQLite migration for exchange_registry columns on existing databases
  const exchangeColumns = db
    .prepare('PRAGMA table_info(exchange_registry)')
    .all() as Array<{ name: string }>;
  const existingCols = new Set(exchangeColumns.map((c) => c.name));
  const migrations: Array<{ col: string; sql: string }> = [
    {
      col: 'environment',
      sql: "ALTER TABLE exchange_registry ADD COLUMN environment TEXT NOT NULL DEFAULT 'MAINNET'",
    },
    {
      col: 'verification_status',
      sql: "ALTER TABLE exchange_registry ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED'",
    },
    {
      col: 'last_verified_utc',
      sql: 'ALTER TABLE exchange_registry ADD COLUMN last_verified_utc TEXT',
    },
    {
      col: 'verification_note',
      sql: 'ALTER TABLE exchange_registry ADD COLUMN verification_note TEXT',
    },
    {
      col: 'account_equity_summary_usd',
      sql: 'ALTER TABLE exchange_registry ADD COLUMN account_equity_summary_usd REAL',
    },
  ];
  for (const mig of migrations) {
    if (!existingCols.has(mig.col)) {
      db.exec(mig.sql);
    }
  }

  // Safe SQLite migration for positions.initial_stop_loss and orders.lifecycle_state
  const posColumns = db
    .prepare('PRAGMA table_info(positions)')
    .all() as Array<{ name: string }>;
  if (!posColumns.some((c) => c.name === 'initial_stop_loss')) {
    db.exec('ALTER TABLE positions ADD COLUMN initial_stop_loss REAL');
  }
  const orderColumns = db
    .prepare('PRAGMA table_info(orders)')
    .all() as Array<{ name: string }>;
  if (!orderColumns.some((c) => c.name === 'lifecycle_state')) {
    db.exec("ALTER TABLE orders ADD COLUMN lifecycle_state TEXT NOT NULL DEFAULT 'FILLED'");
  }

  runEnterpriseSqliteMigrations(nowIso);

  // Seed Exchange Registry
  const exCount = db.prepare('SELECT COUNT(*) as c FROM exchange_registry').get() as { c: number };
  if (exCount.c === 0) {
    type SeedExchange = Omit<
      ExchangeInfo,
      | 'hasApiKeyConfigured'
      | 'maskedApiKey'
      | 'environment'
      | 'verificationStatus'
      | 'lastVerifiedUtc'
      | 'verificationNote'
      | 'accountEquitySummaryUsd'
    >;
    const exchanges: SeedExchange[] = [
      {
        id: 'binance',
        name: 'Binance',
        connectionStatus: 'PUBLIC_ONLY',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES', 'PERPETUAL', 'MARGIN'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: true, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 2,
        takerFeeBps: 5,
      },
      {
        id: 'bybit',
        name: 'Bybit',
        connectionStatus: 'PUBLIC_ONLY',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES', 'PERPETUAL'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: true, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 2,
        takerFeeBps: 5.5,
      },
      {
        id: 'okx',
        name: 'OKX',
        connectionStatus: 'PUBLIC_ONLY',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES', 'PERPETUAL', 'MARGIN'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: true, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 2,
        takerFeeBps: 5,
      },
      {
        id: 'kraken',
        name: 'Kraken',
        connectionStatus: 'PUBLIC_ONLY',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES', 'MARGIN'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: true, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 16,
        takerFeeBps: 26,
      },
      {
        id: 'coinbase',
        name: 'Coinbase Advanced',
        connectionStatus: 'PUBLIC_ONLY',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: true, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 10,
        takerFeeBps: 20,
      },
      {
        id: 'bitget',
        name: 'Bitget',
        connectionStatus: 'DISCONNECTED',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES', 'PERPETUAL'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: false, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 2,
        takerFeeBps: 6,
      },
      {
        id: 'kucoin',
        name: 'KuCoin',
        connectionStatus: 'DISCONNECTED',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES', 'MARGIN'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: false, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 2,
        takerFeeBps: 6,
      },
      {
        id: 'gateio',
        name: 'Gate.io',
        connectionStatus: 'DISCONNECTED',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES', 'PERPETUAL'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: false, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 2,
        takerFeeBps: 5,
      },
      {
        id: 'mexc',
        name: 'MEXC',
        connectionStatus: 'DISCONNECTED',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES', 'PERPETUAL'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: false, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 0,
        takerFeeBps: 2,
      },
      {
        id: 'htx',
        name: 'HTX',
        connectionStatus: 'DISCONNECTED',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['SPOT', 'FUTURES'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: false, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 2,
        takerFeeBps: 5,
      },
      {
        id: 'deribit',
        name: 'Deribit',
        connectionStatus: 'DISCONNECTED',
        apiStatus: 'OPERATIONAL',
        supportedMarkets: ['FUTURES', 'PERPETUAL'],
        wsStatus: 'OFFLINE',
        apiLatencyMs: 0,
        lastSyncUtc: nowIso,
        dataHealth: 'UNKNOWN',
        permissions: { read: false, spotTrade: false, futuresTrade: false, withdrawalBlocked: true },
        makerFeeBps: 0,
        takerFeeBps: 5,
      },
    ];

    const insertEx = db.prepare(`
      INSERT INTO exchange_registry (
        id, name, connection_status, api_status, supported_markets, ws_status,
        api_latency_ms, last_sync_utc, data_health, maker_fee_bps, taker_fee_bps,
        encrypted_credentials, masked_api_key, permissions_json,
        environment, verification_status, last_verified_utc, verification_note, account_equity_summary_usd
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 'MAINNET', 'NOT_CONFIGURED', NULL, NULL, NULL)
    `);

    for (const ex of exchanges) {
      insertEx.run(
        ex.id,
        ex.name,
        ex.connectionStatus,
        ex.apiStatus,
        JSON.stringify(ex.supportedMarkets),
        ex.wsStatus,
        ex.apiLatencyMs,
        ex.lastSyncUtc,
        ex.dataHealth,
        ex.makerFeeBps,
        ex.takerFeeBps,
        JSON.stringify(ex.permissions),
      );
    }
  }

  // Seed Agent Registry
  const agCount = db.prepare('SELECT COUNT(*) as c FROM agent_registry').get() as { c: number };
  if (agCount.c === 0) {
    const initialAgents = createInitialAgentRegistry(nowIso);
    const insertAg = db.prepare('INSERT INTO agent_registry (id, payload_json) VALUES (?, ?)');
    for (const ag of initialAgents) {
      insertAg.run(ag.id, JSON.stringify(ag));
    }
    appendAuditLog({
      category: 'SYSTEM',
      severity: 'INFO',
      actor: 'MASTER_ORCHESTRATOR',
      action: 'SYSTEM_BOOT',
      details: 'Khởi tạo OMNISENT AI Multi-Agent Command Center với 19 tác nhân chuyên biệt và Risk Engine độc lập.',
    });
  } else {
    // Normalize any legacy seeded agent rows so no placeholder reliability/latency remains
    const existingRows = db.prepare('SELECT id, payload_json FROM agent_registry').all() as Array<{
      id: string;
      payload_json: string;
    }>;
    const updAg = db.prepare('UPDATE agent_registry SET payload_json = ? WHERE id = ?');
    for (const row of existingRows) {
      const parsed = JSON.parse(row.payload_json) as Record<string, unknown>;
      if ('reliabilityPct' in parsed || typeof parsed.evalCount !== 'number') {
        delete parsed.reliabilityPct;
        parsed.evalCount = typeof parsed.evalCount === 'number' ? parsed.evalCount : 0;
        if (parsed.evalCount === 0) parsed.latencyMs = 0;
        updAg.run(JSON.stringify(parsed), row.id);
      }
    }
  }
}

export function getTradingMode(): TradingMode {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get('trading_mode') as
    | { value: string }
    | undefined;
  return row ? safeJsonParse<TradingMode>(row.value, 'PAPER') : 'PAPER';
}

export function setTradingMode(mode: TradingMode): void {
  const nowIso = new Date().toISOString();
  const serialized = JSON.stringify(mode);
  db.prepare('INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
    'trading_mode',
    serialized,
    nowIso,
  );
  const rev = bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('setTradingMode', async (q) => {
      await upsertAppStateInPg(q, 'trading_mode', serialized, nowIso);
      await upsertAppStateInPg(q, 'state_revision', String(rev), nowIso);
    });
  }
}

export function resetTradingSession(initialMode: TradingMode = 'PAPER'): void {
  let txPayload: Parameters<typeof syncResetTradingSessionTxInPg>[1] | null = null;
  runInTransaction(() => {
    runWithBatchPgSync(() => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const todayUtc = getUtcDateKey(nowMs);
      const weekUtc = getIsoWeekKey(nowMs);
      db.exec(`
        DELETE FROM order_state_events;
        DELETE FROM positions;
        DELETE FROM orders;
        DELETE FROM signals;
        DELETE FROM agent_logs;
        DELETE FROM pnl_snapshots;
        DELETE FROM auto_proposals;
        DELETE FROM auto_jobs;
        DELETE FROM auto_execution_state;
        DELETE FROM regime_memories;
      `);
      try {
        db.prepare(
          'UPDATE emergency_stop_state SET active = 0, unlocked_at_utc = ?, unlocked_by = ? WHERE id = 1',
        ).run(nowIso, 'SESSION_RESET');
      } catch {
        // table guaranteed after migration
      }

      setTradingMode(initialMode);
      const autoCfg = syncAutoConfigWithTradingMode(initialMode, DEFAULT_AUTO_EXECUTION_CONFIG);
      saveAutoExecutionConfig(autoCfg);

      const cleanPortfolio: PortfolioSummary = {
        mode: initialMode,
        initialEquityUsd: 100_000,
        totalEquityUsd: 100_000,
        availableBalanceUsd: 100_000,
        usedMarginUsd: 0,
        realizedPnlUsd: 0,
        unrealizedPnlUsd: 0,
        totalFeesUsd: 0,
        dailyPnlPct: 0,
        weeklyPnlPct: 0,
        dailyBaselineEquityUsd: 100_000,
        dailyBaselineDateUtc: todayUtc,
        weeklyBaselineEquityUsd: 100_000,
        weeklyBaselineIsoWeek: weekUtc,
        peakEquityUsd: 100_000,
        currentDrawdownPct: 0,
        winCount: 0,
        lossCount: 0,
        totalClosedTrades: 0,
        winRatePct: null,
      };
      savePortfolioSummary(cleanPortfolio);

      const bootPoint: PnlHistoryPoint = {
        timestampMs: nowMs,
        timestampUtc: nowIso,
        realizedPnlUsd: 0,
        unrealizedPnlUsd: 0,
        netPnlUsd: 0,
        totalEquityUsd: 100_000,
        openPositionsCount: 0,
        eventTag: 'SESSION_RESET',
      };
      recordPnlSnapshot(bootPoint);

      const freshAgents = createInitialAgentRegistry(nowIso);
      const insertAg = db.prepare('INSERT OR REPLACE INTO agent_registry (id, payload_json) VALUES (?, ?)');
      for (const ag of freshAgents) {
        insertAg.run(ag.id, JSON.stringify(ag));
      }

      const nextEpoch = rotateLedgerEpoch();
      const auditEntry = appendAuditLog({
        category: 'SYSTEM',
        severity: 'INFO',
        actor: 'USER',
        action: 'SESSION_RESET',
        details: `Đưa hệ thống về trạng thái khởi đầu sạch ($100,000, chế độ ${initialMode}).`,
      });
      const rev = bumpStateRevision();
      txPayload = {
        mode: initialMode,
        autoConfig: autoCfg,
        portfolio: cleanPortfolio,
        pnlPoint: bootPoint,
        agents: freshAgents,
        ledgerEpoch: nextEpoch,
        stateRevision: rev,
        auditEntry,
      };
    });
  });

  if (txPayload && isPostgresReplicationEnabled()) {
    const captured = txPayload;
    enqueuePgSync('resetTradingSession', (q) => syncResetTradingSessionTxInPg(q, captured));
  }
}

export function getRiskConfig(): RiskConfig {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get('risk_config') as
    | { value: string }
    | undefined;
  return row ? { ...DEFAULT_RISK_CONFIG, ...safeJsonParse<Partial<RiskConfig>>(row.value, {}), allowMartingale: false } : DEFAULT_RISK_CONFIG;
}

export function saveRiskConfig(cfg: RiskConfig): void {
  const safeCfg: RiskConfig = { ...cfg, allowMartingale: false };
  const nowIso = new Date().toISOString();
  const serialized = JSON.stringify(safeCfg);
  db.prepare('INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
    'risk_config',
    serialized,
    nowIso,
  );
  const rev = bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('saveRiskConfig', async (q) => {
      await upsertAppStateInPg(q, 'risk_config', serialized, nowIso);
      await upsertAppStateInPg(q, 'state_revision', String(rev), nowIso);
    });
  }
}

export function getPortfolioSummary(): PortfolioSummary {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get('portfolio_summary') as
    | { value: string }
    | undefined;
  const fallbackPortfolio: PortfolioSummary = {
    mode: getTradingMode(),
    initialEquityUsd: 100_000,
    totalEquityUsd: 100_000,
    availableBalanceUsd: 100_000,
    usedMarginUsd: 0,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 0,
    dailyPnlPct: 0,
    weeklyPnlPct: 0,
    peakEquityUsd: 100_000,
    currentDrawdownPct: 0,
    winCount: 0,
    lossCount: 0,
    totalClosedTrades: 0,
    winRatePct: null,
  };
  const base = row
    ? { ...fallbackPortfolio, ...safeJsonParse<Partial<PortfolioSummary>>(row.value, {}) }
    : fallbackPortfolio;
  base.mode = getTradingMode();
  return base;
}

export function savePortfolioSummary(summary: PortfolioSummary): void {
  const nowIso = new Date().toISOString();
  const serialized = JSON.stringify(summary);
  db.prepare('INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
    'portfolio_summary',
    serialized,
    nowIso,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(
      'savePortfolioSummary',
      (q) => upsertAppStateInPg(q, 'portfolio_summary', serialized, nowIso),
      { critical: false },
    );
  }
}

export function getOpenPositions(): Position[] {
  const rows = db.prepare('SELECT * FROM positions ORDER BY opened_at_utc DESC').all() as Array<{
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

  return rows.map((r) => ({
    id: r.id,
    symbol: r.symbol,
    exchange: r.exchange,
    marketType: r.market_type as Position['marketType'],
    side: r.side as Position['side'],
    quantity: r.quantity,
    entryPrice: r.entry_price,
    markPrice: r.mark_price,
    stopLoss: r.stop_loss,
    initialStopLoss: r.initial_stop_loss ?? undefined,
    takeProfit: r.take_price,
    leverage: r.leverage,
    marginUsd: r.margin_usd,
    unrealizedPnlUsd: r.unrealized_pnl_usd,
    unrealizedPnlPct: r.unrealized_pnl_pct,
    liquidationPrice: r.liquidation_price,
    fundingPaidUsd: r.funding_paid_usd,
    strategyName: r.strategy_name,
    mode: r.mode as Position['mode'],
    openedAtUtc: r.opened_at_utc,
  }));
}

export function upsertPosition(pos: Position): void {
  db.prepare(`
    INSERT OR REPLACE INTO positions (
      id, symbol, exchange, market_type, side, quantity, entry_price, mark_price,
      stop_loss, initial_stop_loss, take_price, leverage, margin_usd, unrealized_pnl_usd, unrealized_pnl_pct,
      liquidation_price, funding_paid_usd, strategy_name, mode, opened_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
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
    pos.liquidationPrice,
    pos.fundingPaidUsd,
    pos.strategyName,
    pos.mode,
    pos.openedAtUtc,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('upsertPosition', (q) => upsertPositionInPg(q, pos), { critical: false });
  }
}

export function deletePosition(id: string): number {
  const info = db.prepare('DELETE FROM positions WHERE id = ?').run(id);
  if (info.changes > 0) {
    bumpStateRevision();
    if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
      enqueuePgSync('deletePosition', (q) => deletePositionInPg(q, id));
    }
  }
  return Number(info.changes ?? 0);
}

export function openPositionAtomically(params: {
  order: OrderRecord;
  position: Position;
  feeUsd: number;
  auditActor: string;
  auditAction: string;
  auditDetails: string;
}): void {
  let txPayload: Parameters<typeof syncOpenPositionTxInPg>[1] | null = null;
  runInTransaction(() => {
    runWithBatchPgSync(() => {
      const riskConfig = getRiskConfig();
      const openNow = getOpenPositions();
      if (openNow.length >= riskConfig.maxOpenPositions) {
        throw new Error(
          `Số vị thế đang mở (${openNow.length}) đã đạt giới hạn tối đa (${riskConfig.maxOpenPositions}).`,
        );
      }
      const symUpper = params.position.symbol.toUpperCase();
      const opposing = openNow.find(
        (p) =>
          p.symbol.toUpperCase() === symUpper &&
          p.marketType === params.position.marketType &&
          p.side !== params.position.side,
      );
      if (opposing) {
        throw new Error(
          `Xung đột vị thế đối nghịch (${params.position.symbol} ${params.position.marketType}): đang mở ${opposing.side}.`,
        );
      }
      const isAutoEntry =
        params.auditAction.startsWith('AUTO_') ||
        params.auditAction === 'SEMI_AUTO_PROPOSAL_EXECUTED';
      if (
        isAutoEntry &&
        openNow.some(
          (p) =>
            p.symbol.toUpperCase() === symUpper && p.marketType === params.position.marketType,
        )
      ) {
        throw new Error(
          `Đã có vị thế mở cho ${params.position.symbol} (${params.position.marketType}) — chặn trùng lặp tự động.`,
        );
      }

      insertOrder(params.order);
      upsertPosition(params.position);
      const portfolio = getPortfolioSummary();
      portfolio.realizedPnlUsd = Number((portfolio.realizedPnlUsd - params.feeUsd).toFixed(2));
      portfolio.totalFeesUsd = Number((portfolio.totalFeesUsd + params.feeUsd).toFixed(2));
      savePortfolioSummary(portfolio);
      const auditEntry = appendAuditLog({
        category: 'ORDER',
        severity: 'INFO',
        actor: params.auditActor,
        action: params.auditAction,
        details: params.auditDetails,
      });
      const rev = bumpStateRevision();
      txPayload = {
        order: params.order,
        position: params.position,
        portfolio,
        auditEntry,
        stateRevision: rev,
      };
    });
  });

  if (txPayload && isPostgresReplicationEnabled()) {
    const captured = txPayload;
    enqueuePgSync('openPositionAtomically', (q) => syncOpenPositionTxInPg(q, captured));
  }
}

export function closePositionAtomically(params: {
  positionId: string;
  resolveClosePrice: (pos: Position) => number;
  closeReason: 'MANUAL_CLOSE' | 'STOP_LOSS' | 'TAKE_PROFIT' | 'TRAILING_PROFIT';
  idempotencyPrefix: string;
  actor: string;
  auditAction: string;
  auditSeverity?: AuditLogEntry['severity'];
}):
  | {
      closed: true;
      position: Position;
      closePrice: number;
      grossPnlUsd: number;
      closeFeeUsd: number;
      realizedNetUsd: number;
      rMultiple: number;
      closedAtUtc: string;
    }
  | { closed: false } {
  let txPgPayload: Parameters<typeof syncClosePositionTxInPg>[1] | null = null;
  const result = runInTransaction(() => {
    return runWithBatchPgSync(() => {
      const pos = getOpenPositions().find((p) => p.id === params.positionId);
      if (!pos) return { closed: false as const };

      const deletedCount = deletePosition(pos.id);
      if (deletedCount !== 1) return { closed: false as const };

      const closePrice = params.resolveClosePrice(pos);
      const grossPnlUsd = Number(
        (pos.side === 'LONG'
          ? (closePrice - pos.entryPrice) * pos.quantity
          : (pos.entryPrice - closePrice) * pos.quantity
        ).toFixed(2),
      );
      const closeFeeUsd = computeSingleLegCloseFee({
        quantity: pos.quantity,
        closePrice,
      });
      const realizedNetUsd = Number((grossPnlUsd - closeFeeUsd).toFixed(2));
      const initialRiskPerUnit = Math.abs(pos.entryPrice - (pos.initialStopLoss ?? pos.stopLoss));
      const initialRiskUsd = initialRiskPerUnit * pos.quantity;
      const rMultiple =
        initialRiskUsd > 0 ? Number((realizedNetUsd / initialRiskUsd).toFixed(2)) : 0;
      const closedAtUtc = new Date().toISOString();

      const portfolio = getPortfolioSummary();
      portfolio.realizedPnlUsd = Number((portfolio.realizedPnlUsd + realizedNetUsd).toFixed(2));
      portfolio.totalFeesUsd = Number((portfolio.totalFeesUsd + closeFeeUsd).toFixed(2));
      if (realizedNetUsd >= 0) portfolio.winCount += 1;
      else portfolio.lossCount += 1;
      portfolio.totalClosedTrades += 1;
      portfolio.winRatePct =
        portfolio.totalClosedTrades > 0
          ? Number(((portfolio.winCount / portfolio.totalClosedTrades) * 100).toFixed(1))
          : null;
      savePortfolioSummary(portfolio);

      let closeOrder: OrderRecord | undefined;
      let closeOrderEvent: OrderStateEvent | undefined;
      try {
        const closeOrderId = `ORD-CLS-${Date.now()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
        closeOrder = {
          id: closeOrderId,
          idempotencyKey: `${params.idempotencyPrefix}-${pos.id}`,
          symbol: pos.symbol,
          exchange: pos.exchange,
          marketType: pos.marketType,
          side: pos.side === 'LONG' ? 'SHORT' : 'LONG',
          orderType: 'MARKET',
          quantity: pos.quantity,
          price: closePrice,
          stopLoss: pos.stopLoss,
          takeProfit: pos.takeProfit,
          leverage: pos.leverage,
          feesUsd: closeFeeUsd,
          slippageUsd: 0,
          status: 'FILLED',
          lifecycleState: 'FILLED',
          mode: pos.mode,
          strategyName: `${pos.strategyName} [${params.closeReason}]`,
          riskDecision: 'APPROVE',
          createdAtUtc: closedAtUtc,
        };
        insertOrder(closeOrder);
        closeOrderEvent = {
          id: `OSE-CLS-${Date.now()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
          orderId: closeOrderId,
          fromState: 'SUBMITTED',
          toState: 'FILLED',
          reason: `Đóng vị thế ${pos.symbol} (${params.closeReason})`,
          actor: params.actor,
          timestampUtc: closedAtUtc,
        };
        appendOrderStateEvent(closeOrderEvent);
      } catch {
        // Ignore duplicate close idempotency key inside same transaction boundary
      }

      const auditEntry = appendAuditLog({
        category: 'ORDER',
        severity: params.auditSeverity ?? 'INFO',
        actor: params.actor,
        action: params.auditAction,
        details: `Đóng vị thế ${pos.symbol} ${pos.side} @ $${closePrice} (${params.closeReason}), PnL ròng $${realizedNetUsd.toFixed(2)} (${rMultiple >= 0 ? '+' : ''}${rMultiple}R) · Chiến lược=${pos.strategyName}`,
      });

      let regimeOutcome: NonNullable<Parameters<typeof syncClosePositionTxInPg>[1]>['regimeOutcome'];
      try {
        const updatedCount = updateLatestRegimeMemoryOutcome({
          symbol: pos.symbol,
          marketType: pos.marketType,
          realizedNetUsd,
          rMultiple,
        });
        if (updatedCount > 0) {
          regimeOutcome = {
            symbol: pos.symbol,
            marketType: pos.marketType,
            outcomeStatus: realizedNetUsd >= 0 ? 'WIN' : 'LOSS',
            realizedNetUsd,
            rMultiple,
          };
        }
      } catch {
        // Non-fatal if no prior regime memory exists for this symbol
      }

      txPgPayload = {
        positionId: pos.id,
        closeOrder,
        closeOrderEvent,
        portfolio,
        auditEntry,
        regimeOutcome,
        stateRevision: getStateRevision(),
      };

      return {
        closed: true as const,
        position: pos,
        closePrice,
        grossPnlUsd,
        closeFeeUsd,
        realizedNetUsd,
        rMultiple,
        closedAtUtc,
      };
    });
  });

  if (result.closed && txPgPayload && isPostgresReplicationEnabled()) {
    const captured = txPgPayload;
    enqueuePgSync('closePositionAtomically', (q) => syncClosePositionTxInPg(q, captured));
  }
  return result;
}

export function insertOrder(order: OrderRecord): void {
  db.prepare(`
    INSERT INTO orders (
      id, idempotency_key, symbol, exchange, market_type, side, order_type,
      quantity, price, stop_loss, take_profit, leverage, fees_usd, slippage_usd,
      status, lifecycle_state, mode, strategy_name, risk_decision, created_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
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
    order.lifecycleState ?? (order.status === 'FILLED' ? 'FILLED' : order.status === 'REJECTED' ? 'REJECTED' : 'CREATED'),
    order.mode,
    order.strategyName,
    order.riskDecision,
    order.createdAtUtc,
  );
  const rev = bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('insertOrder', async (q) => {
      await insertOrderInPg(q, order);
      await upsertAppStateInPg(q, 'state_revision', String(rev));
    });
  }
}

export function getOrders(limit = 50): OrderRecord[] {
  const rows = db
    .prepare('SELECT * FROM orders ORDER BY created_at_utc DESC LIMIT ?')
    .all(limit) as Array<{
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
    lifecycle_state?: string | null;
    mode: string;
    strategy_name: string;
    risk_decision: string;
    created_at_utc: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    idempotencyKey: r.idempotency_key,
    symbol: r.symbol,
    exchange: r.exchange,
    marketType: r.market_type as OrderRecord['marketType'],
    side: r.side as OrderRecord['side'],
    orderType: r.order_type as OrderRecord['orderType'],
    quantity: r.quantity,
    price: r.price,
    stopLoss: r.stop_loss,
    takeProfit: r.take_profit,
    leverage: r.leverage,
    feesUsd: r.fees_usd,
    slippageUsd: r.slippage_usd,
    status: r.status as OrderRecord['status'],
    lifecycleState: r.lifecycle_state ?? undefined,
    mode: r.mode as OrderRecord['mode'],
    strategyName: r.strategy_name,
    riskDecision: r.risk_decision as OrderRecord['riskDecision'],
    createdAtUtc: r.created_at_utc,
  }));
}

export function getRecentIdempotencyKeys(limit = 100): string[] {
  const rows = db
    .prepare(
      "SELECT idempotency_key FROM orders WHERE status != 'REJECTED' ORDER BY created_at_utc DESC LIMIT ?",
    )
    .all(limit) as Array<{ idempotency_key: string }>;
  return rows.map((r) => r.idempotency_key);
}

export function getOrderByIdempotencyKeys(keys: string[]): OrderRecord | null {
  const cleanKeys = keys.map((k) => String(k || '').trim()).filter(Boolean);
  if (cleanKeys.length === 0) return null;
  const placeholders = cleanKeys.map(() => '?').join(', ');
  const r = db
    .prepare(
      `SELECT * FROM orders WHERE idempotency_key IN (${placeholders}) ORDER BY created_at_utc DESC LIMIT 1`,
    )
    .get(...cleanKeys) as
    | {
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
        lifecycle_state?: string | null;
        mode: string;
        strategy_name: string;
        risk_decision: string;
        created_at_utc: string;
      }
    | undefined;
  if (!r) return null;
  return {
    id: r.id,
    idempotencyKey: r.idempotency_key,
    symbol: r.symbol,
    exchange: r.exchange,
    marketType: r.market_type as OrderRecord['marketType'],
    side: r.side as OrderRecord['side'],
    orderType: r.order_type as OrderRecord['orderType'],
    quantity: r.quantity,
    price: r.price,
    stopLoss: r.stop_loss,
    takeProfit: r.take_profit,
    leverage: r.leverage,
    feesUsd: r.fees_usd,
    slippageUsd: r.slippage_usd,
    status: r.status as OrderRecord['status'],
    lifecycleState: r.lifecycle_state ?? undefined,
    mode: r.mode as OrderRecord['mode'],
    strategyName: r.strategy_name,
    riskDecision: r.risk_decision as OrderRecord['riskDecision'],
    createdAtUtc: r.created_at_utc,
  };
}

export function releaseRejectedIdempotencyKey(key: string): void {
  const clean = String(key || '').trim();
  if (!clean) return;
  const rows = db
    .prepare("SELECT id FROM orders WHERE idempotency_key = ? AND status = 'REJECTED'")
    .all(clean) as Array<{ id: string }>;
  for (const row of rows) {
    db.prepare('UPDATE orders SET idempotency_key = ? WHERE id = ?').run(
      `${clean}::REJ-${row.id.slice(-6)}`,
      row.id,
    );
  }
}

export function saveSignal(signal: TradingSignal): void {
  db.prepare(
    'INSERT OR REPLACE INTO signals (id, symbol, exchange, payload_json, created_at_utc) VALUES (?, ?, ?, ?, ?)',
  ).run(signal.id, signal.symbol, signal.exchange, JSON.stringify(signal), signal.timestampUtc);
  bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('saveSignal', (q) => upsertSignalInPg(q, signal), { critical: false });
  }
}

export function getSignals(limit = 20): TradingSignal[] {
  const fetchLimit = Math.max(limit * 4, 80);
  const rows = db
    .prepare('SELECT payload_json FROM signals ORDER BY created_at_utc DESC LIMIT ?')
    .all(fetchLimit) as Array<{ payload_json: string }>;
  const parsed = rows
    .map((r) => safeJsonParse<TradingSignal | null>(r.payload_json, null))
    .filter((s): s is TradingSignal => Boolean(s && s.id && s.symbol));
  return dedupeSignalsByPair(parsed).slice(0, limit);
}

export function getAgents(): AgentState[] {
  const rows = db.prepare('SELECT payload_json FROM agent_registry').all() as Array<{
    payload_json: string;
  }>;
  return rows
    .map((r) => safeJsonParse<AgentState | null>(r.payload_json, null))
    .filter((a): a is AgentState => Boolean(a && a.id));
}

export function updateAgent(agent: AgentState): void {
  db.prepare('INSERT OR REPLACE INTO agent_registry (id, payload_json) VALUES (?, ?)').run(
    agent.id,
    JSON.stringify(agent),
  );
  bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('updateAgent', (q) => upsertAgentInPg(q, agent), { critical: false });
  }
}

export function appendAgentLog(entry: Omit<AgentLogEntry, 'id' | 'timestampUtc'>): void {
  const id = `AGL-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ts = new Date().toISOString();
  db.prepare(
    'INSERT INTO agent_logs (id, agent_id, level, message, timestamp_utc) VALUES (?, ?, ?, ?, ?)',
  ).run(id, entry.agentId, entry.level, entry.message, ts);
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(
      'appendAgentLog',
      (q) => appendAgentLogInPg(q, { id, ...entry, timestampUtc: ts }),
      { critical: false },
    );
  }
}

export function getAgentLogs(agentId?: string, limit = 50): AgentLogEntry[] {
  const rows = agentId
    ? (db
        .prepare('SELECT * FROM agent_logs WHERE agent_id = ? ORDER BY timestamp_utc DESC LIMIT ?')
        .all(agentId, limit) as Array<{
        id: string;
        agent_id: string;
        level: string;
        message: string;
        timestamp_utc: string;
      }>)
    : (db
        .prepare('SELECT * FROM agent_logs ORDER BY timestamp_utc DESC LIMIT ?')
        .all(limit) as Array<{
        id: string;
        agent_id: string;
        level: string;
        message: string;
        timestamp_utc: string;
      }>);

  return rows.map((r) => ({
    id: r.id,
    agentId: r.agent_id as AgentLogEntry['agentId'],
    level: r.level as AgentLogEntry['level'],
    message: r.message,
    timestampUtc: r.timestamp_utc,
  }));
}

export function computeAuditRecordHash(entry: {
  prevHash: string;
  id: string;
  category: string;
  severity: string;
  actor: string;
  action: string;
  details: string;
  timestampUtc: string;
}): string {
  const canonical = JSON.stringify([
    entry.prevHash,
    entry.id,
    entry.category,
    entry.severity,
    entry.actor,
    entry.action,
    entry.details,
    entry.timestampUtc,
  ]);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenIds: string[];
  latestHash: string | null;
  genesisHashPresent: boolean;
}

export function verifyAuditLogChainIntegrity(
  targetDb: DatabaseSync = db,
): AuditChainVerificationResult {
  const rows = targetDb
    .prepare(
      'SELECT id, category, severity, actor, action, details, timestamp_utc, prev_hash, record_hash FROM audit_logs ORDER BY rowid ASC',
    )
    .all() as Array<{
    id: string;
    category: string;
    severity: string;
    actor: string;
    action: string;
    details: string;
    timestamp_utc: string;
    prev_hash: string | null;
    record_hash: string | null;
  }>;

  if (rows.length === 0) {
    return {
      valid: true,
      checkedCount: 0,
      brokenIds: [],
      latestHash: null,
      genesisHashPresent: false,
    };
  }

  let expectedPrev = 'GENESIS';
  const brokenIds: string[] = [];
  let latestHash: string | null = null;
  const genesisHashPresent = rows[0].prev_hash === 'GENESIS';

  for (const row of rows) {
    if (!row.prev_hash || !row.record_hash || row.prev_hash !== expectedPrev) {
      brokenIds.push(row.id);
    } else {
      const recomputed = computeAuditRecordHash({
        prevHash: row.prev_hash,
        id: row.id,
        category: row.category,
        severity: row.severity,
        actor: row.actor,
        action: row.action,
        details: row.details,
        timestampUtc: row.timestamp_utc,
      });
      if (recomputed !== row.record_hash) {
        brokenIds.push(row.id);
      }
    }
    latestHash = row.record_hash ?? expectedPrev;
    expectedPrev = row.record_hash ?? `BROKEN:${row.id}`;
  }

  return {
    valid: brokenIds.length === 0,
    checkedCount: rows.length,
    brokenIds,
    latestHash,
    genesisHashPresent,
  };
}

export function appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestampUtc'>): AuditLogEntry {
  const id = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ts = new Date().toISOString();
  const prevRow = db
    .prepare('SELECT record_hash FROM audit_logs ORDER BY rowid DESC LIMIT 1')
    .get() as { record_hash?: string | null } | undefined;
  const prevHash = prevRow?.record_hash ?? 'GENESIS';
  const recordHash = computeAuditRecordHash({
    prevHash,
    id,
    category: entry.category,
    severity: entry.severity,
    actor: entry.actor,
    action: entry.action,
    details: entry.details,
    timestampUtc: ts,
  });

  db.prepare(
    'INSERT INTO audit_logs (id, category, severity, actor, action, details, timestamp_utc, prev_hash, record_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, entry.category, entry.severity, entry.actor, entry.action, entry.details, ts, prevHash, recordHash);

  const sealedEntry: AuditLogEntry = {
    id,
    ...entry,
    timestampUtc: ts,
    prevHash,
    recordHash,
  };
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('appendAuditLog', (q) => appendAuditLogInPg(q, sealedEntry));
  }
  return sealedEntry;
}

export function getAuditLogs(limit = 60): AuditLogEntry[] {
  const rows = db
    .prepare('SELECT * FROM audit_logs ORDER BY rowid DESC LIMIT ?')
    .all(limit) as Array<{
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

  return rows.map((r) => ({
    id: r.id,
    category: r.category as AuditLogEntry['category'],
    severity: r.severity as AuditLogEntry['severity'],
    actor: r.actor,
    action: r.action,
    details: r.details,
    timestampUtc: r.timestamp_utc,
    prevHash: r.prev_hash ?? null,
    recordHash: r.record_hash ?? null,
  }));
}

export function getClosedTradeOutcomes(
  limit = 60,
  currentEpochOnly = true,
): Array<{
  symbol: string;
  pnlUsd: number;
  rMultiple: number;
  closedAtUtc: string;
  strategyName?: string;
}> {
  let minRowId = 0;
  let resetTsUtc = '';
  if (currentEpochOnly) {
    const resetRow = db
      .prepare(
        "SELECT MAX(rowid) as r, MAX(timestamp_utc) as ts FROM audit_logs WHERE action = 'SESSION_RESET'",
      )
      .get() as { r?: number | null; ts?: string | null } | undefined;
    if (resetRow?.r && Number.isFinite(resetRow.r)) {
      minRowId = Number(resetRow.r);
    }
    if (resetRow?.ts) {
      resetTsUtc = String(resetRow.ts);
    }
  }
  const rows = db
    .prepare(
      `SELECT details, timestamp_utc FROM audit_logs
       WHERE rowid > ? AND category = 'ORDER' AND details LIKE '%PnL ròng $%'
       ORDER BY rowid DESC LIMIT ?`,
    )
    .all(minRowId, limit) as Array<{ details: string; timestamp_utc: string }>;

  const closeOrderRows = db
    .prepare(
      `SELECT symbol, strategy_name, created_at_utc FROM orders
       WHERE idempotency_key LIKE 'CLOSE-%' AND created_at_utc >= ?
       ORDER BY created_at_utc DESC LIMIT ?`,
    )
    .all(resetTsUtc, Math.max(limit * 2, 120)) as Array<{
    symbol: string;
    strategy_name: string;
    created_at_utc: string;
  }>;
  const orderStrategyByTsSym = new Map<string, string>();
  for (const ord of closeOrderRows) {
    const cleaned = String(ord.strategy_name || '')
      .replace(/\s*\[(MANUAL_CLOSE|STOP_LOSS|TAKE_PROFIT|TRAILING_PROFIT)\]\s*/gi, '')
      .trim();
    if (cleaned) {
      orderStrategyByTsSym.set(`${ord.symbol.toUpperCase()}|${ord.created_at_utc}`, cleaned);
    }
  }

  const outcomes: Array<{
    symbol: string;
    pnlUsd: number;
    rMultiple: number;
    closedAtUtc: string;
    strategyName?: string;
  }> = [];

  for (const r of rows) {
    const m = r.details.match(
      /Đóng vị thế\s+([A-Z0-9/_-]+)\s+\S+.*?PnL ròng \$(-?\d+(?:\.\d+)?)\s+\(([+-]?\d+(?:\.\d+)?)R\)/,
    );
    if (!m) continue;
    const pnlUsd = Number(m[2]);
    const rMultiple = Number(m[3]);
    const stratMatch = r.details.match(/Chiến lược=(.+?)\.?\s*$/);
    const strategyName =
      stratMatch?.[1]?.trim() ||
      orderStrategyByTsSym.get(`${m[1].toUpperCase()}|${r.timestamp_utc}`) ||
      undefined;
    if (Number.isFinite(pnlUsd)) {
      outcomes.push({
        symbol: m[1],
        pnlUsd,
        rMultiple: Number.isFinite(rMultiple) ? rMultiple : 0,
        closedAtUtc: r.timestamp_utc,
        ...(strategyName ? { strategyName } : {}),
      });
    }
  }
  return outcomes;
}

export function getExchanges(): ExchangeInfo[] {
  const rows = db.prepare('SELECT * FROM exchange_registry').all() as Array<{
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

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    connectionStatus: r.connection_status as ExchangeInfo['connectionStatus'],
    apiStatus: r.api_status as ExchangeInfo['apiStatus'],
    supportedMarkets: safeJsonParse<ExchangeInfo['supportedMarkets']>(r.supported_markets, ['SPOT']),
    wsStatus: r.ws_status as ExchangeInfo['wsStatus'],
    apiLatencyMs: r.api_latency_ms,
    lastSyncUtc: r.last_sync_utc,
    dataHealth: r.data_health as ExchangeInfo['dataHealth'],
    hasApiKeyConfigured: Boolean(r.encrypted_credentials),
    maskedApiKey: r.masked_api_key,
    environment: (r.environment === 'TESTNET' ? 'TESTNET' : 'MAINNET') as ExchangeEnvironment,
    verificationStatus: (r.verification_status ??
      (r.encrypted_credentials
        ? 'VAULT_STORED_UNVERIFIED'
        : 'NOT_CONFIGURED')) as ExchangeVerificationStatus,
    lastVerifiedUtc: r.last_verified_utc ?? null,
    verificationNote: r.verification_note ?? null,
    accountEquitySummaryUsd:
      typeof r.account_equity_summary_usd === 'number' ? r.account_equity_summary_usd : null,
    permissions: safeJsonParse<ExchangeInfo['permissions']>(r.permissions_json, {
      read: false,
      spotTrade: false,
      futuresTrade: false,
      withdrawalBlocked: true,
    }),
    makerFeeBps: r.maker_fee_bps,
    takerFeeBps: r.taker_fee_bps,
  }));
}

export function getExchangeEncryptedCredentials(exchangeId: string): {
  id: string;
  encryptedCredentials: string | null;
  maskedApiKey: string | null;
  environment: ExchangeEnvironment;
  permissions: ExchangeInfo['permissions'];
} | null {
  const row = db
    .prepare(
      'SELECT id, encrypted_credentials, masked_api_key, environment, permissions_json FROM exchange_registry WHERE id = ?',
    )
    .get(exchangeId) as
    | {
        id: string;
        encrypted_credentials: string | null;
        masked_api_key: string | null;
        environment: string | null;
        permissions_json: string;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    encryptedCredentials: row.encrypted_credentials,
    maskedApiKey: row.masked_api_key,
    environment: row.environment === 'TESTNET' ? 'TESTNET' : 'MAINNET',
    permissions: safeJsonParse<ExchangeInfo['permissions']>(row.permissions_json, {
      read: false,
      spotTrade: false,
      futuresTrade: false,
      withdrawalBlocked: true,
    }),
  };
}

export function saveExchangeCredentials(params: {
  exchangeId: string;
  encryptedCredentials: string;
  maskedApiKey: string;
  spotTrade: boolean;
  futuresTrade: boolean;
  environment: ExchangeEnvironment;
  verificationStatus: ExchangeVerificationStatus;
  lastVerifiedUtc: string | null;
  verificationNote: string | null;
  latencyMs?: number;
  accountEquitySummaryUsd?: number | null;
}): void {
  const nowIso = new Date().toISOString();
  const isVerified =
    params.verificationStatus === 'VERIFIED_LIVE' ||
    params.verificationStatus === 'VERIFIED_TESTNET';
  const connectionStatus =
    params.verificationStatus === 'AUTH_FAILED'
      ? 'ERROR'
      : 'CONNECTED';
  const dataHealth = isVerified ? 'HEALTHY' : 'DEGRADED';

  db.prepare(`
    UPDATE exchange_registry
    SET connection_status = ?,
        ws_status = 'CONNECTED',
        data_health = ?,
        api_latency_ms = ?,
        last_sync_utc = ?,
        encrypted_credentials = ?,
        masked_api_key = ?,
        permissions_json = ?,
        environment = ?,
        verification_status = ?,
        last_verified_utc = ?,
        verification_note = ?,
        account_equity_summary_usd = ?
    WHERE id = ?
  `).run(
    connectionStatus,
    dataHealth,
    typeof params.latencyMs === 'number' ? params.latencyMs : 0,
    nowIso,
    params.encryptedCredentials,
    params.maskedApiKey,
    JSON.stringify({
      read: true,
      spotTrade: params.spotTrade,
      futuresTrade: params.futuresTrade,
      withdrawalBlocked: true,
    }),
    params.environment,
    params.verificationStatus,
    params.lastVerifiedUtc,
    params.verificationNote,
    params.accountEquitySummaryUsd ?? null,
    params.exchangeId,
  );
  bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    const row = db.prepare('SELECT * FROM exchange_registry WHERE id = ?').get(params.exchangeId) as Record<string, unknown> | undefined;
    if (row) {
      enqueuePgSync('saveExchangeCredentials', (q) =>
        upsertExchangeRowInPg(q, {
          id: String(row.id),
          name: String(row.name),
          connectionStatus: String(row.connection_status),
          apiStatus: String(row.api_status),
          supportedMarketsJson: String(row.supported_markets),
          wsStatus: String(row.ws_status),
          apiLatencyMs: Number(row.api_latency_ms ?? 0),
          lastSyncUtc: String(row.last_sync_utc),
          dataHealth: String(row.data_health),
          makerFeeBps: Number(row.maker_fee_bps ?? 0),
          takerFeeBps: Number(row.taker_fee_bps ?? 0),
          encryptedCredentials: row.encrypted_credentials ? String(row.encrypted_credentials) : null,
          maskedApiKey: row.masked_api_key ? String(row.masked_api_key) : null,
          permissionsJson: String(row.permissions_json),
          environment: String(row.environment ?? 'MAINNET'),
          verificationStatus: String(row.verification_status ?? 'NOT_CONFIGURED'),
          lastVerifiedUtc: row.last_verified_utc ? String(row.last_verified_utc) : null,
          verificationNote: row.verification_note ? String(row.verification_note) : null,
          accountEquitySummaryUsd: typeof row.account_equity_summary_usd === 'number' ? row.account_equity_summary_usd : null,
        }),
      );
    }
  }
}

export function updateExchangeVerificationStatus(params: {
  exchangeId: string;
  verificationStatus: ExchangeVerificationStatus;
  lastVerifiedUtc: string | null;
  verificationNote: string | null;
  latencyMs?: number;
  accountEquitySummaryUsd?: number | null;
  spotTrade?: boolean;
  futuresTrade?: boolean;
}): void {
  const nowIso = new Date().toISOString();
  const isVerified =
    params.verificationStatus === 'VERIFIED_LIVE' ||
    params.verificationStatus === 'VERIFIED_TESTNET';
  const connectionStatus =
    params.verificationStatus === 'AUTH_FAILED' ? 'ERROR' : 'CONNECTED';
  const dataHealth = isVerified ? 'HEALTHY' : 'DEGRADED';

  const existing = getExchangeEncryptedCredentials(params.exchangeId);
  const nextPerms = existing
    ? {
        read: true,
        spotTrade: params.spotTrade ?? existing.permissions.spotTrade,
        futuresTrade: params.futuresTrade ?? existing.permissions.futuresTrade,
        withdrawalBlocked: true,
      }
    : {
        read: true,
        spotTrade: Boolean(params.spotTrade),
        futuresTrade: Boolean(params.futuresTrade),
        withdrawalBlocked: true,
      };

  db.prepare(`
    UPDATE exchange_registry
    SET connection_status = ?,
        data_health = ?,
        api_latency_ms = CASE WHEN ? > 0 THEN ? ELSE api_latency_ms END,
        last_sync_utc = ?,
        verification_status = ?,
        last_verified_utc = ?,
        verification_note = ?,
        account_equity_summary_usd = ?,
        permissions_json = ?
    WHERE id = ?
  `).run(
    connectionStatus,
    dataHealth,
    params.latencyMs ?? 0,
    params.latencyMs ?? 0,
    nowIso,
    params.verificationStatus,
    params.lastVerifiedUtc,
    params.verificationNote,
    params.accountEquitySummaryUsd ?? null,
    JSON.stringify(nextPerms),
    params.exchangeId,
  );
  bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    const row = db.prepare('SELECT * FROM exchange_registry WHERE id = ?').get(params.exchangeId) as Record<string, unknown> | undefined;
    if (row) {
      enqueuePgSync('updateExchangeVerificationStatus', (q) =>
        upsertExchangeRowInPg(q, {
          id: String(row.id),
          name: String(row.name),
          connectionStatus: String(row.connection_status),
          apiStatus: String(row.api_status),
          supportedMarketsJson: String(row.supported_markets),
          wsStatus: String(row.ws_status),
          apiLatencyMs: Number(row.api_latency_ms ?? 0),
          lastSyncUtc: String(row.last_sync_utc),
          dataHealth: String(row.data_health),
          makerFeeBps: Number(row.maker_fee_bps ?? 0),
          takerFeeBps: Number(row.taker_fee_bps ?? 0),
          encryptedCredentials: row.encrypted_credentials ? String(row.encrypted_credentials) : null,
          maskedApiKey: row.masked_api_key ? String(row.masked_api_key) : null,
          permissionsJson: String(row.permissions_json),
          environment: String(row.environment ?? 'MAINNET'),
          verificationStatus: String(row.verification_status ?? 'NOT_CONFIGURED'),
          lastVerifiedUtc: row.last_verified_utc ? String(row.last_verified_utc) : null,
          verificationNote: row.verification_note ? String(row.verification_note) : null,
          accountEquitySummaryUsd: typeof row.account_equity_summary_usd === 'number' ? row.account_equity_summary_usd : null,
        }),
      );
    }
  }
}

const PUBLIC_FEED_EXCHANGES = new Set(['binance', 'bybit', 'okx', 'kraken', 'coinbase']);

export function disconnectExchange(exchangeId: string): void {
  const nowIso = new Date().toISOString();
  const isPublicFeed = PUBLIC_FEED_EXCHANGES.has(exchangeId.toLowerCase());
  db.prepare(`
    UPDATE exchange_registry
    SET connection_status = ?,
        ws_status = 'OFFLINE',
        data_health = 'UNKNOWN',
        api_latency_ms = 0,
        encrypted_credentials = NULL,
        masked_api_key = NULL,
        environment = 'MAINNET',
        verification_status = 'NOT_CONFIGURED',
        last_verified_utc = NULL,
        verification_note = NULL,
        account_equity_summary_usd = NULL,
        last_sync_utc = ?,
        permissions_json = ?
    WHERE id = ?
  `).run(
    isPublicFeed ? 'PUBLIC_ONLY' : 'DISCONNECTED',
    nowIso,
    JSON.stringify({
      read: isPublicFeed,
      spotTrade: false,
      futuresTrade: false,
      withdrawalBlocked: true,
    }),
    exchangeId,
  );
  bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    const row = db.prepare('SELECT * FROM exchange_registry WHERE id = ?').get(exchangeId) as Record<string, unknown> | undefined;
    if (row) {
      enqueuePgSync('disconnectExchange', (q) =>
        upsertExchangeRowInPg(q, {
          id: String(row.id),
          name: String(row.name),
          connectionStatus: String(row.connection_status),
          apiStatus: String(row.api_status),
          supportedMarketsJson: String(row.supported_markets),
          wsStatus: String(row.ws_status),
          apiLatencyMs: Number(row.api_latency_ms ?? 0),
          lastSyncUtc: String(row.last_sync_utc),
          dataHealth: String(row.data_health),
          makerFeeBps: Number(row.maker_fee_bps ?? 0),
          takerFeeBps: Number(row.taker_fee_bps ?? 0),
          encryptedCredentials: null,
          maskedApiKey: null,
          permissionsJson: String(row.permissions_json),
          environment: 'MAINNET',
          verificationStatus: 'NOT_CONFIGURED',
          lastVerifiedUtc: null,
          verificationNote: null,
          accountEquitySummaryUsd: null,
        }),
      );
    }
  }
}

export function recordPnlSnapshot(point: PnlHistoryPoint): void {
  db.prepare(`
    INSERT INTO pnl_snapshots (
      timestamp_ms, timestamp_utc, realized_pnl_usd, unrealized_pnl_usd,
      net_pnl_usd, total_equity_usd, open_positions_count, event_tag
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    point.timestampMs,
    point.timestampUtc,
    point.realizedPnlUsd,
    point.unrealizedPnlUsd,
    point.netPnlUsd,
    point.totalEquityUsd,
    point.openPositionsCount,
    point.eventTag ?? null,
  );

  // Retain at most 720 recent points in SQLite using indexed cutoff lookup
  const cutoff = db
    .prepare('SELECT id, timestamp_ms FROM pnl_snapshots ORDER BY timestamp_ms DESC, id DESC LIMIT 1 OFFSET 719')
    .get() as { id: number; timestamp_ms: number } | undefined;
  if (cutoff) {
    db.prepare(
      'DELETE FROM pnl_snapshots WHERE timestamp_ms < ? OR (timestamp_ms = ? AND id < ?)',
    ).run(cutoff.timestamp_ms, cutoff.timestamp_ms, cutoff.id);
  }
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('recordPnlSnapshot', (q) => insertPnlSnapshotInPg(q, point), {
      critical: false,
    });
  }
}

export function getLatestPnlSnapshot(): PnlHistoryPoint | null {
  const row = db
    .prepare('SELECT * FROM pnl_snapshots ORDER BY timestamp_ms DESC LIMIT 1')
    .get() as
    | {
        timestamp_ms: number;
        timestamp_utc: string;
        realized_pnl_usd: number;
        unrealized_pnl_usd: number;
        net_pnl_usd: number;
        total_equity_usd: number;
        open_positions_count: number;
        event_tag: string | null;
      }
    | undefined;

  if (!row) return null;
  return {
    timestampMs: row.timestamp_ms,
    timestampUtc: row.timestamp_utc,
    realizedPnlUsd: row.realized_pnl_usd,
    unrealizedPnlUsd: row.unrealized_pnl_usd,
    netPnlUsd: row.net_pnl_usd,
    totalEquityUsd: row.total_equity_usd,
    openPositionsCount: row.open_positions_count,
    eventTag: row.event_tag ?? undefined,
  };
}

export function getPnlHistory(limit = 360): PnlHistoryPoint[] {
  const rows = db
    .prepare('SELECT * FROM pnl_snapshots ORDER BY timestamp_ms DESC LIMIT ?')
    .all(limit) as Array<{
    timestamp_ms: number;
    timestamp_utc: string;
    realized_pnl_usd: number;
    unrealized_pnl_usd: number;
    net_pnl_usd: number;
    total_equity_usd: number;
    open_positions_count: number;
    event_tag: string | null;
  }>;

  return rows.reverse().map((r) => ({
    timestampMs: r.timestamp_ms,
    timestampUtc: r.timestamp_utc,
    realizedPnlUsd: r.realized_pnl_usd,
    unrealizedPnlUsd: r.unrealized_pnl_usd,
    netPnlUsd: r.net_pnl_usd,
    totalEquityUsd: r.total_equity_usd,
    openPositionsCount: r.open_positions_count,
    eventTag: r.event_tag ?? undefined,
  }));
}

export function getAutoExecutionConfig(): AutoExecutionConfig {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get('auto_exec_config') as
    | { value: string }
    | undefined;
  return row
    ? clampAutoExecutionConfig(
        safeJsonParse<Partial<AutoExecutionConfig>>(row.value, {}),
        DEFAULT_AUTO_EXECUTION_CONFIG,
      )
    : DEFAULT_AUTO_EXECUTION_CONFIG;
}

export function saveAutoExecutionConfig(cfg: AutoExecutionConfig): void {
  const nowIso = new Date().toISOString();
  const serialized = JSON.stringify(cfg);
  db.prepare('INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES (?, ?, ?)').run(
    'auto_exec_config',
    serialized,
    nowIso,
  );
  const rev = bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('saveAutoExecutionConfig', async (q) => {
      await upsertAppStateInPg(q, 'auto_exec_config', serialized, nowIso);
      await upsertAppStateInPg(q, 'state_revision', String(rev), nowIso);
    });
  }
}

export function upsertAutoProposal(proposal: AutoExecutionProposal): void {
  db.prepare(`
    INSERT OR REPLACE INTO auto_proposals (
      id, symbol, status, created_at_utc, expires_at_utc, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    proposal.id,
    proposal.symbol,
    proposal.status,
    proposal.createdAtUtc,
    proposal.expiresAtUtc,
    JSON.stringify(proposal),
  );
  bumpStateRevision();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('upsertAutoProposal', (q) => upsertAutoProposalInPg(q, proposal));
  }
}

export function getAutoProposals(statusFilter?: AutoProposalStatus, limit = 25): AutoExecutionProposal[] {
  const rows = statusFilter
    ? (db
        .prepare('SELECT payload_json FROM auto_proposals WHERE status = ? ORDER BY created_at_utc DESC LIMIT ?')
        .all(statusFilter, limit) as Array<{ payload_json: string }>)
    : (db
        .prepare('SELECT payload_json FROM auto_proposals ORDER BY created_at_utc DESC LIMIT ?')
        .all(limit) as Array<{ payload_json: string }>);

  return rows
    .map((r) => safeJsonParse<AutoExecutionProposal | null>(r.payload_json, null))
    .filter((p): p is AutoExecutionProposal => Boolean(p && p.id));
}

export function expireStaleAutoProposals(nowIso: string): void {
  const pending = getAutoProposals('PENDING', 50);
  for (const prop of pending) {
    if (prop.expiresAtUtc <= nowIso) {
      upsertAutoProposal({ ...prop, status: 'EXPIRED' });
    }
  }
}

// --- UTC Period Baselines, Enterprise Migrations, Order Events, Auto Jobs & Governance ---

export function getUtcDateKey(ms = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function getIsoWeekKey(ms = Date.now()): string {
  const d = new Date(ms);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function applyPortfolioPeriodBaselines(
  portfolio: PortfolioSummary,
  nowMs = Date.now(),
): PortfolioSummary {
  const todayUtc = getUtcDateKey(nowMs);
  const weekUtc = getIsoWeekKey(nowMs);
  const currentEq = portfolio.totalEquityUsd > 0 ? portfolio.totalEquityUsd : portfolio.initialEquityUsd;

  const dailyBaselineDateUtc = portfolio.dailyBaselineDateUtc ?? todayUtc;
  const dailyBaselineEquityUsd =
    dailyBaselineDateUtc === todayUtc &&
    typeof portfolio.dailyBaselineEquityUsd === 'number' &&
    portfolio.dailyBaselineEquityUsd > 0
      ? portfolio.dailyBaselineEquityUsd
      : currentEq;

  const weeklyBaselineIsoWeek = portfolio.weeklyBaselineIsoWeek ?? weekUtc;
  const weeklyBaselineEquityUsd =
    weeklyBaselineIsoWeek === weekUtc &&
    typeof portfolio.weeklyBaselineEquityUsd === 'number' &&
    portfolio.weeklyBaselineEquityUsd > 0
      ? portfolio.weeklyBaselineEquityUsd
      : currentEq;

  const dailyPnlPct =
    dailyBaselineEquityUsd > 0
      ? Number((((currentEq - dailyBaselineEquityUsd) / dailyBaselineEquityUsd) * 100).toFixed(2))
      : 0;
  const weeklyPnlPct =
    weeklyBaselineEquityUsd > 0
      ? Number((((currentEq - weeklyBaselineEquityUsd) / weeklyBaselineEquityUsd) * 100).toFixed(2))
      : 0;

  return {
    ...portfolio,
    dailyBaselineDateUtc: todayUtc,
    dailyBaselineEquityUsd,
    weeklyBaselineIsoWeek: weekUtc,
    weeklyBaselineEquityUsd,
    dailyPnlPct,
    weeklyPnlPct,
  };
}

function createPreMigrationBackupIfNeeded(versionTarget: number): void {
  if (!fs.existsSync(DB_PATH)) return;
  try {
    checkpointDatabase('TRUNCATE');
    const backupPath = `${DB_PATH}.bak.v${versionTarget}.${Date.now()}`;
    fs.copyFileSync(DB_PATH, backupPath);
    pruneOldDbSidecars(DB_PATH, `.bak.v${versionTarget}.`, 2);
  } catch (err) {
    console.warn(
      '[DB] Pre-migration backup skipped:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

const SQLITE_V2_FALLBACK_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at_utc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS order_state_events (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor TEXT NOT NULL,
  metadata_json TEXT,
  timestamp_utc TEXT NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_order_state_events_order_id ON order_state_events (order_id, timestamp_utc);
CREATE TABLE IF NOT EXISTS auto_execution_state (
  key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auto_jobs (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL,
  lock_owner TEXT,
  locked_until_ms INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  dead_letter_reason TEXT,
  payload_json TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auto_jobs_status ON auto_jobs (status, locked_until_ms);
CREATE TABLE IF NOT EXISTS emergency_stop_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active INTEGER NOT NULL DEFAULT 0,
  locked_at_utc TEXT,
  reason TEXT,
  triggered_by TEXT,
  unlocked_at_utc TEXT,
  unlocked_by TEXT
);
CREATE TABLE IF NOT EXISTS auth_credentials (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  role TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at_utc TEXT NOT NULL
);
`;

function runEnterpriseSqliteMigrations(nowIso: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at_utc TEXT NOT NULL
    );
  `);

  const appliedV1 = db.prepare('SELECT version FROM schema_migrations WHERE version = 1').get() as
    | { version: number }
    | undefined;
  if (!appliedV1) {
    createPreMigrationBackupIfNeeded(1);
    const migPath = path.resolve(process.cwd(), 'server/migrations/sqlite/001_v2_enterprise_schema.sql');
    const sql = fs.existsSync(migPath) ? fs.readFileSync(migPath, 'utf8') : SQLITE_V2_FALLBACK_SQL;
    runInTransaction(() => {
      db.exec(sql);
      db.prepare('INSERT OR REPLACE INTO schema_migrations (version, name, applied_at_utc) VALUES (?, ?, ?)').run(
        1,
        '001_v2_enterprise_schema',
        nowIso,
      );
    });
  }

  const appliedV2 = db.prepare('SELECT version FROM schema_migrations WHERE version = 2').get() as
    | { version: number }
    | undefined;
  if (!appliedV2) {
    runInTransaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS auth_sessions (
          token_hash TEXT PRIMARY KEY,
          actor TEXT NOT NULL,
          role TEXT NOT NULL,
          expires_at_ms INTEGER NOT NULL,
          created_at_utc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_auth_sessions_exp ON auth_sessions (expires_at_ms);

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

        CREATE TRIGGER IF NOT EXISTS trg_order_state_events_immutable_update
        BEFORE UPDATE ON order_state_events
        BEGIN
          SELECT RAISE(ABORT, 'order_state_events is strictly append-only (UPDATE forbidden)');
        END;
      `);
      db.prepare('INSERT OR REPLACE INTO schema_migrations (version, name, applied_at_utc) VALUES (?, ?, ?)').run(
        2,
        '002_auth_sessions_and_audit_immutability',
        nowIso,
      );
    });
  }

  const appliedV3 = db.prepare('SELECT version FROM schema_migrations WHERE version = 3').get() as
    | { version: number }
    | undefined;
  if (!appliedV3) {
    runInTransaction(() => {
      const auditCols = db.prepare('PRAGMA table_info(audit_logs)').all() as Array<{ name: string }>;
      if (!auditCols.some((c) => c.name === 'prev_hash')) {
        db.exec('ALTER TABLE audit_logs ADD COLUMN prev_hash TEXT;');
      }
      if (!auditCols.some((c) => c.name === 'record_hash')) {
        db.exec('ALTER TABLE audit_logs ADD COLUMN record_hash TEXT;');
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_audit_logs_hash ON audit_logs (record_hash);');

      const existingAuditRows = db
        .prepare(
          'SELECT id, category, severity, actor, action, details, timestamp_utc, prev_hash, record_hash FROM audit_logs ORDER BY rowid ASC',
        )
        .all() as Array<{
        id: string;
        category: string;
        severity: string;
        actor: string;
        action: string;
        details: string;
        timestamp_utc: string;
        prev_hash: string | null;
        record_hash: string | null;
      }>;

      const needsSeal = existingAuditRows.some((r) => !r.prev_hash || !r.record_hash);
      if (needsSeal) {
        db.exec('DROP TRIGGER IF EXISTS trg_audit_logs_immutable_update;');
        const sealStmt = db.prepare(
          'UPDATE audit_logs SET prev_hash = ?, record_hash = ? WHERE id = ?',
        );
        let prevHash = 'GENESIS';
        for (const r of existingAuditRows) {
          const nextHash =
            r.prev_hash === prevHash && r.record_hash
              ? r.record_hash
              : computeAuditRecordHash({
                  prevHash,
                  id: r.id,
                  category: r.category,
                  severity: r.severity,
                  actor: r.actor,
                  action: r.action,
                  details: r.details,
                  timestampUtc: r.timestamp_utc,
                });
          if (r.prev_hash !== prevHash || r.record_hash !== nextHash) {
            sealStmt.run(prevHash, nextHash, r.id);
          }
          prevHash = nextHash;
        }
        db.exec(`
          CREATE TRIGGER IF NOT EXISTS trg_audit_logs_immutable_update
          BEFORE UPDATE ON audit_logs
          BEGIN
            SELECT RAISE(ABORT, 'audit_logs is strictly append-only (UPDATE forbidden)');
          END;
        `);
      }

      db.prepare('INSERT OR REPLACE INTO schema_migrations (version, name, applied_at_utc) VALUES (?, ?, ?)').run(
        3,
        '003_audit_hash_chain',
        nowIso,
      );
    });
  }

  const appliedV4 = db.prepare('SELECT version FROM schema_migrations WHERE version = 4').get() as
    | { version: number }
    | undefined;
  if (!appliedV4) {
    runInTransaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_settings (
          id TEXT PRIMARY KEY,
          actor TEXT NOT NULL,
          preferences_json TEXT NOT NULL,
          updated_at_utc TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_tasks (
          id TEXT PRIMARY KEY,
          task_type TEXT NOT NULL,
          symbol TEXT NOT NULL DEFAULT 'ALL',
          exchange TEXT NOT NULL DEFAULT 'ALL',
          market_type TEXT NOT NULL DEFAULT 'PERPETUAL',
          interval TEXT NOT NULL DEFAULT '1h',
          schedule_cron TEXT NOT NULL,
          interval_sec INTEGER NOT NULL DEFAULT 300,
          enabled INTEGER NOT NULL DEFAULT 1,
          priority INTEGER NOT NULL DEFAULT 5,
          payload_json TEXT NOT NULL DEFAULT '{}',
          next_run_at_utc TEXT NOT NULL,
          last_run_at_utc TEXT,
          last_status TEXT NOT NULL DEFAULT 'IDLE',
          updated_at_utc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_tasks_due ON ai_tasks (enabled, next_run_at_utc);

        CREATE TABLE IF NOT EXISTS ai_task_queue (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          task_type TEXT NOT NULL,
          idempotency_key TEXT UNIQUE NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING',
          priority INTEGER NOT NULL DEFAULT 5,
          payload_json TEXT NOT NULL DEFAULT '{}',
          retry_count INTEGER NOT NULL DEFAULT 0,
          max_retries INTEGER NOT NULL DEFAULT 3,
          next_retry_at_utc TEXT NOT NULL,
          locked_by TEXT,
          lock_expires_at_utc TEXT,
          created_at_utc TEXT NOT NULL,
          started_at_utc TEXT,
          completed_at_utc TEXT,
          last_error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_ai_queue_status ON ai_task_queue (status, priority, next_retry_at_utc);

        CREATE TABLE IF NOT EXISTS ai_results (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          queue_id TEXT,
          task_type TEXT NOT NULL,
          symbol TEXT NOT NULL,
          verdict TEXT NOT NULL,
          confidence_score REAL,
          summary_text TEXT NOT NULL,
          payload_json TEXT NOT NULL DEFAULT '{}',
          expires_at_utc TEXT NOT NULL,
          created_at_utc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_results_created ON ai_results (created_at_utc DESC);
        CREATE INDEX IF NOT EXISTS idx_ai_results_exp ON ai_results (expires_at_utc);

        CREATE TABLE IF NOT EXISTS system_events (
          id TEXT PRIMARY KEY,
          event_type TEXT NOT NULL,
          severity TEXT NOT NULL,
          source TEXT NOT NULL,
          title TEXT NOT NULL,
          details TEXT NOT NULL,
          payload_json TEXT NOT NULL DEFAULT '{}',
          dedupe_key TEXT,
          created_at_utc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_system_events_created ON system_events (created_at_utc DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_system_events_dedupe ON system_events (dedupe_key) WHERE dedupe_key IS NOT NULL;

        CREATE TABLE IF NOT EXISTS execution_logs (
          id TEXT PRIMARY KEY,
          task_id TEXT,
          queue_id TEXT,
          runner_id TEXT NOT NULL,
          status TEXT NOT NULL,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          api_calls_used INTEGER NOT NULL DEFAULT 0,
          message TEXT NOT NULL,
          created_at_utc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_execution_logs_created ON execution_logs (created_at_utc DESC);

        CREATE TABLE IF NOT EXISTS usage_metrics (
          metric_date TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'global',
          ai_calls_count INTEGER NOT NULL DEFAULT 0,
          exchange_probes_count INTEGER NOT NULL DEFAULT 0,
          push_sent_count INTEGER NOT NULL DEFAULT 0,
          db_writes_count INTEGER NOT NULL DEFAULT 0,
          estimated_units REAL NOT NULL DEFAULT 0,
          updated_at_utc TEXT NOT NULL,
          PRIMARY KEY (metric_date, scope)
        );

        CREATE TABLE IF NOT EXISTS web_push_subscriptions (
          id TEXT PRIMARY KEY,
          endpoint TEXT UNIQUE NOT NULL,
          p256dh TEXT NOT NULL,
          auth_secret TEXT NOT NULL,
          user_agent TEXT NOT NULL DEFAULT '',
          platform TEXT NOT NULL DEFAULT 'web',
          actor TEXT NOT NULL DEFAULT 'OPERATOR',
          enabled INTEGER NOT NULL DEFAULT 1,
          failure_count INTEGER NOT NULL DEFAULT 0,
          last_delivered_at_utc TEXT,
          created_at_utc TEXT NOT NULL,
          updated_at_utc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_push_subs_enabled ON web_push_subscriptions (enabled, updated_at_utc DESC);
      `);

      db.prepare('INSERT OR REPLACE INTO schema_migrations (version, name, applied_at_utc) VALUES (?, ?, ?)').run(
        4,
        '004_always_on_cloud_engine',
        nowIso,
      );
    });
  }

  db.prepare(
    'INSERT OR IGNORE INTO emergency_stop_state (id, active, locked_at_utc, reason, triggered_by) VALUES (1, ?, ?, ?, ?)',
  ).run(0, null, null, null);
}

export function appendOrderStateEvent(event: OrderStateEvent): void {
  db.prepare(`
    INSERT INTO order_state_events (
      id, order_id, from_state, to_state, reason, actor, metadata_json, timestamp_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    event.id,
    event.orderId,
    event.fromState,
    event.toState,
    event.reason,
    event.actor,
    event.metadataJson ?? null,
    event.timestampUtc,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('appendOrderStateEvent', (q) => appendOrderStateEventInPg(q, event));
  }
}

export function getOrderStateEvents(orderId: string): OrderStateEvent[] {
  const rows = db
    .prepare('SELECT * FROM order_state_events WHERE order_id = ? ORDER BY timestamp_utc ASC')
    .all(orderId) as Array<{
    id: string;
    order_id: string;
    from_state: string | null;
    to_state: string;
    reason: string;
    actor: string;
    metadata_json: string | null;
    timestamp_utc: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    orderId: r.order_id,
    fromState: (r.from_state as OrderStateEvent['fromState']) ?? null,
    toState: r.to_state as OrderStateEvent['toState'],
    reason: r.reason,
    actor: r.actor,
    metadataJson: r.metadata_json ?? undefined,
    timestampUtc: r.timestamp_utc,
  }));
}

export interface PersistedAutoRuntimeState {
  lastCycleAtUtc: string | null;
  lastScanDurationMs: number | null;
  lastSummary: string;
  autoTradesTotalCount: number;
  hourlyTradeTimestamps: number[];
  symbolCooldowns: Record<string, number>;
}

const DEFAULT_PERSISTED_AUTO_RUNTIME: PersistedAutoRuntimeState = {
  lastCycleAtUtc: null,
  lastScanDurationMs: null,
  lastSummary: 'Hệ thống PAPER Simulator sẵn sàng — bật Auto-Execution khi cần tự động hóa.',
  autoTradesTotalCount: 0,
  hourlyTradeTimestamps: [],
  symbolCooldowns: {},
};

export function getAutoExecutionRuntimeState(): PersistedAutoRuntimeState {
  try {
    const row = db
      .prepare('SELECT payload_json FROM auto_execution_state WHERE key = ?')
      .get('runtime') as { payload_json: string } | undefined;
    if (!row) return { ...DEFAULT_PERSISTED_AUTO_RUNTIME, hourlyTradeTimestamps: [], symbolCooldowns: {} };
    const parsed = safeJsonParse<Partial<PersistedAutoRuntimeState>>(row.payload_json, {});
    return {
      ...DEFAULT_PERSISTED_AUTO_RUNTIME,
      ...parsed,
      hourlyTradeTimestamps: Array.isArray(parsed.hourlyTradeTimestamps) ? parsed.hourlyTradeTimestamps : [],
      symbolCooldowns:
        parsed.symbolCooldowns && typeof parsed.symbolCooldowns === 'object' ? parsed.symbolCooldowns : {},
    };
  } catch {
    return { ...DEFAULT_PERSISTED_AUTO_RUNTIME, hourlyTradeTimestamps: [], symbolCooldowns: {} };
  }
}

export function saveAutoExecutionRuntimeState(state: PersistedAutoRuntimeState): void {
  const nowIso = new Date().toISOString();
  const serialized = JSON.stringify(state);
  db.prepare('INSERT OR REPLACE INTO auto_execution_state (key, payload_json, updated_at_utc) VALUES (?, ?, ?)').run(
    'runtime',
    serialized,
    nowIso,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(
      'saveAutoExecutionRuntimeState',
      (q) => upsertAutoExecutionStateInPg(q, 'runtime', serialized, nowIso),
      { critical: false },
    );
  }
}

export function acquireAutoJobLock(params: {
  idempotencyKey: string;
  lockOwner: string;
  leaseMs?: number;
  maxAttempts?: number;
  payload?: unknown;
}): { acquired: boolean; jobId: string; status: string } {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const leaseUntilMs = nowMs + (params.leaseMs ?? 25_000);
  const jobId = `JOB-${nowMs}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  return runInTransaction(() => {
    const existing = db
      .prepare('SELECT * FROM auto_jobs WHERE idempotency_key = ?')
      .get(params.idempotencyKey) as
      | { id: string; status: string; locked_until_ms: number | null; attempts: number; max_attempts: number }
      | undefined;

    if (!existing) {
      db.prepare(`
        INSERT INTO auto_jobs (
          id, idempotency_key, status, lock_owner, locked_until_ms, attempts, max_attempts, payload_json, created_at_utc, updated_at_utc
        ) VALUES (?, ?, 'RUNNING', ?, ?, 1, ?, ?, ?, ?)
      `).run(
        jobId,
        params.idempotencyKey,
        params.lockOwner,
        leaseUntilMs,
        params.maxAttempts ?? 3,
        params.payload ? JSON.stringify(params.payload) : null,
        nowIso,
        nowIso,
      );
      return { acquired: true, jobId, status: 'RUNNING' };
    }

    if (existing.status === 'COMPLETED' || existing.status === 'DEAD_LETTER') {
      return { acquired: false, jobId: existing.id, status: existing.status };
    }
    if (existing.status === 'RUNNING' && (existing.locked_until_ms ?? 0) > nowMs) {
      return { acquired: false, jobId: existing.id, status: existing.status };
    }
    if (existing.attempts >= existing.max_attempts) {
      db.prepare(
        "UPDATE auto_jobs SET status = 'DEAD_LETTER', dead_letter_reason = ?, updated_at_utc = ? WHERE id = ?",
      ).run('Max retry attempts exceeded', nowIso, existing.id);
      return { acquired: false, jobId: existing.id, status: 'DEAD_LETTER' };
    }

    db.prepare(`
      UPDATE auto_jobs
      SET status = 'RUNNING', lock_owner = ?, locked_until_ms = ?, attempts = attempts + 1, updated_at_utc = ?
      WHERE id = ?
    `).run(params.lockOwner, leaseUntilMs, nowIso, existing.id);
    return { acquired: true, jobId: existing.id, status: 'RUNNING' };
  });
}

export function completeAutoJob(jobId: string): void {
  db.prepare("UPDATE auto_jobs SET status = 'COMPLETED', locked_until_ms = NULL, updated_at_utc = ? WHERE id = ?").run(
    new Date().toISOString(),
    jobId,
  );
}

export function failAutoJob(jobId: string, reason: string): void {
  const nowIso = new Date().toISOString();
  const row = db.prepare('SELECT attempts, max_attempts FROM auto_jobs WHERE id = ?').get(jobId) as
    | { attempts: number; max_attempts: number }
    | undefined;
  const dead = Boolean(row && row.attempts >= row.max_attempts);
  db.prepare(`
    UPDATE auto_jobs
    SET status = ?, locked_until_ms = NULL, dead_letter_reason = ?, updated_at_utc = ?
    WHERE id = ?
  `).run(dead ? 'DEAD_LETTER' : 'RETRY_WAIT', reason.slice(0, 300), nowIso, jobId);
}

export interface EmergencyStopRecord {
  active: boolean;
  lockedAtUtc: string | null;
  reason: string | null;
  triggeredBy: string | null;
  unlockedAtUtc: string | null;
  unlockedBy: string | null;
}

export function getEmergencyStopState(): EmergencyStopRecord {
  try {
    const row = db.prepare('SELECT * FROM emergency_stop_state WHERE id = 1').get() as
      | {
          active: number;
          locked_at_utc: string | null;
          reason: string | null;
          triggered_by: string | null;
          unlocked_at_utc: string | null;
          unlocked_by: string | null;
        }
      | undefined;
    if (!row) {
      return {
        active: getTradingMode() === 'EMERGENCY_STOP',
        lockedAtUtc: null,
        reason: null,
        triggeredBy: null,
        unlockedAtUtc: null,
        unlockedBy: null,
      };
    }
    return {
      active: row.active === 1 || getTradingMode() === 'EMERGENCY_STOP',
      lockedAtUtc: row.locked_at_utc,
      reason: row.reason,
      triggeredBy: row.triggered_by,
      unlockedAtUtc: row.unlocked_at_utc,
      unlockedBy: row.unlocked_by,
    };
  } catch {
    return {
      active: getTradingMode() === 'EMERGENCY_STOP',
      lockedAtUtc: null,
      reason: null,
      triggeredBy: null,
      unlockedAtUtc: null,
      unlockedBy: null,
    };
  }
}

export function activateEmergencyStopState(reason: string, triggeredBy: string): EmergencyStopRecord {
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT OR REPLACE INTO emergency_stop_state (
      id, active, locked_at_utc, reason, triggered_by, unlocked_at_utc, unlocked_by
    ) VALUES (1, 1, ?, ?, ?, NULL, NULL)
  `).run(nowIso, reason.slice(0, 300), triggeredBy);
  setTradingMode('EMERGENCY_STOP');
  const nextState = getEmergencyStopState();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('activateEmergencyStopState', (q) => upsertEmergencyStopInPg(q, nextState));
  }
  return nextState;
}

export function unlockEmergencyStopState(unlockReason: string, unlockedBy: string): EmergencyStopRecord {
  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE emergency_stop_state
    SET active = 0, unlocked_at_utc = ?, unlocked_by = ?, reason = COALESCE(reason, ?)
    WHERE id = 1
  `).run(nowIso, unlockedBy, unlockReason.slice(0, 300));
  const nextState = getEmergencyStopState();
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('unlockEmergencyStopState', (q) => upsertEmergencyStopInPg(q, nextState));
  }
  return nextState;
}

export function hasClaimedAuthCredential(): boolean {
  try {
    const row = db.prepare('SELECT COUNT(*) as c FROM auth_credentials').get() as { c: number };
    return row.c > 0;
  } catch {
    return false;
  }
}

export function saveAuthCredential(params: {
  id: string;
  actor: string;
  role: string;
  passwordHash: string;
}): void {
  const createdAtUtc = new Date().toISOString();
  db.prepare(`
    INSERT OR REPLACE INTO auth_credentials (id, actor, role, password_hash, created_at_utc)
    VALUES (?, ?, ?, ?, ?)
  `).run(params.id, params.actor, params.role, params.passwordHash, createdAtUtc);
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('saveAuthCredential', (q) =>
      upsertAuthCredentialInPg(q, { ...params, createdAtUtc }),
    );
  }
}

export function listAuthCredentials(): Array<{
  id: string;
  actor: string;
  role: string;
  passwordHash: string;
  createdAtUtc: string;
}> {
  const rows = db.prepare('SELECT * FROM auth_credentials ORDER BY created_at_utc ASC').all() as Array<{
    id: string;
    actor: string;
    role: string;
    password_hash: string;
    created_at_utc: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    actor: r.actor,
    role: r.role,
    passwordHash: r.password_hash,
    createdAtUtc: r.created_at_utc,
  }));
}

export function updateAuthCredentialPasswordHash(id: string, passwordHash: string): boolean {
  const row = db
    .prepare('SELECT id, actor, role, created_at_utc FROM auth_credentials WHERE id = ?')
    .get(id) as
    | { id: string; actor: string; role: string; created_at_utc: string }
    | undefined;
  if (!row) return false;
  db.prepare('UPDATE auth_credentials SET password_hash = ? WHERE id = ?').run(passwordHash, id);
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('updateAuthCredentialPasswordHash', (q) =>
      upsertAuthCredentialInPg(q, {
        id: row.id,
        actor: row.actor,
        role: row.role,
        passwordHash,
        createdAtUtc: row.created_at_utc,
      }),
    );
  }
  return true;
}

export function saveAuthSessionRecord(params: {
  tokenHash: string;
  actor: string;
  role: string;
  expiresAtMs: number;
}): void {
  const nowMs = Date.now();
  const createdAtUtc = new Date(nowMs).toISOString();
  db.prepare('DELETE FROM auth_sessions WHERE expires_at_ms <= ?').run(nowMs);
  db.prepare(`
    INSERT OR REPLACE INTO auth_sessions (token_hash, actor, role, expires_at_ms, created_at_utc)
    VALUES (?, ?, ?, ?, ?)
  `).run(params.tokenHash, params.actor, params.role, params.expiresAtMs, createdAtUtc);
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('saveAuthSessionRecord', (q) =>
      upsertAuthSessionInPg(q, { ...params, createdAtUtc }),
    );
  }
}

export function getAuthSessionRecord(tokenHash: string): {
  tokenHash: string;
  actor: string;
  role: string;
  expiresAtMs: number;
} | null {
  try {
    const row = db
      .prepare('SELECT token_hash, actor, role, expires_at_ms FROM auth_sessions WHERE token_hash = ?')
      .get(tokenHash) as
      | { token_hash: string; actor: string; role: string; expires_at_ms: number }
      | undefined;
    if (!row) return null;
    if (row.expires_at_ms <= Date.now()) {
      db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    return {
      tokenHash: row.token_hash,
      actor: row.actor,
      role: row.role,
      expiresAtMs: row.expires_at_ms,
    };
  } catch {
    return null;
  }
}

export function getActiveAuthSessionCount(nowMs: number = Date.now()): number {
  try {
    const row = db
      .prepare('SELECT COUNT(*) as c FROM auth_sessions WHERE expires_at_ms > ?')
      .get(nowMs) as { c: number } | undefined;
    return Number(row?.c ?? 0);
  } catch {
    return 0;
  }
}

export function deleteAuthSessionRecord(tokenHash: string): boolean {
  try {
    const info = db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
    if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
      enqueuePgSync('deleteAuthSessionRecord', (q) => deleteAuthSessionInPg(q, tokenHash));
    }
    return Number(info.changes ?? 0) > 0;
  } catch {
    return false;
  }
}

export function clearAllAuthSessionRecords(): void {
  try {
    db.prepare('DELETE FROM auth_sessions').run();
    if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
      enqueuePgSync('clearAllAuthSessionRecords', (q) => clearAuthSessionsInPg(q));
    }
  } catch {
    // ignore before table init
  }
}

export function upsertRegimeMemory(
  record: RegimeMemoryRecord & { embedding: number[] },
): void {
  db.prepare(`
    INSERT OR REPLACE INTO regime_memories (
      id, symbol, exchange, market_type, regime, direction, confluence_score,
      outcome_status, realized_net_usd, r_multiple, summary_text, embedding_json, created_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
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
  );

  const cutoff = db
    .prepare('SELECT id, created_at_utc FROM regime_memories ORDER BY created_at_utc DESC, id DESC LIMIT 1 OFFSET 399')
    .get() as { id: string; created_at_utc: string } | undefined;
  if (cutoff) {
    db.prepare(
      'DELETE FROM regime_memories WHERE created_at_utc < ? OR (created_at_utc = ? AND id < ?)',
    ).run(cutoff.created_at_utc, cutoff.created_at_utc, cutoff.id);
  }
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('upsertRegimeMemory', (q) => upsertRegimeMemoryInPg(q, record), {
      critical: false,
    });
  }
}

export function getRegimeMemories(limit = 40): RegimeMemoryRecord[] {
  const rows = db
    .prepare(
      `SELECT id, symbol, exchange, market_type, regime, direction, confluence_score,
              outcome_status, realized_net_usd, r_multiple, summary_text, created_at_utc
       FROM regime_memories
       ORDER BY created_at_utc DESC
       LIMIT ?`,
    )
    .all(limit) as Array<{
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
    created_at_utc: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    symbol: r.symbol,
    exchange: r.exchange,
    marketType: r.market_type as RegimeMemoryRecord['marketType'],
    regime: r.regime,
    direction: r.direction as RegimeMemoryRecord['direction'],
    confluenceScore: r.confluence_score,
    outcomeStatus: r.outcome_status as RegimeMemoryOutcomeStatus,
    realizedNetUsd: r.realized_net_usd,
    rMultiple: r.r_multiple,
    summaryText: r.summary_text,
    createdAtUtc: r.created_at_utc,
  }));
}

export function getRegimeMemoriesWithVectors(
  limit = 250,
): Array<RegimeMemoryRecord & { embedding: number[] }> {
  const rows = db
    .prepare('SELECT * FROM regime_memories ORDER BY created_at_utc DESC LIMIT ?')
    .all(limit) as Array<{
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

  const out: Array<RegimeMemoryRecord & { embedding: number[] }> = [];
  for (const r of rows) {
    const embedding = safeJsonParse<number[]>(r.embedding_json, []);
    if (!Array.isArray(embedding) || embedding.length === 0) continue;
    out.push({
      id: r.id,
      symbol: r.symbol,
      exchange: r.exchange,
      marketType: r.market_type as RegimeMemoryRecord['marketType'],
      regime: r.regime,
      direction: r.direction as RegimeMemoryRecord['direction'],
      confluenceScore: r.confluence_score,
      outcomeStatus: r.outcome_status as RegimeMemoryOutcomeStatus,
      realizedNetUsd: r.realized_net_usd,
      rMultiple: r.r_multiple,
      summaryText: r.summary_text,
      embedding,
      createdAtUtc: r.created_at_utc,
    });
  }
  return out;
}

export function countRegimeMemories(): number {
  const row = db.prepare('SELECT COUNT(*) as c FROM regime_memories').get() as { c: number };
  return Number(row?.c ?? 0);
}

export function updateLatestRegimeMemoryOutcome(params: {
  symbol: string;
  marketType: string;
  realizedNetUsd: number;
  rMultiple: number;
}): number {
  const outcomeStatus: RegimeMemoryOutcomeStatus =
    params.realizedNetUsd >= 0 ? 'WIN' : 'LOSS';
  const latest = db
    .prepare(
      `SELECT id FROM regime_memories
       WHERE UPPER(symbol) = UPPER(?) AND market_type = ? AND outcome_status IN ('OPEN', 'ANALYZED')
       ORDER BY created_at_utc DESC
       LIMIT 1`,
    )
    .get(params.symbol, params.marketType) as { id: string } | undefined;

  if (!latest) return 0;
  const info = db
    .prepare(
      'UPDATE regime_memories SET outcome_status = ?, realized_net_usd = ?, r_multiple = ? WHERE id = ?',
    )
    .run(outcomeStatus, params.realizedNetUsd, params.rMultiple, latest.id);
  const changed = Number(info.changes ?? 0);
  if (changed > 0 && suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('updateLatestRegimeMemoryOutcome', (q) =>
      updateRegimeMemoryOutcomeInPg(q, {
        symbol: params.symbol,
        marketType: params.marketType,
        outcomeStatus,
        realizedNetUsd: params.realizedNetUsd,
        rMultiple: params.rMultiple,
      }),
    );
  }
  return changed;
}

// --- Zero-VPS Always-On Cloud Engine & Web Push Repositories ---

export function getUserSettings(id = 'default'): CloudUserSettings {
  const row = db
    .prepare('SELECT id, actor, preferences_json, updated_at_utc FROM user_settings WHERE id = ?')
    .get(id) as
    | { id: string; actor: string; preferences_json: string; updated_at_utc: string }
    | undefined;
  const fallback: CloudUserSettings = {
    id,
    actor: 'OPERATOR',
    locale: 'vi',
    timezone: 'UTC',
    defaultSymbol: 'BTC/USDT',
    whaleAlertMinUsd: 250_000,
    backgroundSyncEnabled: true,
    lowBandwidthMode: false,
    updatedAtUtc: new Date().toISOString(),
  };
  if (!row) return fallback;
  const parsed = safeJsonParse<Partial<CloudUserSettings>>(row.preferences_json, {});
  return {
    ...fallback,
    ...parsed,
    id: row.id,
    actor: row.actor || fallback.actor,
    updatedAtUtc: row.updated_at_utc || fallback.updatedAtUtc,
  };
}

export function saveUserSettings(settings: CloudUserSettings): CloudUserSettings {
  const nowIso = new Date().toISOString();
  const clean: CloudUserSettings = {
    ...settings,
    id: settings.id || 'default',
    actor: settings.actor || 'OPERATOR',
    locale: settings.locale === 'en' ? 'en' : 'vi',
    whaleAlertMinUsd: Math.max(50_000, Math.min(50_000_000, Number(settings.whaleAlertMinUsd) || 250_000)),
    updatedAtUtc: nowIso,
  };
  db.prepare(
    'INSERT OR REPLACE INTO user_settings (id, actor, preferences_json, updated_at_utc) VALUES (?, ?, ?, ?)',
  ).run(clean.id, clean.actor, JSON.stringify(clean), nowIso);
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('saveUserSettings', (q) => upsertUserSettingsInPg(q, clean), { critical: false });
  }
  return clean;
}

export function listCloudTasks(): CloudAiTaskDefinition[] {
  const rows = db
    .prepare('SELECT * FROM ai_tasks ORDER BY priority ASC, id ASC')
    .all() as Array<{
    id: string;
    task_type: string;
    symbol: string;
    exchange: string;
    market_type: string;
    interval: string;
    schedule_cron: string;
    interval_sec: number;
    enabled: number;
    priority: number;
    payload_json: string;
    next_run_at_utc: string;
    last_run_at_utc: string | null;
    last_status: string;
    updated_at_utc: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    taskType: r.task_type as CloudTaskType,
    symbol: r.symbol,
    exchange: r.exchange,
    marketType: (r.market_type as CloudAiTaskDefinition['marketType']) || 'PERPETUAL',
    interval: r.interval,
    scheduleCron: r.schedule_cron,
    intervalSec: Number(r.interval_sec),
    enabled: r.enabled === 1,
    priority: Number(r.priority),
    payloadJson: r.payload_json,
    nextRunAtUtc: r.next_run_at_utc,
    lastRunAtUtc: r.last_run_at_utc,
    lastStatus: r.last_status,
    updatedAtUtc: r.updated_at_utc,
  }));
}

export function upsertCloudTask(task: CloudAiTaskDefinition): void {
  db.prepare(`
    INSERT OR REPLACE INTO ai_tasks (
      id, task_type, symbol, exchange, market_type, interval, schedule_cron, interval_sec,
      enabled, priority, payload_json, next_run_at_utc, last_run_at_utc, last_status, updated_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    task.id,
    task.taskType,
    task.symbol,
    task.exchange,
    task.marketType,
    task.interval,
    task.scheduleCron,
    task.intervalSec,
    task.enabled ? 1 : 0,
    task.priority,
    task.payloadJson ?? '{}',
    task.nextRunAtUtc,
    task.lastRunAtUtc,
    task.lastStatus,
    task.updatedAtUtc,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(`upsertCloudTask:${task.id}`, (q) => upsertCloudTaskInPg(q, task), { critical: false });
  }
}

export function seedDefaultCloudTasksIfEmpty(): void {
  const cnt = (db.prepare('SELECT COUNT(*) as c FROM ai_tasks').get() as { c: number }).c;
  if (cnt > 0) return;
  const nowIso = new Date().toISOString();
  const defaults: CloudAiTaskDefinition[] = [
    {
      id: 'task-whale-poll',
      taskType: 'WHALE_ONCHAIN_POLL',
      symbol: 'ALL',
      exchange: 'ALL',
      marketType: 'PERPETUAL',
      interval: '5m',
      scheduleCron: '*/5 * * * *',
      intervalSec: 180,
      enabled: true,
      priority: 1,
      payloadJson: '{}',
      nextRunAtUtc: nowIso,
      lastRunAtUtc: null,
      lastStatus: 'IDLE',
      updatedAtUtc: nowIso,
    },
    {
      id: 'task-market-scan',
      taskType: 'MARKET_SCAN_DEEP',
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      interval: '1h',
      scheduleCron: '*/5 * * * *',
      intervalSec: 300,
      enabled: true,
      priority: 2,
      payloadJson: '{}',
      nextRunAtUtc: nowIso,
      lastRunAtUtc: null,
      lastStatus: 'IDLE',
      updatedAtUtc: nowIso,
    },
    {
      id: 'task-ai-pipeline',
      taskType: 'AI_SIGNAL_PIPELINE',
      symbol: 'BTC/USDT',
      exchange: 'Binance',
      marketType: 'PERPETUAL',
      interval: '1h',
      scheduleCron: '*/15 * * * *',
      intervalSec: 900,
      enabled: true,
      priority: 3,
      payloadJson: '{}',
      nextRunAtUtc: nowIso,
      lastRunAtUtc: null,
      lastStatus: 'IDLE',
      updatedAtUtc: nowIso,
    },
    {
      id: 'task-portfolio-reconcile',
      taskType: 'PORTFOLIO_RECONCILE',
      symbol: 'ALL',
      exchange: 'ALL',
      marketType: 'PERPETUAL',
      interval: '1m',
      scheduleCron: '*/5 * * * *',
      intervalSec: 120,
      enabled: true,
      priority: 2,
      payloadJson: '{}',
      nextRunAtUtc: nowIso,
      lastRunAtUtc: null,
      lastStatus: 'IDLE',
      updatedAtUtc: nowIso,
    },
    {
      id: 'task-retention-prune',
      taskType: 'RETENTION_PRUNE',
      symbol: 'ALL',
      exchange: 'ALL',
      marketType: 'SPOT',
      interval: '1d',
      scheduleCron: '0 3 * * *',
      intervalSec: 3600 * 6,
      enabled: true,
      priority: 8,
      payloadJson: '{}',
      nextRunAtUtc: new Date(Date.now() + 3600_000).toISOString(),
      lastRunAtUtc: null,
      lastStatus: 'IDLE',
      updatedAtUtc: nowIso,
    },
  ];
  for (const t of defaults) {
    upsertCloudTask(t);
  }
}

function mapQueueRow(r: Record<string, unknown>): CloudAiTaskQueueItem {
  return {
    id: String(r.id),
    taskId: String(r.task_id),
    taskType: String(r.task_type) as CloudTaskType,
    idempotencyKey: String(r.idempotency_key),
    status: String(r.status) as CloudQueueStatus,
    priority: Number(r.priority),
    payloadJson: String(r.payload_json ?? '{}'),
    retryCount: Number(r.retry_count),
    maxRetries: Number(r.max_retries),
    nextRetryAtUtc: String(r.next_retry_at_utc),
    lockedBy: r.locked_by ? String(r.locked_by) : null,
    lockExpiresAtUtc: r.lock_expires_at_utc ? String(r.lock_expires_at_utc) : null,
    createdAtUtc: String(r.created_at_utc),
    startedAtUtc: r.started_at_utc ? String(r.started_at_utc) : null,
    completedAtUtc: r.completed_at_utc ? String(r.completed_at_utc) : null,
    lastError: r.last_error ? String(r.last_error) : null,
  };
}

export function enqueueCloudQueueItem(item: CloudAiTaskQueueItem): {
  enqueued: boolean;
  item: CloudAiTaskQueueItem;
} {
  const existing = db
    .prepare('SELECT * FROM ai_task_queue WHERE idempotency_key = ?')
    .get(item.idempotencyKey) as Record<string, unknown> | undefined;
  if (existing) {
    return { enqueued: false, item: mapQueueRow(existing) };
  }
  db.prepare(`
    INSERT INTO ai_task_queue (
      id, task_id, task_type, idempotency_key, status, priority, payload_json,
      retry_count, max_retries, next_retry_at_utc, locked_by, lock_expires_at_utc,
      created_at_utc, started_at_utc, completed_at_utc, last_error
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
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
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(`enqueueCloudQueue:${item.id}`, (q) => upsertCloudQueueItemInPg(q, item), { critical: false });
  }
  return { enqueued: true, item };
}

export function claimNextDueCloudQueueItems(
  runnerId: string,
  limit = 4,
  lockLeaseMs = 25_000,
): CloudAiTaskQueueItem[] {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const leaseIso = new Date(nowMs + Math.max(5000, lockLeaseMs)).toISOString();
  return runInTransaction(() => {
    const candidates = db
      .prepare(
        `SELECT * FROM ai_task_queue
         WHERE (status IN ('PENDING', 'RETRY') AND next_retry_at_utc <= ?)
            OR (status = 'RUNNING' AND lock_expires_at_utc IS NOT NULL AND lock_expires_at_utc <= ?)
         ORDER BY priority ASC, created_at_utc ASC
         LIMIT ?`,
      )
      .all(nowIso, nowIso, Math.max(1, Math.min(20, limit))) as Array<Record<string, unknown>>;

    const claimed: CloudAiTaskQueueItem[] = [];
    for (const raw of candidates) {
      const item = mapQueueRow(raw);
      db.prepare(
        `UPDATE ai_task_queue
         SET status = 'RUNNING', locked_by = ?, lock_expires_at_utc = ?, started_at_utc = COALESCE(started_at_utc, ?)
         WHERE id = ?`,
      ).run(runnerId, leaseIso, nowIso, item.id);
      const updated: CloudAiTaskQueueItem = {
        ...item,
        status: 'RUNNING',
        lockedBy: runnerId,
        lockExpiresAtUtc: leaseIso,
        startedAtUtc: item.startedAtUtc ?? nowIso,
      };
      claimed.push(updated);
      if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
        enqueuePgSync(`claimQueue:${updated.id}`, (q) => upsertCloudQueueItemInPg(q, updated), { critical: false });
      }
    }
    return claimed;
  });
}

export function updateCloudQueueItemState(item: CloudAiTaskQueueItem): void {
  db.prepare(`
    UPDATE ai_task_queue
    SET status = ?, retry_count = ?, next_retry_at_utc = ?, locked_by = ?,
        lock_expires_at_utc = ?, completed_at_utc = ?, last_error = ?
    WHERE id = ?
  `).run(
    item.status,
    item.retryCount,
    item.nextRetryAtUtc,
    item.lockedBy,
    item.lockExpiresAtUtc,
    item.completedAtUtc,
    item.lastError,
    item.id,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(`updateQueue:${item.id}`, (q) => upsertCloudQueueItemInPg(q, item), { critical: false });
  }
}

export function getCloudQueueSummary(): {
  pending: number;
  running: number;
  retry: number;
  completedRecent: number;
  deadLetter: number;
} {
  const rows = db
    .prepare('SELECT status, COUNT(*) as c FROM ai_task_queue GROUP BY status')
    .all() as Array<{ status: string; c: number }>;
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.status] = Number(r.c);
  return {
    pending: counts.PENDING ?? 0,
    running: counts.RUNNING ?? 0,
    retry: counts.RETRY ?? 0,
    completedRecent: counts.COMPLETED ?? 0,
    deadLetter: counts.DEAD_LETTER ?? 0,
  };
}

export function insertCloudResult(rec: CloudAiResultRecord): void {
  db.prepare(`
    INSERT OR REPLACE INTO ai_results (
      id, task_id, queue_id, task_type, symbol, verdict, confidence_score,
      summary_text, payload_json, expires_at_utc, created_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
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
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(`insertCloudResult:${rec.id}`, (q) => insertCloudResultInPg(q, rec), { critical: false });
  }
}

export function listCloudResults(limit = 20): CloudAiResultRecord[] {
  const rows = db
    .prepare('SELECT * FROM ai_results ORDER BY created_at_utc DESC LIMIT ?')
    .all(Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    taskId: String(r.task_id),
    queueId: r.queue_id ? String(r.queue_id) : null,
    taskType: String(r.task_type) as CloudTaskType,
    symbol: String(r.symbol),
    verdict: String(r.verdict),
    confidenceScore: r.confidence_score != null ? Number(r.confidence_score) : null,
    summaryText: String(r.summary_text),
    payloadJson: String(r.payload_json ?? '{}'),
    expiresAtUtc: String(r.expires_at_utc),
    createdAtUtc: String(r.created_at_utc),
  }));
}

export function insertSystemEvent(ev: CloudSystemEventRecord): boolean {
  if (ev.dedupeKey) {
    const dup = db
      .prepare('SELECT id FROM system_events WHERE dedupe_key = ?')
      .get(ev.dedupeKey) as { id: string } | undefined;
    if (dup) return false;
  }
  db.prepare(`
    INSERT INTO system_events (
      id, event_type, severity, source, title, details, payload_json, dedupe_key, created_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    ev.id,
    ev.eventType,
    ev.severity,
    ev.source,
    ev.title,
    ev.details,
    ev.payloadJson,
    ev.dedupeKey,
    ev.createdAtUtc,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(`insertSystemEvent:${ev.id}`, (q) => insertSystemEventInPg(q, ev), { critical: false });
  }
  return true;
}

export function listSystemEvents(limit = 25): CloudSystemEventRecord[] {
  const rows = db
    .prepare('SELECT * FROM system_events ORDER BY created_at_utc DESC LIMIT ?')
    .all(Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    eventType: String(r.event_type),
    severity: (String(r.severity) as CloudSystemEventRecord['severity']) || 'INFO',
    source: String(r.source),
    title: String(r.title),
    details: String(r.details),
    payloadJson: String(r.payload_json ?? '{}'),
    dedupeKey: r.dedupe_key ? String(r.dedupe_key) : null,
    createdAtUtc: String(r.created_at_utc),
  }));
}

export function insertExecutionLog(log: CloudExecutionLogRecord): void {
  db.prepare(`
    INSERT INTO execution_logs (
      id, task_id, queue_id, runner_id, status, duration_ms, api_calls_used, message, created_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    log.id,
    log.taskId,
    log.queueId,
    log.runnerId,
    log.status,
    log.durationMs,
    log.apiCallsUsed,
    log.message,
    log.createdAtUtc,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync(`insertExecutionLog:${log.id}`, (q) => insertExecutionLogInPg(q, log), { critical: false });
  }
}

export function listExecutionLogs(limit = 25): CloudExecutionLogRecord[] {
  const rows = db
    .prepare('SELECT * FROM execution_logs ORDER BY created_at_utc DESC LIMIT ?')
    .all(Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    taskId: r.task_id ? String(r.task_id) : null,
    queueId: r.queue_id ? String(r.queue_id) : null,
    runnerId: String(r.runner_id),
    status: (String(r.status) as CloudExecutionLogRecord['status']) || 'SUCCESS',
    durationMs: Number(r.duration_ms),
    apiCallsUsed: Number(r.api_calls_used),
    message: String(r.message),
    createdAtUtc: String(r.created_at_utc),
  }));
}

export function getTodayUsageMetric(
  metricDate = new Date().toISOString().slice(0, 10),
  scope = 'global',
): CloudUsageMetricRecord {
  const row = db
    .prepare('SELECT * FROM usage_metrics WHERE metric_date = ? AND scope = ?')
    .get(metricDate, scope) as Record<string, unknown> | undefined;
  if (!row) {
    return {
      metricDate,
      scope,
      aiCallsCount: 0,
      exchangeProbesCount: 0,
      pushSentCount: 0,
      dbWritesCount: 0,
      estimatedUnits: 0,
      updatedAtUtc: new Date().toISOString(),
    };
  }
  return {
    metricDate: String(row.metric_date),
    scope: String(row.scope),
    aiCallsCount: Number(row.ai_calls_count),
    exchangeProbesCount: Number(row.exchange_probes_count),
    pushSentCount: Number(row.push_sent_count),
    dbWritesCount: Number(row.db_writes_count),
    estimatedUnits: Number(row.estimated_units),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

export function incrementUsageMetric(deltas: {
  aiCalls?: number;
  exchangeProbes?: number;
  pushSent?: number;
  dbWrites?: number;
  scope?: string;
}): CloudUsageMetricRecord {
  const metricDate = new Date().toISOString().slice(0, 10);
  const scope = deltas.scope ?? 'global';
  const cur = getTodayUsageMetric(metricDate, scope);
  const next: CloudUsageMetricRecord = {
    metricDate,
    scope,
    aiCallsCount: cur.aiCallsCount + Math.max(0, deltas.aiCalls ?? 0),
    exchangeProbesCount: cur.exchangeProbesCount + Math.max(0, deltas.exchangeProbes ?? 0),
    pushSentCount: cur.pushSentCount + Math.max(0, deltas.pushSent ?? 0),
    dbWritesCount: cur.dbWritesCount + Math.max(0, deltas.dbWrites ?? 0),
    estimatedUnits: Number(
      (
        (cur.aiCallsCount + Math.max(0, deltas.aiCalls ?? 0)) * 2 +
        (cur.exchangeProbesCount + Math.max(0, deltas.exchangeProbes ?? 0)) * 0.25 +
        (cur.pushSentCount + Math.max(0, deltas.pushSent ?? 0)) * 0.5 +
        (cur.dbWritesCount + Math.max(0, deltas.dbWrites ?? 0)) * 0.1
      ).toFixed(2),
    ),
    updatedAtUtc: new Date().toISOString(),
  };
  db.prepare(`
    INSERT OR REPLACE INTO usage_metrics (
      metric_date, scope, ai_calls_count, exchange_probes_count,
      push_sent_count, db_writes_count, estimated_units, updated_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    next.metricDate,
    next.scope,
    next.aiCallsCount,
    next.exchangeProbesCount,
    next.pushSentCount,
    next.dbWritesCount,
    next.estimatedUnits,
    next.updatedAtUtc,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('incrementUsageMetric', (q) => upsertUsageMetricInPg(q, next), { critical: false });
  }
  return next;
}

export function upsertWebPushSubscription(params: {
  endpoint: string;
  p256dh: string;
  authSecret: string;
  userAgent?: string;
  platform?: string;
  actor?: string;
}): WebPushSubscriptionRecord {
  const nowIso = new Date().toISOString();
  const existing = db
    .prepare('SELECT id, created_at_utc FROM web_push_subscriptions WHERE endpoint = ?')
    .get(params.endpoint) as { id: string; created_at_utc: string } | undefined;
  const record: WebPushSubscriptionRecord = {
    id: existing?.id ?? `PUSH-${crypto.createHash('sha256').update(params.endpoint).digest('hex').slice(0, 12).toUpperCase()}`,
    endpoint: params.endpoint,
    p256dh: params.p256dh,
    authSecret: params.authSecret,
    userAgent: (params.userAgent ?? '').slice(0, 180),
    platform: (params.platform ?? 'web').slice(0, 48),
    actor: (params.actor ?? 'OPERATOR').slice(0, 64),
    enabled: true,
    failureCount: 0,
    lastDeliveredAtUtc: null,
    createdAtUtc: existing?.created_at_utc ?? nowIso,
    updatedAtUtc: nowIso,
  };
  db.prepare(`
    INSERT OR REPLACE INTO web_push_subscriptions (
      id, endpoint, p256dh, auth_secret, user_agent, platform, actor,
      enabled, failure_count, last_delivered_at_utc, created_at_utc, updated_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.id,
    record.endpoint,
    record.p256dh,
    record.authSecret,
    record.userAgent,
    record.platform,
    record.actor,
    1,
    0,
    record.lastDeliveredAtUtc,
    record.createdAtUtc,
    record.updatedAtUtc,
  );
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('upsertWebPushSubscription', (q) => upsertWebPushSubscriptionInPg(q, record), { critical: true });
  }
  return record;
}

function mapWebPushRow(r: Record<string, unknown>): WebPushSubscriptionRecord {
  return {
    id: String(r.id),
    endpoint: String(r.endpoint),
    p256dh: String(r.p256dh),
    authSecret: String(r.auth_secret),
    userAgent: String(r.user_agent ?? ''),
    platform: String(r.platform ?? 'web'),
    actor: String(r.actor ?? 'OPERATOR'),
    enabled: Number(r.enabled) === 1,
    failureCount: Number(r.failure_count),
    lastDeliveredAtUtc: r.last_delivered_at_utc ? String(r.last_delivered_at_utc) : null,
    createdAtUtc: String(r.created_at_utc),
    updatedAtUtc: String(r.updated_at_utc),
  };
}

export function deactivateWebPushSubscription(endpoint: string): boolean {
  const nowIso = new Date().toISOString();
  const info = db
    .prepare('UPDATE web_push_subscriptions SET enabled = 0, updated_at_utc = ? WHERE endpoint = ?')
    .run(nowIso, endpoint);
  const changed = Number(info.changes ?? 0) > 0;
  if (changed && suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    const row = db
      .prepare('SELECT * FROM web_push_subscriptions WHERE endpoint = ?')
      .get(endpoint) as Record<string, unknown> | undefined;
    if (row) {
      const mapped = mapWebPushRow(row);
      enqueuePgSync(
        `deactivateWebPush:${mapped.id}`,
        (q) => upsertWebPushSubscriptionInPg(q, mapped),
        { critical: true },
      );
    }
  }
  return changed;
}

export function recordWebPushDeliveryAttempt(endpoint: string, ok: boolean): void {
  const nowIso = new Date().toISOString();
  if (ok) {
    db.prepare(
      'UPDATE web_push_subscriptions SET failure_count = 0, last_delivered_at_utc = ?, updated_at_utc = ? WHERE endpoint = ?',
    ).run(nowIso, nowIso, endpoint);
  } else {
    db.prepare(
      `UPDATE web_push_subscriptions
       SET failure_count = failure_count + 1,
           enabled = CASE WHEN failure_count + 1 >= 3 THEN 0 ELSE enabled END,
           updated_at_utc = ?
       WHERE endpoint = ?`,
    ).run(nowIso, endpoint);
  }
  if (suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    const row = db
      .prepare('SELECT * FROM web_push_subscriptions WHERE endpoint = ?')
      .get(endpoint) as Record<string, unknown> | undefined;
    if (row) {
      const mapped = mapWebPushRow(row);
      enqueuePgSync(
        `recordWebPushAttempt:${mapped.id}`,
        (q) => upsertWebPushSubscriptionInPg(q, mapped),
        { critical: false },
      );
    }
  }
}

export function listActiveWebPushSubscriptions(limit = 50): WebPushSubscriptionRecord[] {
  const rows = db
    .prepare('SELECT * FROM web_push_subscriptions WHERE enabled = 1 ORDER BY updated_at_utc DESC LIMIT ?')
    .all(Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;
  return rows.map(mapWebPushRow);
}

export function pruneExpiredCloudRecords(retentionDays = 7): {
  deletedResults: number;
  deletedLogs: number;
  deletedEvents: number;
  deletedQueue: number;
} {
  const nowIso = new Date().toISOString();
  const cutoffIso = new Date(Date.now() - Math.max(1, retentionDays) * 86_400_000).toISOString();
  const res1 = db.prepare('DELETE FROM ai_results WHERE expires_at_utc <= ?').run(nowIso);
  const res2 = db.prepare('DELETE FROM execution_logs WHERE created_at_utc <= ?').run(cutoffIso);
  const res3 = db.prepare('DELETE FROM system_events WHERE created_at_utc <= ?').run(cutoffIso);
  const res4 = db
    .prepare("DELETE FROM ai_task_queue WHERE status IN ('COMPLETED', 'DEAD_LETTER') AND created_at_utc <= ?")
    .run(cutoffIso);
  return {
    deletedResults: Number(res1.changes ?? 0),
    deletedLogs: Number(res2.changes ?? 0),
    deletedEvents: Number(res3.changes ?? 0),
    deletedQueue: Number(res4.changes ?? 0),
  };
}

export interface HttpIdempotencyRecord {
  key: string;
  method: string;
  path: string;
  requestHash: string;
  statusCode: number;
  responseJson: string;
  createdAtUtc: string;
  expiresAtUtc: string;
}

export function lookupHttpIdempotency(key: string): HttpIdempotencyRecord | null {
  const cleanKey = key.trim();
  if (!cleanKey) return null;
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT key, method, path, request_hash, status_code, response_json, created_at_utc, expires_at_utc
       FROM http_idempotency_keys
       WHERE key = ? AND expires_at_utc > ?`,
    )
    .get(cleanKey, nowIso) as
    | {
        key: string;
        method: string;
        path: string;
        request_hash: string;
        status_code: number;
        response_json: string;
        created_at_utc: string;
        expires_at_utc: string;
      }
    | undefined;
  if (!row) return null;
  return {
    key: String(row.key),
    method: String(row.method),
    path: String(row.path),
    requestHash: String(row.request_hash),
    statusCode: Number(row.status_code),
    responseJson: String(row.response_json),
    createdAtUtc: String(row.created_at_utc),
    expiresAtUtc: String(row.expires_at_utc),
  };
}

export function saveHttpIdempotency(params: {
  key: string;
  method: string;
  path: string;
  requestHash: string;
  statusCode: number;
  responseJson: string;
  ttlSec?: number;
}): HttpIdempotencyRecord {
  const nowMs = Date.now();
  const ttlSec = Math.max(60, Math.min(7 * 86_400, Math.round(params.ttlSec ?? 86_400)));
  const createdAtUtc = new Date(nowMs).toISOString();
  const expiresAtUtc = new Date(nowMs + ttlSec * 1000).toISOString();
  const cleanKey = params.key.trim().slice(0, 200);
  db.prepare(
    `INSERT OR REPLACE INTO http_idempotency_keys
     (key, method, path, request_hash, status_code, response_json, created_at_utc, expires_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    cleanKey,
    params.method.toUpperCase().slice(0, 12),
    params.path.slice(0, 200),
    params.requestHash,
    Math.trunc(params.statusCode),
    params.responseJson.slice(0, 262_144),
    createdAtUtc,
    expiresAtUtc,
  );
  return {
    key: cleanKey,
    method: params.method.toUpperCase().slice(0, 12),
    path: params.path.slice(0, 200),
    requestHash: params.requestHash,
    statusCode: Math.trunc(params.statusCode),
    responseJson: params.responseJson.slice(0, 262_144),
    createdAtUtc,
    expiresAtUtc,
  };
}

export function pruneExpiredHttpIdempotencyKeys(): number {
  const nowIso = new Date().toISOString();
  const res = db
    .prepare('DELETE FROM http_idempotency_keys WHERE expires_at_utc <= ?')
    .run(nowIso);
  return Number(res.changes ?? 0);
}

export function rotateExchangeVaultCredentials(
  env: NodeJS.ProcessEnv = process.env,
): {
  activeKid: string;
  rotatedExchanges: number;
  skippedExchanges: number;
  failedExchangeIds: string[];
} {
  const activeKid = getActiveVaultKeyId(env);
  let rotatedExchanges = 0;
  let skippedExchanges = 0;
  const failedExchangeIds: string[] = [];
  const updatedRows: Array<Record<string, unknown>> = [];

  runInTransaction(() => {
    const rows = db
      .prepare(
        'SELECT * FROM exchange_registry WHERE encrypted_credentials IS NOT NULL AND encrypted_credentials != \'\'',
      )
      .all() as Array<Record<string, unknown>>;

    const updStmt = db.prepare('UPDATE exchange_registry SET encrypted_credentials = ? WHERE id = ?');
    for (const row of rows) {
      const id = String(row.id);
      const rawEnc = String(row.encrypted_credentials ?? '');
      try {
        const res = rotateEncryptedSecretPayload(rawEnc, env);
        if (res.rotated) {
          updStmt.run(res.encryptedJson, id);
          rotatedExchanges += 1;
          updatedRows.push({ ...row, encrypted_credentials: res.encryptedJson });
        } else {
          skippedExchanges += 1;
        }
      } catch {
        failedExchangeIds.push(id);
      }
    }
    if (rotatedExchanges > 0) {
      bumpStateRevision();
    }
  });

  if (updatedRows.length > 0 && suppressPgPerOpSyncDepth === 0 && isPostgresReplicationEnabled()) {
    enqueuePgSync('rotateExchangeVaultCredentials', async (q) => {
      for (const row of updatedRows) {
        await upsertExchangeRowInPg(q, {
          id: String(row.id),
          name: String(row.name),
          connectionStatus: String(row.connection_status),
          apiStatus: String(row.api_status),
          supportedMarketsJson: String(row.supported_markets),
          wsStatus: String(row.ws_status),
          apiLatencyMs: Number(row.api_latency_ms ?? 0),
          lastSyncUtc: String(row.last_sync_utc),
          dataHealth: String(row.data_health),
          makerFeeBps: Number(row.maker_fee_bps ?? 0),
          takerFeeBps: Number(row.taker_fee_bps ?? 0),
          encryptedCredentials: row.encrypted_credentials ? String(row.encrypted_credentials) : null,
          maskedApiKey: row.masked_api_key ? String(row.masked_api_key) : null,
          permissionsJson: String(row.permissions_json),
          environment: String(row.environment ?? 'MAINNET'),
          verificationStatus: String(row.verification_status ?? 'NOT_CONFIGURED'),
          lastVerifiedUtc: row.last_verified_utc ? String(row.last_verified_utc) : null,
          verificationNote: row.verification_note ? String(row.verification_note) : null,
          accountEquitySummaryUsd:
            typeof row.account_equity_summary_usd === 'number' ? row.account_equity_summary_usd : null,
        });
      }
    });
  }

  return {
    activeKid,
    rotatedExchanges,
    skippedExchanges,
    failedExchangeIds,
  };
}
