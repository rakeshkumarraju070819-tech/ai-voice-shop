import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, font } from '../theme';

export default function EmptyState({ emoji, text }: { emoji: string; text: string }) {
  return (
    <View style={styles.box}>
      <Text style={{ fontSize: 48 }}>{emoji}</Text>
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  box: { alignItems: 'center', padding: 30, gap: 8 },
  text: { fontSize: font.body, color: colors.muted, textAlign: 'center' },
});
