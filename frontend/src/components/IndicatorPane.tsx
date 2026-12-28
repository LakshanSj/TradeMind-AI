import { useEffect, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineWidth,
  type LogicalRange,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { Code2, Eye, EyeOff, Settings, X } from "lucide-react";
import type { ActiveChartIndicator, PinePlotOutput } from "../types/pine";

interface Props {
  indicator: ActiveChartIndicator;
  syncLogicalRange: LogicalRange | null;
  onLogicalRangeChange: (range: LogicalRange | null, sourceId: string) => void;
  onToggleVisibility: (instanceId: string) => void;
  onOpenSettings: (indicator: ActiveChartIndicator) => void;
  onEditCode: (indicator: ActiveChartIndicator) => void;
  onRemove: (instanceId: string) => void;
}

function dedupeAndSortPoints<T extends { time: UTCTimestamp }>(points: T[]): T[] {
  const map = new Map<number, T>();
  for (const p of points) {
    map.set(p.time as number, p);
  }
  return Array.from(map.values()).sort((a, b) => (a.time as number) - (b.time as number));
}

function toLineWidth(w: number): LineWidth {
  if (w <= 1) return 1;
  if (w === 2) return 2;
  if (w === 3) return 3;
  return 4;
}

function buildPlotSeries(
  chart: IChartApi,
  plot: PinePlotOutput
): ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | ISeriesApi<"Area"> {
  if (plot.style === "histogram" || plot.style === "columns") {
    const hist = chart.addHistogramSeries({
      color: plot.color,
      priceFormat: { type: "price", precision: 4, minMove: 0.0001 },
      lastValueVisible: true,
      priceLineVisible: false,
    });
    const data = dedupeAndSortPoints(
      plot.points
        .filter((p) => p.value !== null && Number.isFinite(p.value))
        .map((p) => ({
          time: p.time as UTCTimestamp,
          value: p.value as number,
          color: p.color ?? plot.color,
        }))
    );
    hist.setData(data);
    return hist;
  }

  if (plot.style === "area") {
    const area = chart.addAreaSeries({
      lineColor: plot.color,
      topColor: plot.color.startsWith("rgba") ? plot.color : `${plot.color}33`,
      bottomColor: "rgba(0,0,0,0)",
      lineWidth: toLineWidth(plot.linewidth),
      priceLineVisible: false,
    });
    const data = dedupeAndSortPoints(
      plot.points
        .filter((p) => p.value !== null && Number.isFinite(p.value))
        .map((p) => ({
          time: p.time as UTCTimestamp,
          value: p.value as number,
        }))
    );
    area.setData(data);
    return area;
  }

  const line = chart.addLineSeries({
    color: plot.color,
    lineWidth: toLineWidth(plot.linewidth),
    lineVisible: plot.style !== "circles" && plot.style !== "cross",
    pointMarkersVisible: plot.style === "circles" || plot.style === "cross",
    pointMarkersRadius: 3,
    lineType: plot.style === "stepline" ? 1 : 0,
    priceLineVisible: false,
    lastValueVisible: true,
  });

  const data = dedupeAndSortPoints(
    plot.points.map((p) =>
      p.value !== null && Number.isFinite(p.value)
        ? { time: p.time as UTCTimestamp, value: p.value, color: p.color }
        : { time: p.time as UTCTimestamp }
    )
  );
  // Cast required because whitespace points omit `value`
  line.setData(data as never);
  return line;
}

export default function IndicatorPane({
  indicator,
  syncLogicalRange,
  onLogicalRangeChange,
  onToggleVisibility,
  onOpenSettings,
  onEditCode,
  onRemove,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<Array<ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | ISeriesApi<"Area">>>([]);
  const priceLinesRef = useRef<Array<{ series: ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | ISeriesApi<"Area">; line: IPriceLine }>>([]);
  const isSyncingRef = useRef(false);
  const onLogicalRangeChangeRef = useRef(onLogicalRangeChange);
  onLogicalRangeChangeRef.current = onLogicalRangeChange;
  const [hoverValues, setHoverValues] = useState<Array<{ title: string; color: string; value: number | null }>>([]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: "#131722" },
        textColor: "#d1d4dc",
      },
      grid: {
        vertLines: { color: "#1e222d" },
        horzLines: { color: "#1e222d" },
      },
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: {
        borderColor: "#2a2e39",
        timeVisible: true,
        secondsVisible: false,
      },
      rightPriceScale: {
        borderColor: "#2a2e39",
        minimumWidth: 74,
      },
      width: el.clientWidth,
      height: 155,
    });

    chartRef.current = chart;

    const rangeHandler = (range: LogicalRange | null) => {
      if (isSyncingRef.current) return;
      onLogicalRangeChangeRef.current(range, indicator.instanceId);
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(rangeHandler);

    let lastWidth = Math.floor(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.floor(entry.contentRect.width);
        if (nextW <= 0 || nextW === lastWidth) continue;
        lastWidth = nextW;
        chart.applyOptions({ width: nextW });
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(rangeHandler);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = [];
      priceLinesRef.current = [];
    };
  }, [indicator.instanceId]);

  // Rebuild series whenever indicator result or visibility changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    for (const pl of priceLinesRef.current) {
      try {
        pl.series.removePriceLine(pl.line);
      } catch {
        // Ignore removed series
      }
    }
    priceLinesRef.current = [];

    for (const s of seriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // Ignore
      }
    }
    seriesRef.current = [];

    const res = indicator.result;
    if (!res || !indicator.visible) {
      setHoverValues([]);
      return;
    }

    const created: Array<ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | ISeriesApi<"Area">> = [];
    for (const plot of res.plots) {
      created.push(buildPlotSeries(chart, plot));
    }

    if (created.length > 0 && res.hlines.length > 0) {
      for (const hl of res.hlines) {
        const line = created[0].createPriceLine({
          price: hl.price,
          color: hl.color,
          lineWidth: toLineWidth(hl.linewidth),
          lineStyle:
            hl.linestyle === "solid"
              ? LineStyle.Solid
              : hl.linestyle === "dotted"
                ? LineStyle.Dotted
                : LineStyle.Dashed,
          axisLabelVisible: true,
          title: hl.title,
        });
        priceLinesRef.current.push({ series: created[0], line });
      }
    }

    if (created.length > 0 && res.markers.length > 0) {
      const markers: SeriesMarker<Time>[] = res.markers
        .slice()
        .sort((a, b) => a.time - b.time)
        .map((m) => ({
          time: m.time as UTCTimestamp,
          position: m.position,
          shape: m.shape,
          color: m.color,
          text: m.text,
          size: m.size === "tiny" ? 0.5 : m.size === "large" ? 2 : m.size === "normal" ? 1.5 : 1,
        }));
      created[0].setMarkers(markers);
    }

    seriesRef.current = created;

    const latest = res.plots.map((p) => {
      const last = p.points.length > 0 ? p.points[p.points.length - 1] : null;
      return { title: p.title, color: p.color, value: last?.value ?? null };
    });
    setHoverValues(latest);

    const crosshairHandler = (param: { seriesData: Map<unknown, unknown> }) => {
      if (!param.seriesData || param.seriesData.size === 0) {
        setHoverValues(latest);
        return;
      }
      const vals = res.plots.map((p, idx) => {
        const s = created[idx];
        const pt = param.seriesData.get(s) as { value?: number } | undefined;
        return {
          title: p.title,
          color: p.color,
          value: pt && typeof pt.value === "number" ? pt.value : null,
        };
      });
      setHoverValues(vals);
    };

    chart.subscribeCrosshairMove(crosshairHandler);
    return () => {
      chart.unsubscribeCrosshairMove(crosshairHandler);
    };
  }, [indicator.result, indicator.visible]);

  // Apply external synchronized logical range from main chart
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !syncLogicalRange) return;
    isSyncingRef.current = true;
    try {
      chart.timeScale().setVisibleLogicalRange(syncLogicalRange);
    } catch {
      // Ignore transient range mismatch before series loaded
    } finally {
      isSyncingRef.current = false;
    }
  }, [syncLogicalRange]);

  return (
    <div className="tv-ind-pane">
      <div className="tv-pane-legend">
        <span className="tv-pane-title">{indicator.name}</span>
        <div className="tv-legend-values tabular-nums">
          {hoverValues.map((v, idx) => (
            <span key={`${v.title}-${idx}`} style={{ color: v.color }}>
              {v.value !== null ? v.value.toFixed(2) : "—"}
            </span>
          ))}
        </div>
        <div className="tv-legend-actions">
          <button
            type="button"
            className="tv-tiny-btn"
            onClick={() => onToggleVisibility(indicator.instanceId)}
            title={indicator.visible ? "Hide" : "Show"}
          >
            {indicator.visible ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
          <button
            type="button"
            className="tv-tiny-btn"
            onClick={() => onOpenSettings(indicator)}
            title="Settings"
          >
            <Settings size={13} />
          </button>
          <button
            type="button"
            className="tv-tiny-btn"
            onClick={() => onEditCode(indicator)}
            title="Source code in Pine Terminal"
          >
            <Code2 size={13} />
          </button>
          <button
            type="button"
            className="tv-tiny-btn tv-danger-hover"
            onClick={() => onRemove(indicator.instanceId)}
            title="Remove indicator"
          >
            <X size={13} />
          </button>
        </div>
      </div>
      <div ref={containerRef} className="tv-pane-canvas" />
    </div>
  );
}
