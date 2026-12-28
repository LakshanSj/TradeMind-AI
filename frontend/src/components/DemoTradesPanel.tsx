import { useMemo, useState } from "react";
import { Download, Trash2, TrendingDown, TrendingUp, X } from "lucide-react";
import {
  formatDemoPct,
  formatDemoUsd,
  summarizeDemoTrades,
  type DemoTradeRow,
  type DemoTradeStatus,
  type DemoTradeSummary,
} from "../utils/demoTrades";

interface Props {
  trades: DemoTradeRow[];
  summary: DemoTradeSummary;
  activeSymbol: string;
  symbols: readonly string[];
  stakeUsd: number;
  onStakeChange: (stake: number) => void;
  onSelectTrade: (trade: DemoTradeRow) => void;
  onDeleteTrade: (trade: DemoTradeRow) => void;
  onCloseDrawer: () => void;
}

function fmtPrice(val: number): string {
  if (Math.abs(val) >= 1000) {
    return val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (Math.abs(val) >= 1) {
    return val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }
  return val.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

function fmtShortCoin(sym: string): string {
  return sym.endsWith("USDT") ? sym.slice(0, -4) : sym;
}

function statusLabel(status: DemoTradeStatus): string {
  if (status === "win") return "TP Hit";
  if (status === "loss") return "SL Hit";
  return "Open";
}

function exportCsv(trades: DemoTradeRow[]): void {
  const header = [
    "Coin",
    "Side",
    "Status",
    "Entry Time (UTC)",
    "Stake (USD)",
    "Entry",
    "Stop Loss",
    "Take Profit",
    "Exit / Live",
    "R:R",
    "PnL (%)",
    "PnL (USD)",
  ];
  const rows = trades.map((t) => [
    t.symbol,
    t.side,
    statusLabel(t.status),
    new Date(t.entryTime * 1000).toISOString(),
    t.stakeUsd.toFixed(2),
    t.entryPrice,
    t.stopPrice,
    t.targetPrice,
    t.exitPrice,
    t.rr.toFixed(2),
    t.pnlPct.toFixed(4),
    t.pnlUsd.toFixed(6),
  ]);
  const csv = [header, ...rows]
    .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "trademind-demo-trades.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function DemoTradesPanel({
  trades,
  summary: _allSummary,
  activeSymbol,
  symbols,
  stakeUsd,
  onStakeChange,
  onSelectTrade,
  onDeleteTrade,
  onCloseDrawer,
}: Props) {
  const [coinFilter, setCoinFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | DemoTradeStatus>("ALL");

  const countsByCoin = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of symbols) map[s] = 0;
    for (const t of trades) {
      map[t.symbol] = (map[t.symbol] ?? 0) + 1;
    }
    return map;
  }, [symbols, trades]);

  const filteredTrades = useMemo(() => {
    return trades.filter((t) => {
      if (coinFilter !== "ALL" && t.symbol !== coinFilter) return false;
      if (statusFilter !== "ALL" && t.status !== statusFilter) return false;
      return true;
    });
  }, [trades, coinFilter, statusFilter]);

  const viewSummary = useMemo(
    () => summarizeDemoTrades(filteredTrades, stakeUsd),
    [filteredTrades, stakeUsd]
  );

  const pfLabel =
    viewSummary.profitFactor === null
      ? "—"
      : Number.isFinite(viewSummary.profitFactor)
        ? viewSummary.profitFactor.toFixed(2)
        : "∞";

  return (
    <div className="dt-panel">
      <div className="dt-header">
        <div className="dt-header-left">
          <span className="dt-title">Demo Trades Journal</span>
          <label className="dt-stake-control" title="Simulated trade size per position">
            <span>$</span>
            <input
              type="number"
              min={0.1}
              step={1}
              value={stakeUsd}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (Number.isFinite(parsed) && parsed > 0) {
                  onStakeChange(parsed);
                }
              }}
            />
            <span>/ trade</span>
          </label>
        </div>

        <div className="dt-filters">
          <div className="dt-filter-group" role="group" aria-label="Filter by coin">
            <button
              type="button"
              className={`dt-filter-pill ${coinFilter === "ALL" ? "active" : ""}`}
              onClick={() => setCoinFilter("ALL")}
            >
              All ({trades.length})
            </button>
            {symbols.map((sym) => {
              const count = countsByCoin[sym] ?? 0;
              if (count === 0 && sym !== coinFilter) return null;
              return (
                <button
                  key={sym}
                  type="button"
                  className={`dt-filter-pill ${coinFilter === sym ? "active" : ""}`}
                  onClick={() => setCoinFilter(sym)}
                >
                  {fmtShortCoin(sym)} ({count})
                </button>
              );
            })}
          </div>

          <span className="dt-filter-sep" />

          <div className="dt-filter-group" role="group" aria-label="Filter by status">
            {(["ALL", "win", "loss", "open"] as const).map((st) => (
              <button
                key={st}
                type="button"
                className={`dt-filter-pill ${statusFilter === st ? "active" : ""}`}
                onClick={() => setStatusFilter(st)}
              >
                {st === "ALL" ? "All" : st === "win" ? "Win" : st === "loss" ? "Loss" : "Open"}
              </button>
            ))}
          </div>
        </div>

        <div className="dt-header-right">
          <button
            type="button"
            className="dt-action-btn"
            onClick={() => exportCsv(filteredTrades)}
            disabled={filteredTrades.length === 0}
            title="Export filtered demo trades to CSV"
          >
            <Download size={12} />
            <span>CSV</span>
          </button>
          <button
            type="button"
            className="dt-icon-btn"
            onClick={onCloseDrawer}
            title="Close Demo Trades panel"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="dt-kpi-strip">
        <div className="dt-kpi-card">
          <span className="dt-kpi-label">Final Net PnL</span>
          <span
            className={`dt-kpi-value tabular-nums ${
              viewSummary.netPnlUsd > 0 ? "dt-pos" : viewSummary.netPnlUsd < 0 ? "dt-neg" : ""
            }`}
          >
            {formatDemoUsd(viewSummary.netPnlUsd)}
          </span>
          <span className="dt-kpi-sub tabular-nums">
            {formatDemoPct(viewSummary.netPnlPct)} on ${(viewSummary.totalTrades * stakeUsd).toFixed(2)}
          </span>
        </div>

        <div className="dt-kpi-card">
          <span className="dt-kpi-label">Trades</span>
          <span className="dt-kpi-value tabular-nums">{viewSummary.totalTrades}</span>
          <span className="dt-kpi-sub tabular-nums">
            {viewSummary.wins}W · {viewSummary.losses}L · {viewSummary.openTrades} Open
          </span>
        </div>

        <div className="dt-kpi-card">
          <span className="dt-kpi-label">Win Rate</span>
          <span className="dt-kpi-value tabular-nums">
            {viewSummary.winRatePct === null ? "—" : `${viewSummary.winRatePct.toFixed(1)}%`}
          </span>
          <span className="dt-kpi-sub tabular-nums">
            {viewSummary.closedTrades} closed trade(s)
          </span>
        </div>

        <div className="dt-kpi-card">
          <span className="dt-kpi-label">Gross Profit / Loss</span>
          <span className="dt-kpi-value tabular-nums dt-kpi-split">
            <span className="dt-pos">{formatDemoUsd(viewSummary.grossProfitUsd)}</span>
            <span className="dt-muted"> / </span>
            <span className="dt-neg">{formatDemoUsd(viewSummary.grossLossUsd)}</span>
          </span>
          <span className="dt-kpi-sub tabular-nums">Profit Factor: {pfLabel}</span>
        </div>

        <div className="dt-kpi-card">
          <span className="dt-kpi-label">Avg Win / Loss</span>
          <span className="dt-kpi-value tabular-nums dt-kpi-split">
            <span className="dt-pos">
              {viewSummary.avgWinPct === null ? "—" : formatDemoPct(viewSummary.avgWinPct)}
            </span>
            <span className="dt-muted"> / </span>
            <span className="dt-neg">
              {viewSummary.avgLossPct === null ? "—" : formatDemoPct(viewSummary.avgLossPct)}
            </span>
          </span>
          <span className="dt-kpi-sub tabular-nums">
            Avg R:R {viewSummary.totalTrades > 0 ? `1:${viewSummary.avgRR.toFixed(2)}` : "—"}
          </span>
        </div>

        <div className="dt-kpi-card">
          <span className="dt-kpi-label">Best / Worst</span>
          <span className="dt-kpi-value tabular-nums dt-kpi-split">
            {viewSummary.bestTrade ? (
              <span className="dt-pos">
                {fmtShortCoin(viewSummary.bestTrade.symbol)}{" "}
                {formatDemoPct(viewSummary.bestTrade.pnlPct)}
              </span>
            ) : (
              <span>—</span>
            )}
          </span>
          <span className="dt-kpi-sub tabular-nums">
            {viewSummary.worstTrade ? (
              <>
                Worst:{" "}
                <span className="dt-neg">
                  {fmtShortCoin(viewSummary.worstTrade.symbol)}{" "}
                  {formatDemoPct(viewSummary.worstTrade.pnlPct)}
                </span>
              </>
            ) : (
              "No trades yet"
            )}
          </span>
        </div>
      </div>

      <div className="dt-table-wrap">
        {filteredTrades.length === 0 ? (
          <div className="dt-empty">
            {trades.length === 0 ? (
              <>
                <strong>No demo trades recorded yet.</strong>
                <span>
                  Select the <b>Long Position</b> or <b>Short Position</b> tool from the left
                  drawing bar to place a position on any coin — each one is tracked automatically as
                  a <b>${stakeUsd}</b> demo trade.
                </span>
              </>
            ) : (
              <span>No trades match the selected coin/status filter.</span>
            )}
          </div>
        ) : (
          <table className="dt-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Coin</th>
                <th>Side</th>
                <th>Status</th>
                <th className="num">Entry</th>
                <th className="num">Stop Loss</th>
                <th className="num">Take Profit</th>
                <th className="num">Exit / Live</th>
                <th className="num">R:R</th>
                <th className="num">PnL (%)</th>
                <th className="num">PnL ($)</th>
                <th className="act">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredTrades.map((t, idx) => {
                const pnlClass = t.pnlUsd > 0 ? "dt-pos" : t.pnlUsd < 0 ? "dt-neg" : "";
                const isActiveCoin = t.symbol === activeSymbol;
                return (
                  <tr
                    key={`${t.symbol}-${t.id}`}
                    className={isActiveCoin ? "dt-row-active-coin" : undefined}
                    onClick={() => onSelectTrade(t)}
                    title="Click to jump to this position on the chart"
                  >
                    <td className="tabular-nums dt-muted">{filteredTrades.length - idx}</td>
                    <td>
                      <span className="dt-coin-cell">{fmtShortCoin(t.symbol)}</span>
                    </td>
                    <td>
                      <span className={`dt-side-badge ${t.side === "LONG" ? "dt-badge-long" : "dt-badge-short"}`}>
                        {t.side === "LONG" ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                        {t.side}
                      </span>
                    </td>
                    <td>
                      <span className={`dt-status-badge dt-status-${t.status}`}>
                        {statusLabel(t.status)}
                      </span>
                    </td>
                    <td className="num tabular-nums">{fmtPrice(t.entryPrice)}</td>
                    <td className="num tabular-nums dt-neg">{fmtPrice(t.stopPrice)}</td>
                    <td className="num tabular-nums dt-pos">{fmtPrice(t.targetPrice)}</td>
                    <td className="num tabular-nums">{fmtPrice(t.exitPrice)}</td>
                    <td className="num tabular-nums">1:{t.rr.toFixed(2)}</td>
                    <td className={`num tabular-nums dt-bold ${pnlClass}`}>
                      {formatDemoPct(t.pnlPct)}
                    </td>
                    <td className={`num tabular-nums dt-bold ${pnlClass}`}>
                      {formatDemoUsd(t.pnlUsd)}
                    </td>
                    <td className="act">
                      <button
                        type="button"
                        className="dt-del-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteTrade(t);
                        }}
                        title="Remove this position drawing & demo trade"
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
