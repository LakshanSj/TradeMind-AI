"""Async Binance public REST helpers for Futures & Spot klines, 24h tickers, and market catalog.

Public market endpoints only (no API keys required). All timestamps normalized to UTC.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import datetime, timezone
from typing import Any, Literal, Sequence

import httpx

logger = logging.getLogger("trademind.binance_client")

# data-api.binance.vision serves public spot klines/tickers without US geo-blocks (HTTP 451)
BINANCE_API_BASE = os.getenv("BINANCE_API_BASE", "https://data-api.binance.vision").rstrip("/")
BINANCE_FAPI_BASE = os.getenv("BINANCE_FAPI_BASE", "https://fapi.binance.com").rstrip("/")

BINANCE_KLINES_URL = f"{BINANCE_API_BASE}/api/v3/klines"
BINANCE_TICKER_24H_URL = f"{BINANCE_API_BASE}/api/v3/ticker/24hr"

BINANCE_FAPI_EXCHANGE_INFO_URL = f"{BINANCE_FAPI_BASE}/fapi/v1/exchangeInfo"
BINANCE_FAPI_KLINES_URL = f"{BINANCE_FAPI_BASE}/fapi/v1/klines"
BINANCE_FAPI_TICKER_24H_URL = f"{BINANCE_FAPI_BASE}/fapi/v1/ticker/24hr"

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


def _parse_kline_rows(rows: list[list[Any]]) -> tuple[list[dict[str, Any]], list[DbCandleTuple]]:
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


async def fetch_binance_klines(
    client: httpx.AsyncClient,
    symbol: str,
    interval: str,
    limit: int = 500,
    end_time_ms: int | None = None,
    market: Literal["futures", "spot"] = "futures",
) -> tuple[list[dict[str, Any]], list[DbCandleTuple]]:
    """Fetch klines from Binance Futures (preferred) or Spot public REST API.

    Falls back automatically between Futures and Spot if a pair isn't listed on the
    primary endpoint or the endpoint returns an HTTP error (e.g. HTTP 451 geo-block).
    Returns (all_candles_dicts, closed_candle_db_tuples).
    """
    params: dict[str, Any] = {
        "symbol": symbol.upper(),
        "interval": interval,
        "limit": max(1, min(int(limit), 1000)),
    }
    if end_time_ms is not None:
        params["endTime"] = int(end_time_ms)

    urls = (
        [BINANCE_FAPI_KLINES_URL, BINANCE_KLINES_URL]
        if market == "futures"
        else [BINANCE_KLINES_URL, BINANCE_FAPI_KLINES_URL]
    )

    last_exc: Exception | None = None
    for url in urls:
        try:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            rows: list[list[Any]] = resp.json()
            if isinstance(rows, list):
                return _parse_kline_rows(rows)
        except httpx.HTTPError as exc:
            last_exc = exc
            logger.warning("Binance klines request failed for %s (%s): %s", symbol, url, exc)
            continue

    if last_exc is not None:
        raise last_exc
    return [], []


def _parse_ticker_item(item: dict[str, Any]) -> dict[str, Any] | None:
    try:
        return {
            "symbol": str(item["symbol"]).upper(),
            "last_price": float(item["lastPrice"]),
            "price_change": float(item["priceChange"]),
            "price_change_percent": float(item["priceChangePercent"]),
            "high_price": float(item["highPrice"]),
            "low_price": float(item["lowPrice"]),
            "volume": float(item["volume"]),
            "quote_volume": float(item["quoteVolume"]),
        }
    except (KeyError, TypeError, ValueError):
        return None


async def fetch_binance_tickers_24h(
    client: httpx.AsyncClient,
    symbols: Sequence[str],
) -> list[dict[str, Any]]:
    """Fetch 24h ticker statistics for requested symbols (Futures-first, Spot supplement)."""
    clean_symbols = list(dict.fromkeys(s.upper() for s in symbols if s))
    if not clean_symbols:
        return []
    wanted = set(clean_symbols)
    by_symbol: dict[str, dict[str, Any]] = {}

    # 1. Try Binance USD-M Futures 24h tickers
    try:
        resp = await client.get(BINANCE_FAPI_TICKER_24H_URL)
        resp.raise_for_status()
        payload: list[dict[str, Any]] = resp.json()
        for item in payload:
            sym = str(item.get("symbol", "")).upper()
            if sym in wanted:
                parsed = _parse_ticker_item(item)
                if parsed is not None:
                    by_symbol[sym] = parsed
    except httpx.HTTPError as exc:
        logger.warning("Binance Futures 24h ticker fetch failed: %s", exc)

    # 2. Supplement any missing symbols from Spot batch endpoint
    missing = [s for s in clean_symbols if s not in by_symbol]
    if missing:
        try:
            resp = await client.get(
                BINANCE_TICKER_24H_URL,
                params={"symbols": json.dumps(missing, separators=(",", ":"))},
            )
            resp.raise_for_status()
            spot_payload: list[dict[str, Any]] = resp.json()
            for item in spot_payload:
                parsed = _parse_ticker_item(item)
                if parsed is not None:
                    by_symbol[parsed["symbol"]] = parsed
        except httpx.HTTPError as exc:
            logger.warning("Binance Spot 24h ticker supplement failed: %s", exc)

    return [by_symbol[s] for s in clean_symbols if s in by_symbol]


async def fetch_binance_futures_markets(client: httpx.AsyncClient) -> list[dict[str, Any]]:
    """Fetch all active Binance USD-M USDT perpetual futures markets with 24h stats.

    Falls back to Spot USDT markets from data-api.binance.vision if fapi.binance.com
    is unreachable or geo-blocked (e.g. HTTP 451 from US serverless regions).
    """
    try:
        info_resp, ticker_resp = await asyncio.gather(
            client.get(BINANCE_FAPI_EXCHANGE_INFO_URL),
            client.get(BINANCE_FAPI_TICKER_24H_URL),
        )
        info_resp.raise_for_status()
        ticker_resp.raise_for_status()

        info_data = info_resp.json()
        tickers_data: list[dict[str, Any]] = ticker_resp.json()
        ticker_map: dict[str, dict[str, Any]] = {}
        for item in tickers_data:
            parsed = _parse_ticker_item(item)
            if parsed is not None:
                ticker_map[parsed["symbol"]] = parsed

        catalog: list[dict[str, Any]] = []
        for s in info_data.get("symbols", []):
            if (
                s.get("contractType") != "PERPETUAL"
                or s.get("quoteAsset") != "USDT"
                or s.get("status") != "TRADING"
            ):
                continue
            sym = str(s.get("symbol", "")).upper()
            base = str(s.get("baseAsset", sym.replace("USDT", ""))).upper()
            t = ticker_map.get(sym, {})
            catalog.append(
                {
                    "symbol": sym,
                    "base_asset": base,
                    "quote_asset": "USDT",
                    "market_type": "futures",
                    "contract_type": "PERPETUAL",
                    "last_price": t.get("last_price"),
                    "price_change": t.get("price_change"),
                    "price_change_percent": t.get("price_change_percent"),
                    "high_price": t.get("high_price"),
                    "low_price": t.get("low_price"),
                    "volume": t.get("volume"),
                    "quote_volume": t.get("quote_volume") or 0.0,
                }
            )
        catalog.sort(key=lambda x: float(x.get("quote_volume") or 0.0), reverse=True)
        return catalog
    except Exception as exc:
        logger.warning("Binance Futures catalog fetch failed; falling back to Spot USDT pairs: %s", exc)

    # Fallback: Spot USDT pairs via data-api.binance.vision
    resp = await client.get(BINANCE_TICKER_24H_URL)
    resp.raise_for_status()
    payload: list[dict[str, Any]] = resp.json()
    fallback: list[dict[str, Any]] = []
    for item in payload:
        sym = str(item.get("symbol", "")).upper()
        if not sym.endswith("USDT"):
            continue
        parsed = _parse_ticker_item(item)
        if parsed is None:
            continue
        fallback.append(
            {
                "symbol": sym,
                "base_asset": sym[:-4],
                "quote_asset": "USDT",
                "market_type": "spot",
                "contract_type": "SPOT",
                "last_price": parsed["last_price"],
                "price_change": parsed["price_change"],
                "price_change_percent": parsed["price_change_percent"],
                "high_price": parsed["high_price"],
                "low_price": parsed["low_price"],
                "volume": parsed["volume"],
                "quote_volume": parsed["quote_volume"],
            }
        )
    fallback.sort(key=lambda x: float(x.get("quote_volume") or 0.0), reverse=True)
    return fallback
