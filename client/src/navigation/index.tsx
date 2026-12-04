import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BottomTabBarProps, createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../context/AuthContext';
import { colors, shadow } from '../theme';
import CustomerDetailsScreen from '../screens/CustomerDetailsScreen';
import CustomersScreen from '../screens/CustomersScreen';
import HistoryScreen from '../screens/HistoryScreen';
import HomeScreen from '../screens/HomeScreen';
import LoginScreen from '../screens/LoginScreen';
import ProductsScreen from '../screens/ProductsScreen';
import SettingsScreen from '../screens/SettingsScreen';
import TransactionConfirmScreen from '../screens/TransactionConfirmScreen';
import VoiceScreen from '../screens/VoiceScreen';
import ProfileScreen from '../screens/ProfileScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

type NavItemProps = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  focused: boolean;
  compact: boolean;
  microphone?: boolean;
  onPress: () => void;
};

function NavigationItem({ label, icon, focused, compact, microphone = false, onPress }: NavItemProps) {
  const activeProgress = useRef(new Animated.Value(focused ? 1 : 0)).current;
  const hoverProgress = useRef(new Animated.Value(0)).current;
  const pressScale = useRef(new Animated.Value(1)).current;
  const useNativeDriver = Platform.OS !== 'web';

  useEffect(() => {
    Animated.spring(activeProgress, {
      toValue: focused ? 1 : 0,
      useNativeDriver,
      speed: 22,
      bounciness: 4,
    }).start();
  }, [activeProgress, focused, useNativeDriver]);

  const animate = (value: Animated.Value, toValue: number, duration: number) => {
    Animated.timing(value, { toValue, duration, useNativeDriver }).start();
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: focused }}
      onPress={onPress}
      onHoverIn={() => animate(hoverProgress, 1, 150)}
      onHoverOut={() => animate(hoverProgress, 0, 150)}
      onPressIn={() => animate(pressScale, 0.96, 90)}
      onPressOut={() => animate(pressScale, 1, 120)}
      style={styles.navItem}
    >
      <Animated.View pointerEvents="none" style={[styles.hoverSurface, { opacity: hoverProgress }]} />
      {microphone ? (
        <Animated.View
          style={[
            styles.micHalo,
            {
              width: compact ? 68 : 84,
              height: compact ? 68 : 84,
              borderRadius: compact ? 34 : 42,
              marginTop: compact ? -14 : -20,
              transform: [{ scale: pressScale }],
            },
          ]}
        >
          <View style={[styles.mic, shadow, { width: compact ? 58 : 70, height: compact ? 58 : 70, borderRadius: compact ? 29 : 35 }]}>
            <Ionicons name="mic" size={compact ? 30 : 36} color={colors.white} />
          </View>
        </Animated.View>
      ) : (
        <>
          <Animated.View style={{ transform: [{ scale: pressScale }] }}>
            <Ionicons name={icon} size={compact ? 22 : 28} color={focused ? colors.green : styles.navLabel.color} />
          </Animated.View>
          <Text numberOfLines={1} style={[styles.navLabel, compact && styles.navLabelCompact, focused && styles.navLabelActive]}>
            {label}
          </Text>
          <Animated.View
            style={[
              styles.indicator,
              compact && styles.indicatorCompact,
              { opacity: activeProgress, transform: [{ scaleX: activeProgress }] },
            ]}
          />
        </>
      )}
    </Pressable>
  );
}

const visibleTabConfig: Record<string, { label: string; icon: keyof typeof Ionicons.glyphMap; microphone?: boolean }> = {
  Home: { label: 'Home', icon: 'home-outline' },
  History: { label: 'Debt History', icon: 'book-outline' },
  Voice: { label: 'Voice Assistant', icon: 'mic', microphone: true },
  Products: { label: 'Products', icon: 'cube-outline' },
  Settings: { label: 'Settings', icon: 'settings-outline' },
};

