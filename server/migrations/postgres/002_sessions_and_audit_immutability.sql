-- PostgreSQL Production Migration v2: Distributed Auth Sessions & Append-Only Audit Triggers

BEGIN;

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  role TEXT NOT NULL,
  expires_at_ms BIGINT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_auth_sessions_exp ON auth_sessions (expires_at_ms);

CREATE OR REPLACE FUNCTION reject_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs and state events are strictly append-only (mutation forbidden)';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_pg_audit_logs_no_update ON audit_logs;
CREATE TRIGGER trg_pg_audit_logs_no_update
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();

INSERT INTO schema_migrations (version, name) VALUES (2, '002_sessions_and_audit_immutability')
ON CONFLICT (version) DO NOTHING;

COMMIT;
