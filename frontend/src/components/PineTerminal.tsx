import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FilePlus2,
  Maximize2,
  Play,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { BUILTIN_INDICATORS, STARTER_PINE_TEMPLATE, compileAndRunPine } from "../pine";
import type {
  ActiveChartIndicator,
  PineCandle,
  PineContext,
  PineExecutionResult,
  SavedIndicator,
} from "../types/pine";

export interface PineDraft {
  id?: string;
  name: string;
  short_name: string;
  description: string;
  code: string;
  overlay: boolean;
}

interface Props {
  mode: "full" | "drawer";
  draft: PineDraft;
  savedIndicators: SavedIndicator[];
  activeIndicators: ActiveChartIndicator[];
  candles: PineCandle[];
  context: PineContext;
  backendSynced: boolean;
  onDraftChange: (draft: PineDraft) => void;
  onSave: (draft: PineDraft) => Promise<SavedIndicator>;
  onDelete: (id: string) => Promise<void>;
  onDuplicate: (ind: SavedIndicator) => Promise<SavedIndicator>;
  onAddOrUpdateChart: (ind: { id: string; name: string; code: string }) => void;
  onSwitchToChart?: () => void;
  onMaximizeToFull?: () => void;
  onCloseDrawer?: () => void;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Lightweight Pine Script syntax highlighter for the transparent textarea overlay
function highlightPine(code: string): string {
  const tokenRe =
    /(\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[0-9a-fA-F]{3,8}\b|\b(?:ta|math|color|input|str|array|plot|hline|shape|location|size|strategy|syminfo|timeframe|barstate|request|label|line|box|table)\.[a-zA-Z_][a-zA-Z0-9_]*\b|\b(?:indicator|study|strategy|plot|plotshape|plotchar|hline|fill|barcolor|bgcolor|nz|na|fixnan|if|else|for|to|by|while|switch|var|varip|true|false|and|or|not|int|float|bool|string|color|break|continue)\b|\b\d+(?:\.\d+)?\b)/g;

  let result = "";
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(code)) !== null) {
    if (match.index > lastIdx) {
      result += escapeHtml(code.slice(lastIdx, match.index));
    }
    const tok = match[0];
    const esc = escapeHtml(tok);
    if (tok.startsWith("//")) {
      result += `<span class="pk-comment">${esc}</span>`;
    } else if (tok.startsWith('"') || tok.startsWith("'")) {
      result += `<span class="pk-string">${esc}</span>`;
    } else if (tok.startsWith("#")) {
      result += `<span class="pk-color">${esc}</span>`;
    } else if (/^\d/.test(tok)) {
      result += `<span class="pk-num">${esc}</span>`;
    } else if (tok.includes(".")) {
      result += `<span class="pk-builtin">${esc}</span>`;
    } else if (
      ["indicator", "study", "strategy", "plot", "plotshape", "plotchar", "hline", "fill", "barcolor", "bgcolor", "nz", "fixnan"].includes(tok)
    ) {
      result += `<span class="pk-func">${esc}</span>`;
    } else {
      result += `<span class="pk-kw">${esc}</span>`;
    }
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < code.length) {
    result += escapeHtml(code.slice(lastIdx));
  }
  return result + "\n";
}

