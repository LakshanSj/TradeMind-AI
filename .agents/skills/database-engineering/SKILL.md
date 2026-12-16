---
name: database-engineering
description: Design, optimize, and maintain PostgreSQL 16 and TimescaleDB schemas, hypertables, indexes, migrations, retention policies, continuous aggregates, and asyncpg queries. Activate when creating or modifying database tables, writing SQL queries, adding migrations, or migrating TradeMind AI from CSV/JSONL storage to PostgreSQL/TimescaleDB.
---

# Database Engineering

## 1. Purpose and Scope

This skill governs all persistent relational and time-series storage in **TradeMind AI** using **PostgreSQL 16** and **TimescaleDB**, accessed asynchronously via `asyncpg`.

It covers:
- Schema design for OHLCV market data, engineered features, model metadata, predictions, signals, paper trades, and audit logs.
- TimescaleDB hypertables, chunk intervals, compression, and retention policies tuned for 16 GB RAM.
- Index design, continuous aggregates, and parameterized SQL queries.
- Safe, reversible schema migrations.

## 2. Relevant Project Architecture

- **Current `HEAD` state**: No PostgreSQL, TimescaleDB, `asyncpg`, or migration framework exists in `HEAD`. Data is currently stored in CSV files (`data/raw_*.csv`, `data/features_*.csv`, `logs/monitor_*.csv`), model files (`models/*.txt`, `models/*.pkl`), and `logs/admin_activity.jsonl`.
- **Target TradeMind AI state**: Local PostgreSQL 16 + TimescaleDB container bound to `127.0.0.1` only, storing time-series OHLCV and predictions in hypertables while keeping heavy model binary artifacts on disk/MLflow and referencing their paths/versions in DB metadata.

## 3. Important File and Directory References

- `src/api/admin_logger.py` — Current JSONL file logger (`logs/admin_activity.jsonl`).
- `src/monitor.py` — Current CSV-based prediction & accuracy log (`logs/monitor_*.csv`).
- Target paths (when introducing DB layer):
  - `src/db/pool.py` — `asyncpg` connection pool lifecycle.
  - `src/db/repositories/` — Query modules (klines, signals, backtests, logs).
  - `migrations/` — Versioned SQL or Alembic migration scripts.

## 4. Development Rules

1. **Never silently destroy existing data or volumes**: Never run `DROP TABLE`, `TRUNCATE`, `docker volume rm`, or destructive `DOWN` migrations without explicit user approval and a verified backup.
2. **Always parameterize queries**: Use `asyncpg` positional parameters (`$1, $2, ...`). Never interpolate user/symbol strings into SQL.
3. **Time-series tables must be hypertables**: Partition OHLCV, features, and prediction logs by `TIMESTAMPTZ` using TimescaleDB `create_hypertable`.
4. **Right-size chunks for 16 GB RAM**: Use chunk intervals appropriate to data frequency (e.g., `7 days` for `1m`/`5m`, `30 days` for `1h`/`4h`, `1 year` for `1d`) so active chunks fit comfortably in memory.
5. **Explicit transactions**: Wrap multi-statement writes (e.g., backfill + gap-log update) in `async with conn.transaction():`.
6. **Bind locally only**: Never expose PostgreSQL ports publicly in Docker Compose or `pg_hba.conf`.

## 5. Implementation Workflow

**Before implementation**
1. Inspect existing data models (e.g., `NormalizedKline`, `TrainRequest`, `monitor_df` columns) and check existing migrations.
2. Design tables with explicit primary keys, `NOT NULL` constraints, and `TIMESTAMPTZ` columns.

**During implementation**
1. Write forward and rollback migration scripts; test on a disposable local/test database first.
2. Create composite indexes matching real query patterns—typically `(symbol, interval, open_time DESC)`.
3. Use `INSERT ... ON CONFLICT (symbol, interval, open_time) DO UPDATE` for idempotent candle upserts.
4. For multi-timeframe rollups (e.g., `1m` -> `1h` or `1d`), prefer TimescaleDB `MATERIALIZED VIEW ... WITH (timescaledb.continuous)` over ad-hoc Python resampling when querying historical aggregates.

Example hypertable schema:

```sql
CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS market_klines (
    symbol      TEXT NOT NULL,
    interval    TEXT NOT NULL,
    open_time   TIMESTAMPTZ NOT NULL,
    close_time  TIMESTAMPTZ NOT NULL,
    open        DOUBLE PRECISION NOT NULL,
    high        DOUBLE PRECISION NOT NULL,
    low         DOUBLE PRECISION NOT NULL,
    close       DOUBLE PRECISION NOT NULL,
    volume      DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (symbol, interval, open_time)
);

SELECT create_hypertable(
    'market_klines',
    'open_time',
    chunk_time_interval => INTERVAL '30 days',
    if_not_exists => TRUE
);

CREATE INDEX IF NOT EXISTS idx_market_klines_lookup
    ON market_klines (symbol, interval, open_time DESC);
```

**After implementation**
1. Verify migration idempotency (apply, inspect `\d+`, test query plans with `EXPLAIN (ANALYZE, BUFFERS)`).
2. Confirm connection pool closes cleanly on FastAPI shutdown.

## 6. Code Quality Requirements

- Keep SQL in dedicated repository modules (`src/db/repositories/`), not inline inside FastAPI route handlers.
- Bound query result sizes (`LIMIT`, `start_time`/`end_time` ranges) so a single request never loads millions of rows into 16 GB RAM.
- Configure `asyncpg.create_pool(min_size=2, max_size=10, command_timeout=30)` to avoid exhausting Postgres connections on local hardware.

## 7. Common Mistakes to Avoid

- Using `TIMESTAMP` (without time zone) instead of `TIMESTAMPTZ`, causing UTC/local drift.
- Creating indexes that omit `open_time` or put `open_time` before equality columns (`symbol, interval`), preventing efficient chunk pruning + index scans.
- Fetching full history (`SELECT * FROM market_klines`) into Pandas when only the latest `N` lookback bars are needed for inference.
- Running `alembic` or raw SQL migrations without verifying against an existing populated DB.

## 8. Testing and Validation Procedures

- Test migrations against a clean test database and verify re-running is safe.
- Run `EXPLAIN (ANALYZE, BUFFERS)` on the primary candle-range query and confirm TimescaleDB chunk pruning is active.
- Test `asyncpg` repository methods for idempotent upsert (inserting the same `(symbol, interval, open_time)` twice yields 1 row with updated values).

## 9. Integration Requirements

- **With `binance-market-data`**: Provide batch upsert methods accepting validated `NormalizedKline` records.
- **With `feature-engineering`**: Provide fast time-ordered window queries (`ORDER BY open_time ASC`) returning exact lookback + target slices.
- **With `fastapi-backend`**: Share `asyncpg.Pool` via FastAPI lifespan state (`app.state.db_pool`).

## 10. Completion Checklist

- [ ] All time-series tables use `TIMESTAMPTZ` and TimescaleDB hypertables.
- [ ] Composite primary keys and `(symbol, interval, time DESC)` indexes defined.
- [ ] All queries parameterized (`$1, $2`) and bounded by time range or `LIMIT`.
- [ ] Migrations verified forward and non-destructive.
- [ ] Connection pool lifecycle integrated with FastAPI startup/shutdown.
