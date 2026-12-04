/**
 * VoiceContext — Gemini Live API voice assistant.
 *
 * Replaces the original OpenAI Realtime / WebRTC implementation.
 * All existing screens (VoiceScreen, TransactionConfirmScreen, HomeScreen,
 * SettingsScreen) continue to work because the exported interface is identical.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import { AudioContext as NativeAudioContext } from 'react-native-audio-api';
import { activateKeepAwakeAsync } from 'expo-keep-awake';
import InCallManager from 'react-native-incall-manager';
import { api, ApiError, getBaseUrl, getToken } from '../services/api';
import { plainRupees } from '../services/format';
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

const VoiceContext = createContext<VoiceValue>(null as unknown as VoiceValue);
export const useVoice = () => useContext(VoiceContext);

/* ── telugu/english affirmative detection ─────────────────── */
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

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes: Uint8Array): string {
  let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

/* ── Gemini WebSocket session ──────────────────────────────── */
// The client connects to our backend proxy at ws://server/api/ai/live
// The JWT token is passed in the WebSocket subprotocol so it does not enter URL logs.
// The proxy forwards all frames to Gemini using the server-side API key.

type ConnEvent = 'failed' | 'closed';

interface SessionCallbacks {
  onConnEvent: (e: ConnEvent, code?: number) => void;
  onSetupComplete: () => void;
  onInputTranscript: (text: string, final: boolean) => void;
  onOutputTranscript: (text: string, final: boolean) => void;
  onTurnStart: () => void;
  onAudioChunk: (b64Pcm: string) => void;
  onTurnEnd: () => void;
  onInterrupted: () => void;
  onFunctionCall: (id: string, name: string, args: any) => void;
}

class GeminiSession {
  private ws: WebSocket | null = null;
  private _closed = false;
  private assistantTurnActive = false;
  muted = false;

  constructor(private cb: SessionCallbacks) {}

  connect(proxyWsUrl: string, token: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this._closed = false;
      // Send the JWT as a WebSocket subprotocol so it does not enter URL logs.
      const ws = new WebSocket(proxyWsUrl, [`Bearer.${token}`]);
      this.ws = ws;
      ws.binaryType = 'arraybuffer';
      let settled = false;
      let setupAcknowledged = false;
      let setupTimedOut = false;
      let timer: ReturnType<typeof setTimeout>;
      const rejectSetup = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      };

      ws.onopen = () => {
        console.info('[gemini] backend WebSocket opened; waiting for Gemini setup acknowledgement', {
          readyState: ws.readyState,
        });
        // The server proxy sends the full setup config to Gemini on its own open.
        // We do NOT send a setup message here — the server handles it server-side
        // so the system instructions, API key, and tools never reach the browser.
        // Nothing to send — just wait for setupComplete from Gemini via the proxy.
      };

      ws.onmessage = async (ev: MessageEvent) => {
        let text: string;
        try {
          if (typeof ev.data === 'string') text = ev.data;
          else if (ev.data instanceof ArrayBuffer) text = new TextDecoder().decode(ev.data);
          else if (typeof Blob !== 'undefined' && ev.data instanceof Blob) text = await ev.data.text();
          else throw new Error(`Unsupported WebSocket frame type: ${Object.prototype.toString.call(ev.data)}`);
        } catch (error) {
          console.error('[gemini] unable to decode backend WebSocket frame', {
            dataType: Object.prototype.toString.call(ev.data),
            error: error instanceof Error ? error.message : String(error),
          });
          return;
        }

        let msg: any;
        try {
          msg = JSON.parse(text);
        } catch (error) {
          console.error('[gemini] backend sent invalid JSON frame', {
            dataType: typeof ev.data,
            bytes: text.length,
            error: error instanceof Error ? error.message : String(error),
          });
          return;
        }

        if (msg?.error) {
          console.error('[gemini] backend reported Gemini session error', {
            code: msg.error.code ?? null,
            message: msg.error.message ?? 'No error detail provided',
          });
          rejectSetup(new Error(msg.error.message ?? 'Gemini rejected the Live API session.'));
          return;
        }

        if (Object.prototype.hasOwnProperty.call(msg, 'setupComplete')) {
          settled = true;
          setupAcknowledged = true;
          clearTimeout(timer);
          console.info('[gemini] Gemini setup acknowledgement received', { readyState: ws.readyState });
          this.cb.onSetupComplete();
          resolve();
          return;
        }
        // Handle any early messages before setupComplete
        this.dispatch(msg);
      };

      ws.onerror = (event: Event) => {
        console.error('[gemini] backend WebSocket error', {
          readyState: ws.readyState,
          eventType: event.type,
          setupAcknowledged,
        });
        rejectSetup(new Error('Could not reach the Gemini Live session through the backend. Check the backend diagnostics.'));
        if (!this._closed) this.cb.onConnEvent('failed');
      };
      ws.onclose = (ev: CloseEvent) => {
        clearTimeout(timer);
        if (!settled) {
          const errors: Record<number, string> = {
            4001: 'Your sign-in expired. Log in again to connect Gemini.',
            4002: 'Gemini is not configured on the backend.',
            4003: 'Google rejected GEMINI_API_KEY. Replace it with a valid Gemini API key and check project access.',
            4004: 'Gemini rejected the configured Live API model or session setup.',
            4005: 'Gemini API quota or rate limit reached. Check the Google project quota.',
            1008: 'Gemini rejected the Live API model, API key, or session setup.',
          };
          const reason = ev.reason ? ` Reason: ${ev.reason}` : '';
          const timeoutDetail = setupTimedOut ? ' The client setup acknowledgement timer expired.' : '';
          rejectSetup(new Error(`${errors[ev.code] ?? `Gemini closed the session before setup completed (code ${ev.code}).`}${reason}${timeoutDetail}`));
        }
        console.warn('[gemini] backend WebSocket closed', {
          code: ev.code,
          reason: ev.reason,
          wasClean: ev.wasClean,
          readyState: ws.readyState,
          setupAcknowledged,
          setupTimedOut,
        });
        if (!this._closed) this.cb.onConnEvent('closed', ev.code);
      };
      timer = setTimeout(() => {
        setupTimedOut = true;
        rejectSetup(new Error('Gemini did not complete session setup within 15 seconds. Check backend logs and Gemini configuration.'));
        console.error('[gemini] local setup acknowledgement timeout; closing backend WebSocket', {
          readyState: ws.readyState,
        });
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'Setup acknowledgement timeout');
        }
      }, 15000);
    });
  }

  private dispatch(msg: any) {
    const sc = msg.serverContent;
    if (sc) {
      if (sc.modelTurn?.parts) {
        if (!this.assistantTurnActive) {
          this.assistantTurnActive = true;
          this.cb.onTurnStart();
        }
        for (const p of sc.modelTurn.parts) {
          if (p.inlineData?.mimeType?.startsWith('audio/') && p.inlineData.data)
            this.cb.onAudioChunk(p.inlineData.data);
        }
      }
      if (sc.inputTranscription?.text)       this.cb.onInputTranscript(sc.inputTranscription.text, Boolean(sc.inputTranscription.finished));
      if (sc.interimInputTranscription?.text) this.cb.onInputTranscript(sc.interimInputTranscription.text, false);
      if (sc.outputTranscription?.text)       this.cb.onOutputTranscript(sc.outputTranscription.text, Boolean(sc.outputTranscription.finished));
      if (sc.turnComplete || sc.generationComplete) {
        if (this.assistantTurnActive) {
          this.assistantTurnActive = false;
          this.cb.onTurnEnd();
        } else {
          this.cb.onOutputTranscript('', true);
        }
      }
      if (sc.interrupted) {
        this.assistantTurnActive = false;
        this.cb.onInterrupted();
      }
    }
    if (msg.toolCall?.functionCalls) {
      for (const fc of msg.toolCall.functionCalls) {
        const args = typeof fc.args === 'string' ? JSON.parse(fc.args) : (fc.args ?? {});
        this.cb.onFunctionCall(fc.id ?? `${fc.name}-${Date.now()}`, fc.name, args);
      }
    }
  }

  sendAudio(b64Pcm: string): boolean {
    if (!this.isOpen || this.muted) return false;
    try {
      return this.send({ realtimeInput: { audio: { data: b64Pcm, mimeType: 'audio/pcm;rate=16000' } } });
    } catch (error) {
      console.error('[mic] failed to send PCM audio to Gemini', {
        readyState: this.ws?.readyState ?? null,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  sendText(text: string) {
    if (!this.isOpen) return;
    this.send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } });
  }

  sendToolResponse(id: string, name: string, response: unknown) {
    if (!this.isOpen) return;
    this.send({ toolResponse: { functionResponses: [{ id, name, response: { output: response } }] } });
  }

  close() {
    this._closed = true;
    this.ws?.close(1000, 'voice session ended');
    this.ws = null;
  }

  get isOpen() { return this.ws?.readyState === WebSocket.OPEN; }

  private send(payload: unknown): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }
}

