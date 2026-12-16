---
name: feature-engineering
description: Develop, audit, and maintain quantitative technical indicators, market structure features (SMC, Fibonacci, Elliott Wave), multi-timeframe/cross-asset features, and normalization without look-ahead bias or training/inference skew. Activate when modifying src/feature_engineer.py, src/pdf_feature_extractor.py, src/regime_detector.py, or building new Polars/Pandas features.
---

# Feature Engineering

## 1. Purpose and Scope

This skill ensures all quantitative market features in **TradeMind AI** are:
- **Strictly causal** (zero look-ahead bias: features at timestamp $t$ use only data $\le t$).
- **Identical between training and inference** (single shared computation path and feature list).
- **Memory- and CPU-efficient** (vectorized NumPy/Pandas/Polars operations suitable for 16 GB RAM).

## 2. Relevant Project Architecture

- **Current `HEAD` state**:
  - `src/feature_engineer.py` (`engineer_features`) computes:
    - Lagged returns (`Return_Lag_1, 2, 3, 5, 10`) & rolling volatility (`Vol_5, 10, 20`).
    - Moving averages (`SMA_10, 20, 50, 200`, `EMA_9, 12, 20, 26, 50, 200`), Golden/Death Cross, distances, stack spread/order, support/resistance bounces.
    - Momentum/oscillators (`RSI_14`, `MACD`, `MACD_Signal`, `MACD_Hist`, `Stoch_K`, `Stoch_D`, `CCI_20`).
    - Volatility bands (`BB_Upper, BB_Lower, BB_Bandwidth, BB_Percent`).
    - SMC & Wave (`BOS`, `CHOCH`, `Bullish/Bearish_OB_High/Low`, `Sweep_High/Low`, `FVG_Bullish/Bearish`, `Elliott_Wave`).
    - Fibonacci distances (`Dist_Fib_{236,382,500,618,786}_{20,50}`).
  - `src/pdf_feature_extractor.py` adds candlestick & pattern features (`CDL_*`, `Pattern_Double_*`, `SMC_Breaker_*`, `SMC_Premium_Discount`).
  - `src/regime_detector.py` (`detect_market_regimes`) assigns `Regime_Label` (`0: Bull`, `1: Bear`, `2: Sideways`, `3: High Volatility`).
  - **Known `HEAD` issues to fix/avoid**:
    1. `detect_pivots_and_smc()` in `src/feature_engineer.py` uses `rolling(window=2*w+1, center=True)` and `.bfill()` on swing highs/lows—this introduces look-ahead bias!
    2. `feature_cols` is duplicated in `src/train_model.py` and `src/walk_forward.py`.

## 3. Important File and Directory References

- `src/feature_engineer.py` — Core indicator & SMC feature pipeline.
- `src/pdf_feature_extractor.py` — Candlestick & chart pattern features.
- `src/regime_detector.py` — Market regime classification (`detect_market_regimes`).
- `src/train_model.py` & `src/walk_forward.py` — Consumers of `feature_cols`.

## 4. Development Rules

1. **Zero look-ahead bias**:
   - Never use `rolling(..., center=True)`, `.bfill()`, future `.shift(-k)`, or full-dataset `.mean()`/`.std()`/`.min()`/`.max()` in feature computation.
   - Any pivot confirmation requiring $w$ bars of confirmation must only become visible at $t$ once bar $t$ has closed (i.e., a swing high at $t-w$ confirmed over $[t-2w, t]$).
2. **Single shared feature pipeline**:
   - Define `FEATURE_COLUMNS` and `compute_features(df)` in one place and import them in training, walk-forward validation, monitoring, and API inference.
3. **Fit scalers on train split only**:
   - If normalizing features (e.g., for PyTorch LSTM/GRU), fit `StandardScaler` / `RobustScaler` strictly on the training fold and persist the scaler artifact with the model. Tree models (LightGBM) do not require scaling.
4. **Explicit missing-value policy**:
   - Drop or mask initial warmup rows (e.g., first 200 bars for `SMA_200`), or use explicit causal `ffill()` where appropriate—never `bfill()`.
