import pino from 'pino';
import { env } from '../config/env';

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-internal-key"]',
  'req.headers["x-razorpay-signature"]',
  'req.headers["upstash-signature"]',
  'res.headers["set-cookie"]',
  'req.body.phone',
  'req.body.otp',
  'req.body.token',
  'req.body.refreshToken',
  '*.phone',
  '*.otp',
  '*.jwt',
  '*.token',
  '*.refreshToken',
  '*.password',
];

export const logger = pino({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
  formatters: {
    level(label) {
      return { level: label };
    },
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export function scrubSensitiveData(event: Record<string, any>): Record<string, any> {
  const clone = JSON.parse(JSON.stringify(event));
  const sensitiveKeys = ['phone', 'otp', 'jwt', 'token', 'password', 'authorization'];

  function scrub(obj: any) {
    if (!obj || typeof obj !== 'object') return;
    for (const key of Object.keys(obj)) {
      if (sensitiveKeys.some((k) => key.toLowerCase().includes(k))) {
        obj[key] = '[REDACTED]';
      } else if (typeof obj[key] === 'object') {
        scrub(obj[key]);
      }
    }
  }

  scrub(clone);
  return clone;
}
