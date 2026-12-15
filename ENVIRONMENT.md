# Environment Variables Reference

Copy `.env.example` to `.env` before starting the server.

| Variable | Default / Example | Required in Prod? | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | `""` | Optional (for Gemini AI) | Enables live `@google/genai` synthesis & streaming copilot |
| `VAULT_ENCRYPTION_KEY` | `""` (>= 16 chars) | **Yes** | Active master secret (`kid` v2) for AES-256-GCM exchange & notification encryption |
| `VAULT_ENCRYPTION_KEY_PREVIOUS` | `""` | Optional (rotation) | Previous AES-256-GCM key read cleanly before re-encrypting via `POST /api/admin/vault/rotate` |
| `VAULT_ENCRYPTION_KEYS` | `""` | Optional (rotation) | Comma-separated fallback Vault keys supported during zero-downtime key rotation |
| `OMNISENT_STRICT_VAULT` | `""` (`"1"`) | Optional | Enforces strict Vault fail-closed behavior outside `NODE_ENV=production` |
| `OMNISENT_ADMIN_TOKEN` | `""` (>= 16 chars) | **Yes** | `SYSTEM_ADMIN` bearer token (`X-Admin-Token` / `Authorization: Bearer`) |
| `OMNISENT_RISK_TOKEN` | `""` | Optional | Scoped `RISK_OFFICER` bearer token |
| `OMNISENT_EXCHANGE_TOKEN` | `""` | Optional | Scoped `EXCHANGE_ADMIN` bearer token |
| `OMNISENT_TRADER_TOKEN` | `""` | Optional | Scoped `TRADER` bearer token |
| `ALLOW_UNAUTH_DEV` | `""` (`"1"` dev only) | No (keep unset in prod) | Explicitly disables fail-closed production startup checks for local debugging |
| `ALLOW_SINGLE_INSTANCE_FALLBACK` | `""` (`"1"`) | Optional | Permits single-node rate-limit / lock operation in production when Redis is absent |
| `OMNISENT_LIVE_EXECUTION_ENABLED` | `"false"` | Safety Lock | Must remain `"false"` unless institutional custody/execution approval is enabled |
| `APP_URL` | `""` | Recommended | Primary public origin allowed by CORS |
| `ALLOWED_ORIGIN` | `""` | **Yes** | Comma-separated production `https://` allowed CORS origins |
| `ALLOW_CLOUD_RUN_CORS` | `"0"` | Optional | Set `"1"` if deployed behind dynamic Cloud Run preview URLs |
| `CRON_SECRET` | `""` (>= 16 chars) | **Yes** | Shared secret authenticating Cloudflare Worker `/api/cloud/cron` & `/api/auto-trade/cron` |
| `VAPID_PUBLIC_KEY` | `""` | **Yes** | Static RFC 8292 P-256 VAPID public key (prevents cold-start subscription invalidation) |
| `VAPID_PRIVATE_KEY` | `""` | **Yes** | Static RFC 8292 P-256 VAPID private key for encrypted Web Push delivery |
| `VAPID_SUBJECT` | `"mailto:ops@omnisent.ai"` | Recommended | Contact URI claim included in VAPID JWT headers |
| `DATABASE_URL` / `POSTGRES_URL` | `""` | **Yes** | Managed PostgreSQL connection URL for multi-instance serverless persistence |
| `PGHOST` / `PGPORT` / `PGUSER` / `PGDATABASE` / `PGPASSWORD` / `PGSSLMODE` | `""` | Optional (PG) | Discrete libpq PostgreSQL parameters if not using a single `DATABASE_URL` |
| `PG_POOL_MAX` | `"6"` | Optional (PG) | Maximum PostgreSQL pool connections (`2..20`) |
| `PG_SSL_REJECT_UNAUTHORIZED` | `"1"` (`"0"` relax) | Optional (PG) | Strict TLS certificate verification unless explicitly set `"0"` for self-signed dev certs |
| `OMNISENT_DISABLE_PG_SYNC` | `"0"` | Optional | Disables asynchronous PG replication writes when troubleshooting |
| `OMNISENT_DATA_DIR` | `".data"` | Optional | Override SQLite WAL database directory |
| `REDIS_URL` | `""` | Optional | Standard Redis connection URL status marker |
| `UPSTASH_REDIS_REST_URL` | `""` | **Yes** | Upstash Redis REST URL for distributed rate limiting, locks, sessions, login lockout, & live arm state |
| `UPSTASH_REDIS_REST_TOKEN` | `""` (>= 16 chars) | **Yes** | Upstash Redis REST bearer token |
| `AI_MAX_CALLS_PER_HOUR` | `"120"` | Optional | Hourly ceiling on Gemini AI calls |
| `AI_MAX_CALLS_PER_DAY` | `"240"` | Optional | Free-tier daily Gemini AI quota ceiling for autonomous cloud tasks |
| `PUSH_MAX_PER_DAY` | `"400"` | Optional | Daily Web Push notification dispatch cap |
| `CLOUD_CRON_MAX_TASKS_PER_RUN` | `"4"` | Optional | Max queued tasks executed per Cloudflare Cron cycle |
| `AI_MAX_CONCURRENT` | `"3"` | Optional | Concurrent Gemini AI request cap |
| `REQUEST_TIMEOUT_MS` | `"25000"` | Optional | HTTP request timeout ceiling (excluding SSE copilot stream) |
| `OMNISENT_JSON_LOGS` | `"0"` | Optional | Emits structured JSON request & audit event logs when `"1"` or in `production` |

