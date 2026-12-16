---
name: react-dashboard
description: Develop and maintain the TradeMind AI React/TypeScript frontend, TradingView Lightweight Charts candlestick visualizations, live WebSocket price updates, prediction/SHAP panels, signal history, and stale-data/error states. Activate when modifying frontend/, migrating from .jsx/Recharts to TypeScript/Lightweight Charts, or building dashboard components.
---

# React Dashboard

## 1. Purpose and Scope

This skill governs the **TradeMind AI** web interface: a clean, high-signal financial analytics dashboard for market research, live price monitoring, interactive candlestick & indicator charts, ML predictions, signal explanations, and model performance tracking.

It prioritizes:
- **React + TypeScript** (replacing legacy `.jsx` with strict TypeScript types).
- **TradingView Lightweight Charts** (`lightweight-charts`) for smooth, hardware-friendly candlestick/volume/indicator rendering.
- **Resilient WebSocket management** with explicit loading, error, disconnected, and stale-data indicators.
- Professional, uncluttered financial UI without distracting animations.

## 2. Relevant Project Architecture

- **Current `HEAD` state**:
  - `frontend/` uses **React 19.2.7**, **Vite 8.1.1**, **JavaScript (`.jsx`)**, **Recharts 3.9.2**, **Lucide React 1.23.0**, **oxlint**, and **Firebase 12.15.0** (`frontend/src/firebase.js`, `frontend/src/components/UserAuthModal.jsx`).
  - **Not yet in `HEAD`**: TypeScript (`tsconfig.json`), `lightweight-charts`, and live WebSocket client hooks.
  - **Migration note**: Keep existing `App.jsx` and `AdminPanel.jsx` working until components are migrated incrementally to `.tsx` and `lightweight-charts`.

## 3. Important File and Directory References

- `frontend/package.json` — Dependencies and scripts (`dev`, `build`, `lint`, `preview`).
- `frontend/src/App.jsx` — Main dashboard layout, ticker search, Recharts views, API calls (`VITE_API_URL`).
- `frontend/src/AdminPanel.jsx` — Admin login, logs, and system stats panel.
- `frontend/src/firebase.js` & `frontend/src/components/UserAuthModal.jsx` — Auth UI/mock service.
- `frontend/vite.config.js` & `frontend/.oxlintrc.json` — Build and lint configuration.

## 4. Development Rules

1. **Avoid `any` in TypeScript**: Define explicit interfaces for API responses (`PredictionResponse`, `SignalOutput`, `CandleBar`, `ModelMetrics`) in `frontend/src/types/`.
2. **Professional financial aesthetic**: Use clear typography, tabular numerals (`font-variant-numeric: tabular-nums`), high-contrast dark/light surfaces, and zero gratuitous animations.
3. **Explicit connection & staleness states**: Always display whether market data is **Live**, **Reconnecting**, **Stale** (e.g., no tick within expected threshold), or **Error**—never silently show frozen prices as live.
4. **Clean WebSocket lifecycle**: Always close WebSockets and clear reconnect timers in `useEffect` cleanup; use exponential backoff on disconnects; never open duplicate sockets on re-renders.
5. **Chart memory discipline**: Dispose `lightweight-charts` chart instances (`chart.remove()`) on unmount and bound rendered bars to avoid browser memory bloat.
6. **Backend-only communication**: All market data, predictions, and signals come from FastAPI (`VITE_API_URL`), never directly from Binance or database ports.

## 5. Implementation Workflow

**Before implementation**
1. Inspect `frontend/package.json`, `frontend/src/App.jsx`, and the FastAPI response schemas in `src/api/main.py`.
2. Check whether the task touches legacy `.jsx` files or introduces new `.tsx` modules.

**During implementation**
1. Type all API clients and props cleanly; validate unexpected/missing fields defensively.
2. When building candlestick charts with `lightweight-charts`:
   - Use `ResizeObserver` to resize the chart container cleanly.
   - Update the active candle via `series.update(...)` on live WS ticks and `series.setData(...)` only on symbol/timeframe switches.
3. Render clear states for:
   - Loading skeletons
   - API/network errors with retry button
   - Stale data warning banner when `lastUpdated` exceeds threshold
   - Signal explanation breakdown (top SHAP/feature drivers, regime, confidence, fee-adjusted edge).

**After implementation**
1. Run `npm run lint` (`oxlint`) and `npm run build` (`vite build`) in `frontend/`.
2. If TypeScript is configured, run `npx tsc --noEmit`.

## 6. Code Quality Requirements

- Extract reusable hooks (`useWebSocketStream`, `usePredictions`, `useMarketCandles`) instead of placing fetch/WS logic directly inside large JSX/TSX components.
- Avoid unnecessary re-renders: memoize chart data transforms (`useMemo`) and callbacks (`useCallback`).
- Never hardcode `http://localhost:8000` without `import.meta.env.VITE_API_URL` fallback.

## 7. Common Mistakes to Avoid

- Calling `series.setData(allBars)` on every WebSocket tick (causes flicker and high CPU usage; use `series.update(latestBar)`).
- Leaking WebSocket connections or `ResizeObserver` listeners when switching symbols or unmounting.
- Using `any` for API payloads or ignoring `null`/`NaN` values from early indicator warmup bars.
- Rendering unverified backtest metrics without a clear hypothetical-simulation label.

## 8. Testing and Validation Procedures

- Run from `frontend/`:
  ```bash
  npm run lint
  npm run build
  ```
- When TypeScript and Vitest/RTL are added:
  ```bash
  npx tsc --noEmit
  npm test
  ```

## 9. Integration Requirements

- **With `fastapi-backend`**: Align TypeScript interfaces with FastAPI Pydantic schemas and WebSocket message formats.
- **With `prediction-and-signal-engine`**: Display `BUY`/`SELL`/`HOLD` badge, probabilities, confidence, regime, and top feature explanations.
- **With `backtesting-and-risk-management`**: Display equity curve, max drawdown, Sharpe/Sortino, and hypothetical disclaimer.

## 10. Completion Checklist

- [ ] Explicit TypeScript types (no avoidable `any`).
- [ ] Loading, error, disconnected, and stale-data states handled in UI.
- [ ] WebSocket and chart instances cleaned up on unmount.
- [ ] `npm run lint` and `npm run build` pass cleanly.
