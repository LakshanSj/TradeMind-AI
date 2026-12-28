import { useEffect, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import type { ActiveChartIndicator } from "../types/pine";

interface Props {
  indicator: ActiveChartIndicator | null;
  onApply: (instanceId: string, overrides: Record<string, string | number | boolean>) => void;
  onClose: () => void;
}

export default function IndicatorSettingsModal({ indicator, onApply, onClose }: Props) {
  const [draft, setDraft] = useState<Record<string, string | number | boolean>>({});

  useEffect(() => {
    if (indicator) {
      setDraft({ ...indicator.inputOverrides });
    }
  }, [indicator]);

  useEffect(() => {
    if (!indicator) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [indicator, onClose]);

  if (!indicator) return null;

  const inputs = indicator.result?.inputs ?? [];

  const handleReset = () => {
    setDraft({});
    onApply(indicator.instanceId, {});
  };

  const handleSave = () => {
    onApply(indicator.instanceId, draft);
    onClose();
  };

  return (
    <div className="tv-modal-backdrop" onClick={onClose}>
      <div className="tv-modal tv-settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tv-modal-header">
          <h3>{indicator.name} — Settings</h3>
          <button type="button" className="tv-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="tv-settings-body">
          {inputs.length === 0 ? (
            <div className="tv-empty-row">This indicator has no configurable `input.*` parameters.</div>
          ) : (
            inputs.map((inp) => {
              const current = draft[inp.id] ?? inp.defval;
              return (
                <div key={inp.id} className="tv-setting-row">
                  <label htmlFor={`inp-${inp.id}`}>{inp.title}</label>

                  {inp.type === "bool" ? (
                    <input
                      id={`inp-${inp.id}`}
                      type="checkbox"
                      checked={Boolean(current)}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [inp.id]: e.target.checked }))}
                    />
                  ) : inp.type === "source" || inp.options ? (
                    <select
                      id={`inp-${inp.id}`}
                      value={String(current)}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [inp.id]: e.target.value }))}
                    >
                      {(inp.options ?? ["open", "high", "low", "close", "hl2", "hlc3", "ohlc4"]).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : inp.type === "color" ? (
                    <input
                      id={`inp-${inp.id}`}
                      type="color"
                      value={String(current).startsWith("#") ? String(current).slice(0, 7) : "#2962ff"}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [inp.id]: e.target.value }))}
                    />
                  ) : inp.type === "string" ? (
                    <input
                      id={`inp-${inp.id}`}
                      type="text"
                      value={String(current)}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [inp.id]: e.target.value }))}
                    />
                  ) : (
                    <input
                      id={`inp-${inp.id}`}
                      type="number"
                      min={inp.minval}
                      max={inp.maxval}
                      step={inp.step ?? (inp.type === "int" ? 1 : 0.1)}
                      value={Number(current)}
                      onChange={(e) => {
                        const val = inp.type === "int" ? parseInt(e.target.value, 10) : parseFloat(e.target.value);
                        if (Number.isFinite(val)) {
                          setDraft((prev) => ({ ...prev, [inp.id]: val }));
                        }
                      }}
                    />
                  )}
                </div>
              );
            })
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
            <button type="button" className="tv-btn tv-btn-primary" onClick={handleSave}>
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
