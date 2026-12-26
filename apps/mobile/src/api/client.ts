import NetInfo from '@react-native-community/netinfo';
import { API_BASE_URL } from '../config/env';
import { useAuthStore } from '../store/auth.store';
import type { ApiResponse } from '@me-and-mech/shared';

export class ApiError extends Error {
  constructor(public code: string, message: string, public statusCode: number, public details?: unknown) {
    super(message);
  }
}

/** A free-tier host (Render) can take about a minute to wake up; give the first request room to succeed. */
const REQUEST_TIMEOUT_MS = 60_000;
const GET_RETRIES = 2;
const RETRY_DELAYS_MS = [1500, 3000];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function isConnectivityError(err: unknown): boolean {
  return err instanceof ApiError && (err.code === 'ERR_NETWORK' || err.code === 'ERR_TIMEOUT');
}

/** Only a plain "request could not be made" failure is retried; a timeout already waited a full minute. */
function isRetryableNetworkFailure(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'ERR_NETWORK';
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    const aborted = (err as { name?: string } | null)?.name === 'AbortError';
    throw new ApiError(
      aborted ? 'ERR_TIMEOUT' : 'ERR_NETWORK',
      aborted ? 'Request timed out' : 'Network request failed',
      0,
    );
  } finally {
    clearTimeout(timer);
  }
}

let refreshPromise: Promise<string> | null = null;

async function refreshAccessToken(): Promise<string> {
  const { refreshToken, updateAccessToken, clearSession } = useAuthStore.getState();
  if (!refreshToken) throw new ApiError('ERR_NO_SESSION', 'No session', 401);

  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  });

  if (response.status === 401 || response.status === 403) {
    // The server definitively rejected the refresh token: the session really is over.
    await clearSession();
    throw new ApiError('ERR_SESSION_EXPIRED', 'Session expired', 401);
  }
  if (!response.ok) {
    // 5xx / proxy errors (e.g. a sleeping free-tier host): keep the session so the user is not logged out.
    throw new ApiError('ERR_SERVER_UNAVAILABLE', 'Server unavailable', response.status);
  }

  const body = await response.json();
  await updateAccessToken(body.accessToken);
  return body.accessToken;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  isFormData?: boolean;
  skipAuth?: boolean;
}

/**
 * PKG-039 — API Client. Single choke point for every backend call from
 * the app: auth header injection, one automatic 401-retry-after-refresh,
 * request timeout, GET retries when the connection itself fails, and a
 * consistent ApiError shape matching the backend's ApiResponse envelope.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, isFormData = false, skipAuth = false } = options;

  const doFetch = (token: string | null): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (!isFormData) headers['Content-Type'] = 'application/json';
    if (token && !skipAuth) headers.Authorization = `Bearer ${token}`;

    return fetchWithTimeout(`${API_BASE_URL}/api/v1${path}`, {
      method,
      headers,
      body: body ? (isFormData ? (body as FormData) : JSON.stringify(body)) : undefined,
    });
  };

  const send = async (): Promise<Response> => {
    let token = useAuthStore.getState().accessToken;
    let result = await doFetch(token);

    if (result.status === 401 && !skipAuth) {
      if (!refreshPromise) refreshPromise = refreshAccessToken().finally(() => (refreshPromise = null));
      try {
        token = await refreshPromise;
      } catch (err) {
        // Connectivity / server problems are not "session expired".
        if (err instanceof ApiError && err.code !== 'ERR_NO_SESSION' && err.code !== 'ERR_SESSION_EXPIRED') {
          throw err;
        }
        throw new ApiError('ERR_SESSION_EXPIRED', 'Session expired — please login again', 401);
      }
      result = await doFetch(token);
    }
    return result;
  };

  // Only GETs are retried automatically; retrying a write could duplicate it.
  const attempts = method === 'GET' ? GET_RETRIES + 1 : 1;
  let response: Response | undefined;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      response = await send();
      break;
    } catch (err) {
      if (attempt < attempts - 1 && isRetryableNetworkFailure(err)) {
        const net = await NetInfo.fetch();
        if (!net.isConnected) throw err; // genuinely offline: fail fast, no point waiting
        await sleep(RETRY_DELAYS_MS[attempt] ?? 3000);
        continue;
      }
      throw err;
    }
  }
  if (!response) throw new ApiError('ERR_NETWORK', 'Network request failed', 0);

  if (response.status === 204) return undefined as T;

  const json = (await response.json().catch(() => null)) as ApiResponse<T> | null;

  if (!response.ok || !json?.success) {
    const err = json && !json.success ? json.error : null;
    const fallbackCode = response.status >= 500 ? 'ERR_SERVER_UNAVAILABLE' : 'ERR_UNKNOWN';
    throw new ApiError(err?.code ?? fallbackCode, err?.message ?? 'Something went wrong', response.status, err?.details);
  }

  return json.data;
}
