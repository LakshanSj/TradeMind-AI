import type {
  PineBarColorPoint,
  PineBgColorPoint,
  PineCandle,
  PineContext,
  PineDiagnostic,
  PineExecutionResult,
  PineFillOutput,
  PineHLineOutput,
  PineInputDef,
  PineMarkerOutput,
  PinePlotOutput,
  PinePlotStyle,
} from "../types/pine.ts";
import { PINE_COLORS, parsePineColor, pineColorNew, pineColorRgb } from "./colors.ts";
import { tokenize, PineSyntaxError } from "./lexer.ts";
import {
  parsePine,
  type CallArg,
  type CallExpr,
  type Expr,
  type FuncDefStmt,
  type Program,
  type Stmt,
} from "./parser.ts";
import * as ta from "./ta.ts";

const MAX_EXECUTION_MS = 2500;
const MAX_LOOP_ITERATIONS_PER_BAR = 10_000;
const MAX_CALL_DEPTH = 32;

const NA_SENTINEL = Symbol("pine_na");
type NaValue = typeof NA_SENTINEL;

interface PlotHandle {
  __handle: "plot" | "hline";
  id: string;
}

interface PineArray {
  __pineArray: true;
  items: PineValue[];
}

type PineValue = number | string | boolean | NaValue | PlotHandle | PineArray | PineValue[];

class BreakSignal {}
class ContinueSignal {}

class PineRuntimeError extends Error {
  line?: number;
  col?: number;
  constructor(message: string, line?: number, col?: number) {
    super(message);
    this.name = "PineRuntimeError";
    this.line = line;
    this.col = col;
  }
}

interface Scope {
  vars: Map<string, PineValue>;
  parent: Scope | null;
}

function isNa(v: PineValue | undefined): boolean {
  return v === undefined || v === NA_SENTINEL || (typeof v === "number" && Number.isNaN(v));
}

function toNum(v: PineValue | undefined): number {
  if (isNa(v)) return NaN;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

function toBool(v: PineValue | undefined): boolean {
  if (isNa(v)) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0 && !Number.isNaN(v);
  if (typeof v === "string") return v.length > 0;
  return false;
}

function toStr(v: PineValue | undefined): string {
  if (isNa(v)) return "NaN";
  if (typeof v === "string") return v;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "NaN";
    return String(Number(v.toFixed(6)));
  }
  if (typeof v === "boolean") return v ? "true" : "false";
  return "";
}

function isPlotHandle(v: PineValue | undefined): v is PlotHandle {
  return typeof v === "object" && v !== null && "__handle" in v;
}

function isPineArray(v: PineValue | undefined): v is PineArray {
  return typeof v === "object" && v !== null && "__pineArray" in v;
}

const ENUM_MAP: Record<string, Record<string, string>> = {
  plot: {
    style_line: "line",
    style_stepline: "stepline",
    style_stepline_diamond: "stepline",
    style_histogram: "histogram",
    style_columns: "columns",
    style_area: "area",
    style_areabr: "area",
    style_circles: "circles",
    style_cross: "cross",
    style_linebr: "linebr",
  },
  hline: {
    style_solid: "solid",
    style_dashed: "dashed",
    style_dotted: "dotted",
  },
  shape: {
    xcross: "cross",
    cross: "cross",
    circle: "circle",
    triangleup: "arrowUp",
    triangledown: "arrowDown",
    flag: "square",
    arrowup: "arrowUp",
    arrowdown: "arrowDown",
    square: "square",
    diamond: "circle",
    labelup: "arrowUp",
    labeldown: "arrowDown",
  },
  location: {
    abovebar: "aboveBar",
    belowbar: "belowBar",
    top: "aboveBar",
    bottom: "belowBar",
    absolute: "inBar",
  },
  size: {
    auto: "small",
    tiny: "tiny",
    small: "small",
    normal: "normal",
    large: "large",
    huge: "large",
  },
  display: {
    all: "all",
    none: "none",
    data_window: "all",
    price_scale: "all",
    status_line: "all",
    pane: "all",
  },
  color: PINE_COLORS,
  strategy: {
    long: "long",
    short: "short",
    percent_of_equity: "percent_of_equity",
    fixed: "fixed",
    cash: "cash",
  },
  position: {
    top_right: "top_right",
    top_left: "top_left",
    bottom_right: "bottom_right",
    bottom_left: "bottom_left",
    middle_center: "middle_center",
    top_center: "top_center",
    bottom_center: "bottom_center",
    middle_left: "middle_left",
    middle_right: "middle_right",
  },
  xloc: { bar_index: "bar_index", bar_time: "bar_time" },
  yloc: { price: "price", abovebar: "aboveBar", belowbar: "belowBar" },
  extend: { none: "none", right: "right", left: "left", both: "both" },
  format: { inherit: "inherit", price: "price", volume: "volume", percent: "percent" },
  text: { align_left: "left", align_center: "center", align_right: "right" },
};

const SOURCE_NAMES = new Set(["open", "high", "low", "close", "volume", "hl2", "hlc3", "ohlc4", "hlcc4"]);

const LEGACY_TA_ALIASES = new Set([
  "sma",
  "ema",
  "rma",
  "wma",
  "vwma",
  "hma",
  "alma",
  "swma",
  "vwap",
  "tr",
  "atr",
  "rsi",
  "macd",
  "bb",
  "bbw",
  "kc",
  "stoch",
  "cci",
  "mfi",
  "mom",
  "roc",
  "cmo",
  "wpr",
  "tsi",
  "dmi",
  "supertrend",
  "stdev",
  "variance",
  "highest",
  "lowest",
  "highestbars",
  "lowestbars",
  "pivothigh",
  "pivotlow",
  "sar",
  "obv",
  "change",
  "crossover",
  "crossunder",
  "cross",
  "rising",
  "falling",
  "valuewhen",
  "barssince",
  "cum",
  "linreg",
  "median",
]);

interface SeriesBufferState {
  // Stores full series arrays computed lazily per call-site
  inputs: Map<number, number[]>;
  cache?: Map<string, number[] | number[][] | boolean[]>;
  lastBar?: number;
}

class PineInterpreter {
  private candles: PineCandle[];
  private context: PineContext;
  private inputOverrides: Record<string, string | number | boolean>;

  // Built-in series
  private openS: number[];
  private highS: number[];
  private lowS: number[];
  private closeS: number[];
  private volumeS: number[];
  private hl2S: number[];
  private hlc3S: number[];
  private ohlc4S: number[];
  private hlcc4S: number[];
  private timeS: number[];

  // Execution state
  private barIndex = 0;
  private startMs = 0;
  private loopCounter = 0;
  private callDepth = 0;

  // Persistent storage
  private nodeHistory = new Map<number, PineValue[]>();
  private varHistory = new Map<string, PineValue[]>();
  private persistentVars = new Map<string, PineValue>();
  private userFuncs = new Map<string, FuncDefStmt>();
  private callBuffers = new Map<string, SeriesBufferState>();
  private inputMap = new Map<string, PineInputDef>();

  // Outputs
  private title = "Pine Indicator";
  private shortTitle = "";
  private overlay = true;
  private plots: PinePlotOutput[] = [];
  private plotIndexByKey = new Map<string, number>();
  private hlines: PineHLineOutput[] = [];
  private hlineIndexByKey = new Map<string, number>();
  private fills: PineFillOutput[] = [];
  private fillKeys = new Set<string>();
  private markers: PineMarkerOutput[] = [];
  private barColors = new Map<number, string>();
  private bgColors = new Map<number, string>();
  private diagnostics: PineDiagnostic[] = [];
  private warnedFeatures = new Set<string>();

  private globalScope: Scope = { vars: new Map(), parent: null };

  constructor(
    candles: PineCandle[],
    inputOverrides: Record<string, string | number | boolean>,
    context: PineContext
  ) {
    this.candles = candles;
    this.inputOverrides = inputOverrides;
    this.context = context;

    this.openS = candles.map((c) => c.open);
    this.highS = candles.map((c) => c.high);
    this.lowS = candles.map((c) => c.low);
    this.closeS = candles.map((c) => c.close);
    this.volumeS = candles.map((c) => c.volume);
    this.hl2S = candles.map((c) => (c.high + c.low) / 2);
    this.hlc3S = candles.map((c) => (c.high + c.low + c.close) / 3);
    this.ohlc4S = candles.map((c) => (c.open + c.high + c.low + c.close) / 4);
    this.hlcc4S = candles.map((c) => (c.high + c.low + c.close + c.close) / 4);
    this.timeS = candles.map((c) => c.time);
  }

  private warnOnce(key: string, message: string, line?: number): void {
    if (this.warnedFeatures.has(key)) return;
    this.warnedFeatures.add(key);
    this.diagnostics.push({ severity: "warning", message, line });
  }

  private checkTimeout(): void {
    if (performance.now() - this.startMs > MAX_EXECUTION_MS) {
      throw new PineRuntimeError(`Execution timed out (exceeded ${MAX_EXECUTION_MS}ms limit)`);
    }
  }

