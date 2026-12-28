import test from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_INDICATORS, compileAndRunPine } from "../index.ts";
import type { PineCandle } from "../../types/pine.ts";

function makeCandles(count = 250): PineCandle[] {
  const candles: PineCandle[] = [];
  const startSec = 1767225600; // 2026-01-01T00:00:00Z
  let price = 100;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 8) * 3.5 + Math.cos(i / 17) * 2.2;
    const drift = i * 0.08;
    const close = Number((100 + wave + drift).toFixed(2));
    const open = i === 0 ? price : candles[i - 1].close;
    const high = Number((Math.max(open, close) + 1.2 + (i % 3) * 0.3).toFixed(2));
    const low = Number((Math.min(open, close) - 1.1 - (i % 2) * 0.25).toFixed(2));
    const volume = 100 + (i % 10) * 15;
    candles.push({
      time: startSec + i * 3600,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }
  return candles;
}

const SAMPLE_CANDLES = makeCandles(260);

test("basic arithmetic, nz, fixnan, and ternary evaluation", () => {
  const code = `//@version=5
indicator("Math Test", overlay=true)
x = nz(na, 5) + 10
y = close > open ? x : x * 2
plot(y, "Y")
`;
  const res = compileAndRunPine(code, SAMPLE_CANDLES.slice(0, 20));
  assert.equal(res.ok, true);
  assert.equal(res.plots.length, 1);
  assert.equal(res.plots[0].points.length, 20);
  const firstCandle = SAMPLE_CANDLES[0];
  const expected = firstCandle.close > firstCandle.open ? 15 : 30;
  assert.equal(res.plots[0].points[0].value, expected);
});

test("var persistence and historical lookback [n]", () => {
  const code = `//@version=5
indicator("Var Test", overlay=false)
var count = 0
count := count + 1
prevClose = close[1]
plot(count, "Count")
plot(prevClose, "PrevClose")
`;
  const res = compileAndRunPine(code, SAMPLE_CANDLES.slice(0, 10));
  assert.equal(res.ok, true);
  assert.equal(res.plots[0].points[9].value, 10);
  assert.equal(res.plots[1].points[0].value, null);
  assert.equal(res.plots[1].points[1].value, SAMPLE_CANDLES[0].close);
});

test("for loop and user-defined function", () => {
  const code = `//@version=5
indicator("Fn Loop", overlay=false)
sumTo(n) =>
    s = 0
    for i = 1 to n
        s := s + i
    s
plot(sumTo(5), "Sum5")
`;
  const res = compileAndRunPine(code, SAMPLE_CANDLES.slice(0, 5));
  assert.equal(res.ok, true);
  assert.equal(res.plots[0].points[4].value, 15);
});

test("if / else if / else expression returns assigned value", () => {
  const code = `//@version=5
indicator("If Expr", overlay=false)
val = if bar_index == 0
    10
else if bar_index == 1
    20
else
    30
plot(val, "Val")
`;
  const res = compileAndRunPine(code, SAMPLE_CANDLES.slice(0, 4));
  assert.equal(res.ok, true);
  assert.deepEqual(
    res.plots[0].points.map((p) => p.value),
    [10, 20, 30, 30]
  );
});

test("ta.sma, ta.ema, ta.rsi, ta.macd, ta.bb, ta.supertrend, and crossover accuracy", () => {
  const simpleCandles: PineCandle[] = Array.from({ length: 40 }, (_, i) => ({
    time: 1767225600 + i * 60,
    open: 10 + i,
    high: 11 + i,
    low: 9 + i,
    close: 10 + i,
    volume: 50,
  }));
  const code = `//@version=5
indicator("TA Verify", overlay=false)
s3 = ta.sma(close, 3)
e3 = ta.ema(close, 3)
r14 = ta.rsi(close, 14)
[m, sig, h] = ta.macd(close, 3, 6, 3)
[bMid, bUp, bLo] = ta.bb(close, 5, 2)
[st, dir] = ta.supertrend(2.0, 5)
plot(s3, "SMA3")
plot(e3, "EMA3")
plot(r14, "RSI14")
plot(m, "MACD")
plot(bMid, "BBMid")
plot(st, "ST")
`;
  const res = compileAndRunPine(code, simpleCandles);
  assert.equal(res.ok, true);
  // SMA(3) of 10, 11, 12 at index 2 is 11
  assert.equal(res.plots[0].points[2].value, 11);
  // EMA(3) warms up with SMA(3) at index 2 = 11
  assert.equal(res.plots[1].points[2].value, 11);
  // Strictly rising series has RSI = 100
  assert.equal(res.plots[2].points[39].value, 100);
  // MACD fast > slow on rising series
  assert.ok((res.plots[3].points[39].value ?? 0) > 0);
  // BB middle at index 4 of 10..14 is 12
  assert.equal(res.plots[4].points[4].value, 12);
  // Supertrend produces finite numeric output after warmup
  assert.ok(res.plots[5].points[39].value !== null);
});

