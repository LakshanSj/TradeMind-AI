"""Export closed candles from TimescaleDB to Parquet for ML training."""
from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path

import asyncpg
import pandas as pd

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger("dataset-exporter")


async def export_symbol_parquet(
    pool: asyncpg.Pool,
    symbol: str,
    interval: str = "1m",
    output_dir: str | Path = "ml_engine/datasets",
) -> Path:
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{symbol.upper()}_{interval}.parquet"

    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT c.open_time, c.close_time, c.open, c.high, c.low, c.close, c.volume, c.trade_count
            FROM candles c
            JOIN assets a ON a.id = c.asset_id
            WHERE a.exchange = 'binance' AND a.symbol = $1 AND c.interval = $2
            ORDER BY c.open_time ASC
            """,
            symbol.upper(),
            interval,
        )

    df = pd.DataFrame([dict(r) for r in rows])
    df.to_parquet(out_path, index=False)
    logger.info("Exported %d rows to %s", len(df), out_path)
    return out_path


async def main() -> None:
    database_url = os.environ["DATABASE_URL"]
    symbols = [s.strip().upper() for s in os.getenv("TRADING_SYMBOLS", "BTCUSDT,ETHUSDT,SOLUSDT").split(",") if s.strip()]
    interval = os.getenv("EXPORT_INTERVAL", "1m")
    pool = await asyncpg.create_pool(database_url, min_size=1, max_size=4)
    try:
        for sym in symbols:
            await export_symbol_parquet(pool, sym, interval=interval)
    finally:
        await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
