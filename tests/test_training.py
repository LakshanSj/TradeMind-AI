import importlib.util
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def _make_df(n: int = 300) -> pd.DataFrame:
    rng = np.random.default_rng(7)
    times = pd.date_range("2026-01-01", periods=n, freq="1min", tz="UTC")
    close = 40_000.0 + np.cumsum(rng.normal(0.0, 40.0, size=n))
    open_ = np.concatenate([[close[0]], close[:-1]])
    return pd.DataFrame(
        {
            "open_time": times,
            "open": open_,
            "high": np.maximum(open_, close) + 5.0,
            "low": np.minimum(open_, close) - 5.0,
            "close": close,
            "volume": rng.uniform(10.0, 50.0, size=n),
        }
    )


def test_purged_split_respects_chronology_and_gap():
    if importlib.util.find_spec("lightgbm") is None or importlib.util.find_spec("sklearn") is None:
        return
    from ml_engine.training.train_lightgbm import chronological_purged_split, create_horizon_targets

    df = create_horizon_targets(_make_df(300), horizon_bars=15)
    splits = chronological_purged_split(df, horizon_bars=15)
    assert splits.train["open_time"].max() < splits.val["open_time"].min()
    assert splits.val["open_time"].max() < splits.test["open_time"].min()
    gap_tv = (splits.val["open_time"].min() - splits.train["open_time"].max()).total_seconds() / 60.0
    gap_vt = (splits.test["open_time"].min() - splits.val["open_time"].max()).total_seconds() / 60.0
    assert gap_tv >= 15.0
    assert gap_vt >= 15.0


def test_lightgbm_smoke_training(tmp_path):
    if importlib.util.find_spec("lightgbm") is None or importlib.util.find_spec("sklearn") is None:
        return
    from ml_engine.training.train_lightgbm import train_from_dataframe

    res = train_from_dataframe(_make_df(350), symbol="BTCUSDT", horizon_bars=15, model_dir=tmp_path)
    assert Path(res["artifact_path"]).exists()
    assert res["metrics"]["model_log_loss"] > 0.0
