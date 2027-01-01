"""TradeMind AI API (v0.2): health, assets, multi-timeframe candles, 24h tickers,
Pine Script indicator persistence, and live market stream WebSocket."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Literal

import asyncpg
import httpx
import redis.asyncio as redis
from fastapi import FastAPI, HTTPException, Path, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.binance_client import (
    INTERVAL_SECONDS,
    fetch_binance_futures_markets,
    fetch_binance_klines,
    fetch_binance_tickers_24h,
)
from app.drawings_routes import drawings_router, trades_router
from app.favorites_routes import favorites_router
from app.pine_routes import router as pine_router

logger = logging.getLogger("trademind.api")

DATABASE_URL = os.environ["DATABASE_URL"]
REDIS_URL = os.getenv("REDIS_URL", "").strip()
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173")
FRONTEND_ORIGIN_REGEX = os.getenv("FRONTEND_ORIGIN_REGEX", "").strip()

Interval = Literal["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1d", "1w"]
SYMBOL_RE = r"^[A-Za-z0-9]{3,20}$"
HEARTBEAT_SECONDS = 15
DEFAULT_WATCHLIST = ["BTCUSDT", "ETHUSDT", "ENAUSDT", "BNBUSDT", "XRPUSDT"]
TICKERS_CACHE_KEY = "market:tickers:24h"
TICKERS_CACHE_TTL_SEC = 15
FUTURES_CATALOG_CACHE_KEY = "market:futures:catalog"
FUTURES_CATALOG_TTL_SEC = 45

BOOTSTRAP_SCHEMA_SQL = """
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
"""

BOOTSTRAP_ASSETS_SQL = """
INSERT INTO assets (exchange, symbol, base_asset, quote_asset, is_active) VALUES
    ('binance', 'BTCUSDT', 'BTC', 'USDT', TRUE),
    ('binance', 'ETHUSDT', 'ETH', 'USDT', TRUE),
    ('binance', 'ENAUSDT', 'ENA', 'USDT', TRUE),
    ('binance', 'BNBUSDT', 'BNB', 'USDT', TRUE),
    ('binance', 'XRPUSDT', 'XRP', 'USDT', TRUE)