/* ── Microphone capture ─────────────────────────────────────── */

const INPUT_SAMPLE_RATE = 16000;

interface LiveAudioStream {
  init(options: {
    sampleRate: number;
    channels: 1;
    bitsPerSample: 16;
    audioSource: number;
    bufferSize: number;
    wavFile?: string;
  }): void;
  on(event: 'data', callback: (base64Pcm: string) => void): { remove(): void };
  start(): void;
  stop(): Promise<string>;
}

class MicRecorder {
  muted = false;
  onChunk: ((b64Pcm: string) => boolean) | null = null;

  private nativeStream: LiveAudioStream | null = null;
  private nativeSubscription: { remove(): void } | null = null;
  private webStream: MediaStream | null = null;
  private webContext: AudioContext | null = null;
  private webSource: MediaStreamAudioSourceNode | null = null;
  private webWorklet: AudioWorkletNode | null = null;
  private webProcessor: ScriptProcessorNode | null = null;
  private webMute: GainNode | null = null;
  private stopped = false;
  private starting = false;
  private running = false;
  private sentChunks = 0;
  private sendFailures = 0;
  private sentBytes = 0;
  private resampleTail: number[] = [];
  private resamplePosition = 0;

  async start() {
    if (this.stopped || this.starting || this.running) return;
    this.starting = true;
    if (Platform.OS === 'web') {
      try {
        if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined')
          throw new Error('This browser does not support microphone capture.');
        this.webStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
        if (this.stopped) {
          this.webStream.getTracks().forEach((track) => track.stop());
          this.webStream = null;
          return;
        }
        try {
          this.webContext = new AudioContext({ sampleRate: INPUT_SAMPLE_RATE });
        } catch (error) {
          console.warn('[mic] browser does not support a 16 kHz AudioContext; input will be resampled', error);
          this.webContext = new AudioContext();
        }
        if (this.webContext.state === 'suspended') await this.webContext.resume();
        if (this.stopped) {
          this.stop();
          return;
        }
        const track = this.webStream.getAudioTracks()[0];
        const settings = track?.getSettings();
        console.info('[mic] browser input started', {
          device: track?.label || 'system default',
          contextSampleRate: this.webContext.sampleRate,
          inputSampleRate: settings?.sampleRate ?? null,
          channelCount: settings?.channelCount ?? null,
          echoCancellation: settings?.echoCancellation ?? null,
          noiseSuppression: settings?.noiseSuppression ?? null,
          autoGainControl: settings?.autoGainControl ?? null,
          audioContextState: this.webContext.state,
        });
        const source = this.webContext.createMediaStreamSource(this.webStream);
        this.webSource = source;
        let workletStarted = false;
        if (this.webContext.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
          try {
            const workletSource = `
              class PcmCaptureProcessor extends AudioWorkletProcessor {
                constructor() {
                  super();
                  this.buffer = new Float32Array(2048);
                  this.offset = 0;
                }
                process(inputs, outputs) {
                  const input = inputs[0] && inputs[0][0];
                  const output = outputs[0] && outputs[0][0];
                  if (output) output.fill(0);
                  if (!input) return true;
                  let offset = 0;
                  while (offset < input.length) {
                    const count = Math.min(input.length - offset, this.buffer.length - this.offset);
                    this.buffer.set(input.subarray(offset, offset + count), this.offset);
                    offset += count;
                    this.offset += count;
                    if (this.offset === this.buffer.length) {
                      this.port.postMessage(this.buffer, [this.buffer.buffer]);
                      this.buffer = new Float32Array(2048);
                      this.offset = 0;
                    }
                  }
                  return true;
                }
              }
              registerProcessor('pcm-capture', PcmCaptureProcessor);
            `;
            const moduleUrl = URL.createObjectURL(new Blob([workletSource], { type: 'application/javascript' }));
            try {
              await this.webContext.audioWorklet.addModule(moduleUrl);
            } finally {
              URL.revokeObjectURL(moduleUrl);
            }
            this.webWorklet = new AudioWorkletNode(this.webContext, 'pcm-capture', {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              channelCount: 1,
              outputChannelCount: [1],
            });
            this.webWorklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
              this.processWebSamples(event.data, this.webContext?.sampleRate ?? 0);
            };
            source.connect(this.webWorklet);
            this.webWorklet.connect(this.webContext.destination);
            workletStarted = true;
            console.info('[mic] browser capture uses AudioWorklet', { frameSamples: 2048 });
          } catch (error) {
            if (this.webWorklet) {
              this.webWorklet.port.onmessage = null;
              this.webWorklet.port.close();
              this.webWorklet.disconnect();
              this.webWorklet = null;
            }
            try { source.disconnect(); }
            catch (disconnectError) { console.warn('[mic] worklet source cleanup failed', disconnectError); }
            console.warn('[mic] AudioWorklet setup failed; falling back to ScriptProcessor', error);
          }
        }
        if (!workletStarted) {
          this.webProcessor = this.webContext.createScriptProcessor(2048, 1, 1);
          this.webMute = this.webContext.createGain();
          this.webMute.gain.value = 0;
          this.webProcessor.onaudioprocess = (event: AudioProcessingEvent) => {
            this.processWebSamples(event.inputBuffer.getChannelData(0), event.inputBuffer.sampleRate);
          };
          source.connect(this.webProcessor);
          this.webProcessor.connect(this.webMute);
          this.webMute.connect(this.webContext.destination);
          console.warn('[mic] AudioWorklet unavailable; using ScriptProcessor fallback');
        }
        this.running = true;
      } catch (e) {
        this.stop();
        console.error('[mic] browser start error', e);
        throw e;
      } finally {
        this.starting = false;
      }
      return;
    }
    try {
      const liveAudioModule: { default: LiveAudioStream } = require('react-native-live-audio-stream');
      const stream = liveAudioModule.default;
      this.nativeStream = stream;
      this.nativeSubscription = stream.on('data', (base64Pcm) => {
        if (!this.stopped && !this.muted) this.emitPcm(base64Pcm);
      });
      stream.init({
        sampleRate: INPUT_SAMPLE_RATE,
        channels: 1,
        bitsPerSample: 16,
        audioSource: Platform.OS === 'android' ? 7 : 6,
        bufferSize: 2048,
      });
      stream.start();
      this.running = true;
      console.info('[mic] native PCM input started', {
        sampleRate: INPUT_SAMPLE_RATE,
        channels: 1,
        bitsPerSample: 16,
        audioSource: Platform.OS === 'android' ? 'VOICE_COMMUNICATION' : 'system default',
        chunkBufferSize: 2048,
      });
    } catch (e) {
      this.stop();
      console.error('[mic] start error', e);
      throw e instanceof Error ? e : new Error('Microphone could not be started.');
    } finally {
      this.starting = false;
    }
  }

  private processWebSamples(input: Float32Array, sampleRate: number) {
    if (this.stopped || this.muted || !this.onChunk) return;
    const samples = this.resample(input, sampleRate);
    if (samples.length > 0) this.emitPcm(this.encodePcm16(samples));
  }

  private resample(input: Float32Array, sourceRate: number): Float32Array {
    if (sourceRate === INPUT_SAMPLE_RATE && this.resampleTail.length === 0) return input;
    if (!Number.isFinite(sourceRate) || sourceRate <= 0) {
      console.error('[mic] invalid browser input sample rate', { sourceRate });
      return new Float32Array(0);
    }

    const combined = new Float32Array(this.resampleTail.length + input.length);
    combined.set(this.resampleTail);
    combined.set(input, this.resampleTail.length);
    const step = sourceRate / INPUT_SAMPLE_RATE;
    const output: number[] = [];
    let position = this.resamplePosition;
    while (position + 1 < combined.length) {
      const left = Math.floor(position);
      const fraction = position - left;
      output.push(combined[left] + (combined[left + 1] - combined[left]) * fraction);
      position += step;
    }

    const consumed = Math.min(Math.floor(position), combined.length - 1);
    this.resampleTail = Array.from(combined.subarray(consumed));
    this.resamplePosition = position - consumed;
    return Float32Array.from(output);
  }

  private encodePcm16(samples: Float32Array): string {
    const bytes = new Uint8Array(samples.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples.length; i++) {
      const sample = Math.max(-1, Math.min(1, samples[i]));
      const pcm = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      view.setInt16(i * 2, pcm, true);
    }
    return bytesToB64(bytes);
  }

  private emitPcm(base64Pcm: string) {
    const pcm = b64ToBytes(base64Pcm);
    if (pcm.length === 0 || pcm.length % 2 !== 0) {
      console.warn('[mic] invalid PCM chunk; not transmitted', { bytes: pcm.length });
      return;
    }
    const sent = this.onChunk?.(base64Pcm) ?? false;
    this.sentChunks++;
    this.sentBytes += pcm.length;
    if (!sent) {
      this.sendFailures++;
      console.warn('[mic] PCM chunk was not accepted by the Gemini WebSocket', {
        chunksNotSent: this.sendFailures,
        chunkBytes: pcm.length,
      });
    }
    if (this.sentChunks === 1 || this.sentChunks % 25 === 0) {
      console.info('[mic] PCM transmission diagnostics', {
        chunks: this.sentChunks,
        chunkBytes: pcm.length,
        averageChunkBytes: Math.round(this.sentBytes / this.sentChunks),
        sampleRate: INPUT_SAMPLE_RATE,
        sendFailures: this.sendFailures,
      });
    }
  }

  stop() {
    this.stopped = true;
    this.running = false;
    if (this.nativeStream) {
      this.nativeSubscription?.remove();
      this.nativeSubscription = null;
      try { void Promise.resolve(this.nativeStream.stop()).catch((error) => console.warn('[mic] native stream stop failed', error)); }
      catch (error) { console.warn('[mic] native stream stop failed', error); }
      this.nativeStream = null;
    }
    if (this.webProcessor) {
      this.webProcessor.disconnect();
      this.webProcessor.onaudioprocess = null;
      this.webProcessor = null;
    }
    if (this.webWorklet) {
      this.webWorklet.port.onmessage = null;
      this.webWorklet.port.close();
      this.webWorklet.disconnect();
      this.webWorklet = null;
    }
    this.webSource?.disconnect();
    this.webSource = null;
    this.webMute?.disconnect();
    this.webMute = null;
    if (this.webContext) {
      void this.webContext.close().catch((error) => console.warn('[mic] browser AudioContext close failed', error));
      this.webContext = null;
    }
    if (this.webStream) {
      this.webStream.getTracks().forEach((track) => track.stop());
      this.webStream = null;
    }
    this.resampleTail = [];
    this.resamplePosition = 0;
  }
}

