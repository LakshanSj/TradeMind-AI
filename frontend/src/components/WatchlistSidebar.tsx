import { useMemo, useState } from "react";
import { BrainCircuit, Plus, Search, Star, X } from "lucide-react";
import { SYMBOL_NAMES, type FuturesCoin, type SymbolMarketState } from "../types/market";
import StatusIndicator from "./StatusIndicator";

interface Props {
  symbols: readonly string[];
  futuresCoins: FuturesCoin[];
  activeSymbol: string;
  markets: Record<string, SymbolMarketState>;
  favorites: Set<string>;
  onToggleFavorite: (symbol: string, marketType?: "futures" | "spot") => void;
  onOpenFullSearch: () => void;
  onSelectSymbol: (symbol: string) => void;
}

function formatPrice(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return "—";
  if (price >= 1000) return price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  if (price >= 0.01) return price.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 5 });
  return price.toLocaleString("en-US", { minimumFractionDigits: 5, maximumFractionDigits: 7 });
}

function formatVol(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

export default function WatchlistSidebar({
  symbols,
  futuresCoins,
  activeSymbol,
  markets,
  favorites,
  onToggleFavorite,
  onOpenFullSearch,
  onSelectSymbol,
}: Props) {
  const [searchQuery, setSearchQuery] = useState("");
  const [tab, setTab] = useState<"all" | "favorites">("all");

  const futuresMap = useMemo(() => {
    const map = new Map<string, FuturesCoin>();
    for (const c of futuresCoins) map.set(c.symbol.toUpperCase(), c);
    return map;
  }, [futuresCoins]);

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const prefix: Array<{ symbol: string; base: string; price: number | null; chg: number | null; marketType: "futures" | "spot" }> = [];
      const other: typeof prefix = [];
      const seen = new Set<string>();
      const source: FuturesCoin[] =
        futuresCoins.length > 0
          ? futuresCoins
          : symbols.map((s) => ({
              symbol: s,
              base_asset: s.replace(/USDT$/, ""),
              quote_asset: "USDT",
              market_type: "futures",
              contract_type: "PERPETUAL",
              last_price: markets[s]?.price ?? null,
              price_change: null,
              price_change_percent: markets[s]?.change24hPct ?? null,
              high_price: null,
              low_price: null,
              volume: null,
              quote_volume: null,
            }));

      for (const c of source) {
        const sym = c.symbol.toUpperCase();
        if (seen.has(sym)) continue;
        const symL = sym.toLowerCase();
        const baseL = c.base_asset.toLowerCase();
        const nameL = (SYMBOL_NAMES[sym] ?? "").toLowerCase();
        const matches = symL.includes(q) || baseL.includes(q) || nameL.includes(q);
        if (!matches) continue;
        seen.add(sym);
        const live = markets[sym];
        const row = {
          symbol: sym,
          base: c.base_asset,
          price: live?.price ?? c.last_price,
          chg: live?.change24hPct ?? c.price_change_percent,
          marketType: c.market_type,
        };
        if (symL.startsWith(q) || baseL.startsWith(q) || nameL.startsWith(q)) {
          prefix.push(row);
        } else {
          other.push(row);
        }
      }
      return [...prefix, ...other].slice(0, 40);
    }

    const baseList =
      tab === "favorites"
        ? symbols.filter((s) => favorites.has(s.toUpperCase()))
        : [...symbols];

    return baseList.map((sym) => {
      const upper = sym.toUpperCase();
      const live = markets[upper];
      const f = futuresMap.get(upper);
      return {
        symbol: upper,
        base: f?.base_asset ?? upper.replace(/USDT$/, ""),
        price: live?.price ?? f?.last_price ?? null,
        chg: live?.change24hPct ?? f?.price_change_percent ?? null,
        marketType: f?.market_type ?? ("futures" as const),
      };
    });
  }, [searchQuery, futuresCoins, symbols, markets, tab, favorites, futuresMap]);

  const active = markets[activeSymbol];
  const activeFutures = futuresMap.get(activeSymbol);
  const pct = active?.change24hPct ?? activeFutures?.price_change_percent ?? null;

  return (
    <aside className="tv-watchlist">
      <div className="tv-watchlist-header">
        <div className="tv-watch-header-left">
          <span>Watchlist</span>
          <span className="tv-watchlist-tag">FUTURES</span>
        </div>
        <button
          type="button"
          className="tv-tiny-btn"
          onClick={onOpenFullSearch}
          title="Browse all Binance Futures coins"
          aria-label="Open full Futures search"
        >
          <Plus size={15} />
        </button>
      </div>

      <div className="tv-watch-search">
        <Search size={13} className="tv-muted-icon" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search futures coins..."
          aria-label="Search futures coins"
        />
        {searchQuery && (
          <button
            type="button"
            className="tv-tiny-btn"
            onClick={() => setSearchQuery("")}
            aria-label="Clear watchlist search"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {!searchQuery && (
        <div className="tv-watch-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={`tv-watch-tab ${tab === "all" ? "active" : ""}`}
            onClick={() => setTab("all")}
          >
            All ({symbols.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "favorites"}
            className={`tv-watch-tab ${tab === "favorites" ? "active" : ""}`}
            onClick={() => setTab("favorites")}
          >
            <Star size={11} fill={tab === "favorites" ? "#f59e0b" : "none"} color="#f59e0b" />
            Favorites ({favorites.size})
          </button>
        </div>
      )}

      <div className="tv-watchlist-cols">
        <span>Symbol</span>
        <span>Last</span>
        <span>Chg %</span>
      </div>

      <div className="tv-watchlist-rows">
        {rows.length === 0 ? (
          <div className="tv-empty-row">
            {searchQuery
              ? "No matching futures coins"
              : "No favorite coins yet. Tap ☆ to pin coins."}
          </div>
        ) : (
          rows.map((row) => {
            const isStarred = favorites.has(row.symbol);
            return (
              <div
                key={row.symbol}
                role="button"
                tabIndex={0}
                className={`tv-watch-row ${row.symbol === activeSymbol ? "active" : ""}`}
                onClick={() => onSelectSymbol(row.symbol)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectSymbol(row.symbol);
                  }
                }}
              >
                <div className="tv-watch-sym">
                  <button
                    type="button"
                    className={`tv-star-btn ${isStarred ? "starred" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(row.symbol, row.marketType);
                    }}
                    title={isStarred ? "Remove from Favorites" : "Add to Favorites"}
                    aria-label={isStarred ? `Unstar ${row.symbol}` : `Star ${row.symbol}`}
                  >
                    <Star size={12} fill={isStarred ? "#f59e0b" : "none"} />
                  </button>
                  <span className="tv-watch-base">{row.base}</span>
                  <span className="tv-watch-quote">USDT</span>
                </div>
                <span className="tv-watch-price tabular-nums">{formatPrice(row.price)}</span>
                <span
                  className={`tv-watch-chg tabular-nums ${
                    row.chg === null ? "" : row.chg >= 0 ? "pos" : "neg"
                  }`}
                >
                  {row.chg === null ? "—" : `${row.chg >= 0 ? "+" : ""}${row.chg.toFixed(2)}%`}
                </span>
              </div>
            );
          })
        )}
      </div>

      <div className="tv-symbol-details">
        <div className="tv-details-head">
          <div>
            <div className="tv-details-ticker">{activeSymbol}</div>
            <div className="tv-details-sub">
              {SYMBOL_NAMES[activeSymbol] ?? activeSymbol.replace(/USDT$/, "")} / USDT Perp
            </div>
          </div>
          <StatusIndicator status={active?.status ?? "connecting"} />
        </div>

        <div className="tv-details-price-row tabular-nums">
          <span className="tv-details-price">{formatPrice(active?.price ?? activeFutures?.last_price ?? null)}</span>
          <span className={`tv-details-chg ${pct === null ? "" : pct >= 0 ? "pos" : "neg"}`}>
            {pct === null ? "—" : `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`}
          </span>
        </div>

        <div className="tv-details-grid tabular-nums">
          <div className="tv-stat">
            <span className="tv-stat-label">24h High</span>
            <span className="tv-stat-val">{formatPrice(active?.high24h ?? activeFutures?.high_price ?? null)}</span>
          </div>
          <div className="tv-stat">
            <span className="tv-stat-label">24h Low</span>
            <span className="tv-stat-val">{formatPrice(active?.low24h ?? activeFutures?.low_price ?? null)}</span>
          </div>
          <div className="tv-stat">
            <span className="tv-stat-label">24h Vol (USDT)</span>
            <span className="tv-stat-val">{formatVol(active?.quoteVolume24h ?? activeFutures?.quote_volume ?? null)}</span>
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
