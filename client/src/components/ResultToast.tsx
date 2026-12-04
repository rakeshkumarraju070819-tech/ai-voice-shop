import React, { useEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVoice } from '../context/VoiceContext';
import { colors, font, shadow } from '../theme';

const USE_NATIVE = Platform.OS !== 'web';

/** Global success / cancelled notification shown after a bill is saved or discarded. */
export default function ResultToast() {
  const { lastResult } = useVoice();
  const insets = useSafeAreaInsets();
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!lastResult) return;
    opacity.setValue(0);
    const anim = Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 250, useNativeDriver: USE_NATIVE }),
      Animated.delay(3500),
      Animated.timing(opacity, { toValue: 0, duration: 400, useNativeDriver: USE_NATIVE }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [lastResult, opacity]);

  if (!lastResult) return null;
  const ok = lastResult.kind === 'confirmed';

  return (
    <Animated.View
      style={[
        styles.toast,
        {
          top: insets.top + 8,
          opacity,
          backgroundColor: ok ? colors.green : colors.brown,
        },
      ]}
    >
      <Ionicons name={ok ? 'checkmark-circle' : 'close-circle'} size={34} color={colors.white} />
      <Text style={styles.text}>{ok ? 'Saved! ' : ''}{lastResult.message}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 14,
    right: 14,
    borderRadius: 18,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 100,
    // pointerEvents belongs in the style object (JSX prop form deprecated in RN 0.74+)
    pointerEvents: 'none',
    // shadow via theme — web gets boxShadow only, native gets shadow* + elevation
    ...shadow,
  },
  text: { flex: 1, color: colors.white, fontSize: font.body, fontWeight: '800' },
});
