import { useEffect, useMemo, useState } from "react";
import Header from "./components/Header";
import MarketCard from "./components/MarketCard";
import PriceChart from "./components/PriceChart";
import { useMarketStreams } from "./hooks/useMarketStreams";
import { getCandles, getHealth } from "./services/marketApi";
import type { CandleBar, ConnectionState } from "./types/market";
import "./App.css";

const SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];

export default function App() {
  const [selectedSymbol, setSelectedSymbol] = useState<string>(SYMBOLS[0]);
  const [candles, setCandles] = useState<CandleBar[]>([]);
  const [chartLoading, setChartLoading] = useState<boolean>(true);
  const [chartError, setChartError] = useState<string | null>(null);
  const [backendHealthy, setBackendHealthy] = useState<boolean | null>(null);

  const { markets, latestTicks } = useMarketStreams(SYMBOLS);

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
    checkHealth();
    const timer = window.setInterval(checkHealth, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    setChartLoading(true);
    setChartError(null);
    getCandles(selectedSymbol, "1m", 240)
      .then((data) => {
        if (active) setCandles(data);
      })
      .catch((err) => {
        if (active) setChartError(err instanceof Error ? err.message : "Failed to load candles");
      })
      .finally(() => {
        if (active) setChartLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedSymbol]);

  const overallStatus: ConnectionState = useMemo(() => {
    const statuses = SYMBOLS.map((s) => markets[s]?.status ?? "connecting");
    if (statuses.every((s) => s === "live")) return "live";
    if (statuses.some((s) => s === "error")) return "error";
    if (statuses.some((s) => s === "stale")) return "stale";
    if (statuses.some((s) => s === "reconnecting")) return "reconnecting";
    return "connecting";
  }, [markets]);

  return (
    <main className="dashboard">
      <Header overallStatus={overallStatus} backendHealthy={backendHealthy} />

      <section className="overview">
        <h2>Market Overview</h2>
        <div className="market-grid">
          {SYMBOLS.map((symbol) => (
            <MarketCard
              key={symbol}
              market={markets[symbol]}
              selected={symbol === selectedSymbol}
              onSelect={setSelectedSymbol}
            />
          ))}
        </div>
      </section>

      <section className="chart-section">
        <PriceChart
          symbol={selectedSymbol}
          candles={candles}
          liveTick={latestTicks[selectedSymbol] ?? null}
          loading={chartLoading}
          error={chartError}
        />
      </section>

      <section className="placeholder">
        <h2>AI Prediction Engine</h2>
        <p>
          LightGBM baseline and calibrated multi-horizon signals will populate here once historical backfill and
          model training are executed. Hypothetical signals are for personal research only.
        </p>
      </section>
    </main>
  );
}
