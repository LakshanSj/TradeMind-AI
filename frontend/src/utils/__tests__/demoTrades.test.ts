import test from "node:test";
import assert from "node:assert/strict";
import type { ChartDrawing } from "../../types/drawings.ts";
import {
  evaluateDemoTrade,
  formatDemoPct,
  formatDemoUsd,
  summarizeDemoTrades,
  type DemoTradeRow,
} from "../demoTrades.ts";

function makePositionDrawing(
  id: string,
  type: "long_position" | "short_position",
  entry: number,
  sl: number,
  tp: number,
  startTime = 100,
  endTime = 300
): ChartDrawing {
  return {
    id,
    type,
    color: "#2962ff",
    lineWidth: 1,
    lineStyle: "solid",
    points: [
      { time: startTime, price: entry },
      { time: endTime, price: sl },
      { time: endTime, price: tp },
    ],
  };
}

test("Long $1 demo trade calculates post-entry TP win and SL loss accurately", () => {
  const longWin = evaluateDemoTrade({
    drawing: makePositionDrawing("l1", "long_position", 100, 98, 105),
    symbol: "BTCUSDT",
    stakeUsd: 1,
    candles: [
      { time: 150, open: 99, high: 101, low: 99, close: 100 },
      { time: 200, open: 100, high: 106, low: 99, close: 105 },
    ],
  });
  assert.ok(longWin);
  assert.equal(longWin.status, "win");
  assert.equal(longWin.side, "LONG");
  assert.equal(longWin.rr, 2.5);
  assert.ok(Math.abs(longWin.pnlPct - 5) < 1e-9);
  assert.ok(Math.abs(longWin.pnlUsd - 0.05) < 1e-9);

  const longLoss = evaluateDemoTrade({
    drawing: makePositionDrawing("l2", "long_position", 100, 98, 105),
    symbol: "ETHUSDT",
    stakeUsd: 1,
    candles: [
      { time: 150, open: 101, high: 102, low: 99.5, close: 100 },
      { time: 200, open: 100, high: 102, low: 97.5, close: 98 },
    ],
  });
  assert.ok(longLoss);
  assert.equal(longLoss.status, "loss");
  assert.ok(Math.abs(longLoss.pnlPct - -2) < 1e-9);
  assert.ok(Math.abs(longLoss.pnlUsd - -0.02) < 1e-9);
});

test("Short $1 demo trade calculates post-entry TP win and SL loss accurately", () => {
  const shortWin = evaluateDemoTrade({
    drawing: makePositionDrawing("s1", "short_position", 200, 203, 192),
    symbol: "BNBUSDT",
    stakeUsd: 1,
    candles: [
      { time: 150, open: 199, high: 201, low: 199, close: 200 },
      { time: 200, open: 200, high: 202, low: 191, close: 192 },
    ],
  });
  assert.ok(shortWin);
  assert.equal(shortWin.status, "win");
  assert.equal(shortWin.side, "SHORT");
  assert.ok(Math.abs(shortWin.pnlPct - 4) < 1e-9);
  assert.ok(Math.abs(shortWin.pnlUsd - 0.04) < 1e-9);

  const shortLoss = evaluateDemoTrade({
    drawing: makePositionDrawing("s2", "short_position", 200, 203, 192),
    symbol: "XRPUSDT",
    stakeUsd: 1,
    candles: [
      { time: 150, open: 199, high: 200.5, low: 198, close: 200 },
      { time: 200, open: 200, high: 204, low: 198, close: 203 },
    ],
  });
  assert.ok(shortLoss);
  assert.equal(shortLoss.status, "loss");
  assert.ok(Math.abs(shortLoss.pnlPct - -1.5) < 1e-9);
  assert.ok(Math.abs(shortLoss.pnlUsd - -0.015) < 1e-9);
});

test("Conservative same-bar post-entry TP+SL tie resolves as loss", () => {
  const tie = evaluateDemoTrade({
    drawing: makePositionDrawing("t1", "long_position", 100, 95, 110),
    symbol: "ENAUSDT",
    stakeUsd: 1,
    candles: [
      { time: 120, open: 99, high: 101, low: 99, close: 100 },
      { time: 180, open: 100, high: 112, low: 94, close: 105 },
    ],
  });
  assert.ok(tie);
  assert.equal(tie.status, "loss");
  assert.equal(tie.exitPrice, 95);
  assert.ok(Math.abs(tie.pnlUsd - -0.05) < 1e-9);
});

