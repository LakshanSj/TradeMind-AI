import type { Asset, CandleBar, CandleInterval, HealthResponse } from "../types/market";

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:8000";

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

export async function getCandles(
  symbol: string,
  interval: CandleInterval = "1m",
  limit = 200
): Promise<CandleBar[]> {
  const params = new URLSearchParams({
    interval,
    limit: String(limit),
  });
  const response = await fetch(`${API_URL}/api/v1/market/${encodeURIComponent(symbol)}/candles?${params}`);
  if (!response.ok) {
    throw new Error(`Unable to load candles for ${symbol} (${response.status})`);
  }
  return (await response.json()) as CandleBar[];
}

export function createMarketSocket(symbol: string): WebSocket {
  const wsBase = toWsBaseUrl(API_URL);
  return new WebSocket(`${wsBase}/ws/v1/market/${encodeURIComponent(symbol)}`);
}
