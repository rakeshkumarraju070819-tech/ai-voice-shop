import React, { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import BigButton from '../components/BigButton';
import EmptyState from '../components/EmptyState';
import ErrorBanner from '../components/ErrorBanner';
import ScreenContainer from '../components/ScreenContainer';
import TxCard from '../components/TxCard';
import { api, ApiError, isDatabaseErrorCode } from '../services/api';
import { Transaction } from '../types';

interface Page { transactions: Transaction[]; page: number; hasMore: boolean }

export default function HistoryScreen() {
  const [items, setItems] = useState<Transaction[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorCodeRef = useRef<string | undefined>(undefined);

  const load = useCallback(async (p: number, replace: boolean, retryDb = false) => {
    try {
      if (retryDb && isDatabaseErrorCode(errorCodeRef.current)) {
        const health = await api.retryDatabase();
        if (!health.ready) {
          errorCodeRef.current = `DATABASE_${health.database.toUpperCase()}`;
          setError(health.error ?? 'MongoDB is connected, but application database initialization is incomplete.');
          return;
        }
      }
      const r = await api.get<Page>(`/transactions?page=${p}&limit=20`);
      setItems((prev) => (replace ? r.transactions : [...prev, ...r.transactions]));
      setPage(p);
      setHasMore(r.hasMore);
      errorCodeRef.current = undefined;
      setError(null);
    } catch (e: any) {
      errorCodeRef.current = e instanceof ApiError ? e.code : undefined;
      setError(e.message);
    } finally {
      setLoaded(true);
      setRefreshing(false);
      setLoadingMore(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(1, true); }, [load]));

  return (
    <ScreenContainer title="Debt History" refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(1, true, true); }}>
      {error ? <ErrorBanner message={error} onRetry={() => load(1, true, true)} /> : null}
      {loaded && !error && items.length === 0 ? <EmptyState emoji="📒" text="No transactions yet." /> : null}
      {items.map((t) => <TxCard key={t.id} tx={t} />)}
      {hasMore ? <BigButton variant="outline" label="Show Older" loading={loadingMore} onPress={() => { setLoadingMore(true); load(page + 1, false); }} /> : null}
    </ScreenContainer>
  );
}
