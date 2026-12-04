import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, font } from '../theme';
import Card from './Card';

export default function StatCard({ label, value, icon, tint = colors.green }: { label: string; value: string; icon: keyof typeof Ionicons.glyphMap; tint?: string }) {
  return (
    <Card style={styles.card}>
      <Ionicons name={icon} size={30} color={tint} />
      <Text style={[styles.value, { color: tint }]} adjustsFontSizeToFit numberOfLines={1}>{value}</Text>
      <Text style={styles.label}>{label}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, minWidth: '45%', alignItems: 'flex-start', gap: 2 },
  value: { fontSize: font.title, fontWeight: '800' },
  label: { fontSize: font.small + 1, color: colors.muted, fontWeight: '600' },
});
