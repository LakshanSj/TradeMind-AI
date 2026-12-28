import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlignJustify,
  ArrowLeftRight,
  ArrowUpDown,
  ArrowUpRight,
  BarChart3,
  Camera,
  ChevronRight,
  Circle,
  Crosshair,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  Maximize2,
  MessageSquare,
  Minus,
  MoveHorizontal,
  MoveUpRight,
  PenTool,
  Percent,
  Redo2,
  Repeat,
  Ruler,
  SeparatorVertical,
  SlidersHorizontal,
  Spline,
  Square,
  Tag,
  Trash2,
  TrendingDown,
  TrendingUp,
  Triangle,
  Type,
  Undo2,
  Unlock,
} from "lucide-react";
import { DRAWING_COLORS, TOOL_META } from "../types/drawings";
import type { DrawingTool, PriceScaleModeType } from "../types/market";

interface ToolItem {
  id: Exclude<DrawingTool, "cursor">;
  icon: ReactNode;
}

interface ToolGroup {
  key: string;
  label: string;
  items: ToolItem[];
}

const TOOL_GROUPS: ToolGroup[] = [
  {
    key: "lines",
    label: "Lines & Channels",
    items: [
      { id: "trendline", icon: <TrendingUp size={16} /> },
      { id: "ray", icon: <MoveUpRight size={16} /> },
      { id: "extended", icon: <MoveHorizontal size={16} /> },
      { id: "hline", icon: <Minus size={16} /> },
      { id: "hray", icon: <ArrowUpRight size={16} /> },
      { id: "vline", icon: <SeparatorVertical size={16} /> },
      { id: "channel", icon: <AlignJustify size={16} /> },
    ],
  },
  {
    key: "fib",
    label: "Fibonacci",
    items: [
      { id: "fib_retracement", icon: <SlidersHorizontal size={16} /> },
      { id: "fib_extension", icon: <Spline size={16} /> },
    ],
  },
  {
    key: "shapes",
    label: "Shapes & Freehand",
    items: [
      { id: "rectangle", icon: <Square size={16} /> },
      { id: "ellipse", icon: <Circle size={16} /> },
      { id: "triangle", icon: <Triangle size={16} /> },
      { id: "arrow", icon: <ArrowUpRight size={16} /> },
      { id: "brush", icon: <PenTool size={16} /> },
      { id: "path", icon: <Spline size={16} /> },
    ],
  },
  {
    key: "annotations",
    label: "Annotations",
    items: [
      { id: "text", icon: <Type size={16} /> },
      { id: "callout", icon: <MessageSquare size={16} /> },
      { id: "price_label", icon: <Tag size={16} /> },
    ],
  },
  {
    key: "prediction",
    label: "Position & Measure",
    items: [
      { id: "long_position", icon: <TrendingUp size={16} /> },
      { id: "short_position", icon: <TrendingDown size={16} /> },
      { id: "price_range", icon: <ArrowUpDown size={16} /> },
      { id: "date_range", icon: <ArrowLeftRight size={16} /> },
      { id: "measure", icon: <Ruler size={16} /> },
    ],
  },
];

interface Props {
  activeTool: DrawingTool;
  drawingColor: string;
  magnetMode: boolean;
  stayInDrawMode: boolean;
  drawingsLocked: boolean;
  drawingsHidden: boolean;
  canUndo: boolean;
  canRedo: boolean;
  showVolume: boolean;
  priceScaleMode: PriceScaleModeType;
  drawingCount: number;
  onToolChange: (tool: DrawingTool) => void;
  onColorChange: (color: string) => void;
  onToggleMagnet: () => void;
  onToggleStayInDrawMode: () => void;
  onToggleLock: () => void;
  onToggleHide: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleVolume: () => void;
  onPriceScaleModeChange: (mode: PriceScaleModeType) => void;
  onFitContent: () => void;
  onScreenshot: () => void;
  onClearDrawings: () => void;
}

