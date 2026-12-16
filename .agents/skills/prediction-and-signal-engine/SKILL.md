---
name: prediction-and-signal-engine
description: Convert ML model outputs into calibrated UP/DOWN/NEUTRAL probabilities, expected returns, volatility estimates, regime-aware confidence scores, and fee/slippage-aware BUY/SELL/HOLD signals with SHAP explanations. Activate when designing signal generation logic, multi-model consensus, regime routing, or explainability endpoints.
---

# Prediction and Signal Engine

## 1. Purpose and Scope

This skill bridges raw ML predictions and human-interpretable research decisions in **TradeMind AI**. It converts model outputs into:
- Calibrated directional probabilities (`P(UP)`, `P(DOWN)`, `P(NEUTRAL)`).
- Expected return and uncertainty / volatility estimates (e.g., ATR or rolling std).
- Fee-, slippage-, and regime-aware `BUY`, `SELL`, and `HOLD` signals.
- Multi-model agreement and SHAP/feature-attribution explanations.

This is a **decision-support signal engine**, never an automated order-execution router.

## 2. Relevant Project Architecture

- **Current `HEAD` state**:
  - `src/api/main.py` (`/api/predictions` and `/api/explainability`) and `src/monitor.py` currently generate raw `Predicted_Close` and binary `pred_dir_prob > 0.5 -> "Up" / "Down"` using regime routing (`Regime_Label` 0..3 -> specialized model if trained, else global).
  - **Not yet in `HEAD`**: True 3-class `UP / DOWN / NEUTRAL` probabilities, transaction-cost-adjusted expected return thresholds, multi-model agreement scoring, and `BUY / SELL / HOLD` signal objects with confidence bands.

## 3. Important File and Directory References

- `src/api/main.py` — `/api/predictions`, `/api/explainability`, `get_cached_models()`.
- `src/monitor.py` — Regime-routed prediction generation.
- `src/regime_detector.py` — `detect_market_regimes()` (`0: Bull`, `1: Bear`, `2: Sideways`, `3: High Volatility`).

## 4. Development Rules

1. **No arbitrary probability thresholds**: Never hardcode `prob > 0.55 -> BUY` without validating edge against round-trip transaction costs (fees + slippage) and out-of-sample precision/expectancy.
2. **Account for fees, slippage, and volatility**: A `BUY` or `SELL` signal requires positive **net expected return** after round-trip costs (e.g., `2 * (fee_bps + slippage_bps)`) and sufficient signal-to-noise ratio relative to current volatility. Otherwise emit `HOLD`.
3. **Default to `HOLD` under uncertainty**: High-volatility regimes (`Regime_Label == 3`), model disagreement, stale market data, or low confidence must bias toward `HOLD` with an explicit reason.
4. **Always attach explanations**: Every signal must include top contributing features (SHAP values or LightGBM `pred_contrib=True`), active regime, model version, and confidence breakdown.
5. **Preserve horizon identity**: Never blend a `1h` signal and a `1d` signal into an unlabeled score; always tag signals with `(symbol, interval, horizon, timestamp)`.

## 5. Implementation Workflow

**Before implementation**
1. Inspect `src/api/main.py` (`/api/predictions`, `/api/explainability`) and `src/regime_detector.py`.
2. Check what calibrated outputs the active models in `ml-model-development` produce.

**During implementation**
1. Define a structured `SignalOutput` Pydantic schema:
   - `symbol`, `interval`, `horizon`, `timestamp_utc`
   - `signal`: `"BUY" | "SELL" | "HOLD"`
   - `probabilities`: `{"up": float, "down": float, "neutral": float}`
   - `expected_return_pct`, `estimated_cost_pct`, `net_expected_return_pct`
   - `volatility_estimate`, `confidence` (`0.0..1.0`), `regime`
   - `model_agreement`: agreement ratio across ensemble/regime models
   - `explanations`: top positive/negative feature contributions + human-readable rationale
2. Compute net expected edge before emitting `BUY`/`SELL`:

```python
round_trip_cost_pct = 2.0 * (fee_bps + slippage_bps) / 10000.0
net_edge = abs(expected_return_pct) - round_trip_cost_pct

if confidence < min_confidence or net_edge <= min_edge_buffer:
    signal = "HOLD"
elif expected_return_pct > 0 and p_up > p_down:
    signal = "BUY"
elif expected_return_pct < 0 and p_down > p_up:
    signal = "SELL"
else:
    signal = "HOLD"
```

3. Use LightGBM's built-in TreeSHAP (`booster.predict(X, pred_contrib=True)`) when `shap` is not installed or for fast low-memory CPU explanations.

**After implementation**
1. Verify `p_up + p_down + p_neutral == 1.0` (within `1e-6`).
2. Test edge cases: high-cost/low-edge -> `HOLD`, high-volatility/low-confidence -> `HOLD`, stale data -> `HOLD` or error.

## 6. Code Quality Requirements

- Keep signal decision logic in a pure, deterministic function (`generate_signal(...)`) decoupled from FastAPI/DB I/O so it can be reused identically in live inference and `backtesting-and-risk-management`.
- Never mutate model objects during inference.
- Log every emitted `BUY`/`SELL` signal with its inputs, regime, and model version for auditability.

## 7. Common Mistakes to Avoid

- Using `pred_dir_prob > 0.5` to fire `BUY`/`SELL` on every single candle (causes massive overtrading and fee bleed).
- Ignoring `Regime_Label == 3` (High Volatility) or model disagreement between global and regime-specialized models.
- Returning `BUY`/`SELL` when market data is stale or unclosed (`is_closed=False`).
- Computing SHAP on thousands of background rows on every API request (too slow/memory-heavy; use `pred_contrib=True` on the single inference row).

## 8. Testing and Validation Procedures

- Unit-test `generate_signal()` across:
  - Positive expected return < round-trip cost -> must return `HOLD`.
  - Conflicting models (low agreement) -> must return `HOLD`.
  - Valid strong edge + high confidence -> returns `BUY` or `SELL` with non-empty `explanations`.
- Verify `/api/predictions` and `/api/explainability` response schemas via FastAPI `TestClient`.

## 9. Integration Requirements

- **With `ml-model-development`**: Consume calibrated probabilities and return/volatility forecasts.
- **With `backtesting-and-risk-management`**: Use the exact same `generate_signal()` function in historical backtests.
- **With `react-dashboard`**: Provide concise, human-readable signal reasons and top feature drivers for the prediction panel.

## 10. Completion Checklist

- [ ] Probabilities sum to 1.0 and come from calibrated models.
- [ ] Fees, slippage, volatility, and regime awareness factored into `BUY`/`SELL`/`HOLD`.
- [ ] `generate_signal()` is pure and shared with backtesting.
- [ ] SHAP / `pred_contrib` explanations included with every signal.
- [ ] Unit tests cover cost-gating, disagreement, and `HOLD` fallbacks.
