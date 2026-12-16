"""TradeMind AI API (v0.1): health, assets, candles (REST) and live market stream (WebSocket)."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from contextlib import asynccontextmanager
from typing import Literal

import asyncpg
import redis.asyncio as redis
from fastapi import FastAPI, HTTPException, Path, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

logger = logging.getLogger("trademind.api")

DATABASE_URL = os.environ["DATABASE_URL"]
REDIS_URL = os.environ["REDIS_URL"]
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173")

# Aggregated intervals are populated by data_pipeline/processors/candle_aggregator.py
Interval = Literal["1m", "5m", "15m", "30m", "1h", "4h", "1d"]
SYMBOL_RE = r"^[A-Za-z0-9]{3,20}$"
HEARTBEAT_SECONDS = 15


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.db = await asyncpg.create_pool(DATABASE_URL, min_size=2, max_size=10, command_timeout=30)
    app.state.redis = redis.from_url(REDIS_URL, decode_responses=True)
    try:
        yield
    finally:
        await app.state.redis.aclose()
        await app.state.db.close()


app = FastAPI(title="TradeMind AI API", description="Crypto market data platform (research use only)",
              version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_ORIGIN],
    allow_methods=["GET"],
    allow_headers=["*"],
)


@app.get("/")
async def root() -> dict:
    return {"name": "TradeMind AI", "version": app.version, "status": "running"}


@app.get("/api/v1/health")
async def health() -> dict:
    db_ok = redis_ok = False
    try:
        async with app.state.db.acquire() as conn:
            await conn.fetchval("SELECT 1")
        db_ok = True
    except Exception:
        logger.exception("DB health check failed")
    try:
        redis_ok = bool(await app.state.redis.ping())
    except Exception:
        logger.exception("Redis health check failed")
    return {"status": "healthy" if db_ok and redis_ok else "degraded", "database": db_ok, "redis": redis_ok}


@app.get("/api/v1/assets")
async def list_assets() -> list[dict]:
    async with app.state.db.acquire() as conn:
        rows = await conn.fetch(
            "SELECT id, exchange, symbol, base_asset, quote_asset FROM assets "
            "WHERE is_active ORDER BY symbol"
        )
    return [dict(r) for r in rows]


@app.get("/api/v1/market/{symbol}/candles")
async def get_candles(
    symbol: str = Path(pattern=SYMBOL_RE),
    interval: Interval = "1m",
    limit: int = Query(100, ge=1, le=1000),
) -> list[dict]:
    """Closed candles only, oldest first."""
    async with app.state.db.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT c.open_time, c.close_time, c.open, c.high, c.low, c.close, c.volume, c.trade_count
            FROM candles c JOIN assets a ON a.id = c.asset_id
            WHERE a.exchange = 'binance' AND a.symbol = $1 AND c.interval = $2
            ORDER BY c.open_time DESC LIMIT $3
            """,
            symbol.upper(), interval, limit,
        )
    return [dict(r) for r in reversed(rows)]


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


async def _active_symbols() -> set[str]:
    async with app.state.db.acquire() as conn:
        rows = await conn.fetch("SELECT symbol FROM assets WHERE is_active AND exchange = 'binance'")
    return {r["symbol"] for r in rows}


@app.websocket("/ws/v1/market/{symbol}")
async def market_stream(websocket: WebSocket, symbol: str) -> None:
    """Relays live Redis ticks (including unclosed candles: check `is_closed`).
    Sends {"type":"heartbeat"} when idle so clients can detect stale feeds."""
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
