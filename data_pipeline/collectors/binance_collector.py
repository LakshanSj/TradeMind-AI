"""Binance public kline collector.

- Subscribes to <symbol>@kline_1m streams (no API key needed).
- Publishes EVERY update (live, unclosed included) to Redis channel market:<SYMBOL>.
- Persists ONLY finalised candles (k.x == true) to TimescaleDB, idempotently.
- Reconnects with exponential backoff.

Known limitation: candles missed during a disconnect are NOT yet backfilled
(REST reconciliation is the next milestone).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import random

import asyncpg
import redis.asyncio as redis
import websockets

from kline import InvalidKline, Kline, parse_kline_message

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger("binance-collector")

DATABASE_URL = os.environ["DATABASE_URL"]
REDIS_URL = os.environ["REDIS_URL"]
WS_BASE_URL = os.getenv("BINANCE_WS_URL", "wss://stream.binance.com:9443/stream")
SYMBOLS = [s.strip().lower() for s in os.getenv("TRADING_SYMBOLS", "btcusdt,ethusdt,enausdt,bnbusdt,xrpusdt").split(",") if s.strip()]
INTERVAL = "1m"
MAX_BACKOFF_SECONDS = 60

UPSERT_SQL = """
INSERT INTO candles (asset_id, interval, open_time, close_time, open, high, low, close,
                     volume, quote_volume, trade_count)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
ON CONFLICT (asset_id, interval, open_time) DO UPDATE SET
    close_time = EXCLUDED.close_time, open = EXCLUDED.open, high = EXCLUDED.high,
    low = EXCLUDED.low, close = EXCLUDED.close, volume = EXCLUDED.volume,
    quote_volume = EXCLUDED.quote_volume, trade_count = EXCLUDED.trade_count
"""


async def get_asset_ids(pool: asyncpg.Pool) -> dict[str, int]:
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT id, symbol FROM assets WHERE exchange = 'binance'")
    return {r["symbol"].lower(): r["id"] for r in rows}


async def save_closed_candle(pool: asyncpg.Pool, asset_id: int, k: Kline) -> None:
    async with pool.acquire() as conn:
        await conn.execute(
            UPSERT_SQL, asset_id, k.interval, k.open_time, k.close_time,
            k.open, k.high, k.low, k.close, k.volume, k.quote_volume, k.trade_count,
        )


async def handle_message(raw: str, pool: asyncpg.Pool, rds: redis.Redis, asset_ids: dict[str, int]) -> None:
    try:
        kline = parse_kline_message(json.loads(raw))
    except (json.JSONDecodeError, InvalidKline) as exc:
        logger.warning("Dropping bad message: %s", exc)
        return
    if kline is None or kline.symbol.lower() not in asset_ids:
        return

    await rds.publish(f"market:{kline.symbol}", json.dumps(kline.to_event()))

    if kline.is_closed:
        await save_closed_candle(pool, asset_ids[kline.symbol.lower()], kline)
        logger.info("%s | closed %s candle | close=%s", kline.symbol, kline.interval, kline.close)


async def run_collector() -> None:
    pool = await asyncpg.create_pool(DATABASE_URL, min_size=1, max_size=5)
    rds = redis.from_url(REDIS_URL, decode_responses=True)
    try:
        asset_ids = await get_asset_ids(pool)
        missing = set(SYMBOLS) - set(asset_ids)
        if missing:
            raise RuntimeError(f"Symbols missing from assets table: {sorted(missing)}")

        streams = "/".join(f"{s}@kline_{INTERVAL}" for s in SYMBOLS)
        url = f"{WS_BASE_URL}?streams={streams}"
        backoff = 1.0
        while True:
            try:
                logger.info("Connecting to Binance WebSocket")
                async with websockets.connect(url, ping_interval=20, ping_timeout=20, max_size=2**20) as ws:
                    logger.info("Connected. Subscribed to: %s", ", ".join(SYMBOLS))
                    backoff = 1.0
                    async for message in ws:
                        await handle_message(message, pool, rds, asset_ids)
                # Binance closes connections after 24h; loop reconnects.
                logger.info("WebSocket closed by server; reconnecting")
            except asyncio.CancelledError:
                raise
            except Exception:
                delay = min(backoff, MAX_BACKOFF_SECONDS) + random.uniform(0, 1)
                logger.exception("WebSocket error. Reconnecting in %.1fs", delay)
                await asyncio.sleep(delay)
                backoff = min(backoff * 2, MAX_BACKOFF_SECONDS)
    finally:
        await rds.aclose()
        await pool.close()


if __name__ == "__main__":
    asyncio.run(run_collector())
