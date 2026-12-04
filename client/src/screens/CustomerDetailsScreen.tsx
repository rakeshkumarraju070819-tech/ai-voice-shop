import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import BigButton from '../components/BigButton';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorBanner from '../components/ErrorBanner';
import ScreenContainer from '../components/ScreenContainer';
import TxCard from '../components/TxCard';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { rupees } from '../services/format';
import { colors, font } from '../theme';
import { CustomerDetail } from '../types';

export default function CustomerDetailsScreen() {
  const nav = useNavigation<any>();
  const { id } = useRoute<any>().params;
  const { data, error, reload, refreshing, refresh } = useLoad(async () => (await api.get<{ customer: CustomerDetail }>(`/customers/${id}`)).customer, [id]);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [paymentInput, setPaymentInput] = useState('');
  const [paymentReview, setPaymentReview] = useState<number | null>(null);
  const [paymentKey, setPaymentKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const saveName = async () => {
    setSaving(true);
    setActionError(null);
    try {
      await api.put(`/customers/${id}`, { name });
      setEditing(false);
      await reload();
    } catch (e: any) {
      setActionError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const deleteCustomer = async () => {
    setSaving(true);
    setActionError(null);
    try {
      await api.delete(`/customers/${id}`);
      nav.goBack();
    } catch (e: any) {
      setActionError(e.message);
    } finally {
      setSaving(false);
      setConfirmingDelete(false);
    }
  };

  const reviewPayment = () => {
    const rupeesVal = Number(paymentInput.replace(/,/g, '').trim());
    const amount = Math.round(rupeesVal * 100);
    if (!Number.isFinite(rupeesVal) || amount <= 0 || Math.abs(rupeesVal * 100 - amount) > 1e-6) {
      setActionError('Enter a valid payment amount with up to two decimal places.');
      return;
    }
    setActionError(null);
    setPaymentReview(amount);
  };

  const confirmPayment = async () => {
    if (paymentReview === null) return;
    const key = paymentKey ?? `payment-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
    setPaymentKey(key);
    setSaving(true);
    setActionError(null);
    try {
      await api.post(`/customers/${id}/payments`, { amount: paymentReview, idempotencyKey: key });
      setPaymentInput('');
      setPaymentReview(null);
      setPaymentKey(null);
      await reload();
    } catch (e: any) {
      setActionError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenContainer refreshing={refreshing} onRefresh={refresh} edges={[]}>
      {error ? <ErrorBanner message={error} onRetry={reload} /> : null}
      {data ? (
        <>
          <Card>
            <Text style={styles.name}>{data.name}</Text>
            <Text style={styles.label}>Current outstanding balance</Text>
            <Text style={styles.debt}>{rupees(data.totalOutstandingDebt)}</Text>
            {(data.creditBalance ?? 0) > 0 ? (
              <Text style={styles.credit}>Excess customer credit: {rupees(data.creditBalance ?? 0)}</Text>
            ) : null}
            <View style={styles.meta}>
              <Text style={styles.metaText}>Total on credit: {rupees(data.totalCreditPurchases ?? 0)}</Text>
              <Text style={styles.metaText}>{data.transactionCount} purchases</Text>
            </View>
            {!data.reconciled ? <Text style={styles.warn}>⚠️ Balance does not match the records. Please tell your family helper.</Text> : null}
            {editing ? (
              <>
                <TextInput
                  accessibilityLabel="Customer name"
                  style={styles.input}
                  value={name}
                  onChangeText={setName}
                  placeholder="Customer name"
                  placeholderTextColor={colors.muted}
                  autoFocus
                  maxLength={80}
                />
                <BigButton label="Save Name" onPress={saveName} loading={saving} disabled={!name.trim()} />
                <BigButton variant="outlineRed" label="Cancel" onPress={() => setEditing(false)} disabled={saving} />
              </>
            ) : (
              <BigButton variant="outline" icon="create-outline" label="Edit Customer" onPress={() => { setName(data.name); setActionError(null); setEditing(true); }} />
            )}
            {confirmingDelete ? (
              <>
                <Text style={styles.warn}>This cannot be undone. Customers with transaction history cannot be deleted.</Text>
                <BigButton variant="red" label="Confirm Delete Customer" onPress={deleteCustomer} loading={saving} />
                <BigButton variant="outline" label="Keep Customer" onPress={() => setConfirmingDelete(false)} disabled={saving} />
              </>
            ) : (
              <BigButton variant="outlineRed" icon="trash-outline" label="Delete Customer" onPress={() => { setActionError(null); setConfirmingDelete(true); }} disabled={saving} />
            )}
            {paymentReview === null ? (
              <>
                <TextInput
                  accessibilityLabel="Payment amount in rupees"
                  style={styles.input}
                  value={paymentInput}
                  onChangeText={setPaymentInput}
                  placeholder="Payment amount in rupees"
                  placeholderTextColor={colors.muted}
                  keyboardType="decimal-pad"
                />
                <BigButton variant="brown" icon="wallet-outline" label="Review Payment" onPress={reviewPayment} disabled={!paymentInput.trim() || saving} />
              </>
            ) : null}
            {paymentReview !== null ? (
              <>
                <Text style={styles.paymentReview}>
                  Previous debt: {rupees(data.totalOutstandingDebt)} · Payment: {rupees(paymentReview)} · Remaining:{' '}
                  {rupees(Math.max(0, data.totalOutstandingDebt - paymentReview))}
                  {paymentReview > data.totalOutstandingDebt
                    ? ` · Excess credit: ${rupees(paymentReview - data.totalOutstandingDebt)}`
                    : ''}
                </Text>
                <BigButton icon="checkmark-circle" label={`Confirm Payment · ${rupees(paymentReview)}`} onPress={confirmPayment} loading={saving} />
                <BigButton
                  variant="outlineRed"
                  icon="close-circle"
                  label="Cancel Payment"
                  onPress={() => { setPaymentReview(null); setPaymentKey(null); setActionError(null); }}
                  disabled={saving}
                />
              </>
            ) : null}
            {actionError ? <ErrorBanner message={actionError} /> : null}
          </Card>
          <Text style={styles.section}>Previous Credit</Text>
          {data.transactions.length === 0 ? <EmptyState emoji="📒" text="No transactions yet." /> : null}
          {data.transactions.map((t) => <TxCard key={t.id} tx={t} showCustomer={false} />)}
        </>
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: font.title + 2, fontWeight: '800', color: colors.brownDark },
  label: { fontSize: 16, color: colors.muted, marginTop: 6 },
  debt: { fontSize: font.big + 6, fontWeight: '800', color: colors.red },
  credit: { fontSize: font.body, fontWeight: '800', color: colors.greenDark, marginTop: 4 },
  meta: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  metaText: { fontSize: 16, color: colors.text, fontWeight: '600' },
  warn: { marginTop: 8, color: colors.red, fontWeight: '700', fontSize: 15 },
  section: { fontSize: font.h2, fontWeight: '800', color: colors.brownDark },
  input: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 2, borderColor: colors.border, padding: 16, fontSize: font.body, color: colors.text },
  paymentReview: { fontSize: font.body, fontWeight: '700', color: colors.brownDark },
});