ON CONFLICT (exchange, symbol) DO UPDATE SET is_active = TRUE;
"""

BOOTSTRAP_INDICATORS_SQL = """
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
"""

UPSERT_CANDLE_SQL = """
INSERT INTO candles (
    asset_id, interval, open_time, close_time,
    open, high, low, close, volume, quote_volume, trade_count
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
ON CONFLICT (asset_id, interval, open_time) DO NOTHING
"""


async def _bootstrap_db(pool: asyncpg.Pool) -> None:
    """Idempotently ensure core tables, target coins, and pine_indicators exist."""
    try:
        async with pool.acquire() as conn:
            await conn.execute(BOOTSTRAP_SCHEMA_SQL)
            await conn.execute(BOOTSTRAP_ASSETS_SQL)
            await conn.execute(BOOTSTRAP_INDICATORS_SQL)
    except Exception:
        logger.exception("Startup DB bootstrap failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.db = await asyncpg.create_pool(DATABASE_URL, min_size=1, max_size=5, command_timeout=30)
    app.state.redis: redis.Redis | None = (
        redis.from_url(REDIS_URL, decode_responses=True) if REDIS_URL else None
    )
    app.state.tickers_cache: dict[str, Any] = {"ts": 0.0, "data": None}
    app.state.futures_catalog_cache: dict[str, Any] = {"ts": 0.0, "data": None}
    app.state.http = httpx.AsyncClient(timeout=15.0)
    await _bootstrap_db(app.state.db)
    try:
        yield
    finally:
        await app.state.http.aclose()
        if app.state.redis is not None:
            await app.state.redis.aclose()
        await app.state.db.close()


app = FastAPI(
    title="TradeMind AI API",
    description="Crypto market data & Pine Script indicator platform (research use only)",
    version="0.2.0",
    lifespan=lifespan,
)

parsed_origins = [o.strip() for o in FRONTEND_ORIGIN.split(",") if o.strip()]
cors_origins = list(dict.fromkeys([*parsed_origins, "http://localhost:5173", "http://127.0.0.1:5173"]))
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_origin_regex=FRONTEND_ORIGIN_REGEX or None,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

app.include_router(pine_router)
app.include_router(drawings_router)
app.include_router(trades_router)
app.include_router(favorites_router)


def _normalize_dt_key(val: Any) -> int:
    if isinstance(val, datetime):
        dt = val if val.tzinfo is not None else val.replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1000)
    return int(val)


@app.get("/")
async def root() -> dict:
    return {"name": "TradeMind AI", "version": app.version, "status": "running"}


@app.get("/api/v1/health")
async def health() -> dict:
    db_ok = False
    redis_ok: bool | None = None
    try:
        async with app.state.db.acquire() as conn:
            await conn.fetchval("SELECT 1")
        db_ok = True
    except Exception:
        logger.exception("DB health check failed")
    if app.state.redis is not None:
        try:
            redis_ok = bool(await app.state.redis.ping())
        except Exception:
            redis_ok = False
            logger.exception("Redis health check failed")
    healthy = db_ok and (redis_ok is not False)
    return {"status": "healthy" if healthy else "degraded", "database": db_ok, "redis": redis_ok if redis_ok is not None else False}


@app.get("/api/v1/assets")
async def list_assets() -> list[dict]:
    async with app.state.db.acquire() as conn:
        rows = await conn.fetch(
            "SELECT id, exchange, symbol, base_asset, quote_asset FROM assets "
            "WHERE is_active ORDER BY symbol"
        )
    return [dict(r) for r in rows]


async def _get_futures_catalog() -> list[dict[str, Any]]:
    if app.state.redis is not None:
        try:
            cached = await app.state.redis.get(FUTURES_CATALOG_CACHE_KEY)
            if cached:
                return json.loads(cached)
        except Exception:
            logger.warning("Redis cache read failed for futures catalog")
    else:
        cache = app.state.futures_catalog_cache
        if cache["data"] is not None and (time.monotonic() - cache["ts"]) < FUTURES_CATALOG_TTL_SEC:
            return cache["data"]

    catalog = await fetch_binance_futures_markets(app.state.http)
    if catalog:
        if app.state.redis is not None:
            try:
                await app.state.redis.setex(
                    FUTURES_CATALOG_CACHE_KEY,
                    FUTURES_CATALOG_TTL_SEC,
                    json.dumps(catalog),
                )
            except Exception:
                logger.warning("Redis cache write failed for futures catalog")
        else:
            app.state.futures_catalog_cache = {"ts": time.monotonic(), "data": catalog}
    return catalog


@app.get("/api/v1/market/futures/search")
async def search_futures_markets(
    q: str = Query(default="", max_length=40),
    limit: int = Query(default=200, ge=1, le=600),
) -> list[dict[str, Any]]:
    """Search active Binance USD-M USDT perpetual futures markets (with Spot fallback)."""
    try:
        catalog = await _get_futures_catalog()
    except Exception as exc:
        logger.warning("Futures market catalog unavailable: %s", exc)
        return []

    query = q.strip().upper()
    if not query:
        return catalog[:limit]

    prefix_matches: list[dict[str, Any]] = []
    substr_matches: list[dict[str, Any]] = []
    for item in catalog:
        sym = str(item.get("symbol", "")).upper()
        base = str(item.get("base_asset", "")).upper()
        if sym.startswith(query) or base.startswith(query):
            prefix_matches.append(item)
        elif query in sym or query in base:
            substr_matches.append(item)
    return (prefix_matches + substr_matches)[:limit]


@app.get("/api/v1/market/tickers")
async def get_market_tickers(
    symbols: str | None = Query(default=None, max_length=1500),
) -> list[dict]:
    """24h ticker summary for requested or active Binance symbols."""
    custom_symbols = (
        list(dict.fromkeys(s.strip().upper() for s in symbols.split(",") if s.strip() and re.fullmatch(SYMBOL_RE, s.strip())))
        if symbols
        else None
    )

    if custom_symbols is None:
        if app.state.redis is not None:
            try:
                cached = await app.state.redis.get(TICKERS_CACHE_KEY)
                if cached:
                    return json.loads(cached)
            except Exception:
                logger.warning("Redis cache read failed for tickers")
        else:
            cache = app.state.tickers_cache
            if cache["data"] is not None and (time.monotonic() - cache["ts"]) < TICKERS_CACHE_TTL_SEC:
                return cache["data"]

    target_symbols = custom_symbols if custom_symbols else await _active_symbols_list()
    try:
        tickers = await fetch_binance_tickers_24h(app.state.http, target_symbols)
        if tickers:
            if custom_symbols is None:
                if app.state.redis is not None:
                    try:
                        await app.state.redis.setex(TICKERS_CACHE_KEY, TICKERS_CACHE_TTL_SEC, json.dumps(tickers))
                    except Exception:
                        logger.warning("Redis cache write failed for tickers")
                else:
                    app.state.tickers_cache = {"ts": time.monotonic(), "data": tickers}
            return tickers
    except Exception as exc:
        logger.warning("Binance 24h ticker fetch failed; falling back to DB: %s", exc)

    # Fallback: construct summary from latest closed candles in TimescaleDB
    fallback: list[dict] = []
    async with app.state.db.acquire() as conn:
        for sym in target_symbols:
            row = await conn.fetchrow(
                """
                SELECT c.open, c.high, c.low, c.close, c.volume
                FROM candles c JOIN assets a ON a.id = c.asset_id
                WHERE a.exchange = 'binance' AND a.symbol = $1 AND c.interval = '1m'
                ORDER BY c.open_time DESC LIMIT 1
                """,
                sym,
            )
            if row is not None:
                o, h, l, c, v = float(row["open"]), float(row["high"]), float(row["low"]), float(row["close"]), float(row["volume"])
                chg = c - o
                pct = (chg / o * 100.0) if o > 0 else 0.0
                fallback.append(
                    {
                        "symbol": sym,
                        "last_price": c,
                        "price_change": chg,
                        "price_change_percent": pct,
                        "high_price": h,
                        "low_price": l,
                        "volume": v,
                        "quote_volume": v * c,
                    }
                )
    return fallback


@app.get("/api/v1/market/{symbol}/candles")
async def get_candles(
    symbol: str = Path(pattern=SYMBOL_RE),
    interval: Interval = "1m",
    limit: int = Query(500, ge=1, le=1500),
    before: int | None = Query(None, ge=0),
    market: Literal["futures", "spot"] = "futures",
) -> list[dict]:
    """Candles oldest first. Supplements TimescaleDB with on-demand Binance REST history."""
    sym = symbol.upper()
    db_rows: list[dict[str, Any]] = []
    asset_id: int | None = None

    async with app.state.db.acquire() as conn:
        asset_id = await conn.fetchval(
            "SELECT id FROM assets WHERE exchange = 'binance' AND symbol = $1",
            sym,
        )
        if asset_id is not None:
            if before is not None:
                rows = await conn.fetch(
                    """
                    SELECT open_time, close_time, open, high, low, close, volume, trade_count
                    FROM candles
                    WHERE asset_id = $1 AND interval = $2 AND open_time < to_timestamp($3 / 1000.0)
                    ORDER BY open_time DESC LIMIT $4
                    """,
                    asset_id,
                    interval,
                    before,
                    limit,
                )
            else:
                rows = await conn.fetch(
                    """
                    SELECT open_time, close_time, open, high, low, close, volume, trade_count
                    FROM candles
                    WHERE asset_id = $1 AND interval = $2
                    ORDER BY open_time DESC LIMIT $3
                    """,
                    asset_id,
                    interval,
                    limit,
                )
            db_rows = [dict(r) for r in reversed(rows)]

    # Determine whether we should supplement from Binance REST
    need_fetch = len(db_rows) < limit
    if not need_fetch and before is None and db_rows:
        latest_open = db_rows[-1]["open_time"]
        if isinstance(latest_open, datetime):
            latest_dt = latest_open if latest_open.tzinfo else latest_open.replace(tzinfo=timezone.utc)
            age_sec = (datetime.now(timezone.utc) - latest_dt).total_seconds()
            if age_sec > INTERVAL_SECONDS[interval]:
                need_fetch = True

    merged_by_time: dict[int, dict[str, Any]] = {_normalize_dt_key(r["open_time"]): r for r in db_rows}

    if need_fetch:
        end_time_ms = (before - 1) if before is not None else None
        fetch_limit = min(limit, 1000)
        try:
            remote_candles, closed_tuples = await fetch_binance_klines(
                app.state.http,
                sym,
                interval,
                limit=fetch_limit,
                end_time_ms=end_time_ms,
                market=market,
            )
            if asset_id is not None and closed_tuples:
                records = [(asset_id, interval, *c) for c in closed_tuples]
                try:
                    async with app.state.db.acquire() as conn:
                        async with conn.transaction():
                            await conn.executemany(UPSERT_CANDLE_SQL, records)
                except Exception:
                    logger.warning("Failed persisting on-demand %s %s candles", sym, interval)

            for candle in remote_candles:
                key = _normalize_dt_key(candle["open_time"])
                merged_by_time[key] = candle
        except Exception as exc:
            logger.warning("Binance REST candle fetch failed for %s %s: %s", sym, interval, exc)

    ordered = [merged_by_time[k] for k in sorted(merged_by_time.keys())]
    if len(ordered) > limit:
        ordered = ordered[-limit:]
    return ordered


@app.get("/api/v1/market/{symbol}/latest")
async def get_latest(symbol: str = Path(pattern=SYMBOL_RE)) -> dict:
    async with app.state.db.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT c.open_time, c.close_time, c.open, c.high, c.low, c.close, c.volume, c.trade_count
            FROM candles c JOIN assets a ON a.id = c.asset_id
            WHERE a.exchange = 'binance' AND a.symbol = $1 AND c.interval = '1m'
            ORDER BY c.open_time DESC LIMIT 1
            """,
            symbol.upper(),
        )
    if row is None:
        raise HTTPException(status_code=404, detail="No closed candles available")
    return dict(row)


