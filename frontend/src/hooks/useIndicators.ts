import { useCallback, useEffect, useRef, useState } from "react";
import { BUILTIN_INDICATORS, compileAndRunPine } from "../pine";
import {
  createIndicator as apiCreateIndicator,
  deleteIndicator as apiDeleteIndicator,
  listIndicators as apiListIndicators,
  updateIndicator as apiUpdateIndicator,
} from "../services/marketApi";
import type {
  ActiveChartIndicator,
  PineCandle,
  PineContext,
  SavedIndicator,
} from "../types/pine";

const SAVED_STORAGE_KEY = "trademind_saved_pine_indicators_v1";
const ACTIVE_STORAGE_KEY = "trademind_active_pine_indicators_v1";

interface PersistedActiveEntry {
  instanceId: string;
  indicatorId: string;
  name: string;
  code: string;
  visible: boolean;
  inputOverrides: Record<string, string | number | boolean>;
}

function readLocalSaved(): SavedIndicator[] {
  try {
    const raw = window.localStorage.getItem(SAVED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedIndicator[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalSaved(items: SavedIndicator[]): void {
  try {
    window.localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

function readLocalActive(): PersistedActiveEntry[] {
  try {
    const raw = window.localStorage.getItem(ACTIVE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PersistedActiveEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalActive(items: ActiveChartIndicator[]): void {
  try {
    const compact: PersistedActiveEntry[] = items.map((item) => ({
      instanceId: item.instanceId,
      indicatorId: item.indicatorId,
      name: item.name,
      code: item.code,
      visible: item.visible,
      inputOverrides: item.inputOverrides,
    }));
    window.localStorage.setItem(ACTIVE_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors
  }
}

function inferMetadataFromCode(code: string): { title: string; shortTitle: string; overlay: boolean } {
  const headerMatch = code.match(/\b(?:indicator|study|strategy)\s*\(([\s\S]*?)\)/);
  let title = "Untitled Indicator";
  let shortTitle = "";
  let overlay = true;
  if (headerMatch) {
    const argsStr = headerMatch[1];
    const titleMatch = argsStr.match(/^\s*["']([^"']+)["']|title\s*=\s*["']([^"']+)["']/);
    if (titleMatch) title = titleMatch[1] || titleMatch[2] || title;
    const shortMatch = argsStr.match(/shorttitle\s*=\s*["']([^"']+)["']/);
    if (shortMatch) shortTitle = shortMatch[1] || "";
    const overlayMatch = argsStr.match(/overlay\s*=\s*(true|false)/i);
    if (overlayMatch) overlay = overlayMatch[1].toLowerCase() === "true";
  }
  return { title, shortTitle, overlay };
}

function genId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function useIndicators(candles: PineCandle[], context: PineContext) {
  const [savedIndicators, setSavedIndicators] = useState<SavedIndicator[]>(() => readLocalSaved());
  const [backendSynced, setBackendSynced] = useState<boolean>(false);
  const lastPersistedActiveRef = useRef<string>("");
  const [activeIndicators, setActiveIndicators] = useState<ActiveChartIndicator[]>(() => {
    const persisted = readLocalActive();
    if (persisted.length > 0) {
      return persisted.map((p) => ({ ...p, result: null }));
    }
    // Sensible default TradingView starting chart: EMA Ribbon on overlay
    const defaultEma = BUILTIN_INDICATORS[0];
    return [
      {
        instanceId: `inst-${defaultEma.id}`,
        indicatorId: defaultEma.id,
        name: defaultEma.name,
        code: defaultEma.code,
        visible: true,
        inputOverrides: {},
        result: null,
      },
    ];
  });

  // Load saved indicators from backend API, falling back to localStorage seamlessly
  useEffect(() => {
    let active = true;
    apiListIndicators()
      .then((remote) => {
        if (!active) return;
        setBackendSynced(true);
        const localOnly = readLocalSaved().filter((i) => i.localOnly);
        const merged = [...remote, ...localOnly];
        setSavedIndicators(merged);
        writeLocalSaved(merged);
      })
      .catch(() => {
        if (!active) return;
        setBackendSynced(false);
        setSavedIndicators(readLocalSaved());
      });
    return () => {
      active = false;
    };
  }, []);

  // Persist active chart setup only when config actually changes (skip result-only updates)
  useEffect(() => {
    const compact = activeIndicators.map((item) => ({
      instanceId: item.instanceId,
      indicatorId: item.indicatorId,
      name: item.name,
      code: item.code,
      visible: item.visible,
      inputOverrides: item.inputOverrides,
    }));
    const serialized = JSON.stringify(compact);
    if (serialized === lastPersistedActiveRef.current) return;
    lastPersistedActiveRef.current = serialized;
    writeLocalActive(activeIndicators);
  }, [activeIndicators]);

  // Recompute active indicator outputs whenever candles, context, or active list code/overrides change
  useEffect(() => {
    setActiveIndicators((prev) => {
      if (candles.length === 0) {
        let changed = false;
        const cleared = prev.map((item) => {
          if (item.result === null) return item;
          changed = true;
          return { ...item, result: null };
        });
        return changed ? cleared : prev;
      }
      return prev.map((item) => {
        const result = compileAndRunPine(item.code, candles, item.inputOverrides, context);
        return {
          ...item,
          name: result.ok ? result.title || item.name : item.name,
          result,
        };
      });
    });
  }, [candles, context.symbol, context.interval]);

  const saveIndicator = useCallback(
    async (input: {
      id?: string;
      name: string;
      short_name?: string;
      description?: string;
      code: string;
      overlay?: boolean;
    }): Promise<SavedIndicator> => {
      const meta = inferMetadataFromCode(input.code);
      const name = input.name.trim() || meta.title;
      const short_name = (input.short_name ?? meta.shortTitle).slice(0, 40);
      const description = (input.description ?? "").slice(0, 500);
      const overlay = input.overlay ?? meta.overlay;
      const nowIso = new Date().toISOString();

      const existing = input.id ? savedIndicators.find((s) => s.id === input.id) : undefined;
      let saved: SavedIndicator;

      if (existing && !existing.localOnly) {
        try {
          saved = await apiUpdateIndicator(existing.id, {
            name,
            short_name,
            description,
            code: input.code,
            overlay,
          });
          setBackendSynced(true);
        } catch {
          setBackendSynced(false);
          saved = {
            ...existing,
            name,
            short_name,
            description,
            code: input.code,
            overlay,
            updated_at: nowIso,
            localOnly: true,
          };
        }
      } else if (existing && existing.localOnly) {
        saved = {
          ...existing,
          name,
          short_name,
          description,
          code: input.code,
          overlay,
          updated_at: nowIso,
        };
      } else {
        try {
          saved = await apiCreateIndicator({
            name,
            short_name,
            description,
            code: input.code,
            overlay,
          });
          setBackendSynced(true);
        } catch {
          setBackendSynced(false);
          saved = {
            id: genId("local"),
            name,
            short_name,
            description,
            code: input.code,
            overlay,
            is_builtin: false,
            created_at: nowIso,
            updated_at: nowIso,
            localOnly: true,
          };
        }
      }

      setSavedIndicators((prev) => {
        const next = [saved, ...prev.filter((item) => item.id !== saved.id)];
        writeLocalSaved(next);
        return next;
      });

      // Keep any matching active chart indicator synchronized with the newly saved code
      setActiveIndicators((prev) =>
        prev.map((item) => {
          if (item.indicatorId !== saved.id) return item;
          const result =
            candles.length > 0
              ? compileAndRunPine(saved.code, candles, item.inputOverrides, context)
              : item.result;
          return {
            ...item,
            name: saved.name,
            code: saved.code,
            result,
          };
        })
      );

      return saved;
    },
    [savedIndicators, candles, context]
  );

  const deleteSavedIndicator = useCallback(async (id: string) => {
    const target = savedIndicators.find((i) => i.id === id);
    if (target && !target.localOnly) {
      try {
        await apiDeleteIndicator(id);
        setBackendSynced(true);
      } catch {
        setBackendSynced(false);
      }
    }
    setSavedIndicators((prev) => {
      const next = prev.filter((item) => item.id !== id);
      writeLocalSaved(next);
      return next;
    });
  }, [savedIndicators]);

  const duplicateSavedIndicator = useCallback(
    async (source: Pick<SavedIndicator, "name" | "short_name" | "description" | "code" | "overlay">) => {
      return saveIndicator({
        name: `${source.name} (Copy)`,
        short_name: source.short_name,
        description: source.description,
        code: source.code,
        overlay: source.overlay,
      });
    },
    [saveIndicator]
  );

  const addToChart = useCallback(
    (indicator: { id: string; name: string; code: string }) => {
      const result =
        candles.length > 0 ? compileAndRunPine(indicator.code, candles, {}, context) : null;
      const instance: ActiveChartIndicator = {
        instanceId: genId("inst"),
        indicatorId: indicator.id,
        name: indicator.name,
        code: indicator.code,
        visible: true,
        inputOverrides: {},
        result,
      };
      setActiveIndicators((prev) => [...prev, instance]);
      return instance;
    },
    [candles, context]
  );

  const updateOrAddOnChart = useCallback(
    (indicator: { id: string; name: string; code: string }) => {
      setActiveIndicators((prev) => {
        const existingIdx = prev.findIndex((item) => item.indicatorId === indicator.id);
        const result =
          candles.length > 0
            ? compileAndRunPine(
                indicator.code,
                candles,
                existingIdx >= 0 ? prev[existingIdx].inputOverrides : {},
                context
              )
            : null;
        if (existingIdx >= 0) {
          const next = [...prev];
          next[existingIdx] = {
            ...next[existingIdx],
            name: indicator.name,
            code: indicator.code,
            visible: true,
            result,
          };
          return next;
        }
        return [
          ...prev,
          {
            instanceId: genId("inst"),
            indicatorId: indicator.id,
            name: indicator.name,
            code: indicator.code,
            visible: true,
            inputOverrides: {},
            result,
          },
        ];
      });
    },
    [candles, context]
  );

  const removeFromChart = useCallback((instanceId: string) => {
    setActiveIndicators((prev) => prev.filter((item) => item.instanceId !== instanceId));
  }, []);

  const toggleVisibility = useCallback((instanceId: string) => {
    setActiveIndicators((prev) =>
      prev.map((item) => (item.instanceId === instanceId ? { ...item, visible: !item.visible } : item))
    );
  }, []);

  const updateInputOverrides = useCallback(
    (instanceId: string, overrides: Record<string, string | number | boolean>) => {
      setActiveIndicators((prev) =>
        prev.map((item) => {
          if (item.instanceId !== instanceId) return item;
          const result =
            candles.length > 0
              ? compileAndRunPine(item.code, candles, overrides, context)
              : item.result;
          return { ...item, inputOverrides: overrides, result };
        })
      );
    },
    [candles, context]
  );

  return {
    savedIndicators,
    activeIndicators,
    backendSynced,
    saveIndicator,
    deleteSavedIndicator,
    duplicateSavedIndicator,
    addToChart,
    updateOrAddOnChart,
    removeFromChart,
    toggleVisibility,
    updateInputOverrides,
  };
}
