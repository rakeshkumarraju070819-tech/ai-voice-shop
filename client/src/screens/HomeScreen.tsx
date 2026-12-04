import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import BigButton from '../components/BigButton';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorBanner from '../components/ErrorBanner';
import ScreenContainer from '../components/ScreenContainer';
import StatCard from '../components/StatCard';
import TxCard from '../components/TxCard';
import VillageScene from '../components/VillageScene';
import { useAuth } from '../context/AuthContext';
import { useVoice } from '../context/VoiceContext';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { rupees } from '../services/format';
import { colors, font, shadow } from '../theme';
import { DashboardSummary } from '../types';

export default function HomeScreen() {
  const nav = useNavigation<any>();
  const { user } = useAuth();
  const { pending } = useVoice();
  const { data, error, refreshing, refresh, reload } = useLoad(() =>
    api.get<DashboardSummary>(`/dashboard/summary?tzOffset=${new Date().getTimezoneOffset()}`),
  );
  const displayName = user?.name?.trim() || 'Your Store';

  return (
    <ScreenContainer refreshing={refreshing} onRefresh={refresh}>
      <View style={styles.sign}>
        <Ionicons name="storefront" size={30} color={colors.white} />
        <Text style={styles.signTitle}>Amma's General Store</Text>
        <Text style={styles.signSub}>AI Shop Assistant</Text>
      </View>

      <Card>
        <Text style={styles.hello}>{displayName}</Text>
        <Text style={styles.helloSub}>Welcome to your store.</Text>
        <BigButton
          style={{ marginTop: 12 }}
          icon="mic"
          label="Talk to Assistant"
          sublabel="(Speak in English or Telugu)"
          onPress={() => nav.navigate('Voice', { autoStart: true })}
        />
        <BigButton
          style={{ marginTop: 10 }}
          variant="outline"
          icon="people"
          label="Customers & Balances"
          onPress={() => nav.navigate('Customers')}
        />
      </Card>

      {pending ? (
        <BigButton variant="brown" icon="receipt" label={`Review ${pending.transactionType === 'payment' ? 'payment' : 'bill'}: ${pending.customerName} ${rupees(pending.totalAmount)}`} onPress={() => nav.navigate('TransactionConfirm')} />
      ) : null}

      {error ? <ErrorBanner message={error} onRetry={reload} /> : null}

      <View style={styles.grid}>
        <StatCard label="Total Customers" value={String(data?.totalCustomers ?? '–')} icon="people" />
        <StatCard label="Outstanding Debt" value={data ? rupees(data.totalOutstandingDebt) : '–'} icon="wallet" tint={colors.red} />
        <StatCard label="Total Products" value={String(data?.totalProducts ?? '–')} icon="cube" tint={colors.brown} />
        <StatCard label="Total Stock Value" value={data ? rupees(data.totalStockValue) : '–'} icon="layers" tint={colors.brown} />
        <StatCard label="Today's Transactions" value={String(data?.todaysTransactionCount ?? '–')} icon="today" tint={colors.amber} />
        <StatCard label="Monthly Transactions" value={String(data?.monthlyTransactionCount ?? '–')} icon="calendar" tint={colors.greenDark} />
        <StatCard label="Today's Credit" value={data ? rupees(data.todaysCreditAmount) : '–'} icon="today" tint={colors.amber} />
      </View>

      <Text style={styles.section}>Recent Transactions</Text>
      {data && data.recentTransactions.length === 0 ? <EmptyState emoji="🌾" text="No transactions yet." /> : null}
      {data?.recentTransactions.map((t) => <TxCard key={t.id} tx={t} />)}
      <VillageScene />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  sign: { backgroundColor: colors.brown, borderRadius: 22, paddingVertical: 14, paddingHorizontal: 20, borderWidth: 4, borderColor: '#A9784A', alignItems: 'center', ...shadow },
  signTitle: { color: colors.white, fontSize: 26, fontWeight: '800', marginTop: 2 },
  signSub: { color: '#F3E2C2', fontSize: 16, fontWeight: '600' },
  hello: { fontSize: font.title + 4, fontWeight: '800', color: colors.brownDark },
  helloSub: { fontSize: font.body, color: colors.text, marginTop: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  section: { fontSize: font.h2, fontWeight: '800', color: colors.brownDark, marginTop: 4 },
});
