export type CandleInterval =
  | "1m"
  | "3m"
  | "5m"
  | "15m"
  | "30m"
  | "1h"
  | "2h"
  | "4h"
  | "1d"
  | "1w";

export type ChartStyle = "candles" | "hollow" | "line" | "area";

export type DrawingTool =
  | "cursor"
  | "trendline"
  | "ray"
  | "extended"
  | "hline"
  | "hray"
  | "vline"
  | "channel"
  | "fib_retracement"
  | "fib_extension"
  | "rectangle"
  | "ellipse"
  | "triangle"
  | "arrow"
  | "brush"
  | "path"
  | "text"
  | "callout"
  | "price_label"
  | "long_position"
  | "short_position"
  | "price_range"
  | "date_range"
  | "measure";

export type PriceScaleModeType = "normal" | "log" | "percent";

export type AppViewMode = "chart" | "pine";

export const WATCHLIST_SYMBOLS = ["BTCUSDT", "ETHUSDT", "ENAUSDT", "BNBUSDT", "XRPUSDT"] as const;

export const SYMBOL_NAMES: Record<string, string> = {
  BTCUSDT: "Bitcoin",
  ETHUSDT: "Ethereum",
  ENAUSDT: "Ethena",
  BNBUSDT: "BNB",
  XRPUSDT: "XRP",
  SOLUSDT: "Solana",
  DOGEUSDT: "Dogecoin",
  SUIUSDT: "Sui",
  AVAXUSDT: "Avalanche",
  LINKUSDT: "Chainlink",
  ADAUSDT: "Cardano",
  DOTUSDT: "Polkadot",
  LTCUSDT: "Litecoin",
  TRXUSDT: "TRON",
  NEARUSDT: "NEAR Protocol",
  APTUSDT: "Aptos",
  ARBUSDT: "Arbitrum",
  OPUSDT: "Optimism",
  WIFUSDT: "dogwifhat",
  "1000PEPEUSDT": "Pepe (1000x)",
  "1000SHIBUSDT": "Shiba Inu (1000x)",
  AAVEUSDT: "Aave",
  UNIUSDT: "Uniswap",
  TONUSDT: "Toncoin",
  TAOUSDT: "Bittensor",
  WLDUSDT: "Worldcoin",
  INJUSDT: "Injective",
  ATOMUSDT: "Cosmos",
  BCHUSDT: "Bitcoin Cash",
};

export interface FuturesCoin {
  symbol: string;
  base_asset: string;
  quote_asset: string;
  market_type: "futures" | "spot";
  contract_type: string;
  last_price: number | null;
  price_change: number | null;
  price_change_percent: number | null;
  high_price: number | null;
  low_price: number | null;
  volume: number | null;
  quote_volume: number | null;
}

export const INTERVAL_SECONDS: Record<CandleInterval, number> = {
  "1m": 60,
  "3m": 180,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "2h": 7200,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800,
};

export const INTERVAL_LABELS: Record<CandleInterval, string> = {
  "1m": "1m",
  "3m": "3m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1h",
  "2h": "2h",
  "4h": "4h",
  "1d": "1D",
  "1w": "1W",
};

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

export interface Ticker24h {
  symbol: string;
  last_price: number;
  price_change: number;
  price_change_percent: number;
  high_price: number;
  low_price: number;
  volume: number;
  quote_volume: number;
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
  change24hPct: number | null;
  change24hAbs: number | null;
  high24h: number | null;
  low24h: number | null;
  volume24h: number | null;
  quoteVolume24h: number | null;
  lastUpdatedMs: number | null;
  status: ConnectionState;
  error: string | null;
}

export interface HealthResponse {
  status: "healthy" | "degraded";
  database: boolean;
  redis: boolean;
}
