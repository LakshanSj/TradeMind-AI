import { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Search, Star, X } from "lucide-react";
import { SYMBOL_NAMES, type FuturesCoin, type SymbolMarketState } from "../types/market";

interface Props {
  open: boolean;
  symbols: readonly string[];
  futuresCoins: FuturesCoin[];
  catalogLoading: boolean;
  activeSymbol: string;
  markets: Record<string, SymbolMarketState>;
  favorites: Set<string>;
  onToggleFavorite: (symbol: string, marketType?: "futures" | "spot") => void;
  onRefreshCatalog: () => void;
  onSelect: (symbol: string) => void;
  onClose: () => void;
}

function formatPrice(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return "—";
  if (price >= 1000) return price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  if (price >= 0.01) return price.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 5 });
  return price.toLocaleString("en-US", { minimumFractionDigits: 5, maximumFractionDigits: 7 });
}

function formatVol(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) return "";
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(1)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(0)}K`;
  return `$${val.toFixed(0)}`;
}

export default function SymbolSearchModal({
  open,
  symbols,
  futuresCoins,
  catalogLoading,
  activeSymbol,
  markets,
  favorites,
  onToggleFavorite,
  onRefreshCatalog,
  onSelect,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | "favorites">("all");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setTab("all");
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const combinedCatalog = useMemo<FuturesCoin[]>(() => {
    const map = new Map<string, FuturesCoin>();
    for (const c of futuresCoins) {
      map.set(c.symbol.toUpperCase(), c);
    }
    for (const sym of [...favorites, ...symbols]) {
      const upper = sym.toUpperCase();
      if (!map.has(upper)) {
        const m = markets[upper];
        map.set(upper, {
          symbol: upper,
          base_asset: upper.replace(/USDT$/, ""),
          quote_asset: "USDT",
          market_type: "futures",
          contract_type: "PERPETUAL",
          last_price: m?.price ?? null,
          price_change: m?.change24hAbs ?? null,
          price_change_percent: m?.change24hPct ?? null,
          high_price: m?.high24h ?? null,
          low_price: m?.low24h ?? null,
          volume: m?.volume24h ?? null,
          quote_volume: m?.quoteVolume24h ?? null,
        });
      }
    }
    return Array.from(map.values());
  }, [futuresCoins, favorites, symbols, markets]);

  const filtered = useMemo(() => {
    const source =
      tab === "favorites"
        ? combinedCatalog.filter((c) => favorites.has(c.symbol))
        : combinedCatalog;
    const q = query.trim().toLowerCase();
    if (!q) {
      // Float favorites to the top when not filtering by text
      return [...source]
        .sort((a, b) => {
          const fa = favorites.has(a.symbol) ? 1 : 0;
          const fb = favorites.has(b.symbol) ? 1 : 0;
          if (fa !== fb) return fb - fa;
          return (b.quote_volume ?? 0) - (a.quote_volume ?? 0);
        })
        .slice(0, 150);
    }

    const prefix: FuturesCoin[] = [];
    const other: FuturesCoin[] = [];
    for (const c of source) {
      const symL = c.symbol.toLowerCase();
      const baseL = c.base_asset.toLowerCase();
      const nameL = (SYMBOL_NAMES[c.symbol] ?? "").toLowerCase();
      if (symL.startsWith(q) || baseL.startsWith(q) || nameL.startsWith(q)) {
        prefix.push(c);
      } else if (symL.includes(q) || baseL.includes(q) || nameL.includes(q)) {
        other.push(c);
      }
    }
    return [...prefix, ...other].slice(0, 150);
  }, [combinedCatalog, favorites, query, tab]);

  if (!open) return null;

  return (
    <div className="tv-modal-backdrop" onClick={onClose}>
      <div className="tv-modal tv-symbol-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tv-modal-header">
          <h3>Symbol Search — Binance Futures</h3>
          <div className="tv-symbol-header-actions">
            <button
              type="button"
              className="tv-icon-btn"
              onClick={onRefreshCatalog}
              disabled={catalogLoading}
              title="Refresh Futures list"
              aria-label="Refresh Futures list"
            >
              <RefreshCw size={15} className={catalogLoading ? "tv-spin" : undefined} />
            </button>
            <button type="button" className="tv-icon-btn" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="tv-search-box">
          <Search size={16} className="tv-muted-icon" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Futures coins (BTC, SOL, DOGE, SUI, 1000PEPE)..."
          />
          {query && (
            <button
              type="button"
              className="tv-tiny-btn"
              onClick={() => setQuery("")}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="tv-symbol-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={`tv-symbol-tab ${tab === "all" ? "active" : ""}`}
            onClick={() => setTab("all")}
          >
            All Futures ({combinedCatalog.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "favorites"}
            className={`tv-symbol-tab ${tab === "favorites" ? "active" : ""}`}
            onClick={() => setTab("favorites")}
          >
            <Star size={12} fill={tab === "favorites" ? "#f59e0b" : "none"} color="#f59e0b" />
            Favorites ({favorites.size})
          </button>
        </div>

        <div className="tv-symbol-list">
          {catalogLoading && combinedCatalog.length <= symbols.length ? (
            <div className="tv-empty-row">Loading Binance USD-M Futures coins...</div>
          ) : filtered.length === 0 ? (
            <div className="tv-empty-row">
              {tab === "favorites"
                ? "No starred favorite coins yet. Tap ☆ next to any coin to pin it."
                : "No matching futures symbols"}
            </div>
          ) : (
            filtered.map((coin) => {
              const sym = coin.symbol;
              const live = markets[sym];
              const price = live?.price ?? coin.last_price;
              const pct = live?.change24hPct ?? coin.price_change_percent;
              const vol = live?.quoteVolume24h ?? coin.quote_volume;
              const isStarred = favorites.has(sym);
              return (
                <div
                  key={sym}
                  role="button"
                  tabIndex={0}
                  className={`tv-symbol-row ${sym === activeSymbol ? "active" : ""}`}
                  onClick={() => {
                    onSelect(sym);
                    onClose();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelect(sym);
                      onClose();
                    }
                  }}
                >
                  <div className="tv-symbol-row-left">
                    <button
                      type="button"
                      className={`tv-star-btn ${isStarred ? "starred" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(sym, coin.market_type);
                      }}
                      title={isStarred ? "Remove from Favorites" : "Add to Favorites"}
                      aria-label={isStarred ? `Unstar ${sym}` : `Star ${sym}`}
                    >
                      <Star size={14} fill={isStarred ? "#f59e0b" : "none"} />
                    </button>
                    <span className="tv-coin-badge">{coin.base_asset.slice(0, 6)}</span>
                    <div>
                      <div className="tv-symbol-row-ticker">
                        {sym}
                        <span className={`tv-perp-badge ${coin.market_type === "spot" ? "spot" : ""}`}>
                          {coin.market_type === "spot" ? "SPOT" : "PERP"}
                        </span>
                      </div>
                      <div className="tv-symbol-row-name">
                        {SYMBOL_NAMES[sym] ?? coin.base_asset} · BINANCE{" "}
                        {coin.market_type === "spot" ? "SPOT" : "FUTURES"}
                        {vol ? ` · Vol ${formatVol(vol)}` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="tv-symbol-row-right tabular-nums">
                    <div className="tv-symbol-row-price">{formatPrice(price)}</div>
                    <div
                      className={`tv-symbol-row-chg ${
                        pct === null || pct === undefined ? "" : pct >= 0 ? "pos" : "neg"
                      }`}
                    >
                      {pct === null || pct === undefined ? "—" : `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
