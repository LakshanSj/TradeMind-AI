---
name: fastapi-backend
description: Design and maintain the FastAPI backend (REST API, WebSocket endpoints, Pydantic schemas, asyncpg DB access, Redis integration, error handling, health checks, and structured logging). Activate when modifying src/api/main.py, src/api/admin.py, src/api/admin_logger.py, or adding new API/WebSocket routes.
---

# FastAPI Backend

## 1. Purpose and Scope

This skill governs the **TradeMind AI** backend API built with **FastAPI**, **AsyncIO**, **Pydantic**, **asyncpg**, and **Redis**.

It covers:
- Versioned REST API design (`/api/v1/...`) and backward compatibility with existing `/api/*` routes.
- Real-time WebSocket endpoints for live price/candle/signal streaming.
- Non-blocking async I/O, background task management, health checks, structured logging, and security hygiene.

## 2. Relevant Project Architecture

- **Current `HEAD` state**:
  - `src/api/main.py` defines FastAPI app (`version="1.0.0"`) with `/`, `/health`, `/api/ticker-status`, `/api/train`, `/api/predictions`, `/api/explainability`, `/api/wfv`, `/api/monitor`, plus `admin_router` (`/admin/*`).
  - **Known `HEAD` gaps & issues**:
    1. Endpoints are currently synchronous or mix blocking Pandas/LightGBM/yfinance I/O, and use in-memory `training_status` and `_model_cache` dicts.
    2. CORS uses `allow_origins=["*"]`.
    3. `src/api/admin.py` has a hardcoded fallback password hash for `Admin@Trading2025!` and in-memory `_active_tokens`.
    4. No WebSocket endpoints, `asyncpg` pool, or Redis client exist yet in `HEAD`.

## 3. Important File and Directory References

- `src/api/main.py` — Main FastAPI app, routes, `TrainRequest`, `WfvRequest`, `_model_cache`, `migrate_weekly_filenames()`.
- `src/api/admin.py` — `/admin/login`, `/admin/verify`, `/admin/logout`, `/admin/logs`, `/admin/stats`, `/admin/logs/clear`.
- `src/api/admin_logger.py` — `write_log`, `read_logs`, `EventType`.

## 4. Development Rules

1. **Never block the asyncio event loop**: Never call synchronous `time.sleep()`, `requests.get()`, `yfinance.download()`, heavy Pandas/LightGBM training, or synchronous DB drivers inside `async def` routes. Use `asyncio.to_thread(...)` for CPU-bound LightGBM inference or move training to a worker/subprocess.
2. **Consistent response & error envelopes**: Validate all inputs with Pydantic models (strict types, `Field` bounds on `limit`, `interval`, `symbol`) and return structured `HTTPException` responses without leaking stack traces or internal file paths.
3. **Environment-based secrets & CORS**: Load `ADMIN_PASSWORD_HASH`, `DATABASE_URL`, `REDIS_URL`, and `CORS_ORIGINS` from environment variables. Restrict CORS to explicit local origins (e.g., `http://localhost:5173`).
4. **Lifespan resource management**: Use FastAPI `lifespan` context manager to initialize and cleanly close `asyncpg` pools, Redis clients, and background tasks—avoid module-level side effects on import.
5. **Health monitoring**: `/health` (and `/ready`) must verify actual dependencies (DB pool, Redis ping, model cache status) rather than returning static `{"status": "ok"}`.

## 5. Implementation Workflow

**Before implementation**
1. Inspect `src/api/main.py` and existing Pydantic schemas (`TrainRequest`, `WfvRequest`) to avoid breaking current frontend calls.
2. Check whether the route is async I/O (`async def` + `await asyncpg/redis`) or CPU-bound (`asyncio.to_thread` / `ProcessPoolExecutor`).

**During implementation**
1. Validate path/query parameters (e.g., allowlist `interval` values, sanitize `symbol` uppercase alphanumeric).
2. Version new endpoints under `/api/v1/...` while keeping existing `/api/...` routes functional during migration.
3. For WebSocket endpoints (`/ws/market/{symbol}`):
   - Subscribe to Redis Pub/Sub or internal broadcast queue.
   - Handle `WebSocketDisconnect` cleanly and clean up subscriptions in `finally`.
4. Use Python `logging` with structured JSON or consistent key-value format instead of bare `print()`.

**After implementation**
1. Test all modified endpoints with FastAPI `TestClient` (or `httpx.AsyncClient`).
2. Verify `/health`, validation error (`422`), not-found (`404`), and WebSocket connect/disconnect behavior.

## 6. Code Quality Requirements

- Separate route handlers (`src/api/routes/`), schemas (`src/api/schemas/`), and service/DB logic (`src/services/`, `src/db/`).
- Use dependency injection (`Depends(...)`) for DB connections, Redis clients, and auth checks.
- Cap pagination (`limit: int = Query(100, ge=1, le=2000)`) on all historical data endpoints to protect 16 GB RAM.

## 7. Common Mistakes to Avoid

- Writing `async def get_predictions()` and calling blocking `pd.read_csv()` / `lgb.Booster.predict()` directly on the event loop.
- Leaving `allow_origins=["*"]` or hardcoded default passwords in production/shared configs.
- Performing heavy filesystem migrations (like `migrate_weekly_filenames()`) at module import time instead of inside `lifespan` or a one-off script.
- Unbounded WebSocket send queues when a browser client disconnects or stalls.

## 8. Testing and Validation Procedures

- Run API integration tests with `pytest` + `fastapi.testclient.TestClient`:
  ```bash
  pytest tests/test_api.py -v
  ```
- Verify OpenAPI schema compiles cleanly:
  ```bash
  python -c "from src.api.main import app; assert '/health' in app.openapi()['paths']"
  ```
- Test invalid symbols/intervals return HTTP `400` or `422`, not `500`.

## 9. Integration Requirements

- **With `database-engineering`**: Use `app.state.db_pool` (`asyncpg`) for all persistent queries.
- **With `binance-market-data`**: Relay live Redis Pub/Sub candle ticks over WebSockets without blocking.
- **With `react-dashboard`**: Keep REST & WebSocket JSON contracts documented and backward-compatible.

## 10. Completion Checklist

- [ ] No blocking I/O or heavy CPU work directly on the `asyncio` event loop.
- [ ] All inputs validated via Pydantic with explicit bounds.
- [ ] Secrets and CORS origins read from environment variables.
- [ ] Health endpoint checks real DB/Redis dependencies.
- [ ] Integration tests cover happy paths, validation errors, and WebSocket cleanup.
