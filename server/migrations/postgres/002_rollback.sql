-- PostgreSQL Rollback v2 -> v1

BEGIN;

DROP TRIGGER IF EXISTS trg_pg_audit_logs_no_update ON audit_logs;
DROP FUNCTION IF EXISTS reject_audit_mutation();
DROP INDEX IF EXISTS idx_pg_auth_sessions_exp;
DROP TABLE IF EXISTS auth_sessions;
DELETE FROM schema_migrations WHERE version = 2;

COMMIT;
