---
name: ml-model-development
description: Build, train, validate, calibrate, version, and persist ML prediction models (LightGBM, Random Forest baselines, compact PyTorch LSTM/GRU/TCN/Transformer) using chronological splits and walk-forward validation. Activate when modifying src/train_model.py, src/walk_forward.py, src/monitor.py, adding MLflow tracking, or tuning multi-horizon models.
---

# ML Model Development

## 1. Purpose and Scope

This skill governs model training, chronological validation, probability calibration, experiment tracking, and artifact persistence for **TradeMind AI** within local hardware limits (Ryzen 5 7000-series, 16 GB RAM, RTX 3050 4 GB VRAM).

It covers:
- **Primary models**: CPU-friendly **LightGBM** (Regressor & Classifier) + Scikit-learn baselines (Random Forest, Logistic/Ridge).
- **Neural experiments**: Compact **PyTorch** LSTM, GRU, TCN, or small Transformer models with strict VRAM/memory budgets (`<= 2 GB` peak VRAM, small batch sizes, mixed precision or CPU fallback).
- **Multi-horizon separation**: Distinct models/configs per prediction horizon (e.g., `1h`, `4h`, `1d`).
- **Evaluation & persistence**: Chronological splits, purged walk-forward validation, probability calibration, SHAP explainability, and MLflow/versioned artifact storage.

## 2. Relevant Project Architecture

- **Current `HEAD` state**:
  - `src/train_model.py` trains global `lgb.Booster` Regressor (`Target_Close`) and Classifier (`Target_Direction`) using an 80/20 chronological split, plus regime-specialized models (`lgb_reg_{t}_{i}_regime_{label}.txt`, `lgb_clf_{t}_{i}_regime_{label}.txt`), and saves `models/meta_{t}_{i}.pkl`.
  - `src/walk_forward.py` runs expanding/rolling walk-forward validation (`run_wfv`) and computes Sharpe ratio and Max Drawdown.
  - `src/monitor.py` tracks live prediction decay (`logs/monitor_{t}_{i}.csv`).
  - **Not yet in `HEAD`**: MLflow tracking, probability calibration (`CalibratedClassifierCV` / Platt / Isotonic), PyTorch sequence models, and the `shap` library (not listed in `requirements.txt` yet).
  - **Important `HEAD` detail**: `src/train_model.py` predicts `Target_Close = df['Close'].shift(-1)` (raw price level) and `Target_Direction = (Close.shift(-1) > Close)`. Note that raw price regression struggles with non-stationary crypto price regimes; predicting **log-return** or **percentage return** (`(Close[t+h] - Close[t]) / Close[t]`) and reconstructing price is generally superior for new horizons.

## 3. Important File and Directory References

- `src/train_model.py` — LightGBM training pipeline and regime-specialized model training.
- `src/walk_forward.py` — Walk-forward validation (`run_wfv`).
- `src/monitor.py` — Out-of-sample accuracy monitoring & regime-routed inference.
- `src/regime_detector.py` — Regime labels (`0..3`).
- `requirements.txt` — Currently includes `lightgbm>=4.0.0`, `scikit-learn>=1.2.0`, `torch>=2.0.0` (CPU index URL currently!).

## 4. Development Rules

1. **Never use random splits for time series**: Never use `train_test_split(..., shuffle=True)` or standard K-Fold CV. Always use chronological splits or purged/embargoed walk-forward validation.
2. **Keep horizons separate**: Never mix `1h`, `4h`, and `1d` targets in one unconditioned model. Train and version separate artifacts per `(symbol, interval, horizon)`.
3. **Prioritize CPU LightGBM**: LightGBM with shallow trees (`num_leaves <= 31`, `max_depth <= 6`, `learning_rate <= 0.05`) is the default workhorse. Only use PyTorch when sequence modeling adds verified out-of-sample lift over LightGBM.
4. **Respect 4 GB VRAM & 16 GB RAM**: For PyTorch models, cap hidden sizes (e.g., 64–128), sequence lengths (e.g., 32–96), and batch sizes (e.g., 32–64), call `torch.cuda.empty_cache()` between runs, and support clean CPU fallback.
5. **Calibrate probabilities**: Raw classifier scores (especially under class imbalance or tree boosting) must be calibrated on a held-out chronological validation fold (Platt scaling or Isotonic regression) before feeding `prediction-and-signal-engine`.
6. **Version every model**: Record `feature_cols`, `horizon`, `train_start`, `train_end`, `scaler` (if any), and validation metrics in model metadata (`meta_*.pkl` or MLflow).

