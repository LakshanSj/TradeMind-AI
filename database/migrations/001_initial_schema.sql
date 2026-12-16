-- 001_initial_schema.sql
-- Idempotent: safe to re-run. Non-destructive (no DROP/TRUNCATE).

CREATE EXTENSION IF NOT EXISTS timescaledb;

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

-- Finalised (closed) candles only. Live/unclosed ticks go through Redis.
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

SELECT create_hypertable(
    'candles', 'open_time',
    chunk_time_interval => INTERVAL '30 days',
    if_not_exists => TRUE
);

CREATE INDEX IF NOT EXISTS idx_candles_asset_interval_time
    ON candles (asset_id, interval, open_time DESC);

INSERT INTO assets (exchange, symbol, base_asset, quote_asset) VALUES
    ('binance', 'BTCUSDT', 'BTC', 'USDT'),
    ('binance', 'ETHUSDT', 'ETH', 'USDT'),
    ('binance', 'SOLUSDT', 'SOL', 'USDT')
ON CONFLICT (exchange, symbol) DO NOTHING;
