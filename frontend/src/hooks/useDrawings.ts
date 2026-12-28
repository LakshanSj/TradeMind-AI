import { useCallback, useEffect, useRef, useState } from "react";
import {
  bulkUpsertDrawings,
  clearSymbolDrawingsApi,
  deleteDrawingApi,
  listDrawings,
  upsertDrawing,
} from "../services/marketApi";
import type { ChartDrawing } from "../types/drawings";

const MAX_HISTORY = 50;
const UPDATE_DEBOUNCE_MS = 400;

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

export function writeStoredDrawings(symbol: string, items: ChartDrawing[]): void {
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
    writeStoredDrawings(symbol, next);
  }
}

export function makeDrawingId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `drw-${crypto.randomUUID()}`;
  }
  return `drw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function useDrawings(symbol: string, externalHydrateVersion = 0) {
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() => readStoredDrawings(symbol));
  const [past, setPast] = useState<ChartDrawing[][]>([]);
  const [future, setFuture] = useState<ChartDrawing[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawingsSynced, setDrawingsSynced] = useState<boolean>(false);

  const pendingUpdateTimersRef = useRef<Map<string, number>>(new Map());
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;

  // Clear pending debounced updates on unmount
  useEffect(() => {
    const timers = pendingUpdateTimersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  // Load cached drawings immediately on symbol change, then reconcile with backend DB
  useEffect(() => {
    let active = true;
    const localSnapshot = readStoredDrawings(symbol);
    setDrawings(localSnapshot);
    setPast([]);
    setFuture([]);
    setSelectedId(null);

    listDrawings(symbol)
      .then((remote) => {
        if (!active) return;
        setDrawingsSynced(true);
        const remoteList = remote.map((r) => r.payload);
        const remoteIds = new Set(remoteList.map((d) => d.id));
        const currentLocal = readStoredDrawings(symbol);
        const localOnly = currentLocal.filter((d) => !remoteIds.has(d.id));

        if (localOnly.length > 0) {
          void bulkUpsertDrawings(localOnly.map((drawing) => ({ symbol, drawing }))).catch(() => {
            // Keep local copy if upload fails
          });
        }

        const merged = [...remoteList, ...localOnly];
        writeStoredDrawings(symbol, merged);
        setDrawings(merged);
      })
      .catch(() => {
        if (!active) return;
        setDrawingsSynced(false);
      });

    return () => {
      active = false;
    };
  }, [symbol, externalHydrateVersion]);

  const scheduleRemoteUpsert = useCallback((sym: string, drawing: ChartDrawing) => {
    const timers = pendingUpdateTimersRef.current;
    const existing = timers.get(drawing.id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    const timerId = window.setTimeout(() => {
      timers.delete(drawing.id);
      void upsertDrawing(sym, drawing)
        .then(() => setDrawingsSynced(true))
        .catch(() => setDrawingsSynced(false));
    }, UPDATE_DEBOUNCE_MS);
    timers.set(drawing.id, timerId);
  }, []);

  const reconcileRemoteDiff = useCallback(
    (sym: string, prevItems: ChartDrawing[], nextItems: ChartDrawing[]) => {
      const nextIds = new Set(nextItems.map((d) => d.id));
      for (const old of prevItems) {
        if (!nextIds.has(old.id)) {
          void deleteDrawingApi(old.id).catch(() => setDrawingsSynced(false));
        }
      }
      if (nextItems.length > 0) {
        void bulkUpsertDrawings(nextItems.map((drawing) => ({ symbol: sym, drawing })))
          .then(() => setDrawingsSynced(true))
          .catch(() => setDrawingsSynced(false));
      }
    },
    []
  );

  const commit = useCallback(
    (updater: (prev: ChartDrawing[]) => ChartDrawing[]) => {
      setDrawings((prev) => {
        const next = updater(prev);
        setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), prev]);
        setFuture([]);
        writeStoredDrawings(symbol, next);
        return next;
      });
    },
    [symbol]
  );

  const addDrawing = useCallback(
    (drawing: ChartDrawing) => {
      commit((prev) => [...prev, drawing]);
      void upsertDrawing(symbol, drawing)
        .then(() => setDrawingsSynced(true))
        .catch(() => setDrawingsSynced(false));
    },
    [commit, symbol]
  );

  const updateDrawing = useCallback(
    (id: string, patch: Partial<ChartDrawing>) => {
      let updatedDrawing: ChartDrawing | null = null;
      commit((prev) =>
        prev.map((d) => {
          if (d.id !== id) return d;
          updatedDrawing = { ...d, ...patch };
          return updatedDrawing;
        })
      );
      if (updatedDrawing) {
        scheduleRemoteUpsert(symbol, updatedDrawing);
      }
    },
    [commit, symbol, scheduleRemoteUpsert]
  );

  const removeDrawing = useCallback(
    (id: string) => {
      const existing = pendingUpdateTimersRef.current.get(id);
      if (existing !== undefined) {
        window.clearTimeout(existing);
        pendingUpdateTimersRef.current.delete(id);
      }
      commit((prev) => prev.filter((d) => d.id !== id));
      setSelectedId((curr) => (curr === id ? null : curr));
      void deleteDrawingApi(id)
        .then(() => setDrawingsSynced(true))
        .catch(() => setDrawingsSynced(false));
    },
    [commit]
  );

  const duplicateDrawing = useCallback(
    (id: string) => {
      let createdCopy: ChartDrawing | null = null;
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
        createdCopy = copy;
        setSelectedId(copy.id);
        return [...prev, copy];
      });
      if (createdCopy) {
        void upsertDrawing(symbol, createdCopy)
          .then(() => setDrawingsSynced(true))
          .catch(() => setDrawingsSynced(false));
      }
    },
    [commit, symbol]
  );

  const clearDrawings = useCallback(() => {
    pendingUpdateTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    pendingUpdateTimersRef.current.clear();
    commit(() => []);
    setSelectedId(null);
    void clearSymbolDrawingsApi(symbol)
      .then(() => setDrawingsSynced(true))
      .catch(() => setDrawingsSynced(false));
  }, [commit, symbol]);

  const undo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setFuture((f) => [drawings, ...f.slice(0, MAX_HISTORY - 1)]);
      setDrawings(previous);
      writeStoredDrawings(symbol, previous);
      setSelectedId(null);
      reconcileRemoteDiff(symbolRef.current, drawings, previous);
      return p.slice(0, -1);
    });
  }, [drawings, symbol, reconcileRemoteDiff]);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), drawings]);
      setDrawings(next);
      writeStoredDrawings(symbol, next);
      setSelectedId(null);
      reconcileRemoteDiff(symbolRef.current, drawings, next);
      return f.slice(1);
    });
  }, [drawings, symbol, reconcileRemoteDiff]);

  return {
    drawings,
    selectedId,
    setSelectedId,
    drawingsSynced,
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
