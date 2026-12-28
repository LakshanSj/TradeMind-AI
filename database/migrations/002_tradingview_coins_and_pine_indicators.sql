-- 002_tradingview_coins_and_pine_indicators.sql
-- Idempotent: safe to re-run. Non-destructive (no DROP/TRUNCATE).

INSERT INTO assets (exchange, symbol, base_asset, quote_asset, is_active) VALUES
    ('binance', 'BTCUSDT', 'BTC', 'USDT', TRUE),
    ('binance', 'ETHUSDT', 'ETH', 'USDT', TRUE),
    ('binance', 'ENAUSDT', 'ENA', 'USDT', TRUE),
    ('binance', 'BNBUSDT', 'BNB', 'USDT', TRUE),
    ('binance', 'XRPUSDT', 'XRP', 'USDT', TRUE)
ON CONFLICT (exchange, symbol) DO UPDATE SET is_active = TRUE;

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
