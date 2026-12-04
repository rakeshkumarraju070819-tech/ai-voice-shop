import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public details?: any) {
    super(message);
  }
}

export type DatabaseStatus =
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'authentication_failed'
  | 'dns_failure'
  | 'tls_failure'
  | 'network_unavailable'
  | 'configuration_invalid'
  | 'configuration_missing';

export interface ApiHealth {
  server: 'connected' | 'disconnected';
  backend?: 'online' | 'offline';
  database: DatabaseStatus;
  mongodb?: DatabaseStatus;
  databasePing?: 'success' | 'failed' | 'not_attempted';
  ready: boolean;
  error?: string;
  gemini?: 'not_checked' | 'not_configured' | 'configured';
  geminiConfigured?: boolean;
}

const isProduction = process.env.NODE_ENV === 'production';
const platformDefault = Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';

function resolveBaseUrl(url: string, fallback = platformDefault): string {
  const normalized = url.trim().replace(/\/+$/, '');
  if (!normalized) return fallback;

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new ApiError('Enter a valid server URL, such as https://api.example.com.', 0, 'INVALID_SERVER_URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname ||
      parsed.username || parsed.password || parsed.search || parsed.hash ||
      (parsed.pathname !== '' && parsed.pathname !== '/')) {
    throw new ApiError('Use an HTTP(S) server origin only, without credentials, path, query, or fragment.', 0, 'INVALID_SERVER_URL');
  }
  if (Platform.OS === 'android' && parsed.hostname.toLowerCase() === 'localhost') {
    parsed.hostname = '10.0.2.2';
  } else if (Platform.OS === 'web' && parsed.hostname === '10.0.2.2') {
    parsed.hostname = 'localhost';
  }
  return parsed.origin;
}

const configuredUrl = Platform.OS === 'android'
  ? process.env.EXPO_PUBLIC_API_URL_ANDROID || process.env.EXPO_PUBLIC_API_URL || ''
  : process.env.EXPO_PUBLIC_API_URL || '';
const DEFAULT_URL = resolveBaseUrl(configuredUrl, isProduction ? '' : platformDefault);

function productionUrlError(url: string): ApiError | null {
  if (!isProduction) return null;
  if (!url) {
    return new ApiError(
      'Production API URL is not configured. Set EXPO_PUBLIC_API_URL to your deployed HTTPS backend before building.',
      0,
      'API_URL_NOT_CONFIGURED',
    );
  }

  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  const isLocalAddress =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '10.0.2.2' ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host);

  if (parsed.protocol !== 'https:' || isLocalAddress) {
    return new ApiError(
      'Production builds require a deployed HTTPS API URL; local and private-network URLs are only for development.',
      0,
      'INVALID_PRODUCTION_API_URL',
    );
  }
  return null;
}

let baseUrlError = productionUrlError(DEFAULT_URL);
let baseUrl = baseUrlError ? '' : DEFAULT_URL;
let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

export const getBaseUrl = () => baseUrl;
export const getToken = () => token;
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };
export const setToken = (t: string | null) => { token = t; };

function unreachableError(): ApiError {
  const host = new URL(baseUrl).host;
  const platformHint = Platform.OS === 'android'
    ? ' On a physical Android phone, use your computer LAN IP or a deployed HTTPS URL; 10.0.2.2 works only in the Android emulator.'
    : ' Check that the backend is running, the URL is correct, and the network permits the request.';
  return new ApiError(`Cannot reach the API server at ${host}.${platformHint}`, 0, 'SERVER_UNREACHABLE');
}

export async function loadStored() {
  const [t, u] = await Promise.all([SecureStore.getItemAsync('token'), SecureStore.getItemAsync('baseUrl')]);
  token = t;
  if (u) {
    const storedUrl = resolveBaseUrl(u, DEFAULT_URL);
    baseUrlError = productionUrlError(storedUrl);
    baseUrl = baseUrlError ? '' : storedUrl;
  }
  return { token: t };
}
export async function saveToken(t: string | null) {
  token = t;
  if (t) await SecureStore.setItemAsync('token', t);
  else await SecureStore.deleteItemAsync('token');
}
export async function saveBaseUrl(url: string) {
  const resolved = resolveBaseUrl(url, DEFAULT_URL);
  const invalidProductionUrl = productionUrlError(resolved);
  if (invalidProductionUrl) throw invalidProductionUrl;
  await SecureStore.setItemAsync('baseUrl', resolved);
  baseUrl = resolved;
  baseUrlError = null;
}

function getConfiguredBaseUrl(): string {
  if (baseUrlError) throw baseUrlError;
  if (!baseUrl) {
    throw new ApiError('API URL is not configured. Set EXPO_PUBLIC_API_URL and restart the app.', 0, 'API_URL_NOT_CONFIGURED');
  }
  return baseUrl;
}

async function request<T>(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(`${getConfiguredBaseUrl()}/api${path}`, {
      method,
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && token && onUnauthorized) onUnauthorized();
      throw new ApiError(data?.error?.message ?? 'Something went wrong', res.status, data?.error?.code, data?.error?.details);
    }
    return data as T;
  } catch (e: any) {
    if (e instanceof ApiError) throw e;
    if (e?.name === 'AbortError') throw new ApiError('The server is taking too long. Please try again.', 0, 'TIMEOUT');
    throw unreachableError();
  } finally {
    clearTimeout(timer);
  }
}

export function isDatabaseErrorCode(code?: string): boolean {
  return Boolean(code && code.startsWith('DATABASE_'));
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>) => request<T>('POST', path, body ?? {}, headers),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  delete: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
  retryDatabase: async (): Promise<ApiHealth> => {
    if (token) {
      try {
        await request<{ started: boolean; ready: boolean; database: DatabaseStatus; error?: string }>(
          'POST',
          '/system/database/retry',
          {},
        );
      } catch (error: any) {
        // 503 means initialization ran and returned real failure state; inspect /health next.
        if (!(error instanceof ApiError && error.status === 503)) throw error;
      }
    }
    return api.health();
  },
  health: async (): Promise<ApiHealth> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(`${getConfiguredBaseUrl()}/health`, { signal: ctrl.signal });
      const data = await res.json().catch(() => null);
      if (
        !data ||
        typeof data.server !== 'string' ||
        typeof data.database !== 'string' ||
        typeof data.ready !== 'boolean'
      ) {
        throw new ApiError(`Health check returned an invalid response (HTTP ${res.status}).`, res.status, 'INVALID_HEALTH_RESPONSE');
      }
      return data as ApiHealth;
    } catch (error: any) {
      if (error instanceof ApiError) throw error;
      if (error?.name === 'AbortError') throw new ApiError('The backend health check timed out.', 0, 'TIMEOUT');
      throw unreachableError();
    } finally {
      clearTimeout(timer);
    }
  },
};
