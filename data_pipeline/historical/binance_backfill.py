"""Binance REST historical 1m kline backfill & gap detection.

Follows binance-market-data skill:
- Public GET /api/v3/klines (no API key required).
- Respects X-MBX-USED-WEIGHT-1M and handles HTTP 429/418 Retry-After backoff.
- Never stores unclosed candles (filters close_time <= current UTC time).
- Resumes from latest DB open_time if present and writes idempotently in transactions.
"""
from __future__ import annotations

import asyncio
import logging
import os
import random
from datetime import datetime, timedelta, timezone
from typing import Any, Sequence

import asyncpg
import httpx

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger("binance-backfill")

BINANCE_KLINES_URL = "https://api.binance.com/api/v3/klines"
DEFAULT_SYMBOLS = ["BTCUSDT", "ETHUSDT", "ENAUSDT", "BNBUSDT", "XRPUSDT"]
INTERVAL_STEP_MS: dict[str, int] = {
    "1m": 60_000,
    "3m": 180_000,
    "5m": 300_000,
    "15m": 900_000,
    "30m": 1_800_000,
    "1h": 3_600_000,
    "2h": 7_200_000,
    "4h": 14_400_000,
    "1d": 86_400_000,
    "1w": 604_800_000,
}
DEFAULT_INTERVALS = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"]
WEIGHT_SOFT_LIMIT = 1000
MAX_RETRIES = 6

INSERT_SQL = """
INSERT INTO candles (
    asset_id, interval, open_time, close_time,
    open, high, low, close, volume, quote_volume, trade_count
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
ON CONFLICT (asset_id, interval, open_time) DO NOTHING
"""


def parse_rest_klines(
    rows: Sequence[Sequence[Any]],
    now_utc: datetime | None = None,
) -> list[tuple[datetime, datetime, float, float, float, float, float, float, int]]:
    """Parse Binance REST kline arrays into validated closed UTC candle tuples."""
    cutoff = now_utc or datetime.now(timezone.utc)
    parsed: list[tuple[datetime, datetime, float, float, float, float, float, float, int]] = []
    for r in rows:
        open_time = datetime.fromtimestamp(int(r[0]) / 1000, tz=timezone.utc)
        close_time = datetime.fromtimestamp(int(r[6]) / 1000, tz=timezone.utc)
        if close_time > cutoff:
            # Skip in-progress candle
            continue
        o, h, l, c, v, q = float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[5]), float(r[7])
        trades = int(r[8])
        if h < max(o, c) or l > min(o, c) or v < 0 or close_time <= open_time:
            continue
        parsed.append((open_time, close_time, o, h, l, c, v, q, trades))
    return parsed


def find_missing_candle_gaps(
    open_times: Sequence[datetime],
    expected_step: timedelta = timedelta(minutes=1),
) -> list[tuple[datetime, datetime]]:
    """Return (gap_start, gap_end) pairs where consecutive candles exceed expected_step."""
    if len(open_times) < 2:
        return []
    ordered = sorted(open_times)
    gaps: list[tuple[datetime, datetime]] = []
    for prev, curr in zip(ordered, ordered[1:]):
        if curr - prev > expected_step:
            gaps.append((prev + expected_step, curr - expected_step))
    return gaps


async def _fetch_page_with_backoff(
    client: httpx.AsyncClient,
    symbol: str,
    start_time_ms: int,
    interval: str = "1m",
) -> list[list[Any]]:
    for attempt in range(MAX_RETRIES):
        resp = await client.get(
            BINANCE_KLINES_URL,
            params={"symbol": symbol, "interval": interval, "startTime": start_time_ms, "limit": 1000},
        )
        if resp.status_code in (418, 429) or resp.status_code >= 500:
            retry_after = float(resp.headers.get("Retry-After", "0") or 0)
            backoff = max(retry_after, min(60.0, (2 ** attempt) + random.uniform(0, 1)))
            logger.warning("%s HTTP %s; sleeping %.1fs", symbol, resp.status_code, backoff)
            await asyncio.sleep(backoff)
            continue
        resp.raise_for_status()
        used_weight = int(resp.headers.get("X-MBX-USED-WEIGHT-1M", "0") or 0)
        if used_weight >= WEIGHT_SOFT_LIMIT:
            logger.info("Rate-limit weight %s near cap; pausing 5s", used_weight)
            await asyncio.sleep(5.0)
        return resp.json()
    raise RuntimeError(f"Exceeded max retries fetching {symbol} klines from {start_time_ms}")


async def backfill_symbol(
    pool: asyncpg.Pool,
    client: httpx.AsyncClient,
    symbol: str,
    start_date: datetime,
    interval: str = "1m",
) -> int:
    if interval not in INTERVAL_STEP_MS:
        raise ValueError(f"Unsupported interval: {interval}")
    step_ms = INTERVAL_STEP_MS[interval]
    step_delta = timedelta(milliseconds=step_ms)

    async with pool.acquire() as conn:
        asset_id = await conn.fetchval(
            "SELECT id FROM assets WHERE exchange = 'binance' AND symbol = $1", symbol
        )
        if asset_id is None:
            raise ValueError(f"Unknown asset in DB: {symbol}")
        latest_open = await conn.fetchval(
            "SELECT MAX(open_time) FROM candles WHERE asset_id = $1 AND interval = $2",
            asset_id,
            interval,
        )

    cursor_dt = max(start_date, latest_open + step_delta) if latest_open else start_date
    start_ms = int(cursor_dt.timestamp() * 1000)
    total_inserted = 0

    while True:
        rows = await _fetch_page_with_backoff(client, symbol, start_ms, interval=interval)
        if not rows:
            break
        candles = parse_rest_klines(rows)
        if candles:
            records = [(asset_id, interval, *c) for c in candles]
            async with pool.acquire() as conn:
                async with conn.transaction():
                    await conn.executemany(INSERT_SQL, records)
            total_inserted += len(records)
            logger.info("%s [%s]: processed %d closed candles (total=%d)", symbol, interval, len(records), total_inserted)

        next_ms = int(rows[-1][0]) + step_ms
        if next_ms <= start_ms:
            raise RuntimeError("Backfill cursor did not advance")
        if len(rows) < 1000 or not candles:
            break
        start_ms = next_ms
        await asyncio.sleep(0.25)

    return total_inserted


async def main() -> None:
    database_url = os.environ["DATABASE_URL"]
    symbols = [
        s.strip().upper()
        for s in os.getenv("TRADING_SYMBOLS", ",".join(DEFAULT_SYMBOLS)).split(",")
        if s.strip()
    ]
    intervals = [
        iv.strip()
        for iv in os.getenv("BACKFILL_INTERVALS", ",".join(DEFAULT_INTERVALS)).split(",")
        if iv.strip()
    ]
    start_date = datetime.fromisoformat(os.getenv("BACKFILL_START_DATE", "2025-01-01T00:00:00+00:00"))
    if start_date.tzinfo is None:
        start_date = start_date.replace(tzinfo=timezone.utc)

    pool = await asyncpg.create_pool(database_url, min_size=1, max_size=5)
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            for symbol in symbols:
                for interval in intervals:
                    await backfill_symbol(pool, client, symbol, start_date, interval=interval)
    finally:
        await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
