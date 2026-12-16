---
name: trademind-architecture
description: Understand and maintain the overall TradeMind AI system architecture, module boundaries, data flow, and hardware-constrained design. Activate when planning cross-cutting features, refactoring module interfaces, migrating from the legacy yfinance/CSV prototype to the target TimescaleDB/Binance/FastAPI architecture, or reviewing architectural consistency.
---

# TradeMind Architecture

## 1. Purpose and Scope

This skill governs the overall system architecture of **TradeMind AI**, a locally deployed, AI-powered cryptocurrency market analysis and prediction platform for personal research and trading decision support (not automated real-money execution).

It ensures that:
- Clear boundaries are maintained between market data ingestion, persistent storage, feature engineering, ML training/inference, signal generation, backtesting, FastAPI serving, and React presentation.
- Business logic (especially feature definitions, interval normalization, and signal thresholds) is never duplicated across modules.
- New features integrate cleanly with the **actual repository state** while evolving coherently toward the target TradeMind AI stack within local hardware constraints (AMD Ryzen 5 7000-series, 16 GB RAM, RTX 3050 4 GB VRAM, Ubuntu Linux).

## 2. Relevant Project Architecture

### Current `HEAD` Implementation vs. Target Architecture

Future agents must never assume planned components already exist. Use the table below as the source of truth:

| Layer | Current `HEAD` Implementation | Target TradeMind AI Architecture |
| :--- | :--- | :--- |
| **Market Data** | `src/data_fetcher.py` (`yfinance` -> `data/raw_{ticker}_{interval}.csv`) | Binance Public WebSocket + REST backfill (`binance-market-data`) |
| **Storage** | Local CSVs, `models/*.txt` & `.pkl`, `logs/admin_activity.jsonl` | PostgreSQL 16 + TimescaleDB hypertables + Redis 7 (`database-engineering`) |
| **Features** | `src/feature_engineer.py`, `src/pdf_feature_extractor.py`, `src/regime_detector.py` | Shared Polars/Pandas causal pipeline used identically in training & inference |
| **ML & Validation** | `src/train_model.py`, `src/walk_forward.py`, `src/monitor.py` (LightGBM Reg/Clf + regime routing) | LightGBM primary + optional compact PyTorch (<=4 GB VRAM) + MLflow + SHAP |
| **Signal Engine** | Raw `Predicted_Close` & `Predicted_Direction` in `src/monitor.py` / `src/api/main.py` | Probabilistic UP/DOWN/NEUTRAL, expected return, fee/slippage-aware BUY/SELL/HOLD |
| **Backend API** | `src/api/main.py`, `src/api/admin.py`, `src/api/admin_logger.py` (sync FastAPI + in-memory cache) | Async FastAPI + `asyncpg` + Redis + WebSocket streaming |
| **Frontend** | `frontend/src/*.jsx` (React 19, Vite 8, Recharts, Firebase mock auth, JS) | React + TypeScript + TradingView Lightweight Charts |
| **Deployment** | `start-local.ps1` (Windows PowerShell), `requirements.txt` | Ubuntu Linux + Docker Compose (`devops-and-local-deployment`) |

### Module Dependency Direction

```text
Binance WS/REST ──▶ TimescaleDB / Redis ──▶ Feature Engineering (shared)
                                                  │
                       ┌──────────────────────────┴──────────────────────────┐
                       ▼                                                     ▼
               ML Training & WFV                                   Real-time Inference
             (LightGBM / PyTorch)                                  (Prediction & Signal)
                       │                                                     │
                       └──────────────────▶ Model Registry ◀─────────────────┘
                                                  │
                                                  ▼
                                      FastAPI Backend (REST + WS)
                                                  │
                                                  ▼
                                      React Dashboard (TS + Charts)
```

- **Strict rule**: Data collection (`data_fetcher` / Binance ingest) must never import ML inference or signal generation.
- **Strict rule**: `frontend/` communicates only with FastAPI endpoints; never directly with Binance, PostgreSQL, or Redis.

## 3. Important File and Directory References

