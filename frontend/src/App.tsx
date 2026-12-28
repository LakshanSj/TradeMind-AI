import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Code2 } from "lucide-react";
import ChartWorkspace from "./components/ChartWorkspace";
import IndicatorSettingsModal from "./components/IndicatorSettingsModal";
import IndicatorsModal from "./components/IndicatorsModal";
import LeftDrawingBar from "./components/LeftDrawingBar";
import PineTerminal, { type PineDraft } from "./components/PineTerminal";
import SymbolSearchModal from "./components/SymbolSearchModal";
import TopToolbar from "./components/TopToolbar";
import WatchlistSidebar from "./components/WatchlistSidebar";
import { useIndicators } from "./hooks/useIndicators";
import { useMarketStreams } from "./hooks/useMarketStreams";
import { STARTER_PINE_TEMPLATE } from "./pine";
import { getCandles, getHealth } from "./services/marketApi";
import {
  WATCHLIST_SYMBOLS,
  type AppViewMode,
  type CandleBar,
  type CandleInterval,
  type ChartStyle,
  type ConnectionState,
  type DrawingTool,
} from "./types/market";
import type { ActiveChartIndicator, PineCandle } from "./types/pine";
import "./App.css";

const SYMBOLS: readonly string[] = WATCHLIST_SYMBOLS;
const INITIAL_BARS = 500;
const PAGE_BARS = 350;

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
  const [showVolume, setShowVolume] = useState<boolean>(true);
  const [logScale, setLogScale] = useState<boolean>(false);
  const [watchlistOpen, setWatchlistOpen] = useState<boolean>(true);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerHeight, setDrawerHeight] = useState<number>(300);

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
  const [clearDrawingsSignal, setClearDrawingsSignal] = useState<number>(0);
  const [drawingCount, setDrawingCount] = useState<number>(0);

  const [pineDraft, setPineDraft] = useState<PineDraft>({
    name: "My Custom Indicator",
    short_name: "Custom",
    description: "",
    code: STARTER_PINE_TEMPLATE,
    overlay: true,
  });

  const resizingRef = useRef<{ startY: number; startH: number } | null>(null);
  const { markets, latestTicks } = useMarketStreams(SYMBOLS);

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
    setChartLoading(true);
    setChartError(null);
    setHasMoreOlder(true);

    getCandles(symbol, interval, INITIAL_BARS)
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

  // Escape resets drawing tool
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && activeTool !== "cursor") {
        setActiveTool("cursor");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTool]);

  // Bottom drawer drag resize
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const dy = resizingRef.current.startY - e.clientY;
      const next = Math.max(190, Math.min(window.innerHeight - 180, resizingRef.current.startH + dy));
      setDrawerHeight(next);
    };
    const onUp = () => {
      resizingRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const overallStatus: ConnectionState = useMemo(() => {
    const statuses = SYMBOLS.map((s) => markets[s]?.status ?? "connecting");
    if (statuses.every((s) => s === "live")) return "live";
    if (statuses.some((s) => s === "error")) return "error";
    if (statuses.some((s) => s === "stale")) return "stale";
    if (statuses.some((s) => s === "reconnecting")) return "reconnecting";
    return "connecting";
  }, [markets]);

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
            showVolume={showVolume}
            logScale={logScale}
            drawingCount={drawingCount}
            onToolChange={setActiveTool}
            onToggleVolume={() => setShowVolume((v) => !v)}
            onToggleLogScale={() => setLogScale((v) => !v)}
            onFitContent={() => setFitSignal((n) => n + 1)}
            onClearDrawings={() => setClearDrawingsSignal((n) => n + 1)}
          />

          <div className="tv-center-col">
            <ChartWorkspace
              symbol={symbol}
              interval={interval}
              chartStyle={chartStyle}
              activeTool={activeTool}
              showVolume={showVolume}
              logScale={logScale}
              candles={candles}
              liveTick={latestTicks[symbol] ?? null}
              loading={chartLoading}
              loadingOlder={loadingOlder}
              error={chartError}
              activeIndicators={activeIndicators}
              fitSignal={fitSignal}
              clearDrawingsSignal={clearDrawingsSignal}
              onDrawingCountChange={setDrawingCount}
              onToolComplete={() => setActiveTool("cursor")}
              onLoadOlder={handleLoadOlder}
              onRetryLoad={() => setLoadTrigger((n) => n + 1)}
              onToggleIndicatorVisibility={toggleVisibility}
              onOpenIndicatorSettings={setSettingsTarget}
              onEditIndicatorCode={handleEditActiveIndicator}
              onRemoveIndicator={removeFromChart}
            />

            {drawerOpen && (
              <div className="tv-drawer-wrap" style={{ height: drawerHeight }}>
                <div
                  className="tv-drawer-resizer"
                  onMouseDown={(e) => {
                    resizingRef.current = { startY: e.clientY, startH: drawerHeight };
                  }}
                />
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
                    setDrawerOpen(false);
                    setViewMode("pine");
                  }}
                  onCloseDrawer={() => setDrawerOpen(false)}
                />
              </div>
            )}

            <footer className="tv-bottom-bar">
              <button
                type="button"
                className={`tv-bottom-tab ${drawerOpen ? "active" : ""}`}
                onClick={() => setDrawerOpen((v) => !v)}
              >
                <Code2 size={13} />
                <span>Pine Editor</span>
              </button>
              <button
                type="button"
                className="tv-bottom-tab"
                onClick={() => setViewMode("pine")}
              >
                <span>Open Full Pine Terminal</span>
              </button>
              <div className="tv-bottom-spacer" />
              <span className="tv-bottom-meta tabular-nums">
                {candles.length} bars · UTC · {savedIndicators.length} saved script(s)
              </span>
            </footer>
          </div>

          {watchlistOpen && (
            <WatchlistSidebar
              symbols={SYMBOLS}
              activeSymbol={symbol}
              markets={markets}
              onSelectSymbol={setSymbol}
            />
          )}
        </div>
      )}

      <SymbolSearchModal
        open={symbolModalOpen}
        symbols={SYMBOLS}
        activeSymbol={symbol}
        markets={markets}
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