/* ── PCM audio playback queue ──────────────────────────────── */

interface ScheduledSource {
  stop(): void;
  disconnect(): void;
  cancelTimer?: () => void;
}

class AudioQueue {
  private destroyed = false;
  private webContext: AudioContext | null = null;
  private nativeContext: NativeAudioContext | null = null;
  private activeSources = new Set<ScheduledSource>();
  private nextPlayTime = 0;
  private targetBufferMs = 100;
  private receivedChunks = 0;
  private playedChunks = 0;
  private underruns = 0;
  private turnUnderrunsAtStart = 0;
  private stableTurns = 0;
  private turnEnded = false;
  private turnFinalized = false;
  private suppressCurrentTurn = false;
  private suppressedChunks = 0;
  private playbackStartedLogged = false;
  onAllDone: (() => void) | null = null;
  onError: ((error: Error) => void) | null = null;

  async prime() {
    if (Platform.OS === 'web') {
      if (typeof AudioContext === 'undefined') throw new Error('Browser audio playback is unavailable.');
      this.webContext = new AudioContext();
      if (this.webContext.state === 'suspended') await this.webContext.resume();
      console.info('[audio] browser playback context ready', {
        sampleRate: this.webContext.sampleRate,
        state: this.webContext.state,
      });
    } else {
      this.nativeContext = new NativeAudioContext();
      console.info('[audio] native playback context ready', {
        sampleRate: this.nativeContext.sampleRate,
        state: this.nativeContext.state,
      });
    }
  }

