import React from 'react';
import { ActivityIndicator, StyleProp, StyleSheet, Text, TouchableOpacity, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, shadow } from '../theme';

interface Props {
  label: string;
  onPress: () => void;
  variant?: 'green' | 'red' | 'brown' | 'outline' | 'outlineRed';
  icon?: keyof typeof Ionicons.glyphMap;
  sublabel?: string;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}

export default function BigButton({ label, onPress, variant = 'green', icon, sublabel, disabled, loading, style }: Props) {
  const bg = { green: colors.green, red: colors.red, brown: colors.brown, outline: colors.card, outlineRed: colors.white }[variant];
  const fg = variant === 'outline' ? colors.greenDark : variant === 'outlineRed' ? colors.red : colors.white;
  const border = variant === 'outline' ? colors.green : variant === 'outlineRed' ? colors.red : 'transparent';
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      activeOpacity={0.8}
      disabled={disabled || loading}
      onPress={onPress}
      style={[styles.btn, { backgroundColor: bg, borderColor: border, opacity: disabled ? 0.5 : 1 }, variant.startsWith('outline') ? null : shadow, style]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.row}>
          {icon ? <Ionicons name={icon} size={30} color={fg} style={{ marginRight: 10 }} /> : null}
          <View>
            <Text style={[styles.label, { color: fg }]}>{label}</Text>
            {sublabel ? <Text style={[styles.sub, { color: fg }]}>{sublabel}</Text> : null}
          </View>
        </View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  btn: { minHeight: 64, borderRadius: 18, borderWidth: 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: font.h2, fontWeight: '800', textAlign: 'center' },
  sub: { fontSize: 14, textAlign: 'center', opacity: 0.9 },
});
