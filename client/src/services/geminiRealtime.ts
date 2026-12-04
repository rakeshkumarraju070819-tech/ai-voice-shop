/**
 * Gemini Live API — WebSocket client for React Native / Expo.
 *
 * Connects to the authenticated backend WebSocket proxy. The Gemini API key
 * stays on the server; only the app's JWT is sent to our backend.
 *
 * Audio flow:
 *   Mic → raw PCM 16kHz 16-bit mono → Base64 → WebSocket → Gemini
 *   Gemini → Base64 PCM 24kHz 16-bit mono → decode → expo-av Sound → speaker
 *
 * Function calls come back as JSON events; we forward them to our backend
 * via POST /api/ai/tools/:name exactly like the OpenAI integration does.
 *
 * NOTE: Audio capture requires expo-av Recording (file-based chunks) since
 * react-native-webrtc is OpenAI WebRTC-only. This works but playback may
 * have slight gaps between chunks. Seamless streaming needs react-native-audio-api.
 */

import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import { Platform } from 'react-native';

export type GeminiConnState = 'connected' | 'disconnected' | 'failed' | 'closed';

export interface GeminiHandlers {
  onInputTranscript: (text: string, final: boolean) => void;
  onOutputTranscript: (text: string, final: boolean) => void;
  onFunctionCall: (callId: string, name: string, args: any) => void;
  onConnection: (state: GeminiConnState) => void;
  onTurnStart: () => void;    // model started speaking
  onTurnEnd: () => void;      // model finished its turn
  onInterrupted: () => void;  // user interrupted model speech
}

/** Chunk size for audio recording: 100ms of 16kHz 16-bit mono = 3200 bytes */
const RECORD_INTERVAL_MS = 250;

export class GeminiRealtimeClient {
  private ws: WebSocket | null = null;
  private recording: Audio.Recording | null = null;
  private sound: Audio.Sound | null = null;
  private audioQueue: string[] = [];   // Base64 PCM chunks queued for playback
  private playingAudio = false;
  private closed = false;
  private muted = false;
  private recordTimer: ReturnType<typeof setInterval> | null = null;
  private functionCallBuffer: Map<string, { name: string; argsText: string }> = new Map();

  constructor(private handlers: GeminiHandlers, private model: string) {}

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  async connect(proxyWsUrl: string, token: string): Promise<void> {
    this.closed = false;
    this.ws = new WebSocket(proxyWsUrl, [`Bearer.${token}`]);

    return new Promise((resolve, reject) => {
      let setupComplete = false;
      const timeout = setTimeout(() => {
        reject(new Error('Gemini did not complete session setup within 15 seconds.'));
        this.close();
      }, 15000);

      this.ws!.onopen = () => {
        // The backend proxy supplies the full setup; this client setup is ignored.
        this.send({
          setup: {
            model: this.model,
          },
        });
      };

      this.ws!.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg?.error) {
            clearTimeout(timeout);
            reject(new Error(msg.error.message ?? 'Gemini rejected the Live API session.'));
            return;
          }
          if (msg?.setupComplete !== undefined) {
            setupComplete = true;
            clearTimeout(timeout);
          }
          this.handleMessage(msg, resolve);
        } catch (e) {
          console.warn('[gemini] parse error', e);
        }
      };

      this.ws!.onerror = (e) => {
        clearTimeout(timeout);
        if (!setupComplete) reject(new Error('Could not reach the Gemini Live session through the backend.'));
        this.handlers.onConnection('failed');
      };

