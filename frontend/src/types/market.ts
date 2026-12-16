export type CandleInterval = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";

export interface Asset {
  id: number;
  exchange: string;
  symbol: string;
  base_asset: string;
  quote_asset: string;
}

export interface CandleBar {
  open_time: string;
  close_time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  trade_count: number | null;
}

export interface LiveKlineEvent {
  type?: "kline";
  symbol: string;
  interval: string;
  open_time: number;
  close_time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  trade_count: number;
  is_closed: boolean;
  event_time: number | null;
}

export interface HeartbeatEvent {
  type: "heartbeat";
}

export type MarketSocketMessage = LiveKlineEvent | HeartbeatEvent;

export type ConnectionState = "connecting" | "live" | "reconnecting" | "stale" | "error";

export interface SymbolMarketState {
  symbol: string;
  price: number | null;
  openPrice: number | null;
  lastUpdatedMs: number | null;
  status: ConnectionState;
  error: string | null;
}

export interface HealthResponse {
  status: "healthy" | "degraded";
  database: boolean;
  redis: boolean;
}
