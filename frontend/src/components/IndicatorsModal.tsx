import { useEffect, useMemo, useRef, useState } from "react";
import { Code2, Copy, Plus, Search, Trash2, X } from "lucide-react";
import { BUILTIN_INDICATORS } from "../pine";
import type { BuiltinIndicatorDef, SavedIndicator } from "../types/pine";

interface Props {
  open: boolean;
  savedIndicators: SavedIndicator[];
  backendSynced: boolean;
  onAddIndicator: (ind: { id: string; name: string; code: string }) => void;
  onEditInTerminal: (ind: {
    id?: string;
    name: string;
    short_name?: string;
    description?: string;
    code: string;
    overlay?: boolean;
  }) => void;
  onDuplicateSaved: (ind: SavedIndicator) => void;
  onDeleteSaved: (id: string) => void;
  onClose: () => void;
}

export default function IndicatorsModal({
  open,
  savedIndicators,
  backendSynced,
  onAddIndicator,
  onEditInTerminal,
  onDuplicateSaved,
  onDeleteSaved,
  onClose,
}: Props) {
  const [tab, setTab] = useState<"my" | "builtins">("my");
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setTab(savedIndicators.length > 0 ? "my" : "builtins");
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open, savedIndicators.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filteredSaved = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return savedIndicators;
    return savedIndicators.filter(
      (i) => i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q)
    );
  }, [query, savedIndicators]);

  const filteredBuiltins = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return BUILTIN_INDICATORS;
    return BUILTIN_INDICATORS.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        i.description.toLowerCase().includes(q)
    );
  }, [query]);

  if (!open) return null;

  const openBuiltinInTerminal = (b: BuiltinIndicatorDef) => {
    onEditInTerminal({
      name: `${b.name} (Custom)`,
      short_name: b.short_name,
      description: b.description,
      code: b.code,
      overlay: b.overlay,
    });
    onClose();
  };

  return (
    <div className="tv-modal-backdrop" onClick={onClose}>
      <div className="tv-modal tv-ind-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tv-modal-header">
          <div>
            <h3>Indicators &amp; Pine Scripts</h3>
            <span className="tv-modal-sub">
              {backendSynced ? "Synced with PostgreSQL" : "Saved locally in browser storage"}
            </span>
          </div>
          <button type="button" className="tv-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="tv-search-box">
          <Search size={16} className="tv-muted-icon" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search indicators or saved Pine scripts..."
          />
        </div>

        <div className="tv-modal-body-split">
          <nav className="tv-modal-tabs">
            <button
              type="button"
              className={`tv-modal-tab ${tab === "my" ? "active" : ""}`}
              onClick={() => setTab("my")}
            >
              <span>My Scripts</span>
              <span className="tv-tab-count">{savedIndicators.length}</span>
            </button>
            <button
              type="button"
              className={`tv-modal-tab ${tab === "builtins" ? "active" : ""}`}
              onClick={() => setTab("builtins")}
            >
              <span>Built-ins</span>
              <span className="tv-tab-count">{BUILTIN_INDICATORS.length}</span>
            </button>
          </nav>

          <div className="tv-ind-list">
            {tab === "my" ? (
              filteredSaved.length === 0 ? (
                <div className="tv-empty-ind">
                  <p>No saved Pine scripts yet.</p>
                  <button
                    type="button"
                    className="tv-btn tv-btn-primary"
                    onClick={() => {
                      onEditInTerminal({
                        name: "My Custom Indicator",
                        code: BUILTIN_INDICATORS[0].code,
                        overlay: true,
                      });
                      onClose();
                    }}
                  >
                    <Plus size={14} />
                    Create in Pine Terminal
                  </button>
                </div>
              ) : (
                filteredSaved.map((ind) => (
                  <div key={ind.id} className="tv-ind-row">
                    <button
                      type="button"
                      className="tv-ind-row-main"
                      onClick={() => {
                        onAddIndicator({ id: ind.id, name: ind.name, code: ind.code });
                        onClose();
                      }}
                    >
                      <div className="tv-ind-row-title">
                        <span>{ind.name}</span>
                        <span className={`tv-pill ${ind.overlay ? "overlay" : "pane"}`}>
                          {ind.overlay ? "Overlay" : "Pane"}
                        </span>
                        {ind.localOnly && <span className="tv-pill local">Local</span>}
                      </div>
                      <div className="tv-ind-row-meta">
                        {ind.description || "Saved Pine Script indicator"} · Updated{" "}
                        {new Date(ind.updated_at).toLocaleDateString()}
                      </div>
                    </button>
                    <div className="tv-ind-row-actions">
                      <button
                        type="button"
                        className="tv-icon-btn"
                        title="Open in Pine Terminal"
                        onClick={() => {
                          onEditInTerminal({
                            id: ind.id,
                            name: ind.name,
                            short_name: ind.short_name,
                            description: ind.description,
                            code: ind.code,
                            overlay: ind.overlay,
                          });
                          onClose();
                        }}
                      >
                        <Code2 size={15} />
                      </button>
                      <button
                        type="button"
                        className="tv-icon-btn"
                        title="Duplicate script"
                        onClick={() => onDuplicateSaved(ind)}
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        type="button"
                        className="tv-icon-btn tv-danger-hover"
                        title="Delete script"
                        onClick={() => onDeleteSaved(ind.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))
              )
            ) : (
              filteredBuiltins.map((b) => (
                <div key={b.id} className="tv-ind-row">
                  <button
                    type="button"
                    className="tv-ind-row-main"
                    onClick={() => {
                      onAddIndicator({ id: b.id, name: b.name, code: b.code });
                      onClose();
                    }}
                  >
                    <div className="tv-ind-row-title">
                      <span>{b.name}</span>
                      <span className={`tv-pill ${b.overlay ? "overlay" : "pane"}`}>
                        {b.overlay ? "Overlay" : "Pane"}
                      </span>
                      <span className="tv-pill cat">{b.category}</span>
                    </div>
                    <div className="tv-ind-row-meta">{b.description}</div>
                  </button>
                  <div className="tv-ind-row-actions">
                    <button
                      type="button"
                      className="tv-icon-btn"
                      title="Open source code in Pine Terminal"
                      onClick={() => openBuiltinInTerminal(b)}
                    >
                      <Code2 size={15} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
