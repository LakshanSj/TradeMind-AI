import { useEffect, useMemo, useState } from "react";
import { Bell, RotateCcw, X } from "lucide-react";
import {
  defaultPositionConfig,
  type ChartDrawing,
  type DrawingAnchor,
  type PositionConfig,
} from "../types/drawings";
import { calculatePositionMetrics, type SimpleCandle } from "../utils/positionMath";

export type PositionSettingsTab = "inputs" | "style" | "alert";

interface Props {
  drawing: ChartDrawing | null;
  initialTab: PositionSettingsTab;
  candles: SimpleCandle[];
  lastPrice: number | null;
  intervalSeconds: number;
  onSave: (id: string, patch: Partial<ChartDrawing>) => void;
  onClose: () => void;
}

function fmtCurrency(n: number): string {
  const sign = n >= 0 ? "+" : "";
  return `${sign}$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function PositionSettingsModal({
  drawing,
  initialTab,
  candles,
  lastPrice,
  intervalSeconds,
  onSave,
  onClose,
}: Props) {
  const [tab, setTab] = useState<PositionSettingsTab>(initialTab);
  const [cfg, setCfg] = useState<PositionConfig>(defaultPositionConfig(100));
  const [entryPrice, setEntryPrice] = useState<number>(0);
  const [stopPrice, setStopPrice] = useState<number>(0);
  const [targetPrice, setTargetPrice] = useState<number>(0);

  const isLong = drawing?.type === "long_position";

  useEffect(() => {
    if (!drawing || (drawing.type !== "long_position" && drawing.type !== "short_position")) return;
    setTab(initialTab);
    const e = drawing.points[0]?.price ?? 0;
    const baseCfg = drawing.positionConfig
      ? { ...defaultPositionConfig(e), ...drawing.positionConfig }
      : defaultPositionConfig(e);
    const rawSl = drawing.points[1]?.price ?? (isLong ? e * 0.98 : e * 1.02);
    const risk = Math.max(Math.abs(e - rawSl), Math.abs(e) * 0.0001);
    const rawTp = drawing.points[2]?.price ?? (isLong ? e + risk * 2 : e - risk * 2);
    setCfg(baseCfg);
    setEntryPrice(e);
    setStopPrice(rawSl);
    setTargetPrice(rawTp);
  }, [drawing, initialTab, isLong]);

  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawing, onClose]);

  const metrics = useMemo(() => {
    if (!drawing) return null;
    const leftTime = drawing.points[0]?.time ?? 0;
    const rightTime = drawing.points[1]?.time ?? leftTime + intervalSeconds * 12;
    return calculatePositionMetrics({
      isLong,
      entryPrice,
      stopPrice,
      targetPrice,
      leftTime,
      rightTime,
      config: cfg,
      candles,
      lastPrice,
    });
  }, [drawing, isLong, entryPrice, stopPrice, targetPrice, cfg, candles, lastPrice, intervalSeconds]);

  if (!drawing || !metrics) return null;

  const tickSize = Math.max(1e-9, cfg.tickSize);
  const stopTicks = Math.round(Math.abs(entryPrice - stopPrice) / tickSize);
  const targetTicks = Math.round(Math.abs(targetPrice - entryPrice) / tickSize);

  const setStopFromTicks = (ticks: number) => {
    const t = Math.max(1, ticks);
    setStopPrice(Number((isLong ? entryPrice - t * tickSize : entryPrice + t * tickSize).toFixed(8)));
  };

  const setTargetFromTicks = (ticks: number) => {
    const t = Math.max(1, ticks);
    setTargetPrice(Number((isLong ? entryPrice + t * tickSize : entryPrice - t * tickSize).toFixed(8)));
  };

  const handleApply = () => {
    const t0 = drawing.points[0]?.time ?? Math.floor(Date.now() / 1000);
    const t1 = drawing.points[1]?.time ?? t0 + intervalSeconds * 12;
    const nextPoints: DrawingAnchor[] = [
      { time: t0, price: entryPrice },
      { time: t1, price: stopPrice },
      { time: t1, price: targetPrice },
    ];
    onSave(drawing.id, { points: nextPoints, positionConfig: cfg });
    onClose();
  };

  const handleReset = () => {
    setCfg(defaultPositionConfig(entryPrice));
  };

  return (
    <div className="tv-modal-backdrop" onClick={onClose}>
      <div className="tv-modal tv-pos-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tv-modal-header">
          <h3>{isLong ? "Long Position" : "Short Position"} — Settings &amp; Calculator</h3>
          <button type="button" className="tv-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="tv-pos-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "inputs"}
            className={`tv-pos-tab ${tab === "inputs" ? "active" : ""}`}
            onClick={() => setTab("inputs")}
          >
            Inputs
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "style"}
            className={`tv-pos-tab ${tab === "style" ? "active" : ""}`}
            onClick={() => setTab("style")}
          >
            Style
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "alert"}
            className={`tv-pos-tab ${tab === "alert" ? "active" : ""}`}
            onClick={() => setTab("alert")}
          >
            <Bell size={12} /> Alert {cfg.alertEnabled ? "●" : ""}
          </button>
        </div>

        <div className="tv-pos-body">
          {tab === "inputs" && (
            <div className="tv-pos-form">
              <div className="tv-pos-row">
                <label>Account Size</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={cfg.accountSize}
                  onChange={(e) => setCfg({ ...cfg, accountSize: Number(e.target.value) || 0 })}
                />
              </div>

              <div className="tv-pos-row">
                <label>Risk</label>
                <div className="tv-pos-split">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={cfg.riskValue}
                    onChange={(e) => setCfg({ ...cfg, riskValue: Number(e.target.value) || 0 })}
                  />
                  <select
                    value={cfg.riskMode}
                    onChange={(e) => setCfg({ ...cfg, riskMode: e.target.value as "percent" | "currency" })}
                  >
                    <option value="percent">% of Account</option>
                    <option value="currency">$ Currency</option>
                  </select>
                </div>
              </div>

              <div className="tv-pos-row">
                <label>Lot Size</label>
                <input
                  type="number"
                  min={0.0001}
                  step="any"
                  value={cfg.lotSize}
                  onChange={(e) => setCfg({ ...cfg, lotSize: Number(e.target.value) || 1 })}
                />
              </div>

              <div className="tv-pos-row">
                <label>Leverage (e.g. 500.0 = 500:1)</label>
                <input
                  type="number"
                  min={0.1}
                  step="any"
                  value={cfg.leverage}
                  onChange={(e) => setCfg({ ...cfg, leverage: Number(e.target.value) || 1 })}
                />
              </div>

              <div className="tv-pos-row">
                <label>Point Value / Tick Size</label>
                <div className="tv-pos-split">
                  <input
                    type="number"
                    min={0.00001}
                    step="any"
                    value={cfg.pointValue}
                    onChange={(e) => setCfg({ ...cfg, pointValue: Number(e.target.value) || 1 })}
                    title="Point Value"
                  />
                  <input
                    type="number"
                    min={0.000001}
                    step="any"
                    value={cfg.tickSize}
                    onChange={(e) => setCfg({ ...cfg, tickSize: Number(e.target.value) || 0.01 })}
                    title="Tick Size"
                  />
                </div>
              </div>

              <div className="tv-pos-row">
                <label>QTY Precision</label>
                <input
                  type="number"
                  min={0}
                  max={8}
                  step={1}
                  value={cfg.qtyPrecision}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      qtyPrecision: Math.max(0, Math.min(8, Math.floor(Number(e.target.value) || 0))),
                    })
                  }
                />
              </div>

              <div className="tv-pos-divider" />

              <div className="tv-pos-row">
                <label>Entry Price</label>
                <input
                  type="number"
                  step="any"
                  value={entryPrice}
                  onChange={(e) => setEntryPrice(Number(e.target.value) || 0)}
                />
              </div>

              <div className="tv-pos-row">
                <label>Profit Level (Price / Ticks)</label>
                <div className="tv-pos-split">
                  <input
                    type="number"
                    step="any"
                    value={targetPrice}
                    onChange={(e) => setTargetPrice(Number(e.target.value) || 0)}
                    title="Profit Price"
                  />
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={targetTicks}
                    onChange={(e) => setTargetFromTicks(Number(e.target.value) || 1)}
                    title="Profit Ticks"
                  />
                </div>
              </div>

              <div className="tv-pos-row">
                <label>Stop Level (Price / Ticks)</label>
                <div className="tv-pos-split">
                  <input
                    type="number"
                    step="any"
                    value={stopPrice}
                    onChange={(e) => setStopPrice(Number(e.target.value) || 0)}
                    title="Stop Price"
                  />
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={stopTicks}
                    onChange={(e) => setStopFromTicks(Number(e.target.value) || 1)}
                    title="Stop Ticks"
                  />
                </div>
              </div>

              <div className="tv-pos-summary tabular-nums">
                <div>
                  <span>QtyRisk</span>
                  <strong>{metrics.qtyRisk.toFixed(cfg.qtyPrecision)}</strong>
                </div>
                <div>
                  <span>QtyLvg</span>
                  <strong>{metrics.qtyLvg.toFixed(cfg.qtyPrecision)}</strong>
                </div>
                <div>
                  <span>Final Qty {metrics.cappedByLeverage ? "(Lvg cap)" : "(Risk cap)"}</span>
                  <strong className="accent">{metrics.finalQty.toFixed(cfg.qtyPrecision)}</strong>
                </div>
                <div>
                  <span>R:R</span>
                  <strong>1:{metrics.rr.toFixed(2)}</strong>
                </div>
                <div>
                  <span>Target PnL</span>
                  <strong className="pos">{fmtCurrency(metrics.plannedProfit)}</strong>
                </div>
                <div>
                  <span>Stop PnL</span>
                  <strong className="neg">{fmtCurrency(metrics.plannedLoss)}</strong>
                </div>
              </div>
            </div>
          )}

          {tab === "style" && (
            <div className="tv-pos-form">
              <div className="tv-pos-row">
                <label>Target Color</label>
                <input
                  type="color"
                  value={cfg.targetColor.slice(0, 7)}
                  onChange={(e) => setCfg({ ...cfg, targetColor: e.target.value })}
                />
              </div>
              <div className="tv-pos-row">
                <label>Stop Color</label>
                <input
                  type="color"
                  value={cfg.stopColor.slice(0, 7)}
                  onChange={(e) => setCfg({ ...cfg, stopColor: e.target.value })}
                />
              </div>

              <div className="tv-pos-divider" />

              <label className="tv-pos-check">
                <input
                  type="checkbox"
                  checked={cfg.showLines}
                  onChange={(e) => setCfg({ ...cfg, showLines: e.target.checked })}
                />
                <span>Show Lines (Entry, Profit, Stop)</span>
              </label>
              <label className="tv-pos-check">
                <input
                  type="checkbox"
                  checked={cfg.showText}
                  onChange={(e) => setCfg({ ...cfg, showText: e.target.checked })}
                />
                <span>Show Text Labels</span>
              </label>
              <label className="tv-pos-check">
                <input
                  type="checkbox"
                  checked={cfg.showPriceLabels}
                  onChange={(e) => setCfg({ ...cfg, showPriceLabels: e.target.checked })}
                />
                <span>Show Price Labels (Right Edge)</span>
              </label>
              <label className="tv-pos-check">
                <input
                  type="checkbox"
                  checked={cfg.showStats}
                  onChange={(e) => setCfg({ ...cfg, showStats: e.target.checked })}
                />
                <span>Show Stats &amp; PnL Tags</span>
              </label>
              <label className="tv-pos-check">
                <input
                  type="checkbox"
                  checked={cfg.alwaysShowStats}
                  onChange={(e) => setCfg({ ...cfg, alwaysShowStats: e.target.checked })}
                />
                <span>Always Show Stats (otherwise only when selected/hovered)</span>
              </label>
              <label className="tv-pos-check">
                <input
                  type="checkbox"
                  checked={cfg.compactStats}
                  onChange={(e) => setCfg({ ...cfg, compactStats: e.target.checked })}
                />
                <span>Compact Stats Mode</span>
              </label>
            </div>
          )}

          {tab === "alert" && (
            <div className="tv-pos-form">
              <div className="tv-alert-info">
                One unified alert condition watches <strong>Entry ({entryPrice})</strong>,{" "}
                <strong>Stop-Loss ({stopPrice})</strong>, and{" "}
                <strong>Take-Profit ({targetPrice})</strong> together on live price ticks.
              </div>
              <label className="tv-pos-check">
                <input
                  type="checkbox"
                  checked={cfg.alertEnabled}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      alertEnabled: e.target.checked,
                      alertTriggered: e.target.checked ? null : cfg.alertTriggered,
                    })
                  }
                />
                <span>Enable Alert on {isLong ? "Long" : "Short"} Position</span>
              </label>
              <div className="tv-pos-row">
                <label>Custom Message</label>
                <input
                  type="text"
                  value={cfg.alertMessage ?? ""}
                  onChange={(e) => setCfg({ ...cfg, alertMessage: e.target.value })}
                  placeholder={`${isLong ? "LONG" : "SHORT"} position level hit`}
                />
              </div>
              {cfg.alertTriggered && (
                <div className="tv-alert-triggered-box">
                  <span>Last triggered: <strong>{cfg.alertTriggered.toUpperCase()}</strong></span>
                  <button
                    type="button"
                    className="tv-btn tv-btn-ghost"
                    onClick={() => setCfg({ ...cfg, alertTriggered: null, alertEnabled: true })}
                  >
                    Re-arm Alert
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="tv-modal-footer">
          <button type="button" className="tv-btn tv-btn-ghost" onClick={handleReset}>
            <RotateCcw size={14} />
            Defaults
          </button>
          <div className="tv-modal-footer-right">
            <button type="button" className="tv-btn tv-btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="tv-btn tv-btn-primary" onClick={handleApply}>
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
