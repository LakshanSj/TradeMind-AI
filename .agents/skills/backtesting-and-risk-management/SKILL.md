---
name: backtesting-and-risk-management
description: Build and validate realistic historical strategy backtests, fee/slippage models, position sizing, stop-loss/take-profit research, risk metrics (Sharpe, Sortino, max drawdown, profit factor), and paper trading. Activate when modifying src/walk_forward.py, building backtesting engines, or evaluating trading strategy performance.
---

# Backtesting and Risk Management

## 1. Purpose and Scope

This skill governs historical strategy simulation, risk-adjusted performance evaluation, and **paper trading** in **TradeMind AI**.

It ensures that:
- Backtests model realistic execution: next-bar open/close fills, trading fees, slippage, and position sizing.
- Evaluation is strictly out-of-sample (walk-forward), free of look-ahead and survivorship bias.
- Risk metrics (Max Drawdown, Sharpe, Sortino, Win Rate, Profit Factor, Expectancy) are computed accurately.
- Hypothetical backtest results are never presented as guaranteed future performance.

## 2. Relevant Project Architecture

- **Current `HEAD` state**:
  - `src/walk_forward.py` implements `calculate_sharpe_ratio()` (annualized with `sqrt(252)`) and `calculate_max_drawdown()`, plus `run_wfv()` for LightGBM walk-forward validation.
  - **Not yet in `HEAD`**: Full event-driven/vectorized trade simulator with fees, slippage, stop-loss/take-profit, Sortino ratio, profit factor, or persistent paper-trading ledger.
  - **Important `HEAD` note**: `sqrt(252)` assumes daily stock trading days; for 24/7 crypto markets, annualization must match the candle interval (`sqrt(365)` for `1d`, `sqrt(365 * 24)` for `1h`, `sqrt(365 * 6)` for `4h`).

## 3. Important File and Directory References

- `src/walk_forward.py` — Existing walk-forward validation & Sharpe/MaxDD helpers.
- `src/monitor.py` — Existing live accuracy tracker.
- Target modules:
  - `src/backtesting/engine.py` — Fee/slippage-aware strategy simulator.
  - `src/backtesting/metrics.py` — Sharpe, Sortino, MaxDD, Calmar, Profit Factor, Win Rate.
  - `src/paper_trading/ledger.py` — Simulated paper-trading portfolio & trade log.

## 4. Development Rules

1. **No look-ahead bias in fills**: A signal generated at the close of bar $t$ can only execute at bar $t+1$ open (or $t+1$ close with explicit convention), never at bar $t$ close or bar $t$ high/low.
2. **Always model fees and slippage**: Default to realistic crypto spot/taker assumptions (e.g., `10 bps` fee + `5 bps` slippage per side) and never report zero-cost backtests as primary results.
3. **Interval-aware annualization**: Annualize Sharpe/Sortino using crypto 24/7 periods per year (`365` for `1d`, `365*24` for `1h`, `365*6` for `4h`), never `252` for crypto.
4. **Prevent survivorship bias**: When evaluating multi-asset universes, avoid selecting only current top-performing coins without noting universe selection bias.
5. **Conservative risk sizing**: Use bounded fractional position sizing (e.g., fixed fractional risk per trade `1%–2%` of equity or capped volatility-scaled sizing), never unbounded leverage.
6. **Honest disclaimers**: Always label backtest & paper-trading outputs as hypothetical research simulations, never guaranteed future returns.

## 5. Implementation Workflow

**Before implementation**
1. Inspect `src/walk_forward.py` and the signal schema from `prediction-and-signal-engine`.
2. Confirm execution convention (signal at bar $t$ close -> fill at bar $t+1$ open), fee/slippage bps, and initial capital.

**During implementation**
1. Simulate trades chronologically bar-by-bar (or causally vectorized) using only out-of-sample walk-forward predictions.
2. If simulating stop-loss (SL) / take-profit (TP) intrabar on OHLCV:
   - Check SL/TP against bar $t+1$ High/Low.
   - **Conservative tie-breaker**: If both SL and TP fall inside the same bar's `[Low, High]`, assume **stop-loss hit first** (never assume optimistic TP-first!).
3. Compute full risk report:
   - Total Return %, CAGR %, Max Drawdown %, Max Drawdown Duration
   - Annualized Sharpe Ratio & Sortino Ratio (downside deviation only)
   - Total Trades, Win Rate, Average Win / Average Loss, Profit Factor, Total Fees & Slippage paid.
4. Implement paper trading using the exact same fill/fee/slippage model against live closed Binance candles.

**After implementation**
1. Verify that zero-signal (`HOLD` everywhere) produces 0 trades and 0.0% return.
2. Verify that doubling fees strictly reduces net return.

## 6. Code Quality Requirements

- Keep metric functions (`sharpe_ratio`, `sortino_ratio`, `max_drawdown`, `profit_factor`) pure, handling edge cases (`std == 0`, `downside_std == 0`, `gross_loss == 0`, `empty returns`) without `ZeroDivisionError` or `NaN`.
- Return structured Pydantic / dataclass results containing equity curve, trade list, and summary metrics.

## 7. Common Mistakes to Avoid

- Executing at `Close[t]` using a signal computed from `Close[t]` without accounting for execution delay/slippage.
- Assuming TP is hit before SL when both are touched within the same OHLC candle.
- Using `sqrt(252)` for `1h` or `1d` crypto Sharpe ratios (distorts Sharpe by orders of magnitude).
- Reporting gross returns without subtracting round-trip fees and slippage.
- Overfitting SL/TP/threshold parameters on the test set instead of inside walk-forward training folds.

## 8. Testing and Validation Procedures

- Unit-test synthetic scenarios:
  - Constant positive return series -> MaxDD = 0.0, Win Rate = 1.0.
  - Known alternating trade PnLs -> verify exact Profit Factor, Sharpe, Sortino, and MaxDD.
  - Same-bar SL & TP hit -> verify conservative SL-first execution.
  - Fee sensitivity test: `net_return(fee=10bps) < net_return(fee=0bps)`.

## 9. Integration Requirements

- **With `prediction-and-signal-engine`**: Consume the exact `SignalOutput` / `generate_signal()` logic used in live inference.
- **With `ml-model-development`**: Run backtests strictly on out-of-sample walk-forward predictions.
- **With `react-dashboard`**: Expose equity curve, drawdown series, trade log, and risk metrics with clear hypothetical-performance labeling.

## 10. Completion Checklist

- [ ] No look-ahead bias in execution prices or indicator inputs.
- [ ] Fees, slippage, and conservative SL/TP tie-breaking implemented.
- [ ] Interval-appropriate crypto annualization (`365` days/year) used.
- [ ] Edge cases (0 trades, 0 downside deviation, 0 losses) handled safely.
- [ ] Unit tests verify metric math and fee/slippage impact.
