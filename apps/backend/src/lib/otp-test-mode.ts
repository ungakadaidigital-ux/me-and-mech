import { normalizeIndianPhone } from '@me-and-mech/shared';
import { env } from '../config/env';
import { logger } from './logger';

/**
 * Staging-only test OTP. env.ts refuses to boot unless this is running against the
 * staging Supabase project, with a non-trivial code and an explicit phone allowlist.
 * A bad number in OTP_TEST_PHONES fails fast at startup.
 */
const testPhones: ReadonlySet<string> =
  env.OTP_TEST_MODE === 'true'
    ? new Set(
        (env.OTP_TEST_PHONES ?? '')
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean)
          .map((p) => normalizeIndianPhone(p)),
      )
    : new Set<string>();

if (testPhones.size > 0) {
  logger.warn({ count: testPhones.size }, 'TEST OTP MODE ENABLED (staging only) — SMS is skipped for allowlisted phones');
}

export function isTestOtpPhone(phone: string): boolean {
  return testPhones.has(phone);
}

export function testOtpCode(): string {
  return env.OTP_TEST_CODE as string;
}
