import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';

// useNativeDriver: true is not supported on web (no native animated module).
// We use false on web and true on native — same visual result, different compositor.
const USE_NATIVE = Platform.OS !== 'web';

/** Animated bars. `active` = voice activity (listening or speaking). */
export default function Waveform({ active, color, bars = 5, height = 52 }: { active: boolean; color: string; bars?: number; height?: number }) {
  const vals = useRef(Array.from({ length: bars }, () => new Animated.Value(0.2))).current;

  useEffect(() => {
    const anims = vals.map((v, i) =>
      active
        ? Animated.loop(
            Animated.sequence([
              Animated.timing(v, { toValue: 0.45 + ((i * 37) % 55) / 100, duration: 260 + i * 60, easing: Easing.inOut(Easing.quad), useNativeDriver: USE_NATIVE }),
              Animated.timing(v, { toValue: 0.15, duration: 280 + i * 50, easing: Easing.inOut(Easing.quad), useNativeDriver: USE_NATIVE }),
            ]),
          )
        : Animated.timing(v, { toValue: 0.2, duration: 200, useNativeDriver: USE_NATIVE }),
    );
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [active, vals]);

  return (
    <View style={[styles.row, { height }]} accessibilityElementsHidden>
      {vals.map((v, i) => (
        <Animated.View key={i} style={{ width: 7, height, borderRadius: 4, backgroundColor: color, marginHorizontal: 3, opacity: 0.85, transform: [{ scaleY: v }] }} />
      ))}
    </View>
  );
}
const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center' } });
