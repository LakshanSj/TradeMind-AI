import type { DrawingTool } from "./market.ts";

export interface DrawingAnchor {
  time: number; // Unix seconds
  price: number;
}

export type DrawingLineStyle = "solid" | "dashed" | "dotted";

export interface PositionConfig {
  // Inputs tab
  accountSize: number;
  riskMode: "percent" | "currency";
  riskValue: number;
  lotSize: number;
  leverage: number;
  pointValue: number;
  tickSize: number;
  qtyPrecision: number;

  // Style & display tab
  showLines: boolean;
  stopColor: string;
  targetColor: string;
  showText: boolean;
  showPriceLabels: boolean;
  showStats: boolean;
  alwaysShowStats: boolean;
  compactStats: boolean;

  // Single unified alert watching Entry, SL, and TP together
  alertEnabled: boolean;
  alertMessage?: string;
  alertTriggered?: "entry" | "tp" | "sl" | null;
}

export function defaultTickSize(entryPrice: number): number {
  const abs = Math.abs(entryPrice);
  if (abs >= 1000) return 0.1;
  if (abs >= 100) return 0.01;
  if (abs >= 1) return 0.001;
  return 0.0001;
}

export function defaultPositionConfig(entryPrice: number): PositionConfig {
  return {
    accountSize: 10000,
    riskMode: "percent",
    riskValue: 1,
    lotSize: 1,
    leverage: 10,
    pointValue: 1,
    tickSize: defaultTickSize(entryPrice),
    qtyPrecision: 3,
    showLines: true,
    stopColor: "#f23645",
    targetColor: "#089981",
    showText: true,
    showPriceLabels: true,
    showStats: false,
    alwaysShowStats: false,
    compactStats: true,
    alertEnabled: false,
    alertMessage: "",
    alertTriggered: null,
  };
}

export interface ChartDrawing {
  id: string;
  type: Exclude<DrawingTool, "cursor">;
  points: DrawingAnchor[];
  color: string;
  lineWidth: number;
  lineStyle: DrawingLineStyle;
  text?: string;
  fillOpacity?: number;
  positionConfig?: PositionConfig;
}

export const DRAWING_COLORS = [
  "#2962ff",
  "#089981",
  "#f23645",
  "#ff9800",
  "#fdd835",
  "#9c27b0",
  "#00bcd4",
  "#d1d4dc",
] as const;

export interface ToolMeta {
  label: string;
  clicks: number; // 0 = freehand/multi-click
  hint: string;
}

export const TOOL_META: Record<Exclude<DrawingTool, "cursor">, ToolMeta> = {
  trendline: { label: "Trend Line", clicks: 2, hint: "Click start and end points" },
  ray: { label: "Ray", clicks: 2, hint: "Click origin and direction point" },
  extended: { label: "Extended Line", clicks: 2, hint: "Click two points to extend both ways" },
  hline: { label: "Horizontal Line", clicks: 1, hint: "Click to place horizontal line" },
  hray: { label: "Horizontal Ray", clicks: 1, hint: "Click start of horizontal ray" },
  vline: { label: "Vertical Line", clicks: 1, hint: "Click to place vertical line" },
  channel: { label: "Parallel Channel", clicks: 3, hint: "Click baseline (2 pts), then channel width" },
  fib_retracement: { label: "Fib Retracement", clicks: 2, hint: "Click swing high/low and opposite point" },
  fib_extension: { label: "Trend-Based Fib Extension", clicks: 3, hint: "Click A, B, and retracement point C" },
  rectangle: { label: "Rectangle", clicks: 2, hint: "Click opposite corners" },
  ellipse: { label: "Ellipse / Circle", clicks: 2, hint: "Click bounding box corners" },
  triangle: { label: "Triangle", clicks: 3, hint: "Click 3 triangle vertices" },
  arrow: { label: "Arrow", clicks: 2, hint: "Click tail and arrowhead" },
  brush: { label: "Brush", clicks: 0, hint: "Drag to draw freehand" },
  path: { label: "Path", clicks: 0, hint: "Click points; double-click or Enter to finish" },
  text: { label: "Text Note", clicks: 1, hint: "Click where to place text" },
  callout: { label: "Callout", clicks: 2, hint: "Click anchor, then text position" },
  price_label: { label: "Price Label", clicks: 1, hint: "Click to drop a price label" },
  long_position: { label: "Long Position (R:R)", clicks: 2, hint: "Click entry & stop-loss, then drag TP/SL/Entry handles freely" },
  short_position: { label: "Short Position (R:R)", clicks: 2, hint: "Click entry & stop-loss, then drag TP/SL/Entry handles freely" },
  price_range: { label: "Price Range", clicks: 2, hint: "Click start and end price" },
  date_range: { label: "Date Range", clicks: 2, hint: "Click start and end bar" },
  measure: { label: "Measure / Ruler", clicks: 2, hint: "Click start and end point to measure" },
};
