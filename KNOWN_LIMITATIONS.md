# Known Limitations & External Dependencies — OMNISENT-AI

1. **Full Multi-Instance PostgreSQL Ledger Cutover Pending**:
   - `server/dbAdapter.ts` now provides real `pg.Pool`, transaction wrappers (`withPostgresTransaction`), `verifyPostgresConnection`, and SQL schema migrations (`001_initial.sql`, `002_sessions_and_audit_immutability.sql`).
   - However, operational trade/position/portfolio read-write calls in `server/db.ts` execute synchronously against SQLite (`node:sqlite`) for local/single-node simplicity. Scaling horizontally across multiple serverless or container instances requires porting `server/db.ts` write/read repositories to async `queryPostgres` / `withPostgresTransaction` calls so zero ledger state remains node-local.

2. **Unprovisioned External PostgreSQL & Upstash Redis in Sandbox**:
   - Neither a live PostgreSQL instance nor an Upstash Redis instance exists in this container. Only driver configuration, SQL migrations, distributed REST wrappers, and unreachable-host negative probing (`POSTGRES_UNREACHABLE_SQLITE_FALLBACK`) were executed locally.

3. **Multi-Instance `500`–`1000` VU Load Not Verifiable in Single Container**:
   - Local HTTP concurrency testing verified up to `100` concurrent clients against `127.0.0.1:3000` (`547`–`1,000 req/s`, `0` errors). High-scale multi-node cluster concurrency (`500`–`1,000+` VUs via `/tests/load/k6-pwa-load.js`) remains unverified until staging deployment.

4. **Dev-Only Dependency Advisories**:
   - Production dependencies have **0 vulnerabilities** (`npm audit --omit=dev`).
   - 6 advisories exist exclusively inside dev build dependencies (`vite-plugin-pwa`, `workbox-build`, `esbuild`, `glob`, `minimatch`, `cross-spawn`), some requiring breaking major bumps (`vite-plugin-pwa@1.1.0`, `esbuild@0.28.x`) and not present in the compiled runtime server.

5. **Paper Execution Only (`OMNISENT_LIVE_EXECUTION_ENABLED="false"`)**:
   - Real-money order routing remains locked fail-closed. Before live capital activation in any future phase, an independent live exchange reconciliation adapter and staging testnet soak test must be completed.
