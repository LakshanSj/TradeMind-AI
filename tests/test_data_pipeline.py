import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from data_pipeline.historical.binance_backfill import find_missing_candle_gaps, parse_rest_klines  # noqa: E402
from data_pipeline.processors.candle_aggregator import aggregate_candles  # noqa: E402


def test_parse_rest_klines_drops_unclosed_and_invalid():
    now = datetime(2026, 1, 1, 0, 2, 0, tzinfo=timezone.utc)
    t0 = int(datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
    t1 = int(datetime(2026, 1, 1, 0, 1, 0, tzinfo=timezone.utc).timestamp() * 1000)
    t2 = int(datetime(2026, 1, 1, 0, 2, 0, tzinfo=timezone.utc).timestamp() * 1000)

    rows = [
        [t0, "100", "105", "99", "102", "10", t0 + 59_999, "1000", 5],
        # Invalid high < close
        [t1, "102", "101", "100", "103", "10", t1 + 59_999, "1000", 5],
        # Unclosed (close_time > now)
        [t2, "103", "106", "102", "105", "10", t2 + 59_999, "1000", 5],
    ]
    parsed = parse_rest_klines(rows, now_utc=now)
    assert len(parsed) == 1
    assert parsed[0][0] == datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc)


def test_find_missing_candle_gaps():
    base = datetime(2026, 1, 1, 0, 0, tzinfo=timezone.utc)
    times = [base, base + timedelta(minutes=1), base + timedelta(minutes=4)]
    gaps = find_missing_candle_gaps(times)
    assert gaps == [(base + timedelta(minutes=2), base + timedelta(minutes=3))]


def test_aggregate_candles_drops_incomplete_buckets():
    # 7 one-minute candles starting at 00:00 -> one complete 5m bucket (00:00..00:04), partial 00:05..00:06 dropped
    times = pd.date_range("2026-01-01 00:00", periods=7, freq="1min", tz="UTC")
    df = pd.DataFrame(
        {
            "open_time": times,
            "open": [100.0 + i for i in range(7)],
            "high": [105.0 + i for i in range(7)],
            "low": [99.0 + i for i in range(7)],
            "close": [101.0 + i for i in range(7)],
            "volume": [10.0] * 7,
            "quote_volume": [1000.0] * 7,
            "trade_count": [5] * 7,
        }
    )
    agg = aggregate_candles(df, "5m")
    assert len(agg) == 1
    assert agg.iloc[0]["open"] == 100.0
    assert agg.iloc[0]["close"] == 105.0
    assert agg.iloc[0]["volume"] == 50.0
