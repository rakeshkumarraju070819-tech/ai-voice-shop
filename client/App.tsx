import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { VoiceProvider } from './src/context/VoiceContext';
import { navigationRef } from './src/navigation/ref';
import RootNavigator from './src/navigation';
import BrandSplash from './src/components/BrandSplash';
import ResultToast from './src/components/ResultToast';

function AppShell() {
  const { loading } = useAuth();
  return (
    <>
      <NavigationContainer ref={navigationRef}>
        <VoiceProvider>
          <RootNavigator />
          <ResultToast />
        </VoiceProvider>
      </NavigationContainer>
      <BrandSplash ready={!loading} />
    </>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
