import { useCallback, useEffect, useState } from "react";
import type { ChartDrawing } from "../types/drawings";

const MAX_HISTORY = 50;

function storageKey(symbol: string): string {
  return `trademind_drawings_v1_${symbol.toUpperCase()}`;
}

export function readStoredDrawings(symbol: string): ChartDrawing[] {
  try {
    const raw = window.localStorage.getItem(storageKey(symbol));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChartDrawing[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStored(symbol: string, items: ChartDrawing[]): void {
  try {
    window.localStorage.setItem(storageKey(symbol), JSON.stringify(items));
  } catch {
    // Ignore quota errors
  }
}

export function removeStoredDrawing(symbol: string, id: string): void {
  const current = readStoredDrawings(symbol);
  const next = current.filter((d) => d.id !== id);
  if (next.length !== current.length) {
    writeStored(symbol, next);
  }
}

export function makeDrawingId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `drw-${crypto.randomUUID()}`;
  }
  return `drw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function useDrawings(symbol: string) {
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() => readStoredDrawings(symbol));
  const [past, setPast] = useState<ChartDrawing[][]>([]);
  const [future, setFuture] = useState<ChartDrawing[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Switch stored drawings when active symbol changes
  useEffect(() => {
    setDrawings(readStoredDrawings(symbol));
    setPast([]);
    setFuture([]);
    setSelectedId(null);
  }, [symbol]);

  const commit = useCallback(
    (updater: (prev: ChartDrawing[]) => ChartDrawing[]) => {
      setDrawings((prev) => {
        const next = updater(prev);
        setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), prev]);
        setFuture([]);
        writeStored(symbol, next);
        return next;
      });
    },
    [symbol]
  );

  const addDrawing = useCallback(
    (drawing: ChartDrawing) => {
      commit((prev) => [...prev, drawing]);
    },
    [commit]
  );

  const updateDrawing = useCallback(
    (id: string, patch: Partial<ChartDrawing>) => {
      commit((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    },
    [commit]
  );

  const removeDrawing = useCallback(
    (id: string) => {
      commit((prev) => prev.filter((d) => d.id !== id));
      setSelectedId((curr) => (curr === id ? null : curr));
    },
    [commit]
  );

  const duplicateDrawing = useCallback(
    (id: string) => {
      commit((prev) => {
        const orig = prev.find((d) => d.id === id);
        if (!orig) return prev;
        const copy: ChartDrawing = {
          ...orig,
          id: makeDrawingId(),
          points: orig.points.map((pt) => ({
            time: pt.time,
            price: pt.price * 1.003,
          })),
        };
        setSelectedId(copy.id);
        return [...prev, copy];
      });
    },
    [commit]
  );

  const clearDrawings = useCallback(() => {
    commit(() => []);
    setSelectedId(null);
  }, [commit]);

  const undo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setFuture((f) => [drawings, ...f.slice(0, MAX_HISTORY - 1)]);
      setDrawings(previous);
      writeStored(symbol, previous);
      setSelectedId(null);
      return p.slice(0, -1);
    });
  }, [drawings, symbol]);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), drawings]);
      setDrawings(next);
      writeStored(symbol, next);
      setSelectedId(null);
      return f.slice(1);
    });
  }, [drawings, symbol]);

  return {
    drawings,
    selectedId,
    setSelectedId,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    addDrawing,
    updateDrawing,
    removeDrawing,
    duplicateDrawing,
    clearDrawings,
    undo,
    redo,
  };
}
