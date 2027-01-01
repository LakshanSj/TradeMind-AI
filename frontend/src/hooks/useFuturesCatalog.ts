import { useCallback, useEffect, useRef, useState } from "react";
import { searchFuturesMarkets } from "../services/marketApi";
import type { FuturesCoin } from "../types/market";

const CATALOG_TTL_MS = 60_000;

export function useFuturesCatalog() {
  const [coins, setCoins] = useState<FuturesCoin[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const lastFetchedRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);

  const loadCatalog = useCallback(async (force = false) => {
    if (inFlightRef.current) return;
    if (!force && lastFetchedRef.current > 0 && Date.now() - lastFetchedRef.current < CATALOG_TTL_MS) {
      return;
    }
    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const list = await searchFuturesMarkets("", 600);
      setCoins(list);
      lastFetchedRef.current = Date.now();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Binance Futures list");
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog(false);
  }, [loadCatalog]);

  return {
    coins,
    loading,
    error,
    refresh: () => loadCatalog(true),
  };
}
