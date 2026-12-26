import { ApiError } from './client';

export const offlineError = () => new ApiError('ERR_NETWORK', 'Network request failed', 0);

/** React Query retry rule: never retry a plain "no connection" failure; retry other errors twice. */
export function retryUnlessOffline(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.code === 'ERR_NETWORK') return false;
  return failureCount < 2;
}