## 5. Implementation Workflow

**Before implementation**
1. Inspect `src/train_model.py` and `src/walk_forward.py` to see current `reg_params`, `clf_params`, and artifact naming (`lgb_reg_{t}_{i}.txt`).
2. Confirm the exact target definition (`horizon` bars ahead, return vs. direction vs. quantile).

**During implementation**
1. Load features from the shared `feature-engineering` pipeline (`FEATURE_COLS`).
2. Split chronologically into `[train | calibration/val | test]` (or walk-forward folds) with a purge gap of `horizon` bars between train and val/test to prevent label overlap leakage.
3. Train baseline (e.g., Ridge/Logistic or Persistence) alongside LightGBM so every model is benchmarked against a simple baseline.
4. Fit probability calibrator on validation fold only; evaluate Brier score, log-loss, ROC-AUC, directional accuracy, and RMSE/MAE on the untouched test fold.
5. Save model artifacts + metadata atomically (write temp file then rename) so `src/api/main.py` `_model_cache` never reads a half-written file.

**After implementation**
1. Run walk-forward validation across multiple market regimes (bull, bear, sideways, high-vol).
2. Verify saved artifacts load cleanly in `get_cached_models()` and produce deterministic inference.

## 6. Code Quality Requirements

- Set deterministic seeds (`random_state=42`, `torch.manual_seed(42)`) for reproducibility.
- Log all training metrics, hyperparameters, and dataset date ranges clearly (console/structured logs + MLflow when enabled).
- Avoid silent fallback bugs: if a regime-specific model is missing or has `< 50` training samples, log explicitly and fall back to the global model (as `src/monitor.py` does).

## 7. Common Mistakes to Avoid

- Using `shuffle=True` or normalizing/fitting `StandardScaler` before splitting chronologically.
- Failing to purge `horizon` rows at split boundaries when predicting multi-step targets ($t+h$).
- Using `Target_Close` raw price regression across 5x crypto bull/bear price swings without testing return targets.
- Overwriting production `models/*.txt` mid-read without atomic file replacement or cache invalidation.
- Leaving large PyTorch tensors on GPU across training folds, causing CUDA OOM on the 4 GB RTX 3050.

## 8. Testing and Validation Procedures

- Run a fast smoke training & WFV test on a synthetic or small 500-row dataset:
  ```bash
  pytest tests/test_ml_pipeline.py -v
  ```
- Assert:
  - Chronological order: `train_df['Date'].max() < val_df['Date'].min() < test_df['Date'].min()`.
  - Saved `meta_*.pkl` contains `feature_cols` matching the model's `num_feature()`.
  - Calibrated probabilities lie in `[0.0, 1.0]` and Brier score improves or matches uncalibrated baseline.

## 9. Integration Requirements

- **With `feature-engineering`**: Consume canonical `FEATURE_COLS` and causal features only.
- **With `prediction-and-signal-engine`**: Output calibrated `P(UP)`, `P(DOWN)`, `P(NEUTRAL)` (when 3-class), expected return, and uncertainty/volatility estimate.
- **With `fastapi-backend`**: Persist artifacts atomically so `_model_cache` reloads cleanly via `mtime` or version tag.

## 10. Completion Checklist

- [ ] Strictly chronological splits (with purge gap for multi-step horizons).
- [ ] Baseline comparison recorded alongside candidate model.
- [ ] Probabilities calibrated on held-out validation fold.
- [ ] Separate models/configs per horizon and symbol/interval.
- [ ] Memory/VRAM usage stays well within 16 GB RAM / 4 GB VRAM.
- [ ] Artifacts and metadata saved atomically and verified on reload.
