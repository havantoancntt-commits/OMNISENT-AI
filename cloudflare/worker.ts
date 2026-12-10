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
  if (!origin || !origin.startsWith('https://') || origin.includes('your-omnisent-app')) {
    return {
      ok: false,
      httpStatus: 0,
      durationMs: 0,
      body: null,
      error: 'BLOCKED: APP_ORIGIN must be configured with a real deployed HTTPS backend URL (non-placeholder).',
    };
  }
  if (!env.CRON_SECRET || !env.CRON_SECRET.trim()) {
    return {
      ok: false,
      httpStatus: 0,
      durationMs: 0,
      body: null,
      error: 'BLOCKED: CRON_SECRET secret is missing from Cloudflare Worker environment.',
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

      const cloudStatus = (outcome.body?.cloudStatus ?? null) as {
        tasks?: Array<{
          id?: string;
          taskType?: string;
          symbol?: string;
          exchange?: string;
          scheduleCron?: string;
          enabled?: boolean;
          lastRunAtUtc?: string | null;
          lastStatus?: string;
          updatedAtUtc?: string;
        }>;
        recentResults?: Array<{
          id?: string;
          taskId?: string;
          taskType?: string;
          symbol?: string;
          verdict?: string;
          confidenceScore?: number | null;
          summaryText?: string;
          expiresAtUtc?: string;
          createdAtUtc?: string;
        }>;
        recentEvents?: Array<{
          id?: string;
          eventType?: string;
          severity?: string;
          source?: string;
          title?: string;
          details?: string;
          dedupeKey?: string | null;
          createdAtUtc?: string;
        }>;
      } | null;

      if (cloudStatus && Array.isArray(cloudStatus.tasks)) {
        for (const t of cloudStatus.tasks.slice(0, 8)) {
          if (!t.id || !t.taskType) continue;
          await env.OMNISENT_D1.prepare(
            `INSERT OR REPLACE INTO ai_tasks (
               id, task_type, symbol, exchange, schedule_cron, enabled, last_run_at_utc, last_status, updated_at_utc
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
            .bind(
              t.id,
              t.taskType,
              t.symbol ?? 'BTC/USDT',
              t.exchange ?? 'Binance',
              t.scheduleCron ?? '*/5 * * * *',
              t.enabled ? 1 : 0,
              t.lastRunAtUtc ?? null,
              t.lastStatus ?? 'IDLE',
              t.updatedAtUtc ?? nowIso,
            )
            .run();
        }
      }

      if (cloudStatus && Array.isArray(cloudStatus.recentResults)) {
        for (const r of cloudStatus.recentResults.slice(0, 5)) {
          if (!r.id || !r.taskId || !r.taskType) continue;
          await env.OMNISENT_D1.prepare(
            `INSERT OR IGNORE INTO ai_results (
               id, task_id, task_type, symbol, verdict, confidence_score, summary_text, expires_at_utc, created_at_utc
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
            .bind(
              r.id,
              r.taskId,
              r.taskType,
              r.symbol ?? 'BTC/USDT',
              r.verdict ?? 'NOMINAL',
              r.confidenceScore ?? null,
              (r.summaryText ?? '').slice(0, 400),
              r.expiresAtUtc ?? nowIso,
              r.createdAtUtc ?? nowIso,
            )
            .run();
        }
      }

      if (cloudStatus && Array.isArray(cloudStatus.recentEvents)) {
        for (const ev of cloudStatus.recentEvents.slice(0, 5)) {
          if (!ev.id || !ev.eventType) continue;
          await env.OMNISENT_D1.prepare(
            `INSERT OR IGNORE INTO system_events (
               id, event_type, severity, source, title, details, dedupe_key, created_at_utc
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
            .bind(
              ev.id,
              ev.eventType,
              ev.severity ?? 'INFO',
              ev.source ?? 'CLOUDFLARE_CRON',
              (ev.title ?? '').slice(0, 200),
              (ev.details ?? '').slice(0, 400),
              ev.dedupeKey ?? null,
              ev.createdAtUtc ?? nowIso,
            )
            .run();
        }
      }

      if (!outcome.ok) {
        const failEvId = `CF-EV-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        await env.OMNISENT_D1.prepare(
          `INSERT OR IGNORE INTO system_events (
             id, event_type, severity, source, title, details, dedupe_key, created_at_utc
           ) VALUES (?, 'CLOUD_CRON_DISPATCH_FAILED', 'CRITICAL', 'CLOUDFLARE_CRON', ?, ?, ?, ?)`,
        )
          .bind(
            failEvId,
            `Cloudflare Cron dispatch failed (HTTP ${outcome.httpStatus})`,
            msg.slice(0, 220),
            `CF-FAIL-${metricDate}-${outcome.httpStatus}`,
            nowIso,
          )
          .run();
      }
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
      const origin = (env.APP_ORIGIN || '').trim().replace(/\/+$/g, '');
      const appOriginConfigured = Boolean(
        origin && origin.startsWith('https://') && !origin.includes('your-omnisent-app'),
      );
      const cronSecretConfigured = Boolean(env.CRON_SECRET && env.CRON_SECRET.trim());
      const d1Bound = Boolean(env.OMNISENT_D1);
      const kvBound = Boolean(env.CACHE_KV);

      const d1Probe: { ok: boolean; latencyMs: number | null; error: string | null } = {
        ok: false,
        latencyMs: null,
        error: d1Bound ? null : 'D1 binding not configured',
      };
      if (env.OMNISENT_D1) {
        const t0 = Date.now();
        try {
          const res = await env.OMNISENT_D1.prepare('SELECT 1 AS ok').all();
          d1Probe.latencyMs = Math.max(1, Date.now() - t0);
          d1Probe.ok = Boolean(res?.success !== false);
          if (!d1Probe.ok) d1Probe.error = 'D1 SELECT 1 returned unsuccessful status';
        } catch (err) {
          d1Probe.latencyMs = Math.max(1, Date.now() - t0);
          d1Probe.error = err instanceof Error ? err.message.slice(0, 140) : 'D1 probe failed';
        }
      }

      const kvProbe: { ok: boolean; latencyMs: number | null; error: string | null } = {
        ok: false,
        latencyMs: null,
        error: kvBound ? null : 'KV binding not configured',
      };
      if (env.CACHE_KV) {
        const t0 = Date.now();
        const probeToken = `ok:${Date.now()}`;
        try {
          await env.CACHE_KV.put('omnisent:health_probe', probeToken, { expirationTtl: 120 });
          const readBack = await env.CACHE_KV.get('omnisent:health_probe');
          kvProbe.latencyMs = Math.max(1, Date.now() - t0);
          kvProbe.ok = readBack === probeToken;
          if (!kvProbe.ok) kvProbe.error = 'KV read-after-write mismatch';
        } catch (err) {
          kvProbe.latencyMs = Math.max(1, Date.now() - t0);
          kvProbe.error = err instanceof Error ? err.message.slice(0, 140) : 'KV probe failed';
        }
      }

      const backendProbe: {
        ok: boolean;
        httpStatus: number | null;
        latencyMs: number | null;
        backendStatus: string | null;
        error: string | null;
      } = {
        ok: false,
        httpStatus: null,
        latencyMs: null,
        backendStatus: null,
        error: appOriginConfigured ? null : 'APP_ORIGIN placeholder or non-HTTPS',
      };
      if (appOriginConfigured) {
        const t0 = Date.now();
        try {
          const resp = await fetch(`${origin}/api/health`, {
            method: 'GET',
            signal: AbortSignal.timeout(4000),
          });
          backendProbe.httpStatus = resp.status;
          backendProbe.latencyMs = Math.max(1, Date.now() - t0);
          const payload = (await resp.json().catch(() => null)) as { status?: string } | null;
          backendProbe.backendStatus = typeof payload?.status === 'string' ? payload.status : null;
          backendProbe.ok = resp.ok && Boolean(payload && payload.status === 'OK');
          if (!backendProbe.ok) {
            backendProbe.error = `Backend /api/health HTTP ${resp.status}`;
          }
        } catch (err) {
          backendProbe.latencyMs = Math.max(1, Date.now() - t0);
          backendProbe.error = err instanceof Error ? err.message.slice(0, 140) : 'Backend /api/health unreachable';
        }
      }

      const allBound = appOriginConfigured && cronSecretConfigured && d1Bound && kvBound;
      const allProbesHealthy = d1Probe.ok && kvProbe.ok && backendProbe.ok;
      const readiness: 'READY' | 'DEGRADED' | 'BLOCKED' = !allBound
        ? 'BLOCKED'
        : allProbesHealthy
          ? 'READY'
          : 'DEGRADED';

      return Response.json({
        status: readiness,
        zeroVpsReadiness: readiness,
        worker: 'omnisent-ai-cron-worker',
        appOriginConfigured,
        cronSecretConfigured,
        d1Bound,
        kvBound,
        probes: {
          d1: d1Probe,
          kv: kvProbe,
          backend: backendProbe,
        },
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
