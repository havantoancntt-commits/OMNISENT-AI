# OMNISENT AI — Disaster Recovery Playbook

## 1. Recovery Objectives
- **Trading Execution Safety**: Default posture is `PAPER` (`OMNISENT_LIVE_EXECUTION_ENABLED="false"`). In any incident, immediate fail-safe is Emergency Stop + Live Execution Disarm.
- **Zero-VPS Stateless Recovery**: Application state recovers from **PostgreSQL** (`DATABASE_URL` / `POSTGRES_URL`) via cold-start hydration (`ensureColdStartHydratedOnce()` in `server/pgRepository.ts`) rather than ephemeral serverless `/tmp` SQLite files.
- **Distributed Locks & Sessions**: Recover via **Upstash Redis REST** (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`). When Redis is unreachable or unconfigured in strict production, `acquireDistributedLock()` **fails closed** (`{ acquired: false, degraded: true }`) to prevent split-brain cron or auto-execution races.

---

## 2. Emergency Halt & Containment (First 5 Minutes)
If corrupted signals, runaway execution, suspected credential compromise, or split-brain behavior occurs:

1. **Activate Emergency Stop (`RISK_OFFICER` or `SYSTEM_ADMIN`)**:
   ```bash
   curl -sS -X POST "$APP_ORIGIN/api/emergency-stop" \
     -H "Authorization: Bearer $ADMIN_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"active":true,"reason":"Disaster Recovery Halt"}'
   ```
2. **Disarm Live Execution Gate**:
   ```bash
   curl -sS -X POST "$APP_ORIGIN/api/execution/live-disarm" \
     -H "Authorization: Bearer $ADMIN_TOKEN"
   ```
3. **Revoke All Active Sessions (`SYSTEM_ADMIN`)**:
   ```bash
   curl -sS -X POST "$APP_ORIGIN/api/auth/revoke-all" \
     -H "Authorization: Bearer $ADMIN_TOKEN"
   ```
4. **Rotate Compromised Secrets**:
   - Rotate `OMNISENT_ADMIN_TOKEN`, `CRON_SECRET`, `VAULT_ENCRYPTION_KEY`, and any exchange API keys (verify withdrawal permission remains **DISABLED** on all exchange accounts).
   - If `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` are rotated, existing browser push subscriptions must re-subscribe cleanly via `/api/notifications/push/subscribe`.

---

## 3. Infrastructure Failure Scenarios & Recovery Actions

### A. Vercel Serverless Function Failure / Bad Deployment
- Roll back to the previous verified Vercel deployment in Vercel Dashboard (`Deployments -> Instant Rollback`) or redeploy last green commit after verifying:
  ```bash
  npm run typecheck
  npm run lint
  npx tsx --test src/engine/engine.test.ts server/cloudEngine.test.ts server/audit.test.ts server/security.test.ts
  npm run build
  ```
- Verify `/api/health?probe=1` returns `status: "OK"` and `database.storageBackend.postgresConnected === true`.

### B. PostgreSQL Outage or Schema Regression
- Inspect live probe status: `GET /api/health?probe=1` (never reads cached status when `probe=1`).
- In strict serverless deployments, `/tmp/omnisent-data/omnisent.db` is **ephemeral**; treat SQLite fallback during a PostgreSQL outage as degraded read/cache only, NOT durable multi-instance persistence.
- To roll back a failed schema migration `00N`, execute the corresponding rollback file in `server/migrations/postgres/00N_rollback.sql` inside an explicit transaction after taking a database snapshot. See `BACKUP_RESTORE.md` for full snapshot/PITR restore steps.

### C. Upstash Redis Outage
- Symptom: `/api/health?probe=1` reports `database.storageBackend.redisConnected === false` and `redisError`; autonomous scheduler logs `REDIS_OUTAGE` fail-closed.
- Action: Verify Upstash console status / credentials (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`). Re-run `GET /api/health?probe=1` once Upstash recovers. In-memory SQLite idempotency (`http_idempotency_keys`) remains operational per instance, while distributed locks resume across instances immediately when Upstash responds `PONG`.

### D. Cloudflare Worker Cron / D1 / KV Degradation
- Check `GET https://<worker-subdomain>.workers.dev/health`.
  - `status: "READY"`: `D1`, `KV`, and backend `/api/health` probes all succeeded.
  - `status: "DEGRADED"`: inspect `probes.d1`, `probes.kv`, `probes.backend`.
  - `status: "BLOCKED"`: placeholder or missing `APP_ORIGIN`, `CRON_SECRET`, `OMNISENT_D1`, or `CACHE_KV`.
- Backup trigger: Vercel Cron (`GET /api/cloud/cron` defined in `vercel.json`) continues firing on its fallback schedule with `CRON_SECRET` authentication.

### E. Client PWA Sync / IndexedDB Recovery
- Offline mutations are stored in IndexedDB (`omnisent-ai-db` / `offlineOutbox`) with sensitive auth headers/secrets stripped.
- `401` responses pause items in `REQUIRES_LOGIN` without consuming retry budget and resume automatically when the operator re-authenticates (`resumeRequiresLoginOutbox()`).
- `409` or `DEAD_LETTER` items remain visible in the **Offline Sync Queue** UI (`PWAControls`) with **Retry** / **Dismiss** actions and never silently loop infinitely.