  execute(program: Program): PineExecutionResult {
    this.startMs = performance.now();
    const n = this.candles.length;

    if (n === 0) {
      return {
        ok: true,
        title: this.title,
        shortTitle: this.shortTitle,
        overlay: this.overlay,
        plots: [],
        hlines: [],
        fills: [],
        markers: [],
        barColors: [],
        bgColors: [],
        inputs: [],
        diagnostics: [{ severity: "info", message: "No candles available to evaluate." }],
        executionMs: Number((performance.now() - this.startMs).toFixed(2)),
        barCount: 0,
      };
    }

    try {
      for (let i = 0; i < n; i++) {
        this.barIndex = i;
        this.loopCounter = 0;
        if (i % 50 === 0) this.checkTimeout();

        // Reset bar scope, keeping persistent `var` values
        this.globalScope = { vars: new Map(this.persistentVars), parent: null };

        for (const stmt of program.body) {
          this.execStmt(stmt, this.globalScope);
        }
      }

      // Sort markers ascending by time (required by Lightweight Charts)
      this.markers.sort((a, b) => a.time - b.time);

      const barColorsOut: PineBarColorPoint[] = Array.from(this.barColors.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([time, color]) => ({ time, color }));

      const bgColorsOut: PineBgColorPoint[] = Array.from(this.bgColors.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([time, color]) => ({ time, color }));

      return {
        ok: true,
        title: this.title,
        shortTitle: this.shortTitle || this.title,
        overlay: this.overlay,
        plots: this.plots,
        hlines: this.hlines,
        fills: this.fills,
        markers: this.markers,
        barColors: barColorsOut,
        bgColors: bgColorsOut,
        inputs: Array.from(this.inputMap.values()),
        diagnostics: this.diagnostics,
        executionMs: Number((performance.now() - this.startMs).toFixed(2)),
        barCount: n,
      };
    } catch (err) {
      const e = err instanceof PineRuntimeError ? err : new PineRuntimeError(err instanceof Error ? err.message : String(err));
      this.diagnostics.push({
        severity: "error",
        message: e.message,
        line: e.line,
        col: e.col,
      });
      return {
        ok: false,
        title: this.title,
        shortTitle: this.shortTitle || this.title,
        overlay: this.overlay,
        plots: this.plots,
        hlines: this.hlines,
        fills: this.fills,
        markers: this.markers,
        barColors: [],
        bgColors: [],
        inputs: Array.from(this.inputMap.values()),
        diagnostics: this.diagnostics,
        executionMs: Number((performance.now() - this.startMs).toFixed(2)),
        barCount: n,
      };
    }
  }

  private getCallSiteKey(nodeId: number): string {
    return `${nodeId}:${this.callDepth}`;
  }

  private recordVar(name: string, val: PineValue): void {
    let hist = this.varHistory.get(name);
    if (!hist) {
      hist = new Array<PineValue>(this.barIndex + 1).fill(NA_SENTINEL);
      this.varHistory.set(name, hist);
    }
    hist[this.barIndex] = val;
  }

  private lookupVar(name: string, scope: Scope): PineValue | undefined {
    let curr: Scope | null = scope;
    while (curr) {
      if (curr.vars.has(name)) return curr.vars.get(name);
      curr = curr.parent;
    }
    return undefined;
  }

  private setExistingVar(name: string, val: PineValue, scope: Scope): void {
    let curr: Scope | null = scope;
    while (curr) {
      if (curr.vars.has(name)) {
        curr.vars.set(name, val);
        if (this.persistentVars.has(name)) {
          this.persistentVars.set(name, val);
        }
        if (curr === this.globalScope) this.recordVar(name, val);
        return;
      }
      curr = curr.parent;
    }
    scope.vars.set(name, val);
    if (this.persistentVars.has(name)) this.persistentVars.set(name, val);
    if (scope === this.globalScope) this.recordVar(name, val);
  }

  private getBuiltinSeries(name: string): number[] | null {
    switch (name) {
      case "open": return this.openS;
      case "high": return this.highS;
      case "low": return this.lowS;
      case "close": return this.closeS;
      case "volume": return this.volumeS;
      case "hl2": return this.hl2S;
      case "hlc3": return this.hlc3S;
      case "ohlc4": return this.ohlc4S;
      case "hlcc4": return this.hlcc4S;
      case "time": return this.timeS;
      default: return null;
    }
  }

  private getBuiltinValue(name: string): PineValue | undefined {
    const i = this.barIndex;
    switch (name) {
      case "open": return this.openS[i];
      case "high": return this.highS[i];
      case "low": return this.lowS[i];
      case "close": return this.closeS[i];
      case "volume": return this.volumeS[i];
      case "hl2": return this.hl2S[i];
      case "hlc3": return this.hlc3S[i];
      case "ohlc4": return this.ohlc4S[i];
      case "hlcc4": return this.hlcc4S[i];
      case "time": return this.timeS[i] * 1000;
      case "bar_index": return i;
      case "last_bar_index": return this.candles.length - 1;
      default: return undefined;
    }
  }

  private execBlock(stmts: Stmt[], scope: Scope): PineValue {
    let last: PineValue = NA_SENTINEL;
    for (const s of stmts) {
      last = this.execStmt(s, scope);
    }
    return last;
  }

