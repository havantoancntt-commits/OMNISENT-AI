# Database Persistence, Schema v4 & Retention Guide — OMNISENT-AI

## 1. Local & Serverless Persistence Topology

OMNISENT AI uses a dual-engine persistence model controlled via `server/db.ts`, `server/dbAdapter.ts`, and `server/pgRepository.ts`:
- **Local / Single-Node Primary (`node:sqlite` WAL)**: Stored at `.data/omnisent.db` or `$OMNISENT_DATA_DIR/omnisent.db` with `WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `busy_timeout = 5000`, corruption quarantine (`openDatabaseWithRecovery()`), and `BEGIN IMMEDIATE` atomic transactions (`runInTransaction()`).
- **Managed Serverless PostgreSQL (Supabase / Neon via `DATABASE_URL`)**: Parameterized `pg.Pool`, schema migrations (`server/migrations/postgres/001–004`), cold-start hydration (`ensureColdStartHydratedOnce`), and write-through replication (`enqueuePgSync`).
- **Cloudflare D1 Edge Telemetry (`cloudflare/d1_schema.sql`)**: Optional lightweight SQLite-at-the-edge store recording Worker cron execution history, daily usage metrics, and cached task snapshots.

---

## 2. Schema Migrations (`v1` -> `v4`)

### PostgreSQL (`server/migrations/postgres/`)
1. `001_initial.sql` (+ `001_rollback.sql`): Core trading & ledger tables (`portfolio_state`, `positions`, `orders`, `order_state_events`, `risk_config`, `auto_execution_config`, `auto_execution_state`, `auto_jobs`, `emergency_stop_state`, `auth_credentials`, `exchanges`, `audit_logs`, `schema_migrations`).
2. `002_sessions_and_audit_immutability.sql`: Persistent `auth_sessions` and `reject_audit_mutation()` append-only trigger on `audit_logs`.
3. `003_audit_hash_chain_and_sync.sql`: SHA-256 `prev_hash`/`record_hash` ledger chaining on `audit_logs` and full snapshot sync helpers.
4. `004_always_on_cloud_engine.sql`: Zero-VPS Always-On tables + **Row Level Security (RLS)** enabled across sensitive & cloud tables:
   - `user_settings` — Per-actor persisted preferences JSON (`preferences_json`), synced via `GET/PUT /api/settings/user`.
   - `ai_tasks` — Recurring scheduled tasks (`WHALE_ONCHAIN_POLL`, `MARKET_SCAN_DEEP`, `PORTFOLIO_RECONCILE`, `AI_SIGNAL_PIPELINE`, `RETENTION_PRUNE`) with cron expression, `interval_sec`, `enabled`, `next_run_at_utc`, `last_status`.
   - `ai_task_queue` — Deduplicated task execution queue (`idempotency_key UNIQUE`, `status`, `retry_count`, `max_retries`, `next_retry_at_utc`, `locked_by`, `lock_expires_at_utc`, `DEAD_LETTER` terminal state).
   - `ai_results` — AI & scanner analytical outputs with explicit TTL (`expires_at_utc`).
   - `system_events` — Materialized significant events (whale alerts, AI signals, lockouts) deduplicated via `dedupe_key`.
   - `execution_logs` — Cloud runner cycle telemetry (`runner_id`, `status`, `duration_ms`, `api_calls_used`).
   - `usage_metrics` — Daily Free-First quota counters (`metric_date`, `scope`, `ai_calls_count`, `exchange_probes_count`, `push_sent_count`, `db_writes_count`, `estimated_units`).
   - `web_push_subscriptions` — Browser/Android push endpoints (`endpoint UNIQUE`, `p256dh`, `auth_secret`, `enabled`, `failure_count`, auto-deactivated at `>= 3` permanent failures).

---

## 3. Data Integrity, Deduplication, RLS & Storage Control

- **Idempotency & Deduplication**:
  - `ai_task_queue.idempotency_key` (`UNIQUE`) prevents duplicate task enqueueing across overlapping Cloud Cron invocations.
  - `system_events.dedupe_key` (`UNIQUE` partial index in Postgres / `UNIQUE` in SQLite & D1) suppresses repeated alerts for the same signal/whale event.
- **Stale Lock Recovery**: Queue items locked by crashed serverless invocations automatically expire after `lock_expires_at_utc` (`> 120s`) and return to retryable state or move to `DEAD_LETTER` after `max_retries`.
- **Retention & Cost Guardrails**:
  - Automated `RETENTION_PRUNE` task (and manual/cron pruning via `pruneCloudRetention()`) deletes expired `ai_results` (`expires_at_utc < NOW()`) and historical `execution_logs` / `system_events` / finished queue entries older than `7 days` (`retentionDays`), keeping Supabase/D1 storage well inside free-tier limits.
- **Row Level Security (RLS)**:
  - `004_always_on_cloud_engine.sql` executes `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` on `user_settings`, `ai_tasks`, `ai_task_queue`, `ai_results`, `system_events`, `execution_logs`, `usage_metrics`, `web_push_subscriptions`, `auth_credentials`, `auth_sessions`, and `exchange_registry`. Backend `pg.Pool` / Supabase `service_role` retains authenticated backend access while blocking anonymous PostgREST table reads.
- **Backup Strategy**:
  - Local SQLite automatically generates `.bak.<timestamp>` backups prior to legacy upgrades and quarantines corrupted images cleanly.
  - Production PostgreSQL should enable Supabase/Neon automated daily snapshots alongside `POST /api/admin/db/sync` ledger snapshots.
