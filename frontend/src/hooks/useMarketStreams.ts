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
const TICK_FLUSH_MS = 350;

function isKlineEvent(msg: MarketSocketMessage): msg is LiveKlineEvent {
  return msg.type !== "heartbeat" && "close" in msg;
}

function parseSocketMessage(raw: unknown): MarketSocketMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  // Direct Binance kline stream payload: { e: "kline", s, E, k: { t, T, i, o, h, l, c, v, n, x } }
  if (obj.e === "kline" && obj.k && typeof obj.k === "object") {
    const k = obj.k as Record<string, unknown>;
    return {
      type: "kline",
      symbol: String(k.s ?? obj.s ?? "").toUpperCase(),
      interval: String(k.i ?? "1m"),
      open_time: Number(k.t),
      close_time: Number(k.T),
      open: Number(k.o),
      high: Number(k.h),
      low: Number(k.l),
      close: Number(k.c),
      volume: Number(k.v),
      trade_count: Number(k.n ?? 0),
      is_closed: Boolean(k.x),
      event_time: obj.E !== undefined ? Number(obj.E) : null,
    };
  }

  return obj as unknown as MarketSocketMessage;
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
  const pendingTicksRef = useRef<Record<string, LiveKlineEvent>>({});

  useEffect(() => {
    let active = true;
    const sockets: WebSocket[] = [];
    const retryTimers: number[] = [];
    let flushTimer: number | null = null;

    const flushPendingTicks = () => {
      flushTimer = null;
      if (!active) return;
      const batch = pendingTicksRef.current;
      const entries = Object.entries(batch);
      if (entries.length === 0) return;
      pendingTicksRef.current = {};
      const now = Date.now();

      setMarkets((prev) => {
        const next = { ...prev };
        for (const [sym, parsed] of entries) {
          const current = next[sym] ?? emptyMarketState(sym);
          const refOpen =
            current.change24hAbs !== null && current.price !== null
              ? current.price - current.change24hAbs
              : null;
          const nextAbs = refOpen !== null ? parsed.close - refOpen : current.change24hAbs;
          const nextPct =
            refOpen !== null && refOpen > 0
              ? ((parsed.close - refOpen) / refOpen) * 100
              : current.change24hPct;
          next[sym] = {
            ...current,
            price: parsed.close,
            openPrice: parsed.open,
            change24hAbs: nextAbs,
            change24hPct: nextPct,
            lastUpdatedMs: now,
            status: "live",
            error: null,
          };
        }
        return next;
      });

      setLatestTicks((prev) => {
        const next = { ...prev };
        for (const [sym, parsed] of entries) {
          next[sym] = parsed;
        }
        return next;
      });
    };

    const scheduleFlush = () => {
      if (flushTimer !== null) return;
      flushTimer = window.setTimeout(flushPendingTicks, TICK_FLUSH_MS);
    };

    const updateSymbol = (symbol: string, patch: Partial<SymbolMarketState>) => {
      if (!active) return;
      setMarkets((prev) => {
        const current = prev[symbol] ?? emptyMarketState(symbol);
        if (
          patch.status !== undefined &&
          Object.keys(patch).length === 1 &&
          current.status === patch.status
        ) {
          return prev;
        }
        return {
          ...prev,
          [symbol]: {
            ...current,
            ...patch,
          },
        };
      });
    };

    const hydrateTickers = async () => {
      try {
        const tickers = await getTickers24h();
        if (!active) return;
        const now = Date.now();
        setMarkets((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const t of tickers) {
            if (!symbols.includes(t.symbol)) continue;
            const current = next[t.symbol] ?? emptyMarketState(t.symbol);
            next[t.symbol] = {
              ...current,
              price: t.last_price,
              change24hPct: t.price_change_percent,
              change24hAbs: t.price_change,
              high24h: t.high_price,
              low24h: t.low_price,
              volume24h: t.volume,
              quoteVolume24h: t.quote_volume,
              lastUpdatedMs: now,
            };
            changed = true;
          }
          return changed ? next : prev;
        });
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
          const parsed = parseSocketMessage(JSON.parse(event.data as string));
          if (!parsed) return;
          const now = Date.now();
          lastSeenRef.current[symbol] = now;
          if (isKlineEvent(parsed)) {
            const hadPending = Object.keys(pendingTicksRef.current).length > 0;
            pendingTicksRef.current[symbol] = parsed;
            if (!hadPending && flushTimer === null) {
              flushPendingTicks();
              flushTimer = window.setTimeout(flushPendingTicks, TICK_FLUSH_MS);
            } else {
              scheduleFlush();
            }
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
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      pendingTicksRef.current = {};
      window.clearInterval(tickerTimer);
      window.clearInterval(staleInterval);
      retryTimers.forEach((id) => window.clearTimeout(id));
      sockets.forEach((ws) => ws.close());
    };
  }, [symbols]);

  return { markets, latestTicks };
}
