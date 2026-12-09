import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

export interface StorageBackendStatus {
  activeDriver: 'POSTGRES_POOL' | 'POSTGRES_UNREACHABLE_SQLITE_FALLBACK' | 'SQLITE_WAL';
  databaseUrlConfigured: boolean;
  postgresPoolReady: boolean;
  postgresConnected: boolean;
  postgresLatencyMs: number | null;
  postgresSchemaVersion: number | null;
  postgresError: string | null;
  poolStats: {
    totalCount: number;
    idleCount: number;
    waitingCount: number;
  };
  redisConfigured: boolean;
  redisMode: 'UPSTASH_REDIS_REST' | 'REDIS_URL_SINGLE_NODE_FALLBACK' | 'IN_MEMORY_SINGLE_INSTANCE';
  multiInstanceSafe: boolean;
  migrationsDirPostgres: string;
  migrationsDirSqlite: string;
  notes: string;
}

export interface PostgresProbeResult {
  configured: boolean;
  connected: boolean;
  latencyMs: number | null;
  schemaVersion: number | null;
  poolStats: {
    totalCount: number;
    idleCount: number;
    waitingCount: number;
  };
  error: string | null;
}

let cachedPool: Pool | null = null;
let cachedUrlSignature = '';
let lastProbe: PostgresProbeResult = {
  configured: false,
  connected: false,
  latencyMs: null,
  schemaVersion: null,
  poolStats: { totalCount: 0, idleCount: 0, waitingCount: 0 },
  error: null,
};

function sanitizeDbError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown database error');
  return raw
    .replace(/(postgres(?:ql)?|redis|rediss):\/\/[^:\s]+:[^@\s]+@/gi, '$1://[REDACTED]:[REDACTED]@')
    .slice(0, 220);
}

function getConfiguredPostgresUrl(): string {
  const dbUrl = (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
  if (dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://')) {
    return dbUrl;
  }
  return '';
}

function getConfiguredPgDiscreteConfig(): {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  sslEnabled: boolean;
} | null {
  const host = process.env.PGHOST?.trim() ?? '';
  const user = process.env.PGUSER?.trim() ?? '';
  const database = process.env.PGDATABASE?.trim() ?? '';
  const password = process.env.PGPASSWORD ?? '';
  if (!host || !user || !database) return null;
  const portRaw = Number(process.env.PGPORT || 5432);
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 5432;
  const sslEnabled =
    !/^(localhost|127\.0\.0\.1)$/i.test(host) && process.env.PGSSLMODE !== 'disable';
  return { host, port, user, password, database, sslEnabled };
}

export function isPostgresConfigured(): boolean {
  return Boolean(getConfiguredPostgresUrl() || getConfiguredPgDiscreteConfig());
}

export function getPostgresPool(): Pool | null {
  const url = getConfiguredPostgresUrl();
  const discrete = url ? null : getConfiguredPgDiscreteConfig();
  if (!url && !discrete) {
    if (cachedPool) {
      void cachedPool.end().catch(() => {});
      cachedPool = null;
      cachedUrlSignature = '';
    }
    return null;
  }

  const sigMaterial = url
    ? url
    : `${discrete!.host}:${discrete!.port}/${discrete!.database}:${discrete!.user}`;
  const sig = crypto.createHash('sha256').update(sigMaterial).digest('hex');
  if (cachedPool && cachedUrlSignature === sig) {
    return cachedPool;
  }

  if (cachedPool) {
    void cachedPool.end().catch(() => {});
  }

  if (url) {
    const useSsl =
      !/localhost|127\.0\.0\.1/i.test(url) && !/sslmode=disable/i.test(url);
    cachedPool = new Pool({
      connectionString: url,
      max: Number(process.env.PG_POOL_MAX || 12),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 4_000,
      ssl: useSsl ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== '0' } : undefined,
    });
  } else if (discrete) {
    cachedPool = new Pool({
      host: discrete.host,
      port: discrete.port,
      user: discrete.user,
      password: discrete.password,
      database: discrete.database,
      max: Number(process.env.PG_POOL_MAX || 12),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 4_000,
      ssl: discrete.sslEnabled
        ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== '0' }
        : undefined,
    });
  }

  cachedPool!.on('error', (err) => {
    lastProbe = {
      ...lastProbe,
      connected: false,
      error: sanitizeDbError(err),
    };
  });
  cachedUrlSignature = sig;
  return cachedPool;
}

export async function closePostgresPool(): Promise<void> {
  if (cachedPool) {
    const p = cachedPool;
    cachedPool = null;
    cachedUrlSignature = '';
    await p.end().catch(() => {});
  }
}

