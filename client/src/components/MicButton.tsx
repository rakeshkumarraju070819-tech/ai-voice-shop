import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Easing, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, shadow } from '../theme';

// useNativeDriver: true is not supported on web.
const USE_NATIVE = Platform.OS !== 'web';

interface Props {
  active: boolean;
  busy?: boolean;
  size?: number;
  onPress: () => void;
  label: string;
}

/** Big green microphone with pulsing rings while a conversation is live. */
export default function MicButton({ active, busy, size = 130, onPress, label }: Props) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) { pulse.setValue(0); return; }
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: USE_NATIVE }),
    );
    loop.start();
    return () => loop.stop();
  }, [active, pulse]);

  const ring = (scaleTo: number) => ({
    opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
    transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, scaleTo] }) }],
  });

  return (
    <View style={{ width: size * 1.7, height: size * 1.7, alignItems: 'center', justifyContent: 'center' }}>
      {active ? (
        <>
          <Animated.View style={[styles.ring, { width: size, height: size, borderRadius: size / 2 }, ring(1.7)]} />
          <Animated.View style={[styles.ring, { width: size, height: size, borderRadius: size / 2 }, ring(1.35)]} />
        </>
      ) : null}
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={label}
        activeOpacity={0.85}
        onPress={onPress}
        style={[styles.btn, { width: size, height: size, borderRadius: size / 2 }, shadow]}
      >
        {busy ? <ActivityIndicator size="large" color={colors.white} /> : <Ionicons name={active ? 'stop' : 'mic'} size={size * 0.46} color={colors.white} />}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { position: 'absolute', backgroundColor: '#57B65B' },
  btn: { backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center', borderWidth: 5, borderColor: '#4FA354' },
});
