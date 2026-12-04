import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import Avatar from '../components/Avatar';
import BigButton from '../components/BigButton';
import Card from '../components/Card';
import ErrorBanner from '../components/ErrorBanner';
import MicButton from '../components/MicButton';
import ScreenContainer from '../components/ScreenContainer';
import Waveform from '../components/Waveform';
import { useVoice } from '../context/VoiceContext';
import { api, DatabaseStatus } from '../services/api';
import { rupees } from '../services/format';
import { colors, font } from '../theme';
import { ChatMessage } from '../types';

type ConnectionStatus = 'checking' | 'connected' | 'offline' | 'database-initializing' | DatabaseStatus;

export default function VoiceScreen() {
  const nav = useNavigation<any>();
  const route = useRoute<any>();
  const v = useVoice();
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const [serverStatus, setServerStatus] = useState<ConnectionStatus>('checking');
  const [geminiConfigured, setGeminiConfigured] = useState<boolean | null>(null);

  const checkServer = useCallback(async (showChecking = false, retryDb = false) => {
    if (showChecking) setServerStatus('checking');
    try {
      let health = await api.health();
      if (retryDb && health.server === 'connected' && !health.ready) {
        health = await api.retryDatabase();
      }
      setGeminiConfigured(typeof health.geminiConfigured === 'boolean' ? health.geminiConfigured : null);
      if (health.server !== 'connected') setServerStatus('offline');
      else if (health.database !== 'connected') setServerStatus(health.database);
      else if (!health.ready) setServerStatus('database-initializing');
      else setServerStatus('connected');
    } catch {
      setGeminiConfigured(null);
      setServerStatus('offline');
    }
  }, []);

  useEffect(() => {
    checkServer(true);
    const timer = setInterval(() => checkServer(), 10000);
    return () => clearInterval(timer);
  }, [checkServer]);

  useEffect(() => {
    if (route.params?.autoStart) {
      nav.setParams({ autoStart: false });
      v.start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.autoStart]);

  useEffect(() => { listRef.current?.scrollToEnd({ animated: true }); }, [v.messages]);

  const live = ['connected', 'listening', 'processing', 'speaking'].includes(v.status);
  const busy = ['checking_backend', 'authenticating', 'connecting_gemini', 'reconnecting', 'connection_lost'].includes(v.status);
  const statusText =
    v.status === 'checking_backend' ? 'Checking Backend…'
    : v.status === 'authenticating' ? 'Authenticating…'
    : v.status === 'connecting_gemini' ? 'Connecting Gemini…'
    : v.status === 'processing' ? 'Processing…'
    : v.status === 'speaking' ? 'Assistant Speaking…'
    : v.status === 'listening' ? 'Listening…'
    : v.status === 'connection_lost' ? 'Connection Lost'
    : v.status === 'reconnecting' ? 'Gemini Reconnecting…'
    : v.status === 'error'
    ? serverStatus === 'offline' ? 'Backend Offline'
      : serverStatus === 'database-initializing' ? 'Database Initializing'
      : serverStatus === 'connected' ? 'Gemini Connection Failed'
      : serverStatus === 'checking' ? 'Checking Connections…'
      : serverStatus === 'connecting' ? 'Database Connecting'
      : serverStatus === 'authentication_failed' ? 'Database Authentication Failed'
      : serverStatus === 'dns_failure' ? 'Database DNS Failed'
      : serverStatus === 'tls_failure' ? 'Database TLS Failed'
      : serverStatus === 'network_unavailable' ? 'Database Network Unavailable'
      : serverStatus === 'configuration_invalid' ? 'Database Configuration Invalid'
      : serverStatus === 'configuration_missing' ? 'Database Configuration Missing'
      : 'Database Disconnected'
    : !live ? 'Tap the microphone to start'
    : v.muted ? 'Gemini Connected · Microphone is muted'
    : v.agentState === 'speaking' ? 'Gemini Connected · Assistant is speaking…'
    : v.agentState === 'thinking' ? 'Gemini Connected · Thinking…'
    : v.agentState === 'userSpeaking' ? "Gemini Connected · I'm listening…"
    : 'Gemini Connected';

  const backendChip =
    serverStatus === 'offline'
      ? { t: 'Backend Offline', c: colors.muted }
      : serverStatus === 'checking'
        ? { t: 'Backend Checking', c: colors.amber }
        : { t: 'Backend Online', c: colors.green };

  const dbChip =
    serverStatus === 'offline'
      ? { t: 'DB Unknown', c: colors.muted }
      : serverStatus === 'checking'
        ? { t: 'DB Checking', c: colors.amber }
        : serverStatus === 'connected'
          ? { t: 'DB Connected', c: colors.green }
          : serverStatus === 'database-initializing'
            ? { t: 'DB Initializing', c: colors.amber }
            : serverStatus === 'connecting'
              ? { t: 'DB Connecting', c: colors.amber }
              : serverStatus === 'authentication_failed'
                ? { t: 'DB Auth Failed', c: colors.red }
                : serverStatus === 'dns_failure'
                  ? { t: 'DB DNS Error', c: colors.red }
                  : serverStatus === 'tls_failure'
                    ? { t: 'DB TLS Error', c: colors.red }
                    : serverStatus === 'network_unavailable'
                      ? { t: 'DB Network Error', c: colors.red }
                      : serverStatus === 'configuration_invalid'
                        ? { t: 'DB Config Invalid', c: colors.red }
                        : serverStatus === 'configuration_missing'
                          ? { t: 'DB Config Missing', c: colors.red }
                          : { t: 'DB Disconnected', c: colors.red };

  const geminiChip =
    live
      ? { t: 'Gemini Connected', c: colors.green }
      : v.status === 'connecting_gemini' || v.status === 'reconnecting'
        ? { t: 'Gemini Connecting', c: colors.amber }
        : v.status === 'error' && serverStatus === 'connected'
          ? { t: 'Gemini Failed', c: colors.red }
          : geminiConfigured === true
            ? { t: 'Gemini Key Ready', c: colors.greenDark }
            : geminiConfigured === false
              ? { t: 'Gemini Missing Key', c: colors.red }
              : { t: 'Gemini Unknown', c: colors.muted };

  return (
    <ScreenContainer
      title="Voice Assistant"
      scroll={false}
      right={<TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Server ${backendChip.t.toLowerCase()}, ${dbChip.t.toLowerCase()}. Tap to retry connection check.`}
        onPress={() => checkServer(true, true)}
        style={[styles.chip, { borderColor: serverStatus === 'connected' ? colors.green : dbChip.c }]}
      ><View style={[styles.dot, { backgroundColor: serverStatus === 'connected' ? colors.green : dbChip.c }]} /><Text style={[styles.chipText, { color: serverStatus === 'connected' ? colors.green : dbChip.c }]}>{serverStatus === 'connected' ? 'All Ready' : dbChip.t}</Text></TouchableOpacity>}
    >
      <View style={styles.statusRow}>
        {[backendChip, dbChip, geminiChip].map((item) => (
          <View key={item.t} style={[styles.miniChip, { borderColor: item.c }]}>
            <View style={[styles.dotSmall, { backgroundColor: item.c }]} />
            <Text style={[styles.miniChipText, { color: item.c }]}>{item.t}</Text>
          </View>
        ))}
      </View>

      <View style={styles.hero}>
        <Waveform active={live && !v.muted && (v.agentState === 'userSpeaking' || v.agentState === 'listening')} color={colors.green} />
        <Avatar size={96} />
        <Waveform active={live && v.agentState === 'speaking'} color={colors.brown} />
      </View>
      <Text style={styles.status} accessibilityLiveRegion="polite">{statusText}</Text>

      <View style={{ alignItems: 'center', marginVertical: -14 }}>
        <MicButton
          size={96}
          active={live || busy}
          busy={busy}
          label={live || busy ? 'Stop conversation' : 'Start talking'}
          onPress={() => (live || busy ? v.stop() : v.start())}
        />
      </View>

      <View style={styles.controls}>
        <Control icon={v.muted ? 'mic-off' : 'mic'} label={v.muted ? 'Unmute' : 'Mute'} onPress={v.toggleMute} disabled={!live} active={v.muted} />
        <Control icon="volume-mute" label="Stop speaking" onPress={v.stopSpeaking} disabled={!live || v.agentState !== 'speaking'} />
        <Control icon="close-circle" label="End" onPress={v.stop} disabled={!live && !busy} />
      </View>

      {v.error ? <ErrorBanner message={v.error} onRetry={async () => { await checkServer(true, true); await v.start(); }} /> : null}

      {v.pending ? (
        <BigButton variant="brown" icon="receipt" label={`Review ${v.pending.transactionType === 'payment' ? 'payment' : 'bill'}: ${v.pending.customerName} · ${rupees(v.pending.totalAmount)}`} onPress={() => nav.navigate('TransactionConfirm')} />
      ) : null}

      {v.messages.length === 0 ? (
        <Card style={{ marginTop: 6 }}>
          <Text style={styles.exTitle}>Use your own store details to add a customer, record a credit, or check a balance.</Text>
        </Card>
      ) : (
        <FlatList
          ref={listRef}
          style={{ flex: 1, marginTop: 6 }}
          data={v.messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ gap: 8, paddingBottom: 10 }}
          renderItem={({ item }) => (
            <View style={[styles.bubble, item.role === 'user' ? styles.user : styles.bot]}>
              <Text style={[styles.bubbleText, item.role === 'user' && { color: colors.greenDark }]}>{item.text || '…'}</Text>
            </View>
          )}
        />
      )}
    </ScreenContainer>
  );
}

function Control({ icon, label, onPress, disabled, active }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean; active?: boolean }) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={[styles.ctrl, { opacity: disabled ? 0.4 : 1 }, active && { backgroundColor: colors.redLight }]}>
      <Ionicons name={icon} size={28} color={active ? colors.red : colors.brownDark} />
      <Text style={styles.ctrlText}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: -4 },
  miniChip: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3, gap: 5, backgroundColor: colors.white },
  dotSmall: { width: 8, height: 8, borderRadius: 4 },
  miniChipText: { fontSize: 12, fontWeight: '700' },
  hero: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  status: { fontSize: font.h2 + 2, fontWeight: '800', color: colors.brownDark, textAlign: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 4, gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  chipText: { fontSize: 14, fontWeight: '800' },
  controls: { flexDirection: 'row', gap: 10 },
  ctrl: { flex: 1, backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.border, alignItems: 'center', paddingVertical: 10 },
  ctrlText: { fontSize: 14, fontWeight: '700', color: colors.brownDark, marginTop: 2 },
  exTitle: { fontSize: font.body, fontWeight: '800', color: colors.brownDark, marginBottom: 6 },
  bubble: { maxWidth: '88%', borderRadius: 18, padding: 12 },
  user: { alignSelf: 'flex-end', backgroundColor: colors.greenLight, borderBottomRightRadius: 4 },
  bot: { alignSelf: 'flex-start', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderBottomLeftRadius: 4 },
  bubbleText: { fontSize: font.body, color: colors.text },
});
