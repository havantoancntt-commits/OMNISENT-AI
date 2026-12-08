interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  run<T = unknown>(): Promise<{ success: boolean; results?: T[] }>;
  all<T = unknown>(): Promise<{ success: boolean; results: T[] }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

interface ScheduledController {
  cron: string;
  scheduledTime: number;
}

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface Env {
  APP_ORIGIN: string;
  CRON_SECRET: string;
  CLOUD_MAX_BATCH?: string;
  OMNISENT_D1?: D1Database;
  CACHE_KV?: KVNamespace;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function dispatchCloudCronWithRetry(env: Env, triggerLabel: string): Promise<{
  ok: boolean;
  httpStatus: number;
  durationMs: number;
  body: Record<string, unknown> | null;
  error: string | null;
}> {
  const origin = (env.APP_ORIGIN || '').replace(/\/+$/g, '');
  if (!origin || !origin.startsWith('https://')) {
    return {
      ok: false,
      httpStatus: 0,
      durationMs: 0,
      body: null,
      error: 'APP_ORIGIN must be configured with an HTTPS backend URL.',
    };
  }

  const maxBatch = Math.max(1, Math.min(8, Number(env.CLOUD_MAX_BATCH || 4) || 4));
  const startedMs = Date.now();
  let lastStatus = 0;
  let lastErr: string | null = null;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const resp = await fetch(`${origin}/api/cloud/cron`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cron-secret': env.CRON_SECRET || '',
          'x-cloud-runner': 'CLOUDFLARE_CRON',
          'x-trigger-label': triggerLabel,
        },
        body: JSON.stringify({ maxBatch }),
        signal: AbortSignal.timeout(15_000),
      });
      lastStatus = resp.status;
      const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
      if (resp.ok) {
        return {
          ok: true,
          httpStatus: resp.status,
          durationMs: Date.now() - startedMs,
          body,
          error: null,
        };
      }
      lastErr = `Backend HTTP ${resp.status}`;
      if (resp.status < 500) break; // Do not retry 4xx auth/validation errors
    } catch (err) {
      lastErr = err instanceof Error ? err.message.slice(0, 160) : 'Worker fetch timeout';
    }
    if (attempt === 1) {
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  return {
    ok: false,
    httpStatus: lastStatus,
    durationMs: Date.now() - startedMs,
    body: null,
    error: lastErr,
  };
}

async function recordEdgeTelemetry(
  env: Env,
  runnerId: string,
  outcome: Awaited<ReturnType<typeof dispatchCloudCronWithRetry>>,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const metricDate = nowIso.slice(0, 10);

  if (env.CACHE_KV && outcome.ok && outcome.body) {
    try {
      await env.CACHE_KV.put(
        'omnisent:latest_cron_status',
        JSON.stringify({
          runnerId,
          syncedAtUtc: nowIso,
          durationMs: outcome.durationMs,
          cycleResult: outcome.body.cycleResult ?? null,
          cloudStatus: outcome.body.cloudStatus ?? null,
        }),
        { expirationTtl: 3600 },
      );
    } catch {
      // Non-fatal KV failure
    }
  }

  if (env.OMNISENT_D1) {
    try {
      const logId = `CF-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const status = outcome.ok ? 'SUCCESS' : 'FAILED';
      const msg = outcome.ok
        ? `Cloudflare cron dispatched cleanly (${outcome.durationMs}ms).`
        : outcome.error || `HTTP ${outcome.httpStatus}`;
      await env.OMNISENT_D1.prepare(
        `INSERT INTO execution_logs (id, runner_id, status, http_status, duration_ms, message, created_at_utc)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(logId, runnerId, status, outcome.httpStatus, outcome.durationMs, msg.slice(0, 220), nowIso)
        .run();

      await env.OMNISENT_D1.prepare(
        `INSERT INTO usage_metrics (metric_date, worker_runs_count, backend_calls_count, kv_writes_count, updated_at_utc)
         VALUES (?, 1, 1, 1, ?)
         ON CONFLICT(metric_date) DO UPDATE SET
           worker_runs_count = worker_runs_count + 1,
           backend_calls_count = backend_calls_count + 1,
           kv_writes_count = kv_writes_count + 1,
           updated_at_utc = excluded.updated_at_utc`,
      )
        .bind(metricDate, nowIso)
        .run();
    } catch {
      // Non-fatal D1 failure
    }
  }
}

export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: WorkerExecutionContext): Promise<void> {
    const runnerId = `CF-CRON-${controller.scheduledTime || Date.now()}`;
    const outcome = await dispatchCloudCronWithRetry(env, controller.cron || '*/5 * * * *');
    ctx.waitUntil(recordEdgeTelemetry(env, runnerId, outcome));
  },

  async fetch(request: Request, env: Env, ctx: WorkerExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json({
        status: 'OK',
        worker: 'omnisent-ai-cron-worker',
        appOriginConfigured: Boolean(env.APP_ORIGIN && env.APP_ORIGIN.startsWith('https://')),
        cronSecretConfigured: Boolean(env.CRON_SECRET),
        d1Bound: Boolean(env.OMNISENT_D1),
        kvBound: Boolean(env.CACHE_KV),
        utc: new Date().toISOString(),
      });
    }

    if (url.pathname === '/status') {
      const cached = env.CACHE_KV ? await env.CACHE_KV.get('omnisent:latest_cron_status') : null;
      return Response.json({
        ok: true,
        cached: cached ? JSON.parse(cached) : null,
      });
    }

    if (url.pathname === '/cron' && request.method === 'POST') {
      const supplied = request.headers.get('x-cron-secret') || '';
      if (!env.CRON_SECRET || !timingSafeEqualStr(env.CRON_SECRET, supplied)) {
        return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
      }
      const outcome = await dispatchCloudCronWithRetry(env, 'MANUAL_WORKER_FETCH');
      ctx.waitUntil(recordEdgeTelemetry(env, `CF-MANUAL-${Date.now()}`, outcome));
      return Response.json(outcome, { status: outcome.ok ? 200 : 502 });
    }

    return Response.json({ ok: false, error: 'Not Found' }, { status: 404 });
  },
};
