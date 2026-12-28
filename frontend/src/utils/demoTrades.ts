import type { ChartDrawing, DrawingAnchor } from "../types/drawings.ts";
import type { SimpleCandle } from "./positionMath.ts";

export type DemoTradeStatus = "win" | "loss" | "open";

export interface DemoTradeOutcomeCacheEntry {
  sig: string;
  status: DemoTradeStatus;
  exitPrice: number;
  evaluatedAt: number;
}

export type DemoTradeOutcomeCache = Record<string, DemoTradeOutcomeCacheEntry>;

export interface DemoTradeRow {
  id: string;
  symbol: string;
  side: "LONG" | "SHORT";
  entryTime: number; // Unix seconds
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  exitPrice: number;
  status: DemoTradeStatus;
  stakeUsd: number;
  rr: number;
  tpPct: number;
  slPct: number;
  pnlPct: number;
  pnlUsd: number;
  geometrySig: string;
}

export interface DemoTradeSummary {
  stakeUsd: number;
  totalTrades: number;
  wins: number;
  losses: number;
  openTrades: number;
  closedTrades: number;
  winRatePct: number | null;
  netPnlUsd: number;
  netPnlPct: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  profitFactor: number | null;
  avgWinPct: number | null;
  avgLossPct: number | null;
  avgRR: number;
  bestTrade: DemoTradeRow | null;
  worstTrade: DemoTradeRow | null;
}

export function normalizeDemoPositionPoints(
  rawPoints: DrawingAnchor[],
  isLong: boolean,
  intervalSeconds = 3600
): [DrawingAnchor, DrawingAnchor, DrawingAnchor] {
  const entry = rawPoints[0];
  const rawSl = rawPoints[1] ?? {
    time: entry.time + intervalSeconds * 12,
    price: entry.price * (isLong ? 0.98 : 1.02),
  };
  const minDelta = Math.max(Math.abs(entry.price) * 0.0001, 1e-8);
  const risk = Math.max(Math.abs(entry.price - rawSl.price), minDelta);
  const rightTime = rawSl.time > entry.time ? rawSl.time : entry.time + intervalSeconds * 12;
  const effSlPrice = isLong
    ? Math.min(rawSl.price, entry.price - minDelta)
    : Math.max(rawSl.price, entry.price + minDelta);
  const rawTp = rawPoints[2];
  const effTpPrice = rawTp
    ? isLong
      ? Math.max(rawTp.price, entry.price + minDelta)
      : Math.min(rawTp.price, entry.price - minDelta)
    : isLong
      ? entry.price + risk * 2
      : entry.price - risk * 2;
  const tpRightTime = rawTp && rawTp.time > entry.time ? Math.max(rightTime, rawTp.time) : rightTime;
  return [
    entry,
    { time: tpRightTime, price: effSlPrice },
    { time: tpRightTime, price: effTpPrice },
  ];
}

export function buildPositionSignature(
  entryA: DrawingAnchor,
  slA: DrawingAnchor,
  tpA: DrawingAnchor
): string {
  const leftTime = Math.min(entryA.time, slA.time);
  const rightTime = Math.max(entryA.time, slA.time);
  return `${entryA.price}|${slA.price}|${tpA.price}|${leftTime}|${rightTime}`;
}

export interface EvaluateDemoTradeParams {
  drawing: ChartDrawing;
  symbol: string;
  stakeUsd?: number;
  candles?: SimpleCandle[];
  lastPrice?: number | null;
  cachedOutcome?: DemoTradeOutcomeCacheEntry | null;
  intervalSeconds?: number;
}

