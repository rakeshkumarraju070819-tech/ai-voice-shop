import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import BigButton from '../components/BigButton';
import Card from '../components/Card';
import ScreenContainer from '../components/ScreenContainer';
import { useAuth } from '../context/AuthContext';
import { useVoice } from '../context/VoiceContext';
import { api, ApiHealth, DatabaseStatus, getBaseUrl, saveBaseUrl } from '../services/api';
import { colors, font, shadow } from '../theme';

/* ─── cross-platform logout confirmation ─────────────────────────── */
function LogoutModal({ visible, onCancel, onConfirm }: {
  visible: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={m.overlay}>
        <View style={m.box}>
          <View style={m.iconWrap}>
            <Ionicons name="log-out-outline" size={36} color={colors.brown} />
          </View>
          <Text style={m.title}>Log out?</Text>
          <Text style={m.body}>You will need to log in again to access your store.</Text>
          <View style={m.row}>
            <TouchableOpacity style={[m.btn, m.cancelBtn]} onPress={onCancel} accessibilityRole="button">
              <Text style={m.cancelTxt}>Stay</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[m.btn, m.logoutBtn]} onPress={onConfirm} accessibilityRole="button">
              <Text style={m.logoutTxt}>Log Out</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const m = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.50)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  box: {
    backgroundColor: colors.card,
    borderRadius: 24,
    padding: 28,
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    gap: 12,
    ...shadow,
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.beige,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: font.h2, fontWeight: '800', color: colors.brownDark, textAlign: 'center' },
  body: { fontSize: 15, color: colors.muted, textAlign: 'center', lineHeight: 22 },
  row: { flexDirection: 'row', gap: 12, marginTop: 4, width: '100%' },
  btn: { flex: 1, paddingVertical: 14, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  cancelBtn: { backgroundColor: colors.beige, borderWidth: 2, borderColor: colors.border },
  logoutBtn: { backgroundColor: colors.red, ...shadow },
  cancelTxt: { fontSize: 16, fontWeight: '800', color: colors.brownDark },
  logoutTxt: { fontSize: 16, fontWeight: '800', color: colors.white },
});

const databaseStatusLabel: Record<DatabaseStatus, string> = {
  connecting: 'Connecting',
  connected: 'Connected',
  disconnected: 'Disconnected',
  authentication_failed: 'Authentication failed',
  dns_failure: 'DNS failure',
  tls_failure: 'TLS handshake failed',
  network_unavailable: 'Network unavailable',
  configuration_invalid: 'Configuration invalid',
  configuration_missing: 'Configuration missing',
};

