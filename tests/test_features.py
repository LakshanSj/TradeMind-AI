import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ml_engine.features.technical_features import FEATURE_COLUMNS, calculate_features  # noqa: E402


def _synthetic_ohlcv(n: int = 250) -> pd.DataFrame:
    rng = np.random.default_rng(42)
    times = pd.date_range("2026-01-01", periods=n, freq="1min", tz="UTC")
    close = 50_000.0 + np.cumsum(rng.normal(0.0, 25.0, size=n))
    open_ = np.concatenate([[close[0]], close[:-1]])
    high = np.maximum(open_, close) + rng.uniform(1.0, 15.0, size=n)
    low = np.minimum(open_, close) - rng.uniform(1.0, 15.0, size=n)
    volume = rng.uniform(5.0, 100.0, size=n)
    return pd.DataFrame(
        {
            "open_time": times,
            "open": open_,
            "high": high,
            "low": low,
            "close": close,
            "volume": volume,
        }
    )


def test_features_have_no_lookahead_bias():
    df = _synthetic_ohlcv(220)
    cutoff = 150
    f_prefix = calculate_features(df.iloc[:cutoff].copy())
    f_full = calculate_features(df.copy())

    row_prefix = f_prefix[FEATURE_COLUMNS].iloc[-1].to_numpy(dtype=float)
    row_full = f_full[FEATURE_COLUMNS].iloc[cutoff - 1].to_numpy(dtype=float)
    assert np.allclose(row_prefix, row_full, rtol=1e-9, atol=1e-9, equal_nan=True)


def test_features_empty_and_no_infs():
    empty_out = calculate_features(pd.DataFrame(columns=["open_time", "open", "high", "low", "close", "volume"]))
    assert list(empty_out.columns) == ["open_time", "open", "high", "low", "close", "volume"] + FEATURE_COLUMNS
    assert len(empty_out) == 0

    df = _synthetic_ohlcv(120)
    df.loc[60, "volume"] = 0.0
    out = calculate_features(df)
    assert not np.isinf(out[FEATURE_COLUMNS].to_numpy(dtype=float)).any()
