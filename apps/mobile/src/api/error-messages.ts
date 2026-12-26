import { ApiError } from './client';
import { ta } from '../i18n/ta';

// Codes mirror ErrorCode in packages/shared (kept as literals: no runtime dependency on the shared package).
const CODE_MESSAGES: Record<string, string> = {
  ERR_NETWORK: ta.errors.network,
  ERR_TIMEOUT: ta.errors.timeout,
  ERR_SERVER_UNAVAILABLE: ta.errors.serverUnavailable,
  ERR_SESSION_EXPIRED: ta.errors.sessionExpired,
  ERR_NO_SESSION: ta.errors.sessionExpired,
  ERR_SUBSCRIPTION_EXPIRED: ta.errors.subscriptionExpired,
  ERR_NOT_FOUND: ta.errors.notFound,
  ERR_DUPLICATE_PHONE: ta.customer.duplicatePhone,
  ERR_DUPLICATE_VEHICLE_NUMBER: ta.customer.duplicateVehicle,
  ERR_RATE_LIMIT: ta.errors.rateLimit,
};

const TAMIL_SCRIPT = /[\u0B80-\u0BFF]/;
const DEFAULT_FALLBACK = ta.common.somethingWrong;

/**
 * Turns any thrown error into a Tamil message. Never shows raw English server text:
 * a Tamil server message is shown as-is, anything else falls back to the caller's message.
 */
export function apiErrorMessage(err: unknown, fallback: string = DEFAULT_FALLBACK): string {
  if (!(err instanceof ApiError)) return fallback;

  // The backend uses this code for both 401 (bad/expired token) and 403 (role not allowed).
  if (err.code === 'ERR_AUTH_INSUFFICIENT_PERMISSION') {
    return err.statusCode === 401 ? ta.errors.sessionExpired : ta.errors.forbidden;
  }
  // Validation messages are specific to the action, so prefer the caller's own message when it gave one.
  if (err.code === 'ERR_VALIDATION_FAILED') {
    return fallback === DEFAULT_FALLBACK ? ta.errors.validation : fallback;
  }

  const mapped = CODE_MESSAGES[err.code];
  if (mapped) return mapped;
  if (TAMIL_SCRIPT.test(err.message)) return err.message;
  return fallback;
}
