import test from "node:test";
import assert from "node:assert/strict";
import { defaultPositionConfig } from "../../types/drawings.ts";
import { calculatePositionMetrics } from "../positionMath.ts";

test("Final Qty = min(QtyRisk, QtyLvg) respects both risk-capped and leverage-capped sizing", () => {
  // Risk-capped with high leverage (500:1)
  const highLev = {
    ...defaultPositionConfig(100),
    accountSize: 10000,
    riskMode: "percent" as const,
    riskValue: 1, // $100 risk
    lotSize: 1,
    pointValue: 1,
    leverage: 500,
  };
  const m1 = calculatePositionMetrics({
    isLong: true,
    entryPrice: 100,
    stopPrice: 90, // stopDist = 10 -> QtyRisk = 100 / 10 = 10
    targetPrice: 130,
    leftTime: 1000,
    rightTime: 2000,
    config: highLev,
    candles: [],
    lastPrice: 105,
  });
  assert.equal(m1.qtyRisk, 10);
  assert.equal(m1.qtyLvg, 50000);
  assert.equal(m1.finalQty, 10);
  assert.equal(m1.cappedByLeverage, false);
  assert.equal(m1.rr, 3);

  // Leverage-capped with low leverage (1:1)
  const lowLev = { ...highLev, leverage: 1, riskValue: 20 }; // $2000 risk -> QtyRisk = 200, QtyLvg = 100
  const m2 = calculatePositionMetrics({
    isLong: true,
    entryPrice: 100,
    stopPrice: 90,
    targetPrice: 130,
    leftTime: 1000,
    rightTime: 2000,
    config: lowLev,
    candles: [],
    lastPrice: 100,
  });
  assert.equal(m2.qtyRisk, 200);
  assert.equal(m2.qtyLvg, 100);
  assert.equal(m2.finalQty, 100);
  assert.equal(m2.cappedByLeverage, true);
});

test("Short Position PnL formula matches (EntryPrice - StopPrice) * Qty * PointValue * LotSize", () => {
  const cfg = {
    ...defaultPositionConfig(200),
    accountSize: 10000,
    riskMode: "currency" as const,
    riskValue: 250,
    lotSize: 2,
    pointValue: 1,
    leverage: 50,
  };
  const m = calculatePositionMetrics({
    isLong: false,
    entryPrice: 200,
    stopPrice: 225, // stopDist = 25, multiplier per qty = 25 * 1 * 2 = 50 -> qty = 5
    targetPrice: 150,
    leftTime: 100,
    rightTime: 300,
    config: cfg,
    candles: [
      { time: 150, open: 200, high: 226, low: 195, close: 220 }, // hits SL
    ],
    lastPrice: 190,
  });
  assert.equal(m.finalQty, 5);
  assert.equal(m.status, "stopped");
  // (EntryPrice - StopPrice) * Qty * PointValue * LotSize = (200 - 225) * 5 * 1 * 2 = -250
  assert.equal(m.plannedLoss, -250);
  assert.equal(m.livePnL, -250);
  assert.equal(m.accountAtStop, 9750);
});

test("PnL tag modes: target_hit, same-bar tie -> stopped, open_future vs LastPrice, open vs right-edge close", () => {
  const cfg = { ...defaultPositionConfig(100), accountSize: 1000, riskMode: "currency" as const, riskValue: 100, leverage: 100 };

  // Target hit
  const tpHit = calculatePositionMetrics({
    isLong: true,
    entryPrice: 100,
    stopPrice: 90,
    targetPrice: 120,
    leftTime: 10,
    rightTime: 30,
    config: cfg,
    candles: [
      { time: 15, open: 100, high: 121, low: 98, close: 119 },
    ],
    lastPrice: 110,
  });
  assert.equal(tpHit.status, "target_hit");
  assert.equal(tpHit.livePnL, 200);

  // Conservative same-bar tie (hits both TP and SL) -> stopped
  const tie = calculatePositionMetrics({
    isLong: true,
    entryPrice: 100,
    stopPrice: 90,
    targetPrice: 120,
    leftTime: 10,
    rightTime: 30,
    config: cfg,
    candles: [
      { time: 15, open: 100, high: 125, low: 85, close: 110 },
    ],
    lastPrice: 110,
  });
  assert.equal(tie.status, "stopped");
  assert.equal(tie.livePnL, -100);

  // Future box (no bars inside) -> tracks LastPrice
  const future = calculatePositionMetrics({
    isLong: true,
    entryPrice: 100,
    stopPrice: 90,
    targetPrice: 120,
    leftTime: 500,
    rightTime: 900,
    config: cfg,
    candles: [{ time: 10, open: 100, high: 102, low: 99, close: 101 }],
    lastPrice: 107,
  });
  assert.equal(future.status, "open_future");
  assert.equal(future.refPrice, 107);
  assert.equal(future.livePnL, 70);

  // Historical bars inside without hitting TP/SL -> tracks PositionRightEdgeClosePrice
  const inBox = calculatePositionMetrics({
    isLong: true,
    entryPrice: 100,
    stopPrice: 90,
    targetPrice: 120,
    leftTime: 10,
    rightTime: 30,
    config: cfg,
    candles: [
      { time: 10, open: 100, high: 105, low: 97, close: 102 },
      { time: 25, open: 102, high: 108, low: 99, close: 104 },
    ],
    lastPrice: 115,
  });
  assert.equal(inBox.status, "open");
  assert.equal(inBox.refPrice, 104);
  assert.equal(inBox.livePnL, 40);
});
