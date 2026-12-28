# TradeMind AI

A TradingView-inspired local cryptocurrency charting and research terminal built with **React**, **TypeScript**, **TradingView Lightweight Charts**, **FastAPI**, **TimescaleDB (PostgreSQL 16)**, and **Redis**.

It tracks **BTCUSDT**, **ETHUSDT**, **ENAUSDT**, **BNBUSDT**, and **XRPUSDT** across **`1m`, `3m`, `5m`, `15m`, `30m`, `1h`, `2h`, `4h`, `1d`, and `1w`** timeframes with live Binance public WebSocket updates and includes a separate **Pine Script Terminal** where you can write, run, save multiple Pine v5/v6 indicators, and apply them to charts.

> **Research Use Only**: TradeMind AI is for market analysis and decision support only. It does not place live trades or require Binance trading API keys.

---

## Prerequisites

- **Docker** & **Docker Compose** (for PostgreSQL/TimescaleDB, Redis, FastAPI backend, and Binance collector)
- **Node.js 20+** and **npm** (for the React/Vite frontend; Node 24+ supports running the Pine engine `.ts` tests directly)
- **Python 3.12+** *(optional, only needed for running Python tests locally outside Docker)*

---

## Quick Start (Localhost)

### 1. Configure Environment Variables

Copy `.env.example` to `.env` if you haven't already, and set a strong, URL-safe `POSTGRES_PASSWORD` (letters, digits, `_`, `-`):

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
```

**Linux / macOS (Bash):**
```bash
cp .env.example .env
```

Default tracked symbols in `.env`:
```env
TRADING_SYMBOLS=btcusdt,ethusdt,enausdt,bnbusdt,xrpusdt
FRONTEND_ORIGIN=http://localhost:5173
```

---

### 2. Start Backend Services (Docker)

From the repository root, start PostgreSQL/TimescaleDB, Redis, the FastAPI backend, and the Binance WebSocket collector:

```bash
docker compose up -d --build
```

Verify the backend is healthy:
- Health check: http://127.0.0.1:8000/api/v1/health
- Interactive API docs (Swagger): http://127.0.0.1:8000/docs

Expected health response:
```json
{"status":"healthy","database":true,"redis":true}
```

---

### 3. Apply SQL Migrations *(existing DB volumes only)*

On a **fresh** Postgres volume, `database/migrations/` runs automatically on first init. The FastAPI backend also runs an idempotent startup bootstrap that ensures the 5 target coins and `pine_indicators` table exist.

If you are reusing an **existing** Postgres volume and want to apply migrations explicitly:

**Windows (PowerShell):**
```powershell
Get-Content database/migrations/002_tradingview_coins_and_pine_indicators.sql | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U trademind -d trademind
```

**Linux / macOS (Bash):**
```bash
./scripts/apply_migrations.sh
```

---

### 4. Start the Frontend Dev Server

Open a new terminal in `frontend/`:

```bash
cd frontend
npm install
npm run dev
```

Open the app in your browser:
- http://127.0.0.1:5173 *(or http://localhost:5173)*

---

## Services & Localhost Ports

| Service | Address | Description |
| :--- | :--- | :--- |
| **Frontend Dashboard** | `http://127.0.0.1:5173` | React + TypeScript + Lightweight Charts UI & Pine Terminal |
| **FastAPI Backend** | `http://127.0.0.1:8000` | REST API (`/api/v1/*`) & WebSocket (`/ws/v1/market/{symbol}`) |
| **Swagger API Docs** | `http://127.0.0.1:8000/docs` | Interactive OpenAPI documentation |
| **Backend Health** | `http://127.0.0.1:8000/api/v1/health` | Verifies PostgreSQL and Redis connectivity |
| **PostgreSQL / TimescaleDB** | `127.0.0.1:5432` | Closed candles hypertable, assets, and saved Pine indicators |
| **Redis** | `127.0.0.1:6379` | Live tick Pub/Sub relay and 24h ticker cache |

