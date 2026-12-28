import { BrainCircuit } from "lucide-react";
import { SYMBOL_NAMES, type SymbolMarketState } from "../types/market";
import StatusIndicator from "./StatusIndicator";

interface Props {
  symbols: readonly string[];
  activeSymbol: string;
  markets: Record<string, SymbolMarketState>;
  onSelectSymbol: (symbol: string) => void;
}

function formatPrice(price: number | null): string {
  if (price === null) return "—";
  if (price >= 1000) return price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return price.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

function formatVol(val: number | null): string {
  if (val === null) return "—";
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

export default function WatchlistSidebar({
  symbols,
  activeSymbol,
  markets,
  onSelectSymbol,
}: Props) {
  const active = markets[activeSymbol];
  const pct = active?.change24hPct ?? null;

  return (
    <aside className="tv-watchlist">
      <div className="tv-watchlist-header">
        <span>Watchlist</span>
        <span className="tv-watchlist-tag">BINANCE SPOT</span>
      </div>

      <div className="tv-watchlist-cols">
        <span>Symbol</span>
        <span>Last</span>
        <span>Chg %</span>
      </div>

      <div className="tv-watchlist-rows">
        {symbols.map((sym) => {
          const m = markets[sym];
          const chg = m?.change24hPct ?? null;
          return (
            <button
              key={sym}
              type="button"
              className={`tv-watch-row ${sym === activeSymbol ? "active" : ""}`}
              onClick={() => onSelectSymbol(sym)}
            >
              <div className="tv-watch-sym">
                <span className="tv-watch-base">{sym.replace("USDT", "")}</span>
                <span className="tv-watch-quote">USDT</span>
              </div>
              <span className="tv-watch-price tabular-nums">{formatPrice(m?.price ?? null)}</span>
              <span
                className={`tv-watch-chg tabular-nums ${
                  chg === null ? "" : chg >= 0 ? "pos" : "neg"
                }`}
              >
                {chg === null ? "—" : `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`}
              </span>
            </button>
          );
        })}
      </div>

      <div className="tv-symbol-details">
        <div className="tv-details-head">
          <div>
            <div className="tv-details-ticker">{activeSymbol}</div>
            <div className="tv-details-sub">
              {SYMBOL_NAMES[activeSymbol] ?? activeSymbol} / TetherUS
            </div>
          </div>
          <StatusIndicator status={active?.status ?? "connecting"} />
        </div>

        <div className="tv-details-price-row tabular-nums">
          <span className="tv-details-price">{formatPrice(active?.price ?? null)}</span>
          <span className={`tv-details-chg ${pct === null ? "" : pct >= 0 ? "pos" : "neg"}`}>
            {pct === null ? "—" : `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`}
          </span>
        </div>

        <div className="tv-details-grid tabular-nums">
          <div className="tv-stat">
            <span className="tv-stat-label">24h High</span>
            <span className="tv-stat-val">{formatPrice(active?.high24h ?? null)}</span>
          </div>
          <div className="tv-stat">
            <span className="tv-stat-label">24h Low</span>
            <span className="tv-stat-val">{formatPrice(active?.low24h ?? null)}</span>
          </div>
          <div className="tv-stat">
            <span className="tv-stat-label">24h Vol (USDT)</span>
            <span className="tv-stat-val">{formatVol(active?.quoteVolume24h ?? null)}</span>
          </div>
          <div className="tv-stat">
            <span className="tv-stat-label">Last Tick</span>
            <span className="tv-stat-val">
              {active?.lastUpdatedMs
                ? new Date(active.lastUpdatedMs).toLocaleTimeString()
                : "Awaiting"}
            </span>
          </div>
        </div>

        {active?.error && <div className="tv-details-error">{active.error}</div>}
      </div>

      <div className="tv-ai-card">
        <div className="tv-ai-card-head">
          <BrainCircuit size={14} className="tv-accent-icon" />
          <span>AI Research Engine</span>
        </div>
        <p>
          LightGBM multi-horizon predictions will connect here after historical backfill. For research
          &amp; decision support only.
        </p>
      </div>
    </aside>
  );
}
