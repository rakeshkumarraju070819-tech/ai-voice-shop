import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { colors } from '../theme';

export default function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <TouchableOpacity activeOpacity={onRetry ? 0.7 : 1} onPress={onRetry} style={styles.box}>
      <Text style={styles.text}>{message}{onRetry ? '  (Tap to retry)' : ''}</Text>
    </TouchableOpacity>
  );
}
const styles = StyleSheet.create({
  box: { backgroundColor: colors.redLight, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: colors.red },
  text: { color: colors.red, fontSize: 16, fontWeight: '600' },
});
