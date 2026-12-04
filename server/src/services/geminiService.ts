/**
 * Gemini Live API — server-side WebSocket proxy.
 *
 * The server proxies the WebSocket and injects the full session config.
 * The permanent API key never reaches the client.
 *
 * Key design:
 * 1. Client opens ws://server/api/ai/live with its JWT in a WebSocket subprotocol.
 * 2. Server verifies JWT, then opens the Gemini Live WebSocket with its server-side key.
 * 3. Server sends the full setup as the first upstream message and waits for setupComplete.
 * 4. Subsequent JSON frames are relayed bidirectionally as WebSocket text frames.
 */

import { WebSocket, RawData } from 'ws';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';
import { ASSISTANT_INSTRUCTIONS, TOOL_DEFINITIONS } from './aiService';

const GEMINI_WSS =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export function getGeminiModel(): string {
  const model = env.GEMINI_LIVE_MODEL.trim();
  return model.startsWith('models/') ? model : `models/${model}`;
}

export function getGeminiConfig(): { model: string; wsUrl: string } {
  if (!env.GEMINI_API_KEY) {
    throw new AppError(
      503,
      'The Gemini voice assistant is not configured. Please add GEMINI_API_KEY to the server .env file.',
      'AI_NOT_CONFIGURED',
    );
  }
  return {
    model: getGeminiModel(),
    wsUrl: `${GEMINI_WSS}?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
  };
}

/** Build the full BidiGenerateContentSetup that gets sent to Gemini. */
function buildSetupMessage(): object {
  return {
    setup: {
      model: getGeminiModel(),
      systemInstruction: {
        parts: [{ text: ASSISTANT_INSTRUCTIONS }],
      },
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: 'Leda',
            },
          },
        },
      },
      tools: [
        {
          functionDeclarations: TOOL_DEFINITIONS.map((t: any) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      ],
      inputAudioTranscription: {},  // stream transcript of what user says
      outputAudioTranscription: {}, // stream transcript of what Gemini says
      realtimeInputConfig: {
        automaticActivityDetection: { disabled: false },
      },
    },
  };
}

const WS_CLOSE_CODES: Record<number, string> = {
  1000: 'Normal closure',
  1001: 'Going away',
  1002: 'Protocol error',
  1003: 'Unsupported data',
  1006: 'Abnormal closure (no close frame)',
  1007: 'Invalid payload',
  1008: 'Policy violation — setup message rejected (bad model, config, or API key)',
  1009: 'Message too big',
  1011: 'Internal server error',
  1012: 'Service restart',
  1013: 'Try again later',
  4001: 'Unauthorized — JWT missing or invalid',
  4002: 'Gemini not configured',
  4003: 'Gemini API key rejected',
  4004: 'Gemini Live setup rejected',
  4005: 'Gemini quota or access limit',
};

type GeminiFailure = {
  code: 'GEMINI_AUTH_INVALID' | 'GEMINI_ACCESS_DENIED' | 'GEMINI_MODEL_INVALID' | 'GEMINI_QUOTA' | 'GEMINI_SETUP_ERROR';
  message: string;
  closeCode: 4003 | 4004 | 4005;
};

export function classifyGeminiFailure(status = '', message = '', httpCode?: number): GeminiFailure {
  const normalizedStatus = status.toUpperCase();
  const detail = `${status} ${message}`.toLowerCase();
  if (
    normalizedStatus === 'API_KEY_INVALID' ||
    httpCode === 401 ||
    /api[_ ]key (is )?(not valid|invalid)|invalid api key/.test(detail)
  ) {
    return {
      code: 'GEMINI_AUTH_INVALID',
      message: 'Google rejected GEMINI_API_KEY. Set a valid Gemini API key on the server and verify its project access.',
      closeCode: 4003,
    };
  }
  if (normalizedStatus === 'PERMISSION_DENIED' || httpCode === 403) {
    return {
      code: 'GEMINI_ACCESS_DENIED',
      message: 'Google denied Gemini API access. Check that the Generative Language API is enabled and the server key restrictions allow it.',
      closeCode: 4003,
    };
  }
  if (normalizedStatus === 'RESOURCE_EXHAUSTED' || httpCode === 429) {
    return {
      code: 'GEMINI_QUOTA',
      message: 'Gemini API quota or rate limit reached. Check the Google project quota and billing settings.',
      closeCode: 4005,
    };
  }
  if (normalizedStatus === 'NOT_FOUND' || detail.includes('model')) {
    return {
      code: 'GEMINI_MODEL_INVALID',
      message: 'Gemini rejected the Live API model. Check GEMINI_LIVE_MODEL against the models enabled for this API.',
      closeCode: 4004,
    };
  }
  return {
    code: 'GEMINI_SETUP_ERROR',
    message: 'Gemini rejected the Live API session setup. Check the configured model and session options.',
    closeCode: 4004,
  };
}

type GeminiPayload = {
  setupComplete?: unknown;
  error?: { code?: number | string; status?: string; message?: string };
  serverContent?: {
    modelTurn?: { parts?: Array<{ inlineData?: { mimeType?: string } }> };
  };
  toolCall?: unknown;
};

function parseGeminiPayload(data: string | RawData): GeminiPayload | null {
  let text: string;
  if (typeof data === 'string') text = data;
  else if (Array.isArray(data)) text = Buffer.concat(data).toString('utf8');
  else if (data instanceof ArrayBuffer) text = Buffer.from(data).toString('utf8');
  else text = data.toString();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function getGeminiFailure(payload: GeminiPayload | null, httpCode?: number): GeminiFailure | null {
  if (httpCode && httpCode !== 200) {
    const error = payload?.error;
    const failure = classifyGeminiFailure(error?.status ?? '', error?.message ?? '', httpCode);
    if (error?.message) failure.message = `Gemini HTTP ${httpCode} (${error.status ?? 'upstream error'}): ${redact(error.message)}`;
    return failure;
  }
  const error = payload?.error;
  if (!error) return null;
  const failure = classifyGeminiFailure(error.status, error.message, typeof error.code === 'number' ? error.code : undefined);
  if (error.message) failure.message = `Gemini Live error (${error.status ?? error.code ?? 'unknown'}): ${redact(error.message)}`;
  return failure;
}

function redact(value: string): string {
  let result = value;
  if (env.GEMINI_API_KEY) result = result.split(env.GEMINI_API_KEY).join('[REDACTED]');
  return result.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
}

/**
 * Open a proxied WebSocket connection to Gemini Live.
 * clientWs: the authenticated WebSocket from the client (phone/browser).
 *
 * The proxy sends the session config directly to Gemini; the client waits for its
 * setup acknowledgement before sending any conversation frames.
 */
export function proxyGeminiLive(clientWs: WebSocket): void {
  const { wsUrl } = getGeminiConfig();

  console.info('[gemini-proxy] session creation started', {
    apiKeyPresent: Boolean(env.GEMINI_API_KEY),
    model: getGeminiModel(),
    endpoint: '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
  });
  console.info('[gemini-proxy] initiating Gemini WebSocket request');
  const geminiWs = new WebSocket(wsUrl);

  let setupSent = false; // ensure we only intercept once
  let setupComplete = false;
  let failureReported = false;
  let firstServerFrameLogged = false;
  let firstAssistantAudioLogged = false;
  let firstClientAudioLogged = false;
  const setupTimer = setTimeout(() => {
    if (!setupComplete) {
      reportFailure({
        code: 'GEMINI_SETUP_ERROR',
        message: 'Gemini did not complete Live API session setup within 15 seconds.',
        closeCode: 4004,
      });
    }
  }, 15000);

  const reportFailure = (failure: GeminiFailure) => {
    if (failureReported) return;
    failureReported = true;
    clearTimeout(setupTimer);
    console.error(`[gemini-proxy] Gemini session failed (${failure.code}): ${redact(failure.message)}`);
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({ error: { code: failure.code, message: redact(failure.message) } }), { binary: false }, (err) => {
        if (clientWs.readyState !== WebSocket.OPEN) return;
        if (err) clientWs.terminate();
        else clientWs.close(failure.closeCode, failure.code);
      });
    }
    if (geminiWs.readyState === WebSocket.OPEN) geminiWs.close();
  };

  geminiWs.on('open', () => {
    console.info('[gemini-proxy] Gemini WebSocket opened', { readyState: geminiWs.readyState });
    const setup = JSON.stringify(buildSetupMessage());
    geminiWs.send(setup, (error) => {
      if (error) {
        console.error('[gemini-proxy] failed to send Gemini setup:', redact(error.message));
        reportFailure({
          code: 'GEMINI_SETUP_ERROR',
          message: `Could not send setup to Gemini: ${redact(error.message)}`,
          closeCode: 4004,
        });
        return;
      }
      console.info('[gemini-proxy] Gemini setup message sent', { model: getGeminiModel(), bytes: Buffer.byteLength(setup) });
    });
    setupSent = true;
  });

  geminiWs.on('upgrade', (response) => {
    console.info('[gemini-proxy] Gemini WebSocket HTTP upgrade response', {
      statusCode: response.statusCode,
      statusMessage: response.statusMessage,
    });
  });

  // Gemini → client
  geminiWs.on('message', (data: RawData) => {
    const text = Buffer.isBuffer(data) ? data.toString('utf8') : Array.isArray(data) ? Buffer.concat(data).toString('utf8') : data.toString();
    const payload = parseGeminiPayload(text);
    const failure = getGeminiFailure(payload);
    if (failure) console.error('[gemini-proxy] Gemini error payload:', redact(failure.message));
    if (failure) return reportFailure(failure);
    if (payload?.serverContent && !firstServerFrameLogged) {
      firstServerFrameLogged = true;
      console.info('[gemini-proxy] first Gemini response received', { setupComplete });
    }
    const audioParts = payload?.serverContent?.modelTurn?.parts?.filter((part) => part.inlineData?.mimeType?.startsWith('audio/')).length ?? 0;
    if (audioParts > 0 && !firstAssistantAudioLogged) {
      firstAssistantAudioLogged = true;
      console.info('[gemini-proxy] Gemini audio response received', { audioParts });
    }
    if (payload?.toolCall) {
      console.info('[gemini-proxy] Gemini requested a tool call');
    }
    if (payload && Object.prototype.hasOwnProperty.call(payload, 'setupComplete')) {
      setupComplete = true;
      clearTimeout(setupTimer);
      console.info('[gemini-proxy] Gemini setup acknowledgement received', {
        upstreamReadyState: geminiWs.readyState,
        clientReadyState: clientWs.readyState,
      });
    }
    if (clientWs.readyState === WebSocket.OPEN) {
      // Gemini JSON messages must be forwarded as WebSocket text frames. Sending
      // a Node Buffer without binary:false makes browsers deliver a Blob.
      clientWs.send(text, { binary: false }, (error) => {
        if (error) console.error('[gemini-proxy] failed forwarding Gemini frame:', redact(error.message));
      });
    }
  });

  geminiWs.on('unexpected-response', (_request, response) => {
    let responseBody = '';
    response.on('data', (chunk: Buffer) => {
      if (responseBody.length < 8192) responseBody += chunk.toString('utf8');
    });
    response.on('end', () => {
      const statusCode = response.statusCode ?? 502;
      console.error('[gemini-proxy] Gemini HTTP handshake rejected', {
        statusCode,
        body: redact(responseBody).slice(0, 4000),
      });
      const failure =
        getGeminiFailure(parseGeminiPayload(responseBody), statusCode) ??
        classifyGeminiFailure('', '', statusCode);
      reportFailure(failure);
    });
  });

  geminiWs.on('error', (err) => {
    console.error(`[gemini-proxy] Gemini WebSocket error (${err.name || 'Error'}): ${redact(err.message)}`, {
      readyState: geminiWs.readyState,
      setupComplete,
    });
    reportFailure({
      code: 'GEMINI_SETUP_ERROR',
      message: `Gemini WebSocket error: ${redact(err.message)}`,
      closeCode: 4004,
    });
  });

  geminiWs.on('close', (code: number, reason: Buffer) => {
    clearTimeout(setupTimer);
    const desc = WS_CLOSE_CODES[code] ?? 'Unknown';
    const reasonStr = reason?.toString() ?? '';
    console.info(`[gemini-proxy] Gemini WebSocket closed — code ${code} (${desc})`, {
      reason: redact(reasonStr),
      readyState: geminiWs.readyState,
      setupSent,
      setupComplete,
      failureReported,
    });
    if (failureReported) return;
    if (!setupComplete) {
      const failure = classifyGeminiFailure('', reasonStr);
      if (failure.code === 'GEMINI_SETUP_ERROR') {
        failure.message = reasonStr
          ? `Gemini closed before setup acknowledgement (code ${code}): ${redact(reasonStr)}`
          : `Gemini closed before setup acknowledgement (code ${code}, ${desc}).`;
      }
      return reportFailure(failure);
    }
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.close(code === 1000 || code >= 3000 ? code : 1011, 'Gemini upstream connection closed');
    }
  });

  // client → Gemini
  clientWs.on('message', (data: RawData) => {
    let parsed: any;
    try { parsed = JSON.parse(data.toString()); } catch { parsed = null; }
    const isAudio = Boolean(parsed?.realtimeInput?.audio);
    if (!isAudio || !firstClientAudioLogged) {
      if (isAudio) firstClientAudioLogged = true;
      console.info('[gemini-proxy] client frame received', {
        kind: isAudio ? 'audio' : parsed?.clientContent ? 'clientContent' : parsed?.toolResponse ? 'toolResponse' : 'other',
        mimeType: parsed?.realtimeInput?.audio?.mimeType ?? null,
        bytes: Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data.toString()),
        upstreamReadyState: geminiWs.readyState,
      });
    }
    if (geminiWs.readyState !== WebSocket.OPEN) return;

    // Intercept the client's bare setup message and drop it —
    // we already sent the full setup from the server on geminiWs.onopen.
    if (!setupSent) {
      // Gemini not open yet — buffer nothing, just drop
      return;
    }

    if (!parsed) return;

    // Drop any setup messages from the client — config is set server-side only
    if (parsed?.setup !== undefined) {
      console.debug('[gemini-proxy] dropping client setup message (config is server-side)');
      return;
    }

    // Forward all other messages (audio, text, tool responses) as UTF-8 text frames
    const textPayload = typeof data === 'string'
      ? data
      : Buffer.isBuffer(data)
        ? data.toString('utf8')
        : Array.isArray(data)
          ? Buffer.concat(data).toString('utf8')
          : Buffer.from(data).toString('utf8');
    geminiWs.send(textPayload, { binary: false });
  });

  clientWs.on('close', (code: number, reason: Buffer) => {
    console.info(`[gemini-proxy] client WebSocket closed — code ${code}`, {
      reason: redact(reason.toString()),
      readyState: clientWs.readyState,
      upstreamReadyState: geminiWs.readyState,
      setupComplete,
    });
    if (geminiWs.readyState === WebSocket.OPEN) {
      geminiWs.close(1000, 'client disconnected');
    }
  });

  clientWs.on('error', (err) => {
    console.error('[gemini-proxy] client WebSocket error:', redact(err.message), {
      readyState: clientWs.readyState,
      upstreamReadyState: geminiWs.readyState,
      setupComplete,
    });
    if (geminiWs.readyState === WebSocket.OPEN) {
      geminiWs.close();
    }
  });
}
