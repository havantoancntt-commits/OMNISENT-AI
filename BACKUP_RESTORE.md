# OMNISENT AI — Backup & Restore Procedures

## 1. Persistent Data Domains
| Store | Authority in Production | Backup Mechanism | Restore Method |
|---|---|---|---|
| **PostgreSQL** (`DATABASE_URL`) | Primary authoritative relational ledger (`positions`, `orders`, `audit_logs`, `app_state`, `user_settings`, `ai_tasks`, `web_push_subscriptions`, etc.) | Provider PITR (Neon/Supabase) + automated logical `pg_dump` | PITR branch restore or `psql` restore + `schema_migrations` verification |
| **Upstash Redis** | Ephemeral distributed locks, sessions, rate-limit counters, short-TTL HTTP idempotency cache | No backup needed; reconstructible runtime cache | Re-provision Upstash Redis REST credentials; sessions re-authenticate |
| **Cloudflare D1 / KV** | Edge cron telemetry mirror (`execution_logs`, `ai_tasks`, `ai_results`, `system_events`, `usage_metrics`) | `wrangler d1 export` | `wrangler d1 execute` or backend cron re-hydration |
| **SQLite WAL** (`.data/omnisent.db` local / `/tmp/omnisent-data` serverless) | Local Node primary OR serverless ephemeral warm cache hydrated from PostgreSQL | Pre-migration automatic SQLite copy + `VACUUM INTO` | File restore (`-wal`/`-shm` cleaned) or `pushSqliteSnapshotToPostgres` |
| **Workspace Settings Snapshot** | Portable signed configuration (`riskConfig`, `autoExecutionConfig`, notification prefs) | `GET /api/sync/workspace-export` (SHA-256 `integrityHash`) | `POST /api/sync/workspace-import` (enforces SHA-256 + `enabled: false`) |

---

## 2. Automated PostgreSQL Backup (`pg_dump`)
Run on a secure CI/scheduled backup runner (never commit database dumps to git):

```bash
export BACKUP_FILE="omnisent_pg_$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump "$DATABASE_URL" \
  --format=custom \
  --no-owner \
  --no-acl \
  --file="$BACKUP_FILE"

sha256sum "$BACKUP_FILE" > "${BACKUP_FILE}.sha256"
```

### Verify Backup Integrity (Dry-Run Restore Test)
```bash
sha256sum -c "${BACKUP_FILE}.sha256"
pg_restore --list "$BACKUP_FILE" > /dev/null
```

---

## 3. PostgreSQL Restore Procedure
1. **Pause Autonomous Execution & Cron** (trigger `/api/emergency-stop` or pause Cloudflare/Vercel Cron triggers temporarily).
2. **Restore into Target Database**:
   ```bash
   # Target a clean staging/recovery PostgreSQL database first
   pg_restore \
     --dbname="$TARGET_DATABASE_URL" \
     --clean \
     --if-exists \
     --no-owner \
     --no-acl \
     "$BACKUP_FILE"
   ```
3. **Verify Schema Version & Audit Hash Chain**:
   - Confirm `SELECT MAX(version) FROM schema_migrations;` returns `4`.
   - Call `GET /api/audit-logs/verify` (or `/api/health?probe=1`) after switching `DATABASE_URL` to confirm `audit_logs` cryptographic hash chain integrity passes (`chainValid: true`).
4. **Hydrate Running Node / Serverless Cache**:
   - Trigger `POST /api/admin/db/migrate-pg` if migrating a fresh database, then allow serverless cold-start hydration (`ensureColdStartHydratedOnce`) or restart service instances cleanly.

---

## 4. Schema Migration Rollback (`server/migrations/postgres/`)
Forward migrations (`001`–`004`) have explicit rollback scripts:
- `001_initial.sql` <-> `001_rollback.sql`
- `002_sessions_and_audit_immutability.sql` <-> `002_rollback.sql`
- `003_audit_hash_chain_and_sync.sql` <-> `003_rollback.sql`
- `004_always_on_cloud_engine.sql` <-> `004_rollback.sql`

> **Warning**: `001_rollback.sql` drops primary tables — only execute against disposable/staging databases or after verified dump retention.

---

## 5. Signed Workspace Configuration Backup & Restore
1. **Export (`SYSTEM_ADMIN`)**:
   ```bash
   curl -sS "$APP_ORIGIN/api/sync/workspace-export" \
     -H "Authorization: Bearer $ADMIN_TOKEN" > workspace-snapshot.json
   ```
2. **Restore (`SYSTEM_ADMIN`)**:
   ```bash
   curl -sS -X POST "$APP_ORIGIN/api/sync/workspace-import" \
     -H "Authorization: Bearer $ADMIN_TOKEN" \
     -H "Content-Type: application/json" \
     -d @workspace-snapshot.json
   ```
   - Server validates SHA-256 `integrityHash` (rejects tampered files with HTTP `400 INTEGRITY_MISMATCH`) and restores `autoExecutionConfig` with `enabled: false` (safe paused posture).

---

## 6. Local SQLite Pre-Migration & Warm Backup
When running persistent local Node (`npm run dev` / `npm start`):
- SQLite runs in `WAL` mode under `.data/omnisent.db` (or `OMNISENT_DATA_DIR`).
- Never copy `.db` mid-write without flushing WAL; use SQLite online backup (`VACUUM INTO 'backup.db';`) or call `checkpointDatabase('TRUNCATE')` prior to file snapshot.
- Do **NOT** rely on `/tmp/omnisent-data/omnisent.db` in serverless production (`VERCEL=1`); `/tmp` is strictly ephemeral instance cache.
