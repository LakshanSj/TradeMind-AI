import { useEffect, useRef } from "react";
import {
  ColorType,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { CandleBar, LiveKlineEvent } from "../types/market";

interface Props {
  symbol: string;
  candles: CandleBar[];
  liveTick: LiveKlineEvent | null;
  loading: boolean;
  error: string | null;
}

function toChartCandle(bar: CandleBar): CandlestickData<UTCTimestamp> {
  return {
    time: Math.floor(new Date(bar.open_time).getTime() / 1000) as UTCTimestamp,
    open: Number(bar.open),
    high: Number(bar.high),
    low: Number(bar.low),
    close: Number(bar.close),
  };
}

export default function PriceChart({ symbol, candles, liveTick, loading, error }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: "#0f172a" },
        textColor: "#94a3b8",
      },
      grid: {
        vertLines: { color: "#1e293b" },
        horzLines: { color: "#1e293b" },
      },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: "#334155",
      },
      rightPriceScale: {
        borderColor: "#334155",
      },
      width: el.clientWidth,
      height: 380,
    });

    const series = chart.addCandlestickSeries({
      upColor: "#22c55e",
      downColor: "#ef4444",
      borderVisible: false,
      wickUpColor: "#22c55e",
      wickDownColor: "#ef4444",
    });

    chartRef.current = chart;
    seriesRef.current = series;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        chart.applyOptions({ width: entry.contentRect.width });
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!seriesRef.current) return;
    if (candles.length === 0) {
      seriesRef.current.setData([]);
      return;
    }
    seriesRef.current.setData(candles.map(toChartCandle));
    chartRef.current?.timeScale().fitContent();
  }, [candles, symbol]);

  useEffect(() => {
    if (!seriesRef.current || !liveTick || liveTick.symbol !== symbol) return;
    seriesRef.current.update({
      time: Math.floor(liveTick.open_time / 1000) as UTCTimestamp,
      open: liveTick.open,
      high: liveTick.high,
      low: liveTick.low,
      close: liveTick.close,
    });
  }, [liveTick, symbol]);

  return (
    <div className="chart-panel">
      <div className="chart-header">
        <h2>{symbol} Candlestick Chart (1m)</h2>
        {loading && <span className="chart-badge">Loading history...</span>}
        {error && <span className="chart-badge chart-badge-error">{error}</span>}
        {!loading && !error && candles.length === 0 && (
          <span className="chart-badge">No closed historical candles yet</span>
        )}
      </div>
      <div ref={containerRef} className="chart-container" />
    </div>
  );
}
