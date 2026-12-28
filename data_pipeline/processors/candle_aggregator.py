"""Aggregate 1m closed candles into higher timeframes (5m, 15m, 30m, 1h, 4h, 1d).

Only emits complete higher-timeframe buckets so partial bars never leak into training sets.
"""
from __future__ import annotations

import asyncio
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Sequence

import asyncpg
import pandas as pd

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger("candle-aggregator")

INTERVAL_MINUTES: dict[str, int] = {
    "5m": 5,
    "15m": 15,
    "30m": 30,
    "1h": 60,
    "4h": 240,
    "1d": 1440,
}

UPSERT_AGG_SQL = """
INSERT INTO candles (
    asset_id, interval, open_time, close_time,
    open, high, low, close, volume, quote_volume, trade_count
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
ON CONFLICT (asset_id, interval, open_time) DO UPDATE SET
    close_time = EXCLUDED.close_time, open = EXCLUDED.open, high = EXCLUDED.high,
    low = EXCLUDED.low, close = EXCLUDED.close, volume = EXCLUDED.volume,
    quote_volume = EXCLUDED.quote_volume, trade_count = EXCLUDED.trade_count
"""


def aggregate_candles(df_1m: pd.DataFrame, target_interval: str) -> pd.DataFrame:
    """Aggregate sorted 1m OHLCV DataFrame into `target_interval`, dropping incomplete buckets."""
    if target_interval not in INTERVAL_MINUTES:
        raise ValueError(f"Unsupported target interval: {target_interval}")
    if df_1m.empty:
        return pd.DataFrame(
            columns=[
                "open_time", "close_time", "open", "high", "low",
                "close", "volume", "quote_volume", "trade_count",
            ]
        )

    minutes = INTERVAL_MINUTES[target_interval]
    rule = f"{minutes}min"
    work = df_1m.copy()
    work["open_time"] = pd.to_datetime(work["open_time"], utc=True)
    work = work.sort_values("open_time").drop_duplicates(subset=["open_time"]).set_index("open_time")

    grouped = work.resample(rule, label="left", closed="left").agg(
        open=("open", "first"),
        high=("high", "max"),
        low=("low", "min"),
        close=("close", "last"),
        volume=("volume", "sum"),
        quote_volume=("quote_volume", "sum"),
        trade_count=("trade_count", "sum"),
        bar_count=("close", "count"),
    )

    # Keep only complete buckets (all constituent 1m candles present)
    complete = grouped[grouped["bar_count"] == minutes].drop(columns=["bar_count"]).reset_index()
    complete["close_time"] = complete["open_time"] + pd.Timedelta(minutes=minutes) - pd.Timedelta(milliseconds=1)
    return complete[
        [
            "open_time", "close_time", "open", "high", "low",
            "close", "volume", "quote_volume", "trade_count",
        ]
    ]


async def aggregate_symbol(
    pool: asyncpg.Pool,
    symbol: str,
    intervals: Sequence[str] = tuple(INTERVAL_MINUTES.keys()),
) -> None:
    async with pool.acquire() as conn:
        asset_id = await conn.fetchval(
            "SELECT id FROM assets WHERE exchange = 'binance' AND symbol = $1", symbol
        )
        if asset_id is None:
            raise ValueError(f"Unknown asset: {symbol}")
        rows = await conn.fetch(
            """
            SELECT open_time, close_time, open, high, low, close,
                   volume, COALESCE(quote_volume, 0.0) AS quote_volume,
                   COALESCE(trade_count, 0) AS trade_count
            FROM candles
            WHERE asset_id = $1 AND interval = '1m'
            ORDER BY open_time ASC
            """,
            asset_id,
        )
    if not rows:
        logger.info("%s: no 1m candles to aggregate", symbol)
        return

    df_1m = pd.DataFrame([dict(r) for r in rows])
    for interval in intervals:
        agg_df = aggregate_candles(df_1m, interval)
        if agg_df.empty:
            continue
        records = [
            (
                asset_id,
                interval,
                row.open_time.to_pydatetime().replace(tzinfo=timezone.utc),
                row.close_time.to_pydatetime().replace(tzinfo=timezone.utc),
                float(row.open),
                float(row.high),
                float(row.low),
                float(row.close),
                float(row.volume),
                float(row.quote_volume),
                int(row.trade_count),
            )
            for row in agg_df.itertuples(index=False)
        ]
        async with pool.acquire() as conn:
            async with conn.transaction():
                await conn.executemany(UPSERT_AGG_SQL, records)
        logger.info("%s [%s]: upserted %d complete candles", symbol, interval, len(records))


async def main() -> None:
    database_url = os.environ["DATABASE_URL"]
    symbols = [s.strip().upper() for s in os.getenv("TRADING_SYMBOLS", "BTCUSDT,ETHUSDT,ENAUSDT,BNBUSDT,XRPUSDT").split(",") if s.strip()]
    pool = await asyncpg.create_pool(database_url, min_size=1, max_size=5)
    try:
        for symbol in symbols:
            await aggregate_symbol(pool, symbol)
    finally:
        await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
