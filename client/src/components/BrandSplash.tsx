import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, Platform, StyleSheet, Text, View } from 'react-native';
import { colors, font, shadow } from '../theme';

const USE_NATIVE = Platform.OS !== 'web';
const splashArtwork = require('../../assets/splash-image.png');

/**
 * Shown once on initial cold launch for a smooth branded transition into the app.
 * Never re-triggered during normal screen navigation.
 */
export default function BrandSplash({ ready }: { ready: boolean }) {
  const [visible, setVisible] = useState(true);
  const [minDelayElapsed, setMinDelayElapsed] = useState(false);
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const timer = setTimeout(() => setMinDelayElapsed(true), 1200);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!ready || !minDelayElapsed) return;
    const anim = Animated.timing(opacity, {
      toValue: 0,
      duration: 380,
      useNativeDriver: USE_NATIVE,
    });
    anim.start(({ finished }) => {
      if (finished) setVisible(false);
    });
    return () => anim.stop();
  }, [ready, minDelayElapsed, opacity]);

  if (!visible) return null;

  return (
    <Animated.View style={[styles.overlay, { opacity }]} accessibilityViewIsModal>
      <View style={styles.content}>
        <View style={styles.imageFrame}>
          <Image source={splashArtwork} style={styles.image} resizeMode="contain" />
        </View>
        <Text style={styles.title}>Amma's General Store AI</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.cream,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    zIndex: 999,
    pointerEvents: 'auto',
  },
  content: {
    width: '100%',
    maxWidth: 460,
    alignItems: 'center',
    gap: 24,
  },
  imageFrame: {
    width: '100%',
    aspectRatio: 1024 / 682,
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: colors.beige,
    borderWidth: 3,
    borderColor: colors.border,
    ...shadow,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  title: {
    fontSize: font.title,
    fontWeight: '800',
    color: colors.brownDark,
    textAlign: 'center',
  },
});

