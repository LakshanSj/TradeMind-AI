"""Async Binance public REST helpers for on-demand klines and 24h ticker stats.

Public market endpoints only (no API keys required). All timestamps normalized to UTC.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from typing import Any, Sequence

import httpx

logger = logging.getLogger("trademind.binance_client")

# data-api.binance.vision serves public spot klines/tickers without US geo-blocks (HTTP 451)
BINANCE_API_BASE = os.getenv("BINANCE_API_BASE", "https://data-api.binance.vision").rstrip("/")
BINANCE_KLINES_URL = f"{BINANCE_API_BASE}/api/v3/klines"
BINANCE_TICKER_24H_URL = f"{BINANCE_API_BASE}/api/v3/ticker/24hr"

INTERVAL_SECONDS: dict[str, int] = {
    "1m": 60,
    "3m": 180,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1h": 3600,
    "2h": 7200,
    "4h": 14400,
    "1d": 86400,
    "1w": 604800,
}

DbCandleTuple = tuple[datetime, datetime, float, float, float, float, float, float, int]


async def fetch_binance_klines(
    client: httpx.AsyncClient,
    symbol: str,
    interval: str,
    limit: int = 500,
    end_time_ms: int | None = None,
) -> tuple[list[dict[str, Any]], list[DbCandleTuple]]:
    """Fetch klines from Binance public REST API.

    Returns (all_candles_dicts, closed_candle_db_tuples).
    """
    params: dict[str, Any] = {
        "symbol": symbol.upper(),
        "interval": interval,
        "limit": max(1, min(int(limit), 1000)),
    }
    if end_time_ms is not None:
        params["endTime"] = int(end_time_ms)

    resp = await client.get(BINANCE_KLINES_URL, params=params)
    resp.raise_for_status()
    rows: list[list[Any]] = resp.json()

    now_utc = datetime.now(timezone.utc)
    all_candles: list[dict[str, Any]] = []
    closed_tuples: list[DbCandleTuple] = []

    for r in rows:
        try:
            open_time = datetime.fromtimestamp(int(r[0]) / 1000, tz=timezone.utc)
            close_time = datetime.fromtimestamp(int(r[6]) / 1000, tz=timezone.utc)
            o = float(r[1])
            h = float(r[2])
            l = float(r[3])
            c = float(r[4])
            v = float(r[5])
            q = float(r[7])
            trades = int(r[8])
        except (IndexError, TypeError, ValueError):
            continue

        if h < max(o, c) or l > min(o, c) or v < 0 or close_time <= open_time:
            continue

        all_candles.append(
            {
                "open_time": open_time,
                "close_time": close_time,
                "open": o,
                "high": h,
                "low": l,
                "close": c,
                "volume": v,
                "trade_count": trades,
            }
        )
        if close_time <= now_utc:
            closed_tuples.append((open_time, close_time, o, h, l, c, v, q, trades))

    return all_candles, closed_tuples


async def fetch_binance_tickers_24h(
    client: httpx.AsyncClient,
    symbols: Sequence[str],
) -> list[dict[str, Any]]:
    """Fetch 24h ticker statistics for a list of Binance spot symbols."""
    clean_symbols = [s.upper() for s in symbols if s]
    if not clean_symbols:
        return []

    resp = await client.get(
        BINANCE_TICKER_24H_URL,
        params={"symbols": json.dumps(clean_symbols, separators=(",", ":"))},
    )
    resp.raise_for_status()
    payload: list[dict[str, Any]] = resp.json()

    results: list[dict[str, Any]] = []
    for item in payload:
        try:
            results.append(
                {
                    "symbol": str(item["symbol"]).upper(),
                    "last_price": float(item["lastPrice"]),
                    "price_change": float(item["priceChange"]),
                    "price_change_percent": float(item["priceChangePercent"]),
                    "high_price": float(item["highPrice"]),
                    "low_price": float(item["lowPrice"]),
                    "volume": float(item["volume"]),
                    "quote_volume": float(item["quoteVolume"]),
                }
            )
        except (KeyError, TypeError, ValueError):
            logger.warning("Skipping malformed ticker payload: %s", item)
            continue

    return results