export function evaluateDemoTrade({
  drawing,
  symbol,
  stakeUsd = 1,
  candles,
  lastPrice = null,
  cachedOutcome = null,
  intervalSeconds = 3600,
}: EvaluateDemoTradeParams): DemoTradeRow | null {
  if (drawing.type !== "long_position" && drawing.type !== "short_position") {
    return null;
  }
  if (drawing.points.length < 2) {
    return null;
  }

  const isLong = drawing.type === "long_position";
  const [entryA, slA, tpA] = normalizeDemoPositionPoints(
    drawing.points,
    isLong,
    intervalSeconds
  );
  const entryPrice = entryA.price;
  const stopPrice = slA.price;
  const targetPrice = tpA.price;
  const leftTime = Math.min(entryA.time, slA.time);
  const rightTime = Math.max(entryA.time, slA.time);
  const geometrySig = buildPositionSignature(entryA, slA, tpA);

  const safeStake = Number.isFinite(stakeUsd) && stakeUsd > 0 ? stakeUsd : 1;
  const stopDist = Math.abs(entryPrice - stopPrice);
  const targetDist = Math.abs(targetPrice - entryPrice);
  const rr = stopDist > 0 ? targetDist / stopDist : 0;
  const tpPct = entryPrice > 0 ? (targetDist / entryPrice) * 100 : 0;
  const slPct = entryPrice > 0 ? -(stopDist / entryPrice) * 100 : 0;

  let status: DemoTradeStatus = "open";
  let exitPrice = lastPrice ?? entryPrice;

  if (candles && candles.length > 0) {
    const barsInBox = candles
      .filter((c) => c.time >= leftTime && c.time <= rightTime)
      .sort((a, b) => a.time - b.time);

    if (barsInBox.length === 0) {
      // Future box (or outside loaded bars): never falsely close as TP/SL
      status = "open";
      exitPrice = lastPrice !== null && Number.isFinite(lastPrice) ? lastPrice : entryPrice;
    } else {
      // Require price to touch entry price inside the box before evaluating SL/TP
      const fillIdx = barsInBox.findIndex(
        (bar) => bar.low <= entryPrice && bar.high >= entryPrice
      );

      if (fillIdx === -1) {
        // Unfilled limit order: stays open at entry with 0% / $0.00 PnL
        status = "open";
        exitPrice = entryPrice;
      } else {
        // Evaluate TP/SL strictly on bars after the entry candle
        // so an earlier wick on the entry candle never retroactively triggers SL/TP
        const evalBars = barsInBox.slice(fillIdx + 1);
        let hitStop = false;
        let hitTarget = false;
        for (const bar of evalBars) {
          const barHitSL = isLong ? bar.low <= stopPrice : bar.high >= stopPrice;
          const barHitTP = isLong ? bar.high >= targetPrice : bar.low <= targetPrice;
          // Conservative same-bar tie resolves as SL (loss)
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
          status = "loss";
          exitPrice = stopPrice;
        } else if (hitTarget) {
          status = "win";
          exitPrice = targetPrice;
        } else {
          const latestCandleTime = candles[candles.length - 1].time;
          const reachesLive = rightTime >= latestCandleTime;
          if (reachesLive && lastPrice !== null && Number.isFinite(lastPrice)) {
            const liveHitSL = isLong ? lastPrice <= stopPrice : lastPrice >= stopPrice;
            const liveHitTP = isLong ? lastPrice >= targetPrice : lastPrice <= targetPrice;
            if (liveHitSL) {
              status = "loss";
              exitPrice = stopPrice;
            } else if (liveHitTP) {
              status = "win";
              exitPrice = targetPrice;
            } else {
              status = "open";
              exitPrice = lastPrice;
            }
          } else {
            status = "open";
            exitPrice = barsInBox[barsInBox.length - 1].close;
          }
        }
      }
    }
  } else if (
    cachedOutcome &&
    cachedOutcome.sig === geometrySig &&
    cachedOutcome.status !== "open"
  ) {
    status = cachedOutcome.status;
    exitPrice = cachedOutcome.exitPrice;
  } else {
    // Inactive symbol without loaded candles or cached outcome: keep open
    status = "open";
    exitPrice = lastPrice !== null && Number.isFinite(lastPrice) ? lastPrice : entryPrice;
  }

  const pnlPct =
    entryPrice > 0
      ? ((isLong ? exitPrice - entryPrice : entryPrice - exitPrice) / entryPrice) * 100
      : 0;
  const pnlUsd = safeStake * (pnlPct / 100);

  return {
    id: drawing.id,
    symbol: symbol.toUpperCase(),
    side: isLong ? "LONG" : "SHORT",
    entryTime: entryA.time,
    entryPrice,
    stopPrice,
    targetPrice,
    exitPrice,
    status,
    stakeUsd: safeStake,
    rr,
    tpPct,
    slPct,
    pnlPct,
    pnlUsd,
    geometrySig,
  };
}

