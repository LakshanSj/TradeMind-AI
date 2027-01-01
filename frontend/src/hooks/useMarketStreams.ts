import { useEffect, useMemo, useRef, useState } from "react";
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
  const symbolsKey = useMemo(
    () => Array.from(new Set(symbols.map((s) => s.toUpperCase()))).sort().join(","),
    [symbols]
  );

  const [markets, setMarkets] = useState<Record<string, SymbolMarketState>>(() =>
    Object.fromEntries(symbols.map((symbol) => [symbol.toUpperCase(), emptyMarketState(symbol.toUpperCase())]))
  );
  const [latestTicks, setLatestTicks] = useState<Record<string, LiveKlineEvent>>({});

  const lastSeenRef = useRef<Record<string, number>>({});
  const pendingTicksRef = useRef<Record<string, LiveKlineEvent>>({});
  const socketsRef = useRef<Map<string, WebSocket>>(new Map());
  const retryTimersRef = useRef<Map<string, number>>(new Map());
  const flushTimerRef = useRef<number | null>(null);
  const activeSymbolsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef<boolean>(true);

  const updateSymbol = (symbol: string, patch: Partial<SymbolMarketState>) => {
    if (!mountedRef.current) return;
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

  // Lifecycle cleanup on unmount only
  useEffect(() => {
    mountedRef.current = true;
    const sockets = socketsRef.current;
    const timers = retryTimersRef.current;

    const staleInterval = window.setInterval(() => {
      if (!mountedRef.current) return;
      const now = Date.now();
      setMarkets((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const symbol of activeSymbolsRef.current) {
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
      mountedRef.current = false;
      window.clearInterval(staleInterval);
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingTicksRef.current = {};
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
      sockets.forEach((ws) => ws.close());
      sockets.clear();
    };
  }, []);

  // Incrementally open/close streams when the watched/favorite symbol set changes
  useEffect(() => {
    const symList = symbolsKey ? symbolsKey.split(",") : [];
    const nextSet = new Set(symList);
    activeSymbolsRef.current = nextSet;

    const flushPendingTicks = () => {
      flushTimerRef.current = null;
      if (!mountedRef.current) return;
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
      if (flushTimerRef.current !== null) return;
      flushTimerRef.current = window.setTimeout(flushPendingTicks, TICK_FLUSH_MS);
    };

    const connectSocket = (sym: string, attempt: number) => {
      if (!mountedRef.current || !activeSymbolsRef.current.has(sym)) return;
      const existing = socketsRef.current.get(sym);
      if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
        return;
      }

      const ws = createMarketSocket(sym);
      socketsRef.current.set(sym, ws);

      ws.onopen = () => {
        if (!mountedRef.current || !activeSymbolsRef.current.has(sym)) return;
        lastSeenRef.current[sym] = Date.now();
        updateSymbol(sym, { status: "live", error: null });
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current || !activeSymbolsRef.current.has(sym)) return;
        try {
          const parsed = parseSocketMessage(JSON.parse(event.data as string));
          if (!parsed) return;
          const now = Date.now();
          lastSeenRef.current[sym] = now;
          if (isKlineEvent(parsed)) {
            const hadPending = Object.keys(pendingTicksRef.current).length > 0;
            pendingTicksRef.current[sym] = parsed;
            if (!hadPending && flushTimerRef.current === null) {
              flushPendingTicks();
              flushTimerRef.current = window.setTimeout(flushPendingTicks, TICK_FLUSH_MS);
            } else {
              scheduleFlush();
            }
          } else {
            updateSymbol(sym, { status: "live" });
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        if (!mountedRef.current || !activeSymbolsRef.current.has(sym)) return;
        updateSymbol(sym, { status: "error", error: "WebSocket connection error" });
      };

      ws.onclose = () => {
        if (socketsRef.current.get(sym) === ws) {
          socketsRef.current.delete(sym);
        }
        if (!mountedRef.current || !activeSymbolsRef.current.has(sym)) return;
        updateSymbol(sym, { status: "reconnecting" });
        const delay = Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);
        const timerId = window.setTimeout(() => {
          retryTimersRef.current.delete(sym);
          connectSocket(sym, attempt + 1);
        }, delay);
        retryTimersRef.current.set(sym, timerId);
      };
    };

    // Close sockets for symbols no longer watched
    for (const [sym, ws] of Array.from(socketsRef.current.entries())) {
      if (!nextSet.has(sym)) {
        socketsRef.current.delete(sym);
        ws.close();
      }
    }
    for (const [sym, timerId] of Array.from(retryTimersRef.current.entries())) {
      if (!nextSet.has(sym)) {
        window.clearTimeout(timerId);
        retryTimersRef.current.delete(sym);
      }
    }

    // Hydrate 24h tickers for active symbol list
    const hydrateTickers = async () => {
      if (symList.length === 0) return;
      try {
        const tickers = await getTickers24h(symList);
        if (!mountedRef.current) return;
        const now = Date.now();
        setMarkets((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const t of tickers) {
            if (!activeSymbolsRef.current.has(t.symbol)) continue;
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
        // Fallback to latest candle hydration below
      }
    };

    void hydrateTickers();
    const tickerTimer = window.setInterval(() => {
      void hydrateTickers();
    }, TICKER_REFRESH_MS);

    // Connect only newly added symbols
    for (const sym of symList) {
      if (!socketsRef.current.has(sym) && !retryTimersRef.current.has(sym)) {
        void (async () => {
          try {
            const candles = await getCandles(sym, "1m", 1);
            if (mountedRef.current && activeSymbolsRef.current.has(sym) && candles.length > 0) {
              const last = candles[candles.length - 1];
              setMarkets((prev) => {
                const current = prev[sym] ?? emptyMarketState(sym);
                return {
                  ...prev,
                  [sym]: {
                    ...current,
                    price: current.price ?? Number(last.close),
                    openPrice: Number(last.open),
                    lastUpdatedMs: current.lastUpdatedMs ?? new Date(last.close_time).getTime(),
                  },
                };
              });
            }
          } catch {
            // Live socket will hydrate price on first tick
          }
          connectSocket(sym, 0);
        })();
      }
    }

    return () => {
      window.clearInterval(tickerTimer);
    };
  }, [symbolsKey]);

  return { markets, latestTicks };
}
