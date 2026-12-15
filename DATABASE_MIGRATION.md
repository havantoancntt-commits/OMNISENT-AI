# Database Architecture & Migration Guide

## 1. Storage Backends & Honest Runtime Modes

`server/dbAdapter.ts` exports `resolveStorageBackendStatus()` surfaced via `/api/health`:

1. **`SQLITE_WAL` (Local Development / Single-Node Default)**:
   - Active when `DATABASE_URL` is absent.
   - Uses Node built-in `node:sqlite` (`DatabaseSync`) with WAL mode, `busy_timeout = 5000`, `foreign_keys = ON`, `cache_size = -16000`, automatic corrupt-header/orphaned-WAL quarantine (`openDatabaseWithRecovery()`), and `TRUNCATE` checkpoints on graceful shutdown.
   - `multiInstanceSafe: false`.
2. **`POSTGRES_POOL` (Managed External PostgreSQL)**:
   - Activated when `DATABASE_URL` (`postgres://...` / `postgresql://...`) connects cleanly via real `pg.Pool` (`verifyPostgresConnection()`).
   - `multiInstanceSafe: true` **only when combined with `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`**.
3. **`POSTGRES_UNREACHABLE_SQLITE_FALLBACK` (Fail-Safe Degraded State)**:
   - Reported honestly if `DATABASE_URL` is set but unreachable or TLS fails; `postgresPoolReady: true`, `postgresConnected: false`, `postgresError: "<sanitized>"`, while SQLite continues locally without crashing.

---

## 2. Versioned Schema Migrations

### SQLite (`server/db.ts` & `server/migrations/sqlite/`)
- `schema_migrations` tracks applied versions (`1 -> 4`):
  - **v1 (`001_v2_enterprise_schema.sql`)**: Core portfolio, positions, orders, signals, exchange vault, audit_logs, order_state_events, pnl_history, regime_memories, auto_jobs, auto_execution_state, emergency_stop_state, auth_credentials, and 10 operational indexes.
  - **v2 (in-process `db.ts`)**: Adds `auth_sessions` (`token_hash`, `actor`, `role`, `expires_at_ms` + `idx_auth_sessions_exp`) and strict immutability triggers:
    - `trg_audit_logs_immutable_update` & `trg_audit_logs_immutable_delete` (aborts UPDATE/DELETE on `audit_logs`)
    - `trg_order_state_events_immutable_update` (aborts UPDATE on `order_state_events`)
  - **v3 (in-process `db.ts`)**: Adds `prev_hash`, `record_hash`, and `idx_audit_logs_hash` on `audit_logs`, sealing existing rows with deterministic SHA-256 hash chaining (`GENESIS` -> sequential chain) and keeping append-only triggers enforced.
  - **v4 (`004_always_on_cloud_engine` in `db.ts`)**: Adds `user_settings`, `ai_tasks`, `ai_task_queue`, `ai_results`, `system_events` (dedupe index), `execution_logs`, `usage_metrics`, and `web_push_subscriptions` for Zero-VPS autonomous cloud execution and PWA background push delivery.

### PostgreSQL (`server/migrations/postgres/` & `server/pgRepository.ts`)
- Executed atomically inside a single outer `withPostgresTransaction()` via `applyPostgresMigrations()` / `runPostgresMigrationsOnClient()` (`stripOuterTransactionSql()` removes standalone per-file `BEGIN;`/`COMMIT;` statements to prevent premature commit or nested transaction errors), triggerable manually via `POST /api/admin/db/migrate`:
  - `001_initial.sql`: Relational schema matching core trading, risk, audit, vault, and auto-job tables + constraints.
  - `002_sessions_and_audit_immutability.sql`: Creates `auth_sessions` table + expiry index and installs `reject_audit_mutation()` `BEFORE UPDATE OR DELETE` trigger on `audit_logs`.
  - `003_audit_hash_chain_and_sync.sql`: Adds `regime_memories` table + indexes, `orders.lifecycle_state`, `positions.initial_stop_loss`, and `audit_logs.prev_hash` / `record_hash` hash-chain columns.
  - `004_always_on_cloud_engine.sql`: Adds `user_settings`, `ai_tasks`, `ai_task_queue`, `ai_results`, `system_events`, `execution_logs`, `usage_metrics`, `web_push_subscriptions` and enables Row Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) across 11 sensitive/cloud tables.
  - Rollback scripts (`001_rollback.sql`, `002_rollback.sql`, `003_rollback.sql`, `004_rollback.sql`): Reversal DDL scripts for staging/CI rollback drills.
- **Dual-Persistence & Serverless Cold-Hydration (`server/pgRepository.ts`)**:
  - When `DATABASE_URL` is configured, startup & cold-start `/api` middleware run `hydrateSqliteFromPostgres()` (seeding empty Postgres from initial defaults or restoring persisted PG state into local SQLite WAL), while mutations enqueue transactional parameterized `$1, $2...` write-through jobs (`openPositionAtomically`, `closePositionAtomically`, `resetTradingSession`, credentials, sessions, audit logs, live arm state, and regime memories).
  - `/api/health` surfaces `database.pgSync` diagnostics (`pendingJobs`, `completedJobs`, `failedJobs`, `hydratedFromPg`, `lastSyncUtc`, `lastSyncError`), and `POST /api/admin/db/sync` (`SYSTEM_ADMIN`) flushes pending replication & executes full snapshot reconciliation.

---

## 3. Operational Backup & Restore

- **SQLite Backup**: Run `PRAGMA wal_checkpoint(TRUNCATE);` cleanly (or copy `omnisent.db` while process is stopped / via SQLite `.backup`). Automatic pre-migration snapshots (`*.bak.v*`) and corruption quarantines (`*.corrupt.*`) are capped at the latest 2 generations.
- **PostgreSQL Backup & Restore (Staging / Production)**:
  - Logical snapshot: `pg_dump "$DATABASE_URL" --format=custom --no-owner --file=omnisent_$(date -u +%Y%m%dT%H%M%SZ).dump`
  - Point-in-time restore: `pg_restore --clean --if-exists --dbname="$DATABASE_URL" omnisent_*.dump`
- **Verification Scope Note**: All SQL generation, transaction boundaries (`BEGIN`/`COMMIT`/`ROLLBACK`), nested-transaction stripping (`stripOuterTransactionSql`), cold hydration, and snapshot push flows in `server/dbAdapter.ts` and `server/pgRepository.ts` are verified via mock-client integration tests; end-to-end execution against a live external PostgreSQL cluster requires provisioning `DATABASE_URL` in staging.