export async function verifyPostgresConnection(timeoutMs = 3000): Promise<PostgresProbeResult> {
  const pool = getPostgresPool();
  if (!pool) {
    lastProbe = {
      configured: false,
      connected: false,
      latencyMs: null,
      schemaVersion: null,
      poolStats: { totalCount: 0, idleCount: 0, waitingCount: 0 },
      error: null,
    };
    return lastProbe;
  }

  const start = Date.now();
  try {
    const client = await Promise.race([
      pool.connect(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`PostgreSQL connect timeout after ${timeoutMs}ms`)), timeoutMs),
      ),
    ]);

    try {
      await client.query('SELECT 1 AS ok');
      let schemaVersion: number | null = null;
      try {
        const res = await client.query<{ v: number | null }>(
          'SELECT MAX(version)::int AS v FROM schema_migrations',
        );
        schemaVersion = typeof res.rows[0]?.v === 'number' ? res.rows[0].v : 0;
      } catch {
        schemaVersion = 0;
      }
      lastProbe = {
        configured: true,
        connected: true,
        latencyMs: Math.max(1, Date.now() - start),
        schemaVersion,
        poolStats: {
          totalCount: pool.totalCount,
          idleCount: pool.idleCount,
          waitingCount: pool.waitingCount,
        },
        error: null,
      };
      return lastProbe;
    } finally {
      client.release();
    }
  } catch (err) {
    lastProbe = {
      configured: true,
      connected: false,
      latencyMs: Math.max(1, Date.now() - start),
      schemaVersion: null,
      poolStats: {
        totalCount: pool.totalCount,
        idleCount: pool.idleCount,
        waitingCount: pool.waitingCount,
      },
      error: sanitizeDbError(err),
    };
    return lastProbe;
  }
}

export async function queryPostgres<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const pool = getPostgresPool();
  if (!pool) {
    throw new Error('PostgreSQL DATABASE_URL is not configured.');
  }
  const result = await pool.query<T>(sql, params);
  return result.rows;
}

export async function withPostgresTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = getPostgresPool();
  if (!pool) {
    throw new Error('PostgreSQL DATABASE_URL is not configured.');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  } finally {
    client.release();
  }
}

export function listPostgresMigrationFiles(migDir = path.resolve(process.cwd(), 'server/migrations/postgres')): string[] {
  if (!fs.existsSync(migDir)) return [];
  return fs
    .readdirSync(migDir)
    .filter((f) => /^\d+_.*\.sql$/i.test(f) && !/_rollback\.sql$/i.test(f))
    .sort();
}

export async function applyPostgresMigrations(): Promise<{
  appliedVersions: number[];
  currentVersion: number;
}> {
  const pool = getPostgresPool();
  if (!pool) {
    throw new Error('Cannot apply PostgreSQL migrations: DATABASE_URL is not configured.');
  }
  const migDir = path.resolve(process.cwd(), 'server/migrations/postgres');
  const files = listPostgresMigrationFiles(migDir);

  const appliedVersions: number[] = [];
  let currentVersion = 0;

  await withPostgresTransaction(async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existing = await client.query<{ version: number }>('SELECT version FROM schema_migrations');
    const appliedSet = new Set(existing.rows.map((r) => Number(r.version)));
    for (const v of appliedSet) {
      if (v > currentVersion) currentVersion = v;
    }

    for (const file of files) {
      const m = file.match(/^(\d+)_/);
      const version = m ? Number(m[1]) : NaN;
      if (!Number.isFinite(version) || appliedSet.has(version)) continue;
      const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING',
        [version, file.replace(/\.sql$/i, '')],
      );
      appliedSet.add(version);
      appliedVersions.push(version);
      if (version > currentVersion) currentVersion = version;
    }
  });

  await verifyPostgresConnection();
  return { appliedVersions, currentVersion };
}

// --- Distributed Session & Lock Adapter (Upstash Redis REST + Single-Instance Honest Fallback) ---

function getUpstashRestConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

export function resolveRedisMode(): {
  redisConfigured: boolean;
  redisMode: StorageBackendStatus['redisMode'];
} {
  if (getUpstashRestConfig()) {
    return { redisConfigured: true, redisMode: 'UPSTASH_REDIS_REST' };
  }
  if (process.env.REDIS_URL?.trim()) {
    return { redisConfigured: false, redisMode: 'REDIS_URL_SINGLE_NODE_FALLBACK' };
  }
  return { redisConfigured: false, redisMode: 'IN_MEMORY_SINGLE_INSTANCE' };
}