5. **Multi-timeframe alignment**:
   - When joining higher-timeframe features (e.g., `4h` trend onto `1h` bars), align only on **completed** higher-timeframe `close_time <= t` (`merge_asof(..., direction="backward")`).

## 5. Implementation Workflow

**Before implementation**
1. Read `src/feature_engineer.py` and `src/regime_detector.py`.
2. Check which features are listed in `meta_{ticker}_{interval}.pkl` (`feature_cols`) to preserve backward compatibility with saved models or bump model version if `feature_cols` changes.

**During implementation**
1. Sort input DataFrame by timestamp ascending (`open_time` / `Date`) and verify monotonic uniqueness before computing rolling/ewm features.
2. Implement indicators using vectorized Pandas/Polars/NumPy expressions.
3. Ensure causal pivot detection without `center=True`:

```python
# Causal swing high at t - w, confirmed only at time t (when bars t-2w .. t are all known)
window = 2 * w + 1
rolling_max = df["High"].rolling(window=window, min_periods=window).max()
is_confirmed_peak = df["High"].shift(w) == rolling_max
df["Last_Swing_High"] = df["High"].shift(w).where(is_confirmed_peak).ffill()
```

4. For cross-asset features (e.g., `BTCUSDT` return/volatility as context for `ETHUSDT`), join strictly by UTC `open_time` with causal forward-fill up to a bounded staleness limit.

**After implementation**
1. Run the **prefix-invariance (leakage) test**: compute features on `df[:T]` and `df[:T+50]`, and assert `features_prefix.iloc[-1]` equals `features_full.iloc[T-1]` within floating-point tolerance (`1e-9`).
2. Verify zero `NaN` / `inf` values after warmup period.

## 6. Code Quality Requirements

- Keep each indicator in a small, pure, unit-testable function (`compute_rsi`, `compute_macd`, etc.) with type hints.
- Avoid Python `for` loops over DataFrame rows when vectorized NumPy/Polars operations work; if stateful path logic is required (e.g., Order Blocks), operate on extracted NumPy arrays.
- Cast float features to `float32` where memory matters for large multi-symbol datasets on 16 GB RAM.

## 7. Common Mistakes to Avoid

- Using `center=True` in `rolling()` or `.bfill()` on early NaNs (leaks future prices).
- Computing `Regime_Label` or volatility percentiles over the entire dataset instead of causal/expanding or train-fitted windows.
- Changing feature formulas in inference without retraining models (training/inference skew).
- Joining higher-timeframe bars by `open_time` instead of `close_time` (leaks the future close of a still-open 4h/1d candle into earlier 1h bars).

## 8. Testing and Validation Procedures

- **Leakage invariance test** (mandatory for every new feature):
  ```python
  f_short = engineer_features_df(df.iloc[:300].copy())
  f_long = engineer_features_df(df.iloc[:350].copy())
  assert np.allclose(
      f_short[FEATURE_COLS].iloc[-1].values,
      f_long[FEATURE_COLS].iloc[299].values,
      rtol=1e-7, atol=1e-7, equal_nan=True
  )
  ```
- Verify `FEATURE_COLS` matches `meta['feature_cols']` used by `train_model.py` and `walk_forward.py`.

## 9. Integration Requirements

- **With `ml-model-development`**: Export canonical `FEATURE_COLS` and `compute_features()` so training, WFV, and inference stay 100% aligned.
- **With `database-engineering`**: Accept UTC-sorted OHLCV records and optionally persist computed feature snapshots.
- **With `backtesting-and-risk-management`**: Guarantee zero look-ahead bias so backtest equity curves are realistic.

## 10. Completion Checklist

- [ ] Zero `center=True`, `.bfill()`, or negative `.shift()` in feature calculations.
- [ ] Prefix-invariance leakage test passes for all features.
- [ ] Single shared `FEATURE_COLS` definition used across training, WFV, and inference.
- [ ] Multi-timeframe joins align on `close_time <= t`.
- [ ] Warmup NaNs and division-by-zero guards handled cleanly.