/* ─── main screen ────────────────────────────────────────────────── */
export default function SettingsScreen() {
  const nav = useNavigation<any>();
  const { user, logout } = useAuth();
  const voice = useVoice();
  const [showLogout, setShowLogout] = useState(false);
  const [serverAddress, setServerAddress] = useState(getBaseUrl());
  const [health, setHealth] = useState<ApiHealth | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [checkingServer, setCheckingServer] = useState(false);
  const [retryingDatabase, setRetryingDatabase] = useState(false);

  /* Works on both web and native */
  const confirmLogout = () => {
    if (Platform.OS === 'web') {
      // Show our custom modal on web (Alert.alert is a no-op in react-native-web)
      setShowLogout(true);
    } else {
      // Use native Alert on Android/iOS for the native feel
      Alert.alert(
        'Log out?',
        'You will need to log in again.',
        [
          { text: 'Stay', style: 'cancel' },
          {
            text: 'Log Out',
            style: 'destructive',
            onPress: performLogout,
          },
        ],
      );
    }
  };

  const performLogout = async () => {
    setShowLogout(false);
    voice.stop();
    await logout();
    // Navigation is automatic: RootNavigator re-renders when user becomes null
  };

  const saveAndCheckServer = async () => {
    setCheckingServer(true);
    setHealth(null);
    setServerError(null);
    try {
      await saveBaseUrl(serverAddress);
      setServerAddress(getBaseUrl());
      setHealth(await api.health());
    } catch (error) {
      setServerError(error instanceof Error ? error.message : 'Could not check the backend URL.');
    } finally {
      setCheckingServer(false);
    }
  };

  const retryDatabase = async () => {
    setRetryingDatabase(true);
    setServerError(null);
    try {
      await saveBaseUrl(serverAddress);
      setServerAddress(getBaseUrl());
      await api.post<{ started: boolean; database: DatabaseStatus }>('/system/database/retry');
      let latest = await api.health();
      for (let attempt = 0; attempt < 5 && (!latest.ready || latest.database === 'connecting'); attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        latest = await api.health();
      }
      setHealth(latest);
    } catch (error) {
      setServerError(error instanceof Error ? error.message : 'Could not retry the database connection.');
    } finally {
      setRetryingDatabase(false);
    }
  };

  return (
    <>
      <ScreenContainer edges={[]}>
        <Card style={[styles.accountCard, styles.accountSurface]}>
          <Text style={styles.h} accessibilityRole="header">My Account</Text>
          <View style={styles.accountRow}>
            <View style={styles.avatar}>
              <Ionicons name="person-outline" size={32} color={colors.green} />
            </View>
            <View style={styles.identity}>
              <Text style={styles.name}>{user?.name?.trim() || 'Name unavailable'}</Text>
              <Text style={styles.email}>{user?.email?.trim() || 'Email unavailable'}</Text>
            </View>
          </View>
          <View style={styles.divider} />
          <BigButton
            variant="outline"
            icon="person-circle-outline"
            label="Manage Profile & Store"
            onPress={() => nav.navigate('Profile')}
          />
          <BigButton
            variant="outlineRed"
            icon="log-out"
            label="Log Out"
            onPress={confirmLogout}
          />
        </Card>
        <Card style={[styles.accountCard, styles.accountSurface]}>
          <Text style={styles.h} accessibilityRole="header">Connection Settings</Text>
          <Text style={styles.connectionHint}>
            {Platform.OS === 'android'
              ? 'For an installed phone app, use your deployed HTTPS backend URL. 10.0.2.2 works only in the Android emulator.'
              : 'Use the backend server origin, for example http://localhost:4000.'}
          </Text>
          <Text style={styles.fieldLabel}>Backend URL</Text>
          <TextInput
            value={serverAddress}
            onChangeText={setServerAddress}
            placeholder="https://api.example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            accessibilityLabel="Backend server URL"
            style={styles.serverInput}
          />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Save and test backend URL"
            disabled={checkingServer}
            onPress={saveAndCheckServer}
            style={[styles.serverButton, checkingServer && styles.serverButtonDisabled]}
          >
            {checkingServer
              ? <ActivityIndicator color={colors.white} />
              : <Text style={styles.serverButtonText}>Save and Test</Text>}
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Retry database connection"
            disabled={checkingServer || retryingDatabase}
            onPress={retryDatabase}
            style={[styles.serverButton, (checkingServer || retryingDatabase) && styles.serverButtonDisabled]}
          >
            {retryingDatabase
              ? <ActivityIndicator color={colors.white} />
              : <Text style={styles.serverButtonText}>Retry Database Connection</Text>}
          </TouchableOpacity>
          {serverError ? <Text style={styles.connectionError}>{serverError}</Text> : null}
          {health ? (
            <View style={styles.healthResult} accessibilityLiveRegion="polite">
              <Text style={styles.healthText}>Backend: {health.server === 'connected' ? 'Online' : 'Offline'}</Text>
              <Text style={styles.healthText}>MongoDB: {databaseStatusLabel[health.database]}</Text>
              <Text style={styles.healthText}>Application: {health.ready ? 'Ready' : 'Not ready'}</Text>
              <Text style={styles.healthText}>
                Gemini: {health.geminiConfigured ? 'API key configured; live session not tested' : 'Not configured'}
              </Text>
              {!health.ready && health.error ? <Text style={styles.connectionError}>{health.error}</Text> : null}
            </View>
          ) : null}
        </Card>
      </ScreenContainer>

      {/* Cross-platform logout confirmation modal */}
      <LogoutModal
        visible={showLogout}
        onCancel={() => setShowLogout(false)}
        onConfirm={performLogout}
      />
    </>
  );
}

const styles = StyleSheet.create({
  accountCard: { gap: 16 },
  accountSurface: { backgroundColor: colors.white, borderColor: '#E8EDF2' },
  h: { fontSize: font.h2, fontWeight: '800', color: colors.greenDark, marginBottom: 2 },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#EAF6EC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  identity: { flex: 1, gap: 4 },
  name: { fontSize: font.body, fontWeight: '700', color: colors.brownDark },
  email: { fontSize: 15, color: colors.muted },
  divider: { height: 1, backgroundColor: '#E8EDF2' },
  connectionHint: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  fieldLabel: { fontSize: 15, fontWeight: '700', color: colors.brownDark },
  serverInput: {
    backgroundColor: colors.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 15,
  },
  serverButton: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.green,
    borderRadius: 14,
    ...shadow,
  },
  serverButtonDisabled: { opacity: 0.65 },
  serverButtonText: { color: colors.white, fontSize: 15, fontWeight: '800' },
  healthResult: { gap: 5, paddingTop: 4 },
  healthText: { color: colors.brownDark, fontSize: 14, fontWeight: '600' },
  connectionError: { color: colors.red, fontSize: 14, lineHeight: 20 },
});