  push(base64Pcm: string) {
    if (this.destroyed) return;
    if (this.suppressCurrentTurn) {
      this.suppressedChunks++;
      if (this.suppressedChunks === 1) console.info('[audio] suppressing remaining audio for stopped assistant turn');
      return;
    }
    try {
      const pcm = b64ToBytes(base64Pcm);
      if (pcm.length === 0 || pcm.length % 2 !== 0) {
        throw new Error(`Invalid Gemini PCM chunk length: ${pcm.length} bytes.`);
      }
      const samples = new Float32Array(pcm.length / 2);
      const data = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      for (let i = 0; i < samples.length; i++) samples[i] = data.getInt16(i * 2, true) / 32768;
      const duration = samples.length / 24000;
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('Gemini audio chunk has no playable duration.');

      const now = this.currentTime();
      this.turnFinalized = false;
      if (this.nextPlayTime === 0) this.turnUnderrunsAtStart = this.underruns;
      let startAt = Math.max(now, this.nextPlayTime);
      if (this.nextPlayTime === 0) {
        startAt = now + this.targetBufferMs / 1000;
      } else if (this.nextPlayTime < now) {
        const gapMs = Math.round((now - this.nextPlayTime) * 1000);
        this.underruns++;
        this.targetBufferMs = Math.min(300, this.targetBufferMs + Math.max(20, Math.min(60, gapMs)));
        console.warn('[audio] playback buffer underrun', {
          gapMs,
          underruns: this.underruns,
          nextBufferMs: this.targetBufferMs,
        });
        startAt = now + this.targetBufferMs / 1000;
      }
      this.nextPlayTime = startAt + duration;
      this.turnEnded = false;
      this.receivedChunks++;

      if (Platform.OS === 'web') this.scheduleBrowser(samples, startAt, duration);
      else this.scheduleNative(samples, startAt, duration);

      if (this.receivedChunks === 1 || this.receivedChunks % 10 === 0) this.logDiagnostics(pcm.length, duration);
      if (!this.playbackStartedLogged) {
        this.playbackStartedLogged = true;
        console.info('[audio] Gemini scheduled PCM playback', { startDelayMs: Math.round((startAt - now) * 1000) });
      }
    } catch (error) {
      const detail = error instanceof Error ? error : new Error(String(error));
      console.error('[audio] invalid or unplayable Gemini PCM chunk', detail);
      this.onError?.(detail);
    }
  }

