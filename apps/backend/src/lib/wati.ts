import { env } from '../config/env';
import { logger } from './logger';

export type WatiFailureReason = 'http_error' | 'wati_rejected' | 'not_on_whatsapp' | 'network_error';

export interface WatiSendResult {
  watiMessageId: string | null;
  success: boolean;
  failureReason?: WatiFailureReason;
}

const WATI_TIMEOUT_MS = 10_000;

/** Wati wants country code + number, digits only. Bare 10-digit Indian mobiles get "91" prefixed. */
export function toWatiNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length === 10 ? `91${digits}` : digits;
}

export async function sendWhatsAppTemplate(
  phone: string,
  templateName: string,
  variables: Array<{ key: string; value: string }>,
): Promise<WatiSendResult> {
  const whatsappNumber = toWatiNumber(phone);

  let response: Awaited<ReturnType<typeof fetch>>;
  try {
    response = await fetch(`${env.WATI_API_ENDPOINT}/api/v1/sendTemplateMessage?whatsappNumber=${whatsappNumber}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.WATI_API_KEY}`,
      },
      body: JSON.stringify({
        template_name: templateName,
        broadcast_name: templateName,
        // Wati expects { name, value }; our internal `key` is the Wati variable name.
        parameters: variables.map((v) => ({ name: v.key, value: v.value })),
      }),
      signal: AbortSignal.timeout(WATI_TIMEOUT_MS),
    });
  } catch (err) {
    logger.error({ err: (err as Error).message, templateName }, 'Wati request failed (network/timeout)');
    return { watiMessageId: null, success: false, failureReason: 'network_error' };
  }

  const body: any = await response.json().catch(() => ({}));

  if (!response.ok) {
    logger.error({ status: response.status, templateName }, 'Wati send failed');
    return { watiMessageId: null, success: false, failureReason: 'http_error' };
  }

  // Learn the real response shape from the first sandbox sends (keys only — no PII).
  logger.debug({ keys: Object.keys(body ?? {}) }, 'Wati response keys');

  if (body?.result === false) {
    logger.error({ templateName, info: String(body.info ?? '').slice(0, 200) }, 'Wati rejected the template send');
    return { watiMessageId: null, success: false, failureReason: 'wati_rejected' };
  }

  const receiver = body?.receivers?.[0];
  if (receiver && receiver.isValidWhatsAppNumber === false) {
    return { watiMessageId: null, success: false, failureReason: 'not_on_whatsapp' };
  }

  const id = body?.id ?? body?.messageId ?? receiver?.localMessageId ?? null;
  return { watiMessageId: id === null ? null : String(id), success: true };
}