test("Entry-bar wick, unfilled limit order, future box, and inactive coin stay open (no false TP/SL)", () => {
  // 1. Earlier wick on entry candle itself touches both SL (98) and TP (105), but no later bar hit them
  const entryWickOnly = evaluateDemoTrade({
    drawing: makePositionDrawing("w1", "long_position", 100, 98, 105, 100, 300),
    symbol: "BTCUSDT",
    stakeUsd: 1,
    candles: [{ time: 150, open: 99, high: 106, low: 97, close: 101 }],
    lastPrice: 101,
  });
  assert.ok(entryWickOnly);
  assert.equal(entryWickOnly.status, "open");
  assert.equal(entryWickOnly.exitPrice, 101);
  assert.ok(Math.abs(entryWickOnly.pnlPct - 1) < 1e-9);

  // 2. Unfilled limit order: Short entry at 200, candles stay around 185 (below TP 190) -> must stay open with 0% PnL
  const unfilled = evaluateDemoTrade({
    drawing: makePositionDrawing("u1", "short_position", 200, 205, 190, 100, 300),
    symbol: "ETHUSDT",
    stakeUsd: 1,
    candles: [
      { time: 150, open: 186, high: 188, low: 184, close: 185 },
      { time: 200, open: 185, high: 187, low: 183, close: 185 },
    ],
    lastPrice: 185,
  });
  assert.ok(unfilled);
  assert.equal(unfilled.status, "open");
  assert.equal(unfilled.exitPrice, 200);
  assert.equal(unfilled.pnlPct, 0);
  assert.equal(unfilled.pnlUsd, 0);

  // 3. Future box stays open even if lastPrice is outside SL/TP
  const futureOpen = evaluateDemoTrade({
    drawing: makePositionDrawing("f1", "long_position", 100, 95, 110, 500, 900),
    symbol: "BTCUSDT",
    stakeUsd: 1,
    candles: [{ time: 100, open: 99, high: 101, low: 98, close: 100 }],
    lastPrice: 90,
  });
  assert.ok(futureOpen);
  assert.equal(futureOpen.status, "open");
  assert.equal(futureOpen.exitPrice, 90);

  // 4. Inactive symbol without candles or cached outcome stays open even if lastPrice passed TP
  const inactiveOpen = evaluateDemoTrade({
    drawing: makePositionDrawing("i1", "long_position", 100, 95, 110, 100, 300),
    symbol: "XRPUSDT",
    stakeUsd: 1,
    lastPrice: 120,
  });
  assert.ok(inactiveOpen);
  assert.equal(inactiveOpen.status, "open");
  assert.equal(inactiveOpen.exitPrice, 120);

  // 5. Inactive symbol with matching cached win preserves win
  const cachedDrawing = makePositionDrawing("c1", "long_position", 100, 95, 110, 100, 300);
  const firstEval = evaluateDemoTrade({
    drawing: cachedDrawing,
    symbol: "ETHUSDT",
    stakeUsd: 1,
    candles: [
      { time: 120, open: 99, high: 101, low: 99, close: 100 },
      { time: 150, open: 100, high: 111, low: 99, close: 110 },
    ],
  });
  assert.ok(firstEval);
  const restored = evaluateDemoTrade({
    drawing: cachedDrawing,
    symbol: "ETHUSDT",
    stakeUsd: 1,
    lastPrice: 99,
    cachedOutcome: {
      sig: firstEval.geometrySig,
      status: firstEval.status,
      exitPrice: firstEval.exitPrice,
      evaluatedAt: Date.now(),
    },
  });
  assert.ok(restored);
  assert.equal(restored.status, "win");
  assert.equal(restored.exitPrice, 110);
});

test("summarizeDemoTrades computes exact aggregate PnL, win rate, profit factor, best/worst", () => {
  const trades = [
    evaluateDemoTrade({
      drawing: makePositionDrawing("a", "long_position", 100, 98, 105),
      symbol: "BTCUSDT",
      stakeUsd: 1,
      candles: [
        { time: 120, open: 99, high: 101, low: 99, close: 100 },
        { time: 150, open: 100, high: 106, low: 99, close: 105 },
      ],
    }),
    evaluateDemoTrade({
      drawing: makePositionDrawing("b", "short_position", 200, 203, 192),
      symbol: "ETHUSDT",
      stakeUsd: 1,
      candles: [
        { time: 120, open: 199, high: 201, low: 199, close: 200 },
        { time: 150, open: 200, high: 201, low: 191, close: 192 },
      ],
    }),
    evaluateDemoTrade({
      drawing: makePositionDrawing("c", "long_position", 100, 98, 106),
      symbol: "XRPUSDT",
      stakeUsd: 1,
      candles: [
        { time: 120, open: 99, high: 101, low: 99, close: 100 },
        { time: 150, open: 100, high: 101, low: 97, close: 98 },
      ],
    }),
    evaluateDemoTrade({
      drawing: makePositionDrawing("d", "long_position", 100, 95, 110, 500, 900),
      symbol: "BNBUSDT",
      stakeUsd: 1,
      candles: [],
      lastPrice: 101,
    }),
  ].filter((t): t is DemoTradeRow => t !== null);

  const summary = summarizeDemoTrades(trades, 1);
  assert.equal(summary.totalTrades, 4);
  assert.equal(summary.wins, 2);
  assert.equal(summary.losses, 1);
  assert.equal(summary.openTrades, 1);
  assert.equal(summary.closedTrades, 3);
  assert.ok(summary.winRatePct !== null && Math.abs(summary.winRatePct - (2 / 3) * 100) < 1e-6);
  // Gross profit: 0.05 + 0.04 + 0.01 = 0.10, Gross loss: -0.02, Net: +0.08
  assert.ok(Math.abs(summary.grossProfitUsd - 0.1) < 1e-9);
  assert.ok(Math.abs(summary.grossLossUsd - -0.02) < 1e-9);
  assert.ok(Math.abs(summary.netPnlUsd - 0.08) < 1e-9);
  assert.ok(Math.abs(summary.netPnlPct - 2) < 1e-9);
  assert.ok(summary.profitFactor !== null && Math.abs(summary.profitFactor - 5) < 1e-9);
  assert.equal(summary.bestTrade?.symbol, "BTCUSDT");
  assert.equal(summary.worstTrade?.symbol, "XRPUSDT");

  assert.equal(formatDemoUsd(0.0157), "+$0.0157");
  assert.equal(formatDemoUsd(-0.0044), "-$0.0044");
  assert.equal(formatDemoUsd(1.25), "+$1.25");
  assert.equal(formatDemoUsd(0), "$0.00");
  assert.equal(formatDemoPct(1.57), "+1.57%");
  assert.equal(formatDemoPct(-0.44), "-0.44%");
});