function BottomNavigationBar({ state, navigation, insets }: BottomTabBarProps) {
  const { width } = useWindowDimensions();
  const compact = width < 500;
  const barWidth = Math.min(width - insets.left - insets.right - 24, 1180);
  const barHeight = compact ? 76 : 94;

  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.floatingBar,
        {
          width: barWidth,
          height: barHeight,
          bottom: Math.max(insets.bottom, 14),
          paddingHorizontal: compact ? 4 : 20,
          borderRadius: barHeight / 2,
        },
      ]}
    >
      {state.routes
        .filter((route) => route.name in visibleTabConfig)
        .map((route) => {
          const item = visibleTabConfig[route.name];
          const routeIndex = state.routes.indexOf(route);
          const focused = state.index === routeIndex;

          return (
            <NavigationItem
              key={route.key}
              label={item.label}
              icon={item.icon}
              focused={focused}
              compact={compact}
              microphone={item.microphone}
              onPress={() => {
                const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
              }}
            />
          );
        })}
    </View>
  );
}

function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarStyle: { position: 'absolute', height: 96, backgroundColor: 'transparent', borderTopWidth: 0, elevation: 0 },
      }}
      tabBar={(props) => <BottomNavigationBar {...props} />}
    >
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="History" component={HistoryScreen} />
      <Tab.Screen name="Voice" component={VoiceScreen} />
      <Tab.Screen name="Products" component={ProductsScreen} />
      <Tab.Screen name="Customers" component={CustomersScreen} options={{ tabBarButton: () => null }} />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{
          headerShown: true,
          headerStyle: { backgroundColor: colors.cream },
          headerTintColor: colors.brownDark,
          headerTitle: 'Settings',
          headerTitleStyle: { fontWeight: '800', fontSize: 22 },
          headerShadowVisible: false,
        }}
      />
    </Tab.Navigator>
  );
}

export default function RootNavigator() {
  const { user, loading } = useAuth();
  if (loading) return <View style={styles.splash}><ActivityIndicator size="large" color={colors.green} /></View>;

  const header = { headerStyle: { backgroundColor: colors.cream }, headerTintColor: colors.brownDark, headerTitleStyle: { fontWeight: '800' as const, fontSize: 22 }, headerShadowVisible: false };
  return (
    <Stack.Navigator screenOptions={header}>
      {user ? (
        <>
          <Stack.Screen name="Main" component={Tabs} options={{ headerShown: false }} />
          <Stack.Screen name="TransactionConfirm" component={TransactionConfirmScreen} options={{ title: 'Credit Entry' }} />
          <Stack.Screen name="CustomerDetails" component={CustomerDetailsScreen} options={{ title: 'Customer' }} />
          <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: 'Settings' }} />
          <Stack.Screen name="Profile" component={ProfileScreen} options={{ headerShown: false }} />
        </>
      ) : (
        <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
      )}
    </Stack.Navigator>
  );
}

const styles = StyleSheet.create({
  splash: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cream },
  floatingBar: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: '#E8EDF2',
    overflow: 'visible',
    ...shadow,
    zIndex: 10,
    elevation: 10,
  },
  navItem: {
    flex: 1,
    minWidth: 0,
    height: '100%',
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  hoverSurface: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(46, 125, 50, 0.07)',
    borderRadius: 32,
  },
  navLabel: { color: '#475569', fontSize: 13, fontWeight: '600', marginTop: 3, maxWidth: '100%' },
  navLabelCompact: { fontSize: 10 },
  navLabelActive: { color: colors.green, fontWeight: '700' },
  indicator: { width: 34, height: 3, borderRadius: 2, backgroundColor: colors.green, marginTop: 5 },
  indicatorCompact: { width: 26, marginTop: 3 },
  micHalo: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#EAF6EC' },
  mic: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.green, borderWidth: 3, borderColor: colors.white },
});