async function upstashPipeline(commands: Array<Array<string | number>>): Promise<Array<{ result?: unknown }> | null> {
  const cfg = getUpstashRestConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    return (await res.json()) as Array<{ result?: unknown }>;
  } catch {
    return null;
  }
}

export async function putDistributedSession(
  tokenHash: string,
  payload: { role: string; actor: string; expiresAtMs: number },
): Promise<boolean> {
  const ttlSec = Math.max(1, Math.ceil((payload.expiresAtMs - Date.now()) / 1000));
  const out = await upstashPipeline([
    ['SET', `omnisent:sess:${tokenHash}`, JSON.stringify(payload), 'EX', ttlSec],
  ]);
  return Boolean(out?.[0]?.result === 'OK');
}

export async function getDistributedSession(
  tokenHash: string,
): Promise<{ role: string; actor: string; expiresAtMs: number } | null> {
  const out = await upstashPipeline([['GET', `omnisent:sess:${tokenHash}`]]);
  const raw = out?.[0]?.result;
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const parsed = JSON.parse(raw) as { role?: string; actor?: string; expiresAtMs?: number };
    if (
      typeof parsed.role === 'string' &&
      typeof parsed.actor === 'string' &&
      typeof parsed.expiresAtMs === 'number' &&
      parsed.expiresAtMs > Date.now()
    ) {
      return { role: parsed.role, actor: parsed.actor, expiresAtMs: parsed.expiresAtMs };
    }
    return null;
  } catch {
    return null;
  }
}

export async function deleteDistributedSession(tokenHash: string): Promise<boolean> {
  const out = await upstashPipeline([['DEL', `omnisent:sess:${tokenHash}`]]);
  return Boolean(out);
}

export async function acquireDistributedLock(
  lockKey: string,
  ownerId: string,
  ttlMs = 25_000,
): Promise<{ acquired: boolean; backend: 'redis_rest' | 'single_instance_fallback' }> {
  const cfg = getUpstashRestConfig();
  if (!cfg) {
    return { acquired: true, backend: 'single_instance_fallback' };
  }
  const out = await upstashPipeline([
    ['SET', `omnisent:lock:${lockKey}`, ownerId, 'NX', 'PX', Math.max(1000, ttlMs)],
  ]);
  if (!out) {
    return { acquired: false, backend: 'redis_rest' };
  }
  return {
    acquired: out[0]?.result === 'OK',
    backend: 'redis_rest',
  };
}

export async function releaseDistributedLock(lockKey: string, ownerId: string): Promise<void> {
  const cfg = getUpstashRestConfig();
  if (!cfg) return;
  const lua =
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
  await upstashPipeline([['EVAL', lua, 1, `omnisent:lock:${lockKey}`, ownerId]]);
}

export function resolveStorageBackendStatus(): StorageBackendStatus {
  const databaseUrlConfigured = isPostgresConfigured();
  const pool = getPostgresPool();
  const { redisConfigured, redisMode } = resolveRedisMode();

  const poolStats = pool
    ? {
        totalCount: pool.totalCount,
        idleCount: pool.idleCount,
        waitingCount: pool.waitingCount,
      }
    : { totalCount: 0, idleCount: 0, waitingCount: 0 };

  if (databaseUrlConfigured) {
    const pgConnected = lastProbe.configured && lastProbe.connected;
    const multiInstanceSafe = pgConnected && redisConfigured;
    return {
      activeDriver: pgConnected
        ? 'POSTGRES_POOL'
        : 'POSTGRES_UNREACHABLE_SQLITE_FALLBACK',
      databaseUrlConfigured: true,
      postgresPoolReady: Boolean(pool),
      postgresConnected: pgConnected,
      postgresLatencyMs: lastProbe.latencyMs,
      postgresSchemaVersion: lastProbe.schemaVersion,
      postgresError: lastProbe.error,
      poolStats,
      redisConfigured,
      redisMode,
      multiInstanceSafe,
      migrationsDirPostgres: 'server/migrations/postgres',
      migrationsDirSqlite: 'server/migrations/sqlite',
      notes: pgConnected
        ? `PostgreSQL pg.Pool connected (${lastProbe.latencyMs ?? 0}ms, schema v${lastProbe.schemaVersion ?? 0}); Redis=${redisMode}.`
        : `DATABASE_URL configured with pg.Pool, live probe not connected (${lastProbe.error ?? 'probe pending'}). Local SQLite WAL active as fallback.`,
    };
  }

  return {
    activeDriver: 'SQLITE_WAL',
    databaseUrlConfigured: false,
    postgresPoolReady: false,
    postgresConnected: false,
    postgresLatencyMs: null,
    postgresSchemaVersion: null,
    postgresError: null,
    poolStats,
    redisConfigured,
    redisMode,
    multiInstanceSafe: false,
    migrationsDirPostgres: 'server/migrations/postgres',
    migrationsDirSqlite: 'server/migrations/sqlite',
    notes: `Local persistent SQLite WAL active (${redisMode}). Provision DATABASE_URL + UPSTASH_REDIS_REST_URL for multi-instance distributed mode.`,
  };
}