export default function PineTerminal({
  mode,
  draft,
  savedIndicators,
  activeIndicators,
  candles,
  context,
  backendSynced,
  onDraftChange,
  onSave,
  onDelete,
  onDuplicate,
  onAddOrUpdateChart,
  onSwitchToChart,
  onMaximizeToFull,
  onCloseDrawer,
}: Props) {
  const [search, setSearch] = useState("");
  const [templatesOpen, setTemplatesOpen] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [consoleTab, setConsoleTab] = useState<"console" | "outputs">("console");
  const [runResult, setRunResult] = useState<PineExecutionResult | null>(null);
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const lines = useMemo(() => draft.code.split("\n"), [draft.code]);
  const highlightedHtml = useMemo(() => highlightPine(draft.code), [draft.code]);

  const errorLines = useMemo(() => {
    const set = new Set<number>();
    for (const d of runResult?.diagnostics ?? []) {
      if (d.severity === "error" && d.line) set.add(d.line);
    }
    return set;
  }, [runResult]);

  const activeIds = useMemo(
    () => new Set(activeIndicators.map((a) => a.indicatorId)),
    [activeIndicators]
  );

  const filteredSaved = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return savedIndicators;
    return savedIndicators.filter(
      (i) => i.name.toLowerCase().includes(q) || i.short_name.toLowerCase().includes(q)
    );
  }, [search, savedIndicators]);

  const flashToast = useCallback((msg: string) => {
    setSaveToast(msg);
    window.setTimeout(() => setSaveToast(null), 2400);
  }, []);

  const handleRun = useCallback(() => {
    const res = compileAndRunPine(draft.code, candles, {}, context);
    setRunResult(res);
    return res;
  }, [draft.code, candles, context]);

  const handleSave = useCallback(
    async (forceNew = false) => {
      setSaving(true);
      try {
        const res = compileAndRunPine(draft.code, candles, {}, context);
        setRunResult(res);
        const saved = await onSave({
          ...draft,
          id: forceNew ? undefined : draft.id,
          name: forceNew ? `${draft.name} (Copy)` : draft.name,
          overlay: res.ok ? res.overlay : draft.overlay,
        });
        onDraftChange({
          id: saved.id,
          name: saved.name,
          short_name: saved.short_name,
          description: saved.description,
          code: saved.code,
          overlay: saved.overlay,
        });
        setDirty(false);
        flashToast(saved.localOnly ? "Saved locally" : "Saved to database");
        return saved;
      } finally {
        setSaving(false);
      }
    },
    [draft, candles, context, onSave, onDraftChange, flashToast]
  );

  const handleApplyToChart = useCallback(async () => {
    const res = handleRun();
    if (!res.ok) {
      setConsoleTab("console");
      return;
    }
    let id = draft.id;
    let name = draft.name || res.title;
    if (!id || dirty) {
      const saved = await handleSave(false);
      id = saved.id;
      name = saved.name;
    }
    onAddOrUpdateChart({ id: id ?? `temp-${Date.now()}`, name, code: draft.code });
    flashToast("Applied to chart");
  }, [handleRun, draft, dirty, handleSave, onAddOrUpdateChart, flashToast]);

  const handleNewScript = () => {
    onDraftChange({
      name: "Untitled Indicator",
      short_name: "Custom",
      description: "",
      code: STARTER_PINE_TEMPLATE,
      overlay: true,
    });
    setDirty(true);
    setRunResult(null);
  };

  const syncScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const updateCursorPos = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    const before = ta.value.slice(0, ta.selectionStart);
    const parts = before.split("\n");
    setCursorPos({ line: parts.length, col: parts[parts.length - 1].length + 1 });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void handleSave(false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleRun();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = ta.value.slice(0, start) + "    " + ta.value.slice(end);
      onDraftChange({ ...draft, code: next });
      setDirty(true);
      window.requestAnimationFrame(() => {
        ta.selectionStart = start + 4;
        ta.selectionEnd = start + 4;
      });
    }
  };

  // Run initial silent compile when opening terminal with a valid draft
  useEffect(() => {
    if (candles.length > 0 && draft.code.trim()) {
      setRunResult(compileAndRunPine(draft.code, candles, {}, context));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.id, context.symbol, context.interval]);

  const isAlreadyOnChart = draft.id ? activeIds.has(draft.id) : false;

  return (
    <section className={`pine-terminal ${mode === "full" ? "pine-mode-full" : "pine-mode-drawer"}`}>
      {/* Left scripts sidebar */}
      <aside className="pine-sidebar">
        <div className="pine-sidebar-top">
          <div className="pine-sidebar-title">
            <Sparkles size={14} className="tv-accent-icon" />
            <span>Pine Scripts</span>
          </div>
          <button
            type="button"
            className="tv-tiny-btn"
            onClick={handleNewScript}
            title="New script"
          >
            <FilePlus2 size={15} />
          </button>
        </div>

        <div className="pine-search">
          <Search size={13} className="tv-muted-icon" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter saved scripts..."
          />
        </div>

        <div className="pine-script-list">
          <div className="pine-section-label">
            <span>MY SCRIPTS ({savedIndicators.length})</span>
            <span className="pine-sync-dot" title={backendSynced ? "Synced with PostgreSQL" : "Browser Local Storage"}>
              {backendSynced ? "DB" : "LOCAL"}
            </span>
          </div>

          {filteredSaved.length === 0 ? (
            <div className="pine-empty-note">Click + to create &amp; save your first Pine indicator.</div>
          ) : (
            filteredSaved.map((ind) => (
              <div
                key={ind.id}
                className={`pine-script-item ${draft.id === ind.id ? "active" : ""}`}
              >
                <button
                  type="button"
                  className="pine-script-select"
                  onClick={() => {
                    onDraftChange({
                      id: ind.id,
                      name: ind.name,
                      short_name: ind.short_name,
                      description: ind.description,
                      code: ind.code,
                      overlay: ind.overlay,
                    });
                    setDirty(false);
                  }}
                >
                  <span className={`pine-active-dot ${activeIds.has(ind.id) ? "on" : ""}`} />
                  <span className="pine-script-name">{ind.name}</span>
                </button>
                <div className="pine-script-actions">
                  <button
                    type="button"
                    className="tv-tiny-btn"
                    title="Duplicate"
                    onClick={() => void onDuplicate(ind)}
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    type="button"
                    className="tv-tiny-btn tv-danger-hover"
                    title="Delete"
                    onClick={() => {
                      void onDelete(ind.id);
                      if (draft.id === ind.id) handleNewScript();
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))
          )}

          <button
            type="button"
            className="pine-section-toggle"
            onClick={() => setTemplatesOpen((v) => !v)}
          >
            {templatesOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>TEMPLATES ({BUILTIN_INDICATORS.length})</span>
          </button>

          {templatesOpen &&
            BUILTIN_INDICATORS.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="pine-tpl-item"
                onClick={() => {
                  onDraftChange({
                    name: `${tpl.name} (Custom)`,
                    short_name: tpl.short_name,
                    description: tpl.description,
                    code: tpl.code,
                    overlay: tpl.overlay,
                  });
                  setDirty(true);
                }}
              >
                <span className="pine-tpl-name">{tpl.name}</span>
                <span className={`tv-pill ${tpl.overlay ? "overlay" : "pane"}`}>
                  {tpl.overlay ? "O" : "P"}
                </span>
              </button>
            ))}
        </div>
      </aside>

      {/* Main Editor + Console Column */}
      <div className="pine-main">
        <div className="pine-toolbar">
          <div className="pine-toolbar-left">
            <input
              type="text"
              className="pine-title-input"
              value={draft.name}
              onChange={(e) => {
                onDraftChange({ ...draft, name: e.target.value });
                setDirty(true);
              }}
              aria-label="Indicator name"
              placeholder="Indicator name..."
            />
            {dirty && <span className="pine-dirty-dot" title="Unsaved changes" />}
            {saveToast && <span className="pine-toast">{saveToast}</span>}
          </div>

          <div className="pine-toolbar-right">
            <span className="pine-ctx-badge">
              {context.symbol} · {context.interval} ({candles.length} bars)
            </span>
            <button
              type="button"
              className="tv-btn tv-btn-ghost"
              onClick={() => void handleSave(false)}
              disabled={saving}
              title="Save script (Ctrl+S)"
            >
              <Save size={14} />
              <span>{saving ? "Saving..." : "Save"}</span>
            </button>
            <button
              type="button"
              className="tv-btn tv-btn-ghost"
              onClick={() => void handleSave(true)}
              disabled={saving}
              title="Save as new indicator"
            >
              <Copy size={13} />
              <span>Save As</span>
            </button>
            <button
              type="button"
              className="tv-btn tv-btn-secondary"
              onClick={handleRun}
              title="Compile & test script (Ctrl+Enter)"
            >
              <Play size={13} />
              <span>Run</span>
            </button>
            <button
              type="button"
              className="tv-btn tv-btn-primary"
              onClick={() => void handleApplyToChart()}
            >
              <Sparkles size={13} />
              <span>{isAlreadyOnChart ? "Update on Chart" : "Add to Chart"}</span>
            </button>

            {mode === "full" && onSwitchToChart && (
              <button
                type="button"
                className="tv-btn tv-btn-ghost"
                onClick={onSwitchToChart}
                title="View chart"
              >
                <ArrowUpRight size={14} />
                <span>Chart</span>
              </button>
            )}
            {mode === "drawer" && onMaximizeToFull && (
              <button
                type="button"
                className="tv-icon-btn"
                onClick={onMaximizeToFull}
                title="Open full Pine Terminal"
              >
                <Maximize2 size={15} />
              </button>
            )}
            {mode === "drawer" && onCloseDrawer && (
              <button
                type="button"
                className="tv-icon-btn"
                onClick={onCloseDrawer}
                title="Collapse editor"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        <div className="pine-editor-wrap">
          <div ref={gutterRef} className="pine-gutter tabular-nums" aria-hidden="true">
            {lines.map((_, idx) => (
              <div
                key={idx}
                className={`pine-line-num ${errorLines.has(idx + 1) ? "error" : ""}`}
              >
                {idx + 1}
              </div>
            ))}
          </div>
          <div className="pine-code-area">
            <pre
              ref={preRef}
              className="pine-highlight"
              aria-hidden="true"
              dangerouslySetInnerHTML={{ __html: highlightedHtml }}
            />
            <textarea
              ref={textareaRef}
              className="pine-textarea"
              value={draft.code}
              onChange={(e) => {
                onDraftChange({ ...draft, code: e.target.value });
                setDirty(true);
              }}
              onScroll={syncScroll}
              onKeyDown={handleKeyDown}
              onClick={updateCursorPos}
              onKeyUp={updateCursorPos}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
            />
          </div>
        </div>

        {/* Console / Outputs panel */}
        <div className="pine-console">
          <div className="pine-console-tabs">
            <button
              type="button"
              className={`pine-console-tab ${consoleTab === "console" ? "active" : ""}`}
              onClick={() => setConsoleTab("console")}
            >
              Console
            </button>
            <button
              type="button"
              className={`pine-console-tab ${consoleTab === "outputs" ? "active" : ""}`}
              onClick={() => setConsoleTab("outputs")}
            >
              Outputs ({runResult?.plots.length ?? 0})
            </button>
            <span className="pine-cursor-pos tabular-nums">
              Ln {cursorPos.line}, Col {cursorPos.col} · Pine v5/v6
            </span>
          </div>

          <div className="pine-console-body">
            {consoleTab === "console" ? (
              runResult === null ? (
                <div className="pine-log info">Press Run or Add to Chart to compile and test your Pine Script.</div>
              ) : (
                <div className="pine-logs">
                  {runResult.ok ? (
                    <div className="pine-log ok">
                      <CheckCircle2 size={14} />
                      <span>
                        Compiled OK — &ldquo;{runResult.title}&rdquo; ({runResult.overlay ? "Overlay" : "Separate Pane"}) ·{" "}
                        {runResult.plots.length} plot(s), {runResult.hlines.length} hline(s),{" "}
                        {runResult.markers.length} marker(s), {runResult.boxes.length} box(es),{" "}
                        {runResult.lines.length} line(s), {runResult.labels.length} label(s),{" "}
                        {runResult.tables.length} table(s) · {runResult.barCount} bars in{" "}
                        {runResult.executionMs}ms
                      </span>
                    </div>
                  ) : (
                    <div className="pine-log err">
                      <AlertTriangle size={14} />
                      <span>Compilation / execution failed</span>
                    </div>
                  )}
                  {runResult.diagnostics.map((d, idx) => (
                    <div key={idx} className={`pine-log ${d.severity === "error" ? "err" : d.severity === "warning" ? "warn" : "info"}`}>
                      {d.line ? <strong>[Ln {d.line}{d.col ? `:${d.col}` : ""}] </strong> : null}
                      <span>{d.message}</span>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="pine-outputs-table tabular-nums">
                {!runResult || runResult.plots.length === 0 ? (
                  <div className="pine-empty-note">No plot outputs yet.</div>
                ) : (
                  <table>
                    <thead>
                      <tr>
                        <th>Plot Title</th>
                        <th>Style</th>
                        <th>Latest Value</th>
                        <th>Points</th>
                      </tr>
                    </thead>
                    <tbody>
                      {runResult.plots.map((p) => {
                        const last = p.points.length > 0 ? p.points[p.points.length - 1] : null;
                        return (
                          <tr key={p.id}>
                            <td>
                              <span className="pine-swatch" style={{ background: p.color }} />
                              {p.title}
                            </td>
                            <td>{p.style}</td>
                            <td>{last?.value !== null && last?.value !== undefined ? last.value.toFixed(4) : "na"}</td>
                            <td>{p.points.length}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
