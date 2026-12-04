import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFound } from './middleware/error';
import { globalLimiter } from './middleware/rateLimit';
import routes from './routes';
import mongoose from 'mongoose';
import { safeErrorSummary } from './utils/safeError';
import { asyncHandler } from './utils/asyncHandler';
import { DatabaseStatus, getDatabaseHealth, isDatabaseReady, markDatabaseConnected, markDatabaseFailure, markDatabaseReady } from './config/db';
import { requireAuth } from './middleware/auth';
import { databaseRetryLimiter } from './middleware/rateLimit';
import {
  getInitializationStatus,
  retryDatabaseInitializationNow,
} from './services/databaseService';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  const corsOrigins = env.CORS_ORIGIN === '*'
    ? true
    : env.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json({ limit: '100kb' }));
  app.use(globalLimiter);

  app.get('/', (_req, res) =>
    res.status(200).json({
      success: true,
      message: "Amma's General Store API is running",
      version: '1.0.0',
      docs: '/health',
    }),
  );
  app.get('/favicon.ico', (_req, res) => res.status(204).end());
  app.get('/health', asyncHandler(async (_req, res) => {
    let databaseHealth = getDatabaseHealth();
    let databasePing: 'success' | 'failed' | 'not_attempted' = 'not_attempted';
    if (mongoose.connection.readyState === 1) {
      try {
        if (!mongoose.connection.db) throw new Error('MongoDB connection handle is unavailable.');
        await mongoose.connection.db.admin().ping();
        databasePing = 'success';
        markDatabaseConnected();
        databaseHealth = getDatabaseHealth();
      } catch (healthError) {
        databasePing = 'failed';
        databaseHealth = markDatabaseFailure(healthError);
        markDatabaseReady(false);
        console.error('[health] MongoDB operation failed', safeErrorSummary(healthError));
      }
    }

    const initStatus = getInitializationStatus();
    const ready = databaseHealth.status === 'connected' && databasePing === 'success' && initStatus.ready;
    const error = databaseHealth.message ??
      (initStatus.error ? `MongoDB is connected, but application database initialization failed: ${initStatus.error}` : undefined) ??
      (initStatus.running ? 'MongoDB is connected, and application database initialization is in progress.' : undefined) ??
      (!ready ? 'MongoDB is connected, but application database initialization is incomplete.' : undefined);
    res.status(ready ? 200 : 503).json({
      server: 'connected',
      backend: 'online',
      database: databaseHealth.status,
      mongodb: databaseHealth.status,
      databasePing,
      initialized: initStatus.ready,
      initializationRunning: initStatus.running,
      initializedModels: initStatus.models,
      ready,
      ...(error ? { error } : {}),
      gemini: env.GEMINI_API_KEY ? 'not_checked' : 'not_configured',
      geminiConfigured: Boolean(env.GEMINI_API_KEY),
    });
  }));
  app.post('/api/system/database/retry', requireAuth, databaseRetryLimiter, asyncHandler(async (_req, res) => {
    const result = await retryDatabaseInitializationNow();
    return res.status(result.ready ? 200 : 503).json(result);
  }));
  app.use('/api', (_req, res, next) => {
    if (!isDatabaseReady()) {
      const { status, message } = getDatabaseHealth();
      const initStatus = getInitializationStatus();
      const codeByStatus: Record<DatabaseStatus, string> = {
        connecting: 'DATABASE_CONNECTING',
        connected: 'DATABASE_INITIALIZING',
        disconnected: 'DATABASE_UNAVAILABLE',
        authentication_failed: 'DATABASE_AUTHENTICATION_FAILED',
        dns_failure: 'DATABASE_DNS_FAILURE',
        tls_failure: 'DATABASE_TLS_FAILURE',
        network_unavailable: 'DATABASE_NETWORK_UNAVAILABLE',
        configuration_invalid: 'DATABASE_CONFIGURATION_INVALID',
        configuration_missing: 'DATABASE_CONFIGURATION_MISSING',
      } as const;
      const detailMessage = message ??
        (initStatus.error ? `MongoDB is connected, but application initialization failed: ${initStatus.error}` : undefined) ??
        (initStatus.running ? 'MongoDB is connected, and application initialization is in progress.' : undefined) ??
        'MongoDB is connected, but application initialization is incomplete.';
      return res.status(503).json({
        error: {
          message: detailMessage,
          code: codeByStatus[status],
        },
      });
    }
    next();
  });
  app.use('/api', routes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
