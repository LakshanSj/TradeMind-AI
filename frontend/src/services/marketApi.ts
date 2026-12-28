import type { ChartDrawing } from "../types/drawings";
import type { Asset, CandleBar, CandleInterval, HealthResponse, Ticker24h } from "../types/market";
import type { SavedIndicator } from "../types/pine";
import type { DemoTradeRow } from "../utils/demoTrades";

const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
const LIVE_WS_SOURCE = (import.meta.env.VITE_LIVE_WS_SOURCE as string | undefined) ?? "backend";

export const isDirectBinanceWs = LIVE_WS_SOURCE === "binance";

function toWsBaseUrl(httpUrl: string): string {
  if (httpUrl.startsWith("https://")) {
    return `wss://${httpUrl.slice("https://".length)}`;
  }
  if (httpUrl.startsWith("http://")) {
    return `ws://${httpUrl.slice("http://".length)}`;
  }
  return httpUrl;
}

export async function getHealth(): Promise<HealthResponse> {
  const response = await fetch(`${API_URL}/api/v1/health`);
  if (!response.ok) {
    throw new Error(`Health check failed (${response.status})`);
  }
  return (await response.json()) as HealthResponse;
}

export async function getAssets(): Promise<Asset[]> {
  const response = await fetch(`${API_URL}/api/v1/assets`);
  if (!response.ok) {
    throw new Error(`Unable to load assets (${response.status})`);
  }
  return (await response.json()) as Asset[];
}

export async function getTickers24h(): Promise<Ticker24h[]> {
  const response = await fetch(`${API_URL}/api/v1/market/tickers`);
  if (!response.ok) {
    throw new Error(`Unable to load 24h tickers (${response.status})`);
  }
  return (await response.json()) as Ticker24h[];
}

export async function getCandles(
  symbol: string,
  interval: CandleInterval = "1h",
  limit = 500,
  before?: number
): Promise<CandleBar[]> {
  const params = new URLSearchParams({
    interval,
    limit: String(limit),
  });
  if (before !== undefined) {
    params.set("before", String(before));
  }
  const response = await fetch(`${API_URL}/api/v1/market/${encodeURIComponent(symbol)}/candles?${params}`);
  if (!response.ok) {
    throw new Error(`Unable to load candles for ${symbol} (${response.status})`);
  }
  return (await response.json()) as CandleBar[];
}

export function createMarketSocket(symbol: string): WebSocket {
  if (isDirectBinanceWs) {
    return new WebSocket(`wss://stream.binance.com:9443/ws/${encodeURIComponent(symbol.toLowerCase())}@kline_1m`);
  }
  const wsBase = toWsBaseUrl(API_URL);
  return new WebSocket(`${wsBase}/ws/v1/market/${encodeURIComponent(symbol)}`);
}

// Saved Pine Script indicator CRUD API
export interface CreateIndicatorPayload {
  name: string;
  short_name?: string;
  description?: string;
  code: string;
  overlay?: boolean;
}

export interface UpdateIndicatorPayload {
  name?: string;
  short_name?: string;
  description?: string;
  code?: string;
  overlay?: boolean;
}

export async function listIndicators(): Promise<SavedIndicator[]> {
  const response = await fetch(`${API_URL}/api/v1/indicators`);
  if (!response.ok) {
    throw new Error(`Unable to load indicators (${response.status})`);
  }
  return (await response.json()) as SavedIndicator[];
}

export async function createIndicator(payload: CreateIndicatorPayload): Promise<SavedIndicator> {
  const response = await fetch(`${API_URL}/api/v1/indicators`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Unable to save indicator (${response.status})`);
  }
  return (await response.json()) as SavedIndicator;
}

export async function updateIndicator(
  id: string,
  payload: UpdateIndicatorPayload
): Promise<SavedIndicator> {
  const response = await fetch(`${API_URL}/api/v1/indicators/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Unable to update indicator (${response.status})`);
  }
  return (await response.json()) as SavedIndicator;
}

export async function deleteIndicator(id: string): Promise<void> {
  const response = await fetch(`${API_URL}/api/v1/indicators/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(`Unable to delete indicator (${response.status})`);
  }
}

// Persisted chart drawings & demo trades API
export interface RemoteDrawingRecord {
  id: string;
  symbol: string;
  drawing_type: string;
  payload: ChartDrawing;
}

export async function listDrawings(symbol?: string): Promise<RemoteDrawingRecord[]> {
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol.toUpperCase())}` : "";
  const response = await fetch(`${API_URL}/api/v1/drawings${qs}`);
  if (!response.ok) {
    throw new Error(`Unable to load drawings (${response.status})`);
  }
  return (await response.json()) as RemoteDrawingRecord[];
}

export async function upsertDrawing(symbol: string, drawing: ChartDrawing): Promise<void> {
  const response = await fetch(`${API_URL}/api/v1/drawings/${encodeURIComponent(drawing.id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      symbol: symbol.toUpperCase(),
      drawing_type: drawing.type,
      payload: drawing,
    }),
  });
  if (!response.ok) {
    throw new Error(`Unable to save drawing (${response.status})`);
  }
}

export async function bulkUpsertDrawings(
  items: Array<{ symbol: string; drawing: ChartDrawing }>
): Promise<void> {
  if (items.length === 0) return;
  const response = await fetch(`${API_URL}/api/v1/drawings/bulk`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      drawings: items.map(({ symbol, drawing }) => ({
        id: drawing.id,
        symbol: symbol.toUpperCase(),
        drawing_type: drawing.type,
        payload: drawing,
      })),
    }),
  });
  if (!response.ok) {
    throw new Error(`Unable to sync drawings (${response.status})`);
  }
}

export async function deleteDrawingApi(id: string): Promise<void> {
  const response = await fetch(`${API_URL}/api/v1/drawings/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Unable to delete drawing (${response.status})`);
  }
}

export async function clearSymbolDrawingsApi(symbol: string): Promise<void> {
  const response = await fetch(
    `${API_URL}/api/v1/drawings?symbol=${encodeURIComponent(symbol.toUpperCase())}`,
    { method: "DELETE" }
  );
  if (!response.ok) {
    throw new Error(`Unable to clear drawings (${response.status})`);
  }
}

export async function syncDemoTradesApi(trades: DemoTradeRow[]): Promise<void> {
  if (trades.length === 0) return;
  const response = await fetch(`${API_URL}/api/v1/demo-trades/sync`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      trades: trades.map((t) => ({
        drawing_id: t.id,
        symbol: t.symbol.toUpperCase(),
        side: t.side,
        status: t.status,
        entry_time: Math.floor(t.entryTime),
        entry_price: t.entryPrice,
        stop_price: t.stopPrice,
        target_price: t.targetPrice,
        exit_price: t.exitPrice,
        stake_usd: t.stakeUsd,
        rr: t.rr,
        pnl_pct: t.pnlPct,
        pnl_usd: t.pnlUsd,
      })),
    }),
  });
  if (!response.ok) {
    throw new Error(`Unable to sync demo trades (${response.status})`);
  }
}
