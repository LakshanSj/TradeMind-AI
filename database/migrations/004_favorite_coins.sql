-- 004_favorite_coins.sql
-- Persists user-starred favorite coins (Futures & Spot) across devices.
-- Idempotent: safe to re-run on both local TimescaleDB and cloud PostgreSQL (Neon/Supabase).

CREATE TABLE IF NOT EXISTS favorite_coins (
    symbol      VARCHAR(30) PRIMARY KEY,
    market_type VARCHAR(20) NOT NULL DEFAULT 'futures',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
