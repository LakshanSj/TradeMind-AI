import type { SymbolMarketState } from "../types/market";
import StatusIndicator from "./StatusIndicator";

interface Props {
  market: SymbolMarketState;
  selected: boolean;
  onSelect: (symbol: string) => void;
}

export default function MarketCard({ market, selected, onSelect }: Props) {
  const formattedPrice =
    market.price !== null
      ? `$${market.price.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 4,
        })}`
      : "—";

  const deltaPct =
    market.price !== null && market.openPrice !== null && market.openPrice > 0
      ? ((market.price - market.openPrice) / market.openPrice) * 100
      : null;

  const updatedLabel =
    market.lastUpdatedMs !== null
      ? new Date(market.lastUpdatedMs).toLocaleTimeString()
      : "Awaiting tick";

  return (
    <button
      type="button"
      onClick={() => onSelect(market.symbol)}
      className={`market-card ${selected ? "market-card-selected" : ""}`}
    >
      <div className="market-card-top">
        <span className="market-symbol">{market.symbol}</span>
        <StatusIndicator status={market.status} />
      </div>
      <div className="market-price tabular-nums">{formattedPrice}</div>
      <div className="market-card-footer">
        <span className={deltaPct !== null && deltaPct >= 0 ? "delta-pos" : "delta-neg"}>
          {deltaPct !== null ? `${deltaPct >= 0 ? "+" : ""}${deltaPct.toFixed(3)}% (1m)` : "No bar delta"}
        </span>
        <span className="market-time tabular-nums">{updatedLabel}</span>
      </div>
      {market.error && <p className="market-error">{market.error}</p>}
    </button>
  );
}