export interface CloudInfraReadinessReport {
  zeroVpsReadiness: 'READY' | 'BLOCKED' | 'LOCAL_DEV_ONLY';
  isServerlessRuntime: boolean;
  cloudBindings: {
    postgres: 'CONFIGURED' | 'BLOCKED';
    redis: 'CONFIGURED' | 'BLOCKED';
    cronSecret: 'CONFIGURED' | 'BLOCKED';
    vapidEnvKeys: 'CONFIGURED' | 'BLOCKED';
    cloudflareWrangler: 'CONFIGURED' | 'BLOCKED';
  };
  zeroVpsBlockers: string[];
}

export function inspectCloudInfraReadiness(
  rootDir = process.cwd(),
): CloudInfraReadinessReport {
  const isServerlessRuntime = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  const pgConfigured = isPostgresConfigured();
  const { redisConfigured } = resolveRedisMode();
  const cronSecretConfigured = Boolean(process.env.CRON_SECRET?.trim());
  const vapidEnvConfigured = Boolean(
    process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim(),
  );

  let wranglerOk = false;
  const blockers: string[] = [];
  if (!pgConfigured) {
    blockers.push('DATABASE_URL/POSTGRES_URL not provisioned (BLOCKED for multi-instance serverless persistence)');
  }
  if (!redisConfigured) {
    blockers.push('UPSTASH_REDIS_REST_URL/TOKEN not provisioned (BLOCKED for distributed lock & rate-limit)');
  }
  if (!cronSecretConfigured) {
    blockers.push('CRON_SECRET not set (BLOCKED for authenticated external Cloudflare/Vercel Cron triggers)');
  }
  if (!vapidEnvConfigured) {
    blockers.push('VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY env keys not set (falling back to DB/local keys)');
  }

  const wranglerPath = path.resolve(rootDir, 'cloudflare/wrangler.toml');
  if (fs.existsSync(wranglerPath)) {
    const raw = fs.readFileSync(wranglerPath, 'utf8');
    const hasPlaceholderOrigin = /your-omnisent-app\.vercel\.app/i.test(raw);
    const hasPlaceholderD1 = /REPLACE_WITH_D1_DATABASE_ID/i.test(raw);
    const hasPlaceholderKv = /REPLACE_WITH_KV_NAMESPACE_ID/i.test(raw);
    if (hasPlaceholderOrigin) {
      blockers.push('cloudflare/wrangler.toml contains placeholder APP_ORIGIN');
    }
    if (hasPlaceholderD1) {
      blockers.push('cloudflare/wrangler.toml contains REPLACE_WITH_D1_DATABASE_ID');
    }
    if (hasPlaceholderKv) {
      blockers.push('cloudflare/wrangler.toml contains REPLACE_WITH_KV_NAMESPACE_ID');
    }
    wranglerOk = !hasPlaceholderOrigin && !hasPlaceholderD1 && !hasPlaceholderKv;
  } else {
    blockers.push('cloudflare/wrangler.toml is missing');
  }

  const allCloudBindingsConfigured =
    pgConfigured && redisConfigured && cronSecretConfigured && vapidEnvConfigured && wranglerOk;

  const zeroVpsReadiness: CloudInfraReadinessReport['zeroVpsReadiness'] = allCloudBindingsConfigured
    ? 'READY'
    : isServerlessRuntime
      ? 'BLOCKED'
      : 'LOCAL_DEV_ONLY';

  return {
    zeroVpsReadiness,
    isServerlessRuntime,
    cloudBindings: {
      postgres: pgConfigured ? 'CONFIGURED' : 'BLOCKED',
      redis: redisConfigured ? 'CONFIGURED' : 'BLOCKED',
      cronSecret: cronSecretConfigured ? 'CONFIGURED' : 'BLOCKED',
      vapidEnvKeys: vapidEnvConfigured ? 'CONFIGURED' : 'BLOCKED',
      cloudflareWrangler: wranglerOk ? 'CONFIGURED' : 'BLOCKED',
    },
    zeroVpsBlockers: blockers,
  };
}

