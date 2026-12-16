"""Causal quantitative feature engineering shared identically by training and inference.

Follows feature-engineering skill:
- Zero look-ahead bias (no center=True, no bfill(), no negative shift).
- Single canonical FEATURE_COLUMNS list imported across training, evaluation, and inference.
- Clean division-by-zero and inf/NaN guards.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

FEATURE_COLUMNS: list[str] = [
    "return_1m",
    "return_5m",
    "return_15m",
    "ema_9_ratio",
    "ema_20_ratio",
    "ema_50_ratio",
    "macd_hist_norm",
    "rsi_14",
    "bb_bandwidth",
    "bb_percent",
    "volume_ratio",
    "volatility_20",
    "atr_14_norm",
]


def calculate_features(df: pd.DataFrame) -> pd.DataFrame:
    """Compute strictly causal technical features on an OHLCV DataFrame sorted by time."""
    if df.empty:
        out = df.copy()
        for col in FEATURE_COLUMNS:
            out[col] = pd.Series(dtype="float64")
        return out

    work = df.copy()
    if "open_time" in work.columns:
        work["open_time"] = pd.to_datetime(work["open_time"], utc=True)
        work = work.sort_values("open_time").reset_index(drop=True)

    close = work["close"].astype(float)
    high = work["high"].astype(float)
    low = work["low"].astype(float)
    volume = work["volume"].astype(float)

    # Causal log returns
    work["return_1m"] = np.log(close / close.shift(1).replace(0.0, np.nan))
    work["return_5m"] = np.log(close / close.shift(5).replace(0.0, np.nan))
    work["return_15m"] = np.log(close / close.shift(15).replace(0.0, np.nan))

    # Scale-invariant EMA ratios (stationary across BTC price regimes)
    ema_9 = close.ewm(span=9, min_periods=9, adjust=False).mean()
    ema_20 = close.ewm(span=20, min_periods=20, adjust=False).mean()
    ema_50 = close.ewm(span=50, min_periods=50, adjust=False).mean()
    work["ema_9_ratio"] = (close / ema_9.replace(0.0, np.nan)) - 1.0
    work["ema_20_ratio"] = (close / ema_20.replace(0.0, np.nan)) - 1.0
    work["ema_50_ratio"] = (close / ema_50.replace(0.0, np.nan)) - 1.0

    # Normalized MACD histogram
    ema_12 = close.ewm(span=12, min_periods=12, adjust=False).mean()
    ema_26 = close.ewm(span=26, min_periods=26, adjust=False).mean()
    macd = ema_12 - ema_26
    macd_sig = macd.ewm(span=9, min_periods=9, adjust=False).mean()
    work["macd_hist_norm"] = (macd - macd_sig) / close.replace(0.0, np.nan)

    # Wilder's RSI(14)
    delta = close.diff()
    gain = delta.clip(lower=0.0)
    loss = -delta.clip(upper=0.0)
    avg_gain = gain.ewm(alpha=1.0 / 14.0, min_periods=14, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1.0 / 14.0, min_periods=14, adjust=False).mean()
    rs = avg_gain / avg_loss.replace(0.0, np.nan)
    rsi = 100.0 - (100.0 / (1.0 + rs))
    # Handle all-gain (avg_loss == 0, avg_gain > 0) -> 100.0, flat -> 50.0
    rsi = rsi.where(~((avg_loss == 0.0) & (avg_gain > 0.0)), 100.0)
    rsi = rsi.where(~((avg_loss == 0.0) & (avg_gain == 0.0)), 50.0)
    work["rsi_14"] = rsi

    # Bollinger Bands (20, 2)
    bb_mid = close.rolling(window=20, min_periods=20).mean()
    bb_std = close.rolling(window=20, min_periods=20).std()
    bb_upper = bb_mid + 2.0 * bb_std
    bb_lower = bb_mid - 2.0 * bb_std
    bb_width = bb_upper - bb_lower
    work["bb_bandwidth"] = bb_width / bb_mid.replace(0.0, np.nan)
    work["bb_percent"] = (close - bb_lower) / bb_width.replace(0.0, np.nan)

    # Volume ratio
    vol_ma_20 = volume.rolling(window=20, min_periods=20).mean()
    work["volume_ratio"] = volume / vol_ma_20.replace(0.0, np.nan)

    # Rolling return volatility & normalized ATR(14)
    work["volatility_20"] = work["return_1m"].rolling(window=20, min_periods=20).std()
    prev_close = close.shift(1)
    tr = pd.concat(
        [
            high - low,
            (high - prev_close).abs(),
            (low - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    atr_14 = tr.ewm(alpha=1.0 / 14.0, min_periods=14, adjust=False).mean()
    work["atr_14_norm"] = atr_14 / close.replace(0.0, np.nan)

    return work.replace([np.inf, -np.inf], np.nan)
