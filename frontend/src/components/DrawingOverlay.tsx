import { useEffect, useRef, useState } from "react";
import { Bell, Copy, Settings, Trash2 } from "lucide-react";
import {
  DRAWING_COLORS,
  defaultPositionConfig,
  type ChartDrawing,
  type DrawingAnchor,
  type DrawingLineStyle,
} from "../types/drawings";
import type { SimpleCandle } from "../utils/positionMath";
import type { PositionSettingsTab } from "./PositionSettingsModal";

interface ScreenPoint {
  x: number;
  y: number;
}

type DragHandleKind = "point" | "pos_entry" | "pos_sl" | "pos_tp" | "pos_right";

interface DragState {
  id: string;
  handleKind: DragHandleKind;
  handleIndex: number;
  points: DrawingAnchor[];
  isLong?: boolean;
}

interface ContextMenuState {
  id: string;
  x: number;
  y: number;
}

interface Props {
  drawings: ChartDrawing[];
  draftDrawing: ChartDrawing | null;
  hidden: boolean;
  locked: boolean;
  interactive: boolean;
  selectedId: string | null;
  chartWidth: number;
  chartHeight: number;
  intervalSeconds: number;
  candles: SimpleCandle[];
  lastPrice: number | null;
  projectPoint: (anchor: DrawingAnchor) => ScreenPoint | null;
  coordToAnchor: (x: number, y: number) => DrawingAnchor | null;
  onSelect: (id: string | null) => void;
  onUpdate: (id: string, patch: Partial<ChartDrawing>) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onOpenPositionSettings: (drawing: ChartDrawing, initialTab?: PositionSettingsTab) => void;
}

const FIB_RETRACE_LEVELS: Array<{ level: number; color: string }> = [
  { level: 0, color: "#787b86" },
  { level: 0.236, color: "#f23645" },
  { level: 0.382, color: "#ff9800" },
  { level: 0.5, color: "#089981" },
  { level: 0.618, color: "#2962ff" },
  { level: 0.786, color: "#9c27b0" },
  { level: 1, color: "#787b86" },
  { level: 1.618, color: "#00bcd4" },
];

const FIB_EXT_LEVELS: Array<{ level: number; color: string }> = [
  { level: 0, color: "#787b86" },
  { level: 0.618, color: "#2962ff" },
  { level: 1, color: "#089981" },
  { level: 1.272, color: "#ff9800" },
  { level: 1.618, color: "#f23645" },
  { level: 2.618, color: "#9c27b0" },
];

function dashArray(style: DrawingLineStyle): string | undefined {
  if (style === "dashed") return "6,4";
  if (style === "dotted") return "2,3";
  return undefined;
}

