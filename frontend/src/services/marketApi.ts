import type { ChartDrawing } from "../types/drawings";
import {
  WATCHLIST_SYMBOLS,
  type Asset,
  type CandleBar,
  type CandleInterval,
  type FuturesCoin,
  type HealthResponse,
  type Ticker24h,
} from "../types/market";
import type { SavedIndicator } from "../types/pine";
import type { DemoTradeRow } from "../utils/demoTrades";

const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
const LIVE_WS_SOURCE = (import.meta.env.VITE_LIVE_WS_SOURCE as string | undefined) ?? "backend";

export const isDirectBinanceWs = LIVE_WS_SOURCE === "binance";
const BACKEND_COLLECTOR_SYMBOLS = new Set<string>(WATCHLIST_SYMBOLS);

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

export async function getTickers24h(symbols?: readonly string[]): Promise<Ticker24h[]> {
  const qs =
    symbols && symbols.length > 0
      ? `?symbols=${encodeURIComponent(symbols.map((s) => s.toUpperCase()).join(","))}`
      : "";
  const response = await fetch(`${API_URL}/api/v1/market/tickers${qs}`);
  if (!response.ok) {
    throw new Error(`Unable to load 24h tickers (${response.status})`);
  }
  return (await response.json()) as Ticker24h[];
}

export async function searchFuturesMarkets(query = "", limit = 550): Promise<FuturesCoin[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (query.trim()) params.set("q", query.trim());

  try {
    const response = await fetch(`${API_URL}/api/v1/market/futures/search?${params}`);
    if (response.ok) {
      const data = (await response.json()) as FuturesCoin[];
      if (Array.isArray(data) && data.length > 0) return data;
    }
  } catch {
    // Fallback directly to Binance public Futures ticker endpoint
  }

  const direct = await fetch("https://fapi.binance.com/fapi/v1/ticker/24hr");
  if (!direct.ok) {
    throw new Error(`Unable to load Binance Futures markets (${direct.status})`);
  }
  const raw = (await direct.json()) as Array<Record<string, unknown>>;
  const q = query.trim().toUpperCase();
  const parsed: FuturesCoin[] = [];
  for (const item of raw) {
    const sym = String(item.symbol ?? "").toUpperCase();
    if (!sym.endsWith("USDT")) continue;
    const base = sym.slice(0, -4);
    if (q && !sym.includes(q) && !base.includes(q)) continue;
    parsed.push({
      symbol: sym,
      base_asset: base,
      quote_asset: "USDT",
      market_type: "futures",
      contract_type: "PERPETUAL",
      last_price: Number(item.lastPrice) || null,
      price_change: Number(item.priceChange) || null,
      price_change_percent: Number(item.priceChangePercent) || null,
      high_price: Number(item.highPrice) || null,
      low_price: Number(item.lowPrice) || null,
      volume: Number(item.volume) || null,
      quote_volume: Number(item.quoteVolume) || 0,
    });
  }
  parsed.sort((a, b) => (b.quote_volume ?? 0) - (a.quote_volume ?? 0));
  return parsed.slice(0, limit);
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
  const upper = symbol.toUpperCase();
  // Use Binance USD-M Futures WS directly when in cloud mode or for coins outside the 5 backend collector symbols
  if (isDirectBinanceWs || !BACKEND_COLLECTOR_SYMBOLS.has(upper)) {
    return new WebSocket(`wss://fstream.binance.com/ws/${encodeURIComponent(upper.toLowerCase())}@kline_1m`);
  }
  const wsBase = toWsBaseUrl(API_URL);
  return new WebSocket(`${wsBase}/ws/v1/market/${encodeURIComponent(upper)}`);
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

// Persisted favorite (starred) coins API
export interface RemoteFavoriteRecord {
  symbol: string;
  market_type: string;
  sort_order: number;
}

export async function listFavoritesApi(): Promise<RemoteFavoriteRecord[]> {
  const response = await fetch(`${API_URL}/api/v1/favorites`);
  if (!response.ok) {
    throw new Error(`Unable to load favorites (${response.status})`);
  }
  return (await response.json()) as RemoteFavoriteRecord[];
}

export async function addFavoriteApi(
  symbol: string,
  marketType: "futures" | "spot" = "futures"
): Promise<void> {
  const response = await fetch(`${API_URL}/api/v1/favorites/${encodeURIComponent(symbol.toUpperCase())}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ market_type: marketType }),
  });
  if (!response.ok) {
    throw new Error(`Unable to save favorite (${response.status})`);
  }
}

export async function bulkAddFavoritesApi(symbols: string[]): Promise<void> {
  if (symbols.length === 0) return;
  const response = await fetch(`${API_URL}/api/v1/favorites/bulk`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      favorites: symbols.map((sym, idx) => ({
        symbol: sym.toUpperCase(),
        market_type: "futures",
        sort_order: idx,
      })),
    }),
  });
  if (!response.ok) {
    throw new Error(`Unable to sync favorites (${response.status})`);
  }
}

export async function removeFavoriteApi(symbol: string): Promise<void> {
  const response = await fetch(`${API_URL}/api/v1/favorites/${encodeURIComponent(symbol.toUpperCase())}`, {
    method: "DELETE",
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Unable to remove favorite (${response.status})`);
  }
}
