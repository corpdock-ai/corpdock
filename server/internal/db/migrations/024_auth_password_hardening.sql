-- Migration 024: Auth & Password Hardening (WeKnora-grade login security)
-- Adds must_change_password flag and last_login_at audit timestamp on users.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS last_login_at        TIMESTAMPTZ;
