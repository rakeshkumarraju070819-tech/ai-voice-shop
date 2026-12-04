import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme';

export default function Avatar({ size = 110, emoji = '👩🏽‍💻' }: { size?: number; emoji?: string }) {
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={{ fontSize: size * 0.55 }}>{emoji}</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  circle: { backgroundColor: '#FFE9B8', borderWidth: 4, borderColor: colors.white, alignItems: 'center', justifyContent: 'center' },
});
