-- PostgreSQL Rollback v4 -> v3

BEGIN;

ALTER TABLE IF EXISTS exchange_registry DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS auth_sessions DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS auth_credentials DISABLE ROW LEVEL SECURITY;
DROP TABLE IF EXISTS web_push_subscriptions;
DROP TABLE IF EXISTS usage_metrics;
DROP TABLE IF EXISTS execution_logs;
DROP TABLE IF EXISTS system_events;
DROP TABLE IF EXISTS ai_results;
DROP TABLE IF EXISTS ai_task_queue;
DROP TABLE IF EXISTS ai_tasks;
DROP TABLE IF EXISTS user_settings;
DELETE FROM schema_migrations WHERE version = 4;

COMMIT;
