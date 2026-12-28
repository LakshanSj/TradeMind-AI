# TradeMind AI — Cloud Hosting Guide

Deploy each component as its own project using the ready-made configs in this repo.

> **Tip (Cheapest / Simplest Setup):**
> - **Database:** Neon (or Supabase) PostgreSQL — free tier
> - **Backend:** Vercel Python FastAPI (`backend/`) **or** Render / Railway (`backend/Dockerfile`)
> - **Frontend:** Vercel Vite SPA (`frontend/`) with `VITE_LIVE_WS_SOURCE=binance` (streams live 1m ticks directly from Binance in the browser, so you do **not** need Redis or an always-on collector server!)

---

## 1. PostgreSQL Database (Neon or Supabase)

1. Create a new PostgreSQL project on **Neon** or **Supabase**.
2. Copy the connection string (`postgresql://...?sslmode=require`).
3. *(Optional)* Run [database/migrations/000_cloud_postgres_schema.sql](database/migrations/000_cloud_postgres_schema.sql) in the SQL Editor.
   - The backend also creates `assets`, `candles`, and `pine_indicators` automatically on startup if they don't exist yet (no TimescaleDB extension required).

---

## 2. Redis *(Optional)*

Only needed if you want backend-relayed WebSockets (`/ws/v1/market/{symbol}`) or shared ticker caching across serverless instances.
- Create a free **Upstash Redis** database and copy its `REDIS_URL` (`rediss://...`).
- If you leave `REDIS_URL` empty, the backend uses a 15-second in-memory ticker cache and the frontend connects directly to Binance's WebSocket (`VITE_LIVE_WS_SOURCE=binance`).

---

## 3. Backend API Project (`backend/`)

### Option A — Vercel (Python FastAPI)
Uses [backend/vercel.json](backend/vercel.json) and [backend/index.py](backend/index.py).
1. Import this Git repository into Vercel as a **new project**.
2. Set **Root Directory** to `backend`.
3. Add environment variables from [backend/.env.example](backend/.env.example).
4. Deploy and copy your backend URL (e.g. `https://trademind-api.vercel.app`).

### Option B — Render / Railway / Fly.io (Docker)
Uses [backend/Dockerfile](backend/Dockerfile) (honors `$PORT` automatically).
1. Create a new Web Service pointing to this repo.
2. Set **Root Directory** to `backend` (or Dockerfile path `backend/Dockerfile`).
3. Add the environment variables from [backend/.env.example](backend/.env.example).
4. Deploy and copy your backend URL.

---

## 4. Frontend Project (`frontend/`)

Uses [frontend/vercel.json](frontend/vercel.json) (SPA fallback + immutable `/assets/*` cache headers).
1. Import this Git repository into Vercel as a **new project**.
2. Set **Root Directory** to `frontend` (**Framework Preset:** Vite).
3. Add environment variables:
   - `VITE_API_URL` = your backend URL (no trailing slash, e.g. `https://trademind-api.vercel.app`)
   - `VITE_LIVE_WS_SOURCE` = `binance`
4. Deploy and copy your frontend URL (e.g. `https://trademind-web.vercel.app`).
5. Go back to your **Backend** project, set `FRONTEND_ORIGIN` to your exact frontend URL (comma-separated if multiple), and redeploy if needed.

---

## Environment Variables Reference

### Backend (`backend/.env.example`)
| Variable | Required | Example / Default | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | `postgresql://...?sslmode=require` | Neon / Supabase Postgres URL |
| `REDIS_URL` | No | *(empty)* | Upstash Redis URL; optional when using direct Binance WS |
| `FRONTEND_ORIGIN` | Yes | `https://your-app.vercel.app` | Comma-separated allowed CORS origins |
| `FRONTEND_ORIGIN_REGEX` | No | `https://.*\.vercel\.app` | Allows Vercel preview URLs |
| `BINANCE_API_BASE` | No | `https://data-api.binance.vision` | Avoids US IP HTTP 451 geo-blocks |

### Frontend (`frontend/.env.example`)
| Variable | Required | Example / Default | Notes |
| --- | --- | --- | --- |
| `VITE_API_URL` | Yes | `https://your-api.vercel.app` | Backend base URL (no trailing slash) |
| `VITE_LIVE_WS_SOURCE` | Yes | `binance` | `binance` for direct cloud live ticks, `backend` for local Docker |

---

## Verification Checklist After Deploy
1. Open `https://<backend-url>/api/v1/health` → confirm `"status": "healthy"` and `"database": true`.
2. Open `https://<backend-url>/api/v1/market/BTCUSDT/candles?interval=1h&limit=10` → confirm OHLCV JSON returns.
3. Open `https://<frontend-url>` → confirm charts load, live ticks stream, switching coins resets the price scale, and saving a Pine indicator persists after refresh.
