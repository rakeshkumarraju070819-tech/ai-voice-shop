import React, { useState } from 'react';
import { Modal, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import BigButton from '../components/BigButton';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorBanner from '../components/ErrorBanner';
import ScreenContainer from '../components/ScreenContainer';
import { useLoad } from '../hooks/useLoad';
import { api, ApiError } from '../services/api';
import { rupees } from '../services/format';
import { colors, font } from '../theme';
import { Customer } from '../types';

export default function CustomersScreen() {
  const nav = useNavigation<any>();
  const [q, setQ] = useState('');
  const { data, error, reload, refreshing, refresh } = useLoad(() => api.get<{ customers: Customer[] }>('/customers'));
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const customers = (data?.customers ?? []).filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));

  const add = async (force = false) => {
    setFormError(null);
    setSaving(true);
    try {
      await api.post('/customers', { name, force });
      setAdding(false);
      setName('');
      reload();
    } catch (e: any) {
      if (e instanceof ApiError && e.code === 'SIMILAR_NAME') {
        setFormError(`A similar name already exists: ${(e.details as string[]).join(', ')}. Press "Add Anyway" if this is a different person.`);
      } else setFormError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenContainer title="Customers" refreshing={refreshing} onRefresh={refresh}>
      <TextInput style={styles.search} placeholder="🔍  Search customer" placeholderTextColor={colors.muted} value={q} onChangeText={setQ} />
      {error ? <ErrorBanner message={error} onRetry={reload} /> : null}
      {data && customers.length === 0 ? <EmptyState emoji="👥" text={q ? 'No customer with that name.' : 'No customers added yet.'} /> : null}
      {customers.map((c) => (
        <TouchableOpacity key={c.id} activeOpacity={0.8} onPress={() => nav.navigate('CustomerDetails', { id: c.id, name: c.name })}>
          <Card style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{c.name}</Text>
              <Text style={styles.sub}>Total on credit: {rupees(c.totalCreditPurchases ?? 0)} · {c.transactionCount ?? 0} purchases</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              {(c.creditBalance ?? 0) > 0 && c.totalOutstandingDebt === 0 ? (
                <>
                  <Text style={[styles.debt, { color: colors.greenDark }]}>{rupees(c.creditBalance ?? 0)}</Text>
                  <Text style={styles.sub}>credit</Text>
                </>
              ) : (
                <>
                  <Text style={styles.debt}>{rupees(c.totalOutstandingDebt)}</Text>
                  <Text style={styles.sub}>owes</Text>
                </>
              )}
            </View>
          </Card>
        </TouchableOpacity>
      ))}
      <BigButton variant="outline" icon="person-add" label="Add Customer" onPress={() => { setFormError(null); setAdding(true); }} />

      <Modal visible={adding} transparent animationType="slide" onRequestClose={() => setAdding(false)}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>New Customer</Text>
            <Text style={styles.sub}>Only the name is needed.</Text>
            <TextInput style={styles.input} placeholder="Customer name" placeholderTextColor={colors.muted} value={name} onChangeText={setName} autoFocus />
            {formError ? <ErrorBanner message={formError} /> : null}
            <BigButton label="Save Customer" onPress={() => add(false)} loading={saving} disabled={!name.trim()} />
            {formError?.includes('similar') ? <BigButton variant="brown" label="Add Anyway" onPress={() => add(true)} disabled={saving} /> : null}
            <BigButton variant="outlineRed" label="Cancel" onPress={() => setAdding(false)} />
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  search: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 2, borderColor: colors.border, padding: 14, fontSize: font.body, color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: font.h2, fontWeight: '800', color: colors.brownDark },
  sub: { fontSize: 14, color: colors.muted },
  debt: { fontSize: font.h2 + 2, fontWeight: '800', color: colors.red },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.cream, borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 20, gap: 12 },
  sheetTitle: { fontSize: font.title, fontWeight: '800', color: colors.brownDark },
  input: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 2, borderColor: colors.border, padding: 16, fontSize: font.body, color: colors.text },
});
