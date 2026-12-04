import mongoose from 'mongoose';
import { AuditLog } from '../models/AuditLog';
import { Customer } from '../models/Customer';
import { PendingTransaction } from '../models/PendingTransaction';
import { Product } from '../models/Product';
import { Transaction } from '../models/Transaction';
import { User } from '../models/User';
import { env } from '../config/env';
import {
  classifyDatabaseError,
  connectDb,
  getDatabaseHealth,
  isDatabaseReady,
  markDatabaseFailure,
  markDatabaseReady,
  setOnDatabaseReconnected,
} from '../config/db';
import { safeErrorSummary } from '../utils/safeError';

const MAX_AUTO_RETRIES = 10;
const REQUIRED_MODELS = [User, Customer, Product, Transaction, PendingTransaction, AuditLog];

let initialization: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;
let lastInitializationError: string | null = null;
let initializedModels: string[] = [];

setOnDatabaseReconnected(() => {
  if (!isDatabaseReady() && !initialization) {
    console.info('[database] re-verifying application database initialization after reconnect');
    startDatabaseInitialization(false);
  }
});

function scheduleRetry(): void {
  if (retryTimer) return;
  if (retryAttempt >= MAX_AUTO_RETRIES) {
    console.error(`[database] automatic retry limit (${MAX_AUTO_RETRIES}) reached; manual retry via POST /api/system/database/retry or restart required`);
    return;
  }
  const delay = Math.min(1000 * 2 ** retryAttempt, 30000);
  retryAttempt += 1;
  console.warn(`[database] retrying application initialization in ${Math.ceil(delay / 1000)} seconds (attempt ${retryAttempt}/${MAX_AUTO_RETRIES})`);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    startDatabaseInitialization(false);
  }, delay);
}

export function startDatabaseInitialization(resetRetries = false): boolean {
  if (isDatabaseReady() || initialization) return false;
  if (resetRetries) retryAttempt = 0;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  initialization = (async () => {
    markDatabaseReady(false);
    lastInitializationError = null;
    initializedModels = [];
    try {
      await connectDb();

      const connectedDb = mongoose.connection.name;
      if (connectedDb !== env.MONGODB_DB_NAME) {
        throw new Error(`Connected to unexpected database "${connectedDb}" instead of "${env.MONGODB_DB_NAME}".`);
      }

      for (const model of REQUIRED_MODELS) {
        await model.init();
        initializedModels.push(model.modelName);
      }

      retryAttempt = 0;
      lastInitializationError = null;
      markDatabaseReady(true);
      console.info('[database] collections and indexes initialized', {
        database: connectedDb,
        models: initializedModels,
      });
    } catch (error) {
      markDatabaseReady(false);
      const summary = safeErrorSummary(error);
      lastInitializationError = summary.message;
      // Preserve connection failure classification if connection itself failed; otherwise keep database status accurate.
      if (mongoose.connection.readyState !== 1) {
        markDatabaseFailure(error);
      }
      console.error('[server] database initialization failed', summary);
      const failureStatus = classifyDatabaseError(error);
      if (failureStatus === 'network_unavailable' || failureStatus === 'dns_failure' || failureStatus === 'tls_failure') {
        scheduleRetry();
      }
    } finally {
      initialization = null;
    }
  })();

  return true;
}

export async function retryDatabaseInitializationNow(): Promise<{
  started: boolean;
  ready: boolean;
  database: ReturnType<typeof getDatabaseHealth>['status'];
  initializedModels: string[];
  error?: string;
}> {
  if (isDatabaseReady()) {
    return {
      started: false,
      ready: true,
      database: getDatabaseHealth().status,
      initializedModels: [...initializedModels],
    };
  }
  const started = startDatabaseInitialization(true);
  if (initialization) {
    await initialization;
  }
  const health = getDatabaseHealth();
  return {
    started,
    ready: isDatabaseReady(),
    database: health.status,
    initializedModels: [...initializedModels],
    ...(lastInitializationError ? { error: lastInitializationError } : health.message ? { error: health.message } : {}),
  };
}

export function getInitializationStatus() {
  return {
    ready: isDatabaseReady(),
    running: initialization !== null,
    models: [...initializedModels],
    error: lastInitializationError,
  };
}

export function stopDatabaseInitialization(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

export function isDatabaseInitializationRunning(): boolean {
  return initialization !== null;
}