function fmtPrice(val: number): string {
  if (Math.abs(val) >= 1000) return val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (Math.abs(val) >= 1) return val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return val.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

function fmtSpan(sec: number): string {
  const abs = Math.abs(sec);
  if (abs < 3600) return `${Math.round(abs / 60)}m`;
  if (abs < 86400) return `${(abs / 3600).toFixed(1)}h`;
  return `${(abs / 86400).toFixed(1)}d`;
}

function normalizePositionPoints(
  rawPoints: DrawingAnchor[],
  isLong: boolean,
  intervalSeconds: number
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

function extendLinePoints(
  p1: ScreenPoint,
  p2: ScreenPoint,
  w: number,
  h: number,
  bothWays: boolean
): { x1: number; y1: number; x2: number; y2: number } {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
  }
  const scale = Math.max(w, h) * 3;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  return {
    x1: bothWays ? p1.x - ux * scale : p1.x,
    y1: bothWays ? p1.y - uy * scale : p1.y,
    x2: p1.x + ux * scale,
    y2: p1.y + uy * scale,
  };
}

export default function DrawingOverlay({
  drawings,
  draftDrawing,
  hidden,
  locked,
  interactive,
  selectedId,
  chartWidth,
  chartHeight,
  intervalSeconds,
  candles: _candles,
  lastPrice: _lastPrice,
  projectPoint,
  coordToAnchor,
  onSelect,
  onUpdate,
  onDuplicate,
  onDelete,
  onOpenPositionSettings,
}: Props) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = dragState;
  const coordToAnchorRef = useRef(coordToAnchor);
  coordToAnchorRef.current = coordToAnchor;
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  // Close context menu on any outside click or Escape
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtxMenu(null);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [ctxMenu]);

  // Global pointer drag listeners for smooth 60fps handle adjustment
  useEffect(() => {
    if (!dragState) return;

    const handleMove = (e: PointerEvent) => {
      const current = dragRef.current;
      const svg = svgRef.current;
      if (!current || !svg) return;
      const rect = svg.getBoundingClientRect();
      const anchor = coordToAnchorRef.current(e.clientX - rect.left, e.clientY - rect.top);
      if (!anchor) return;

      const nextPts = current.points.map((p) => ({ ...p }));

      if (current.handleKind === "point") {
        if (current.handleIndex >= 0 && current.handleIndex < nextPts.length) {
          nextPts[current.handleIndex] = anchor;
        }
      } else if (current.isLong !== undefined && nextPts.length >= 3) {
        const isLong = current.isLong;
        const entry = nextPts[0];
        const minDelta = Math.max(Math.abs(entry.price) * 0.0001, 1e-8);

        if (current.handleKind === "pos_entry") {
          nextPts[0] = anchor;
          const nextRight = Math.max(nextPts[1].time, anchor.time + intervalSeconds);
          nextPts[1] = { ...nextPts[1], time: nextRight };
          nextPts[2] = { ...nextPts[2], time: nextRight };
        } else if (current.handleKind === "pos_sl") {
          const slPrice = isLong
            ? Math.min(anchor.price, entry.price - minDelta)
            : Math.max(anchor.price, entry.price + minDelta);
          const rightTime = Math.max(anchor.time, entry.time + intervalSeconds);
          nextPts[1] = { time: rightTime, price: slPrice };
          nextPts[2] = { ...nextPts[2], time: rightTime };
        } else if (current.handleKind === "pos_tp") {
          const tpPrice = isLong
            ? Math.max(anchor.price, entry.price + minDelta)
            : Math.min(anchor.price, entry.price - minDelta);
          const rightTime = Math.max(anchor.time, entry.time + intervalSeconds);
          nextPts[2] = { time: rightTime, price: tpPrice };
          nextPts[1] = { ...nextPts[1], time: rightTime };
        } else if (current.handleKind === "pos_right") {
          const rightTime = Math.max(anchor.time, entry.time + intervalSeconds);
          nextPts[1] = { ...nextPts[1], time: rightTime };
          nextPts[2] = { ...nextPts[2], time: rightTime };
        }
      }

      setDragState({ ...current, points: nextPts });
    };

    const handleUp = () => {
      const finished = dragRef.current;
      setDragState(null);
      if (finished) {
        onUpdateRef.current(finished.id, { points: finished.points });
      }
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [dragState !== null, intervalSeconds]);

  const startHandleDrag = (
    e: React.PointerEvent<SVGCircleElement>,
    drawing: ChartDrawing,
    handleKind: DragHandleKind,
    handleIndex: number,
    isLong?: boolean
  ) => {
    if (!interactive || locked) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture isn't supported
    }
    onSelect(drawing.id);
    const pts =
      (drawing.type === "long_position" || drawing.type === "short_position") && isLong !== undefined
        ? normalizePositionPoints(drawing.points, isLong, intervalSeconds)
        : drawing.points.map((p) => ({ ...p }));
    setDragState({ id: drawing.id, handleKind, handleIndex, points: pts, isLong });
  };

  if (hidden && !draftDrawing) return null;

  const effectiveDrawings = dragState
    ? drawings.map((d) => (d.id === dragState.id ? { ...d, points: dragState.points } : d))
    : drawings;

  const list = hidden
    ? draftDrawing
      ? [draftDrawing]
      : []
    : draftDrawing
      ? [...effectiveDrawings, draftDrawing]
      : effectiveDrawings;

  const selected = !hidden && !locked ? effectiveDrawings.find((d) => d.id === selectedId) ?? null : null;
  const ctxDrawing = ctxMenu ? effectiveDrawings.find((d) => d.id === ctxMenu.id) ?? null : null;
  const isSelectedPos = selected !== null && (selected.type === "long_position" || selected.type === "short_position");

  const renderShape = (d: ChartDrawing, isDraft: boolean) => {
    const isSel = !isDraft && d.id === selectedId;
    const isHov = !isDraft && d.id === hoveredId;
    const pts = d.points.map((a) => projectPoint(a));
    if (pts.length === 0 || pts.some((p) => p === null)) return null;
    const sp = pts as ScreenPoint[];
    const dash = dashArray(d.lineStyle);
    const pointerEvents = interactive && !locked && !isDraft ? "stroke" : "none";
    const fillPE = interactive && !locked && !isDraft ? "all" : "none";
    const handlePE = interactive && !locked && !isDraft ? "all" : "none";

    const selectHandler = (e: React.MouseEvent) => {
      if (!interactive || locked || isDraft) return;
      e.stopPropagation();
      onSelect(d.id);
    };

    const renderHandleCircle = (
      key: string,
      cx: number,
      cy: number,
      strokeColor: string,
      cursor: string,
      handleKind: DragHandleKind,
      handleIndex: number,
      title: string,
      isLong?: boolean
    ) => (
      <g key={key}>
        <circle
          cx={cx}
          cy={cy}
          r={16}
          fill="transparent"
          style={{ pointerEvents: handlePE, cursor, touchAction: "none" }}
          onPointerDown={(e) => startHandleDrag(e, d, handleKind, handleIndex, isLong)}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <title>{title}</title>
        </circle>
        <circle
          cx={cx}
          cy={cy}
          r={4}
          fill="#131722"
          stroke={strokeColor}
          strokeWidth={1.75}
          style={{ pointerEvents: "none" }}
        />
      </g>
    );

    const renderHandles = () =>
      isSel ? (
        <>
          {sp.map((pt, idx) =>
            renderHandleCircle(`h-${idx}`, pt.x, pt.y, d.color, "grab", "point", idx, "Drag to adjust")
          )}
        </>
      ) : null;

    switch (d.type) {
      case "trendline": {
        if (sp.length < 2) return null;
        return (
          <g key={d.id} onClick={selectHandler}>
            <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke="transparent" strokeWidth={12} style={{ pointerEvents, cursor: "pointer" }} />
            <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray={dash} />
            {renderHandles()}
          </g>
        );
      }

      case "ray":
      case "extended": {
        if (sp.length < 2) return null;
        const ext = extendLinePoints(sp[0], sp[1], chartWidth, chartHeight, d.type === "extended");
        return (
          <g key={d.id} onClick={selectHandler}>
            <line x1={ext.x1} y1={ext.y1} x2={ext.x2} y2={ext.y2} stroke="transparent" strokeWidth={12} style={{ pointerEvents, cursor: "pointer" }} />
            <line x1={ext.x1} y1={ext.y1} x2={ext.x2} y2={ext.y2} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray={dash} />
            {renderHandles()}
          </g>
        );
      }

      case "hline": {
        const y = sp[0].y;
        const labelText = fmtPrice(d.points[0].price);
        return (
          <g key={d.id} onClick={selectHandler}>
            <line x1={0} y1={y} x2={chartWidth} y2={y} stroke="transparent" strokeWidth={12} style={{ pointerEvents, cursor: "pointer" }} />
            <line x1={0} y1={y} x2={chartWidth} y2={y} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray={dash} />
            <rect x={Math.max(4, chartWidth - 78)} y={y - 9} width={72} height={18} rx={3} fill={d.color} />
            <text x={Math.max(40, chartWidth - 42)} y={y + 3.5} fill="#fff" fontSize={10} fontWeight={700} textAnchor="middle">
              {labelText}
            </text>
            {isSel && renderHandleCircle("h-0", chartWidth / 2, y, d.color, "ns-resize", "point", 0, "Drag to move level")}
          </g>
        );
      }

      case "hray": {
        const y = sp[0].y;
        return (
          <g key={d.id} onClick={selectHandler}>
            <line x1={sp[0].x} y1={y} x2={chartWidth} y2={y} stroke="transparent" strokeWidth={12} style={{ pointerEvents, cursor: "pointer" }} />
            <line x1={sp[0].x} y1={y} x2={chartWidth} y2={y} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray={dash} />
            <circle cx={sp[0].x} cy={y} r={3} fill={d.color} />
            {renderHandles()}
          </g>
        );
      }

      case "vline": {
        const x = sp[0].x;
        return (
          <g key={d.id} onClick={selectHandler}>
            <line x1={x} y1={0} x2={x} y2={chartHeight} stroke="transparent" strokeWidth={12} style={{ pointerEvents, cursor: "pointer" }} />
            <line x1={x} y1={0} x2={x} y2={chartHeight} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray={dash} />
            {isSel && renderHandleCircle("h-0", x, chartHeight / 2, d.color, "ew-resize", "point", 0, "Drag to move line")}
          </g>
        );
      }

      case "arrow": {
        if (sp.length < 2) return null;
        const markerId = `arrow-${d.id}`;
        return (
          <g key={d.id} onClick={selectHandler}>
            <defs>
              <marker id={markerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,0 L8,4 L0,8 Z" fill={d.color} />
              </marker>
            </defs>
            <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke="transparent" strokeWidth={12} style={{ pointerEvents, cursor: "pointer" }} />
            <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray={dash} markerEnd={`url(#${markerId})`} />
            {renderHandles()}
          </g>
        );
      }

      case "channel": {
        if (sp.length < 2) return null;
        if (sp.length < 3) {
          return (
            <g key={d.id}>
              <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke={d.color} strokeWidth={d.lineWidth} />
              {renderHandles()}
            </g>
          );
        }
        const dx = sp[1].x - sp[0].x || 1;
        const t = (sp[2].x - sp[0].x) / dx;
        const baseAtP3Y = sp[0].y + (sp[1].y - sp[0].y) * t;
        const dy = sp[2].y - baseAtP3Y;
        const q0 = { x: sp[0].x, y: sp[0].y + dy };
        const q1 = { x: sp[1].x, y: sp[1].y + dy };
        const mid0 = { x: sp[0].x, y: sp[0].y + dy / 2 };
        const mid1 = { x: sp[1].x, y: sp[1].y + dy / 2 };
        const poly = `${sp[0].x},${sp[0].y} ${sp[1].x},${sp[1].y} ${q1.x},${q1.y} ${q0.x},${q0.y}`;
        return (
          <g key={d.id} onClick={selectHandler}>
            <polygon points={poly} fill={d.color} fillOpacity={0.12} style={{ pointerEvents: fillPE, cursor: "pointer" }} />
            <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke={d.color} strokeWidth={d.lineWidth} />
            <line x1={q0.x} y1={q0.y} x2={q1.x} y2={q1.y} stroke={d.color} strokeWidth={d.lineWidth} />
            <line x1={mid0.x} y1={mid0.y} x2={mid1.x} y2={mid1.y} stroke={d.color} strokeWidth={1} strokeDasharray="4,4" />
            {renderHandles()}
          </g>
        );
      }

      case "fib_retracement": {
        if (sp.length < 2) return null;
        const left = Math.min(sp[0].x, sp[1].x);
        const right = Math.max(sp[0].x, sp[1].x, left + 80);
        const pStart = d.points[0].price;
        const pEnd = d.points[1].price;
        const diff = pEnd - pStart;
        return (
          <g key={d.id} onClick={selectHandler}>
            <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke="#787b86" strokeWidth={1} strokeDasharray="3,3" />
            {FIB_RETRACE_LEVELS.map(({ level, color }, idx) => {
              const lvlPrice = pEnd - diff * level;
              const projected = projectPoint({ time: d.points[0].time, price: lvlPrice });
              if (!projected) return null;
              const nextLvl = FIB_RETRACE_LEVELS[idx + 1];
              let band = null;
              if (nextLvl) {
                const nextPrice = pEnd - diff * nextLvl.level;
                const nextProj = projectPoint({ time: d.points[0].time, price: nextPrice });
                if (nextProj) {
                  band = (
                    <rect
                      x={left} y={Math.min(projected.y, nextProj.y)} width={right - left} height={Math.abs(nextProj.y - projected.y)}
                      fill={color} fillOpacity={0.07} style={{ pointerEvents: fillPE, cursor: "pointer" }}
                    />
                  );
                }
              }
              return (
                <g key={level}>
                  {band}
                  <line x1={left} y1={projected.y} x2={right} y2={projected.y} stroke={color} strokeWidth={1} />
                  <text x={left + 4} y={projected.y - 3} fill={color} fontSize={10} fontWeight={600}>
                    {level} ({fmtPrice(lvlPrice)})
                  </text>
                </g>
              );
            })}
            {renderHandles()}
          </g>
        );
      }

      case "fib_extension": {
        if (sp.length < 2) return null;
        if (sp.length < 3) {
          return (
            <g key={d.id}>
              <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke={d.color} strokeWidth={1} strokeDasharray="3,3" />
              {renderHandles()}
            </g>
          );
        }
        const move = d.points[1].price - d.points[0].price;
        const cPrice = d.points[2].price;
        const left = sp[2].x;
        const right = Math.max(left + 140, chartWidth - 95);
        return (
          <g key={d.id} onClick={selectHandler}>
            <polyline points={`${sp[0].x},${sp[0].y} ${sp[1].x},${sp[1].y} ${sp[2].x},${sp[2].y}`} fill="none" stroke="#787b86" strokeWidth={1} strokeDasharray="3,3" />
            {FIB_EXT_LEVELS.map(({ level, color }) => {
              const lvlPrice = cPrice + move * level;
              const projected = projectPoint({ time: d.points[2].time, price: lvlPrice });
              if (!projected) return null;
              return (
                <g key={level}>
                  <line x1={left} y1={projected.y} x2={right} y2={projected.y} stroke={color} strokeWidth={1} style={{ pointerEvents, cursor: "pointer" }} />
                  <text x={left + 4} y={projected.y - 3} fill={color} fontSize={10} fontWeight={600}>
                    {level} ({fmtPrice(lvlPrice)})
                  </text>
                </g>
              );
            })}
            {renderHandles()}
          </g>
        );
      }

      case "rectangle": {
        if (sp.length < 2) return null;
        const x = Math.min(sp[0].x, sp[1].x);
        const y = Math.min(sp[0].y, sp[1].y);
        const w = Math.max(1, Math.abs(sp[1].x - sp[0].x));
        const h = Math.max(1, Math.abs(sp[1].y - sp[0].y));
        return (
          <g key={d.id} onClick={selectHandler}>
            <rect x={x} y={y} width={w} height={h} fill={d.color} fillOpacity={d.fillOpacity ?? 0.14} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray={dash} style={{ pointerEvents: fillPE, cursor: "pointer" }} />
            {renderHandles()}
          </g>
        );
      }

      case "ellipse": {
        if (sp.length < 2) return null;
        const cx = (sp[0].x + sp[1].x) / 2;
        const cy = (sp[0].y + sp[1].y) / 2;
        const rx = Math.max(1, Math.abs(sp[1].x - sp[0].x) / 2);
        const ry = Math.max(1, Math.abs(sp[1].y - sp[0].y) / 2);
        return (
          <g key={d.id} onClick={selectHandler}>
            <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={d.color} fillOpacity={d.fillOpacity ?? 0.14} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray={dash} style={{ pointerEvents: fillPE, cursor: "pointer" }} />
            {renderHandles()}
          </g>
        );
      }

      case "triangle": {
        if (sp.length < 2) return null;
        const poly = sp.map((p) => `${p.x},${p.y}`).join(" ");
        return (
          <g key={d.id} onClick={selectHandler}>
            {sp.length === 3 ? (
              <polygon points={poly} fill={d.color} fillOpacity={d.fillOpacity ?? 0.14} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray={dash} style={{ pointerEvents: fillPE, cursor: "pointer" }} />
            ) : (
              <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke={d.color} strokeWidth={d.lineWidth} />
            )}
            {renderHandles()}
          </g>
        );
      }

      case "brush":
      case "path": {
        if (sp.length < 2) return null;
        const ptsStr = sp.map((p) => `${p.x},${p.y}`).join(" ");
        return (
          <g key={d.id} onClick={selectHandler}>
            <polyline points={ptsStr} fill="none" stroke="transparent" strokeWidth={12} style={{ pointerEvents, cursor: "pointer" }} />
            <polyline points={ptsStr} fill="none" stroke={d.color} strokeWidth={d.lineWidth} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={dash} />
            {d.type === "path" && sp.map((p, idx) => <circle key={idx} cx={p.x} cy={p.y} r={3} fill={d.color} />)}
            {d.type === "path" && renderHandles()}
          </g>
        );
      }

      case "text": {
        const text = d.text || "Note";
        const w = Math.max(48, text.length * 7 + 16);
        return (
          <g key={d.id} onClick={selectHandler} style={{ pointerEvents: fillPE, cursor: "pointer" }}>
            <rect x={sp[0].x} y={sp[0].y - 14} width={w} height={24} rx={4} fill="rgba(30, 34, 45, 0.88)" stroke={isSel ? d.color : "rgba(255,255,255,0.12)"} strokeWidth={1} />
            <text x={sp[0].x + 8} y={sp[0].y + 2} fill={d.color} fontSize={12} fontWeight={600}>{text}</text>
            {renderHandles()}
          </g>
        );
      }

      case "callout": {
        if (sp.length < 2) return null;
        const text = d.text || "Callout";
        const w = Math.max(60, text.length * 6.8 + 16);
        return (
          <g key={d.id} onClick={selectHandler} style={{ pointerEvents: fillPE, cursor: "pointer" }}>
            <circle cx={sp[0].x} cy={sp[0].y} r={3.5} fill={d.color} />
            <line x1={sp[0].x} y1={sp[0].y} x2={sp[1].x} y2={sp[1].y} stroke={d.color} strokeWidth={1.5} />
            <rect x={sp[1].x} y={sp[1].y - 14} width={w} height={24} rx={4} fill={d.color} />
            <text x={sp[1].x + 8} y={sp[1].y + 2} fill="#fff" fontSize={11} fontWeight={600}>{text}</text>
            {renderHandles()}
          </g>
        );
      }

      case "price_label": {
        const txt = fmtPrice(d.points[0].price);
        const w = Math.max(54, txt.length * 6.8 + 14);
        return (
          <g key={d.id} onClick={selectHandler} style={{ pointerEvents: fillPE, cursor: "pointer" }}>
            <circle cx={sp[0].x} cy={sp[0].y} r={3} fill={d.color} />
            <rect x={sp[0].x + 6} y={sp[0].y - 10} width={w} height={20} rx={3} fill={d.color} />
            <text x={sp[0].x + 6 + w / 2} y={sp[0].y + 3.5} fill="#fff" fontSize={10} fontWeight={700} textAnchor="middle">{txt}</text>
            {renderHandles()}
          </g>
        );
      }

      case "long_position":
      case "short_position": {
        if (d.points.length < 2) return null;
        const isLong = d.type === "long_position";
        const [entryA, slA, tpA] = normalizePositionPoints(d.points, isLong, intervalSeconds);
        const cfg = d.positionConfig
          ? { ...defaultPositionConfig(entryA.price), ...d.positionConfig }
          : defaultPositionConfig(entryA.price);

        const entryP = projectPoint(entryA);
        const slP = projectPoint(slA);
        const tpP = projectPoint(tpA);
        if (!entryP || !slP || !tpP) return null;

        const left = Math.min(entryP.x, slP.x);
        const right = Math.max(left + 90, Math.max(entryP.x, slP.x));
        const midX = (left + right) / 2;

        const showDetails = cfg.alwaysShowStats || isSel || isHov;
        const showEdgePrices = cfg.showPriceLabels && showDetails;

        const handleContextMenu = (e: React.MouseEvent) => {
          if (!interactive || isDraft) return;
          e.preventDefault();
          e.stopPropagation();
          onSelect(d.id);
          const rect = svgRef.current?.getBoundingClientRect();
          setCtxMenu({
            id: d.id,
            x: rect ? e.clientX - rect.left : e.clientX,
            y: rect ? e.clientY - rect.top : e.clientY,
          });
        };

        return (
          <g
            key={d.id}
            onClick={selectHandler}
            onDoubleClick={(e) => {
              if (!interactive || isDraft) return;
              e.stopPropagation();
              onOpenPositionSettings(d, "inputs");
            }}
            onContextMenu={handleContextMenu}
            onMouseEnter={() => setHoveredId(d.id)}
            onMouseLeave={() => setHoveredId((curr) => (curr === d.id ? null : curr))}
          >
            {/* Profit Zone — soft sleek translucent fill */}
            <rect
              x={left}
              y={Math.min(entryP.y, tpP.y)}
              width={right - left}
              height={Math.max(1, Math.abs(tpP.y - entryP.y))}
              fill={cfg.targetColor}
              fillOpacity={showDetails ? 0.19 : 0.14}
              stroke={cfg.showLines ? cfg.targetColor : "none"}
              strokeOpacity={showDetails ? 0.85 : 0.55}
              strokeWidth={1}
              style={{ pointerEvents: fillPE, cursor: "pointer" }}
            />
            {/* Risk Zone — soft sleek translucent fill */}
            <rect
              x={left}
              y={Math.min(entryP.y, slP.y)}
              width={right - left}
              height={Math.max(1, Math.abs(slP.y - entryP.y))}
              fill={cfg.stopColor}
              fillOpacity={showDetails ? 0.19 : 0.14}
              stroke={cfg.showLines ? cfg.stopColor : "none"}
              strokeOpacity={showDetails ? 0.85 : 0.55}
              strokeWidth={1}
              style={{ pointerEvents: fillPE, cursor: "pointer" }}
            />
            {/* Entry Line */}
            {cfg.showLines && (
              <line
                x1={left}
                y1={entryP.y}
                x2={right}
                y2={entryP.y}
                stroke="#9aa3b2"
                strokeOpacity={showDetails ? 0.95 : 0.65}
                strokeWidth={1}
              />
            )}

            {/* Compact right-edge Price Labels (shown on hover/select or Always Show Stats) */}
            {showEdgePrices && (
              <>
                <rect x={right + 4} y={tpP.y - 8} width={58} height={16} rx={3} fill="rgba(19, 23, 34, 0.92)" stroke={cfg.targetColor} strokeWidth={1} />
                <text x={right + 33} y={tpP.y + 3} fill={cfg.targetColor} fontSize={9} fontWeight={600} textAnchor="middle">
                  {fmtPrice(tpA.price)}
                </text>
                <rect x={right + 4} y={entryP.y - 8} width={58} height={16} rx={3} fill="rgba(19, 23, 34, 0.92)" stroke="#434651" strokeWidth={1} />
                <text x={right + 33} y={entryP.y + 3} fill="#d1d4dc" fontSize={9} fontWeight={600} textAnchor="middle">
                  {fmtPrice(entryA.price)}
                </text>
                <rect x={right + 4} y={slP.y - 8} width={58} height={16} rx={3} fill="rgba(19, 23, 34, 0.92)" stroke={cfg.stopColor} strokeWidth={1} />
                <text x={right + 33} y={slP.y + 3} fill={cfg.stopColor} fontSize={9} fontWeight={600} textAnchor="middle">
                  {fmtPrice(slA.price)}
                </text>
              </>
            )}

            {/* Subtle armed single-alert dot */}
            {cfg.alertEnabled && (
              <g style={{ pointerEvents: "none" }}>
                <circle cx={left - 8} cy={entryP.y} r={5} fill="#2962ff" />
                <text x={left - 8} y={entryP.y + 2.8} fill="#fff" fontSize={7.5} fontWeight={800} textAnchor="middle">
                  !
                </text>
              </g>
            )}

            {/* Crisp draggable handles (only when hovered or selected) */}
            {(isSel || isHov) && (
              <>
                {renderHandleCircle("pos-entry", left, entryP.y, "#e2e8f0", "move", "pos_entry", 0, "Drag to adjust Entry price & start time", isLong)}
                {renderHandleCircle("pos-tp", midX, tpP.y, cfg.targetColor, "ns-resize", "pos_tp", 2, "Drag freely to adjust Take Profit (TP)", isLong)}
                {renderHandleCircle("pos-sl", midX, slP.y, cfg.stopColor, "ns-resize", "pos_sl", 1, "Drag freely to adjust Stop Loss (SL)", isLong)}
                {renderHandleCircle("pos-right", right, entryP.y, "#70a0ff", "ew-resize", "pos_right", 1, "Drag to resize width", isLong)}
              </>
            )}
          </g>
        );
      }

      case "price_range":
      case "date_range":
      case "measure": {
        if (sp.length < 2) return null;
        const x = Math.min(sp[0].x, sp[1].x);
        const y = Math.min(sp[0].y, sp[1].y);
        const w = Math.max(2, Math.abs(sp[1].x - sp[0].x));
        const h = Math.max(2, Math.abs(sp[1].y - sp[0].y));
        const dp = d.points[1].price - d.points[0].price;
        const dpPct = d.points[0].price !== 0 ? (dp / d.points[0].price) * 100 : 0;
        const dt = d.points[1].time - d.points[0].time;
        const bars = Math.round(Math.abs(dt) / Math.max(1, intervalSeconds));
        const isPos = dp >= 0;
        const boxColor = d.type === "date_range" ? "#2962ff" : isPos ? "#089981" : "#f23645";
        const line1 =
          d.type === "date_range"
            ? `${bars} bars · ${fmtSpan(dt)}`
            : `${dp >= 0 ? "+" : ""}${fmtPrice(dp)} (${dpPct >= 0 ? "+" : ""}${dpPct.toFixed(2)}%)`;
        const line2 = d.type === "price_range" || d.type === "date_range" ? "" : `${bars} bars · ${fmtSpan(dt)}`;
        const badgeW = Math.max(115, line1.length * 6.5 + 18);
        const badgeH = line2 ? 32 : 20;
        const cx = x + w / 2;
        const cy = y + h / 2;
        return (
          <g
            key={d.id}
            onClick={selectHandler}
            onMouseEnter={() => setHoveredId(d.id)}
            onMouseLeave={() => setHoveredId((curr) => (curr === d.id ? null : curr))}
          >
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              fill={boxColor}
              fillOpacity={isSel || isHov ? 0.16 : 0.1}
              stroke={boxColor}
              strokeOpacity={isSel || isHov ? 0.85 : 0.5}
              strokeWidth={1}
              strokeDasharray="3,3"
              style={{ pointerEvents: fillPE, cursor: "pointer" }}
            />
            {(isDraft || isSel || isHov) && (
              <>
                <rect
                  x={cx - badgeW / 2}
                  y={cy - badgeH / 2}
                  width={badgeW}
                  height={badgeH}
                  rx={4}
                  fill="rgba(19, 23, 34, 0.90)"
                  stroke={boxColor}
                  strokeOpacity={0.8}
                  strokeWidth={1}
                  style={{ pointerEvents: "none" }}
                />
                <text
                  x={cx}
                  y={cy + (line2 ? -2 : 3.5)}
                  fill="#e6e9f0"
                  fontSize={9.5}
                  fontWeight={600}
                  textAnchor="middle"
                  style={{ pointerEvents: "none" }}
                >
                  {line1}
                </text>
                {line2 && (
                  <text
                    x={cx}
                    y={cy + 10}
                    fill="#9aa3b2"
                    fontSize={9}
                    textAnchor="middle"
                    style={{ pointerEvents: "none" }}
                  >
                    {line2}
                  </text>
                )}
              </>
            )}
            {renderHandles()}
          </g>
        );
      }
    }
  };

  return (
    <>
      <svg
        ref={svgRef}
        className="tv-drawings-svg"
        aria-label="Chart drawings"
        style={dragState ? { touchAction: "none" } : undefined}
      >
        {list.map((d) => renderShape(d, draftDrawing?.id === d.id))}
      </svg>

      {selected && (
        <div className="tv-drawing-toolbar" role="toolbar" aria-label="Selected drawing options">
          {!isSelectedPos && (
            <>
              <div className="tv-dt-colors">
                {DRAWING_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`tv-dt-swatch ${selected.color === c ? "active" : ""}`}
                    style={{ backgroundColor: c }}
                    onClick={() => onUpdate(selected.id, { color: c })}
                    aria-label={`Set color ${c}`}
                  />
                ))}
              </div>
              <span className="tv-dt-sep" />
              {(["solid", "dashed", "dotted"] as DrawingLineStyle[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`tv-dt-btn ${selected.lineStyle === st ? "active" : ""}`}
                  onClick={() => onUpdate(selected.id, { lineStyle: st })}
                >
                  {st[0].toUpperCase()}
                </button>
              ))}
              <span className="tv-dt-sep" />
            </>
          )}

          {isSelectedPos && (
            <>
              <button
                type="button"
                className="tv-dt-btn tv-dt-text-btn"
                onClick={() => onOpenPositionSettings(selected, "inputs")}
                title="Position Inputs & Style Settings"
              >
                <Settings size={13} />
                <span>Settings</span>
              </button>
              <button
                type="button"
                className={`tv-dt-btn tv-dt-text-btn ${selected.positionConfig?.alertEnabled ? "active" : ""}`}
                onClick={() => onOpenPositionSettings(selected, "alert")}
                title="Add Alert on Entry, SL, and TP"
              >
                <Bell size={13} />
                <span>{selected.positionConfig?.alertEnabled ? "Alert On" : "Add Alert"}</span>
              </button>
              <span className="tv-dt-sep" />
            </>
          )}

          <button type="button" className="tv-dt-btn" onClick={() => onDuplicate(selected.id)} title="Duplicate">
            <Copy size={13} />
          </button>
          <button type="button" className="tv-dt-btn tv-danger-hover" onClick={() => onDelete(selected.id)} title="Delete (Del)">
            <Trash2 size={13} />
          </button>
        </div>
      )}

      {/* Right-click context menu for Long / Short Position */}
      {ctxMenu && ctxDrawing && (
        <div
          className="tv-ctx-menu"
          style={{ left: Math.min(ctxMenu.x, chartWidth - 230), top: Math.min(ctxMenu.y, chartHeight - 160) }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="tv-ctx-item"
            onClick={() => {
              onOpenPositionSettings(ctxDrawing, "inputs");
              setCtxMenu(null);
            }}
          >
            <Settings size={13} />
            <span>Settings…</span>
          </button>
          <button
            type="button"
            className="tv-ctx-item"
            onClick={() => {
              onOpenPositionSettings(ctxDrawing, "alert");
              setCtxMenu(null);
            }}
          >
            <Bell size={13} />
            <span>Add alert on {ctxDrawing.type === "long_position" ? "long" : "short"} position…</span>
          </button>
          <div className="tv-ctx-sep" />
          <button
            type="button"
            className="tv-ctx-item"
            onClick={() => {
              onDuplicate(ctxDrawing.id);
              setCtxMenu(null);
            }}
          >
            <Copy size={13} />
            <span>Duplicate</span>
          </button>
          <button
            type="button"
            className="tv-ctx-item tv-danger-hover"
            onClick={() => {
              onDelete(ctxDrawing.id);
              setCtxMenu(null);
            }}
          >
            <Trash2 size={13} />
            <span>Remove</span>
          </button>
        </div>
      )}
    </>
  );
}
