import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Code2, Wallet } from "lucide-react";
import ChartWorkspace, { type ChartViewportAnchor } from "./components/ChartWorkspace";
import DemoTradesPanel from "./components/DemoTradesPanel";
import IndicatorSettingsModal from "./components/IndicatorSettingsModal";
import IndicatorsModal from "./components/IndicatorsModal";
import LeftDrawingBar from "./components/LeftDrawingBar";
import PineTerminal, { type PineDraft } from "./components/PineTerminal";
import SymbolSearchModal from "./components/SymbolSearchModal";
import TopToolbar from "./components/TopToolbar";
import WatchlistSidebar from "./components/WatchlistSidebar";
import {
  readStoredDrawings,
  removeStoredDrawing,
  useDrawings,
  writeStoredDrawings,
} from "./hooks/useDrawings";
import { useFavorites } from "./hooks/useFavorites";
import { useFuturesCatalog } from "./hooks/useFuturesCatalog";
import { useIndicators } from "./hooks/useIndicators";
import { useMarketStreams } from "./hooks/useMarketStreams";
import { STARTER_PINE_TEMPLATE } from "./pine";
import {
  bulkUpsertDrawings,
  deleteDrawingApi,
  getCandles,
  getHealth,
  listDrawings,
  syncDemoTradesApi,
} from "./services/marketApi";
import { DRAWING_COLORS } from "./types/drawings";
import {
  INTERVAL_SECONDS,
  WATCHLIST_SYMBOLS,
  type AppViewMode,
  type CandleBar,
  type CandleInterval,
  type ChartStyle,
  type ConnectionState,
  type DrawingTool,
  type PriceScaleModeType,
} from "./types/market";
import type { ActiveChartIndicator, PineCandle } from "./types/pine";
import {
  evaluateDemoTrade,
  formatDemoUsd,
  summarizeDemoTrades,
  type DemoTradeOutcomeCache,
  type DemoTradeRow,
} from "./utils/demoTrades";
import "./App.css";

const SYMBOLS: readonly string[] = WATCHLIST_SYMBOLS;
const INITIAL_BARS = 500;
const PAGE_BARS = 350;
const DEMO_OUTCOMES_KEY = "trademind_demo_outcomes_v2";
const DEMO_STAKE_KEY = "trademind_demo_stake_v1";

function loadDemoOutcomes(): DemoTradeOutcomeCache {
  try {
    const raw = window.localStorage.getItem(DEMO_OUTCOMES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as DemoTradeOutcomeCache;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function loadDemoStake(): number {
  try {
    const raw = window.localStorage.getItem(DEMO_STAKE_KEY);
    const val = raw ? Number.parseFloat(raw) : NaN;
    return Number.isFinite(val) && val > 0 ? val : 1;
  } catch {
    return 1;
  }
}

function mergeCandles(older: CandleBar[], newer: CandleBar[]): CandleBar[] {
  const map = new Map<number, CandleBar>();
  for (const b of older) map.set(new Date(b.open_time).getTime(), b);
  for (const b of newer) map.set(new Date(b.open_time).getTime(), b);
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, b]) => b);
}