test("inputs extracted and overrides applied", () => {
  const code = `//@version=5
indicator("Inputs Test", overlay=true)
len = input.int(5, "Length", minval=1)
src = input.source(close, "Source")
plot(ta.sma(src, len), "MA")
`;
  const resDefault = compileAndRunPine(code, SAMPLE_CANDLES.slice(0, 30));
  assert.equal(resDefault.ok, true);
  assert.equal(resDefault.inputs.length, 2);
  const lenId = resDefault.inputs[0].id;
  assert.equal(resDefault.inputs[0].defval, 5);

  const resOverride = compileAndRunPine(code, SAMPLE_CANDLES.slice(0, 30), { [lenId]: 10 });
  assert.equal(resOverride.ok, true);
  // With length 10, index 6 must still be null (warmup), whereas length 5 is non-null
  assert.notEqual(resDefault.plots[0].points[6].value, null);
  assert.equal(resOverride.plots[0].points[6].value, null);
  assert.notEqual(resOverride.plots[0].points[10].value, null);
});

test("plot, hline, fill, plotshape, and barcolor outputs", () => {
  const code = `//@version=5
indicator("Visual Test", overlay=true)
fast = ta.ema(close, 5)
slow = ta.ema(close, 15)
p1 = plot(fast, "Fast", color=#2962ff)
p2 = plot(slow, "Slow", color=#ff9800)
fill(p1, p2, color=color.new(#2962ff, 80))
hline(100, "Ref", color=#787b86, linestyle=hline.style_dashed)
plotshape(ta.crossover(fast, slow), "Buy", style=shape.triangleup, location=location.belowbar, color=#089981, text="BUY")
barcolor(fast > slow ? #089981 : #f23645)
`;
  const res = compileAndRunPine(code, SAMPLE_CANDLES);
  assert.equal(res.ok, true);
  assert.equal(res.plots.length, 2);
  assert.equal(res.hlines.length, 1);
  assert.equal(res.fills.length, 1);
  assert.ok(res.markers.length > 0);
  assert.equal(res.barColors.length, SAMPLE_CANDLES.length);
});

test("all BUILTIN_INDICATORS compile and execute with zero errors", () => {
  for (const ind of BUILTIN_INDICATORS) {
    const res = compileAndRunPine(ind.code, SAMPLE_CANDLES);
    assert.equal(
      res.ok,
      true,
      `Built-in indicator "${ind.name}" failed: ${res.diagnostics.map((d) => d.message).join("; ")}`
    );
    const errors = res.diagnostics.filter((d) => d.severity === "error");
    assert.equal(errors.length, 0, `Built-in "${ind.name}" had error diagnostics`);
    assert.ok(res.plots.length > 0, `Built-in "${ind.name}" emitted no plots`);
  }
});

test("syntax error reports accurate line number", () => {
  const code = `//@version=5
indicator("Bad")
x = 1 +
plot(x)
`;
  const res = compileAndRunPine(code, SAMPLE_CANDLES.slice(0, 5));
  assert.equal(res.ok, false);
  const err = res.diagnostics.find((d) => d.severity === "error");
  assert.ok(err);
  assert.ok((err.line ?? 0) >= 3);
});

test("infinite while loop aborts safely via iteration guard", () => {
  const code = `//@version=5
indicator("Loop Guard")
x = 0
while true
    x := x + 1
plot(x)
`;
  const res = compileAndRunPine(code, SAMPLE_CANDLES.slice(0, 3));
  assert.equal(res.ok, false);
  assert.ok(res.diagnostics.some((d) => d.message.toLowerCase().includes("limit")));
});

