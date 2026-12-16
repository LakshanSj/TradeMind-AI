---
name: binance-market-data
description: Develop and maintain the Binance cryptocurrency market data pipeline (WebSocket kline streams, REST historical backfill, rate-limit handling, gap detection, and live-vs-closed candle reconciliation). Activate when building or debugging Binance ingestion, OHLCV normalization, multi-symbol/timeframe support, or migrating away from src/data_fetcher.py (yfinance).
---

# Binance Market Data

## 1. Purpose and Scope

This skill covers collecting, validating, normalizing, and reconciling real-time and historical cryptocurrency OHLCV (kline) data from **Binance** public APIs without paid keys or cloud services.

It applies to:
- Public Binance Spot/Futures WebSocket kline streams (`wss://stream.binance.com:9443/ws/...`).
- Binance REST `/api/v3/klines` historical backfill and gap recovery.
- Multi-symbol (`BTCUSDT`, `ETHUSDT`, etc.) and multi-timeframe (`1m`, `5m`, `15m`, `1h`, `4h`, `1d`) ingestion.
- **Crucial distinction**: Separating in-progress live candle updates (`x: false`) from finalized closed candles (`x: true`).

## 2. Relevant Project Architecture

- **Current `HEAD` state**: `src/data_fetcher.py` uses `yfinance.download()` to fetch stock/crypto data and writes `data/raw_{ticker}_{interval}.csv` with columns `Date, Open, High, Low, Close, Volume`. Binance WebSocket/REST ingestion is **not yet implemented** in `HEAD`.
- **Target integration**: Replace or supplement `yfinance` with an async Binance collector (`src/ingestion/` or `src/data/`) that:
  - Publishes live candle ticks to Redis for low-latency dashboard updates.
  - Persists finalized closed candles idempotently to TimescaleDB (`ohlcv_klines` hypertable).
  - Remains strictly decoupled from ML training and signal generation.

## 3. Important File and Directory References

- `src/data_fetcher.py` — Legacy `yfinance` fetcher and `interval_map` normalization.
- `src/api/main.py` — Calls `fetch_data()` and `standardize_interval()`.
- Target files (to be created when implementing Binance pipeline):
  - `src/ingestion/binance_rest.py` — Historical backfill & gap filler.
  - `src/ingestion/binance_ws.py` — Async WebSocket stream manager.
  - `src/ingestion/candle_validator.py` — Schema, monotonicity, and integrity checks.

## 4. Development Rules

1. **Never assume an incoming WebSocket kline is closed**: Always check Binance's `k.x` (`is_closed`) boolean. Only persist/trigger feature-pipeline closed-bar updates when `is_closed is True`. Route `is_closed is False` updates only to live UI/Redis ticker state.
2. **UTC timestamps only**: Store all candle `open_time` and `close_time` values as timezone-aware UTC (`datetime` / `TIMESTAMPTZ`), never local naive timestamps.
3. **Idempotent writes**: Use `(symbol, interval, open_time)` as the natural primary key and `ON CONFLICT DO UPDATE` (or `DO NOTHING` for finalized candles) to prevent duplicates during REST/WS overlap.
4. **Respect Binance rate limits**: Read `X-MBX-USED-WEIGHT-1M` headers, enforce exponential backoff with jitter on HTTP `429` / `418` and WebSocket disconnects, and stay well below 1200 weight/min.
5. **No API keys required for public market data**: Do not require or store Binance trading keys for public kline endpoints.
6. **Memory efficiency**: Stream and batch-insert historical backfills (e.g., 1000 candles per REST request) rather than accumulating multi-year tick arrays in RAM.

## 5. Implementation Workflow

**Before implementation**
1. Inspect `src/data_fetcher.py` and callers in `src/api/main.py` to understand current column names (`Date, Open, High, Low, Close, Volume`) and interval conventions.
2. Confirm whether the task targets live WebSocket streaming, REST backfill, or both.

**During implementation**
1. Normalize Binance symbols (`BTCUSDT`) and intervals (`1m`, `5m`, `15m`, `1h`, `4h`, `1d`, `1w`).
2. Implement WebSocket client with:
   - Ping/pong heartbeat handling and automatic reconnect with exponential backoff (e.g., 1s -> 2s -> 4s -> max 60s).
   - 24-hour connection rotation handling (Binance closes WS connections after 24h).
3. Implement REST reconciliation on startup and after any WS disconnect:
   - Query the latest finalized `open_time` in storage.
   - Fetch missing closed candles via `/api/v3/klines` with `startTime` and `limit=1000`.
   - Validate OHLCV invariants (`high >= max(open, close)`, `low <= min(open, close)`, `volume >= 0`, `close_time > open_time`).
4. Detect missing candles by checking expected interval deltas between consecutive `open_time` timestamps.

**After implementation**
1. Test REST pagination, rate-limit backoff, and WS `k.x == False` vs `k.x == True` handling with mocked payloads.
2. Verify duplicate-free persistence and gap-detection output.

## 6. Code Quality Requirements

- Use `asyncio` + `aiohttp` or `websockets`/`httpx` (avoid blocking `requests.get()` inside async loops).
- Parse numeric prices/volumes explicitly as `float64` (or `Decimal` where exactness is required) and validate with Pydantic models:

```python
from datetime import datetime, timezone
from pydantic import BaseModel, model_validator

class NormalizedKline(BaseModel):
    symbol: str
    interval: str
    open_time: datetime
    close_time: datetime
    open: float
    high: float
    low: float
    close: float
    volume: float
    is_closed: bool

    @model_validator(mode="after")
    def validate_ohlcv(self) -> "NormalizedKline":
        if self.high < max(self.open, self.close) or self.low > min(self.open, self.close):
            raise ValueError("Invalid OHLC bounds")
        if self.volume < 0:
            raise ValueError("Negative volume")
        if self.open_time.tzinfo is None:
            self.open_time = self.open_time.replace(tzinfo=timezone.utc)
        return self
```

## 7. Common Mistakes to Avoid

- Treating `k.x == False` WebSocket ticks as closed candles and writing incomplete OHLCV bars into historical feature tables.
- Ignoring Binance's 24-hour WebSocket disconnect limit or failing to backfill missed bars during reconnect windows.
- Mixing `yfinance` symbol format (`BTC-USD`, `1wk`) with Binance format (`BTCUSDT`, `1w`) without an explicit adapter.
- Blocking the FastAPI event loop with synchronous `time.sleep()` or `requests` calls.

## 8. Testing and Validation Procedures

- Unit-test `NormalizedKline` with valid, inverted-high/low, negative-volume, and unclosed (`is_closed=False`) Binance WS JSON fixtures.
- Test gap detection on a synthetic series with a missing 1h bar and confirm the exact gap range is returned.
- Test REST backfill pagination and `429` `Retry-After` backoff using mocked HTTP responses.

## 9. Integration Requirements

- **With `database-engineering`**: Pass validated closed `NormalizedKline` batches for idempotent upsert into TimescaleDB.
- **With `feature-engineering`**: Trigger closed-bar feature computation only on `is_closed=True` events.
- **With `fastapi-backend`**: Expose live unclosed ticks via Redis Pub/Sub -> FastAPI WebSocket without polluting historical DB tables.

## 10. Completion Checklist

- [ ] `is_closed` (`k.x`) strictly separates live ticks from finalized candles.
- [ ] All timestamps normalized to UTC.
- [ ] Reconnect backoff and 24h WS rotation handled.
- [ ] Rate-limit headers and HTTP 429/418 backoff implemented.
- [ ] Duplicate prevention and missing-candle gap detection verified by tests.
