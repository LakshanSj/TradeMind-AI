import type { BuiltinIndicatorDef } from "../types/pine.ts";

export const STARTER_PINE_TEMPLATE = `//@version=5
indicator("My Custom Indicator", shorttitle="Custom", overlay=true)

src = input.source(close, "Source")
fastLen = input.int(9, "Fast EMA", minval=1)
slowLen = input.int(21, "Slow EMA", minval=1)

fast = ta.ema(src, fastLen)
slow = ta.ema(src, slowLen)

plot(fast, "Fast EMA", color=#2962ff, linewidth=2)
plot(slow, "Slow EMA", color=#ff9800, linewidth=2)

bullCross = ta.crossover(fast, slow)
bearCross = ta.crossunder(fast, slow)

plotshape(bullCross, "Buy", style=shape.triangleup, location=location.belowbar, color=#089981, size=size.small, text="BUY")
plotshape(bearCross, "Sell", style=shape.triangledown, location=location.abovebar, color=#f23645, size=size.small, text="SELL")
`;

export const BUILTIN_INDICATORS: BuiltinIndicatorDef[] = [
  {
    id: "builtin-ema-ribbon",
    name: "EMA Ribbon (20 / 50 / 200)",
    short_name: "EMA Ribbon",
    category: "Trend",
    overlay: true,
    description: "Triple exponential moving average trend ribbon.",
    code: `//@version=5
indicator("EMA Ribbon (20 / 50 / 200)", shorttitle="EMA Ribbon", overlay=true)

len1 = input.int(20, "EMA 1 Length", minval=1)
len2 = input.int(50, "EMA 2 Length", minval=1)
len3 = input.int(200, "EMA 3 Length", minval=1)

ema1 = ta.ema(close, len1)
ema2 = ta.ema(close, len2)
ema3 = ta.ema(close, len3)

plot(ema1, "EMA 20", color=#2962ff, linewidth=2)
plot(ema2, "EMA 50", color=#ff9800, linewidth=2)
plot(ema3, "EMA 200", color=#f23645, linewidth=2)
`,
  },
  {
    id: "builtin-bb",
    name: "Bollinger Bands (20, 2)",
    short_name: "BB",
    category: "Volatility",
    overlay: true,
    description: "Standard deviation volatility bands around SMA basis.",
    code: `//@version=5
indicator("Bollinger Bands (20, 2)", shorttitle="BB", overlay=true)

length = input.int(20, "Length", minval=1)
src = input.source(close, "Source")
mult = input.float(2.0, "StdDev", minval=0.1, step=0.1)

[basis, upper, lower] = ta.bb(src, length, mult)

plot(basis, "Basis", color=#ff9800, linewidth=1)
pUpper = plot(upper, "Upper", color=#2962ff, linewidth=1)
pLower = plot(lower, "Lower", color=#2962ff, linewidth=1)
fill(pUpper, pLower, color=color.new(#2962ff, 88), title="Background")
`,
  },
  {
    id: "builtin-supertrend",
    name: "Supertrend (10, 3.0)",
    short_name: "ST",
    category: "Trend",
    overlay: true,
    description: "ATR-based trailing trend line with flip buy/sell signals.",
    code: `//@version=5
indicator("Supertrend (10, 3.0)", shorttitle="Supertrend", overlay=true)

atrPeriod = input.int(10, "ATR Length", minval=1)
factor = input.float(3.0, "Factor", minval=0.5, step=0.1)

[supertrend, direction] = ta.supertrend(factor, atrPeriod)

upTrend = direction < 0 ? supertrend : na
downTrend = direction > 0 ? supertrend : na

plot(upTrend, "Up Trend", color=#089981, linewidth=2, style=plot.style_linebr)
plot(downTrend, "Down Trend", color=#f23645, linewidth=2, style=plot.style_linebr)

buySignal = ta.crossunder(direction, 0)
sellSignal = ta.crossover(direction, 0)

plotshape(buySignal, "Buy", style=shape.triangleup, location=location.belowbar, color=#089981, size=size.small, text="BUY")
plotshape(sellSignal, "Sell", style=shape.triangledown, location=location.abovebar, color=#f23645, size=size.small, text="SELL")
`,
  },
  {
    id: "builtin-vwap",
    name: "VWAP",
    short_name: "VWAP",
    category: "Volume",
    overlay: true,
    description: "UTC daily session volume-weighted average price.",
    code: `//@version=5
indicator("VWAP", shorttitle="VWAP", overlay=true)

src = input.source(hlc3, "Source")
vwapValue = ta.vwap(src)

plot(vwapValue, "VWAP", color=#ffeb3b, linewidth=2)
`,
  },
  {
    id: "builtin-rsi",
    name: "RSI (14)",
    short_name: "RSI",
    category: "Momentum",
    overlay: false,
    description: "Relative Strength Index with overbought/oversold guides.",
    code: `//@version=5
indicator("Relative Strength Index", shorttitle="RSI", overlay=false)

len = input.int(14, "RSI Length", minval=1)
src = input.source(close, "Source")

rsiVal = ta.rsi(src, len)
rsiEma = ta.ema(rsiVal, 14)

plot(rsiVal, "RSI", color=#9c27b0, linewidth=2)
plot(rsiEma, "RSI EMA", color=#ffeb3b, linewidth=1)

hline(70, "Overbought", color=#787b86, linestyle=hline.style_dashed)
hline(50, "Middle", color=#434651, linestyle=hline.style_dotted)
hline(30, "Oversold", color=#787b86, linestyle=hline.style_dashed)
`,
  },
  {
    id: "builtin-macd",
    name: "MACD (12, 26, 9)",
    short_name: "MACD",
    category: "Momentum",
    overlay: false,
    description: "Moving Average Convergence Divergence oscillator and histogram.",
    code: `//@version=5
indicator("MACD (12, 26, 9)", shorttitle="MACD", overlay=false)

fastLen = input.int(12, "Fast Length", minval=1)
slowLen = input.int(26, "Slow Length", minval=1)
sigLen = input.int(9, "Signal Smoothing", minval=1)
src = input.source(close, "Source")

[macdLine, signalLine, hist] = ta.macd(src, fastLen, slowLen, sigLen)

histColor = hist >= 0 ? (hist >= nz(hist[1]) ? #26a69a : #b2dfdb) : (hist <= nz(hist[1]) ? #ef5350 : #ffcdd2)

plot(hist, "Histogram", style=plot.style_histogram, color=histColor, linewidth=2)
plot(macdLine, "MACD", color=#2962ff, linewidth=2)
plot(signalLine, "Signal", color=#ff9800, linewidth=2)
hline(0, "Zero", color=#787b86, linestyle=hline.style_dashed)
`,
  },
  {
    id: "builtin-stoch-rsi",
    name: "Stochastic RSI (14, 14, 3, 3)",
    short_name: "Stoch RSI",
    category: "Momentum",
    overlay: false,
    description: "Stochastic oscillator applied to RSI values.",
    code: `//@version=5
indicator("Stochastic RSI", shorttitle="Stoch RSI", overlay=false)

smoothK = input.int(3, "K", minval=1)
smoothD = input.int(3, "D", minval=1)
lengthRSI = input.int(14, "RSI Length", minval=1)
lengthStoch = input.int(14, "Stochastic Length", minval=1)

rsi1 = ta.rsi(close, lengthRSI)
k = ta.sma(ta.stoch(rsi1, rsi1, rsi1, lengthStoch), smoothK)
d = ta.sma(k, smoothD)

plot(k, "K", color=#2962ff, linewidth=2)
plot(d, "D", color=#ff9800, linewidth=2)
hline(80, "Upper Band", color=#787b86, linestyle=hline.style_dashed)
hline(50, "Middle Band", color=#434651, linestyle=hline.style_dotted)
hline(20, "Lower Band", color=#787b86, linestyle=hline.style_dashed)
`,
  },
  {
    id: "builtin-atr",
    name: "ATR (14)",
    short_name: "ATR",
    category: "Volatility",
    overlay: false,
    description: "Average True Range volatility measure.",
    code: `//@version=5
indicator("Average True Range", shorttitle="ATR", overlay=false)

length = input.int(14, "Length", minval=1)
atrVal = ta.atr(length)

plot(atrVal, "ATR", color=#f23645, linewidth=2)
`,
  },
  {
    id: "builtin-ema-cross-signals",
    name: "EMA Crossover Signals",
    short_name: "EMA X",
    category: "Signals",
    overlay: true,
    description: "Fast/slow EMA crossover with buy/sell arrows and trend bar coloring.",
    code: `//@version=5
indicator("EMA Crossover Signals", shorttitle="EMA X", overlay=true)

fastLen = input.int(9, "Fast EMA", minval=1)
slowLen = input.int(21, "Slow EMA", minval=1)

fastEma = ta.ema(close, fastLen)
slowEma = ta.ema(close, slowLen)

plot(fastEma, "Fast EMA", color=#2962ff, linewidth=2)
plot(slowEma, "Slow EMA", color=#ff9800, linewidth=2)

longCond = ta.crossover(fastEma, slowEma)
shortCond = ta.crossunder(fastEma, slowEma)

plotshape(longCond, "Long Signal", style=shape.arrowup, location=location.belowbar, color=#089981, size=size.normal, text="L")
plotshape(shortCond, "Short Signal", style=shape.arrowdown, location=location.abovebar, color=#f23645, size=size.normal, text="S")
barcolor(fastEma > slowEma ? #089981 : #f23645)
`,
  },
];
