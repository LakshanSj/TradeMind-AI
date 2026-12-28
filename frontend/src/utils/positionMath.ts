import type { PositionConfig } from "../types/drawings.ts";

export interface SimpleCandle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
}

export type PositionStatus = "target_hit" | "stopped" | "open" | "open_future";

export interface PositionMetrics {
  qtyRisk: number;
  qtyLvg: number;
  finalQty: number;
  cappedByLeverage: boolean;
  riskAmount: number;
  stopDist: number;
  targetDist: number;
  stopTicks: number;
  targetTicks: number;
  stopPct: number;
  targetPct: number;
  rr: number;
  plannedProfit: number;
  plannedLoss: number; // Negative number when SL is on loss side
  status: PositionStatus;
  refPrice: number;
  livePnL: number;
  accountAtTarget: number;
  accountAtStop: number;
  accountCurrent: number;
}

export interface CalculatePositionParams {
  isLong: boolean;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  leftTime: number;
  rightTime: number;
  config: PositionConfig;
  candles: SimpleCandle[];
  lastPrice: number | null;
}

export function calculatePositionMetrics({
  isLong,
  entryPrice,
  stopPrice,
  targetPrice,
  leftTime,
  rightTime,
  config,
  candles,
  lastPrice,
}: CalculatePositionParams): PositionMetrics {
  const accountSize = Math.max(0, Number.isFinite(config.accountSize) ? config.accountSize : 0);
  const riskValue = Math.max(0, Number.isFinite(config.riskValue) ? config.riskValue : 0);
  const lotSize = Math.max(1e-9, Number.isFinite(config.lotSize) ? config.lotSize : 1);
  const leverage = Math.max(0, Number.isFinite(config.leverage) ? config.leverage : 1);
  const pointValue = Math.max(1e-9, Number.isFinite(config.pointValue) ? config.pointValue : 1);
  const tickSize = Math.max(1e-9, Number.isFinite(config.tickSize) ? config.tickSize : 0.01);

  const riskAmount =
    config.riskMode === "percent" ? accountSize * (riskValue / 100) : riskValue;

  const stopDist = Math.abs(entryPrice - stopPrice);
  const targetDist = Math.abs(targetPrice - entryPrice);

  const unitRisk = stopDist * pointValue * lotSize;
  const qtyRisk = unitRisk > 0 ? riskAmount / unitRisk : 0;

  const qtyLvg =
    entryPrice > 0
      ? ((accountSize * leverage) / entryPrice) * (pointValue / lotSize)
      : 0;

  const finalQty = Math.min(qtyRisk, qtyLvg);
  const cappedByLeverage = qtyLvg < qtyRisk;

  const multiplier = finalQty * pointValue * lotSize;
  const plannedProfit =
    (isLong ? targetPrice - entryPrice : entryPrice - targetPrice) * multiplier;
  const plannedLoss =
    (isLong ? stopPrice - entryPrice : entryPrice - stopPrice) * multiplier;

  const stopTicks = stopDist / tickSize;
  const targetTicks = targetDist / tickSize;
  const stopPct = entryPrice > 0 ? (stopDist / entryPrice) * 100 : 0;
  const targetPct = entryPrice > 0 ? (targetDist / entryPrice) * 100 : 0;
  const rr = stopDist > 0 ? targetDist / stopDist : 0;

  // Evaluate bars inside [leftTime, rightTime] for TradingView PnL tag behavior
  const barsInBox = candles.filter((c) => c.time >= leftTime && c.time <= rightTime);

  let status: PositionStatus = "open_future";
  let refPrice = lastPrice ?? entryPrice;
  let livePnL = 0;

  if (barsInBox.length === 0) {
    // Future box (no historical bars inside yet): open PnL tracks LastPrice
    status = "open_future";
    refPrice = lastPrice ?? entryPrice;
    livePnL = (isLong ? refPrice - entryPrice : entryPrice - refPrice) * multiplier;
  } else {
    let hitStop = false;
    let hitTarget = false;
    for (const bar of barsInBox) {
      const barHitSL = isLong ? bar.low <= stopPrice : bar.high >= stopPrice;
      const barHitTP = isLong ? bar.high >= targetPrice : bar.low <= targetPrice;
      // Conservative same-bar tie resolves as SL
      if (barHitSL) {
        hitStop = true;
        break;
      }
      if (barHitTP) {
        hitTarget = true;
        break;
      }
    }

    if (hitStop) {
      status = "stopped";
      refPrice = stopPrice;
      livePnL = plannedLoss;
    } else if (hitTarget) {
      status = "target_hit";
      refPrice = targetPrice;
      livePnL = plannedProfit;
    } else {
      // Historical bars inside box without hitting TP/SL: track PositionRightEdgeClosePrice
      status = "open";
      const lastBar = barsInBox[barsInBox.length - 1];
      refPrice = lastBar.close;
      livePnL = (isLong ? refPrice - entryPrice : entryPrice - refPrice) * multiplier;
    }
  }

  return {
    qtyRisk,
    qtyLvg,
    finalQty,
    cappedByLeverage,
    riskAmount,
    stopDist,
    targetDist,
    stopTicks,
    targetTicks,
    stopPct,
    targetPct,
    rr,
    plannedProfit,
    plannedLoss,
    status,
    refPrice,
    livePnL,
    accountAtTarget: accountSize + plannedProfit,
    accountAtStop: accountSize + plannedLoss,
    accountCurrent: accountSize + livePnL,
  };
}