  private execStmt(stmt: Stmt, scope: Scope): PineValue {
    switch (stmt.kind) {
      case "FuncDef":
        if (this.barIndex === 0) {
          this.userFuncs.set(stmt.name, stmt);
        }
        return NA_SENTINEL;

      case "VarDecl": {
        if (stmt.persistent) {
          if (this.persistentVars.has(stmt.name)) {
            const existing = this.persistentVars.get(stmt.name)!;
            scope.vars.set(stmt.name, existing);
            if (scope === this.globalScope) this.recordVar(stmt.name, existing);
            return existing;
          }
          const val = this.evalExpr(stmt.value, scope);
          this.persistentVars.set(stmt.name, val);
          scope.vars.set(stmt.name, val);
          if (scope === this.globalScope) this.recordVar(stmt.name, val);
          return val;
        }
        const val = this.evalExpr(stmt.value, scope);
        scope.vars.set(stmt.name, val);
        if (scope === this.globalScope) this.recordVar(stmt.name, val);
        return val;
      }

      case "TupleDecl": {
        const val = this.evalExpr(stmt.value, scope);
        const arr: PineValue[] = Array.isArray(val) ? val : [val];
        for (let k = 0; k < stmt.names.length; k++) {
          const name = stmt.names[k];
          if (name === "na" || name === "_") continue;
          const item = k < arr.length ? arr[k] : NA_SENTINEL;
          scope.vars.set(name, item);
          if (scope === this.globalScope) this.recordVar(name, item);
        }
        return val;
      }

      case "Assign": {
        const rhs = this.evalExpr(stmt.value, scope);
        let nextVal: PineValue = rhs;
        if (stmt.op !== ":=") {
          const prev = this.lookupVar(stmt.name, scope);
          const a = toNum(prev);
          const b = toNum(rhs);
          if (stmt.op === "+=") {
            if (typeof prev === "string" || typeof rhs === "string") nextVal = toStr(prev) + toStr(rhs);
            else nextVal = Number.isNaN(a) || Number.isNaN(b) ? NA_SENTINEL : a + b;
          } else if (stmt.op === "-=") nextVal = Number.isNaN(a) || Number.isNaN(b) ? NA_SENTINEL : a - b;
          else if (stmt.op === "*=") nextVal = Number.isNaN(a) || Number.isNaN(b) ? NA_SENTINEL : a * b;
          else if (stmt.op === "/=") nextVal = Number.isNaN(a) || Number.isNaN(b) || b === 0 ? NA_SENTINEL : a / b;
        }
        this.setExistingVar(stmt.name, nextVal, scope);
        return nextVal;
      }

      case "For": {
        const start = Math.floor(toNum(this.evalExpr(stmt.start, scope)));
        const end = Math.floor(toNum(this.evalExpr(stmt.end, scope)));
        let step = stmt.step ? toNum(this.evalExpr(stmt.step, scope)) : start <= end ? 1 : -1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(step) || step === 0) {
          return NA_SENTINEL;
        }
        let last: PineValue = NA_SENTINEL;
        const loopScope: Scope = { vars: new Map(), parent: scope };
        const dir = step > 0 ? 1 : -1;
        for (let i = start; dir > 0 ? i <= end : i >= end; i += step) {
          this.loopCounter++;
          if (this.loopCounter > MAX_LOOP_ITERATIONS_PER_BAR) {
            throw new PineRuntimeError(
              `Loop iteration limit exceeded (${MAX_LOOP_ITERATIONS_PER_BAR} per bar)`,
              stmt.line,
              stmt.col
            );
          }
          loopScope.vars.set(stmt.varName, i);
          try {
            last = this.execBlock(stmt.body, loopScope);
          } catch (sig) {
            if (sig instanceof BreakSignal) break;
            if (sig instanceof ContinueSignal) continue;
            throw sig;
          }
        }
        return last;
      }

      case "While": {
        let last: PineValue = NA_SENTINEL;
        const loopScope: Scope = { vars: new Map(), parent: scope };
        while (toBool(this.evalExpr(stmt.condition, scope))) {
          this.loopCounter++;
          if (this.loopCounter > MAX_LOOP_ITERATIONS_PER_BAR) {
            throw new PineRuntimeError(
              `While loop exceeded iteration limit (${MAX_LOOP_ITERATIONS_PER_BAR} per bar)`,
              stmt.line,
              stmt.col
            );
          }
          try {
            last = this.execBlock(stmt.body, loopScope);
          } catch (sig) {
            if (sig instanceof BreakSignal) break;
            if (sig instanceof ContinueSignal) continue;
            throw sig;
          }
        }
        return last;
      }

      case "Break":
        throw new BreakSignal();
      case "Continue":
        throw new ContinueSignal();
      case "ExprStmt":
        return this.evalExpr(stmt.expr, scope);
    }
  }

  private recordNode(nodeId: number, val: PineValue): PineValue {
    let hist = this.nodeHistory.get(nodeId);
    if (!hist) {
      hist = new Array<PineValue>(this.barIndex + 1).fill(NA_SENTINEL);
      this.nodeHistory.set(nodeId, hist);
    }
    hist[this.barIndex] = val;
    return val;
  }

  private evalExpr(expr: Expr, scope: Scope): PineValue {
    switch (expr.kind) {
      case "Number": return expr.value;
      case "String": return expr.value;
      case "Bool": return expr.value;
      case "Color": return expr.value;
      case "Na": return NA_SENTINEL;

      case "Ident": {
        const local = this.lookupVar(expr.name, scope);
        if (local !== undefined) return this.recordNode(expr.nodeId, local);
        const builtin = this.getBuiltinValue(expr.name);
        if (builtin !== undefined) return this.recordNode(expr.nodeId, builtin);
        return NA_SENTINEL;
      }

      case "Member": {
        const path = this.getDottedName(expr);
        if (path) {
          const [ns, prop] = path.split(".");
          if (path === "syminfo.ticker") return this.context.symbol;
          if (path === "syminfo.tickerid") return `BINANCE:${this.context.symbol}`;
          if (path === "syminfo.mintick") return 0.01;
          if (path === "timeframe.period") return this.context.interval;
          if (path === "timeframe.isintraday") return !["1d", "1w"].includes(this.context.interval);
          if (path === "timeframe.isdaily") return this.context.interval === "1d";
          if (path === "timeframe.isweekly") return this.context.interval === "1w";
          if (path === "barstate.islast") return this.barIndex === this.candles.length - 1;
          if (path === "barstate.isfirst") return this.barIndex === 0;
          if (path === "barstate.isconfirmed") return true;
          if (path === "barstate.isrealtime") return false;
          if (path === "barstate.ishistory") return true;
          if (path === "math.pi") return Math.PI;
          if (path === "math.e") return Math.E;
          if (path === "ta.tr") {
            const arr = this.getCachedSeries(expr.nodeId, "tr", () =>
              ta.tr(this.highS, this.lowS, this.closeS, true)
            ) as number[];
            return Number.isNaN(arr[this.barIndex]) ? NA_SENTINEL : arr[this.barIndex];
          }
          if (ENUM_MAP[ns] && ENUM_MAP[ns][prop] !== undefined) {
            return ENUM_MAP[ns][prop];
          }
        }
        return NA_SENTINEL;
      }

      case "Index": {
        const offsetRaw = toNum(this.evalExpr(expr.index, scope));
        const offset = Math.floor(offsetRaw);
        if (!Number.isFinite(offset) || offset < 0) return NA_SENTINEL;
        const targetIdx = this.barIndex - offset;
        if (targetIdx < 0) return NA_SENTINEL;

        if (expr.object.kind === "Ident") {
          const name = expr.object.name;
          const bSeries = this.getBuiltinSeries(name);
          if (bSeries) return bSeries[targetIdx];
          const vHist = this.varHistory.get(name);
          if (vHist && targetIdx < vHist.length) return vHist[targetIdx];
          const currentLocal = this.lookupVar(name, scope);
          if (currentLocal !== undefined && offset === 0) return currentLocal;
          return NA_SENTINEL;
        }

        // General expression history lookup (e.g. (close - open)[1])
        if (offset === 0) {
          return this.evalExpr(expr.object, scope);
        }
        const nHist = this.nodeHistory.get(expr.object.nodeId);
        if (nHist && targetIdx < nHist.length) return nHist[targetIdx];
        return NA_SENTINEL;
      }

      case "Unary": {
        const v = this.evalExpr(expr.operand, scope);
        if (expr.op === "not") return !toBool(v);
        const num = toNum(v);
        if (Number.isNaN(num)) return NA_SENTINEL;
        return expr.op === "-" ? -num : num;
      }

      case "Binary": {
        if (expr.op === "and") {
          const l = this.evalExpr(expr.left, scope);
          return toBool(l) && toBool(this.evalExpr(expr.right, scope));
        }
        if (expr.op === "or") {
          const l = this.evalExpr(expr.left, scope);
          return toBool(l) || toBool(this.evalExpr(expr.right, scope));
        }

        const lv = this.evalExpr(expr.left, scope);
        const rv = this.evalExpr(expr.right, scope);

        if (expr.op === "+") {
          if (typeof lv === "string" || typeof rv === "string") return toStr(lv) + toStr(rv);
          const a = toNum(lv);
          const b = toNum(rv);
          return this.recordNode(expr.nodeId, Number.isNaN(a) || Number.isNaN(b) ? NA_SENTINEL : a + b);
        }

        if (expr.op === "==" || expr.op === "!=") {
          let eq: boolean;
          if (isNa(lv) && isNa(rv)) eq = false;
          else if (typeof lv === "string" || typeof rv === "string") eq = lv === rv;
          else if (typeof lv === "boolean" && typeof rv === "boolean") eq = lv === rv;
          else eq = toNum(lv) === toNum(rv);
          return expr.op === "==" ? eq : !eq;
        }

        const a = toNum(lv);
        const b = toNum(rv);
        if (Number.isNaN(a) || Number.isNaN(b)) {
          if (expr.op === "<" || expr.op === "<=" || expr.op === ">" || expr.op === ">=") return false;
          return NA_SENTINEL;
        }
        let res: PineValue = NA_SENTINEL;
        switch (expr.op) {
          case "-": res = a - b; break;
          case "*": res = a * b; break;
          case "/": res = b === 0 ? NA_SENTINEL : a / b; break;
          case "%": res = b === 0 ? NA_SENTINEL : a % b; break;
          case "<": res = a < b; break;
          case "<=": res = a <= b; break;
          case ">": res = a > b; break;
          case ">=": res = a >= b; break;
        }
        return this.recordNode(expr.nodeId, res);
      }

      case "Ternary": {
        const cond = toBool(this.evalExpr(expr.condition, scope));
        const val = cond ? this.evalExpr(expr.consequent, scope) : this.evalExpr(expr.alternate, scope);
        return this.recordNode(expr.nodeId, val);
      }

      case "Tuple":
        return expr.elements.map((el) => this.evalExpr(el, scope));

      case "IfExpr": {
        const branchScope: Scope = { vars: new Map(), parent: scope };
        for (const br of expr.branches) {
          if (br.condition === null || toBool(this.evalExpr(br.condition, scope))) {
            return this.recordNode(expr.nodeId, this.execBlock(br.body, branchScope));
          }
        }
        return NA_SENTINEL;
      }

      case "SwitchExpr": {
        const subj = expr.subject ? this.evalExpr(expr.subject, scope) : null;
        const switchScope: Scope = { vars: new Map(), parent: scope };
        for (const cs of expr.cases) {
          if (cs.match === null) {
            return this.recordNode(expr.nodeId, this.execBlock(cs.body, switchScope));
          }
          const m = this.evalExpr(cs.match, scope);
          const matched = subj === null ? toBool(m) : m === subj || toNum(m) === toNum(subj);
          if (matched) {
            return this.recordNode(expr.nodeId, this.execBlock(cs.body, switchScope));
          }
        }
        return NA_SENTINEL;
      }

      case "Call": {
        const res = this.evalCall(expr, scope);
        return this.recordNode(expr.nodeId, res);
      }
    }
  }

  private getDottedName(expr: Expr): string | null {
    if (expr.kind === "Ident") return expr.name;
    if (expr.kind === "Member") {
      const left = this.getDottedName(expr.object);
      return left ? `${left}.${expr.property}` : null;
    }
    return null;
  }

  private resolveArgs(
    args: CallArg[],
    paramNames: string[],
    scope: Scope
  ): Map<string, PineValue> {
    const map = new Map<string, PineValue>();
    let posIdx = 0;
    for (const arg of args) {
      const val = this.evalExpr(arg.value, scope);
      if (arg.name) {
        map.set(arg.name, val);
      } else {
        const pName = paramNames[posIdx] ?? `__arg${posIdx}`;
        map.set(pName, val);
        posIdx++;
      }
    }
    return map;
  }

  private getCachedSeries(
    nodeId: number,
    cacheKey: string,
    compute: () => number[] | number[][] | boolean[]
  ): number[] | number[][] | boolean[] {
    const siteKey = this.getCallSiteKey(nodeId);
    let buf = this.callBuffers.get(siteKey);
    if (!buf) {
      buf = { inputs: new Map(), cache: new Map() };
      this.callBuffers.set(siteKey, buf);
    }
    let cached = buf.cache?.get(cacheKey);
    if (!cached) {
      cached = compute();
      buf.cache?.set(cacheKey, cached);
    }
    return cached;
  }

  // Record a scalar series argument at the current barIndex so nested `ta.*` works smoothly
  private pushInputSample(siteKey: string, argIdx: number, val: number): number[] {
    let buf = this.callBuffers.get(siteKey);
    if (!buf) {
      buf = { inputs: new Map() };
      this.callBuffers.set(siteKey, buf);
    }
    let arr = buf.inputs.get(argIdx);
    if (!arr) {
      arr = new Array<number>(this.candles.length).fill(NaN);
      buf.inputs.set(argIdx, arr);
    }
    arr[this.barIndex] = val;
    return arr;
  }

  private evalSeriesArg(arg: CallArg | undefined, siteKey: string, argIdx: number, scope: Scope): number[] {
    if (!arg) return new Array<number>(this.candles.length).fill(NaN);
    // Fast path: direct built-in series identifier (open, high, low, close, volume, hl2, hlc3, ohlc4)
    if (arg.value.kind === "Ident") {
      const b = this.getBuiltinSeries(arg.value.name);
      if (b) return b;
    }
    const v = toNum(this.evalExpr(arg.value, scope));
    return this.pushInputSample(siteKey, argIdx, v);
  }

  // Computes causal rolling value incrementally for expression-fed `ta.*` arguments
  private evalTaCall(fn: string, expr: CallExpr, scope: Scope): PineValue {
    const siteKey = this.getCallSiteKey(expr.nodeId);
    const args = expr.args;
    const i = this.barIndex;

    const getArgExpr = (idx: number, name?: string): CallArg | undefined => {
      if (name) {
        const named = args.find((a) => a.name === name);
        if (named) return named;
      }
      const positional = args.filter((a) => !a.name);
      return positional[idx];
    };

    const getNumArg = (idx: number, name: string | undefined, def: number): number => {
      const a = getArgExpr(idx, name);
      if (!a) return def;
      const v = toNum(this.evalExpr(a.value, scope));
      return Number.isFinite(v) ? v : def;
    };

    const isDirectBuiltin = (a: CallArg | undefined): boolean =>
      a !== undefined && a.value.kind === "Ident" && this.getBuiltinSeries(a.value.name) !== null;

    // Helper for single-source TA functions: fast cache if built-in series, else compute prefix slice up to current bar
    const singleSrcTa = (
      srcArg: CallArg | undefined,
      key: string,
      computeFull: (s: number[]) => number[]
    ): PineValue => {
      if (isDirectBuiltin(srcArg)) {
        const src = this.getBuiltinSeries((srcArg!.value as { name: string }).name)!;
        const arr = this.getCachedSeries(expr.nodeId, `${key}:${(srcArg!.value as { name: string }).name}`, () =>
          computeFull(src)
        ) as number[];
        return Number.isNaN(arr[i]) ? NA_SENTINEL : arr[i];
      }
      const src = this.evalSeriesArg(srcArg, siteKey, 0, scope);
      const slice = src.slice(0, i + 1);
      const out = computeFull(slice);
      const val = out[i];
      return Number.isNaN(val) ? NA_SENTINEL : val;
    };

    switch (fn) {
      case "sma": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 14)));
        return singleSrcTa(srcA, `sma:${len}`, (s) => ta.sma(s, len));
      }
      case "ema": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 14)));
        return singleSrcTa(srcA, `ema:${len}`, (s) => ta.ema(s, len));
      }
      case "rma": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 14)));
        return singleSrcTa(srcA, `rma:${len}`, (s) => ta.rma(s, len));
      }
      case "wma": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 14)));
        return singleSrcTa(srcA, `wma:${len}`, (s) => ta.wma(s, len));
      }
      case "hma": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(2, Math.floor(getNumArg(1, "length", 9)));
        return singleSrcTa(srcA, `hma:${len}`, (s) => ta.hma(s, len));
      }
      case "swma": {
        const srcA = getArgExpr(0, "source");
        return singleSrcTa(srcA, "swma", (s) => ta.swma(s));
      }
      case "alma": {
        const srcA = getArgExpr(0, "series");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 9)));
        const offset = getNumArg(2, "offset", 0.85);
        const sigma = getNumArg(3, "sigma", 6);
        return singleSrcTa(srcA, `alma:${len}:${offset}:${sigma}`, (s) => ta.alma(s, len, offset, sigma));
      }
      case "vwma": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 20)));
        return singleSrcTa(srcA, `vwma:${len}`, (s) => ta.vwma(s, this.volumeS.slice(0, s.length), len));
      }
      case "vwap": {
        const srcA = getArgExpr(0, "source") ?? { value: { kind: "Ident", nodeId: 0, line: expr.line, col: expr.col, name: "hlc3" } };
        return singleSrcTa(srcA, "vwap", (s) => ta.vwap(s, this.volumeS.slice(0, s.length), this.timeS.slice(0, s.length)));
      }
      case "rsi": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 14)));
        return singleSrcTa(srcA, `rsi:${len}`, (s) => ta.rsi(s, len));
      }
      case "atr": {
        const len = Math.max(1, Math.floor(getNumArg(0, "length", 14)));
        const arr = this.getCachedSeries(expr.nodeId, `atr:${len}`, () =>
          ta.atr(this.highS, this.lowS, this.closeS, len)
        ) as number[];
        return Number.isNaN(arr[i]) ? NA_SENTINEL : arr[i];
      }
      case "tr": {
        const handleNa = args[0] ? toBool(this.evalExpr(args[0].value, scope)) : false;
        const arr = this.getCachedSeries(expr.nodeId, `tr:${handleNa}`, () =>
          ta.tr(this.highS, this.lowS, this.closeS, handleNa)
        ) as number[];
        return Number.isNaN(arr[i]) ? NA_SENTINEL : arr[i];
      }
      case "macd": {
        const srcA = getArgExpr(0, "source");
        const fastLen = Math.max(1, Math.floor(getNumArg(1, "fastlen", 12)));
        const slowLen = Math.max(1, Math.floor(getNumArg(2, "slowlen", 26)));
        const sigLen = Math.max(1, Math.floor(getNumArg(3, "siglen", 9)));
        let res: number[][];
        if (isDirectBuiltin(srcA)) {
          const src = this.getBuiltinSeries((srcA!.value as { name: string }).name)!;
          res = this.getCachedSeries(expr.nodeId, `macd:${fastLen}:${slowLen}:${sigLen}`, () =>
            ta.macd(src, fastLen, slowLen, sigLen)
          ) as number[][];
        } else {
          const src = this.evalSeriesArg(srcA, siteKey, 0, scope).slice(0, i + 1);
          res = ta.macd(src, fastLen, slowLen, sigLen);
        }
        return [
          Number.isNaN(res[0][i]) ? NA_SENTINEL : res[0][i],
          Number.isNaN(res[1][i]) ? NA_SENTINEL : res[1][i],
          Number.isNaN(res[2][i]) ? NA_SENTINEL : res[2][i],
        ];
      }
      case "bb": {
        const srcA = getArgExpr(0, "series");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 20)));
        const mult = getNumArg(2, "mult", 2.0);
        let res: number[][];
        if (isDirectBuiltin(srcA)) {
          const src = this.getBuiltinSeries((srcA!.value as { name: string }).name)!;
          res = this.getCachedSeries(expr.nodeId, `bb:${len}:${mult}`, () => ta.bb(src, len, mult)) as number[][];
        } else {
          const src = this.evalSeriesArg(srcA, siteKey, 0, scope).slice(0, i + 1);
          res = ta.bb(src, len, mult);
        }
        return [
          Number.isNaN(res[0][i]) ? NA_SENTINEL : res[0][i],
          Number.isNaN(res[1][i]) ? NA_SENTINEL : res[1][i],
          Number.isNaN(res[2][i]) ? NA_SENTINEL : res[2][i],
        ];
      }
      case "bbw": {
        const srcA = getArgExpr(0, "series");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 20)));
        const mult = getNumArg(2, "mult", 2.0);
        return singleSrcTa(srcA, `bbw:${len}:${mult}`, (s) => ta.bbw(s, len, mult));
      }
      case "kc": {
        const srcA = getArgExpr(0, "series");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 20)));
        const mult = getNumArg(2, "mult", 1.5);
        const useTr = getArgExpr(3, "useTrueRange") ? toBool(this.evalExpr(getArgExpr(3, "useTrueRange")!.value, scope)) : true;
        const src = isDirectBuiltin(srcA)
          ? this.getBuiltinSeries((srcA!.value as { name: string }).name)!
          : this.evalSeriesArg(srcA, siteKey, 0, scope).slice(0, i + 1);
        const res = isDirectBuiltin(srcA)
          ? (this.getCachedSeries(expr.nodeId, `kc:${len}:${mult}:${useTr}`, () =>
              ta.kc(src, this.highS, this.lowS, this.closeS, len, mult, useTr)
            ) as number[][])
          : ta.kc(src, this.highS.slice(0, i + 1), this.lowS.slice(0, i + 1), this.closeS.slice(0, i + 1), len, mult, useTr);
        return [
          Number.isNaN(res[0][i]) ? NA_SENTINEL : res[0][i],
          Number.isNaN(res[1][i]) ? NA_SENTINEL : res[1][i],
          Number.isNaN(res[2][i]) ? NA_SENTINEL : res[2][i],
        ];
      }
      case "stdev": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 20)));
        return singleSrcTa(srcA, `stdev:${len}`, (s) => ta.stdev(s, len, true));
      }
      case "variance": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 20)));
        return singleSrcTa(srcA, `variance:${len}`, (s) => ta.variance(s, len, true));
      }
      case "highest": {
        const hasTwo = args.length >= 2;
        const srcA = hasTwo ? getArgExpr(0, "source") : { value: { kind: "Ident", nodeId: 0, line: expr.line, col: expr.col, name: "high" } as Expr };
        const len = Math.max(1, Math.floor(hasTwo ? getNumArg(1, "length", 14) : getNumArg(0, "length", 14)));
        return singleSrcTa(srcA, `highest:${len}`, (s) => ta.highest(s, len));
      }
      case "lowest": {
        const hasTwo = args.length >= 2;
        const srcA = hasTwo ? getArgExpr(0, "source") : { value: { kind: "Ident", nodeId: 0, line: expr.line, col: expr.col, name: "low" } as Expr };
        const len = Math.max(1, Math.floor(hasTwo ? getNumArg(1, "length", 14) : getNumArg(0, "length", 14)));
        return singleSrcTa(srcA, `lowest:${len}`, (s) => ta.lowest(s, len));
      }
      case "highestbars": {
        const hasTwo = args.length >= 2;
        const srcA = hasTwo ? getArgExpr(0, "source") : { value: { kind: "Ident", nodeId: 0, line: expr.line, col: expr.col, name: "high" } as Expr };
        const len = Math.max(1, Math.floor(hasTwo ? getNumArg(1, "length", 14) : getNumArg(0, "length", 14)));
        return singleSrcTa(srcA, `highestbars:${len}`, (s) => ta.highestbars(s, len));
      }
      case "lowestbars": {
        const hasTwo = args.length >= 2;
        const srcA = hasTwo ? getArgExpr(0, "source") : { value: { kind: "Ident", nodeId: 0, line: expr.line, col: expr.col, name: "low" } as Expr };
        const len = Math.max(1, Math.floor(hasTwo ? getNumArg(1, "length", 14) : getNumArg(0, "length", 14)));
        return singleSrcTa(srcA, `lowestbars:${len}`, (s) => ta.lowestbars(s, len));
      }
      case "stoch": {
        const src = this.evalSeriesArg(getArgExpr(0, "source"), siteKey, 0, scope).slice(0, i + 1);
        const hi = this.evalSeriesArg(getArgExpr(1, "high"), siteKey, 1, scope).slice(0, i + 1);
        const lo = this.evalSeriesArg(getArgExpr(2, "low"), siteKey, 2, scope).slice(0, i + 1);
        const len = Math.max(1, Math.floor(getNumArg(3, "length", 14)));
        const out = ta.stoch(src, hi, lo, len);
        return Number.isNaN(out[i]) ? NA_SENTINEL : out[i];
      }
      case "cci": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 20)));
        return singleSrcTa(srcA, `cci:${len}`, (s) => ta.cci(s, len));
      }
      case "mfi": {
        const srcA = getArgExpr(0, "series");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 14)));
        return singleSrcTa(srcA, `mfi:${len}`, (s) => ta.mfi(s, this.volumeS.slice(0, s.length), len));
      }
      case "mom": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 10)));
        return singleSrcTa(srcA, `mom:${len}`, (s) => ta.mom(s, len));
      }
      case "roc": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 9)));
        return singleSrcTa(srcA, `roc:${len}`, (s) => ta.roc(s, len));
      }
      case "change": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 1)));
        return singleSrcTa(srcA, `change:${len}`, (s) => ta.change(s, len));
      }
      case "cmo": {
        const srcA = getArgExpr(0, "series");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 9)));
        return singleSrcTa(srcA, `cmo:${len}`, (s) => ta.cmo(s, len));
      }
      case "wpr": {
        const len = Math.max(1, Math.floor(getNumArg(0, "length", 14)));
        const arr = this.getCachedSeries(expr.nodeId, `wpr:${len}`, () =>
          ta.wpr(this.highS, this.lowS, this.closeS, len)
        ) as number[];
        return Number.isNaN(arr[i]) ? NA_SENTINEL : arr[i];
      }
      case "tsi": {
        const srcA = getArgExpr(0, "source");
        const shortL = Math.max(1, Math.floor(getNumArg(1, "short_length", 13)));
        const longL = Math.max(1, Math.floor(getNumArg(2, "long_length", 25)));
        return singleSrcTa(srcA, `tsi:${shortL}:${longL}`, (s) => ta.tsi(s, shortL, longL));
      }
      case "dmi": {
        const diLen = Math.max(1, Math.floor(getNumArg(0, "diLength", 14)));
        const adxLen = Math.max(1, Math.floor(getNumArg(1, "adxSmoothing", 14)));
        const res = this.getCachedSeries(expr.nodeId, `dmi:${diLen}:${adxLen}`, () =>
          ta.dmi(this.highS, this.lowS, this.closeS, diLen, adxLen)
        ) as number[][];
        return [
          Number.isNaN(res[0][i]) ? NA_SENTINEL : res[0][i],
          Number.isNaN(res[1][i]) ? NA_SENTINEL : res[1][i],
          Number.isNaN(res[2][i]) ? NA_SENTINEL : res[2][i],
        ];
      }
      case "supertrend": {
        const factor = getNumArg(0, "factor", 3.0);
        const atrPeriod = Math.max(1, Math.floor(getNumArg(1, "atrPeriod", 10)));
        const res = this.getCachedSeries(expr.nodeId, `supertrend:${factor}:${atrPeriod}`, () =>
          ta.supertrend(this.highS, this.lowS, this.closeS, factor, atrPeriod)
        ) as number[][];
        return [
          Number.isNaN(res[0][i]) ? NA_SENTINEL : res[0][i],
          Number.isNaN(res[1][i]) ? NA_SENTINEL : res[1][i],
        ];
      }
      case "pivothigh": {
        const hasThree = args.length >= 3;
        const srcA = hasThree ? getArgExpr(0, "source") : { value: { kind: "Ident", nodeId: 0, line: expr.line, col: expr.col, name: "high" } as Expr };
        const leftB = Math.max(0, Math.floor(hasThree ? getNumArg(1, "leftbars", 5) : getNumArg(0, "leftbars", 5)));
        const rightB = Math.max(0, Math.floor(hasThree ? getNumArg(2, "rightbars", 5) : getNumArg(1, "rightbars", 5)));
        return singleSrcTa(srcA, `ph:${leftB}:${rightB}`, (s) => ta.pivothigh(s, leftB, rightB));
      }
      case "pivotlow": {
        const hasThree = args.length >= 3;
        const srcA = hasThree ? getArgExpr(0, "source") : { value: { kind: "Ident", nodeId: 0, line: expr.line, col: expr.col, name: "low" } as Expr };
        const leftB = Math.max(0, Math.floor(hasThree ? getNumArg(1, "leftbars", 5) : getNumArg(0, "leftbars", 5)));
        const rightB = Math.max(0, Math.floor(hasThree ? getNumArg(2, "rightbars", 5) : getNumArg(1, "rightbars", 5)));
        return singleSrcTa(srcA, `pl:${leftB}:${rightB}`, (s) => ta.pivotlow(s, leftB, rightB));
      }
      case "sar": {
        const start = getNumArg(0, "start", 0.02);
        const inc = getNumArg(1, "inc", 0.02);
        const maxAf = getNumArg(2, "max", 0.2);
        const arr = this.getCachedSeries(expr.nodeId, `sar:${start}:${inc}:${maxAf}`, () =>
          ta.sar(this.highS, this.lowS, start, inc, maxAf)
        ) as number[];
        return Number.isNaN(arr[i]) ? NA_SENTINEL : arr[i];
      }
      case "obv": {
        const arr = this.getCachedSeries(expr.nodeId, "obv", () => ta.obv(this.closeS, this.volumeS)) as number[];
        return Number.isNaN(arr[i]) ? NA_SENTINEL : arr[i];
      }
      case "crossover": {
        const aArr = this.evalSeriesArg(getArgExpr(0), siteKey, 0, scope);
        const bArr = this.evalSeriesArg(getArgExpr(1), siteKey, 1, scope);
        if (i < 1) return false;
        const a0 = aArr[i], b0 = bArr[i], a1 = aArr[i - 1], b1 = bArr[i - 1];
        if (!Number.isFinite(a0) || !Number.isFinite(b0) || !Number.isFinite(a1) || !Number.isFinite(b1)) return false;
        return a0 > b0 && a1 <= b1;
      }
      case "crossunder": {
        const aArr = this.evalSeriesArg(getArgExpr(0), siteKey, 0, scope);
        const bArr = this.evalSeriesArg(getArgExpr(1), siteKey, 1, scope);
        if (i < 1) return false;
        const a0 = aArr[i], b0 = bArr[i], a1 = aArr[i - 1], b1 = bArr[i - 1];
        if (!Number.isFinite(a0) || !Number.isFinite(b0) || !Number.isFinite(a1) || !Number.isFinite(b1)) return false;
        return a0 < b0 && a1 >= b1;
      }
      case "cross": {
        const aArr = this.evalSeriesArg(getArgExpr(0), siteKey, 0, scope);
        const bArr = this.evalSeriesArg(getArgExpr(1), siteKey, 1, scope);
        if (i < 1) return false;
        const a0 = aArr[i], b0 = bArr[i], a1 = aArr[i - 1], b1 = bArr[i - 1];
        if (!Number.isFinite(a0) || !Number.isFinite(b0) || !Number.isFinite(a1) || !Number.isFinite(b1)) return false;
        return (a0 > b0 && a1 <= b1) || (a0 < b0 && a1 >= b1);
      }
      case "rising": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 1)));
        const src = this.evalSeriesArg(srcA, siteKey, 0, scope);
        if (i < len) return false;
        for (let j = i - len; j < i; j++) {
          if (!Number.isFinite(src[i]) || !Number.isFinite(src[j]) || src[i] <= src[j]) return false;
        }
        return true;
      }
      case "falling": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 1)));
        const src = this.evalSeriesArg(srcA, siteKey, 0, scope);
        if (i < len) return false;
        for (let j = i - len; j < i; j++) {
          if (!Number.isFinite(src[i]) || !Number.isFinite(src[j]) || src[i] >= src[j]) return false;
        }
        return true;
      }
      case "valuewhen": {
        const cond = toBool(getArgExpr(0) ? this.evalExpr(getArgExpr(0)!.value, scope) : false);
        const srcVal = toNum(getArgExpr(1) ? this.evalExpr(getArgExpr(1)!.value, scope) : NA_SENTINEL);
        const occ = Math.max(0, Math.floor(getNumArg(2, undefined, 0)));
        const condArr = this.pushInputSample(siteKey, 0, cond ? 1 : 0);
        const srcArr = this.pushInputSample(siteKey, 1, srcVal);
        let seen = 0;
        for (let j = i; j >= 0; j--) {
          if (condArr[j] === 1) {
            if (seen === occ) return Number.isNaN(srcArr[j]) ? NA_SENTINEL : srcArr[j];
            seen++;
          }
        }
        return NA_SENTINEL;
      }
      case "barssince": {
        const cond = toBool(getArgExpr(0) ? this.evalExpr(getArgExpr(0)!.value, scope) : false);
        const condArr = this.pushInputSample(siteKey, 0, cond ? 1 : 0);
        for (let j = i; j >= 0; j--) {
          if (condArr[j] === 1) return i - j;
        }
        return NA_SENTINEL;
      }
      case "cum": {
        const srcA = getArgExpr(0, "source");
        return singleSrcTa(srcA, "cum", (s) => ta.cum(s));
      }
      case "linreg": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 14)));
        const off = Math.floor(getNumArg(2, "offset", 0));
        return singleSrcTa(srcA, `linreg:${len}:${off}`, (s) => ta.linreg(s, len, off));
      }
      case "median": {
        const srcA = getArgExpr(0, "source");
        const len = Math.max(1, Math.floor(getNumArg(1, "length", 14)));
        return singleSrcTa(srcA, `median:${len}`, (s) => ta.median(s, len));
      }
      default:
        this.warnOnce(`ta.${fn}`, `ta.${fn}() is not yet implemented; returning na.`, expr.line);
        return NA_SENTINEL;
    }
  }

  private evalInputCall(kind: string, expr: CallExpr, scope: Scope): PineValue {
    const inputId = `input_${expr.nodeId}`;
    const paramNames =
      kind === "input"
        ? ["defval", "title", "type", "minval", "maxval", "step", "options", "group"]
        : ["defval", "title", "minval", "maxval", "step", "options", "group"];

    const defArg = expr.args.find((a) => a.name === "defval") ?? expr.args.find((a) => !a.name);

    // Special handling for `input.source(close, "Source")`
    let sourceName = "close";
    if (kind === "source" || (defArg?.value.kind === "Ident" && SOURCE_NAMES.has(defArg.value.name))) {
      sourceName = defArg?.value.kind === "Ident" ? defArg.value.name : "close";
    }

    const args = this.resolveArgs(expr.args, paramNames, scope);
    const title = args.has("title") ? toStr(args.get("title")) : `Input ${this.inputMap.size + 1}`;
    const rawDef = args.get("defval");

    let inputType: PineInputDef["type"] = "float";
    if (kind === "int") inputType = "int";
    else if (kind === "float") inputType = "float";
    else if (kind === "bool") inputType = "bool";
    else if (kind === "string") inputType = "string";
    else if (kind === "color") inputType = "color";
    else if (kind === "source" || (defArg?.value.kind === "Ident" && SOURCE_NAMES.has(defArg.value.name))) {
      inputType = "source";
    } else if (typeof rawDef === "boolean") inputType = "bool";
    else if (typeof rawDef === "string") inputType = rawDef.startsWith("#") ? "color" : "string";
    else if (typeof rawDef === "number") inputType = Number.isInteger(rawDef) ? "int" : "float";

    if (this.barIndex === 0 && !this.inputMap.has(inputId)) {
      const optionsVal = args.get("options");
      const options =
        inputType === "source"
          ? ["open", "high", "low", "close", "hl2", "hlc3", "ohlc4", "hlcc4"]
          : Array.isArray(optionsVal)
            ? optionsVal.map((o) => toStr(o))
            : undefined;

      this.inputMap.set(inputId, {
        id: inputId,
        type: inputType,
        title,
        defval:
          inputType === "source"
            ? sourceName
            : typeof rawDef === "boolean" || typeof rawDef === "string" || typeof rawDef === "number"
              ? rawDef
              : 0,
        minval: args.has("minval") ? toNum(args.get("minval")) : undefined,
        maxval: args.has("maxval") ? toNum(args.get("maxval")) : undefined,
        step: args.has("step") ? toNum(args.get("step")) : undefined,
        options,
        group: args.has("group") ? toStr(args.get("group")) : undefined,
      });
    }

    const override = this.inputOverrides[inputId];
    if (inputType === "source") {
      const chosen = typeof override === "string" ? override : sourceName;
      return this.getBuiltinValue(chosen) ?? this.closeS[this.barIndex];
    }
    if (override !== undefined) {
      if (inputType === "int") return Math.floor(Number(override));
      if (inputType === "float") return Number(override);
      if (inputType === "bool") return Boolean(override);
      return String(override);
    }
    return rawDef ?? NA_SENTINEL;
  }

  private evalCall(expr: CallExpr, scope: Scope): PineValue {
    const dotted = this.getDottedName(expr.callee);
    const i = this.barIndex;
    const barTime = this.candles[i].time;

    if (!dotted) return NA_SENTINEL;

    // 1. Metadata calls
    if (dotted === "indicator" || dotted === "study" || dotted === "strategy") {
      if (i === 0) {
        const args = this.resolveArgs(expr.args, ["title", "shorttitle", "overlay"], scope);
        if (args.has("title")) this.title = toStr(args.get("title"));
        if (args.has("shorttitle")) this.shortTitle = toStr(args.get("shorttitle"));
        if (args.has("overlay")) this.overlay = toBool(args.get("overlay"));
      }
      return NA_SENTINEL;
    }

    // 2. Inputs
    if (dotted === "input") return this.evalInputCall("input", expr, scope);
    if (dotted.startsWith("input.")) {
      return this.evalInputCall(dotted.slice(6), expr, scope);
    }

    // 3. Technical Analysis (`ta.*` and v4 unprefixed aliases)
    if (dotted.startsWith("ta.")) {
      return this.evalTaCall(dotted.slice(3), expr, scope);
    }
    if (LEGACY_TA_ALIASES.has(dotted)) {
      return this.evalTaCall(dotted, expr, scope);
    }

    // 4. Math namespace
    if (dotted.startsWith("math.")) {
      const fn = dotted.slice(5);
      const vals = expr.args.map((a) => toNum(this.evalExpr(a.value, scope)));
      switch (fn) {
        case "abs": return Number.isNaN(vals[0]) ? NA_SENTINEL : Math.abs(vals[0]);
        case "max": return vals.some(Number.isNaN) ? NA_SENTINEL : Math.max(...vals);
        case "min": return vals.some(Number.isNaN) ? NA_SENTINEL : Math.min(...vals);
        case "sqrt": return Number.isNaN(vals[0]) || vals[0] < 0 ? NA_SENTINEL : Math.sqrt(vals[0]);
        case "pow": return Number.isNaN(vals[0]) || Number.isNaN(vals[1]) ? NA_SENTINEL : Math.pow(vals[0], vals[1]);
        case "log": return Number.isNaN(vals[0]) || vals[0] <= 0 ? NA_SENTINEL : Math.log(vals[0]);
        case "log10": return Number.isNaN(vals[0]) || vals[0] <= 0 ? NA_SENTINEL : Math.log10(vals[0]);
        case "exp": return Number.isNaN(vals[0]) ? NA_SENTINEL : Math.exp(vals[0]);
        case "round": {
          if (Number.isNaN(vals[0])) return NA_SENTINEL;
          const prec = Number.isFinite(vals[1]) ? Math.pow(10, vals[1]) : 1;
          return Math.round(vals[0] * prec) / prec;
        }
        case "floor": return Number.isNaN(vals[0]) ? NA_SENTINEL : Math.floor(vals[0]);
        case "ceil": return Number.isNaN(vals[0]) ? NA_SENTINEL : Math.ceil(vals[0]);
        case "sign": return Number.isNaN(vals[0]) ? NA_SENTINEL : Math.sign(vals[0]);
        case "avg": return vals.some(Number.isNaN) ? NA_SENTINEL : vals.reduce((a, b) => a + b, 0) / vals.length;
        case "sin": return Math.sin(vals[0]);
        case "cos": return Math.cos(vals[0]);
        case "tan": return Math.tan(vals[0]);
        case "sum": {
          const siteKey = this.getCallSiteKey(expr.nodeId);
          const len = Math.max(1, Math.floor(vals[1] || 1));
          const arr = this.pushInputSample(siteKey, 0, vals[0]);
          if (i < len - 1) return NA_SENTINEL;
          let sum = 0;
          for (let j = i - len + 1; j <= i; j++) {
            if (!Number.isFinite(arr[j])) return NA_SENTINEL;
            sum += arr[j];
          }
          return sum;
        }
        default:
          return NA_SENTINEL;
      }
    }

    // 5. Color namespace
    if (dotted === "color.new") {
      const base = this.evalExpr(expr.args[0].value, scope);
      const transp = expr.args[1] ? toNum(this.evalExpr(expr.args[1].value, scope)) : 0;
      return pineColorNew(base, transp);
    }
    if (dotted === "color.rgb") {
      const r = toNum(this.evalExpr(expr.args[0].value, scope));
      const g = toNum(this.evalExpr(expr.args[1].value, scope));
      const b = toNum(this.evalExpr(expr.args[2].value, scope));
      const t = expr.args[3] ? toNum(this.evalExpr(expr.args[3].value, scope)) : 0;
      return pineColorRgb(r, g, b, t);
    }

    // 6. String helpers
    if (dotted.startsWith("str.")) {
      const fn = dotted.slice(4);
      const vals = expr.args.map((a) => this.evalExpr(a.value, scope));
      switch (fn) {
        case "tostring": return toStr(vals[0]);
        case "length": return toStr(vals[0]).length;
        case "contains": return toStr(vals[0]).includes(toStr(vals[1]));
        case "replace": return toStr(vals[0]).replace(toStr(vals[1]), toStr(vals[2]));
        case "replace_all": return toStr(vals[0]).split(toStr(vals[1])).join(toStr(vals[2]));
        case "upper": return toStr(vals[0]).toUpperCase();
        case "lower": return toStr(vals[0]).toLowerCase();
        case "format": {
          let fmt = toStr(vals[0]);
          for (let k = 1; k < vals.length; k++) {
            fmt = fmt.replace(new RegExp(`\\{${k - 1}[^}]*\\}`, "g"), toStr(vals[k]));
          }
          return fmt;
        }
        default: return "";
      }
    }

    // 7. Array namespace
    if (dotted.startsWith("array.")) {
      const fn = dotted.slice(6);
      const vals = expr.args.map((a) => this.evalExpr(a.value, scope));
      if (fn.startsWith("new_")) {
        const size = Math.max(0, Math.floor(toNum(vals[0]) || 0));
        const init = vals[1] ?? NA_SENTINEL;
        return { __pineArray: true, items: new Array<PineValue>(size).fill(init) };
      }
      if (fn === "from") return { __pineArray: true, items: [...vals] };
      const arr = vals[0];
      if (!isPineArray(arr)) return NA_SENTINEL;
      switch (fn) {
        case "push": arr.items.push(vals[1] ?? NA_SENTINEL); return NA_SENTINEL;
        case "pop": return arr.items.pop() ?? NA_SENTINEL;
        case "shift": return arr.items.shift() ?? NA_SENTINEL;
        case "unshift": arr.items.unshift(vals[1] ?? NA_SENTINEL); return NA_SENTINEL;
        case "get": {
          const idx = Math.floor(toNum(vals[1]));
          return idx >= 0 && idx < arr.items.length ? arr.items[idx] : NA_SENTINEL;
        }
        case "set": {
          const idx = Math.floor(toNum(vals[1]));
          if (idx >= 0 && idx < arr.items.length) arr.items[idx] = vals[2] ?? NA_SENTINEL;
          return NA_SENTINEL;
        }
        case "size": return arr.items.length;
        case "clear": arr.items.length = 0; return NA_SENTINEL;
        case "sum": {
          let sum = 0;
          for (const it of arr.items) {
            const v = toNum(it);
            if (Number.isFinite(v)) sum += v;
          }
          return sum;
        }
        case "avg": {
          let sum = 0, cnt = 0;
          for (const it of arr.items) {
            const v = toNum(it);
            if (Number.isFinite(v)) { sum += v; cnt++; }
          }
          return cnt > 0 ? sum / cnt : NA_SENTINEL;
        }
        case "max": {
          const nums = arr.items.map(toNum).filter(Number.isFinite);
          return nums.length ? Math.max(...nums) : NA_SENTINEL;
        }
        case "min": {
          const nums = arr.items.map(toNum).filter(Number.isFinite);
          return nums.length ? Math.min(...nums) : NA_SENTINEL;
        }
        default: return NA_SENTINEL;
      }
    }

    // 8. Core Pine helpers
    if (dotted === "nz") {
      const v = this.evalExpr(expr.args[0].value, scope);
      if (!isNa(v)) return v;
      return expr.args[1] ? this.evalExpr(expr.args[1].value, scope) : 0;
    }
    if (dotted === "na") {
      if (expr.args.length === 0) return NA_SENTINEL;
      return isNa(this.evalExpr(expr.args[0].value, scope));
    }
    if (dotted === "fixnan") {
      const siteKey = this.getCallSiteKey(expr.nodeId);
      const val = toNum(this.evalExpr(expr.args[0].value, scope));
      const arr = this.pushInputSample(siteKey, 0, val);
      for (let j = i; j >= 0; j--) {
        if (Number.isFinite(arr[j])) return arr[j];
      }
      return NA_SENTINEL;
    }
    if (dotted === "int") {
      const v = toNum(this.evalExpr(expr.args[0].value, scope));
      return Number.isNaN(v) ? NA_SENTINEL : Math.trunc(v);
    }
    if (dotted === "float") {
      const v = toNum(this.evalExpr(expr.args[0].value, scope));
      return Number.isNaN(v) ? NA_SENTINEL : v;
    }
    if (dotted === "bool") return toBool(this.evalExpr(expr.args[0].value, scope));
    if (dotted === "string") return toStr(this.evalExpr(expr.args[0].value, scope));
    if (dotted === "color") return parsePineColor(this.evalExpr(expr.args[0].value, scope));

    // 9. Plotting & Visual Outputs
    if (dotted === "plot") {
      const args = this.resolveArgs(
        expr.args,
        ["series", "title", "color", "linewidth", "style", "trackprice", "histbase", "offset", "join", "editable", "show_last", "display"],
        scope
      );
      const display = args.has("display") ? toStr(args.get("display")) : "all";
      const key = `plot_${expr.nodeId}`;
      const title = args.has("title") ? toStr(args.get("title")) : `Plot ${this.plots.length + 1}`;
      const rawColor = args.get("color");
      const pointColor = typeof rawColor === "string" ? parsePineColor(rawColor) : undefined;
      const defaultColor = pointColor ?? "#2962ff";
      const styleRaw = args.has("style") ? toStr(args.get("style")) : "line";
      const style: PinePlotStyle = (["line", "stepline", "histogram", "columns", "area", "circles", "cross", "linebr"].includes(styleRaw)
        ? styleRaw
        : "line") as PinePlotStyle;
      const linewidth = args.has("linewidth") ? Math.max(1, Math.min(6, Math.round(toNum(args.get("linewidth")) || 1))) : 2;
      const offset = args.has("offset") ? Math.round(toNum(args.get("offset")) || 0) : 0;

      let plotIdx = this.plotIndexByKey.get(key);
      if (plotIdx === undefined) {
        plotIdx = this.plots.length;
        this.plotIndexByKey.set(key, plotIdx);
        this.plots.push({ id: key, title, style, color: defaultColor, linewidth, points: [] });
      }
      if (display !== "none") {
        const val = toNum(args.get("series"));
        const targetIdx = i + offset;
        if (targetIdx >= 0 && targetIdx < this.candles.length) {
          this.plots[plotIdx].points.push({
            time: this.candles[targetIdx].time,
            value: Number.isFinite(val) ? val : null,
            color: pointColor,
          });
        }
      }
      return { __handle: "plot", id: key };
    }

    if (dotted === "hline") {
      const args = this.resolveArgs(expr.args, ["price", "title", "color", "linestyle", "linewidth"], scope);
      const key = `hline_${expr.nodeId}`;
      if (!this.hlineIndexByKey.has(key)) {
        const price = toNum(args.get("price"));
        if (Number.isFinite(price)) {
          const ls = args.has("linestyle") ? toStr(args.get("linestyle")) : "dashed";
          const linestyle: PineHLineOutput["linestyle"] =
            ls === "solid" || ls === "dotted" ? ls : "dashed";
          this.hlineIndexByKey.set(key, this.hlines.length);
          this.hlines.push({
            id: key,
            price,
            title: args.has("title") ? toStr(args.get("title")) : "",
            color: args.has("color") ? parsePineColor(args.get("color"), "#787b86") : "#787b86",
            linestyle,
            linewidth: args.has("linewidth") ? Math.max(1, Math.min(4, Math.round(toNum(args.get("linewidth")) || 1))) : 1,
          });
        }
      }
      return { __handle: "hline", id: key };
    }

    if (dotted === "fill") {
      const args = this.resolveArgs(expr.args, ["plot1", "plot2", "color", "title"], scope);
      const p1 = args.get("plot1");
      const p2 = args.get("plot2");
      if (isPlotHandle(p1) && isPlotHandle(p2)) {
        const fillKey = `${p1.id}:${p2.id}`;
        if (!this.fillKeys.has(fillKey)) {
          this.fillKeys.add(fillKey);
          this.fills.push({
            id: `fill_${expr.nodeId}`,
            plot1Id: p1.id,
            plot2Id: p2.id,
            color: args.has("color") ? parsePineColor(args.get("color"), "rgba(41,98,255,0.12)") : "rgba(41,98,255,0.12)",
            title: args.has("title") ? toStr(args.get("title")) : undefined,
          });
        }
      }
      return NA_SENTINEL;
    }

    if (dotted === "plotshape" || dotted === "plotchar") {
      const args = this.resolveArgs(
        expr.args,
        ["series", "title", "style", "location", "color", "offset", "text", "textcolor", "editable", "size"],
        scope
      );
      if (toBool(args.get("series"))) {
        const loc = args.has("location") ? toStr(args.get("location")) : "aboveBar";
        const position: PineMarkerOutput["position"] =
          loc === "belowBar" || loc === "inBar" ? loc : "aboveBar";
        const sh = args.has("style") ? toStr(args.get("style")) : "circle";
        const shape: PineMarkerOutput["shape"] =
          sh === "arrowUp" || sh === "arrowDown" || sh === "square" ? sh : "circle";
        const sz = args.has("size") ? toStr(args.get("size")) : "small";
        const size: PineMarkerOutput["size"] =
          sz === "tiny" || sz === "normal" || sz === "large" ? sz : "small";
        this.markers.push({
          time: barTime,
          position,
          shape,
          color: args.has("color") ? parsePineColor(args.get("color"), "#2962ff") : "#2962ff",
          text: args.has("text") ? toStr(args.get("text")) : "",
          size,
        });
      }
      return NA_SENTINEL;
    }

    if (dotted === "barcolor") {
      const col = this.evalExpr(expr.args[0].value, scope);
      if (!isNa(col) && typeof col === "string") {
        this.barColors.set(barTime, parsePineColor(col));
      }
      return NA_SENTINEL;
    }

    if (dotted === "bgcolor") {
      const col = this.evalExpr(expr.args[0].value, scope);
      if (!isNa(col) && typeof col === "string") {
        this.bgColors.set(barTime, parsePineColor(col));
      }
      return NA_SENTINEL;
    }

    if (dotted === "label.new") {
      const args = this.resolveArgs(expr.args, ["x", "y", "text", "xloc", "yloc", "color", "style", "textcolor", "size"], scope);
      const yloc = args.has("yloc") ? toStr(args.get("yloc")) : "aboveBar";
      this.markers.push({
        time: barTime,
        position: yloc === "belowBar" ? "belowBar" : "aboveBar",
        shape: "circle",
        color: args.has("color") ? parsePineColor(args.get("color"), "#2962ff") : "#2962ff",
        text: args.has("text") ? toStr(args.get("text")) : "",
        size: "small",
      });
      return NA_SENTINEL;
    }

    if (dotted === "strategy.entry" || dotted === "strategy.close" || dotted === "strategy.exit") {
      const args = this.resolveArgs(expr.args, ["id", "direction", "qty", "limit", "stop", "comment"], scope);
      const id = toStr(args.get("id"));
      const dir = toStr(args.get("direction"));
      const isShort = dotted === "strategy.entry" ? dir === "short" : false;
      this.markers.push({
        time: barTime,
        position: isShort ? "aboveBar" : "belowBar",
        shape: dotted === "strategy.entry" ? (isShort ? "arrowDown" : "arrowUp") : "square",
        color: dotted === "strategy.entry" ? (isShort ? "#f23645" : "#089981") : "#ff9800",
        text: id || dotted.slice(9).toUpperCase(),
        size: "small",
      });
      return NA_SENTINEL;
    }

    // 10. Graceful stubs for TradingView-only APIs
    if (dotted === "request.security") {
      this.warnOnce(
        "request.security",
        "request.security() is evaluated against the active chart timeframe in local execution.",
        expr.line
      );
      return expr.args[2] ? this.evalExpr(expr.args[2].value, scope) : NA_SENTINEL;
    }
    if (dotted === "alertcondition" || dotted === "alert") {
      this.warnOnce(dotted, `${dotted}() is parsed and ignored (alerts are not executed in chart preview).`, expr.line);
      return NA_SENTINEL;
    }
    if (dotted.startsWith("table.") || dotted.startsWith("line.") || dotted.startsWith("box.") || dotted.startsWith("label.")) {
      const ns = dotted.split(".")[0];
      this.warnOnce(`${ns}.*`, `${ns}.* drawing objects are not rendered in Lightweight Charts preview.`, expr.line);
      return NA_SENTINEL;
    }

    // 11. User-defined functions
    const userFn = this.userFuncs.get(dotted);
    if (userFn) {
      if (this.callDepth >= MAX_CALL_DEPTH) {
        throw new PineRuntimeError(`Max function call depth (${MAX_CALL_DEPTH}) exceeded`, expr.line, expr.col);
      }
      const fnScope: Scope = { vars: new Map(), parent: this.globalScope };
      const resolved = this.resolveArgs(expr.args, userFn.params.map((p) => p.name), scope);
      for (const p of userFn.params) {
        if (resolved.has(p.name)) {
          fnScope.vars.set(p.name, resolved.get(p.name)!);
        } else if (p.defaultValue) {
          fnScope.vars.set(p.name, this.evalExpr(p.defaultValue, scope));
        } else {
          fnScope.vars.set(p.name, NA_SENTINEL);
        }
      }
      this.callDepth++;
      try {
        return this.execBlock(userFn.body, fnScope);
      } finally {
        this.callDepth--;
      }
    }

    return NA_SENTINEL;
  }
}

export function compileAndRunPine(
  code: string,
  candles: PineCandle[],
  inputOverrides: Record<string, string | number | boolean> = {},
  context: PineContext = { symbol: "BTCUSDT", interval: "1h" }
): PineExecutionResult {
  const start = performance.now();
  try {
    const { tokens } = tokenize(code);
    const program = parsePine(tokens);
    const interpreter = new PineInterpreter(candles, inputOverrides, context);
    return interpreter.execute(program);
  } catch (err) {
    const isSyntax = err instanceof PineSyntaxError;
    return {
      ok: false,
      title: "Pine Script",
      shortTitle: "Pine",
      overlay: true,
      plots: [],
      hlines: [],
      fills: [],
      markers: [],
      barColors: [],
      bgColors: [],
      inputs: [],
      diagnostics: [
        {
          severity: "error",
          message: err instanceof Error ? err.message : String(err),
          line: isSyntax ? err.line : undefined,
          col: isSyntax ? err.col : undefined,
        },
      ],
      executionMs: Number((performance.now() - start).toFixed(2)),
      barCount: candles.length,
    };
  }
}
