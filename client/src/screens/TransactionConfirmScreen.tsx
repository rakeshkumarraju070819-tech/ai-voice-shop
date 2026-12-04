import React, { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import BigButton from '../components/BigButton';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ScreenContainer from '../components/ScreenContainer';
import { useVoice } from '../context/VoiceContext';
import { ApiError } from '../services/api';
import { qtyText, rupees } from '../services/format';
import { colors, font } from '../theme';

export default function TransactionConfirmScreen() {
  const nav = useNavigation<any>();
  const { pending, confirmPending, cancelPending, agentState } = useVoice();
  const [busy, setBusy] = useState<'save' | 'cancel' | null>(null);

  if (!pending) {
    return (
      <ScreenContainer edges={[]}>
        <EmptyState emoji="🧾" text="There is no bill waiting. Tell the assistant what a customer took or paid." />
        <BigButton label="Go Back" variant="outline" onPress={() => nav.goBack()} />
      </ScreenContainer>
    );
  }

  const run = async (kind: 'save' | 'cancel') => {
    setBusy(kind);
    try {
      await (kind === 'save' ? confirmPending() : cancelPending());
    } catch (e: any) {
      const title = kind === 'save'
        ? 'Unable to save'
        : e instanceof ApiError && e.code === 'ALREADY_CONFIRMED'
          ? 'Already saved'
          : 'Unable to cancel';
      Alert.alert(title, e?.message ?? 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const isPayment = pending.transactionType === 'payment';
  const isNew = !isPayment && pending.isNewCustomer;
  const previousDebt = pending.previousDebt ?? 0;
  const remainingDebt = pending.remainingDebt ?? 0;
  const excessCredit = pending.excessCredit ?? 0;

  return (
    <ScreenContainer edges={[]}>
      <Card>
        <View style={styles.row}>
          <Text style={styles.name}>{pending.customerName}</Text>
          {isNew ? <View style={styles.badge}><Text style={styles.badgeText}>NEW CUSTOMER</Text></View> : null}
          {isPayment ? <View style={styles.badge}><Text style={styles.badgeText}>PAYMENT</Text></View> : null}
        </View>
        <Text style={styles.type}>
          Transaction type:{' '}
          <Text style={{ fontWeight: '800', color: isPayment ? colors.greenDark : colors.red }}>
            {isPayment ? 'Payment Received' : 'Credit'}
          </Text>
        </Text>
      </Card>

      {isPayment ? (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <View style={[styles.tr, styles.th]}>
            <Text style={[styles.payLabel, styles.thText]}>Payment Summary</Text>
            <Text style={[styles.payValue, styles.thText]}>Amount</Text>
          </View>
          <View style={styles.tr}>
            <Text style={[styles.payLabel, styles.td]}>Previous Outstanding Debt</Text>
            <Text style={[styles.payValue, styles.td]}>{rupees(previousDebt)}</Text>
          </View>
          <View style={styles.tr}>
            <Text style={[styles.payLabel, styles.td]}>Payment Amount</Text>
            <Text style={[styles.payValue, styles.td, { fontWeight: '800', color: colors.greenDark }]}>
              {rupees(pending.totalAmount)}
            </Text>
          </View>
          <View style={styles.total}>
            <Text style={styles.totalLabel}>Remaining Debt</Text>
            <Text style={[styles.totalValue, { color: remainingDebt > 0 ? colors.red : colors.greenDark }]}>
              {rupees(remainingDebt)}
            </Text>
          </View>
          {excessCredit > 0 ? (
            <View style={[styles.total, { backgroundColor: colors.greenLight, borderTopWidth: 1, borderTopColor: colors.border }]}>
              <Text style={styles.totalLabel}>Excess Customer Credit</Text>
              <Text style={styles.totalValue}>{rupees(excessCredit)}</Text>
            </View>
          ) : null}
        </Card>
      ) : (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <View style={[styles.tr, styles.th]}>
            <Text style={[styles.c1, styles.thText]}>Product</Text>
            <Text style={[styles.c2, styles.thText]}>Qty</Text>
            <Text style={[styles.c3, styles.thText]}>Rate</Text>
            <Text style={[styles.c4, styles.thText]}>Amount</Text>
          </View>
          {pending.items.map((i, idx) => (
            <View key={idx} style={styles.tr}>
              <Text style={[styles.c1, styles.td]}>{i.productName}</Text>
              <Text style={[styles.c2, styles.td]}>{qtyText(i.quantity, i.unit)}</Text>
              <Text style={[styles.c3, styles.td]}>{rupees(i.unitPrice)}</Text>
              <Text style={[styles.c4, styles.td, { fontWeight: '800' }]}>{rupees(i.itemTotal)}</Text>
            </View>
          ))}
          <View style={styles.total}>
            <Text style={styles.totalLabel}>{isNew ? 'Total Debt' : 'Total Amount'}</Text>
            <Text style={styles.totalValue}>{rupees(pending.totalAmount)}</Text>
          </View>
        </Card>
      )}

      {!isPayment && pending.stockWarnings.length ? (
        <Card style={{ backgroundColor: '#FFF3CD', borderColor: '#E0B100' }}>
          {pending.stockWarnings.map((w) => <Text key={w} style={styles.warn}>⚠️ {w}</Text>)}
          <Text style={styles.warnSmall}>Stock will not be reduced for these items.</Text>
        </Card>
      ) : null}

      <Text style={styles.hint}>
        {agentState === 'speaking'
          ? isPayment
            ? '🔊 The assistant is reading the payment summary…'
            : '🔊 The assistant is reading the total…'
          : 'Nothing is saved until you press the green button.'}
      </Text>

      <BigButton
        icon="checkmark-circle"
        label={isPayment ? 'Confirm & Save Payment' : isNew ? 'Create Customer & Save Debt' : 'Confirm & Save'}
        onPress={() => run('save')}
        loading={busy === 'save'}
        disabled={busy !== null}
      />
      <BigButton
        variant="red"
        icon="close-circle"
        label={isPayment ? 'Cancel Payment' : isNew ? 'Cancel' : 'Cancel Transaction'}
        onPress={() => run('cancel')}
        loading={busy === 'cancel'}
        disabled={busy !== null}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  name: { fontSize: font.title, fontWeight: '800', color: colors.brownDark },
  badge: { backgroundColor: colors.greenLight, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { color: colors.greenDark, fontWeight: '800', fontSize: 13 },
  type: { fontSize: font.body, color: colors.text, marginTop: 4 },
  tr: { flexDirection: 'row', paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: colors.border, alignItems: 'center' },
  th: { backgroundColor: colors.beige },
  thText: { fontWeight: '800', fontSize: 15, color: colors.brownDark },
  td: { fontSize: 17, color: colors.text },
  c1: { flex: 1.5 },
  c2: { flex: 1.2 },
  c3: { flex: 1, textAlign: 'right' },
  c4: { flex: 1.1, textAlign: 'right' },
  payLabel: { flex: 1.6 },
  payValue: { flex: 1, textAlign: 'right' },
  total: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#F8E7B8', padding: 16 },
  totalLabel: { fontSize: font.h2, fontWeight: '800', color: colors.brownDark },
  totalValue: { fontSize: font.big, fontWeight: '800', color: colors.greenDark },
  hint: { textAlign: 'center', fontSize: 16, color: colors.muted },
  warn: { fontSize: 16, color: '#7A5A00', fontWeight: '700' },
  warnSmall: { fontSize: 14, color: '#7A5A00', marginTop: 4 },
});
