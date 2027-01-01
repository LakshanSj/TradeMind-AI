import { useState, useRef, useEffect } from "react";
import {
  Activity,
  BarChart2,
  CandlestickChart,
  ChevronDown,
  Code2,
  LineChart,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Sparkles,
  Star,
  TrendingUp,
} from "lucide-react";
import {
  INTERVAL_LABELS,
  SYMBOL_NAMES,
  type AppViewMode,
  type CandleInterval,
  type ChartStyle,
  type ConnectionState,
} from "../types/market";
import StatusIndicator from "./StatusIndicator";

const PRIMARY_INTERVALS: CandleInterval[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"];
const EXTRA_INTERVALS: CandleInterval[] = ["3m", "2h"];

interface Props {
  symbol: string;
  interval: CandleInterval;
  chartStyle: ChartStyle;
  viewMode: AppViewMode;
  activeIndicatorCount: number;
  watchlistOpen: boolean;
  overallStatus: ConnectionState;
  backendHealthy: boolean | null;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onOpenSymbolSearch: () => void;
  onIntervalChange: (interval: CandleInterval) => void;
  onChartStyleChange: (style: ChartStyle) => void;
  onOpenIndicators: () => void;
  onViewModeChange: (mode: AppViewMode) => void;
  onToggleWatchlist: () => void;
}

export default function TopToolbar({
  symbol,
  interval,
  chartStyle,
  viewMode,
  activeIndicatorCount,
  watchlistOpen,
  overallStatus,
  backendHealthy,
  isFavorite,
  onToggleFavorite,
  onOpenSymbolSearch,
  onIntervalChange,
  onChartStyleChange,
  onOpenIndicators,
  onViewModeChange,
  onToggleWatchlist,
}: Props) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [morePos, setMorePos] = useState<{ left: number; top: number }>({ left: 8, top: 44 });
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocPointer = (e: PointerEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDocPointer);
    return () => document.removeEventListener("pointerdown", onDocPointer);
  }, []);

  const isExtraActive = EXTRA_INTERVALS.includes(interval);

  return (
    <header className="tv-topbar">
      <div className="tv-topbar-primary">
        <div className="tv-logo" title="TradeMind AI">
          <Activity size={18} className="tv-logo-icon" />
          <span className="tv-logo-text">TradeMind</span>
        </div>

        <span className="tv-divider" />

        <button
          type="button"
          className="tv-symbol-btn"
          onClick={onOpenSymbolSearch}
          title="Search Binance Futures coins"
        >
          <Search size={14} className="tv-muted-icon" />
          <span className="tv-symbol-btn-ticker">{symbol}</span>
          <span className="tv-symbol-btn-name">{SYMBOL_NAMES[symbol] ?? "Futures"}</span>
        </button>

        <button
          type="button"
          className={`tv-star-btn tv-topbar-star ${isFavorite ? "starred" : ""}`}
          onClick={onToggleFavorite}
          title={isFavorite ? "Remove from Favorites" : "Add to Favorites"}
          aria-label={isFavorite ? `Unstar ${symbol}` : `Star ${symbol}`}
        >
          <Star size={14} fill={isFavorite ? "#f59e0b" : "none"} />
        </button>

        <span className="tv-divider" />

        <button
          type="button"
          className="tv-indicators-btn"
          onClick={onOpenIndicators}
          title="Indicators & My Scripts"
        >
          <Sparkles size={14} />
          <span>Indicators</span>
          {activeIndicatorCount > 0 && (
            <span className="tv-count-badge">{activeIndicatorCount}</span>
          )}
        </button>
      </div>

      <div className="tv-topbar-tools-strip">
        <div className="tv-interval-group" role="group" aria-label="Timeframe">
          {PRIMARY_INTERVALS.map((iv) => (
            <button
              key={iv}
              type="button"
              className={`tv-tf-btn ${interval === iv ? "active" : ""}`}
              onClick={() => onIntervalChange(iv)}
            >
              {INTERVAL_LABELS[iv]}
            </button>
          ))}
          <div className="tv-dropdown-wrap" ref={moreRef}>
            <button
              type="button"
              className={`tv-tf-btn tv-tf-more ${isExtraActive ? "active" : ""}`}
              onClick={(e) => {
                if (!moreOpen) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const left = Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - 96));
                  const top = Math.round(rect.bottom + 4);
                  setMorePos({ left, top });
                }
                setMoreOpen((v) => !v);
              }}
              title="More timeframes"
            >
              {isExtraActive ? INTERVAL_LABELS[interval] : "More"}
              <ChevronDown size={12} />
            </button>
            {moreOpen && (
              <div
                className="tv-dropdown-menu"
                style={{ position: "fixed", left: morePos.left, top: morePos.top }}
              >
                {EXTRA_INTERVALS.map((iv) => (
                  <button
                    key={iv}
                    type="button"
                    className={`tv-dropdown-item ${interval === iv ? "active" : ""}`}
                    onClick={() => {
                      onIntervalChange(iv);
                      setMoreOpen(false);
                    }}
                  >
                    {INTERVAL_LABELS[iv]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <span className="tv-divider" />

        <div className="tv-style-group" role="group" aria-label="Chart style">
          <button
            type="button"
            className={`tv-icon-btn ${chartStyle === "candles" ? "active" : ""}`}
            onClick={() => onChartStyleChange("candles")}
            title="Candles"
          >
            <CandlestickChart size={16} />
          </button>
          <button
            type="button"
            className={`tv-icon-btn ${chartStyle === "hollow" ? "active" : ""}`}
            onClick={() => onChartStyleChange("hollow")}
            title="Hollow Candles"
          >
            <BarChart2 size={16} />
          </button>
          <button
            type="button"
            className={`tv-icon-btn ${chartStyle === "line" ? "active" : ""}`}
            onClick={() => onChartStyleChange("line")}
            title="Line"
          >
            <LineChart size={16} />
          </button>
          <button
            type="button"
            className={`tv-icon-btn ${chartStyle === "area" ? "active" : ""}`}
            onClick={() => onChartStyleChange("area")}
            title="Area"
          >
            <TrendingUp size={16} />
          </button>
        </div>
      </div>

      <div className="tv-topbar-center">
        <div className="tv-mode-switch" role="tablist" aria-label="Workspace mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "chart"}
            className={`tv-mode-tab ${viewMode === "chart" ? "active" : ""}`}
            onClick={() => onViewModeChange("chart")}
          >
            <CandlestickChart size={14} />
            <span>Chart</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "pine"}
            className={`tv-mode-tab ${viewMode === "pine" ? "active" : ""}`}
            onClick={() => onViewModeChange("pine")}
          >
            <Code2 size={14} />
            <span>Pine Terminal</span>
          </button>
        </div>
      </div>

      <div className="tv-topbar-right">
        <span
          className={`tv-api-dot ${
            backendHealthy === null ? "pending" : backendHealthy ? "ok" : "warn"
          }`}
          title={
            backendHealthy === null
              ? "Checking backend API..."
              : backendHealthy
                ? "API Healthy"
                : "API Offline / Degraded (local storage fallback active)"
          }
        >
          {backendHealthy === null ? "API" : backendHealthy ? "API OK" : "LOCAL"}
        </span>
        <StatusIndicator status={overallStatus} />
        <button
          type="button"
          className={`tv-icon-btn ${watchlistOpen ? "active" : ""}`}
          onClick={onToggleWatchlist}
          title={watchlistOpen ? "Hide Watchlist" : "Show Watchlist"}
        >
          {watchlistOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
        </button>
      </div>
    </header>
  );
}
