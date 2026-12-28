-- 000_cloud_postgres_schema.sql
-- Standalone schema for standard PostgreSQL 15/16 (Neon, Supabase, Railway, etc.)
-- Does NOT require the TimescaleDB extension. Safe to re-run (idempotent).

CREATE TABLE IF NOT EXISTS assets (
    id          SERIAL PRIMARY KEY,
    exchange    VARCHAR(30) NOT NULL,
    symbol      VARCHAR(30) NOT NULL,
    base_asset  VARCHAR(20) NOT NULL,
    quote_asset VARCHAR(20) NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (exchange, symbol)
);

CREATE TABLE IF NOT EXISTS candles (
    asset_id     INTEGER NOT NULL REFERENCES assets(id),
    interval     VARCHAR(10) NOT NULL,
    open_time    TIMESTAMPTZ NOT NULL,
    close_time   TIMESTAMPTZ NOT NULL,
    open         DOUBLE PRECISION NOT NULL,
    high         DOUBLE PRECISION NOT NULL,
    low          DOUBLE PRECISION NOT NULL,
    close        DOUBLE PRECISION NOT NULL,
    volume       DOUBLE PRECISION NOT NULL,
    quote_volume DOUBLE PRECISION,
    trade_count  INTEGER,
    PRIMARY KEY (asset_id, interval, open_time),
    CHECK (high >= low),
    CHECK (high >= GREATEST(open, close)),
    CHECK (low <= LEAST(open, close)),
    CHECK (volume >= 0),
    CHECK (close_time > open_time)
);

CREATE INDEX IF NOT EXISTS idx_candles_asset_interval_time
    ON candles (asset_id, interval, open_time DESC);

CREATE TABLE IF NOT EXISTS pine_indicators (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        VARCHAR(120) NOT NULL,
    short_name  VARCHAR(40) NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    code        TEXT NOT NULL,
    overlay     BOOLEAN NOT NULL DEFAULT TRUE,
    is_builtin  BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pine_indicators_updated_at
    ON pine_indicators (updated_at DESC);

INSERT INTO assets (exchange, symbol, base_asset, quote_asset, is_active) VALUES
    ('binance', 'BTCUSDT', 'BTC', 'USDT', TRUE),
    ('binance', 'ETHUSDT', 'ETH', 'USDT', TRUE),
    ('binance', 'ENAUSDT', 'ENA', 'USDT', TRUE),
    ('binance', 'BNBUSDT', 'BNB', 'USDT', TRUE),
    ('binance', 'XRPUSDT', 'XRP', 'USDT', TRUE)
ON CONFLICT (exchange, symbol) DO UPDATE SET is_active = TRUE;