  private scheduleBrowser(samples: Float32Array, startAt: number, duration: number) {
    if (!this.webContext) throw new Error('Browser AudioContext was not initialized.');
    const buffer = this.webContext.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(samples, 0);
    const source = this.webContext.createBufferSource();
    source.buffer = buffer;
    source.connect(this.webContext.destination);
    let trackedSource: ScheduledSource;
    const completed = () => this.sourceEnded(trackedSource);
    trackedSource = {
      stop: () => source.stop(0),
      disconnect: () => source.disconnect(),
    };
    this.activeSources.add(trackedSource);
    source.onended = completed;
    try { source.start(startAt); }
    catch (error) {
      this.activeSources.delete(trackedSource);
      source.disconnect();
      throw error;
    }
  }

  private scheduleNative(samples: Float32Array, startAt: number, duration: number) {
    if (!this.nativeContext) throw new Error('Native AudioContext was not initialized.');
    const context = this.nativeContext;
    const buffer = context.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(Array.from(samples), 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    let trackedSource: ScheduledSource;
    const completed = () => this.sourceEnded(trackedSource);
    const timer = setTimeout(completed, Math.max(0, (startAt + duration - context.currentTime) * 1000));
    trackedSource = {
      stop: () => source.stop(0),
      disconnect: () => source.disconnect(context.destination),
      cancelTimer: () => clearTimeout(timer),
    };
    this.activeSources.add(trackedSource);
    try { source.start(startAt); }
    catch (error) {
      this.activeSources.delete(trackedSource);
      clearTimeout(timer);
      source.disconnect(context.destination);
      throw error;
    }
  }

  private sourceEnded(source: ScheduledSource) {
    if (!this.activeSources.delete(source)) return;
    source.cancelTimer?.();
    try { source.disconnect(); }
    catch (error) { console.warn('[audio] source cleanup failed', error); }
    this.playedChunks++;
    if (this.playedChunks === 1 || this.playedChunks % 10 === 0) this.logDiagnostics(0, 0);
    this.completeTurnIfReady();
  }

  private currentTime() {
    if (Platform.OS === 'web') {
      if (!this.webContext) throw new Error('Browser AudioContext was not initialized.');
      return this.webContext.currentTime;
    }
    if (!this.nativeContext) throw new Error('Native AudioContext was not initialized.');
    return this.nativeContext.currentTime;
  }

  private logDiagnostics(chunkBytes: number, duration: number) {
    const currentTime = this.currentTime();
    const sampleRate = Platform.OS === 'web' ? this.webContext?.sampleRate : this.nativeContext?.sampleRate;
    const state = Platform.OS === 'web' ? this.webContext?.state : this.nativeContext?.state;
    console.info('[audio] playback diagnostics', {
      chunksReceived: this.receivedChunks,
      chunksPlayed: this.playedChunks,
      chunkBytes,
      chunkDurationMs: Math.round(duration * 1000),
      queuedChunks: this.activeSources.size,
      queuedAudioMs: Math.max(0, Math.round((this.nextPlayTime - currentTime) * 1000)),
      underruns: this.underruns,
      targetBufferMs: this.targetBufferMs,
      outputSampleRate: sampleRate ?? null,
      audioContextState: state ?? 'unavailable',
    });
  }

  beginTurn() {
    if (this.turnFinalized) {
      this.turnFinalized = false;
      this.turnEnded = false;
      this.suppressCurrentTurn = false;
      this.nextPlayTime = 0;
    }
  }

  finishTurn() {
    if (this.turnFinalized) return;
    this.suppressCurrentTurn = false;
    this.turnEnded = true;
    this.completeTurnIfReady();
  }

  stopCurrentTurn() {
    this.suppressCurrentTurn = true;
    this.clear();
  }

  resumeAfterInterruption() {
    this.suppressCurrentTurn = false;
  }

  private completeTurnIfReady() {
    if (!this.turnEnded || this.activeSources.size > 0 || this.destroyed) return;
    this.turnEnded = false;
    this.turnFinalized = true;
    this.nextPlayTime = 0;
    if (this.underruns === this.turnUnderrunsAtStart) {
      this.stableTurns++;
      if (this.stableTurns >= 5) {
        this.targetBufferMs = Math.max(80, this.targetBufferMs - 10);
        this.stableTurns = 0;
      }
    } else {
      this.stableTurns = 0;
    }
    console.info('[audio] assistant playback ended', {
      chunksReceived: this.receivedChunks,
      chunksPlayed: this.playedChunks,
      chunksSuppressed: this.suppressedChunks,
      underruns: this.underruns,
      targetBufferMs: this.targetBufferMs,
    });
    this.onAllDone?.();
  }

  clear() {
    this.turnEnded = false;
    this.nextPlayTime = 0;
    for (const source of this.activeSources) {
      source.cancelTimer?.();
      try { source.stop(); }
      catch (error) { console.warn('[audio] source stop failed', error); }
      try { source.disconnect(); }
      catch (error) { console.warn('[audio] source disconnect failed', error); }
    }
    this.activeSources.clear();
    console.info('[audio] playback queue cleared', { reason: 'interrupt or session teardown' });
  }

  destroy() {
    this.destroyed = true;
    this.clear();
    if (this.webContext) {
      void this.webContext.close().catch((error) => console.warn('[audio] browser AudioContext close failed', error));
      this.webContext = null;
    }
    if (this.nativeContext) {
      try { this.nativeContext.close(); }
      catch (error) { console.warn('[audio] native AudioContext close failed', error); }
      this.nativeContext = null;
    }
  }
}

/* ══════════════════════════════════════════════════════
   VoiceProvider
══════════════════════════════════════════════════════ */

export function VoiceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();

  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [agentState, setAgentState] = useState<AgentState>('idle');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [muted, setMuted] = useState(false);
  const [pendingState, setPendingState] = useState<PendingTransaction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<LastResult | null>(null);

