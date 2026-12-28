import { useEffect, useRef, useState } from "react";
import { createMarketSocket, getCandles, getTickers24h } from "../services/marketApi";
import type {
  ConnectionState,
  LiveKlineEvent,
  MarketSocketMessage,
  SymbolMarketState,
} from "../types/market";

const STALE_AFTER_MS = 25_000;
const MAX_BACKOFF_MS = 30_000;
const TICKER_REFRESH_MS = 20_000;

function isKlineEvent(msg: MarketSocketMessage): msg is LiveKlineEvent {
  return msg.type !== "heartbeat" && "close" in msg;
}

function emptyMarketState(symbol: string): SymbolMarketState {
  return {
    symbol,
    price: null,
    openPrice: null,
    change24hPct: null,
    change24hAbs: null,
    high24h: null,
    low24h: null,
    volume24h: null,
    quoteVolume24h: null,
    lastUpdatedMs: null,
    status: "connecting",
    error: null,
  };
}

export function useMarketStreams(symbols: readonly string[]) {
  const [markets, setMarkets] = useState<Record<string, SymbolMarketState>>(() =>
    Object.fromEntries(symbols.map((symbol) => [symbol, emptyMarketState(symbol)]))
  );
  const [latestTicks, setLatestTicks] = useState<Record<string, LiveKlineEvent>>({});
  const lastSeenRef = useRef<Record<string, number>>({});

  useEffect(() => {
    let active = true;
    const sockets: WebSocket[] = [];
    const retryTimers: number[] = [];

    const updateSymbol = (symbol: string, patch: Partial<SymbolMarketState>) => {
      if (!active) return;
      setMarkets((prev) => ({
        ...prev,
        [symbol]: {
          ...(prev[symbol] ?? emptyMarketState(symbol)),
          ...patch,
        },
      }));
    };

    const hydrateTickers = async () => {
      try {
        const tickers = await getTickers24h();
        if (!active) return;
        const now = Date.now();
        for (const t of tickers) {
          if (!symbols.includes(t.symbol)) continue;
          updateSymbol(t.symbol, {
            price: t.last_price,
            change24hPct: t.price_change_percent,
            change24hAbs: t.price_change,
            high24h: t.high_price,
            low24h: t.low_price,
            volume24h: t.volume,
            quoteVolume24h: t.quote_volume,
            lastUpdatedMs: now,
          });
        }
      } catch {
        // Fallback to per-symbol latest candle hydration below
      }
    };

    const connectSocket = (symbol: string, attempt: number) => {
      if (!active) return;
      const ws = createMarketSocket(symbol);
      sockets.push(ws);

      ws.onopen = () => {
        if (!active) return;
        lastSeenRef.current[symbol] = Date.now();
        updateSymbol(symbol, { status: "live", error: null });
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(event.data as string) as MarketSocketMessage;
          const now = Date.now();
          lastSeenRef.current[symbol] = now;
          if (isKlineEvent(parsed)) {
            setMarkets((prev) => {
              const current = prev[symbol] ?? emptyMarketState(symbol);
              const refOpen =
                current.change24hAbs !== null && current.price !== null
                  ? current.price - current.change24hAbs
                  : null;
              const nextAbs = refOpen !== null ? parsed.close - refOpen : current.change24hAbs;
              const nextPct =
                refOpen !== null && refOpen > 0
                  ? ((parsed.close - refOpen) / refOpen) * 100
                  : current.change24hPct;
              return {
                ...prev,
                [symbol]: {
                  ...current,
                  price: parsed.close,
                  openPrice: parsed.open,
                  change24hAbs: nextAbs,
                  change24hPct: nextPct,
                  lastUpdatedMs: now,
                  status: "live",
                  error: null,
                },
              };
            });
            setLatestTicks((prev) => ({ ...prev, [symbol]: parsed }));
          } else {
            updateSymbol(symbol, { status: "live" });
          }
        } catch {
          // Ignore malformed frame without tearing down stream
        }
      };

      ws.onerror = () => {
        if (!active) return;
        updateSymbol(symbol, { status: "error", error: "WebSocket connection error" });
      };

      ws.onclose = () => {
        if (!active) return;
        updateSymbol(symbol, { status: "reconnecting" });
        const delay = Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);
        const timerId = window.setTimeout(() => connectSocket(symbol, attempt + 1), delay);
        retryTimers.push(timerId);
      };
    };

    void hydrateTickers();
    const tickerTimer = window.setInterval(() => {
      void hydrateTickers();
    }, TICKER_REFRESH_MS);

    symbols.forEach(async (symbol) => {
      try {
        const candles = await getCandles(symbol, "1m", 1);
        if (active && candles.length > 0) {
          const last = candles[candles.length - 1];
          setMarkets((prev) => {
            const current = prev[symbol] ?? emptyMarketState(symbol);
            return {
              ...prev,
              [symbol]: {
                ...current,
                price: current.price ?? Number(last.close),
                openPrice: Number(last.open),
                lastUpdatedMs: current.lastUpdatedMs ?? new Date(last.close_time).getTime(),
              },
            };
          });
        }
      } catch (err) {
        updateSymbol(symbol, {
          error: err instanceof Error ? err.message : "Failed to load latest candle",
        });
      }
      connectSocket(symbol, 0);
    });

    const staleInterval = window.setInterval(() => {
      if (!active) return;
      const now = Date.now();
      setMarkets((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const symbol of symbols) {
          const current = next[symbol];
          const seenAt = lastSeenRef.current[symbol];
          if (current && current.status === "live" && seenAt && now - seenAt > STALE_AFTER_MS) {
            next[symbol] = { ...current, status: "stale" as ConnectionState };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 5000);

    return () => {
      active = false;
      window.clearInterval(tickerTimer);
      window.clearInterval(staleInterval);
      retryTimers.forEach((id) => window.clearTimeout(id));
      sockets.forEach((ws) => ws.close());
    };
  }, [symbols]);

  return { markets, latestTicks };
}
