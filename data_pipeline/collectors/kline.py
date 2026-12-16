"""Pure parsing/validation of Binance kline stream events (no I/O, easy to test)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any


class InvalidKline(ValueError):
    pass


@dataclass(frozen=True)
class Kline:
    symbol: str
    interval: str
    open_time: datetime
    close_time: datetime
    open: float
    high: float
    low: float
    close: float
    volume: float
    quote_volume: float
    trade_count: int
    is_closed: bool  # Binance "x": True only for finalised candles
    event_time_ms: int | None

    def to_event(self) -> dict[str, Any]:
        """JSON-safe payload published to Redis for live dashboards."""
        return {
            "symbol": self.symbol,
            "interval": self.interval,
            "open_time": int(self.open_time.timestamp() * 1000),
            "close_time": int(self.close_time.timestamp() * 1000),
            "open": self.open,
            "high": self.high,
            "low": self.low,
            "close": self.close,
            "volume": self.volume,
            "trade_count": self.trade_count,
            "is_closed": self.is_closed,
            "event_time": self.event_time_ms,
        }


def _ts(ms: int) -> datetime:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc)


def parse_kline_message(payload: dict[str, Any]) -> Kline | None:
    """Parse a combined-stream message. Returns None for non-kline events."""
    data = payload.get("data", payload)
    if data.get("e") != "kline":
        return None
    k = data.get("k")
    if not isinstance(k, dict):
        raise InvalidKline("missing kline body")
    try:
        kline = Kline(
            symbol=str(k["s"]).upper(),
            interval=str(k["i"]),
            open_time=_ts(int(k["t"])),
            close_time=_ts(int(k["T"])),
            open=float(k["o"]),
            high=float(k["h"]),
            low=float(k["l"]),
            close=float(k["c"]),
            volume=float(k["v"]),
            quote_volume=float(k["q"]),
            trade_count=int(k["n"]),
            is_closed=bool(k["x"]),
            event_time_ms=data.get("E"),
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise InvalidKline(f"malformed kline: {exc}") from exc

    if kline.high < max(kline.open, kline.close) or kline.low > min(kline.open, kline.close):
        raise InvalidKline("OHLC bounds violated")
    if kline.volume < 0 or kline.close_time <= kline.open_time:
        raise InvalidKline("invalid volume or time range")
    return kline
