-- PostgreSQL Production Migration v3: Cryptographic Audit Hash Chain & Full Schema Parity

BEGIN;

ALTER TABLE positions
  ADD COLUMN IF NOT EXISTS initial_stop_loss DOUBLE PRECISION;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS lifecycle_state TEXT NOT NULL DEFAULT 'FILLED';

ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS prev_hash TEXT;

ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS record_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_pg_audit_logs_hash ON audit_logs (record_hash);

CREATE TABLE IF NOT EXISTS regime_memories (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL,
  market_type TEXT NOT NULL,
  regime TEXT NOT NULL,
  direction TEXT NOT NULL,
  confluence_score DOUBLE PRECISION NOT NULL,
  outcome_status TEXT NOT NULL DEFAULT 'ANALYZED',
  realized_net_usd DOUBLE PRECISION,
  r_multiple DOUBLE PRECISION,
  summary_text TEXT NOT NULL,
  embedding_json JSONB NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_regime_memories_created ON regime_memories (created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_pg_regime_memories_pair ON regime_memories (symbol, market_type, created_at_utc DESC);

INSERT INTO schema_migrations (version, name) VALUES (3, '003_audit_hash_chain_and_sync')
ON CONFLICT (version) DO NOTHING;

COMMIT;
