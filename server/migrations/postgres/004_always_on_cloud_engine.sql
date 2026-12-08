-- PostgreSQL Production Migration v4: Zero-VPS Always-On Cloud Engine, Task Queue, Usage Quota & Web Push

BEGIN;

CREATE TABLE IF NOT EXISTS user_settings (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  preferences_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  priority INTEGER NOT NULL DEFAULT 5,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  next_run_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_run_at_utc TIMESTAMPTZ,
  last_status TEXT NOT NULL DEFAULT 'IDLE',
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_ai_tasks_due ON ai_tasks (enabled, next_run_at_utc);

CREATE TABLE IF NOT EXISTS ai_task_queue (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  task_type TEXT NOT NULL,
  idempotency_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  priority INTEGER NOT NULL DEFAULT 5,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  next_retry_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_by TEXT,
  lock_expires_at_utc TIMESTAMPTZ,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at_utc TIMESTAMPTZ,
  completed_at_utc TIMESTAMPTZ,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_pg_ai_queue_status ON ai_task_queue (status, priority, next_retry_at_utc);

CREATE TABLE IF NOT EXISTS ai_results (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  queue_id TEXT,
  task_type TEXT NOT NULL,
  symbol TEXT NOT NULL,
  verdict TEXT NOT NULL,
  confidence_score DOUBLE PRECISION,
  summary_text TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at_utc TIMESTAMPTZ NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_ai_results_created ON ai_results (created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_pg_ai_results_exp ON ai_results (expires_at_utc);

CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key TEXT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_system_events_created ON system_events (created_at_utc DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_system_events_dedupe ON system_events (dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS execution_logs (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  queue_id TEXT,
  runner_id TEXT NOT NULL,
  status TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  api_calls_used INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_execution_logs_created ON execution_logs (created_at_utc DESC);

CREATE TABLE IF NOT EXISTS usage_metrics (
  metric_date TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'global',
  ai_calls_count INTEGER NOT NULL DEFAULT 0,
  exchange_probes_count INTEGER NOT NULL DEFAULT 0,
  push_sent_count INTEGER NOT NULL DEFAULT 0,
  db_writes_count INTEGER NOT NULL DEFAULT 0,
  estimated_units DOUBLE PRECISION NOT NULL DEFAULT 0,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  failure_count INTEGER NOT NULL DEFAULT 0,
  last_delivered_at_utc TIMESTAMPTZ,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_push_subs_enabled ON web_push_subscriptions (enabled, updated_at_utc DESC);

-- Enable Row Level Security (Supabase / PostgREST Defense-in-Depth):
-- Backend pg.Pool / service_role bypasses RLS or runs privileged; anonymous public PostgREST access stays denied.
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_task_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE execution_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE web_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE exchange_registry ENABLE ROW LEVEL SECURITY;

INSERT INTO schema_migrations (version, name) VALUES (4, '004_always_on_cloud_engine')
ON CONFLICT (version) DO NOTHING;

COMMIT;
