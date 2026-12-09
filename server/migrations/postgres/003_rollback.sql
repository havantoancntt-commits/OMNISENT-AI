-- PostgreSQL Rollback v3 -> v2 (preserves base tables, drops v3 additions)

BEGIN;

DROP INDEX IF EXISTS idx_pg_regime_memories_pair;
DROP INDEX IF EXISTS idx_pg_regime_memories_created;
DROP TABLE IF EXISTS regime_memories;
DROP INDEX IF EXISTS idx_pg_audit_logs_hash;
ALTER TABLE audit_logs DROP COLUMN IF EXISTS record_hash;
ALTER TABLE audit_logs DROP COLUMN IF EXISTS prev_hash;
ALTER TABLE orders DROP COLUMN IF EXISTS lifecycle_state;
ALTER TABLE positions DROP COLUMN IF EXISTS initial_stop_loss;
DELETE FROM schema_migrations WHERE version = 3;

COMMIT;
