-- Cloudflare D1 Schema (SQLite Edge) for OMNISENT AI Cron Worker Bridge
-- Mirrors core Always-On scheduler telemetry, queue state, results, and quota metrics.

CREATE TABLE IF NOT EXISTS ai_tasks (
  id TEXT PRIMARY KEY,
  task_type TEXT NOT NULL,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL,
  schedule_cron TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at_utc TEXT,
  last_status TEXT NOT NULL DEFAULT 'IDLE',
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_task_queue (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  task_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  created_at_utc TEXT NOT NULL,
  completed_at_utc TEXT,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS ai_results (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  task_type TEXT NOT NULL,
  symbol TEXT NOT NULL,
  verdict TEXT NOT NULL,
  confidence_score REAL,
  summary_text TEXT NOT NULL,
  expires_at_utc TEXT NOT NULL,
  created_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  created_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS execution_logs (
  id TEXT PRIMARY KEY,
  runner_id TEXT NOT NULL,
  status TEXT NOT NULL,
  http_status INTEGER,
  duration_ms INTEGER NOT NULL,
  message TEXT NOT NULL,
  created_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_metrics (
  metric_date TEXT PRIMARY KEY,
  worker_runs_count INTEGER NOT NULL DEFAULT 0,
  backend_calls_count INTEGER NOT NULL DEFAULT 0,
  kv_writes_count INTEGER NOT NULL DEFAULT 0,
  updated_at_utc TEXT NOT NULL
);