test("Pine v6 CIE-style strategy with UDTs, generic arrays, drawings, and dashboard table", () => {
  const code = `//@version=6
strategy(
     title = "CIE v3 Test",
     shorttitle = "CIE",
     overlay = true,
     commission_type = strategy.commission.percent,
     commission_value = 0.05)

int i_start = input.time(timestamp("2022-01-01 00:00 +0000"), "Start")
string i_tf = input.timeframe("240", "Conf TF")

type SrZone
    float top
    float bottom
    float mid
    int   startBar
    int   touches
    bool  broken

type FvgZone
    float top
    float bottom
    int   dir

f_htfBias() =>
    float e50 = ta.ema(close, 20)
    [close[1], e50[1]]

[cfClose, cfEma] = request.security(syminfo.tickerid, i_tf, f_htfBias(), gaps = barmerge.gaps_off, lookahead = barmerge.lookahead_on)
int tfSec = nz(timeframe.in_seconds(timeframe.period), 0)
float plVal = ta.pivotlow(low, 3, 3)

var array<SrZone> zones = array.new<SrZone>()
var array<box> boxes = array.new<box>()
var line ln = na
var label lb = na
var table dash = table.new(position.top_right, 2, 4, border_color = color.rgb(51, 65, 85))

if not na(plVal) and barstate.isconfirmed
    array.push(zones, SrZone.new(plVal + 1.0, plVal - 1.0, plVal, bar_index - 3, 1, false))

if array.size(zones) > 0
    for i = array.size(zones) - 1 to 0
        SrZone z = array.get(zones, i)
        if close < z.bottom
            z.broken := true
        else if low <= z.top and high >= z.bottom
            z.touches += 1

if barstate.islast or barstate.islastconfirmedhistory
    if array.size(boxes) > 0
        for i = array.size(boxes) - 1 to 0
            box.delete(array.get(boxes, i))
        array.clear(boxes)
    if array.size(zones) > 0
        SrZone z0 = array.get(zones, 0)
        box b = box.new(z0.startBar, z0.top, bar_index + 5, z0.bottom, border_color = #0ea5e9, bgcolor = color.new(#0ea5e9, 85), text = "SUP", text_halign = text.align_right)
        array.push(boxes, b)
    if na(ln)
        ln := line.new(bar_index - 10, close, bar_index + 5, close, color = #089981, style = line.style_dashed, width = 2)
    else
        line.set_y2(ln, close + 1.0)
    if na(lb)
        lb := label.new(bar_index + 5, close, "TGT", style = label.style_label_left, color = #089981, textcolor = color.white)
    else
        label.set_xy(lb, bar_index + 5, close)
    table.clear(dash, 0, 0, 1, 3)
    table.cell(dash, 0, 0, "Symbol", bgcolor = #1e293b, text_color = #94a3b8, text_halign = text.align_left)
    table.cell(dash, 1, 0, syminfo.ticker, bgcolor = #0f172a, text_color = #f1f5f9, text_halign = text.align_right)
    table.cell(dash, 0, 1, "HTF", bgcolor = #1e293b, text_color = #94a3b8, text_halign = text.align_left)
    table.cell(dash, 1, 1, na(cfEma) ? "na" : str.tostring(cfEma, format.mintick), bgcolor = #0f172a, text_color = #f1f5f9, text_halign = text.align_right)
    table.cell(dash, 0, 2, "Sec", bgcolor = #1e293b, text_color = #94a3b8, text_halign = text.align_left)
    table.cell(dash, 1, 2, str.tostring(tfSec), bgcolor = #0f172a, text_color = #f1f5f9, text_halign = text.align_right)

if barstate.isconfirmed
    alert("CIE", alert.freq_once_per_bar_close)
`;
  const res = compileAndRunPine(code, SAMPLE_CANDLES.slice(0, 80), {}, { symbol: "BTCUSDT", interval: "1h" });
  assert.equal(
    res.ok,
    true,
    `CIE v3 test failed: ${res.diagnostics.map((d) => d.message).join("; ")}`
  );
  assert.equal(res.diagnostics.filter((d) => d.severity === "error").length, 0);
  assert.ok(res.boxes.length >= 1, "Expected at least one box");
  assert.equal(res.lines.length, 1, "Expected one line");
  assert.equal(res.labels.length, 1, "Expected one label");
  assert.equal(res.tables.length, 1, "Expected one dashboard table");
  assert.equal(res.tables[0].cells.length, 6, "Expected 6 table cells");
});

