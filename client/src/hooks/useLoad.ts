import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { api, ApiError, isDatabaseErrorCode } from '../services/api';

/** Runs `loader` every time the screen gains focus; exposes loading / error / manual reload. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorCodeRef = useRef<string | undefined>(undefined);

  const load = useCallback(async (isRefresh = false, retryDb = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      if (retryDb && isDatabaseErrorCode(errorCodeRef.current)) {
        const health = await api.retryDatabase();
        if (!health.ready) {
          errorCodeRef.current = `DATABASE_${health.database.toUpperCase()}`;
          setError(health.error ?? 'MongoDB is connected, but application database initialization is incomplete.');
          return;
        }
      }
      setData(await loader());
      errorCodeRef.current = undefined;
      setError(null);
    } catch (e: any) {
      errorCodeRef.current = e instanceof ApiError ? e.code : undefined;
      setError(e?.message ?? 'Something went wrong');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useFocusEffect(useCallback(() => { load(); }, [load]));
  return {
    data,
    loading,
    refreshing,
    error,
    reload: () => load(false, true),
    refresh: () => load(true, true),
    setData,
  };
}