export default function App() {
  const [symbol, setSymbol] = useState<string>(SYMBOLS[0]);
  const [interval, setInterval] = useState<CandleInterval>("1h");
  const [chartStyle, setChartStyle] = useState<ChartStyle>("candles");
  const [viewMode, setViewMode] = useState<AppViewMode>("chart");
  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor");
  const [drawingColor, setDrawingColor] = useState<string>(DRAWING_COLORS[0]);
  const [magnetMode, setMagnetMode] = useState<boolean>(false);
  const [stayInDrawMode, setStayInDrawMode] = useState<boolean>(false);
  const [drawingsLocked, setDrawingsLocked] = useState<boolean>(false);
  const [drawingsHidden, setDrawingsHidden] = useState<boolean>(false);
  const [showVolume, setShowVolume] = useState<boolean>(true);
  const [priceScaleMode, setPriceScaleMode] = useState<PriceScaleModeType>("normal");
  const [watchlistOpen, setWatchlistOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 900 : true
  );
  const [activeDrawer, setActiveDrawer] = useState<"none" | "pine" | "trades">("none");
  const [drawerHeight, setDrawerHeight] = useState<number>(300);
  const [demoStakeUsd, setDemoStakeUsd] = useState<number>(loadDemoStake);
  const [drawingsVersion, setDrawingsVersion] = useState<number>(0);
  const [remoteHydrateVersion, setRemoteHydrateVersion] = useState<number>(0);
  const [trackedTradeSymbols, setTrackedTradeSymbols] = useState<string[]>([]);
  const outcomeCacheRef = useRef<DemoTradeOutcomeCache>(loadDemoOutcomes());
  const pendingSelectDrawingIdRef = useRef<string | null>(null);
  const lastSyncedTradesSigRef = useRef<string>("");

  const [symbolModalOpen, setSymbolModalOpen] = useState<boolean>(false);
  const [indicatorsModalOpen, setIndicatorsModalOpen] = useState<boolean>(false);
  const [settingsTarget, setSettingsTarget] = useState<ActiveChartIndicator | null>(null);

  const [candles, setCandles] = useState<CandleBar[]>([]);
  const [chartLoading, setChartLoading] = useState<boolean>(true);
  const [loadingOlder, setLoadingOlder] = useState<boolean>(false);
  const [hasMoreOlder, setHasMoreOlder] = useState<boolean>(true);
  const [chartError, setChartError] = useState<string | null>(null);
  const [backendHealthy, setBackendHealthy] = useState<boolean | null>(null);
  const [loadTrigger, setLoadTrigger] = useState<number>(0);

  const [fitSignal, setFitSignal] = useState<number>(0);
  const [screenshotSignal, setScreenshotSignal] = useState<number>(0);

  const [pineDraft, setPineDraft] = useState<PineDraft>({
    name: "My Custom Indicator",
    short_name: "Custom",
    description: "",
    code: STARTER_PINE_TEMPLATE,
    overlay: true,
  });

  const { favorites, favoriteSet, isFavorite, toggleFavorite } = useFavorites();
  const { coins: futuresCoins, loading: catalogLoading, refresh: refreshFuturesCatalog } = useFuturesCatalog();

  // Favorites float to the top of the Watchlist; active symbol is always streamed
  const watchlistSymbols = useMemo(() => {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const add = (s: string) => {
      const upper = s.trim().toUpperCase();
      if (!upper || seen.has(upper)) return;
      seen.add(upper);
      ordered.push(upper);
    };
    for (const f of favorites) add(f);
    for (const s of SYMBOLS) add(s);
    add(symbol);
    return ordered;
  }, [favorites, symbol]);

  // All symbols that may contain persisted drawings / Demo Trades
  const allTrackedSymbols = useMemo(() => {
    const set = new Set<string>([...watchlistSymbols, ...trackedTradeSymbols]);
    return Array.from(set);
  }, [watchlistSymbols, trackedTradeSymbols]);

  const resizingRef = useRef<{ startY: number; startH: number } | null>(null);
  const lastCandleKeyRef = useRef<string>("");
  const lastLoadedSymbolRef = useRef<string>(symbol);
  const viewportAnchorRef = useRef<ChartViewportAnchor | null>(null);
  const { markets, latestTicks } = useMarketStreams(watchlistSymbols);

  const {
    drawings,
    selectedId: selectedDrawingId,
    setSelectedId: setSelectedDrawingId,
    canUndo,
    canRedo,
    addDrawing,
    updateDrawing,
    removeDrawing,
    duplicateDrawing,
    clearDrawings,
    undo,
    redo,
  } = useDrawings(symbol, remoteHydrateVersion);

  // Hydrate drawings across all watchlist coins from Postgres/Neon once on app startup
  // (also migrates any pre-existing localStorage drawings into the database)
  useEffect(() => {
    let active = true;
    listDrawings()
      .then((records) => {
        if (!active) return;
        const remoteBySym: Record<string, typeof drawings> = {};
        const discoveredExtras = new Set<string>();
        for (const s of SYMBOLS) remoteBySym[s] = [];
        for (const rec of records) {
          const sym = rec.symbol.toUpperCase();
          if (!remoteBySym[sym]) remoteBySym[sym] = [];
          remoteBySym[sym].push(rec.payload);
          if (!SYMBOLS.includes(sym)) discoveredExtras.add(sym);
        }

        const symsToMerge = Array.from(new Set([...SYMBOLS, ...discoveredExtras]));
        const toUpload: Array<{ symbol: string; drawing: (typeof drawings)[number] }> = [];
        for (const s of symsToMerge) {
          const remoteList = remoteBySym[s] ?? [];
          const remoteIds = new Set(remoteList.map((d) => d.id));
          const localList = readStoredDrawings(s);
          const localOnly = localList.filter((d) => !remoteIds.has(d.id));
          for (const d of localOnly) toUpload.push({ symbol: s, drawing: d });
          writeStoredDrawings(s, [...remoteList, ...localOnly]);
        }

        if (discoveredExtras.size > 0) {
          setTrackedTradeSymbols((prev) => Array.from(new Set([...prev, ...discoveredExtras])));
        }

        if (toUpload.length > 0) {
          void bulkUpsertDrawings(toUpload).catch(() => {
            // Keep localStorage cache intact if upload fails
          });
        }

        setDrawingsVersion((v) => v + 1);
        setRemoteHydrateVersion((v) => v + 1);
      })
      .catch(() => {
        // Offline / backend unavailable — localStorage cache remains active
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pineCandles = useMemo<PineCandle[]>(
    () =>
      candles.map((b) => ({
        time: Math.floor(new Date(b.open_time).getTime() / 1000),
        open: Number(b.open),
        high: Number(b.high),
        low: Number(b.low),
        close: Number(b.close),
        volume: Number(b.volume),
      })),
    [candles]
  );

  const pineContext = useMemo(() => ({ symbol, interval }), [symbol, interval]);

  // Apply deferred drawing selection after switching symbols from Demo Trades
  useEffect(() => {
    const pendingId = pendingSelectDrawingIdRef.current;
    if (!pendingId) return;
    if (drawings.some((d) => d.id === pendingId)) {
      setSelectedDrawingId(pendingId);
      pendingSelectDrawingIdRef.current = null;
    }
  }, [symbol, drawings, setSelectedDrawingId]);

  const handleStakeChange = useCallback((nextStake: number) => {
    setDemoStakeUsd(nextStake);
    try {
      window.localStorage.setItem(DEMO_STAKE_KEY, String(nextStake));
    } catch {
      // Ignore quota errors
    }
  }, []);

  const inactiveStoredDrawings = useMemo(() => {
    const map: Record<string, ReturnType<typeof readStoredDrawings>> = {};
    for (const s of allTrackedSymbols) {
      if (s === symbol) continue;
      map[s] = readStoredDrawings(s);
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, drawingsVersion, allTrackedSymbols]);

  const allDemoTrades = useMemo<DemoTradeRow[]>(() => {
    const intervalSec = INTERVAL_SECONDS[interval];
    const rows: DemoTradeRow[] = [];
    for (const s of allTrackedSymbols) {
      const list = s === symbol ? drawings : (inactiveStoredDrawings[s] ?? []);
      const lastPrice = latestTicks[s]?.close ?? markets[s]?.price ?? null;
      const symCandles = s === symbol ? pineCandles : undefined;
      for (const d of list) {
        if (d.type !== "long_position" && d.type !== "short_position") continue;
        const row = evaluateDemoTrade({
          drawing: d,
          symbol: s,
          stakeUsd: demoStakeUsd,
          candles: symCandles,
          lastPrice,
          cachedOutcome: outcomeCacheRef.current[`${s}:${d.id}`] ?? null,
          intervalSeconds: intervalSec,
        });
        if (row) rows.push(row);
      }
    }
    rows.sort((a, b) => b.entryTime - a.entryTime);
    return rows;
  }, [symbol, interval, allTrackedSymbols, drawings, inactiveStoredDrawings, pineCandles, latestTicks, markets, demoStakeUsd]);

  const allDemoSummary = useMemo(
    () => summarizeDemoTrades(allDemoTrades, demoStakeUsd),
    [allDemoTrades, demoStakeUsd]
  );

  // Persist evaluated outcomes for active symbol so switching coins preserves them
  useEffect(() => {
    if (pineCandles.length === 0) return;
    const cache = outcomeCacheRef.current;
    let changed = false;
    for (const t of allDemoTrades) {
      if (t.symbol !== symbol) continue;
      const key = `${t.symbol}:${t.id}`;
      if (t.status === "win" || t.status === "loss") {
        const prev = cache[key];
        if (!prev || prev.sig !== t.geometrySig || prev.status !== t.status || prev.exitPrice !== t.exitPrice) {
          cache[key] = {
            sig: t.geometrySig,
            status: t.status,
            exitPrice: t.exitPrice,
            evaluatedAt: Date.now(),
          };
          changed = true;
        }
      } else if (cache[key]) {
        delete cache[key];
        changed = true;
      }
    }
    if (changed) {
      try {
        window.localStorage.setItem(DEMO_OUTCOMES_KEY, JSON.stringify(cache));
      } catch {
        // Ignore quota errors
      }
    }
  }, [allDemoTrades, symbol, pineCandles.length]);

  const handleSelectDemoTrade = useCallback(
    (trade: DemoTradeRow) => {
      if (trade.symbol !== symbol) {
        pendingSelectDrawingIdRef.current = trade.id;
        setSymbol(trade.symbol);
      } else {
        setSelectedDrawingId(trade.id);
      }
    },
    [symbol, setSelectedDrawingId]
  );

  const handleDeleteDemoTrade = useCallback(
    (trade: DemoTradeRow) => {
      const cacheKey = `${trade.symbol}:${trade.id}`;
      if (outcomeCacheRef.current[cacheKey]) {
        delete outcomeCacheRef.current[cacheKey];
        try {
          window.localStorage.setItem(DEMO_OUTCOMES_KEY, JSON.stringify(outcomeCacheRef.current));
        } catch {
          // Ignore quota errors
        }
      }
      if (trade.symbol === symbol) {
        removeDrawing(trade.id);
      } else {
        removeStoredDrawing(trade.symbol, trade.id);
        setDrawingsVersion((v) => v + 1);
        void deleteDrawingApi(trade.id).catch(() => {
          // Offline fallback: already removed locally
        });
      }
    },
    [symbol, removeDrawing]
  );

  // Sync evaluated Demo Trades to Postgres/Neon (debounced, skips unchanged snapshots)
  useEffect(() => {
    if (allDemoTrades.length === 0) {
      lastSyncedTradesSigRef.current = "";
      return;
    }
    const sig = allDemoTrades
      .map(
        (t) =>
          `${t.id}:${t.status}:${t.exitPrice.toFixed(6)}:${t.entryPrice.toFixed(6)}:${t.stopPrice.toFixed(6)}:${t.targetPrice.toFixed(6)}:${t.stakeUsd}`
      )
      .join("|");
    if (sig === lastSyncedTradesSigRef.current) return;

    const timerId = window.setTimeout(() => {
      lastSyncedTradesSigRef.current = sig;
      void syncDemoTradesApi(allDemoTrades).catch(() => {
        lastSyncedTradesSigRef.current = "";
      });
    }, 1500);
    return () => window.clearTimeout(timerId);
  }, [allDemoTrades]);

  const {
    savedIndicators,
    activeIndicators,
    backendSynced,
    saveIndicator,
    deleteSavedIndicator,
    duplicateSavedIndicator,
    addToChart,
    updateOrAddOnChart,
    removeFromChart,
    toggleVisibility,
    updateInputOverrides,
  } = useIndicators(pineCandles, pineContext);

  // Health polling
  useEffect(() => {
    let active = true;
    const checkHealth = async () => {
      try {
        const res = await getHealth();
        if (active) setBackendHealthy(res.status === "healthy");
      } catch {
        if (active) setBackendHealthy(false);
      }
    };
    void checkHealth();
    const timer = window.setInterval(() => {
      void checkHealth();
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Load candles on symbol/interval change
  useEffect(() => {
    let active = true;
    const key = `${symbol}:${interval}`;
    const sameSymbolSwitch = lastLoadedSymbolRef.current === symbol;
    lastLoadedSymbolRef.current = symbol;
    if (!sameSymbolSwitch) {
      viewportAnchorRef.current = null;
    }

    if (lastCandleKeyRef.current !== key) {
      lastCandleKeyRef.current = key;
      setCandles([]);
    }
    setChartLoading(true);
    setChartError(null);
    setHasMoreOlder(true);

    let beforeMs: number | undefined;
    const anchor = viewportAnchorRef.current;
    if (sameSymbolSwitch && anchor && anchor.symbol === symbol && !anchor.isAtRightEdge) {
      const ivSec = INTERVAL_SECONDS[interval];
      const halfWindowSec = Math.floor(INITIAL_BARS * 0.45) * ivSec;
      const nowSec = Math.floor(Date.now() / 1000);
      if (anchor.centerTime + halfWindowSec < nowSec - ivSec * 5) {
        beforeMs = Math.round((anchor.centerTime + halfWindowSec) * 1000);
      }
    }

    getCandles(symbol, interval, INITIAL_BARS, beforeMs)
      .then((data) => {
        if (!active) return;
        setCandles(data);
        setHasMoreOlder(data.length >= INITIAL_BARS * 0.8);
      })
      .catch((err) => {
        if (!active) return;
        setChartError(err instanceof Error ? err.message : "Failed to load candles");
      })
      .finally(() => {
        if (active) setChartLoading(false);
      });

    return () => {
      active = false;
    };
  }, [symbol, interval, loadTrigger]);

  // Infinite scroll-back loader
  const handleLoadOlder = useCallback(() => {
    if (loadingOlder || !hasMoreOlder || candles.length === 0) return;
    const oldestMs = new Date(candles[0].open_time).getTime();
    if (!Number.isFinite(oldestMs)) return;

    setLoadingOlder(true);
    getCandles(symbol, interval, PAGE_BARS, oldestMs)
      .then((older) => {
        if (older.length === 0) {
          setHasMoreOlder(false);
          return;
        }
        setCandles((prev) => mergeCandles(older, prev));
        if (older.length < PAGE_BARS * 0.5) setHasMoreOlder(false);
      })
      .catch(() => {
        // Keep existing candles without disturbing view
      })
      .finally(() => {
        setLoadingOlder(false);
      });
  }, [loadingOlder, hasMoreOlder, candles, symbol, interval]);

  // Global keyboard shortcuts for drawings (Esc, Delete/Backspace, Ctrl+Z, Ctrl+Y)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target !== null &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
      if (isTyping) return;

      if (e.key === "Escape") {
        if (activeTool !== "cursor") setActiveTool("cursor");
        if (selectedDrawingId) setSelectedDrawingId(null);
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedDrawingId && !drawingsLocked) {
        e.preventDefault();
        removeDrawing(selectedDrawingId);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (e.shiftKey) {
          e.preventDefault();
          redo();
        } else {
          e.preventDefault();
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTool, selectedDrawingId, drawingsLocked, removeDrawing, setSelectedDrawingId, undo, redo]);

  // Bottom drawer drag resize (mouse + touch)
  useEffect(() => {
    const applyResize = (clientY: number) => {
      if (!resizingRef.current) return;
      const dy = resizingRef.current.startY - clientY;
      const next = Math.max(190, Math.min(window.innerHeight - 160, resizingRef.current.startH + dy));
      setDrawerHeight(next);
    };
    const onMove = (e: MouseEvent) => applyResize(e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (!resizingRef.current || e.touches.length === 0) return;
      applyResize(e.touches[0].clientY);
    };
    const onUp = () => {
      resizingRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onUp);
    window.addEventListener("touchcancel", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onUp);
      window.removeEventListener("touchcancel", onUp);
    };
  }, []);

  const overallStatus: ConnectionState = useMemo(() => {
    const statuses = watchlistSymbols.map((s) => markets[s]?.status ?? "connecting");
    if (statuses.every((s) => s === "live")) return "live";
    if (statuses.some((s) => s === "error")) return "error";
    if (statuses.some((s) => s === "stale")) return "stale";
    if (statuses.some((s) => s === "reconnecting")) return "reconnecting";
    return "connecting";
  }, [markets, watchlistSymbols]);

  const openInPineTerminal = useCallback(
    (ind: {
      id?: string;
      name: string;
      short_name?: string;
      description?: string;
      code: string;
      overlay?: boolean;
    }) => {
      const savedMatch = ind.id ? savedIndicators.find((s) => s.id === ind.id) : undefined;
      setPineDraft({
        id: savedMatch?.id,
        name: savedMatch?.name ?? ind.name,
        short_name: savedMatch?.short_name ?? ind.short_name ?? "",
        description: savedMatch?.description ?? ind.description ?? "",
        code: ind.code,
        overlay: ind.overlay ?? savedMatch?.overlay ?? true,
      });
      setViewMode("pine");
    },
    [savedIndicators]
  );

  const handleEditActiveIndicator = useCallback(
    (ind: ActiveChartIndicator) => {
      openInPineTerminal({
        id: ind.indicatorId,
        name: ind.name,
        code: ind.code,
        overlay: ind.result?.overlay ?? true,
      });
    },
    [openInPineTerminal]
  );

  return (
    <div className="tv-app">
      <TopToolbar
        symbol={symbol}
        interval={interval}
        chartStyle={chartStyle}
        viewMode={viewMode}
        activeIndicatorCount={activeIndicators.length}
        watchlistOpen={watchlistOpen}
        overallStatus={overallStatus}
        backendHealthy={backendHealthy}
        isFavorite={isFavorite(symbol)}
        onToggleFavorite={() => toggleFavorite(symbol, "futures")}
        onOpenSymbolSearch={() => setSymbolModalOpen(true)}
        onIntervalChange={setInterval}
        onChartStyleChange={setChartStyle}
        onOpenIndicators={() => setIndicatorsModalOpen(true)}
        onViewModeChange={setViewMode}
        onToggleWatchlist={() => setWatchlistOpen((v) => !v)}
      />

      {viewMode === "pine" ? (
        <main className="tv-pine-full-container">
          <PineTerminal
            mode="full"
            draft={pineDraft}
            savedIndicators={savedIndicators}
            activeIndicators={activeIndicators}
            candles={pineCandles}
            context={pineContext}
            backendSynced={backendSynced}
            onDraftChange={setPineDraft}
            onSave={saveIndicator}
            onDelete={deleteSavedIndicator}
            onDuplicate={duplicateSavedIndicator}
            onAddOrUpdateChart={updateOrAddOnChart}
            onSwitchToChart={() => setViewMode("chart")}
          />
        </main>
      ) : (
        <div className="tv-shell">
          <LeftDrawingBar
            activeTool={activeTool}
            drawingColor={drawingColor}
            magnetMode={magnetMode}
            stayInDrawMode={stayInDrawMode}
            drawingsLocked={drawingsLocked}
            drawingsHidden={drawingsHidden}
            canUndo={canUndo}
            canRedo={canRedo}
            showVolume={showVolume}
            priceScaleMode={priceScaleMode}
            drawingCount={drawings.length}
            onToolChange={setActiveTool}
            onColorChange={setDrawingColor}
            onToggleMagnet={() => setMagnetMode((v) => !v)}
            onToggleStayInDrawMode={() => setStayInDrawMode((v) => !v)}
            onToggleLock={() => setDrawingsLocked((v) => !v)}
            onToggleHide={() => setDrawingsHidden((v) => !v)}
            onUndo={undo}
            onRedo={redo}
            onToggleVolume={() => setShowVolume((v) => !v)}
            onPriceScaleModeChange={setPriceScaleMode}
            onFitContent={() => setFitSignal((n) => n + 1)}
            onScreenshot={() => setScreenshotSignal((n) => n + 1)}
            onClearDrawings={clearDrawings}
          />

          <div className="tv-center-col">
            <ChartWorkspace
              symbol={symbol}
              interval={interval}
              chartStyle={chartStyle}
              activeTool={activeTool}
              drawingColor={drawingColor}
              magnetMode={magnetMode}
              stayInDrawMode={stayInDrawMode}
              drawingsLocked={drawingsLocked}
              drawingsHidden={drawingsHidden}
              drawings={drawings}
              selectedDrawingId={selectedDrawingId}
              showVolume={showVolume}
              priceScaleMode={priceScaleMode}
              candles={candles}
              liveTick={latestTicks[symbol] ?? null}
              loading={chartLoading}
              loadingOlder={loadingOlder}
              error={chartError}
              activeIndicators={activeIndicators}
              fitSignal={fitSignal}
              screenshotSignal={screenshotSignal}
              onToolComplete={() => setActiveTool("cursor")}
              onSelectDrawing={setSelectedDrawingId}
              onAddDrawing={addDrawing}
              onUpdateDrawing={updateDrawing}
              onDuplicateDrawing={duplicateDrawing}
              onDeleteDrawing={removeDrawing}
              onLoadOlder={handleLoadOlder}
              onRetryLoad={() => setLoadTrigger((n) => n + 1)}
              onToggleIndicatorVisibility={toggleVisibility}
              onOpenIndicatorSettings={setSettingsTarget}
              onEditIndicatorCode={handleEditActiveIndicator}
              onRemoveIndicator={removeFromChart}
              onViewportAnchorChange={(anchor) => {
                viewportAnchorRef.current = anchor;
              }}
            />

            {activeDrawer !== "none" && (
              <div className="tv-drawer-wrap" style={{ height: drawerHeight }}>
                <div
                  className="tv-drawer-resizer"
                  onMouseDown={(e) => {
                    resizingRef.current = { startY: e.clientY, startH: drawerHeight };
                  }}
                  onTouchStart={(e) => {
                    if (e.touches.length > 0) {
                      resizingRef.current = { startY: e.touches[0].clientY, startH: drawerHeight };
                    }
                  }}
                />
                {activeDrawer === "pine" ? (
                  <PineTerminal
                    mode="drawer"
                    draft={pineDraft}
                    savedIndicators={savedIndicators}
                    activeIndicators={activeIndicators}
                    candles={pineCandles}
                    context={pineContext}
                    backendSynced={backendSynced}
                    onDraftChange={setPineDraft}
                    onSave={saveIndicator}
                    onDelete={deleteSavedIndicator}
                    onDuplicate={duplicateSavedIndicator}
                    onAddOrUpdateChart={updateOrAddOnChart}
                    onMaximizeToFull={() => {
                      setActiveDrawer("none");
                      setViewMode("pine");
                    }}
                    onCloseDrawer={() => setActiveDrawer("none")}
                  />
                ) : (
                  <DemoTradesPanel
                    trades={allDemoTrades}
                    summary={allDemoSummary}
                    activeSymbol={symbol}
                    symbols={allTrackedSymbols}
                    stakeUsd={demoStakeUsd}
                    onStakeChange={handleStakeChange}
                    onSelectTrade={handleSelectDemoTrade}
                    onDeleteTrade={handleDeleteDemoTrade}
                    onCloseDrawer={() => setActiveDrawer("none")}
                  />
                )}
              </div>
            )}

            <footer className="tv-bottom-bar">
              <button
                type="button"
                className={`tv-bottom-tab ${activeDrawer === "pine" ? "active" : ""}`}
                onClick={() => setActiveDrawer((curr) => (curr === "pine" ? "none" : "pine"))}
              >
                <Code2 size={13} />
                <span>Pine Editor</span>
              </button>
              <button
                type="button"
                className={`tv-bottom-tab ${activeDrawer === "trades" ? "active" : ""}`}
                onClick={() => setActiveDrawer((curr) => (curr === "trades" ? "none" : "trades"))}
              >
                <Wallet size={13} />
                <span>Demo Trades ({allDemoSummary.totalTrades})</span>
                {allDemoSummary.totalTrades > 0 && (
                  <span
                    className={`tv-bottom-pnl-pill tabular-nums ${
                      allDemoSummary.netPnlUsd > 0
                        ? "pos"
                        : allDemoSummary.netPnlUsd < 0
                          ? "neg"
                          : ""
                    }`}
                  >
                    {formatDemoUsd(allDemoSummary.netPnlUsd)}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="tv-bottom-tab tv-hide-mobile"
                onClick={() => setViewMode("pine")}
              >
                <span>Open Full Pine Terminal</span>
              </button>
              <div className="tv-bottom-spacer" />
              <span className="tv-bottom-meta tabular-nums">
                {candles.length} bars · {drawings.length} drawing(s) · {savedIndicators.length} script(s)
              </span>
            </footer>
          </div>

          {watchlistOpen && (
            <>
              <div
                className="tv-mobile-backdrop"
                onClick={() => setWatchlistOpen(false)}
                aria-hidden="true"
              />
              <WatchlistSidebar
                symbols={watchlistSymbols}
                futuresCoins={futuresCoins}
                activeSymbol={symbol}
                markets={markets}
                favorites={favoriteSet}
                onToggleFavorite={toggleFavorite}
                onOpenFullSearch={() => setSymbolModalOpen(true)}
                onSelectSymbol={(nextSym) => {
                  setSymbol(nextSym);
                  if (typeof window !== "undefined" && window.innerWidth < 900) {
                    setWatchlistOpen(false);
                  }
                }}
              />
            </>
          )}
        </div>
      )}

      <SymbolSearchModal
        open={symbolModalOpen}
        symbols={watchlistSymbols}
        futuresCoins={futuresCoins}
        catalogLoading={catalogLoading}
        activeSymbol={symbol}
        markets={markets}
        favorites={favoriteSet}
        onToggleFavorite={toggleFavorite}
        onRefreshCatalog={() => void refreshFuturesCatalog()}
        onSelect={setSymbol}
        onClose={() => setSymbolModalOpen(false)}
      />

      <IndicatorsModal
        open={indicatorsModalOpen}
        savedIndicators={savedIndicators}
        backendSynced={backendSynced}
        onAddIndicator={addToChart}
        onEditInTerminal={openInPineTerminal}
        onDuplicateSaved={(ind) => void duplicateSavedIndicator(ind)}
        onDeleteSaved={(id) => void deleteSavedIndicator(id)}
        onClose={() => setIndicatorsModalOpen(false)}
      />

      <IndicatorSettingsModal
        indicator={settingsTarget}
        onApply={updateInputOverrides}
        onClose={() => setSettingsTarget(null)}
      />
    </div>
  );
}