export default function LeftDrawingBar({
  activeTool,
  drawingColor,
  magnetMode,
  stayInDrawMode,
  drawingsLocked,
  drawingsHidden,
  canUndo,
  canRedo,
  showVolume,
  priceScaleMode,
  drawingCount,
  onToolChange,
  onColorChange,
  onToggleMagnet,
  onToggleStayInDrawMode,
  onToggleLock,
  onToggleHide,
  onUndo,
  onRedo,
  onToggleVolume,
  onPriceScaleModeChange,
  onFitContent,
  onScreenshot,
  onClearDrawings,
}: Props) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [colorOpen, setColorOpen] = useState(false);
  const [flyoutPos, setFlyoutPos] = useState<{ left: number; top: number }>({ left: 46, top: 52 });
  const [groupChoice, setGroupChoice] = useState<Record<string, Exclude<DrawingTool, "cursor">>>({
    lines: "trendline",
    fib: "fib_retracement",
    shapes: "rectangle",
    annotations: "text",
    prediction: "long_position",
  });
  const railRef = useRef<HTMLElement | null>(null);

  const computeFlyoutPos = (btn: HTMLElement, estimatedHeight = 240) => {
    const railRect = railRef.current?.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const left = Math.round((railRect?.right ?? 42) + 4);
    const maxTop = Math.max(48, window.innerHeight - estimatedHeight - 16);
    const top = Math.max(48, Math.min(Math.round(btnRect.top), maxTop));
    return { left, top };
  };

  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      if (railRef.current && !railRef.current.contains(e.target as Node)) {
        setOpenGroup(null);
        setColorOpen(false);
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    return () => document.removeEventListener("pointerdown", handleOutside);
  }, []);

  // Keep group icon synced when activeTool changes externally
  useEffect(() => {
    if (activeTool === "cursor") return;
    for (const g of TOOL_GROUPS) {
      if (g.items.some((item) => item.id === activeTool)) {
        setGroupChoice((prev) => ({ ...prev, [g.key]: activeTool }));
        break;
      }
    }
  }, [activeTool]);

  const selectTool = (groupKey: string, toolId: Exclude<DrawingTool, "cursor">) => {
    setGroupChoice((prev) => ({ ...prev, [groupKey]: toolId }));
    onToolChange(toolId);
    setOpenGroup(null);
  };

  return (
    <aside ref={railRef} className="tv-left-rail" aria-label="Drawing tools">
      {/* Crosshair / Select */}
      <button
        type="button"
        className={`tv-rail-btn ${activeTool === "cursor" ? "active" : ""}`}
        onClick={() => {
          onToolChange("cursor");
          setOpenGroup(null);
        }}
        title="Crosshair / Select (Esc)"
      >
        <Crosshair size={17} />
      </button>

      {/* TradingView Flyout Drawing Tool Groups */}
      {TOOL_GROUPS.map((group) => {
        const chosenId = groupChoice[group.key] ?? group.items[0].id;
        const chosenItem = group.items.find((i) => i.id === chosenId) ?? group.items[0];
        const isGroupActive = group.items.some((i) => i.id === activeTool);
        const isOpen = openGroup === group.key;

        return (
          <div key={group.key} className="tv-rail-group">
            <button
              type="button"
              className={`tv-rail-btn tv-rail-group-btn ${isGroupActive ? "active" : ""}`}
              onClick={(e) => {
                if (isOpen) {
                  setOpenGroup(null);
                } else {
                  setColorOpen(false);
                  const estH = 38 + group.items.length * 32;
                  setFlyoutPos(computeFlyoutPos(e.currentTarget, estH));
                  setOpenGroup(group.key);
                }
              }}
              title={`${group.label}: ${TOOL_META[chosenItem.id].label}`}
            >
              {chosenItem.icon}
              <ChevronRight size={9} className="tv-rail-corner" />
            </button>

            {isOpen && (
              <div
                className="tv-tool-flyout"
                role="menu"
                aria-label={group.label}
                style={{ position: "fixed", left: flyoutPos.left, top: flyoutPos.top }}
              >
                <div className="tv-flyout-title">{group.label}</div>
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    className={`tv-flyout-item ${activeTool === item.id ? "active" : ""}`}
                    onClick={() => selectTool(group.key, item.id)}
                  >
                    <span className="tv-flyout-icon">{item.icon}</span>
                    <span>{TOOL_META[item.id].label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}

      <div className="tv-rail-sep" />

      {/* Active Color Swatch */}
      <div className="tv-rail-group">
        <button
          type="button"
          className="tv-rail-btn"
          onClick={(e) => {
            setOpenGroup(null);
            if (!colorOpen) {
              setFlyoutPos(computeFlyoutPos(e.currentTarget, 90));
            }
            setColorOpen((v) => !v);
          }}
          title="Default Drawing Color"
        >
          <span className="tv-rail-swatch" style={{ backgroundColor: drawingColor }} />
        </button>
        {colorOpen && (
          <div
            className="tv-color-flyout"
            style={{ position: "fixed", left: flyoutPos.left, top: flyoutPos.top }}
          >
            {DRAWING_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`tv-color-dot ${drawingColor === c ? "active" : ""}`}
                style={{ backgroundColor: c }}
                onClick={() => {
                  onColorChange(c);
                  setColorOpen(false);
                }}
                aria-label={`Color ${c}`}
              />
            ))}
          </div>
        )}
      </div>

      {/* Magnet, Stay in Drawing Mode, Lock, Hide */}
      <button
        type="button"
        className={`tv-rail-btn ${magnetMode ? "active" : ""}`}
        onClick={onToggleMagnet}
        title="Magnet Mode (snap to candle OHLC)"
      >
        <Magnet size={16} />
      </button>
      <button
        type="button"
        className={`tv-rail-btn ${stayInDrawMode ? "active" : ""}`}
        onClick={onToggleStayInDrawMode}
        title="Stay in Drawing Mode"
      >
        <Repeat size={15} />
      </button>
      <button
        type="button"
        className={`tv-rail-btn ${drawingsLocked ? "active" : ""}`}
        onClick={onToggleLock}
        title={drawingsLocked ? "Unlock Drawings" : "Lock All Drawings"}
      >
        {drawingsLocked ? <Lock size={15} /> : <Unlock size={15} />}
      </button>
      <button
        type="button"
        className={`tv-rail-btn ${drawingsHidden ? "active" : ""}`}
        onClick={onToggleHide}
        title={drawingsHidden ? "Show Drawings" : "Hide All Drawings"}
      >
        {drawingsHidden ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>

      <div className="tv-rail-sep" />

      {/* Undo / Redo */}
      <button
        type="button"
        className="tv-rail-btn"
        onClick={onUndo}
        disabled={!canUndo}
        title="Undo Drawing (Ctrl+Z)"
      >
        <Undo2 size={15} />
      </button>
      <button
        type="button"
        className="tv-rail-btn"
        onClick={onRedo}
        disabled={!canRedo}
        title="Redo Drawing (Ctrl+Y)"
      >
        <Redo2 size={15} />
      </button>

      <div className="tv-rail-sep" />

      {/* Chart view utilities */}
      <button
        type="button"
        className={`tv-rail-btn ${showVolume ? "active" : ""}`}
        onClick={onToggleVolume}
        title={showVolume ? "Hide Volume" : "Show Volume"}
      >
        <BarChart3 size={16} />
      </button>
      <button
        type="button"
        className={`tv-rail-btn tv-rail-text-btn ${priceScaleMode === "log" ? "active" : ""}`}
        onClick={() => onPriceScaleModeChange(priceScaleMode === "log" ? "normal" : "log")}
        title="Toggle Logarithmic Price Scale"
      >
        LOG
      </button>
      <button
        type="button"
        className={`tv-rail-btn ${priceScaleMode === "percent" ? "active" : ""}`}
        onClick={() => onPriceScaleModeChange(priceScaleMode === "percent" ? "normal" : "percent")}
        title="Toggle Percentage Price Scale"
      >
        <Percent size={14} />
      </button>
      <button
        type="button"
        className="tv-rail-btn"
        onClick={onFitContent}
        title="Fit Chart Content"
      >
        <Maximize2 size={15} />
      </button>
      <button
        type="button"
        className="tv-rail-btn"
        onClick={onScreenshot}
        title="Save Chart Screenshot (PNG)"
      >
        <Camera size={15} />
      </button>

      <div className="tv-rail-spacer" />

      <button
        type="button"
        className="tv-rail-btn tv-rail-danger"
        onClick={onClearDrawings}
        disabled={drawingCount === 0}
        title={drawingCount > 0 ? `Clear ${drawingCount} drawing(s)` : "No drawings to clear"}
      >
        <Trash2 size={16} />
      </button>
    </aside>
  );
}
