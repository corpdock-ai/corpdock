-- Migration 013: Salted PBKDF2-HMAC-SHA256 User Passwords (v0.1.27)

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS password_hash       TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS password_updated_at TIMESTAMPTZ;