      this.ws!.onclose = () => {
        clearTimeout(timeout);
        if (!setupComplete) reject(new Error('Gemini closed the session before setup completed.'));
        if (!this.closed) this.handlers.onConnection('closed');
        this.stopRecording();
      };
    });
  }

  private handleMessage(msg: any, resolveSetup?: (v?: any) => void) {
    // Setup complete — the first message after setup is the setupComplete signal
    if (msg.setupComplete !== undefined) {
      this.handlers.onConnection('connected');
      resolveSetup?.();
      this.startRecording();
      return;
    }

    const sc = msg.serverContent;
    if (sc) {
      // Audio output — queue PCM chunks for playback
      if (sc.modelTurn?.parts) {
        for (const part of sc.modelTurn.parts) {
          if (part.inlineData?.mimeType?.startsWith('audio/') && part.inlineData.data) {
            this.audioQueue.push(part.inlineData.data);
            this.drainAudioQueue();
          }
        }
      }
      // Input transcription (what user said)
      if (sc.inputTranscription?.text) {
        this.handlers.onInputTranscript(sc.inputTranscription.text, true);
      }
      if (sc.interimInputTranscription?.text) {
        this.handlers.onInputTranscript(sc.interimInputTranscription.text, false);
      }
      // Output transcription (what Gemini said)
      if (sc.outputTranscription?.text) {
        this.handlers.onOutputTranscript(sc.outputTranscription.text, true);
      }
      // Turn signals
      if (sc.generationComplete) {
        this.handlers.onTurnEnd();
      }
      if (sc.interrupted) {
        this.audioQueue = [];
        this.handlers.onInterrupted();
      }
    }

    // Function calls
    const tc = msg.toolCall;
    if (tc?.functionCalls) {
      for (const fc of tc.functionCalls) {
        const args = typeof fc.args === 'string' ? JSON.parse(fc.args) : (fc.args ?? {});
        this.handlers.onFunctionCall(fc.id, fc.name, args);
      }
    }
  }

  /** Send a function call result back to Gemini */
  sendFunctionResponse(callId: string, name: string, response: unknown) {
    if (!this.isOpen) return;
    this.send({
      toolResponse: {
        functionResponses: [
          {
            id: callId,
            name,
            response: { output: response },
          },
        ],
      },
    });
  }

  /** Send a system message / text turn to inject context */
  sendText(text: string, role: 'user' | 'model' = 'user') {
    if (!this.isOpen) return;
    this.send({
      clientContent: {
        turns: [{ role, parts: [{ text }] }],
        turnComplete: true,
      },
    });
  }

  /** Ask Gemini to generate a response now */
  triggerResponse() {
    // With server VAD active, Gemini triggers automatically.
    // Call this after injecting context via sendText.
  }

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  stopSpeaking() {
    this.audioQueue = [];
    if (this.sound) {
      this.sound.stopAsync().catch(() => {});
      this.sound.unloadAsync().catch(() => {});
      this.sound = null;
    }
    this.playingAudio = false;
  }

  close() {
    this.closed = true;
    this.stopRecording();
    this.stopSpeaking();
    this.ws?.close();
    this.ws = null;
  }

  private send(payload: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  /* ── Audio recording ──────────────────────────────────────── */

  private async startRecording() {
    if (Platform.OS === 'web') return; // Web uses different audio API

    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
      });

      // We use a polling approach: start a recording, read it every 250ms, restart.
      // This avoids needing a native streaming audio module.
      this.scheduleRecordChunk();
    } catch (e) {
      console.error('[gemini] startRecording error', e);
    }
  }

  private scheduleRecordChunk() {
    if (this.closed || !this.isOpen) return;

    this.recordTimer = setInterval(async () => {
      if (this.closed || !this.isOpen) {
        this.stopRecording();
        return;
      }
      if (this.muted) return;

      try {
        await this.captureAndSendChunk();
      } catch (e) {
        // Ignore individual chunk errors
      }
    }, RECORD_INTERVAL_MS);
  }

  private async captureAndSendChunk() {
    // Start a fresh short recording
    const { recording } = await Audio.Recording.createAsync(
      {
        android: {
          extension: '.wav',
          outputFormat: Audio.AndroidOutputFormat.DEFAULT,
          audioEncoder: Audio.AndroidAudioEncoder.DEFAULT,
          sampleRate: 16000,
          numberOfChannels: 1,
          bitRate: 256000,
        },
        ios: {
          extension: '.wav',
          outputFormat: Audio.IOSOutputFormat.LINEARPCM,
          audioQuality: Audio.IOSAudioQuality.MAX,
          sampleRate: 16000,
          numberOfChannels: 1,
          bitRate: 256000,
          linearPCMBitDepth: 16,
          linearPCMIsBigEndian: false,
          linearPCMIsFloat: false,
        },
        web: {},
      },
      undefined,
      RECORD_INTERVAL_MS,
    );

    // Wait one interval then stop and read
    await new Promise((r) => setTimeout(r, RECORD_INTERVAL_MS));

    await recording.stopAndUnloadAsync();
    const uri = recording.getURI();
    if (!uri || this.muted) return;

    // Read file as Base64
    const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
    FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});

    if (!base64 || !this.isOpen) return;

    const wav = this.base64ToBytes(base64);
    const pcm = wav.length >= 44 ? wav.slice(44) : wav;
    this.send({
      realtimeInput: {
        audio: {
          data: this.bytesToBase64(pcm),
          mimeType: 'audio/pcm;rate=16000',
        },
      },
    });
  }

  private stopRecording() {
    if (this.recordTimer) {
      clearInterval(this.recordTimer);
      this.recordTimer = null;
    }
    if (this.recording) {
      this.recording.stopAndUnloadAsync().catch(() => {});
      this.recording = null;
    }
  }

  /* ── Audio playback ───────────────────────────────────────── */

  private async drainAudioQueue() {
    if (this.playingAudio || this.audioQueue.length === 0) return;
    this.playingAudio = true;
    this.handlers.onTurnStart();

    while (this.audioQueue.length > 0 && !this.closed) {
      const chunk = this.audioQueue.shift()!;
      try {
        await this.playPcmChunk(chunk);
      } catch (e) {
        // Skip unplayable chunks
      }
    }

    this.playingAudio = false;
    if (!this.closed) this.handlers.onTurnEnd();
  }

  private async playPcmChunk(base64Pcm: string) {
    // expo-av cannot play raw PCM directly; we'd need a WAV header.
    // For now we decode the Base64 and log — full playback needs expo-audio or react-native-audio-api.
    // TODO: prepend WAV header and use Audio.Sound for playback.
    // This is a known limitation documented at:
    // https://github.com/pathakmukul/Gemini-LIVE-API-Bidirectional-Audio-in-React-Native
    console.log('[gemini] audio chunk received, length=', base64Pcm.length);

    // Attempt playback by writing a WAV file and playing it
    try {
      const pcmBytes = this.base64ToBytes(base64Pcm);
      const wavBytes = this.pcmToWav(pcmBytes, 24000);
      const wavBase64 = this.bytesToBase64(wavBytes);
      const tmpPath = `${FileSystem.cacheDirectory}gemini_chunk_${Date.now()}.wav`;
      await FileSystem.writeAsStringAsync(tmpPath, wavBase64, { encoding: FileSystem.EncodingType.Base64 });

      const { sound } = await Audio.Sound.createAsync(
        { uri: tmpPath },
        { shouldPlay: true, volume: 1.0 },
      );
      this.sound = sound;
      await new Promise<void>((resolve) => {
        sound.setOnPlaybackStatusUpdate((status) => {
          if (!status.isLoaded || status.didJustFinish) {
            sound.unloadAsync().catch(() => {});
            FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
            resolve();
          }
        });
      });
    } catch (e) {
      console.warn('[gemini] playback error', e);
    }
  }

  /** Add a WAV header to raw 16-bit PCM bytes */
  private pcmToWav(pcm: Uint8Array, sampleRate: number): Uint8Array {
    const numChannels = 1;
    const bitsPerSample = 16;
    const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
    const blockAlign = numChannels * (bitsPerSample / 8);
    const dataSize = pcm.length;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);             // PCM
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    const out = new Uint8Array(buffer);
    out.set(pcm, 44);
    return out;
  }

  private base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  private bytesToBase64(bytes: Uint8Array): string {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
}
