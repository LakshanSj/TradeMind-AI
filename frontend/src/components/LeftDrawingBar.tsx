import {
  BarChart3,
  Crosshair,
  Maximize2,
  Minus,
  Ruler,
  Trash2,
  TrendingUp,
} from "lucide-react";
import type { DrawingTool } from "../types/market";

interface Props {
  activeTool: DrawingTool;
  showVolume: boolean;
  logScale: boolean;
  drawingCount: number;
  onToolChange: (tool: DrawingTool) => void;
  onToggleVolume: () => void;
  onToggleLogScale: () => void;
  onFitContent: () => void;
  onClearDrawings: () => void;
}

export default function LeftDrawingBar({
  activeTool,
  showVolume,
  logScale,
  drawingCount,
  onToolChange,
  onToggleVolume,
  onToggleLogScale,
  onFitContent,
  onClearDrawings,
}: Props) {
  return (
    <aside className="tv-left-rail" aria-label="Drawing tools">
      <button
        type="button"
        className={`tv-rail-btn ${activeTool === "cursor" ? "active" : ""}`}
        onClick={() => onToolChange("cursor")}
        title="Crosshair (Esc)"
      >
        <Crosshair size={18} />
      </button>
      <button
        type="button"
        className={`tv-rail-btn ${activeTool === "hline" ? "active" : ""}`}
        onClick={() => onToolChange("hline")}
        title="Horizontal Line (1 click)"
      >
        <Minus size={18} />
      </button>
      <button
        type="button"
        className={`tv-rail-btn ${activeTool === "trendline" ? "active" : ""}`}
        onClick={() => onToolChange("trendline")}
        title="Trend Line (2 clicks)"
      >
        <TrendingUp size={18} />
      </button>
      <button
        type="button"
        className={`tv-rail-btn ${activeTool === "measure" ? "active" : ""}`}
        onClick={() => onToolChange("measure")}
        title="Measure / Ruler (2 clicks)"
      >
        <Ruler size={18} />
      </button>

      <div className="tv-rail-sep" />

      <button
        type="button"
        className={`tv-rail-btn ${showVolume ? "active" : ""}`}
        onClick={onToggleVolume}
        title={showVolume ? "Hide Volume" : "Show Volume"}
      >
        <BarChart3 size={18} />
      </button>
      <button
        type="button"
        className={`tv-rail-btn tv-rail-text-btn ${logScale ? "active" : ""}`}
        onClick={onToggleLogScale}
        title="Toggle Logarithmic Price Scale"
      >
        LOG
      </button>
      <button
        type="button"
        className="tv-rail-btn"
        onClick={onFitContent}
        title="Fit Chart Content"
      >
        <Maximize2 size={17} />
      </button>

      <div className="tv-rail-spacer" />

      <button
        type="button"
        className="tv-rail-btn tv-rail-danger"
        onClick={onClearDrawings}
        disabled={drawingCount === 0}
        title={drawingCount > 0 ? `Clear ${drawingCount} drawing(s)` : "No drawings to clear"}
      >
        <Trash2 size={17} />
      </button>
    </aside>
  );
}
