import { mediaDevices, RTCPeerConnection } from 'react-native-webrtc';

export type RealtimeConnState = 'connected' | 'disconnected' | 'failed' | 'closed';

interface Handlers {
  onEvent: (event: any) => void;
  onConnection: (state: RealtimeConnState) => void;
  onChannelOpen: () => void;
}

/**
 * Thin WebRTC wrapper for the OpenAI Realtime API.
 * - Uses a short-lived client secret minted by OUR backend (never the permanent API key).
 * - Mic audio goes up one track, the assistant's voice comes back as the remote audio track
 *   (played automatically by react-native-webrtc), JSON events travel over the "oai-events" data channel.
 */
export class RealtimeClient {
  private pc: any = null;
  private dc: any = null;
  private stream: any = null;
  private closed = false;

  constructor(private h: Handlers) {}

  get connectionState(): string {
    return this.pc?.connectionState ?? this.pc?.iceConnectionState ?? 'closed';
  }
  get isOpen() {
    return this.dc?.readyState === 'open';
  }

  async connect(clientSecret: string) {
    const pc: any = new (RTCPeerConnection as any)({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    this.pc = pc;

    const report = () => {
      const s: string = pc.connectionState ?? '';
      const ice: string = pc.iceConnectionState ?? '';
      if (s === 'connected' || ice === 'connected' || ice === 'completed') this.h.onConnection('connected');
      else if (s === 'failed' || ice === 'failed') this.h.onConnection('failed');
      else if (s === 'disconnected' || ice === 'disconnected') this.h.onConnection('disconnected');
      else if (s === 'closed' && !this.closed) this.h.onConnection('closed');
    };
    pc.addEventListener('connectionstatechange', report);
    pc.addEventListener('iceconnectionstatechange', report);

    this.stream = await mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } as any,
      video: false,
    });
    this.stream.getAudioTracks().forEach((t: any) => pc.addTrack(t, this.stream));

    const dc = pc.createDataChannel('oai-events');
    this.dc = dc;
    dc.addEventListener('open', () => this.h.onChannelOpen());
    dc.addEventListener('close', () => { if (!this.closed) this.h.onConnection('disconnected'); });
    dc.addEventListener('message', (m: any) => {
      try { this.h.onEvent(JSON.parse(m.data)); } catch { /* ignore malformed frames */ }
    });

    const offer = await pc.createOffer({ offerToReceiveAudio: true });
    await pc.setLocalDescription(offer);

    const res = await fetch('https://api.openai.com/v1/realtime/calls', {
      method: 'POST',
      headers: { Authorization: `Bearer ${clientSecret}`, 'Content-Type': 'application/sdp' },
      body: offer.sdp,
    });
    if (!res.ok) throw new Error(`Voice connection was refused (${res.status})`);
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
  }

  send(event: Record<string, unknown>): boolean {
    if (!this.isOpen) return false;
    this.dc.send(JSON.stringify(event));
    return true;
  }

  setMuted(muted: boolean) {
    this.stream?.getAudioTracks().forEach((t: any) => { t.enabled = !muted; });
  }

  /** Stop the assistant's current speech immediately. */
  stopSpeaking() {
    this.send({ type: 'response.cancel' });
    this.send({ type: 'output_audio_buffer.clear' });
  }

  close() {
    this.closed = true;
    try { this.dc?.close(); } catch {}
    try { this.stream?.getTracks().forEach((t: any) => t.stop()); } catch {}
    try { this.pc?.close(); } catch {}
    this.dc = null; this.pc = null; this.stream = null;
  }
}
