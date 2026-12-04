import mongoose from 'mongoose';
import { env } from './env';
import { safeErrorSummary } from '../utils/safeError';

let lifecycleLoggingAttached = false;
let databaseInitialized = false;
let connectionFailure: { status: DatabaseStatus; message: string } | null = null;
let reconnectListener: (() => void) | null = null;
let connectInFlight = false;

export function setOnDatabaseReconnected(listener: (() => void) | null): void {
  reconnectListener = listener;
}

export type DatabaseStatus =
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'authentication_failed'
  | 'dns_failure'
  | 'tls_failure'
  | 'network_unavailable'
  | 'configuration_invalid'
  | 'configuration_missing';

type DatabaseFailureStatus = Exclude<DatabaseStatus, 'connecting' | 'connected'>;

export interface DatabaseHealth {
  status: DatabaseStatus;
  message?: string;
}

const DATABASE_MESSAGES: Record<Exclude<DatabaseStatus, 'connected'>, string> = {
  connecting: 'MongoDB connection is in progress.',
  disconnected: 'MongoDB is disconnected. Retry the connection or inspect server logs.',
  authentication_failed: 'MongoDB rejected the configured credentials. Check the Atlas database user, password, and authentication database.',
  dns_failure: 'MongoDB DNS lookup failed. Check the Atlas cluster hostname, internet connection, and SRV DNS resolution.',
  tls_failure: 'MongoDB TLS handshake failed. Check Atlas Network Access (IP allowlist), cluster availability, and outbound TLS on port 27017.',
  network_unavailable: 'MongoDB is unreachable. Check Atlas Network Access, cluster availability, DNS, and outbound TLS/27017 access.',
  configuration_invalid: 'MONGODB_URI is invalid. Check its mongodb:// or mongodb+srv:// format and encoding.',
  configuration_missing: 'MONGODB_URI is not configured in the server environment.',
};

function errorText(error: unknown): string {
  const pending: unknown[] = [error];
  const seen = new Set<object>();
  const parts: string[] = [];

  while (pending.length && seen.size < 8) {
    const current = pending.shift();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);
    const value = current as {
      name?: unknown;
      code?: unknown;
      codeName?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    for (const field of [value.name, value.code, value.codeName, value.message]) {
      if (typeof field === 'string' || typeof field === 'number') parts.push(String(field));
    }
    if (value.cause) pending.push(value.cause);
  }
  return parts.join(' ').toLowerCase();
}

export function classifyDatabaseError(error: unknown): DatabaseFailureStatus {
  const details = errorText(error);
  if (/mongoparseerror|invalid connection string|invalid scheme/.test(details)) {
    return 'configuration_invalid';
  }
  if (
    /\b(authenticationfailed|authentication failed|bad auth|sasl.*failed)\b/.test(details) ||
    /\bcode\s*18\b/.test(details)
  ) {
    return 'authentication_failed';
  }
  if (/enotfound|eai_again|querysrv|\bdns\b/.test(details)) {
    return 'dns_failure';
  }
  if (/tlsv1|tls|ssl|certificate|cert_|self_signed|altnames/.test(details)) {
    return 'tls_failure';
  }
  if (
    /mongonetwork|mongopoolcleared|serverselection|econnrefused|econnreset|etimedout|socket|network|timed out/.test(details)
  ) {
    return 'network_unavailable';
  }
  return 'disconnected';
}

export function getDatabaseHealth(): DatabaseHealth {
  if (!env.MONGODB_URI) {
    return { status: 'configuration_missing', message: DATABASE_MESSAGES.configuration_missing };
  }

  if (mongoose.connection.readyState === 2) {
    return { status: 'connecting', message: DATABASE_MESSAGES.connecting };
  }

  if (connectionFailure) return connectionFailure;
  if (mongoose.connection.readyState === 1) return { status: 'connected' };

  return { status: 'disconnected', message: DATABASE_MESSAGES.disconnected };
}

export function markDatabaseFailure(error: unknown): DatabaseHealth {
  const status = env.MONGODB_URI ? classifyDatabaseError(error) : 'configuration_missing';
  connectionFailure = { status, message: DATABASE_MESSAGES[status] };
  return connectionFailure;
}

export function markDatabaseConnected(): void {
  connectionFailure = null;
}

export function markDatabaseReady(ready: boolean): void {
  databaseInitialized = ready;
}

export function isDatabaseReady(): boolean {
  return databaseInitialized &&
    mongoose.connection.readyState === 1 &&
    getDatabaseHealth().status === 'connected';
}

export async function connectDb(): Promise<void> {
  if (!env.MONGODB_URI) {
    const error = new Error(DATABASE_MESSAGES.configuration_missing);
    markDatabaseFailure(error);
    throw error;
  }

  mongoose.set('strictQuery', true);
  if (!lifecycleLoggingAttached) {
    lifecycleLoggingAttached = true;
    mongoose.connection.on('connected', () => {
      markDatabaseConnected();
      console.info('[database] MongoDB connection established', { database: mongoose.connection.name });
      if (!connectInFlight) reconnectListener?.();
    });
    mongoose.connection.on('reconnected', () => {
      markDatabaseConnected();
      console.info('[database] MongoDB connection restored', { database: mongoose.connection.name });
      if (!connectInFlight) reconnectListener?.();
    });
    mongoose.connection.on('disconnected', () => {
      markDatabaseReady(false);
      if (!connectionFailure) {
        connectionFailure = {
          status: 'disconnected',
          message: DATABASE_MESSAGES.disconnected,
        };
      }
      console.warn('[database] MongoDB connection lost');
    });
    mongoose.connection.on('error', (error) => {
      markDatabaseFailure(error);
      console.error('[database] MongoDB connection error', safeErrorSummary(error));
    });
  }
  connectionFailure = { status: 'connecting', message: DATABASE_MESSAGES.connecting };
  connectInFlight = true;
  try {
    // Reuse the existing shared connection if it is already connected and responds to ping.
    if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
      try {
        await mongoose.connection.db.admin().ping();
        markDatabaseConnected();
        console.info('[database] existing connection verified via ping', { database: mongoose.connection.name });
        return;
      } catch {
        await mongoose.disconnect().catch(() => {});
      }
    } else if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }

    await mongoose.connect(env.MONGODB_URI, {
      dbName: env.MONGODB_DB_NAME,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
    });
    if (!mongoose.connection.db) {
      throw new Error('MongoDB connection handle is unavailable after connect.');
    }
    await mongoose.connection.db.admin().ping();
    markDatabaseConnected();
  } catch (error) {
    markDatabaseReady(false);
    markDatabaseFailure(error);
    await mongoose.disconnect().catch(() => {});
    throw error;
  } finally {
    connectInFlight = false;
  }
  console.info('[database] connected and ping verified', { database: mongoose.connection.name });
}
