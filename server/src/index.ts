import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import jwt from 'jsonwebtoken';
import mongoose, { isValidObjectId } from 'mongoose';
import { env } from './config/env';
import { createApp } from './app';
import { proxyGeminiLive } from './services/geminiService';
import { startDatabaseInitialization, stopDatabaseInitialization } from './services/databaseService';
import { safeErrorSummary } from './utils/safeError';

async function main() {
  process.on('unhandledRejection', (reason) => {
    console.error('[process] unhandled rejection', safeErrorSummary(reason));
  });
  process.on('uncaughtException', (error) => {
    console.error('[process] uncaught exception', safeErrorSummary(error));
    process.exit(1);
  });

  const app = createApp();
  const server = http.createServer(app);

  /* ── Gemini Live WebSocket proxy ──────────────────────────────────
   * Client connects to ws(s)://server/api/ai/live with a Bearer token in
   * the Sec-WebSocket-Protocol header.
   * We verify the JWT and then proxy to Gemini using the server-side key.
   * ---------------------------------------------------------------- */
  const allowedOrigins = env.CORS_ORIGIN.split(',').map((origin) => origin.trim());
  const wss = new WebSocketServer({
    server,
    path: '/api/ai/live',
    verifyClient: (info, done) => {
      const origin = info.origin;
      const allowed = !origin ||
        (env.NODE_ENV !== 'production' && allowedOrigins.includes('*')) ||
        allowedOrigins.includes(origin);
      done(allowed, allowed ? undefined : 403, allowed ? undefined : 'Origin not allowed');
    },
  });

  wss.on('connection', (clientWs: WebSocket, req) => {
    const protocols = req.headers['sec-websocket-protocol']?.split(',').map((value) => value.trim()) ?? [];
    const token = protocols.find((protocol) => protocol.startsWith('Bearer.'))?.slice('Bearer.'.length) ?? '';

    // Verify JWT
    try {
      const payload = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload;
      if (!payload.sub || !isValidObjectId(payload.sub)) throw new Error('bad subject');
      console.log('[gemini-proxy] authenticated user', String(payload.sub));
    } catch {
      console.warn('[gemini-proxy] rejected unauthenticated WebSocket');
      clientWs.close(4001, 'Unauthorized');
      return;
    }

    if (!env.GEMINI_API_KEY) {
      clientWs.send(JSON.stringify({ error: { message: 'Gemini not configured', code: 'AI_NOT_CONFIGURED' } }));
      clientWs.close(4002, 'Not configured');
      return;
    }

    proxyGeminiLive(clientWs);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(env.PORT, '0.0.0.0', () => {
      server.off('error', reject);
      console.log(`Amma's Store API listening on http://0.0.0.0:${env.PORT}`);
      resolve();
    });
  });

  startDatabaseInitialization();

  const shutdown = (signal: string) => {
    console.log(`[server] ${signal} received; shutting down`);
    stopDatabaseInitialization();
    wss.close();
    server.close(() => {
      void mongoose.disconnect().finally(() => process.exit(0));
    });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((e) => {
  console.error('[server] startup failed', safeErrorSummary(e));
  process.exit(1);
});
