-- 027_model_failover_channels.sql
-- Per-model ordered multi-channel failover & circuit breaker configuration.
-- Empty failover_config / empty channels preserves strict single-channel behavior.

ALTER TABLE model_providers
  ADD COLUMN IF NOT EXISTS failover_config JSONB NOT NULL DEFAULT '{}'::jsonb;
