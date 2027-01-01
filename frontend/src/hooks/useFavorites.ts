import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addFavoriteApi,
  bulkAddFavoritesApi,
  listFavoritesApi,
  removeFavoriteApi,
} from "../services/marketApi";

const FAVORITES_STORAGE_KEY = "trademind_favorite_coins_v1";

function readLocalFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as string[];
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.map((s) => String(s).trim().toUpperCase()).filter(Boolean)));
  } catch {
    return [];
  }
}

function writeLocalFavorites(items: string[]): void {
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function useFavorites() {
  const [favorites, setFavorites] = useState<string[]>(() => readLocalFavorites());

  // Reconcile with backend Postgres/Neon on startup
  useEffect(() => {
    let active = true;
    listFavoritesApi()
      .then((remote) => {
        if (!active) return;
        const remoteSyms = remote.map((r) => r.symbol.toUpperCase());
        const remoteSet = new Set(remoteSyms);
        const localOnly = readLocalFavorites().filter((s) => !remoteSet.has(s));
        if (localOnly.length > 0) {
          void bulkAddFavoritesApi(localOnly).catch(() => {
            // Keep local copy if sync fails
          });
        }
        const merged = Array.from(new Set([...remoteSyms, ...localOnly]));
        writeLocalFavorites(merged);
        setFavorites(merged);
      })
      .catch(() => {
        // Offline / backend unavailable — keep localStorage favorites
      });
    return () => {
      active = false;
    };
  }, []);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const isFavorite = useCallback((symbol: string) => favoriteSet.has(symbol.toUpperCase()), [favoriteSet]);

  const toggleFavorite = useCallback((symbol: string, marketType: "futures" | "spot" = "futures") => {
    const upper = symbol.trim().toUpperCase();
    if (!upper) return;

    setFavorites((prev) => {
      const exists = prev.includes(upper);
      const next = exists ? prev.filter((s) => s !== upper) : [upper, ...prev];
      writeLocalFavorites(next);

      if (exists) {
        void removeFavoriteApi(upper).catch(() => {
          // Offline fallback already persisted locally
        });
      } else {
        void addFavoriteApi(upper, marketType).catch(() => {
          // Offline fallback already persisted locally
        });
      }
      return next;
    });
  }, []);

  return {
    favorites,
    favoriteSet,
    isFavorite,
    toggleFavorite,
  };
}