export function summarizeDemoTrades(
  trades: DemoTradeRow[],
  stakeUsd = 1
): DemoTradeSummary {
  const safeStake = Number.isFinite(stakeUsd) && stakeUsd > 0 ? stakeUsd : 1;
  const totalTrades = trades.length;
  let wins = 0;
  let losses = 0;
  let openTrades = 0;
  let netPnlUsd = 0;
  let realizedPnlUsd = 0;
  let unrealizedPnlUsd = 0;
  let grossProfitUsd = 0;
  let grossLossUsd = 0;
  let sumWinPct = 0;
  let sumLossPct = 0;
  let winPctCount = 0;
  let lossPctCount = 0;
  let sumRR = 0;
  let bestTrade: DemoTradeRow | null = null;
  let worstTrade: DemoTradeRow | null = null;

  for (const t of trades) {
    if (t.status === "win") {
      wins += 1;
      realizedPnlUsd += t.pnlUsd;
    } else if (t.status === "loss") {
      losses += 1;
      realizedPnlUsd += t.pnlUsd;
    } else {
      openTrades += 1;
      unrealizedPnlUsd += t.pnlUsd;
    }

    netPnlUsd += t.pnlUsd;
    sumRR += t.rr;

    if (t.pnlUsd > 0) {
      grossProfitUsd += t.pnlUsd;
      sumWinPct += t.pnlPct;
      winPctCount += 1;
    } else if (t.pnlUsd < 0) {
      grossLossUsd += t.pnlUsd;
      sumLossPct += t.pnlPct;
      lossPctCount += 1;
    }

    if (!bestTrade || t.pnlPct > bestTrade.pnlPct) {
      bestTrade = t;
    }
    if (!worstTrade || t.pnlPct < worstTrade.pnlPct) {
      worstTrade = t;
    }
  }

  const closedTrades = wins + losses;
  const winRatePct = closedTrades > 0 ? (wins / closedTrades) * 100 : null;
  const totalCapital = totalTrades * safeStake;
  const netPnlPct = totalCapital > 0 ? (netPnlUsd / totalCapital) * 100 : 0;
  const profitFactor =
    grossLossUsd < 0
      ? grossProfitUsd / Math.abs(grossLossUsd)
      : grossProfitUsd > 0
        ? Infinity
        : null;

  return {
    stakeUsd: safeStake,
    totalTrades,
    wins,
    losses,
    openTrades,
    closedTrades,
    winRatePct,
    netPnlUsd,
    netPnlPct,
    realizedPnlUsd,
    unrealizedPnlUsd,
    grossProfitUsd,
    grossLossUsd,
    profitFactor,
    avgWinPct: winPctCount > 0 ? sumWinPct / winPctCount : null,
    avgLossPct: lossPctCount > 0 ? sumLossPct / lossPctCount : null,
    avgRR: totalTrades > 0 ? sumRR / totalTrades : 0,
    bestTrade,
    worstTrade,
  };
}

export function formatDemoUsd(val: number): string {
  const abs = Math.abs(val);
  if (abs === 0) return "$0.00";
  const sign = val > 0 ? "+" : "-";
  const decimals = abs < 1 ? 4 : 2;
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatDemoPct(val: number): string {
  if (val === 0) return "0.00%";
  const sign = val > 0 ? "+" : "-";
  return `${sign}${Math.abs(val).toFixed(2)}%`;
}
