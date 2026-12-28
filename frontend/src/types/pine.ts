export type PineInputType = "int" | "float" | "bool" | "string" | "source" | "color";

export interface SavedIndicator {
  id: string;
  name: string;
  short_name: string;
  description: string;
  code: string;
  overlay: boolean;
  is_builtin: boolean;
  created_at: string;
  updated_at: string;
  localOnly?: boolean;
}

export interface PineInputDef {
  id: string;
  type: PineInputType;
  title: string;
  defval: string | number | boolean;
  minval?: number;
  maxval?: number;
  step?: number;
  options?: string[];
  group?: string;
}

export interface PinePlotPoint {
  time: number; // Unix seconds (UTCTimestamp compatible)
  value: number | null;
  color?: string;
}

export type PinePlotStyle =
  | "line"
  | "stepline"
  | "histogram"
  | "columns"
  | "area"
  | "circles"
  | "cross"
  | "linebr";

export interface PinePlotOutput {
  id: string;
  title: string;
  style: PinePlotStyle;
  color: string;
  linewidth: number;
  points: PinePlotPoint[];
}

export interface PineHLineOutput {
  id: string;
  price: number;
  title: string;
  color: string;
  linestyle: "solid" | "dashed" | "dotted";
  linewidth: number;
}

export interface PineFillOutput {
  id: string;
  plot1Id: string;
  plot2Id: string;
  color: string;
  title?: string;
}

export interface PineMarkerOutput {
  time: number; // Unix seconds
  position: "aboveBar" | "belowBar" | "inBar";
  shape: "arrowUp" | "arrowDown" | "circle" | "square";
  color: string;
  text: string;
  size: "tiny" | "small" | "normal" | "large";
}

export interface PineBarColorPoint {
  time: number; // Unix seconds
  color: string;
}

export interface PineBgColorPoint {
  time: number; // Unix seconds
  color: string;
}

export interface PineDiagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  line?: number;
  col?: number;
}

export interface PineExecutionResult {
  ok: boolean;
  title: string;
  shortTitle: string;
  overlay: boolean;
  plots: PinePlotOutput[];
  hlines: PineHLineOutput[];
  fills: PineFillOutput[];
  markers: PineMarkerOutput[];
  barColors: PineBarColorPoint[];
  bgColors: PineBgColorPoint[];
  inputs: PineInputDef[];
  diagnostics: PineDiagnostic[];
  executionMs: number;
  barCount: number;
}

export interface PineCandle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface PineContext {
  symbol: string;
  interval: string;
}

export interface ActiveChartIndicator {
  instanceId: string;
  indicatorId: string;
  name: string;
  code: string;
  visible: boolean;
  inputOverrides: Record<string, string | number | boolean>;
  result: PineExecutionResult | null;
}

export interface BuiltinIndicatorDef {
  id: string;
  name: string;
  short_name: string;
  description: string;
  category: "Trend" | "Momentum" | "Volatility" | "Volume" | "Signals";
  overlay: boolean;
  code: string;
}
