---
name: testing-and-quality
description: Write and run unit tests, API integration tests, data pipeline tests, ML leakage/evaluation tests, DB migration checks, frontend lint/build checks, and Python static analysis. Activate when adding tests, fixing bugs, verifying changes, or setting up pytest/ruff/mypy/oxlint checks.
---

# Testing and Quality

## 1. Purpose and Scope

This skill enforces software reliability, reproducibility, and verification discipline across **TradeMind AI**.

No feature or bugfix is complete until relevant tests and static checks have been executed and observed passing after the final edit.

## 2. Relevant Project Architecture

- **Current `HEAD` state**:
  - **Python**: No `tests/` directory, `pytest`, `ruff`, or `mypy` configuration exists yet in `HEAD`.
  - **Frontend**: `frontend/package.json` configures `oxlint` (`npm run lint`) and `vite build` (`npm run build`).
  - **Goal**: Establish a fast, deterministic `tests/` suite runnable locally on 16 GB RAM without requiring live Binance network calls or GPU hardware.

## 3. Important File and Directory References

- `frontend/package.json` & `frontend/.oxlintrc.json` — Frontend `oxlint` and Vite build checks.
- `requirements.txt` — Python runtime dependencies.
- Target paths:
  - `tests/` — Unit, pipeline, ML, backtest, and API integration tests (`pytest`).
  - `pyproject.toml` — Tooling config for `pytest`, `ruff`, and `mypy`.

## 4. Development Rules

1. **Never fabricate test results**: Only report tests/checks as passing if you ran them after your final edit and observed all reported cases pass.
2. **Offline-deterministic tests**: Unit and integration tests must not depend on live Binance/yfinance network calls or external APIs. Use deterministic synthetic OHLCV fixtures and mocked HTTP/WS payloads.
3. **Mandatory quantitative invariants**:
   - Feature tests must verify **prefix-invariance** (zero look-ahead bias).
   - ML tests must verify **chronological split** ordering and artifact reload parity.
   - Backtest tests must verify **fee sensitivity** and **no same-bar future-close fills**.
4. **Keep test helpers local**: Do not bloat shared test harnesses unnecessarily; use concise `conftest.py` fixtures only for shared synthetic OHLCV data.
5. **Verify migrations & API contracts**: Test Pydantic validation (`422`), error handling (`404`/`400`), and SQL migration idempotency on disposable test DBs.

## 5. Implementation Workflow

**Before implementation**
1. Identify which modules are changing and check existing tests in `tests/` (or `frontend/`).
2. Design test cases covering: happy path, boundary/empty inputs, error handling, and domain invariants (e.g., unclosed kline `is_closed=False`, leakage check).

**During implementation**
1. Write tests alongside the code change (not as an afterthought).
2. Keep each test focused, fast (< 1s for unit tests), and independent of execution order.

**After implementation**
1. Run Python tests and linters:
   ```bash
   pytest -v
   ruff check src tests
   ```
2. Run frontend checks if `frontend/` was modified:
   ```bash
   cd frontend && npm run lint && npm run build
   ```
3. Inspect full command output and report exact pass/fail counts and any skipped/mocked scope.

## 6. Code Quality Requirements

- Name test files `test_<module>.py` and functions `test_<behavior>_<condition>`.
- Assert exact invariants (values, shapes, HTTP status codes, exception types), not just `assert result is not None`.
- Use `tmp_path` fixture for any file/model persistence tests so tests never pollute `data/`, `models/`, or `logs/`.

## 7. Common Mistakes to Avoid

- Claiming "tests pass" when only `py_compile` or mocked smoke checks ran.
- Writing tests that hit live `yfinance` or Binance endpoints (flaky and slow).
- Leaving temporary test CSVs or model files in `data/` or `models/`.
- Ignoring `oxlint` or Vite build failures in `frontend/`.

## 8. Testing and Validation Procedures

- **Python syntax & import check** (minimum baseline if `pytest` is not yet installed):
  ```bash
  python -m compileall src
  ```
- **Full Python test & lint suite**:
  ```bash
  pytest -v --tb=short
  ruff check src tests
  ```
- **Frontend verification**:
  ```bash
  npm --prefix frontend run lint
  npm --prefix frontend run build
  ```

## 9. Integration Requirements

- **With `feature-engineering`**: Enforce prefix-invariance leakage tests on every new indicator.
- **With `ml-model-development` & `backtesting-and-risk-management`**: Enforce chronological split, calibration, and fee/slippage tests.
- **With `fastapi-backend`**: Enforce `TestClient` checks on all REST & WebSocket routes.

## 10. Completion Checklist

- [ ] Tests added/updated for all new or modified behavior.
- [ ] All tests are deterministic and offline-safe (no live network dependencies).
- [ ] Leakage/chronology/fee invariants tested where applicable.
- [ ] Relevant test suite, linters, and builds executed after final edit and observed passing.