All Docker ports are bound to `127.0.0.1` only.

---

## Using the Chart & Pine Script Terminal

### TradingView-Style Chart
- **Symbols**: Click the symbol button in the top bar (or pick from the right Watchlist) to switch between `BTCUSDT`, `ETHUSDT`, `ENAUSDT`, `BNBUSDT`, and `XRPUSDT`.
- **Timeframes**: Switch between `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1D`, `1W`, or open **More** for `3m` and `2h`. Pan left to automatically load earlier historical candles.
- **Chart Styles**: Candles, Hollow Candles, Line, or Area.
- **Drawing Tools** *(left vertical bar)*: Crosshair (`Esc`), Horizontal Line (1 click), Trend Line (2 clicks), Measure / Ruler (2 clicks), Volume toggle, Log scale toggle, Fit content, and Clear drawings.
- **Indicator Settings**: Hover over any indicator legend row on the chart to toggle visibility, open `input.*` Settings, edit its source in the Pine Terminal, or remove it.

### Separate Pine Script Terminal
- Click **Pine Terminal** in the top bar for the full-screen Pine editor workspace, or click **Pine Editor** in the bottom bar of the chart view to open the resizable drawer.
- Write or paste Pine Script v5/v6 code with syntax highlighting, line numbers, `Tab` indentation, and console diagnostics.
- Click **Run** (`Ctrl+Enter`) to compile and inspect plots/warnings in the **Console** and **Outputs** tabs.
- Click **Save** (`Ctrl+S`) or **Save As** to store multiple scripts as reusable indicators.
- Click **Add to Chart** / **Update on Chart** (or add saved scripts later via **Indicators → My Scripts**).
- If the backend API is offline, saved scripts automatically fall back to browser `localStorage` so you can still test the UI and Pine Terminal locally.

---

## Optional Historical Backfill

You do **not** need to run a backfill before opening the app—`GET /api/v1/market/{symbol}/candles` automatically supplements missing candles on demand from the Binance public REST API and persists closed bars into TimescaleDB.

To preload bulk historical candles manually into TimescaleDB across intervals (`1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`, `1w`), run the backfill script in a one-off container (make sure `httpx` and `asyncpg` are available in the environment):

```bash
docker compose run --rm -v ./data_pipeline:/data_pipeline:ro -e BACKFILL_START_DATE=2025-01-01T00:00:00+00:00 collector python /data_pipeline/historical/binance_backfill.py
```

---

## Running Tests & Builds

### Pine Script Engine Unit Tests (Node 24+)
```bash
node --test frontend/src/pine/__tests__/pineEngine.test.ts
```

### Frontend Typecheck & Production Build
```bash
cd frontend
npm run lint
npm run build
```

### Python Tests *(when `pytest` is installed in your Python environment)*
```bash
pytest tests/ -v
```

---

## Stopping & Troubleshooting

- **Stop services (keep database data):**
  ```bash
  docker compose down
  ```
- **Stop services and wipe all database/Redis volumes:**
  ```bash
  docker compose down -v
  ```
- **View live logs for API and Binance collector:**
  ```bash
  docker compose logs -f backend collector
  ```
- **Custom backend URL for the frontend:**
  Set `VITE_API_URL` before starting Vite (defaults to `http://localhost:8000`):
  - PowerShell: `$env:VITE_API_URL="http://127.0.0.1:8000"; npm run dev`
  - Bash: `VITE_API_URL=http://127.0.0.1:8000 npm run dev`
- **Port already in use (`5432`, `6379`, `8000`, or `5173`):**
  Stop any conflicting local service/container using that port before running `docker compose up -d` or `npm run dev`.
- **Frontend shows `LOCAL` badge instead of `API OK`:**
  Confirm Docker is running and http://127.0.0.1:8000/api/v1/health returns `{"status":"healthy",...}`.