async def _active_symbols_list() -> list[str]:
    try:
        async with app.state.db.acquire() as conn:
            rows = await conn.fetch("SELECT symbol FROM assets WHERE is_active AND exchange = 'binance' ORDER BY symbol")
        if rows:
            return [r["symbol"] for r in rows]
    except Exception:
        logger.warning("Failed to query active symbols")
    return list(DEFAULT_WATCHLIST)


async def _active_symbols() -> set[str]:
    return set(await _active_symbols_list())


@app.websocket("/ws/v1/market/{symbol}")
async def market_stream(websocket: WebSocket, symbol: str) -> None:
    """Relays live Redis ticks (including unclosed candles: check `is_closed`).
    Sends {"type":"heartbeat"} when idle so clients can detect stale feeds."""
    if app.state.redis is None:
        await websocket.close(code=1013, reason="Redis stream not configured; use VITE_LIVE_WS_SOURCE=binance")
        return
    symbol = symbol.upper()
    if not re.fullmatch(SYMBOL_RE, symbol) or symbol not in await _active_symbols():
        await websocket.close(code=1008)
        return

    await websocket.accept()
    pubsub = app.state.redis.pubsub()
    await pubsub.subscribe(f"market:{symbol}")
    idle = 0.0
    try:
        while True:
            message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
            if message and message["type"] == "message":
                await websocket.send_text(message["data"])
                idle = 0.0
                continue
            idle += 1.0
            if idle >= HEARTBEAT_SECONDS:
                await websocket.send_text(json.dumps({"type": "heartbeat"}))
                idle = 0.0
            await asyncio.sleep(0)
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    except Exception:
        logger.exception("Market stream error for %s", symbol)
    finally:
        await pubsub.unsubscribe(f"market:{symbol}")
        await pubsub.aclose()
