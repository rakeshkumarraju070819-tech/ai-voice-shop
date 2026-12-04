/**
 * GeminiVoiceContext — drop-in replacement for VoiceContext using Gemini Live API.
 *
 * Exposes the identical interface as VoiceContext so all existing screens
 * (VoiceScreen, TransactionConfirmScreen, HomeScreen, SettingsScreen)
 * work without any changes.
 *
 * To switch the app to Gemini: in App.tsx replace <VoiceProvider> with <GeminiVoiceProvider>.
 * To switch back to OpenAI: replace <GeminiVoiceProvider> with <VoiceProvider>.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import { activateKeepAwakeAsync } from 'expo-keep-awake';
import InCallManager from 'react-native-incall-manager';
import { api, ApiError, getBaseUrl, getToken } from '../services/api';
import { plainRupees } from '../services/format';
import { GeminiRealtimeClient, GeminiConnState } from '../services/geminiRealtime';
import { navigateTo, navigationRef } from '../navigation/ref';
import { AgentState, ChatMessage, PendingTransaction, VoiceStatus } from '../types';
import { useAuth } from './AuthContext';

export interface LastResult { kind: 'confirmed' | 'cancelled'; message: string; at: number }

interface VoiceValue {
  status: VoiceStatus;
  agentState: AgentState;
  messages: ChatMessage[];
  muted: boolean;
  pending: PendingTransaction | null;
  error: string | null;
  lastResult: LastResult | null;
  start: () => Promise<void>;
  stop: () => void;
  toggleMute: () => void;
  stopSpeaking: () => void;
  confirmPending: () => Promise<void>;
  cancelPending: () => Promise<void>;
}

const GeminiVoiceContext = createContext<VoiceValue>(null as unknown as VoiceValue);
export const useVoice = () => useContext(GeminiVoiceContext);

/* ── Telugu/English confirmation words ──────────────────────── */
const YES = /\b(yes|yeah|yep|yup|ok|okay|sure|confirm|confirmed|save|add it|go ahead|correct|right|avunu|avunandi|aunu|sare|sari|haan|cheyyi|cheyandi|cheyyandi)\b|అవును|సరే|చేయండి|చెయ్యండి|చెయ్యి|చేయి|సేవ్|కరెక్ట్|ఓకే/i;
const NO = /\b(no|nope|don'?t|do not|cancel|stop|wait|vaddu|kaadu|kadu|ledu)\b|వద్దు|కాదు|లేదు|ఆపు|రద్దు|క్యాన్సిల్/i;
const isAffirmative = (t: string) => YES.test(t) && !NO.test(t);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const safeDeactivateKeepAwake = (tag: string) => {
  try {
    const { deactivateKeepAwake } = require('expo-keep-awake');
    const p = deactivateKeepAwake(tag);
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
};

export function GeminiVoiceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();

  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [agentState, setAgentState] = useState<AgentState>('idle');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [muted, setMuted] = useState(false);
  const [pending, setPendingState] = useState<PendingTransaction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<LastResult | null>(null);

  const clientRef = useRef<GeminiRealtimeClient | null>(null);
  const statusRef = useRef<VoiceStatus>('idle');
  const pendingRef = useRef<PendingTransaction | null>(null);
  const pendingShownAt = useRef(0);
  const lastUser = useRef({ text: '', at: 0 });
  const manualStop = useRef(true);
  const attempts = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRef = useRef<(retry?: boolean) => Promise<void>>(async () => {});
  const handledCalls = useRef(new Set<string>());

  const setStatusBoth = (s: VoiceStatus) => { statusRef.current = s; setStatus(s); };
  const setPending = (p: PendingTransaction | null) => { pendingRef.current = p; setPendingState(p); };

  /* ── helpers ───────────────────────────────────────────────── */

  const finish = useCallback((kind: LastResult['kind'], message: string) => {
    setPending(null);
    setLastResult({ kind, message, at: Date.now() });
    setTimeout(() => {
      if (navigationRef.isReady() && navigationRef.getCurrentRoute()?.name === 'TransactionConfirm') {
        navigationRef.goBack();
      }
    }, 700);
  }, []);

  const upsertMessage = useCallback((id: string, role: ChatMessage['role'], fn: (prev: string) => string, done: boolean) => {
    setMessages((prev) => {
      const i = prev.findIndex((m) => m.id === id);
      if (i === -1) return [...prev, { id, role, text: fn(''), done }];
      const copy = prev.slice();
      copy[i] = { ...copy[i], text: fn(copy[i].text === '…' ? '' : copy[i].text), done };
      return copy;
    });
  }, []);

  const sendNote = useCallback((text: string) => {
    clientRef.current?.sendText(text, 'user');
  }, []);

  const applyUi = useCallback((ui: any) => {
    if (!ui) return;
    if (ui.type === 'pending_ready') {
      setPending(ui.pending);
      pendingShownAt.current = Date.now();
      navigateTo('TransactionConfirm');
    } else if (ui.type === 'transaction_confirmed') {
      finish('confirmed', ui.message);
    } else if (ui.type === 'pending_cancelled') {
      finish('cancelled', ui.message);
    }
  }, [finish]);

  const hasAffirmativeAnswer = useCallback(async () => {
    for (let i = 0; i < 20; i++) {
      const u = lastUser.current;
      if (u.at > pendingShownAt.current) return isAffirmative(u.text);
      await sleep(150);
    }
    return false;
  }, []);

  /* ── tool execution ─────────────────────────────────────────── */

  const runTool = useCallback(async (callId: string, name: string, args: any) => {
    if (handledCalls.current.has(callId)) return;
    handledCalls.current.add(callId);

    // Safety gate: cannot save bill until Amma confirms verbally
    if (name === 'confirm_credit_transaction' && !(await hasAffirmativeAnswer())) {
      const result = { ok: false, error: 'Amma has not clearly said yes yet. Ask her again. She can also press the green button on screen.' };
      clientRef.current?.sendFunctionResponse(callId, name, result);
      return;
    }
    if (
      (name === 'confirm_credit_transaction' || name === 'cancel_pending_transaction') &&
      pendingRef.current && args.pending_id !== pendingRef.current.id
    ) {
      const result = { ok: false, error: 'That is not the current pending bill. Use the pending_id from the latest preview.' };
      clientRef.current?.sendFunctionResponse(callId, name, result);
      return;
    }

    try {
      const res = await api.post<{ output: any; ui?: any }>(`/ai/tools/${name}`, args);
      applyUi(res.ui);
      clientRef.current?.sendFunctionResponse(callId, name, res.output);
    } catch (e: any) {
      const result = { ok: false, error: e?.message ?? 'Could not reach the server. Nothing was saved.' };
      clientRef.current?.sendFunctionResponse(callId, name, result);
    }
  }, [applyUi, hasAffirmativeAnswer]);

  /* ── connection lifecycle ───────────────────────────────────── */

  const teardown = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    clientRef.current?.close();
    clientRef.current = null;
    try { InCallManager.stop(); } catch {}
    safeDeactivateKeepAwake('voice');
  }, []);

  const scheduleReconnect = useCallback(() => {
    if (manualStop.current || statusRef.current === 'reconnecting') return;
    setStatusBoth('connection_lost');
    clientRef.current?.close();
    clientRef.current = null;
    if (attempts.current >= 3) {
      setStatusBoth('error');
      setAgentState('idle');
      setError('The connection was lost. Tap the microphone to try again.');
      teardown();
      return;
    }
    attempts.current += 1;
    setStatusBoth('reconnecting');
    setAgentState('idle');
    retryTimer.current = setTimeout(() => { startRef.current(true); }, Math.min(1500 * (2 ** (attempts.current - 1)), 10000));
  }, [teardown]);

  const start = useCallback(async (isRetry = false) => {
    if (!isRetry && ['checking_backend', 'authenticating', 'connecting_gemini', 'connected', 'listening', 'processing', 'speaking', 'reconnecting'].includes(statusRef.current)) return;
    manualStop.current = false;
    if (!isRetry) { setMessages([]); attempts.current = 0; handledCalls.current.clear(); }
    setError(null);
    setStatusBoth(isRetry ? 'reconnecting' : 'checking_backend');

    try {
      const health = await api.health();
      if (!health.ready) throw new Error(health.error ?? 'MongoDB is unavailable. Check the backend connection status.');
      setStatusBoth('authenticating');
      // Request Android mic permission
      if (Platform.OS === 'android') {
        const g = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
          title: 'Microphone',
          message: 'Allow the microphone so the assistant can hear you.',
          buttonPositive: 'Allow',
        });
        if (g !== PermissionsAndroid.RESULTS.GRANTED) {
          throw new Error('Please allow the microphone so I can hear you.');
        }
      }

      setStatusBoth('connecting_gemini');
      const session = await api.post<{ model: string }>('/ai/gemini-session');
      const jwtToken = getToken();
      if (!jwtToken) throw new Error('Your sign-in expired. Log in again to connect Gemini.');

      clientRef.current?.close();
      const client = new GeminiRealtimeClient(
        {
          onInputTranscript: (text, final) => {
            const id = `u-${Date.now()}`;
            if (final) {
              lastUser.current = { text, at: Date.now() };
              upsertMessage(id, 'user', () => text, true);
            }
          },
          onOutputTranscript: (text, final) => {
            const id = `a-${Date.now()}`;
            upsertMessage(id, 'assistant', () => text, final);
          },
          onFunctionCall: (callId, name, args) => {
            runTool(callId, name, args);
          },
          onConnection: (state: GeminiConnState) => {
            if (manualStop.current) return;
            if (state === 'failed' || state === 'closed') scheduleReconnect();
          },
          onTurnStart: () => setAgentState('speaking'),
          onTurnEnd: () => setAgentState('listening'),
          onInterrupted: () => setAgentState('userSpeaking'),
        },
        session.model,
      );

      clientRef.current = client;
      const proxyUrl = new URL('/api/ai/live', getBaseUrl());
      proxyUrl.protocol = proxyUrl.protocol === 'https:' ? 'wss:' : 'ws:';
      await client.connect(proxyUrl.toString(), jwtToken);

      client.setMuted(false);
      setMuted(false);
      setStatusBoth('connected');
      setAgentState('listening');

      try { InCallManager.start({ media: 'audio' }); InCallManager.setForceSpeakerphoneOn(true); } catch {}
      activateKeepAwakeAsync('voice');

      // Greet Amma
      const p = pendingRef.current;
      if (p) {
        client.sendText(
          `A bill is waiting for Amma's answer. pending_id=${p.id}, customer=${p.customerName}${p.isNewCustomer ? ' (new customer)' : ''}, total=${plainRupees(p.totalAmount)} rupees. Briefly tell her the total and ask if you should save it.`,
        );
      } else {
        client.sendText('Greet Amma with one short warm sentence, like "Namaste Amma! How can I help you?", and wait.');
      }
    } catch (e: any) {
      clientRef.current?.close();
      clientRef.current = null;
      if (isRetry && attempts.current < 3 && !manualStop.current) {
        statusRef.current = 'connected';
        scheduleReconnect();
        return;
      }
      setStatusBoth('error');
      setAgentState('idle');
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'Could not start the assistant.');
      teardown();
    }
  }, [runTool, scheduleReconnect, teardown, upsertMessage]);
  startRef.current = start;

  const stop = useCallback(() => {
    manualStop.current = true;
    teardown();
    setStatusBoth('ended');
    setAgentState('idle');
    setMuted(false);
  }, [teardown]);

  const toggleMute = useCallback(() => {
    setMuted((m) => { clientRef.current?.setMuted(!m); return !m; });
  }, []);

  const stopSpeaking = useCallback(() => {
    clientRef.current?.stopSpeaking();
    setAgentState('listening');
  }, []);

  /* ── green / red buttons ────────────────────────────────────── */

  const confirmPending = useCallback(async () => {
    const p = pendingRef.current;
    if (!p) return;
    try {
      const r = await api.post<{ customer: { name: string }; transaction: { totalAmount: number } }>(
        '/transactions/confirm',
        { pendingId: p.id },
      );
      const amount = plainRupees(r.transaction.totalAmount);
      finish('confirmed', `${amount} rupees added to ${r.customer.name}'s account`);
      sendNote(`Amma pressed the green Confirm button and the bill was saved. Say in her language: "Amma, ${amount} rupees has been added to ${r.customer.name}'s account."`);
    } catch (e) {
      if (e instanceof ApiError && [404, 409, 410].includes(e.status)) setPending(null);
      throw e;
    }
  }, [finish, sendNote]);

  const cancelPending = useCallback(async () => {
    const p = pendingRef.current;
    if (!p) return;
    try {
      await api.post('/transactions/cancel', { pendingId: p.id });
    } catch (e) {
      if (!(e instanceof ApiError && [404, 409].includes(e.status))) throw e;
    }
    finish('cancelled', 'Transaction cancelled');
    sendNote('Amma pressed the red Cancel button. Nothing was saved. Say in her language: "Okay Amma, I cancelled the transaction."');
  }, [finish, sendNote]);

  useEffect(() => {
    if (!user) { stop(); setPending(null); setMessages([]); }
  }, [user, stop]);
  useEffect(() => () => { manualStop.current = true; teardown(); }, [teardown]);

  const value = useMemo<VoiceValue>(
    () => ({ status, agentState, messages, muted, pending, error, lastResult, start: () => start(false), stop, toggleMute, stopSpeaking, confirmPending, cancelPending }),
    [status, agentState, messages, muted, pending, error, lastResult, start, stop, toggleMute, stopSpeaking, confirmPending, cancelPending],
  );
  return <GeminiVoiceContext.Provider value={value}>{children}</GeminiVoiceContext.Provider>;
}
