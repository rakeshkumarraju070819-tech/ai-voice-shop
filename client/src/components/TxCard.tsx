import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, font } from '../theme';
import { dateText, qtyText, rupees, timeText } from '../services/format';
import { Transaction } from '../types';
import Card from './Card';

export default function TxCard({ tx, showCustomer = true }: { tx: Transaction; showCustomer?: boolean }) {
  return (
    <Card>
      <View style={styles.top}>
        <View style={{ flex: 1 }}>
          {showCustomer ? <Text style={styles.name}>{tx.customerName}</Text> : null}
          <Text style={styles.date}>{tx.transactionType === 'payment' ? 'Payment received' : 'Debt recorded'} · {dateText(tx.createdAt)} · {timeText(tx.createdAt)}</Text>
        </View>
        <Text style={[styles.amount, tx.transactionType === 'payment' ? styles.payment : null]}>{rupees(tx.totalAmount)}</Text>
      </View>
      {tx.transactionType === 'payment' ? <Text style={styles.item}>Balance payment</Text> : null}
      {tx.items.map((i, idx) => (
        <View key={idx} style={styles.line}>
          <Text style={styles.item} numberOfLines={1}>{i.productName} · {qtyText(i.quantity, i.unit)} × {rupees(i.unitPrice)}</Text>
          <Text style={styles.itemAmt}>{rupees(i.itemTotal)}</Text>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  name: { fontSize: font.h2, fontWeight: '800', color: colors.brownDark },
  date: { fontSize: 14, color: colors.muted },
  amount: { fontSize: font.h2 + 2, fontWeight: '800', color: colors.red },
  payment: { color: colors.greenDark },
  line: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  item: { flex: 1, fontSize: 16, color: colors.text },
  itemAmt: { fontSize: 16, fontWeight: '700', color: colors.text },
});
