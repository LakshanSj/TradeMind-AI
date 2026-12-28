import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { SYMBOL_NAMES, type SymbolMarketState } from "../types/market";

interface Props {
  open: boolean;
  symbols: readonly string[];
  activeSymbol: string;
  markets: Record<string, SymbolMarketState>;
  onSelect: (symbol: string) => void;
  onClose: () => void;
}

function formatPrice(price: number | null): string {
  if (price === null) return "—";
  if (price >= 1000) return price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return price.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

export default function SymbolSearchModal({
  open,
  symbols,
  activeSymbol,
  markets,
  onSelect,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return symbols;
    return symbols.filter((s) => {
      const name = (SYMBOL_NAMES[s] ?? "").toLowerCase();
      return s.toLowerCase().includes(q) || name.includes(q);
    });
  }, [query, symbols]);

  if (!open) return null;

  return (
    <div className="tv-modal-backdrop" onClick={onClose}>
      <div className="tv-modal tv-symbol-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tv-modal-header">
          <h3>Symbol Search</h3>
          <button type="button" className="tv-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="tv-search-box">
          <Search size={16} className="tv-muted-icon" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search coin (BTC, ETH, ENA, BNB, XRP)..."
          />
        </div>

        <div className="tv-symbol-list">
          {filtered.length === 0 ? (
            <div className="tv-empty-row">No matching symbols</div>
          ) : (
            filtered.map((sym) => {
              const m = markets[sym];
              const pct = m?.change24hPct ?? null;
              return (
                <button
                  key={sym}
                  type="button"
                  className={`tv-symbol-row ${sym === activeSymbol ? "active" : ""}`}
                  onClick={() => {
                    onSelect(sym);
                    onClose();
                  }}
                >
                  <div className="tv-symbol-row-left">
                    <span className="tv-coin-badge">{sym.replace("USDT", "")}</span>
                    <div>
                      <div className="tv-symbol-row-ticker">{sym}</div>
                      <div className="tv-symbol-row-name">{SYMBOL_NAMES[sym] ?? "Binance Spot"} · BINANCE</div>
                    </div>
                  </div>
                  <div className="tv-symbol-row-right tabular-nums">
                    <div className="tv-symbol-row-price">{formatPrice(m?.price ?? null)}</div>
                    <div
                      className={`tv-symbol-row-chg ${
                        pct === null ? "" : pct >= 0 ? "pos" : "neg"
                      }`}
                    >
                      {pct === null ? "—" : `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
