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
import { makeDrawingId } from "../hooks/useDrawings";
import {
  TOOL_META,
  defaultPositionConfig,
  type ChartDrawing,
  type DrawingAnchor,
} from "../types/drawings";
import {
  INTERVAL_LABELS,
  INTERVAL_SECONDS,
  type CandleBar,
  type CandleInterval,
  type ChartStyle,
  type DrawingTool,
  type LiveKlineEvent,
  type PriceScaleModeType,
} from "../types/market";
import type {
  ActiveChartIndicator,
  PineBoxOutput,
  PineLabelOutput,
  PineLineOutput,
  PinePlotOutput,
  PineTableOutput,
} from "../types/pine";
import DrawingOverlay from "./DrawingOverlay";
import IndicatorPane from "./IndicatorPane";
import PositionSettingsModal, { type PositionSettingsTab } from "./PositionSettingsModal";

interface HoverOhlc {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface PendingTextModal {
  type: "text" | "callout";
  points: DrawingAnchor[];
  color: string;
}

export interface ChartViewportAnchor {
  symbol: string;
  centerTime: number; // Unix seconds at center of visible chart
  visibleBars: number; // logical.to - logical.from
  isAtRightEdge: boolean; // true if rightmost candle is near/inside the right edge
  rightOffsetBars: number; // logical.to - (times.length - 1)
}

interface Props {
  symbol: string;
  interval: CandleInterval;
  chartStyle: ChartStyle;
  activeTool: DrawingTool;
  drawingColor: string;
  magnetMode: boolean;
  stayInDrawMode: boolean;
  drawingsLocked: boolean;
  drawingsHidden: boolean;
  drawings: ChartDrawing[];
  selectedDrawingId: string | null;
  showVolume: boolean;
  priceScaleMode: PriceScaleModeType;
  candles: CandleBar[];
  liveTick: LiveKlineEvent | null;
  loading: boolean;
  loadingOlder: boolean;
  error: string | null;
  activeIndicators: ActiveChartIndicator[];
  fitSignal: number;
  screenshotSignal: number;
  onToolComplete: () => void;
  onSelectDrawing: (id: string | null) => void;
  onAddDrawing: (drawing: ChartDrawing) => void;
  onUpdateDrawing: (id: string, patch: Partial<ChartDrawing>) => void;
  onDuplicateDrawing: (id: string) => void;
  onDeleteDrawing: (id: string) => void;
  onLoadOlder: () => void;
  onRetryLoad: () => void;
  onToggleIndicatorVisibility: (instanceId: string) => void;
  onOpenIndicatorSettings: (indicator: ActiveChartIndicator) => void;
  onEditIndicatorCode: (indicator: ActiveChartIndicator) => void;
  onRemoveIndicator: (instanceId: string) => void;
  onViewportAnchorChange?: (anchor: ChartViewportAnchor | null) => void;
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

function priceFormatForValue(price: number): { type: "price"; precision: number; minMove: number } {
  const abs = Math.abs(price);
  if (abs >= 1000) return { type: "price", precision: 2, minMove: 0.01 };
  if (abs >= 10) return { type: "price", precision: 3, minMove: 0.001 };
  if (abs >= 0.1) return { type: "price", precision: 4, minMove: 0.0001 };
  return { type: "price", precision: 5, minMove: 0.00001 };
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
  drawingColor,
  magnetMode,
  stayInDrawMode,
  drawingsLocked,
  drawingsHidden,
  drawings,
  selectedDrawingId,
  showVolume,
  priceScaleMode,
  candles,
  liveTick,
  loading,
  loadingOlder,
  error,
  activeIndicators,
  fitSignal,
  screenshotSignal,
  onToolComplete,
  onSelectDrawing,
  onAddDrawing,
  onUpdateDrawing,
  onDuplicateDrawing,
  onDeleteDrawing,
  onLoadOlder,
  onRetryLoad,
  onToggleIndicatorVisibility,
  onOpenIndicatorSettings,
  onEditIndicatorCode,
  onRemoveIndicator,
  onViewportAnchorChange,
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
  const lastLoadedSymbolIntervalRef = useRef<string>("");
  const loadedKeyRef = useRef<string>("");
  const currentBucketBarRef = useRef<CandlestickData<UTCTimestamp> | null>(null);
  const currentBucketVolRef = useRef<number>(0);
  const isFetchingOlderRef = useRef(false);
  const onLoadOlderRef = useRef(onLoadOlder);
  onLoadOlderRef.current = onLoadOlder;
  const suppressLoadOlderUntilRef = useRef<number>(0);
  const candlesByTimeRef = useRef<Map<number, CandleBar>>(new Map());
  const sortedTimesRef = useRef<number[]>([]);
  const rafDrawTickRef = useRef<number | null>(null);
  const lastSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const isSyncingFromChildRef = useRef(false);
  const hasPanesRef = useRef(false);
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;
  const viewportAnchorRef = useRef<ChartViewportAnchor | null>(null);
  const onViewportAnchorChangeRef = useRef(onViewportAnchorChange);
  onViewportAnchorChangeRef.current = onViewportAnchorChange;
  const lastSymbolPropRef = useRef(symbol);
  const lastHoverTimeRef = useRef<number | null>(null);

  // Drawing refs to avoid stale closures in chart listeners
  const activeToolRef = useRef<DrawingTool>(activeTool);
  activeToolRef.current = activeTool;
  const drawingColorRef = useRef(drawingColor);
  drawingColorRef.current = drawingColor;
  const magnetModeRef = useRef(magnetMode);
  magnetModeRef.current = magnetMode;
  const stayModeRef = useRef(stayInDrawMode);
  stayModeRef.current = stayInDrawMode;
  const intervalSecRef = useRef(INTERVAL_SECONDS[interval]);
  intervalSecRef.current = INTERVAL_SECONDS[interval];
  const pendingPointsRef = useRef<DrawingAnchor[]>([]);
  const isBrushingRef = useRef(false);
  const brushPointsRef = useRef<DrawingAnchor[]>([]);

  const [hoverOhlc, setHoverOhlc] = useState<HoverOhlc | null>(null);
  const [overlayHoverVals, setOverlayHoverVals] = useState<Record<string, Array<{ color: string; value: number | null }>>>({});
  const [syncRange, setSyncRange] = useState<LogicalRange | null>(null);
  const [drawTick, setDrawTick] = useState<number>(0);
  const [chartSize, setChartSize] = useState<{ w: number; h: number }>({ w: 800, h: 480 });
  const [draftDrawing, setDraftDrawing] = useState<ChartDrawing | null>(null);
  const [textModal, setTextModal] = useState<PendingTextModal | null>(null);
  const [textValue, setTextValue] = useState("");
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const [posSettingsTarget, setPosSettingsTarget] = useState<{
    drawingId: string;
    tab: PositionSettingsTab;
  } | null>(null);
  const [alertToast, setAlertToast] = useState<string | null>(null);

  const simpleCandles = useMemo(
    () =>
      candles.map((b) => ({
        time: Math.floor(new Date(b.open_time).getTime() / 1000),
        open: Number(b.open),
        high: Number(b.high),
        low: Number(b.low),
        close: Number(b.close),
      })),
    [candles]
  );

  const lastPrice = useMemo(() => {
    if (liveTick && liveTick.symbol === symbol) return liveTick.close;
    if (simpleCandles.length > 0) return simpleCandles[simpleCandles.length - 1].close;
    return null;
  }, [liveTick, symbol, simpleCandles]);

  const openPositionSettings = useCallback((drawing: ChartDrawing, tab: PositionSettingsTab = "inputs") => {
    setPosSettingsTarget({ drawingId: drawing.id, tab });
  }, []);

  const posSettingsDrawing = useMemo(
    () => (posSettingsTarget ? drawings.find((d) => d.id === posSettingsTarget.drawingId) ?? null : null),
    [posSettingsTarget, drawings]
  );

  // Unified live tick alert monitor for Long & Short Positions (watches Entry, SL, and TP together)
  useEffect(() => {
    if (!liveTick || liveTick.symbol !== symbol) return;
    for (const d of drawings) {
      if (d.type !== "long_position" && d.type !== "short_position") continue;
      const cfg = d.positionConfig;
      if (!cfg?.alertEnabled || cfg.alertTriggered || d.points.length < 3) continue;

      const isLong = d.type === "long_position";
      const entry = d.points[0].price;
      const sl = d.points[1].price;
      const tp = d.points[2].price;

      let hit: "entry" | "tp" | "sl" | null = null;
      if (isLong ? liveTick.low <= sl : liveTick.high >= sl) hit = "sl";
      else if (isLong ? liveTick.high >= tp : liveTick.low <= tp) hit = "tp";
      else if (liveTick.low <= entry && liveTick.high >= entry) hit = "entry";

      if (hit) {
        const label = hit === "tp" ? "Take Profit" : hit === "sl" ? "Stop Loss" : "Entry";
        const msg =
          cfg.alertMessage?.trim() ||
          `${symbol} ${isLong ? "LONG" : "SHORT"} position hit ${label} (${hit === "tp" ? tp : hit === "sl" ? sl : entry})`;
        setAlertToast(msg);
        onUpdateDrawing(d.id, {
          positionConfig: { ...cfg, alertTriggered: hit },
        });
        break;
      }
    }
  }, [liveTick, symbol, drawings, onUpdateDrawing]);

  const overlayIndicators = useMemo(
    () => activeIndicators.filter((ind) => (ind.result?.overlay ?? true) === true),
    [activeIndicators]
  );

  const paneIndicators = useMemo(
    () => activeIndicators.filter((ind) => ind.result !== null && ind.result.overlay === false),
    [activeIndicators]
  );
  hasPanesRef.current = paneIndicators.length > 0;

  const barColorsSig = useMemo(() => {
    const parts: string[] = [];
    for (const ind of overlayIndicators) {
      if (!ind.visible || !ind.result || ind.result.barColors.length === 0) continue;
      const bcs = ind.result.barColors;
      const lastBc = bcs[bcs.length - 1];
      parts.push(`${ind.instanceId}:${bcs.length}:${lastBc.time}:${lastBc.color}`);
    }
    return parts.join("|");
  }, [overlayIndicators]);

  const barColorsMap = useMemo(() => {
    if (!barColorsSig) return null;
    const map = new Map<number, string>();
    for (const ind of overlayIndicators) {
      if (!ind.visible || !ind.result) continue;
      for (const bc of ind.result.barColors) {
        map.set(bc.time, bc.color);
      }
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barColorsSig]);

  const scheduleDrawTick = useCallback(() => {
    if (rafDrawTickRef.current !== null) return;
    rafDrawTickRef.current = window.requestAnimationFrame(() => {
      rafDrawTickRef.current = null;
      setDrawTick((n) => n + 1);
    });
  }, []);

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

  const onChildLogicalRange = useCallback((range: LogicalRange | null, _sourceId: string) => {
    if (!range || !chartRef.current) return;
    try {
      isSyncingFromChildRef.current = true;
      chartRef.current.timeScale().setVisibleLogicalRange(range);
      window.requestAnimationFrame(() => {
        isSyncingFromChildRef.current = false;
      });
    } catch {
      isSyncingFromChildRef.current = false;
    }
  }, []);

  // Convert screen coordinates to { time, price } anchor (including future coordinates past last bar)
  const coordToAnchor = useCallback((x: number, y: number): DrawingAnchor | null => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (!chart || !main) return null;
    const rawPrice = main.coordinateToPrice(y);
    if (rawPrice === null || !Number.isFinite(rawPrice)) return null;

    const ts = chart.timeScale();
    let timeVal: number | null = null;
    const directTime = ts.coordinateToTime(x);
    if (directTime !== null) {
      timeVal = directTime as number;
    } else {
      const logical = ts.coordinateToLogical(x);
      const times = sortedTimesRef.current;
      if (logical !== null && times.length > 0) {
        const lastIdx = times.length - 1;
        const deltaBars = Number(logical) - lastIdx;
        timeVal = Math.round(times[lastIdx] + deltaBars * intervalSecRef.current);
      }
    }
    if (timeVal === null || !Number.isFinite(timeVal)) return null;

    let price = Number(rawPrice);
    if (magnetModeRef.current) {
      const bar = candlesByTimeRef.current.get(timeVal);
      if (bar) {
        const candidates = [Number(bar.open), Number(bar.high), Number(bar.low), Number(bar.close)];
        price = candidates.reduce((best, curr) =>
          Math.abs(curr - price) < Math.abs(best - price) ? curr : best
        );
      }
    }
    return { time: timeVal, price };
  }, []);

  // Project a persisted { time, price } anchor to pixel coordinates on screen
  const projectAnchor = useCallback((anchor: DrawingAnchor): { x: number; y: number } | null => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (!chart || !main) return null;
    const y = main.priceToCoordinate(anchor.price);
    if (y === null) return null;

    const ts = chart.timeScale();
    const directX = ts.timeToCoordinate(anchor.time as UTCTimestamp);
    if (directX !== null) {
      return { x: Number(directX), y: Number(y) };
    }

    const times = sortedTimesRef.current;
    if (times.length === 0) return null;
    const lastIdx = times.length - 1;
    const firstIdx = 0;
    const iv = Math.max(1, intervalSecRef.current);
    let logical: number;
    if (anchor.time > times[lastIdx]) {
      logical = lastIdx + (anchor.time - times[lastIdx]) / iv;
    } else if (anchor.time < times[firstIdx]) {
      logical = firstIdx - (times[firstIdx] - anchor.time) / iv;
    } else {
      // Find nearest bar index via linear scan / binary search
      let lo = 0;
      let hi = lastIdx;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] < anchor.time) lo = mid + 1;
        else hi = mid;
      }
      logical = lo;
    }
    const lx = ts.logicalToCoordinate(logical as Logical);
    if (lx === null) return null;
    return { x: Number(lx), y: Number(y) };
  }, []);

  const finishToolIfNeeded = useCallback(() => {
    pendingPointsRef.current = [];
    setDraftDrawing(null);
    if (!stayModeRef.current) {
      onToolComplete();
    }
  }, [onToolComplete]);

  // Reset pending drawing state when switching active tool
  useEffect(() => {
    pendingPointsRef.current = [];
    isBrushingRef.current = false;
    brushPointsRef.current = [];
    setDraftDrawing(null);
  }, [activeTool]);

  // Focus text input when opening text/callout prompt
  useEffect(() => {
    if (textModal) {
      setTextValue("");
      window.setTimeout(() => textInputRef.current?.focus(), 0);
    }
  }, [textModal]);

  // Enter finishes multi-point `path` tool; Escape cancels active drawing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && activeToolRef.current === "path" && pendingPointsRef.current.length >= 2) {
        onAddDrawing({
          id: makeDrawingId(),
          type: "path",
          points: [...pendingPointsRef.current],
          color: drawingColorRef.current,
          lineWidth: 2,
          lineStyle: "solid",
        });
        finishToolIfNeeded();
      } else if (e.key === "Escape" && (pendingPointsRef.current.length > 0 || textModal)) {
        pendingPointsRef.current = [];
        setDraftDrawing(null);
        setTextModal(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onAddDrawing, finishToolIfNeeded, textModal]);

  // Create main Lightweight Charts instance once on mount
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const w = Math.floor(el.clientWidth || 640);
    const h = Math.floor(el.clientHeight || 480);
    lastSizeRef.current = { w, h };
    setChartSize({ w, h });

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
        barSpacing: 9,
        minBarSpacing: 2,
        rightOffset: 8,
      },
      rightPriceScale: {
        borderColor: "#2a2e39",
        minimumWidth: 82,
      },
      width: w,
      height: h,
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
      if (hasPanesRef.current && !isSyncingFromChildRef.current) {
        setSyncRange(range);
      }
      scheduleDrawTick();

      const times = sortedTimesRef.current;
      if (loadedKeyRef.current !== "" && times.length > 0 && !isSyncingFromChildRef.current) {
        const lastIdx = times.length - 1;
        const visibleBars = Math.max(5, range.to - range.from);
        const centerLogical = (range.from + range.to) / 2;
        let centerTime: number;
        if (centerLogical <= 0) {
          centerTime = times[0] + centerLogical * intervalSecRef.current;
        } else if (centerLogical >= lastIdx) {
          centerTime = times[lastIdx] + (centerLogical - lastIdx) * intervalSecRef.current;
        } else {
          const lo = Math.floor(centerLogical);
          const hi = Math.ceil(centerLogical);
          const frac = centerLogical - lo;
          centerTime = times[lo] + (times[hi] - times[lo]) * frac;
        }
        const anchor: ChartViewportAnchor = {
          symbol: symbolRef.current,
          centerTime,
          visibleBars,
          isAtRightEdge: range.to >= lastIdx - 3,
          rightOffsetBars: range.to - lastIdx,
        };
        viewportAnchorRef.current = anchor;
        onViewportAnchorChangeRef.current?.(anchor);
      }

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
        const nextW = Math.floor(entry.contentRect.width);
        const nextH = Math.floor(entry.contentRect.height);
        if (
          nextW <= 0 ||
          nextH <= 0 ||
          (nextW === lastSizeRef.current.w && nextH === lastSizeRef.current.h)
        ) {
          continue;
        }
        lastSizeRef.current = { w: nextW, h: nextH };
        chart.applyOptions({ width: nextW, height: nextH });
        setChartSize({ w: nextW, h: nextH });
        scheduleDrawTick();
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      if (rafDrawTickRef.current !== null) {
        window.cancelAnimationFrame(rafDrawTickRef.current);
        rafDrawTickRef.current = null;
      }
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volumeSeriesRef.current = null;
      overlaySeriesRef.current = [];
      overlaySeriesMapRef.current.clear();
      overlayPriceLinesRef.current = [];
    };
  }, []);

  // Reset saved viewport anchor when switching to a different symbol
  useEffect(() => {
    if (lastSymbolPropRef.current !== symbol) {
      lastSymbolPropRef.current = symbol;
      viewportAnchorRef.current = null;
      onViewportAnchorChangeRef.current?.(null);
    }
  }, [symbol]);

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
      try {
        chart.removeSeries(mainSeriesRef.current);
      } catch {
        // Ignore
      }
    }

    let series: ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | ISeriesApi<"Area">;
    if (chartStyle === "line") {
      series = chart.addLineSeries({ color: "#2962ff", lineWidth: 2 });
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
    lastLoadedSymbolIntervalRef.current = "";
    loadedKeyRef.current = "";
  }, [chartStyle]);

  // Toggle volume visibility & price scale mode
  useEffect(() => {
    volumeSeriesRef.current?.applyOptions({ visible: showVolume });
  }, [showVolume]);

  useEffect(() => {
    const mode =
      priceScaleMode === "log"
        ? PriceScaleMode.Logarithmic
        : priceScaleMode === "percent"
          ? PriceScaleMode.Percentage
          : PriceScaleMode.Normal;
    chartRef.current?.priceScale("right").applyOptions({ mode });
    scheduleDrawTick();
  }, [priceScaleMode, scheduleDrawTick]);

  // Fit content when user clicks Fit button
  useEffect(() => {
    if (fitSignal > 0) {
      chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
      chartRef.current?.timeScale().fitContent();
      scheduleDrawTick();
    }
  }, [fitSignal, scheduleDrawTick]);

  // Export chart PNG screenshot
  useEffect(() => {
    if (screenshotSignal === 0) return;
    const chart = chartRef.current;
    if (!chart) return;
    try {
      const canvas = chart.takeScreenshot();
      const link = document.createElement("a");
      link.download = `trademind-${symbol}-${interval}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
    } catch {
      // Ignore screenshot error if canvas is tainted or unavailable
    }
  }, [screenshotSignal, symbol, interval]);

  // Reset cached hover timestamp when candle dataset changes so legends stay fresh
  useEffect(() => {
    lastHoverTimeRef.current = null;
  }, [candles, symbol, interval]);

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
    sortedTimesRef.current = Array.from(timeMap.keys()).sort((a, b) => a - b);

    if (candles.length === 0) {
      main.setData([]);
      vol.setData([]);
      currentBucketBarRef.current = null;
      currentBucketVolRef.current = 0;
      loadedKeyRef.current = "";
      lastLoadedSymbolIntervalRef.current = "";
      chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
      scheduleDrawTick();
      return;
    }

    const sortedCandles = sortedTimesRef.current.map((t) => {
      const bar = timeMap.get(t)!;
      return {
        time: t as UTCTimestamp,
        open: Number(bar.open),
        high: Number(bar.high),
        low: Number(bar.low),
        close: Number(bar.close),
        volume: Number(bar.volume),
      };
    });

    const last = sortedCandles[sortedCandles.length - 1];
    main.applyOptions({ priceFormat: priceFormatForValue(last.close) });

    if (chartStyle === "line" || chartStyle === "area") {
      main.setData(sortedCandles.map((b) => ({ time: b.time, value: b.close })) as never);
    } else {
      const candleData: CandlestickData<UTCTimestamp>[] = sortedCandles.map((b) => {
        const customCol = barColorsMap?.get(b.time as number);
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

    currentBucketBarRef.current = {
      time: last.time,
      open: last.open,
      high: last.high,
      low: last.low,
      close: last.close,
    };
    currentBucketVolRef.current = last.volume;

    const volData: HistogramData<UTCTimestamp>[] = sortedCandles.map((b) => ({
      time: b.time,
      value: b.volume,
      color: b.close >= b.open ? "rgba(8, 153, 129, 0.35)" : "rgba(242, 54, 69, 0.35)",
    }));
    vol.setData(volData);

    const key = `${symbol}:${interval}:${chartStyle}`;
    loadedKeyRef.current = key;
    if (lastLoadedSymbolIntervalRef.current !== key) {
      lastLoadedSymbolIntervalRef.current = key;
      suppressLoadOlderUntilRef.current = Date.now() + 800;

      const saved = viewportAnchorRef.current;
      const times = sortedTimesRef.current;
      const n = times.length;
      if (saved && saved.symbol === symbol && n > 0) {
        const lastIdx = n - 1;
        const bars = Math.max(15, Math.min(n, saved.visibleBars));
        let newFrom: number;
        let newTo: number;
        if (saved.isAtRightEdge) {
          const maxRight = Math.max(25, bars * 0.65);
          const rightOffset = Math.max(-5, Math.min(maxRight, saved.rightOffsetBars));
          newTo = lastIdx + rightOffset;
          newFrom = newTo - bars;
        } else {
          // Binary search for the bar closest to saved.centerTime
          let lo = 0;
          let hi = lastIdx;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (times[mid] < saved.centerTime) lo = mid + 1;
            else hi = mid;
          }
          let centerIdx = lo;
          if (
            lo > 0 &&
            Math.abs(times[lo - 1] - saved.centerTime) < Math.abs(times[lo] - saved.centerTime)
          ) {
            centerIdx = lo - 1;
          }
          newFrom = centerIdx - bars / 2;
          newTo = centerIdx + bars / 2;
        }
        chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
        try {
          isSyncingFromChildRef.current = true;
          chartRef.current?.timeScale().setVisibleLogicalRange({
            from: newFrom as Logical,
            to: newTo as Logical,
          });
          window.requestAnimationFrame(() => {
            isSyncingFromChildRef.current = false;
          });
        } catch {
          isSyncingFromChildRef.current = false;
          chartRef.current?.timeScale().fitContent();
        }
      } else if (n > 0) {
        const chartW = lastSizeRef.current.w || containerRef.current?.clientWidth || 960;
        const idealBars = Math.max(40, Math.min(130, Math.floor((chartW - 82) / 9)));
        const rightOffset = chartW < 640 ? 5 : 8;
        const lastIdx = n - 1;
        const newTo = lastIdx + rightOffset;
        const newFrom = Math.max(-2, newTo - Math.min(n + rightOffset, idealBars));
        chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
        try {
          isSyncingFromChildRef.current = true;
          chartRef.current?.timeScale().setVisibleLogicalRange({
            from: newFrom as Logical,
            to: newTo as Logical,
          });
          window.requestAnimationFrame(() => {
            isSyncingFromChildRef.current = false;
          });
        } catch {
          isSyncingFromChildRef.current = false;
          chartRef.current?.timeScale().fitContent();
        }
      } else {
        chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
        chartRef.current?.timeScale().fitContent();
      }

      window.requestAnimationFrame(() => {
        chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
        scheduleDrawTick();
      });
    }
    scheduleDrawTick();
  }, [candles, symbol, interval, chartStyle, barColorsMap, scheduleDrawTick]);

  // Apply live 1m WebSocket tick bucketed to active timeframe
  useEffect(() => {
    const main = mainSeriesRef.current;
    const vol = volumeSeriesRef.current;
    const key = `${symbol}:${interval}:${chartStyle}`;
    if (
      !main ||
      !vol ||
      !liveTick ||
      liveTick.symbol !== symbol ||
      loadedKeyRef.current !== key ||
      !currentBucketBarRef.current
    ) {
      return;
    }

    const tickSec = Math.floor(liveTick.open_time / 1000);
    const ivSec = INTERVAL_SECONDS[interval];
    const bucketSec = Math.floor(tickSec / ivSec) * ivSec;
    const bucketTime = bucketSec as UTCTimestamp;

    const prev = currentBucketBarRef.current;
    let updated: CandlestickData<UTCTimestamp>;
    let nextVol: number;
    if (prev && (prev.time as number) === bucketSec) {
      updated = {
        time: bucketTime,
        open: prev.open,
        high: Math.max(prev.high, liveTick.high),
        low: Math.min(prev.low, liveTick.low),
        close: liveTick.close,
      };
      nextVol =
        interval === "1m"
          ? liveTick.volume
          : Math.max(currentBucketVolRef.current, liveTick.volume);
    } else if (prev && (prev.time as number) > bucketSec) {
      return;
    } else {
      updated = {
        time: bucketTime,
        open: liveTick.open,
        high: liveTick.high,
        low: liveTick.low,
        close: liveTick.close,
      };
      nextVol = liveTick.volume;
    }
    currentBucketBarRef.current = updated;
    currentBucketVolRef.current = nextVol;

    if (chartStyle === "line" || chartStyle === "area") {
      (main as ISeriesApi<"Line">).update({ time: updated.time, value: updated.close });
    } else {
      (main as ISeriesApi<"Candlestick">).update(updated);
    }

    vol.update({
      time: updated.time,
      value: nextVol,
      color: updated.close >= updated.open ? "rgba(8, 153, 129, 0.35)" : "rgba(242, 54, 69, 0.35)",
    });
  }, [liveTick, symbol, interval, chartStyle]);

  // Render active overlay Pine indicators (plots, hlines, fills, markers, bgcolor)
  useEffect(() => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (!chart || !main) return;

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
    scheduleDrawTick();
  }, [overlayIndicators, chartStyle, scheduleDrawTick]);

  // Crosshair hover OHLCV + indicator readout + live rubber-band drawing preview + click placement
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const handleCrosshair = (param: MouseEventParams<Time>) => {
      const nextTime = param.time ? (param.time as number) : null;
      if (nextTime !== lastHoverTimeRef.current) {
        lastHoverTimeRef.current = nextTime;
        if (nextTime !== null) {
          const raw = candlesByTimeRef.current.get(nextTime);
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
        } else {
          setHoverOhlc(null);
        }
      }

      // Live rubber-band preview for active multi-click tool
      const tool = activeToolRef.current;
      if (tool !== "cursor" && tool !== "brush" && param.point && pendingPointsRef.current.length > 0) {
        const anchor = coordToAnchor(param.point.x, param.point.y);
        if (anchor) {
          setDraftDrawing({
            id: "draft",
            type: tool,
            points: [...pendingPointsRef.current, anchor],
            color: drawingColorRef.current,
            lineWidth: 2,
            lineStyle: "solid",
          });
        }
      }
    };

    const handleClick = (param: MouseEventParams<Time>) => {
      const tool = activeToolRef.current;
      if (tool === "cursor") {
        onSelectDrawing(null);
        return;
      }
      if (tool === "brush" || !param.point) return;

      const anchor = coordToAnchor(param.point.x, param.point.y);
      if (!anchor) return;

      const meta = TOOL_META[tool];
      const nextPts = [...pendingPointsRef.current, anchor];

      // Text / Callout prompt modal on final click
      if ((tool === "text" && nextPts.length === 1) || (tool === "callout" && nextPts.length === 2)) {
        pendingPointsRef.current = [];
        setDraftDrawing(null);
        setTextModal({ type: tool, points: nextPts, color: drawingColorRef.current });
        return;
      }

      if (meta.clicks === 0 && tool === "path") {
        pendingPointsRef.current = nextPts;
        setDraftDrawing({
          id: "draft",
          type: "path",
          points: nextPts,
          color: drawingColorRef.current,
          lineWidth: 2,
          lineStyle: "solid",
        });
        return;
      }

      if (nextPts.length < meta.clicks) {
        pendingPointsRef.current = nextPts;
        setDraftDrawing({
          id: "draft",
          type: tool,
          points: nextPts,
          color: drawingColorRef.current,
          lineWidth: 2,
          lineStyle: "solid",
        });
        return;
      }

      let finalPoints = nextPts;
      let posConfig: ChartDrawing["positionConfig"] | undefined;
      if ((tool === "long_position" || tool === "short_position") && nextPts.length === 2) {
        const isLong = tool === "long_position";
        const entry = nextPts[0].price;
        const rawSl = nextPts[1].price;
        const risk = Math.max(Math.abs(entry - rawSl), entry * 0.001);
        const effSl = isLong ? entry - risk : entry + risk;
        const effTp = isLong ? entry + risk * 2 : entry - risk * 2;
        const rightTime =
          nextPts[1].time > nextPts[0].time
            ? nextPts[1].time
            : nextPts[0].time + intervalSecRef.current * 12;
        finalPoints = [
          nextPts[0],
          { time: rightTime, price: effSl },
          { time: rightTime, price: effTp },
        ];
        posConfig = defaultPositionConfig(entry);
      }

      const newId = makeDrawingId();
      onAddDrawing({
        id: newId,
        type: tool,
        points: finalPoints,
        color: drawingColorRef.current,
        lineWidth: 2,
        lineStyle: "solid",
        positionConfig: posConfig,
      });
      if (
        !stayModeRef.current &&
        (tool === "long_position" ||
          tool === "short_position" ||
          tool === "measure" ||
          tool === "price_range" ||
          tool === "date_range")
      ) {
        onSelectDrawing(newId);
      }
      finishToolIfNeeded();
    };

    chart.subscribeCrosshairMove(handleCrosshair);
    chart.subscribeClick(handleClick);
    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshair);
      chart.unsubscribeClick(handleClick);
    };
  }, [overlayIndicators, coordToAnchor, onAddDrawing, onSelectDrawing, finishToolIfNeeded]);

  // Double-click finishes `path` tool
  const handleDoubleClick = useCallback(() => {
    if (activeToolRef.current === "path" && pendingPointsRef.current.length >= 2) {
      onAddDrawing({
        id: makeDrawingId(),
        type: "path",
        points: [...pendingPointsRef.current],
        color: drawingColorRef.current,
        lineWidth: 2,
        lineStyle: "solid",
      });
      finishToolIfNeeded();
    }
  }, [onAddDrawing, finishToolIfNeeded]);

  // Freehand `brush` pointer drag handlers (works on both mouse & touch)
  const handleBrushDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unavailable
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const anchor = coordToAnchor(e.clientX - rect.left, e.clientY - rect.top);
    if (!anchor) return;
    isBrushingRef.current = true;
    brushPointsRef.current = [anchor];
    setDraftDrawing({
      id: "draft",
      type: "brush",
      points: [anchor],
      color: drawingColorRef.current,
      lineWidth: 2,
      lineStyle: "solid",
    });
  };

  const handleBrushMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isBrushingRef.current) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const anchor = coordToAnchor(e.clientX - rect.left, e.clientY - rect.top);
    if (!anchor) return;
    const pts = [...brushPointsRef.current, anchor];
    brushPointsRef.current = pts;
    setDraftDrawing({
      id: "draft",
      type: "brush",
      points: pts,
      color: drawingColorRef.current,
      lineWidth: 2,
      lineStyle: "solid",
    });
  };

  const handleBrushUp = () => {
    if (!isBrushingRef.current) return;
    isBrushingRef.current = false;
    const pts = brushPointsRef.current;
    brushPointsRef.current = [];
    if (pts.length >= 2) {
      onAddDrawing({
        id: makeDrawingId(),
        type: "brush",
        points: pts,
        color: drawingColorRef.current,
        lineWidth: 2,
        lineStyle: "solid",
      });
    }
    finishToolIfNeeded();
  };

  const finishPathDrawing = () => {
    if (activeToolRef.current === "path" && pendingPointsRef.current.length >= 2) {
      onAddDrawing({
        id: makeDrawingId(),
        type: "path",
        points: [...pendingPointsRef.current],
        color: drawingColorRef.current,
        lineWidth: 2,
        lineStyle: "solid",
      });
      finishToolIfNeeded();
    }
  };

  const cancelActiveDrawing = () => {
    pendingPointsRef.current = [];
    isBrushingRef.current = false;
    brushPointsRef.current = [];
    setDraftDrawing(null);
    onToolComplete();
  };

  const submitTextModal = () => {
    if (!textModal) return;
    const clean = textValue.trim() || (textModal.type === "callout" ? "Callout" : "Note");
    onAddDrawing({
      id: makeDrawingId(),
      type: textModal.type,
      points: textModal.points,
      color: textModal.color,
      lineWidth: 2,
      lineStyle: "solid",
      text: clean,
    });
    setTextModal(null);
    finishToolIfNeeded();
  };

  // Projected Pine v6 boxes, lines, labels
  const projectedPine = useMemo(() => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (
      !chart ||
      !main ||
      (overlayDrawings.boxes.length === 0 &&
        overlayDrawings.lines.length === 0 &&
        overlayDrawings.labels.length === 0)
    ) {
      return { boxes: [], lines: [], labels: [] };
    }
    void drawTick;
    const ts = chart.timeScale();

    const boxes = overlayDrawings.boxes
      .map((b) => {
        const x1 = ts.logicalToCoordinate(b.left as Logical);
        const x2 = ts.logicalToCoordinate(b.right as Logical);
        const y1 = main.priceToCoordinate(b.top);
        const y2 = main.priceToCoordinate(b.bottom);
        if (x1 === null || x2 === null || y1 === null || y2 === null) return null;
        return {
          ...b,
          sx: Math.min(Number(x1), Number(x2)),
          sy: Math.min(Number(y1), Number(y2)),
          sw: Math.max(1, Math.abs(Number(x2) - Number(x1))),
          sh: Math.max(1, Math.abs(Number(y2) - Number(y1))),
        };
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

  // Wrap projectAnchor with drawTick dependency so pan/zoom/resize re-projects user drawings
  const projectDrawingPoint = useCallback(
    (anchor: DrawingAnchor) => {
      void drawTick;
      return projectAnchor(anchor);
    },
    [projectAnchor, drawTick]
  );

  const candleChange =
    displayOhlc && displayOhlc.open > 0
      ? ((displayOhlc.close - displayOhlc.open) / displayOhlc.open) * 100
      : null;

  const activeToolHint = activeTool !== "cursor" ? `${TOOL_META[activeTool].label}: ${TOOL_META[activeTool].hint}` : null;

  return (
    <div className="tv-chart-workspace">
      <div className="tv-main-chart-wrap" onDoubleClick={handleDoubleClick}>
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

        {/* Status / Loading / Error / Tool hint overlays */}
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
        {activeToolHint && (
          <div className="tv-tool-hint">
            <span className="tv-tool-hint-text">
              {activeToolHint}
              {activeTool !== "cursor" && TOOL_META[activeTool].clicks > 1 && pendingPointsRef.current.length > 0
                ? ` (${pendingPointsRef.current.length}/${TOOL_META[activeTool].clicks})`
                : ""}
            </span>
            {activeTool === "path" && pendingPointsRef.current.length >= 2 && (
              <button
                type="button"
                className="tv-tool-hint-btn done"
                onClick={finishPathDrawing}
              >
                Done
              </button>
            )}
            <button
              type="button"
              className="tv-tool-hint-btn"
              onClick={cancelActiveDrawing}
              aria-label="Cancel drawing tool"
            >
              Cancel
            </button>
          </div>
        )}

        <div
          ref={containerRef}
          className={`tv-main-canvas ${activeTool !== "cursor" ? "drawing-cursor" : ""}`}
        />

        {/* Freehand brush capture layer */}
        {activeTool === "brush" && (
          <div
            className="tv-brush-capture"
            style={{ touchAction: "none" }}
            onPointerDown={handleBrushDown}
            onPointerMove={handleBrushMove}
            onPointerUp={handleBrushUp}
            onPointerCancel={handleBrushUp}
          />
        )}

        {/* User TradingView Drawings SVG Layer */}
        <DrawingOverlay
          drawings={drawings}
          draftDrawing={draftDrawing}
          hidden={drawingsHidden}
          locked={drawingsLocked}
          interactive={activeTool === "cursor"}
          selectedId={selectedDrawingId}
          chartWidth={chartSize.w}
          chartHeight={chartSize.h}
          intervalSeconds={INTERVAL_SECONDS[interval]}
          candles={simpleCandles}
          lastPrice={lastPrice}
          projectPoint={projectDrawingPoint}
          coordToAnchor={coordToAnchor}
          onSelect={onSelectDrawing}
          onUpdate={onUpdateDrawing}
          onDuplicate={onDuplicateDrawing}
          onDelete={onDeleteDrawing}
          onOpenPositionSettings={openPositionSettings}
        />

        {/* Position Alert Toast */}
        {alertToast && (
          <div className="tv-alert-toast" role="alert">
            <span>{alertToast}</span>
            <button type="button" className="tv-tiny-btn" onClick={() => setAlertToast(null)} aria-label="Dismiss">
              <X size={13} />
            </button>
          </div>
        )}

        {/* Position Settings & Unified Alert Modal */}
        <PositionSettingsModal
          drawing={posSettingsDrawing}
          initialTab={posSettingsTarget?.tab ?? "inputs"}
          candles={simpleCandles}
          lastPrice={lastPrice}
          intervalSeconds={INTERVAL_SECONDS[interval]}
          onSave={onUpdateDrawing}
          onClose={() => setPosSettingsTarget(null)}
        />

        {/* Synchronized Pine v6 drawing overlay (boxes, lines, labels) */}
        {(projectedPine.boxes.length > 0 ||
          projectedPine.lines.length > 0 ||
          projectedPine.labels.length > 0) && (
          <svg className="tv-pine-svg-overlay" aria-hidden="true">
            {projectedPine.boxes.map((b) => (
              <g key={b.id}>
                <rect
                  x={b.sx} y={b.sy} width={b.sw} height={b.sh}
                  fill={b.bgColor} stroke={b.borderColor} strokeWidth={1}
                />
                {b.text && (
                  <text
                    x={b.textHAlign === "right" ? b.sx + b.sw - 5 : b.textHAlign === "left" ? b.sx + 5 : b.sx + b.sw / 2}
                    y={b.sy + b.sh / 2 + 3}
                    fill={b.textColor} fontSize={10} fontWeight={600}
                    textAnchor={b.textHAlign === "right" ? "end" : b.textHAlign === "left" ? "start" : "middle"}
                  >
                    {b.text}
                  </text>
                )}
              </g>
            ))}
            {projectedPine.lines.map((l) => (
              <line
                key={l.id}
                x1={l.sx1} y1={l.sy1} x2={l.sx2} y2={l.sy2}
                stroke={l.color} strokeWidth={l.width}
                strokeDasharray={l.style === "dashed" ? "6,4" : l.style === "dotted" ? "2,3" : undefined}
              />
            ))}
            {projectedPine.labels.map((lb) => {
              const w = Math.max(30, lb.text.length * 6.2 + 12);
              const isLeft = lb.style === "left";
              const rx = isLeft ? lb.sx + 2 : lb.sx - w / 2;
              const ry = lb.style === "up" ? lb.sy + 4 : lb.style === "down" ? lb.sy - 20 : lb.sy - 9;
              return (
                <g key={lb.id}>
                  <rect x={rx} y={ry} width={w} height={17} rx={3} fill={lb.color} />
                  <text x={rx + w / 2} y={ry + 12} fill={lb.textColor} fontSize={9.5} fontWeight={700} textAnchor="middle">
                    {lb.text}
                  </text>
                </g>
              );
            })}
          </svg>
        )}

        {/* Inline text/callout annotation prompt */}
        {textModal && (
          <div className="tv-modal-backdrop" onClick={() => setTextModal(null)}>
            <div className="tv-modal tv-text-prompt" onClick={(e) => e.stopPropagation()}>
              <div className="tv-modal-header">
                <h3>{textModal.type === "callout" ? "Add Callout Text" : "Add Text Note"}</h3>
                <button type="button" className="tv-icon-btn" onClick={() => setTextModal(null)}>
                  <X size={16} />
                </button>
              </div>
              <div className="tv-settings-body">
                <input
                  ref={textInputRef}
                  type="text"
                  value={textValue}
                  onChange={(e) => setTextValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submitTextModal();
                    if (e.key === "Escape") setTextModal(null);
                  }}
                  placeholder="Enter annotation text..."
                  className="tv-text-prompt-input"
                />
              </div>
              <div className="tv-modal-footer">
                <span />
                <div className="tv-modal-footer-right">
                  <button type="button" className="tv-btn tv-btn-ghost" onClick={() => setTextModal(null)}>
                    Cancel
                  </button>
                  <button type="button" className="tv-btn tv-btn-primary" onClick={submitTextModal}>
                    Add
                  </button>
                </div>
              </div>
            </div>
          </div>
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