- `src/api/main.py` — FastAPI entry point, `/api/*` routes, `_model_cache`, `standardize_interval()`.
- `src/api/admin.py`, `src/api/admin_logger.py` — Admin auth and JSONL audit logging.
- `src/data_fetcher.py` — Current `yfinance` historical OHLCV fetcher.
- `src/feature_engineer.py`, `src/pdf_feature_extractor.py`, `src/regime_detector.py` — Feature & regime computation.
- `src/train_model.py`, `src/walk_forward.py`, `src/monitor.py` — Training, walk-forward validation, and decay monitoring.
- `frontend/src/App.jsx`, `frontend/src/AdminPanel.jsx`, `frontend/package.json` — Current React dashboard.
- `requirements.txt`, `README.md`, `SECURITY.md`, `start-local.ps1` — Project dependencies and local runner.

## 4. Development Rules

1. **Inspect before modifying**: Read the target file and its callers before proposing architectural changes.
2. **Preserve working functionality**: Do not break existing `/api/*` or CLI pipelines while introducing TimescaleDB, Binance, or TypeScript incrementally.
3. **Single source of truth**: Shared constants (e.g., `feature_cols`, interval standardization, symbol formatting) must live in one module and be imported, not copy-pasted.
4. **Hardware-first design**: Design for 16 GB RAM and 4 GB VRAM. Prefer CPU LightGBM, chunked/incremental loading, and Polars/NumPy vectorization over large in-memory DataFrames or heavy deep models.
5. **No real-money execution**: Never add exchange order-execution keys or live trading endpoints unless explicitly requested.
6. **No hardcoded secrets**: Move credentials (such as the legacy `Admin@Trading2025!` default in `src/api/admin.py`) to environment variables.

## 5. Implementation Workflow

**Before implementation**
1. Identify affected layers and check which sibling skills apply.
2. Read the existing source files and verify whether the target component is already implemented or still in legacy/prototype state.
3. Map out upstream/downstream dependencies and potential regressions.
4. Draft a concise plan specifying module boundaries and interfaces.

**During implementation**
1. Keep changes scoped to the planned boundary; avoid drive-by rewrites of unrelated modules.
2. Preserve existing function signatures and API response shapes unless versioning or migrating intentionally.
3. Update `README.md` or architecture docs when adding new services, directories, or data flows.

**After implementation**
1. Run relevant unit/integration tests and linters.
2. Verify end-to-end integration across modified boundaries.
3. Report exact changed files, commands run, observed results, and remaining limitations.

## 6. Code Quality Requirements

- Use Python type hints on all new/modified function signatures and Pydantic models for structured payloads.
- Keep `sys.path.append(...)` hacks from `src/api/main.py` from spreading; prefer proper package imports (`src.*`) as modules are refactored.
- Separate pure domain logic (feature math, signal rules, risk metrics) from I/O (DB queries, HTTP requests, file reads).

## 7. Common Mistakes to Avoid

- Assuming PostgreSQL, TimescaleDB, Redis, Docker Compose, or Binance WebSockets are already wired when they are not yet in `HEAD`.
- Duplicating `feature_cols` lists across `train_model.py`, `walk_forward.py`, and inference endpoints.
- Coupling FastAPI route handlers directly to training loops or blocking synchronous disk/network I/O.
- Introducing cloud-only services or GPU-heavy dependencies that exceed 16 GB RAM / 4 GB VRAM.

## 8. Testing and Validation Procedures

- Verify imports and module boundaries with Python import checks:
  ```bash
  python -c "import src.api.main"
  ```
- Verify FastAPI OpenAPI schema generation without runtime errors:
  ```bash
  python -c "from src.api.main import app; assert app.openapi()"
  ```
- Confirm no circular dependencies between `data_fetcher`, `feature_engineer`, `train_model`, and `src/api/main.py`.

## 9. Integration Requirements

- Coordinate with `binance-market-data` and `database-engineering` when replacing CSV storage with TimescaleDB.
- Coordinate with `feature-engineering` and `ml-model-development` so training and inference share identical feature pipelines.
- Coordinate with `documentation-and-project-maintenance` whenever architectural diagrams, directory layouts, or service dependencies change.

## 10. Completion Checklist

- [ ] Inspected existing files and verified actual implementation status.
- [ ] Module boundaries respected (collection, storage, features, ML, signals, API, UI).
- [ ] No duplicated business logic or feature definitions introduced.
- [ ] Hardware constraints (16 GB RAM / 4 GB VRAM / local Ubuntu) respected.
- [ ] Documentation updated for any structural or interface changes.
- [ ] Verification commands executed and results observed.
