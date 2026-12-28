import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  PriceScaleMode,
  createChart,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineWidth,
  type Logical,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { Code2, Eye, EyeOff, RefreshCw, Settings, X } from "lucide-react";
import {
  INTERVAL_LABELS,
  INTERVAL_SECONDS,
  type CandleBar,
  type CandleInterval,
  type ChartStyle,
  type DrawingTool,
  type LiveKlineEvent,
} from "../types/market";
import type {
  ActiveChartIndicator,
  PineBoxOutput,
  PineLabelOutput,
  PineLineOutput,
  PinePlotOutput,
  PineTableOutput,
} from "../types/pine";
import IndicatorPane from "./IndicatorPane";

interface DrawingPoint {
  time: UTCTimestamp;
  price: number;
}

interface MeasureResult {
  deltaPrice: number;
  deltaPct: number;
  bars: number;
  seconds: number;
}

interface HoverOhlc {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface Props {
  symbol: string;
  interval: CandleInterval;
  chartStyle: ChartStyle;
  activeTool: DrawingTool;
  showVolume: boolean;
  logScale: boolean;
  candles: CandleBar[];
  liveTick: LiveKlineEvent | null;
  loading: boolean;
  loadingOlder: boolean;
  error: string | null;
  activeIndicators: ActiveChartIndicator[];
  fitSignal: number;
  clearDrawingsSignal: number;
  onDrawingCountChange: (count: number) => void;
  onToolComplete: () => void;
  onLoadOlder: () => void;
  onRetryLoad: () => void;
  onToggleIndicatorVisibility: (instanceId: string) => void;
  onOpenIndicatorSettings: (indicator: ActiveChartIndicator) => void;
  onEditIndicatorCode: (indicator: ActiveChartIndicator) => void;
  onRemoveIndicator: (instanceId: string) => void;
}

function dedupeAndSort<T extends { time: UTCTimestamp }>(points: T[]): T[] {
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

function formatPrice(val: number): string {
  if (Math.abs(val) >= 1000) return val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (Math.abs(val) >= 1) return val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return val.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

function formatTimeSpan(seconds: number): string {
  const abs = Math.abs(seconds);
  if (abs < 3600) return `${Math.round(abs / 60)}m`;
  if (abs < 86400) return `${(abs / 3600).toFixed(1)}h`;
  return `${(abs / 86400).toFixed(1)}d`;
}

function createOverlayPlotSeries(
  chart: IChartApi,
  plot: PinePlotOutput
): ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | ISeriesApi<"Area"> {
  if (plot.style === "histogram" || plot.style === "columns") {
    const hist = chart.addHistogramSeries({
      color: plot.color,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const data = dedupeAndSort(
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
      lastValueVisible: false,
    });
    const data = dedupeAndSort(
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
    crosshairMarkerVisible: true,
  });

  const data = dedupeAndSort(
    plot.points.map((p) =>
      p.value !== null && Number.isFinite(p.value)
        ? { time: p.time as UTCTimestamp, value: p.value, color: p.color }
        : { time: p.time as UTCTimestamp }
    )
  );
  line.setData(data as never);
  return line;
}

export default function ChartWorkspace({
  symbol,
  interval,
  chartStyle,
  activeTool,
  showVolume,
  logScale,
  candles,
  liveTick,
  loading,
  loadingOlder,
  error,
  activeIndicators,
  fitSignal,
  clearDrawingsSignal,
  onDrawingCountChange,
  onToolComplete,
  onLoadOlder,
  onRetryLoad,
  onToggleIndicatorVisibility,
  onOpenIndicatorSettings,
  onEditIndicatorCode,
  onRemoveIndicator,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<
    ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | ISeriesApi<"Area"> | null
  >(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const overlaySeriesRef = useRef<
    Array<ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | ISeriesApi<"Area">>
  >([]);
  const overlaySeriesMapRef = useRef<Map<string, ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | ISeriesApi<"Area">>>(
    new Map()
  );
  const overlayPriceLinesRef = useRef<IPriceLine[]>([]);
  const userHlinesRef = useRef<IPriceLine[]>([]);
  const userTrendSeriesRef = useRef<Array<ISeriesApi<"Line">>>([]);
  const pendingPointRef = useRef<DrawingPoint | null>(null);
  const activeToolRef = useRef<DrawingTool>(activeTool);
  const lastLoadedSymbolIntervalRef = useRef<string>("");
  const currentBucketBarRef = useRef<CandlestickData<UTCTimestamp> | null>(null);
  const isFetchingOlderRef = useRef(false);
  const onLoadOlderRef = useRef(onLoadOlder);
  onLoadOlderRef.current = onLoadOlder;
  const suppressLoadOlderUntilRef = useRef<number>(0);
  const candlesByTimeRef = useRef<Map<number, CandleBar>>(new Map());
  const intervalSecRef = useRef(INTERVAL_SECONDS[interval]);

  const [hoverOhlc, setHoverOhlc] = useState<HoverOhlc | null>(null);
  const [overlayHoverVals, setOverlayHoverVals] = useState<Record<string, Array<{ color: string; value: number | null }>>>({});
  const [measure, setMeasure] = useState<MeasureResult | null>(null);
  const [syncRange, setSyncRange] = useState<LogicalRange | null>(null);
  const [pendingHint, setPendingHint] = useState<string | null>(null);
  const [drawTick, setDrawTick] = useState<number>(0);

  activeToolRef.current = activeTool;
  intervalSecRef.current = INTERVAL_SECONDS[interval];

  const overlayIndicators = useMemo(
    () => activeIndicators.filter((ind) => (ind.result?.overlay ?? true) === true),
    [activeIndicators]
  );

  const overlayDrawings = useMemo(() => {
    const boxes: PineBoxOutput[] = [];
    const lines: PineLineOutput[] = [];
    const labels: PineLabelOutput[] = [];
    const tables: PineTableOutput[] = [];
    for (const ind of overlayIndicators) {
      if (!ind.visible || !ind.result) continue;
      boxes.push(...ind.result.boxes);
      lines.push(...ind.result.lines);
      labels.push(...ind.result.labels);
      for (const tbl of ind.result.tables) {
        if (tbl.cells.length > 0) tables.push(tbl);
      }
    }
    return { boxes, lines, labels, tables };
  }, [overlayIndicators]);

  const paneIndicators = useMemo(
    () => activeIndicators.filter((ind) => ind.result !== null && ind.result.overlay === false),
    [activeIndicators]
  );

  const latestOhlc = useMemo<HoverOhlc | null>(() => {
    if (candles.length === 0) return null;
    const last = candles[candles.length - 1];
    return {
      open: Number(last.open),
      high: Number(last.high),
      low: Number(last.low),
      close: Number(last.close),
      volume: Number(last.volume),
    };
  }, [candles]);

  const displayOhlc = hoverOhlc ?? latestOhlc;

  const updateDrawingCount = useCallback(() => {
    onDrawingCountChange(userHlinesRef.current.length + userTrendSeriesRef.current.length);
  }, [onDrawingCountChange]);

  const onChildLogicalRange = useCallback((range: LogicalRange | null, _sourceId: string) => {
    if (!range || !chartRef.current) return;
    try {
      chartRef.current.timeScale().setVisibleLogicalRange(range);
    } catch {
      // Ignore transient range mismatch
    }
  }, []);

  // Create main Lightweight Charts instance once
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
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#758696", labelBackgroundColor: "#363a45" },
        horzLine: { color: "#758696", labelBackgroundColor: "#363a45" },
      },
      timeScale: {
        borderColor: "#2a2e39",
        timeVisible: true,
        secondsVisible: false,
      },
      rightPriceScale: {
        borderColor: "#2a2e39",
        minimumWidth: 74,
      },
      width: el.clientWidth || 640,
      height: el.clientHeight || 480,
    });

    const volSeries = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });

    chartRef.current = chart;
    volumeSeriesRef.current = volSeries;

    const handleRangeChange = (range: LogicalRange | null) => {
      if (!range) return;
      setSyncRange(range);
      setDrawTick((n) => n + 1);
      if (
        range.from < 5 &&
        !isFetchingOlderRef.current &&
        Date.now() > suppressLoadOlderUntilRef.current
      ) {
        isFetchingOlderRef.current = true;
        onLoadOlderRef.current();
        window.setTimeout(() => {
          isFetchingOlderRef.current = false;
        }, 800);
      }
    };

    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
          setDrawTick((n) => n + 1);
        }
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volumeSeriesRef.current = null;
      overlaySeriesRef.current = [];
      overlaySeriesMapRef.current.clear();
      overlayPriceLinesRef.current = [];
      userHlinesRef.current = [];
      userTrendSeriesRef.current = [];
    };
  }, []);

  // Recreate main price series when chartStyle changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    if (mainSeriesRef.current) {
      for (const pl of overlayPriceLinesRef.current) {
        try {
          mainSeriesRef.current.removePriceLine(pl);
        } catch {
          // Ignore
        }
      }
      overlayPriceLinesRef.current = [];
      userHlinesRef.current = [];
      updateDrawingCount();
      try {
        chart.removeSeries(mainSeriesRef.current);
      } catch {
        // Ignore
      }
    }

    let series: ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | ISeriesApi<"Area">;
    if (chartStyle === "line") {
      series = chart.addLineSeries({
        color: "#2962ff",
        lineWidth: 2,
      });
    } else if (chartStyle === "area") {
      series = chart.addAreaSeries({
        lineColor: "#2962ff",
        topColor: "rgba(41, 98, 255, 0.28)",
        bottomColor: "rgba(41, 98, 255, 0.02)",
        lineWidth: 2,
      });
    } else if (chartStyle === "hollow") {
      series = chart.addCandlestickSeries({
        upColor: "rgba(8, 153, 129, 0.0)",
        downColor: "#f23645",
        borderVisible: true,
        borderUpColor: "#089981",
        borderDownColor: "#f23645",
        wickUpColor: "#089981",
        wickDownColor: "#f23645",
      });
    } else {
      series = chart.addCandlestickSeries({
        upColor: "#089981",
        downColor: "#f23645",
        borderVisible: false,
        wickUpColor: "#089981",
        wickDownColor: "#f23645",
      });
    }

    mainSeriesRef.current = series;
    // Reset marker so data populates immediately into the new series
    lastLoadedSymbolIntervalRef.current = "";
  }, [chartStyle, updateDrawingCount]);

  // Toggle volume visibility & log scale
  useEffect(() => {
    volumeSeriesRef.current?.applyOptions({ visible: showVolume });
  }, [showVolume]);

  useEffect(() => {
    chartRef.current?.priceScale("right").applyOptions({
      mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
    });
  }, [logScale]);

  // Fit content when user clicks Fit button
  useEffect(() => {
    if (fitSignal > 0) {
      chartRef.current?.timeScale().fitContent();
    }
  }, [fitSignal]);

  // Clear drawings on toolbar action
  useEffect(() => {
    if (clearDrawingsSignal === 0) return;
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (main) {
      for (const pl of userHlinesRef.current) {
        try {
          main.removePriceLine(pl);
        } catch {
          // Ignore
        }
      }
    }
    userHlinesRef.current = [];
    if (chart) {
      for (const s of userTrendSeriesRef.current) {
        try {
          chart.removeSeries(s);
        } catch {
          // Ignore
        }
      }
    }
    userTrendSeriesRef.current = [];
    pendingPointRef.current = null;
    setMeasure(null);
    setPendingHint(null);
    updateDrawingCount();
  }, [clearDrawingsSignal, updateDrawingCount]);

  // Populate main series & volume when candles, symbol, interval, or chartStyle change
  useEffect(() => {
    const main = mainSeriesRef.current;
    const vol = volumeSeriesRef.current;
    if (!main || !vol) return;

    const timeMap = new Map<number, CandleBar>();
    for (const bar of candles) {
      const t = Math.floor(new Date(bar.open_time).getTime() / 1000);
      if (Number.isFinite(t)) timeMap.set(t, bar);
    }
    candlesByTimeRef.current = timeMap;

    if (candles.length === 0) {
      main.setData([]);
      vol.setData([]);
      currentBucketBarRef.current = null;
      return;
    }

    // Build optional Pine `barcolor` override map from visible overlay indicators
    const barColorMap = new Map<number, string>();
    for (const ind of overlayIndicators) {
      if (!ind.visible || !ind.result) continue;
      for (const bc of ind.result.barColors) {
        barColorMap.set(bc.time, bc.color);
      }
    }

    const sortedCandles = Array.from(timeMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([t, bar]) => ({
        time: t as UTCTimestamp,
        open: Number(bar.open),
        high: Number(bar.high),
        low: Number(bar.low),
        close: Number(bar.close),
        volume: Number(bar.volume),
      }));

    if (chartStyle === "line" || chartStyle === "area") {
      main.setData(sortedCandles.map((b) => ({ time: b.time, value: b.close })) as never);
    } else {
      const candleData: CandlestickData<UTCTimestamp>[] = sortedCandles.map((b) => {
        const customCol = barColorMap.get(b.time as number);
        if (customCol) {
          return {
            time: b.time,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            color: customCol,
            wickColor: customCol,
            borderColor: customCol,
          };
        }
        return {
          time: b.time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        };
      });
      (main as ISeriesApi<"Candlestick">).setData(candleData);
    }

    const last = sortedCandles[sortedCandles.length - 1];
    currentBucketBarRef.current = {
      time: last.time,
      open: last.open,
      high: last.high,
      low: last.low,
      close: last.close,
    };

    const volData: HistogramData<UTCTimestamp>[] = sortedCandles.map((b) => ({
      time: b.time,
      value: b.volume,
      color: b.close >= b.open ? "rgba(8, 153, 129, 0.35)" : "rgba(242, 54, 69, 0.35)",
    }));
    vol.setData(volData);

    const key = `${symbol}:${interval}:${chartStyle}`;
    if (lastLoadedSymbolIntervalRef.current !== key) {
      lastLoadedSymbolIntervalRef.current = key;
      suppressLoadOlderUntilRef.current = Date.now() + 800;
      chartRef.current?.timeScale().fitContent();
    }
  }, [candles, symbol, interval, chartStyle, overlayIndicators]);

  // Apply live 1m WebSocket tick bucketed to the active timeframe
  useEffect(() => {
    const main = mainSeriesRef.current;
    const vol = volumeSeriesRef.current;
    if (!main || !vol || !liveTick || liveTick.symbol !== symbol) return;

    const tickSec = Math.floor(liveTick.open_time / 1000);
    const ivSec = INTERVAL_SECONDS[interval];
    const bucketSec = Math.floor(tickSec / ivSec) * ivSec;
    const bucketTime = bucketSec as UTCTimestamp;

    const prev = currentBucketBarRef.current;
    let updated: CandlestickData<UTCTimestamp>;
    if (prev && (prev.time as number) === bucketSec) {
      updated = {
        time: bucketTime,
        open: prev.open,
        high: Math.max(prev.high, liveTick.high),
        low: Math.min(prev.low, liveTick.low),
        close: liveTick.close,
      };
    } else if (prev && (prev.time as number) > bucketSec) {
      return; // Ignore out-of-order stale tick
    } else {
      updated = {
        time: bucketTime,
        open: liveTick.open,
        high: liveTick.high,
        low: liveTick.low,
        close: liveTick.close,
      };
    }
    currentBucketBarRef.current = updated;

    if (chartStyle === "line" || chartStyle === "area") {
      (main as ISeriesApi<"Line">).update({ time: updated.time, value: updated.close });
    } else {
      (main as ISeriesApi<"Candlestick">).update(updated);
    }

    vol.update({
      time: updated.time,
      value: liveTick.volume,
      color: updated.close >= updated.open ? "rgba(8, 153, 129, 0.35)" : "rgba(242, 54, 69, 0.35)",
    });
  }, [liveTick, symbol, interval, chartStyle]);

  // Render active overlay Pine indicators (plots, hlines, fills, markers, bgcolor)
  useEffect(() => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (!chart || !main) return;

    // Remove previous overlay series & price lines
    for (const pl of overlayPriceLinesRef.current) {
      try {
        main.removePriceLine(pl);
      } catch {
        // Ignore
      }
    }
    overlayPriceLinesRef.current = [];

    for (const s of overlaySeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // Ignore
      }
    }
    overlaySeriesRef.current = [];
    overlaySeriesMapRef.current.clear();

    const created: Array<ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | ISeriesApi<"Area">> = [];
    const mergedMarkers: SeriesMarker<Time>[] = [];
    const initialVals: Record<string, Array<{ color: string; value: number | null }>> = {};

    for (const ind of overlayIndicators) {
      if (!ind.visible || !ind.result) continue;
      const res = ind.result;

      // Background coloring rendered as full-height translucent histogram on hidden price scale
      if (res.bgColors.length > 0) {
        const bgSeries = chart.addHistogramSeries({
          priceScaleId: "bg_tint",
          priceLineVisible: false,
          lastValueVisible: false,
        });
        chart.priceScale("bg_tint").applyOptions({
          visible: false,
          scaleMargins: { top: 0, bottom: 0 },
        });
        bgSeries.setData(
          dedupeAndSort(
            res.bgColors.map((b) => ({
              time: b.time as UTCTimestamp,
              value: 1,
              color: b.color,
            }))
          )
        );
        created.push(bgSeries);
      }

      const plotMap = new Map<string, PinePlotOutput>();
      const hoverArr: Array<{ color: string; value: number | null }> = [];
      for (const plot of res.plots) {
        plotMap.set(plot.id, plot);
        const s = createOverlayPlotSeries(chart, plot);
        created.push(s);
        overlaySeriesMapRef.current.set(`${ind.instanceId}:${plot.id}`, s);
        const last = plot.points.length > 0 ? plot.points[plot.points.length - 1] : null;
        hoverArr.push({ color: plot.color, value: last?.value ?? null });
      }
      initialVals[ind.instanceId] = hoverArr;

      // Render fill bands cleanly using a subtle midpoint translucent line
      for (const fill of res.fills) {
        const p1 = plotMap.get(fill.plot1Id);
        const p2 = plotMap.get(fill.plot2Id);
        if (!p1 || !p2) continue;
        const p2Map = new Map<number, number | null>(p2.points.map((pt) => [pt.time, pt.value]));
        const midData = dedupeAndSort(
          p1.points
            .map((pt) => {
              const v2 = p2Map.get(pt.time);
              if (pt.value === null || v2 === null || v2 === undefined) return null;
              return { time: pt.time as UTCTimestamp, value: (pt.value + v2) / 2 };
            })
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        );
        if (midData.length > 0) {
          const fillLine = chart.addLineSeries({
            color: fill.color,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          fillLine.setData(midData);
          created.push(fillLine);
        }
      }

      // Horizontal price lines from Pine `hline()`
      for (const hl of res.hlines) {
        const line = main.createPriceLine({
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
        overlayPriceLinesRef.current.push(line);
      }

      // Collect plotshape / plotchar / label markers
      for (const m of res.markers) {
        mergedMarkers.push({
          time: m.time as UTCTimestamp,
          position: m.position,
          shape: m.shape,
          color: m.color,
          text: m.text,
          size: m.size === "tiny" ? 0.5 : m.size === "large" ? 2 : m.size === "normal" ? 1.5 : 1,
        });
      }
    }

    overlaySeriesRef.current = created;
    mergedMarkers.sort((a, b) => (a.time as number) - (b.time as number));
    main.setMarkers(mergedMarkers);
    setOverlayHoverVals(initialVals);
  }, [overlayIndicators, chartStyle]);

  // Crosshair hover OHLCV + overlay indicator readout + interactive drawing tools
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const handleCrosshair = (param: MouseEventParams<Time>) => {
      const main = mainSeriesRef.current;
      if (!param.time || !main) {
        setHoverOhlc(null);
        return;
      }
      const t = param.time as number;
      const raw = candlesByTimeRef.current.get(t);
      if (raw) {
        setHoverOhlc({
          open: Number(raw.open),
          high: Number(raw.high),
          low: Number(raw.low),
          close: Number(raw.close),
          volume: Number(raw.volume),
        });
      }

      const nextOverlay: Record<string, Array<{ color: string; value: number | null }>> = {};
      for (const ind of overlayIndicators) {
        if (!ind.visible || !ind.result) continue;
        nextOverlay[ind.instanceId] = ind.result.plots.map((p) => {
          const s = overlaySeriesMapRef.current.get(`${ind.instanceId}:${p.id}`);
          const pt = s ? (param.seriesData.get(s) as { value?: number } | undefined) : undefined;
          return {
            color: p.color,
            value: pt && typeof pt.value === "number" ? pt.value : null,
          };
        });
      }
      setOverlayHoverVals(nextOverlay);
    };

    const handleClick = (param: MouseEventParams<Time>) => {
      const tool = activeToolRef.current;
      const main = mainSeriesRef.current;
      if (tool === "cursor" || !main || !param.point || !param.time) return;

      const price = main.coordinateToPrice(param.point.y);
      if (price === null || !Number.isFinite(price)) return;
      const time = param.time as UTCTimestamp;

      if (tool === "hline") {
        const line = main.createPriceLine({
          price,
          color: "#2962ff",
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `H-Line ${formatPrice(price)}`,
        });
        userHlinesRef.current.push(line);
        updateDrawingCount();
        onToolComplete();
        return;
      }

      if (tool === "trendline") {
        if (!pendingPointRef.current) {
          pendingPointRef.current = { time, price };
          setPendingHint("Click second point to complete trend line");
          return;
        }
        const p1 = pendingPointRef.current;
        pendingPointRef.current = null;
        setPendingHint(null);
        const pts = dedupeAndSort([
          { time: p1.time, value: p1.price },
          { time, value: price },
        ]);
        if (pts.length === 2) {
          const lineSeries = chart.addLineSeries({
            color: "#ff9800",
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          lineSeries.setData(pts);
          userTrendSeriesRef.current.push(lineSeries);
          updateDrawingCount();
        }
        onToolComplete();
        return;
      }

      if (tool === "measure") {
        if (!pendingPointRef.current) {
          pendingPointRef.current = { time, price };
          setMeasure(null);
          setPendingHint("Click end point to measure price & bar range");
          return;
        }
        const p1 = pendingPointRef.current;
        pendingPointRef.current = null;
        setPendingHint(null);
        const deltaPrice = price - p1.price;
        const deltaPct = p1.price !== 0 ? (deltaPrice / p1.price) * 100 : 0;
        const seconds = (time as number) - (p1.time as number);
        const bars = Math.round(Math.abs(seconds) / intervalSecRef.current);
        setMeasure({ deltaPrice, deltaPct, bars, seconds });
        onToolComplete();
      }
    };

    chart.subscribeCrosshairMove(handleCrosshair);
    chart.subscribeClick(handleClick);
    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshair);
      chart.unsubscribeClick(handleClick);
    };
  }, [overlayIndicators, onToolComplete, updateDrawingCount]);

  useEffect(() => {
    if (activeTool === "cursor") {
      pendingPointRef.current = null;
      setPendingHint(null);
    }
  }, [activeTool]);

  const candleChange =
    displayOhlc && displayOhlc.open > 0
      ? ((displayOhlc.close - displayOhlc.open) / displayOhlc.open) * 100
      : null;

  const projectedDrawings = useMemo(() => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (!chart || !main || (overlayDrawings.boxes.length === 0 && overlayDrawings.lines.length === 0 && overlayDrawings.labels.length === 0)) {
      return { boxes: [], lines: [], labels: [] };
    }
    // Depend on drawTick & overlayIndicators so pan/zoom/resize re-projects cleanly
    void drawTick;
    const ts = chart.timeScale();

    const boxes = overlayDrawings.boxes
      .map((b) => {
        const x1 = ts.logicalToCoordinate(b.left as Logical);
        const x2 = ts.logicalToCoordinate(b.right as Logical);
        const y1 = main.priceToCoordinate(b.top);
        const y2 = main.priceToCoordinate(b.bottom);
        if (x1 === null || x2 === null || y1 === null || y2 === null) return null;
        const left = Math.min(x1, x2);
        const top = Math.min(y1, y2);
        const width = Math.max(1, Math.abs(x2 - x1));
        const height = Math.max(1, Math.abs(y2 - y1));
        return { ...b, sx: left, sy: top, sw: width, sh: height };
      })
      .filter((x): x is PineBoxOutput & { sx: number; sy: number; sw: number; sh: number } => x !== null);

    const lines = overlayDrawings.lines
      .map((l) => {
        const x1 = ts.logicalToCoordinate(l.x1 as Logical);
        const x2 = ts.logicalToCoordinate(l.x2 as Logical);
        const y1 = main.priceToCoordinate(l.y1);
        const y2 = main.priceToCoordinate(l.y2);
        if (x1 === null || x2 === null || y1 === null || y2 === null) return null;
        return { ...l, sx1: Number(x1), sy1: Number(y1), sx2: Number(x2), sy2: Number(y2) };
      })
      .filter((x): x is PineLineOutput & { sx1: number; sy1: number; sx2: number; sy2: number } => x !== null);

    const labels = overlayDrawings.labels
      .map((lb) => {
        const x = ts.logicalToCoordinate(lb.x as Logical);
        const y = main.priceToCoordinate(lb.y);
        if (x === null || y === null) return null;
        return { ...lb, sx: Number(x), sy: Number(y) };
      })
      .filter((x): x is PineLabelOutput & { sx: number; sy: number } => x !== null);

    return { boxes, lines, labels };
  }, [overlayDrawings, drawTick]);

  return (
    <div className="tv-chart-workspace">
      <div className="tv-main-chart-wrap">
        {/* Top-left TradingView floating legend */}
        <div className="tv-chart-legend">
          <div className="tv-ohlc-row">
            <span className="tv-legend-symbol">
              {symbol} · {INTERVAL_LABELS[interval]} · BINANCE
            </span>
            {displayOhlc && (
              <div className="tv-ohlc-vals tabular-nums">
                <span className={displayOhlc.close >= displayOhlc.open ? "pos" : "neg"}>
                  O <strong>{formatPrice(displayOhlc.open)}</strong>
                </span>
                <span className={displayOhlc.close >= displayOhlc.open ? "pos" : "neg"}>
                  H <strong>{formatPrice(displayOhlc.high)}</strong>
                </span>
                <span className={displayOhlc.close >= displayOhlc.open ? "pos" : "neg"}>
                  L <strong>{formatPrice(displayOhlc.low)}</strong>
                </span>
                <span className={displayOhlc.close >= displayOhlc.open ? "pos" : "neg"}>
                  C <strong>{formatPrice(displayOhlc.close)}</strong>
                </span>
                {candleChange !== null && (
                  <span className={candleChange >= 0 ? "pos" : "neg"}>
                    ({candleChange >= 0 ? "+" : ""}
                    {candleChange.toFixed(2)}%)
                  </span>
                )}
                <span className="tv-ohlc-vol">Vol {displayOhlc.volume.toFixed(2)}</span>
              </div>
            )}
          </div>

          {overlayIndicators.map((ind) => {
            const hasError = ind.result && !ind.result.ok;
            const vals = overlayHoverVals[ind.instanceId] ?? [];
            return (
              <div key={ind.instanceId} className={`tv-ind-legend-row ${!ind.visible ? "dimmed" : ""}`}>
                <span className="tv-ind-legend-name">{ind.name}</span>
                {hasError ? (
                  <span className="tv-ind-legend-err">Error</span>
                ) : (
                  <div className="tv-legend-values tabular-nums">
                    {vals.map((v, idx) => (
                      <span key={idx} style={{ color: v.color }}>
                        {v.value !== null ? formatPrice(v.value) : "—"}
                      </span>
                    ))}
                  </div>
                )}
                <div className="tv-legend-actions">
                  <button
                    type="button"
                    className="tv-tiny-btn"
                    onClick={() => onToggleIndicatorVisibility(ind.instanceId)}
                    title={ind.visible ? "Hide" : "Show"}
                  >
                    {ind.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                  <button
                    type="button"
                    className="tv-tiny-btn"
                    onClick={() => onOpenIndicatorSettings(ind)}
                    title="Settings"
                  >
                    <Settings size={13} />
                  </button>
                  <button
                    type="button"
                    className="tv-tiny-btn"
                    onClick={() => onEditIndicatorCode(ind)}
                    title="Edit in Pine Terminal"
                  >
                    <Code2 size={13} />
                  </button>
                  <button
                    type="button"
                    className="tv-tiny-btn tv-danger-hover"
                    onClick={() => onRemoveIndicator(ind.instanceId)}
                    title="Remove"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Status / Loading / Error / Measure overlays */}
        {loading && <div className="tv-chart-pill-overlay">Loading {symbol} ({INTERVAL_LABELS[interval]})...</div>}
        {!loading && loadingOlder && (
          <div className="tv-chart-pill-overlay subtle">Loading earlier history...</div>
        )}
        {!loading && error && (
          <div className="tv-chart-error-overlay">
            <span>{error}</span>
            <button type="button" className="tv-btn tv-btn-ghost" onClick={onRetryLoad}>
              <RefreshCw size={13} /> Retry
            </button>
          </div>
        )}
        {pendingHint && <div className="tv-tool-hint">{pendingHint}</div>}
        {measure && (
          <div className={`tv-measure-badge tabular-nums ${measure.deltaPrice >= 0 ? "pos" : "neg"}`}>
            <span>
              {measure.deltaPrice >= 0 ? "+" : ""}
              {formatPrice(measure.deltaPrice)} ({measure.deltaPct >= 0 ? "+" : ""}
              {measure.deltaPct.toFixed(2)}%)
            </span>
            <span className="tv-measure-sub">
              {measure.bars} bars · {formatTimeSpan(measure.seconds)}
            </span>
            <button type="button" className="tv-tiny-btn" onClick={() => setMeasure(null)}>
              <X size={12} />
            </button>
          </div>
        )}

        <div
          ref={containerRef}
          className={`tv-main-canvas ${activeTool !== "cursor" ? "drawing-cursor" : ""}`}
        />

        {/* Synchronized Pine v6 drawing overlay (boxes, lines, labels) */}
        {(projectedDrawings.boxes.length > 0 ||
          projectedDrawings.lines.length > 0 ||
          projectedDrawings.labels.length > 0) && (
          <svg className="tv-pine-svg-overlay" aria-hidden="true">
            {projectedDrawings.boxes.map((b) => (
              <g key={b.id}>
                <rect
                  x={b.sx}
                  y={b.sy}
                  width={b.sw}
                  height={b.sh}
                  fill={b.bgColor}
                  stroke={b.borderColor}
                  strokeWidth={1}
                />
                {b.text && (
                  <text
                    x={
                      b.textHAlign === "right"
                        ? b.sx + b.sw - 5
                        : b.textHAlign === "left"
                          ? b.sx + 5
                          : b.sx + b.sw / 2
                    }
                    y={b.sy + b.sh / 2 + 3}
                    fill={b.textColor}
                    fontSize={10}
                    fontWeight={600}
                    textAnchor={
                      b.textHAlign === "right" ? "end" : b.textHAlign === "left" ? "start" : "middle"
                    }
                  >
                    {b.text}
                  </text>
                )}
              </g>
            ))}
            {projectedDrawings.lines.map((l) => (
              <line
                key={l.id}
                x1={l.sx1}
                y1={l.sy1}
                x2={l.sx2}
                y2={l.sy2}
                stroke={l.color}
                strokeWidth={l.width}
                strokeDasharray={
                  l.style === "dashed" ? "6,4" : l.style === "dotted" ? "2,3" : undefined
                }
              />
            ))}
            {projectedDrawings.labels.map((lb) => {
              const w = Math.max(30, lb.text.length * 6.2 + 12);
              const isLeft = lb.style === "left";
              const rx = isLeft ? lb.sx + 2 : lb.sx - w / 2;
              const ry = lb.style === "up" ? lb.sy + 4 : lb.style === "down" ? lb.sy - 20 : lb.sy - 9;
              return (
                <g key={lb.id}>
                  <rect x={rx} y={ry} width={w} height={17} rx={3} fill={lb.color} />
                  <text
                    x={rx + w / 2}
                    y={ry + 12}
                    fill={lb.textColor}
                    fontSize={9.5}
                    fontWeight={700}
                    textAnchor="middle"
                  >
                    {lb.text}
                  </text>
                </g>
              );
            })}
          </svg>
        )}

        {/* Floating Pine v6 dashboard tables */}
        {overlayDrawings.tables.map((tbl) => {
          const rowsMap = new Map<number, PineTableOutput["cells"]>();
          for (const c of tbl.cells) {
            const arr = rowsMap.get(c.row) ?? [];
            arr.push(c);
            rowsMap.set(c.row, arr);
          }
          const orderedRows = Array.from(rowsMap.entries()).sort((a, b) => a[0] - b[0]);
          return (
            <div key={tbl.id} className={`tv-pine-table-wrap pos-${tbl.position}`}>
              <table className="tv-pine-table tabular-nums" style={{ borderColor: tbl.borderColor }}>
                <tbody>
                  {orderedRows.map(([rowIdx, cells]) => (
                    <tr key={rowIdx}>
                      {cells
                        .slice()
                        .sort((a, b) => a.col - b.col)
                        .map((cell) => (
                          <td
                            key={`${cell.row}-${cell.col}`}
                            style={{
                              backgroundColor: cell.bgColor,
                              color: cell.textColor,
                              textAlign: cell.halign,
                              borderColor: tbl.borderColor,
                              fontSize: cell.size === "small" ? "11px" : "10px",
                              fontWeight: cell.row === 0 ? 700 : 500,
                            }}
                          >
                            {cell.text}
                          </td>
                        ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>

      {/* Stacked separate oscillator indicator panes */}
      {paneIndicators.length > 0 && (
        <div className="tv-panes-stack">
          {paneIndicators.map((ind) => (
            <IndicatorPane
              key={ind.instanceId}
              indicator={ind}
              syncLogicalRange={syncRange}
              onLogicalRangeChange={onChildLogicalRange}
              onToggleVisibility={onToggleIndicatorVisibility}
              onOpenSettings={onOpenIndicatorSettings}
              onEditCode={onEditIndicatorCode}
              onRemove={onRemoveIndicator}
            />
          ))}
        </div>
      )}
    </div>
  );
}
