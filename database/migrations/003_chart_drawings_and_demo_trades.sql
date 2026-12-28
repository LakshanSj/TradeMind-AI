-- 003_chart_drawings_and_demo_trades.sql
-- Persists chart drawings (including Long/Short Position tools) and evaluated Demo Trades.
-- Idempotent: safe to re-run on both local TimescaleDB and cloud PostgreSQL (Neon/Supabase).

CREATE TABLE IF NOT EXISTS chart_drawings (
    id           VARCHAR(80) PRIMARY KEY,
    symbol       VARCHAR(30) NOT NULL,
    drawing_type VARCHAR(40) NOT NULL,
    payload      JSONB NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chart_drawings_symbol_updated
    ON chart_drawings (symbol, updated_at DESC);

CREATE TABLE IF NOT EXISTS demo_trades (
    drawing_id   VARCHAR(80) PRIMARY KEY REFERENCES chart_drawings(id) ON DELETE CASCADE,
    symbol       VARCHAR(30) NOT NULL,
    side         VARCHAR(10) NOT NULL CHECK (side IN ('LONG', 'SHORT')),
    status       VARCHAR(10) NOT NULL CHECK (status IN ('win', 'loss', 'open')),
    entry_time   TIMESTAMPTZ NOT NULL,
    entry_price  DOUBLE PRECISION NOT NULL,
    stop_price   DOUBLE PRECISION NOT NULL,
    target_price DOUBLE PRECISION NOT NULL,
    exit_price   DOUBLE PRECISION NOT NULL,
    stake_usd    DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    rr           DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    pnl_pct      DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    pnl_usd      DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_demo_trades_symbol_entry
    ON demo_trades (symbol, entry_time DESC);