  const wsRef = useRef<GeminiSession | null>(null);
  const recRef = useRef<MicRecorder | null>(null);
  const aqRef = useRef<AudioQueue | null>(null);
  const statusRef = useRef<VoiceStatus>('idle');
  const pendingRef = useRef<PendingTransaction | null>(null);
  const pendingShownAt = useRef(0);
  const lastUser = useRef({ text: '', at: 0 });
  const manualStop = useRef(true);
  const attempts = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRef = useRef<(r?: boolean) => Promise<void>>(async () => {});
  const handledCalls = useRef(new Set<string>());
  const userTurnRef = useRef<{ id: string; text: string } | null>(null);
  const botTurnRef = useRef<{ id: string; text: string } | null>(null);

  const setStatusBoth = (s: VoiceStatus) => { statusRef.current = s; setStatus(s); };
  const setPending = (p: PendingTransaction | null) => { pendingRef.current = p; setPendingState(p); };

  /* helpers */
  const finish = useCallback((kind: LastResult['kind'], msg: string) => {
    setPending(null);
    setLastResult({ kind, message: msg, at: Date.now() });
    setTimeout(() => {
      if (navigationRef.isReady() && navigationRef.getCurrentRoute()?.name === 'TransactionConfirm')
        navigationRef.goBack();
    }, 700);
  }, []);

  const upsertMessage = useCallback((id: string, role: ChatMessage['role'], fn: (p: string) => string, done: boolean) => {
    setMessages((prev) => {
      const i = prev.findIndex((m) => m.id === id);
      if (i === -1) return [...prev, { id, role, text: fn(''), done }];
      const copy = [...prev];
      copy[i] = { ...copy[i], text: fn(copy[i].text === '…' ? '' : copy[i].text), done };
      return copy;
    });
  }, []);

  const sendNote = useCallback((text: string) => { wsRef.current?.sendText(text); }, []);

  const applyUi = useCallback((ui: any) => {
    if (!ui) return;
    if (ui.type === 'pending_ready') { setPending(ui.pending); pendingShownAt.current = Date.now(); navigateTo('TransactionConfirm'); }
    else if (ui.type === 'transaction_confirmed') finish('confirmed', ui.message);
    else if (ui.type === 'pending_cancelled') finish('cancelled', ui.message);
  }, [finish]);

  const hasAffirmativeAnswer = useCallback(async () => {
    for (let i = 0; i < 20; i++) {
      const u = lastUser.current;
      if (u.at > pendingShownAt.current) return isAffirmative(u.text);
      await sleep(150);
    }
    return false;
  }, []);

  /* tool execution */
  const runTool = useCallback(async (callId: string, name: string, args: any) => {
    if (handledCalls.current.has(callId)) return;
    handledCalls.current.add(callId);

    if ((name === 'confirm_credit_transaction' || name === 'confirm_payment_transaction') && !(await hasAffirmativeAnswer())) {
      wsRef.current?.sendToolResponse(callId, name, { ok: false, error: 'Amma has not clearly said yes. Ask her again. She can also press the green button.' });
      return;
    }
    if ((name === 'confirm_credit_transaction' || name === 'confirm_payment_transaction' || name === 'cancel_pending_transaction') &&
        pendingRef.current && args.pending_id !== pendingRef.current.id) {
      wsRef.current?.sendToolResponse(callId, name, { ok: false, error: 'Use the pending_id from the latest preview.' });
      return;
    }
    try {
      const res = await api.post<{ output: any; ui?: any }>(`/ai/tools/${name}`, args);
      applyUi(res.ui);
      wsRef.current?.sendToolResponse(callId, name, res.output);
    } catch (e: any) {
      wsRef.current?.sendToolResponse(callId, name, { ok: false, error: e?.message ?? 'Server error. Nothing was saved.' });
    }
  }, [applyUi, hasAffirmativeAnswer]);

