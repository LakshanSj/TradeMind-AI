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

CREATE TABLE IF NOT EXISTS favorite_coins (
    symbol      VARCHAR(30) PRIMARY KEY,
    market_type VARCHAR(20) NOT NULL DEFAULT 'futures',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