  /* connection lifecycle */
  const teardown = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    wsRef.current?.close(); wsRef.current = null;
    recRef.current?.stop(); recRef.current = null;
    aqRef.current?.destroy(); aqRef.current = null;
    try { InCallManager.stop(); } catch {}
    safeDeactivateKeepAwake('voice');
  }, []);

  const scheduleReconnect = useCallback(() => {
    if (manualStop.current || statusRef.current === 'reconnecting') return;
    setStatusBoth('connection_lost');
    wsRef.current?.close(); wsRef.current = null;
    recRef.current?.stop(); recRef.current = null;
    if (attempts.current >= 3) {
      setStatusBoth('error'); setAgentState('idle');
      setError('The connection was lost. Tap the microphone to try again.');
      teardown(); return;
    }
    attempts.current += 1;
    setStatusBoth('reconnecting'); setAgentState('idle');
    retryTimer.current = setTimeout(() => startRef.current(true), Math.min(1500 * (2 ** (attempts.current - 1)), 10000));
  }, [teardown]);

  const start = useCallback(async (isRetry = false) => {
    if (!isRetry && [
      'checking_backend', 'authenticating', 'connecting_gemini', 'connected',
      'listening', 'processing', 'speaking', 'reconnecting',
    ].includes(statusRef.current)) return;
    manualStop.current = false;
    if (!isRetry) {
      setMessages([]);
      attempts.current = 0;
      handledCalls.current.clear();
      userTurnRef.current = null;
      botTurnRef.current = null;
    }
    setError(null);
    setStatusBoth(isRetry ? 'reconnecting' : 'checking_backend');

    const aq = new AudioQueue();
    aq.onError = (playbackError) => setError(`Assistant audio playback failed: ${playbackError.message}`);
    aq.onAllDone = () => {
      if (['speaking', 'connected', 'listening', 'processing'].includes(statusRef.current)) {
        setStatusBoth('listening');
        setAgentState('listening');
      }
    };
    aqRef.current?.destroy();
    aqRef.current = aq;

    try {
      await aq.prime();
      if (manualStop.current) return;
      const health = await api.health();
      if (!health.ready) {
        if (health.server !== 'connected') throw new Error('The backend server is not available.');
        if (health.database !== 'connected') {
          throw new Error(`Backend is reachable, but MongoDB is ${health.database}. ${health.error ?? 'Check the backend database connection.'}`);
        }
        throw new Error(health.error ?? 'Backend initialization is incomplete.');
      }
      if (health.geminiConfigured === false) {
        throw new Error('Backend and MongoDB are ready, but Gemini is not configured. Set GEMINI_API_KEY on the backend.');
      }
      if (manualStop.current) return;
      setStatusBoth('authenticating');
      /* 1. mic permission on android */
      if (Platform.OS === 'android') {
        const g = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
          title: 'Microphone', message: 'Allow the microphone so the assistant can hear you.', buttonPositive: 'Allow',
        });
        if (manualStop.current) return;
        if (g !== PermissionsAndroid.RESULTS.GRANTED)
          throw new Error('Please allow the microphone so I can hear you.');
      }

      /* 2. get the authenticated proxy URL from our backend */
      setStatusBoth('connecting_gemini');
      await api.post<{ model: string }>('/ai/gemini-session');
      if (manualStop.current) return;

      /* 4. build gemini session */
      const ws = new GeminiSession({
        onConnEvent: (e, code) => {
          if (manualStop.current) return;
          // Don't retry on permanent errors (auth failure, policy violation, not configured)
          const permanent = code === 4001 || code === 4002 || code === 4003 || code === 4004 || code === 4005 || code === 1008;
          if (permanent) {
            const msg = code === 4001
              ? 'Your sign-in expired. Log in again to connect Gemini.'
              : code === 4002
              ? 'Gemini is not configured on the backend.'
              : code === 4003
              ? 'Google rejected GEMINI_API_KEY. Replace it with a valid Gemini API key and check project access.'
              : code === 4005
              ? 'Gemini API quota or rate limit reached. Check the Google project quota.'
              : 'Gemini rejected the configured Live API model or session setup.';
            setStatusBoth('error'); setAgentState('idle');
            setError(msg);
            teardown();
          } else {
            scheduleReconnect();
          }
        },
        onSetupComplete: () => {
          attempts.current = 0;
          setStatusBoth('listening'); setAgentState('listening'); setError(null);
          const p = pendingRef.current;
          if (p) {
            if (p.transactionType === 'payment') {
              ws.sendText(`A pending payment is waiting. pending_id=${p.id}, customer=${p.customerName}, previous_debt=${plainRupees(p.previousDebt ?? 0)} rupees, paid=${plainRupees(p.totalAmount)} rupees, remaining=${plainRupees(p.remainingDebt ?? 0)} rupees. Tell her the amounts and ask if you should record this payment.`);
            } else {
              ws.sendText(`A pending bill is waiting. pending_id=${p.id}, customer=${p.customerName}${p.isNewCustomer ? ' (new)' : ''}, total=${plainRupees(p.totalAmount)} rupees. Tell her the total and ask if she wants to save it.`);
            }
          } else {
            ws.sendText('Greet Amma with one warm short sentence and wait for her to speak.');
          }
        },
        onInputTranscript: (text, final) => {
          botTurnRef.current = null;
          if (!userTurnRef.current) userTurnRef.current = { id: `u-${Date.now()}`, text: '' };
          const cur = userTurnRef.current;
          if (text) {
            cur.text = cur.text && text.startsWith(cur.text) ? text : cur.text + text;
          }
          const combined = cur.text;
          lastUser.current = { text: combined, at: Date.now() };
          upsertMessage(cur.id, 'user', () => combined || '…', final);
          if (final) {
            userTurnRef.current = null;
            setStatusBoth('processing');
            setAgentState('thinking');
          } else {
            setAgentState('userSpeaking');
          }
        },
        onOutputTranscript: (text, final) => {
          if (userTurnRef.current) {
            const u = userTurnRef.current;
            upsertMessage(u.id, 'user', () => u.text, true);
            userTurnRef.current = null;
          }
          if (!text && !botTurnRef.current) return;
          if (!botTurnRef.current) botTurnRef.current = { id: `a-${Date.now()}`, text: '' };
          const cur = botTurnRef.current;
          if (text) {
            cur.text = cur.text && text.startsWith(cur.text) ? text : cur.text + text;
          }
          const combined = cur.text;
          upsertMessage(cur.id, 'assistant', () => combined || '…', final);
          if (final) botTurnRef.current = null;
        },
        onTurnStart: () => {
          if (userTurnRef.current) {
            const u = userTurnRef.current;
            upsertMessage(u.id, 'user', () => u.text, true);
            userTurnRef.current = null;
          }
          aq.beginTurn();
        },
        onAudioChunk: (b64Pcm) => { setStatusBoth('speaking'); setAgentState('speaking'); aq.push(b64Pcm); },
        onTurnEnd: () => {
          if (botTurnRef.current) {
            const b = botTurnRef.current;
            upsertMessage(b.id, 'assistant', () => b.text, true);
            botTurnRef.current = null;
          }
          aq.finishTurn();
        },
        onInterrupted: () => {
          if (botTurnRef.current) {
            const b = botTurnRef.current;
            upsertMessage(b.id, 'assistant', () => b.text, true);
            botTurnRef.current = null;
          }
          aq.clear();
          aq.resumeAfterInterruption();
          setStatusBoth('listening');
          setAgentState('userSpeaking');
        },
        onFunctionCall: (id, name, args) => runTool(id, name, args),
      });
      wsRef.current?.close();
      wsRef.current = ws;

      /* 5. connect to our backend proxy (which forwards to Gemini) */
      const jwtToken = getToken();
      if (!jwtToken) throw new Error('Your sign-in expired. Log in again to connect Gemini.');
      const proxyUrl = new URL('/api/ai/live', getBaseUrl());
      proxyUrl.protocol = proxyUrl.protocol === 'https:' ? 'wss:' : 'ws:';
      await ws.connect(proxyUrl.toString(), jwtToken);
      if (manualStop.current) return;

      if (Platform.OS !== 'web') {
        try {
          InCallManager.start({ media: 'audio' });
          void InCallManager.getIsWiredHeadsetPluggedIn()
            .then(({ isWiredHeadsetPluggedIn }) => {
              InCallManager.setForceSpeakerphoneOn(!isWiredHeadsetPluggedIn);
              console.info('[audio] native output route', {
                forcedSpeakerphone: !isWiredHeadsetPluggedIn,
                wiredHeadsetConnected: isWiredHeadsetPluggedIn,
              });
            })
            .catch((error) => {
              InCallManager.setForceSpeakerphoneOn(true);
              console.warn('[audio] could not inspect wired headset route', error);
            });
        } catch (error) {
          console.warn('[audio] native audio routing setup failed', error);
        }
      }

      /* 6. start microphone */
      const rec = new MicRecorder();
      rec.onChunk = (b64Pcm) => ws.sendAudio(b64Pcm);
      recRef.current?.stop();
      recRef.current = rec;
      await rec.start();
      if (manualStop.current) {
        rec.stop();
        return;
      }

      ws.muted = false; setMuted(false);
      activateKeepAwakeAsync('voice');

    } catch (e: any) {
      if (manualStop.current) { teardown(); return; }
      wsRef.current?.close(); wsRef.current = null;
      recRef.current?.stop(); recRef.current = null;
      if (isRetry && attempts.current < 3 && !manualStop.current) { statusRef.current = 'connected'; scheduleReconnect(); return; }
      manualStop.current = true;
      setStatusBoth('error'); setAgentState('idle');
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'Could not start the assistant.');
      teardown();
    }
  }, [runTool, scheduleReconnect, teardown, upsertMessage]);
  startRef.current = start;

  const stop = useCallback(() => {
    manualStop.current = true; teardown();
    setStatusBoth('ended'); setAgentState('idle'); setMuted(false);
  }, [teardown]);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      if (wsRef.current) wsRef.current.muted = next;
      if (recRef.current) recRef.current.muted = next;
      return next;
    });
  }, []);

  const stopSpeaking = useCallback(() => {
    aqRef.current?.stopCurrentTurn();
    setStatusBoth('listening');
    setAgentState('listening');
  }, []);

  /* green / red buttons */
  const confirmPending = useCallback(async () => {
    const p = pendingRef.current; if (!p) return;
    try {
      const r = await api.post<{
        customer: { name: string; totalOutstandingDebt?: number; creditBalance?: number };
        transaction: { totalAmount: number; transactionType?: 'credit' | 'payment' };
      }>('/transactions/confirm', { pendingId: p.id });
      const amount = plainRupees(r.transaction.totalAmount);
      if (r.transaction.transactionType === 'payment' || p.transactionType === 'payment') {
        const rem = plainRupees(r.customer.totalOutstandingDebt ?? 0);
        const excess = r.customer.creditBalance ?? 0;
        const excessNote = excess > 0 ? ` Excess credit is ${plainRupees(excess)} rupees.` : '';
        finish('confirmed', `${amount} rupees payment recorded for ${r.customer.name}`);
        sendNote(`Payment saved. Say: "Amma, ${amount} rupees payment from ${r.customer.name} has been recorded. Remaining balance is ${rem} rupees.${excessNote}"`);
      } else {
        finish('confirmed', `${amount} rupees added to ${r.customer.name}'s account`);
        sendNote(`Bill saved. Say: "Amma, ${amount} rupees has been added to ${r.customer.name}'s account."`);
      }
    } catch (e) {
      if (e instanceof ApiError && [404, 409, 410].includes(e.status)) setPending(null);
      throw e;
    }
  }, [finish, sendNote]);

  const cancelPending = useCallback(async () => {
    const p = pendingRef.current; if (!p) return;
    try {
      const result = await api.post<{ cancelled: boolean }>('/transactions/cancel', { pendingId: p.id });
      if (result.cancelled !== true) throw new Error('The server did not confirm transaction cancellation.');
    } catch (e) {
      if (e instanceof ApiError && [404, 409, 410].includes(e.status)) setPending(null);
      throw e;
    }
    finish('cancelled', 'Transaction cancelled');
    sendNote('Cancelled. Say: "Okay Amma, I cancelled the transaction."');
  }, [finish, sendNote]);

  useEffect(() => { if (!user) { stop(); setPending(null); setMessages([]); } }, [user, stop]);
  useEffect(() => () => { manualStop.current = true; teardown(); }, [teardown]);

  const value = useMemo<VoiceValue>(() => ({
    status, agentState, messages, muted, pending: pendingState, error, lastResult,
    start: () => start(false), stop, toggleMute, stopSpeaking, confirmPending, cancelPending,
  }), [status, agentState, messages, muted, pendingState, error, lastResult, start, stop, toggleMute, stopSpeaking, confirmPending, cancelPending]);

  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>;
}
