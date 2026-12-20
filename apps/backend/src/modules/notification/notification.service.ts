import { sendWhatsAppTemplate } from '../../lib/wati';
import { NotificationRepository } from './notification.repository';
import { logger } from '../../lib/logger';
import { canonicalPhone } from '../../lib/phone';

const MAX_MESSAGES_PER_24H = 2; // TRAI compliance — locked, do not raise

export interface QueueWhatsAppParams {
  workshopId: string;
  phone: string;
  templateId: string;
  variables: Array<{ key: string; value: string }>;
  /** Extra data stored in notification_log.metadata (e.g. { invoice_id }). */
  metadata?: Record<string, unknown>;
  /**
   * Transactional sends (invoice delivery) are throttled by their own per-invoice /
   * per-workshop limits, so the same-day (phone, template) dedup is skipped.
   * Opt-out and the TRAI 24h cap still apply.
   */
  skipSameDayDedup?: boolean;
}

/**
 * PKG-031 — WhatsApp Notification Engine.
 *
 * Dedup — 3 layers (per locked spec):
 *   Layer 1: last_reminded_at / reminder_sequence on workshops (checked by
 *            the CALLER — engagement-trigger cron jobs, not here, since
 *            only they know the reminder-chain position)
 *   Layer 2: QStash deduplicationId (set by the caller when enqueuing)
 *   Layer 3: notification_log unique index on (phone, template_id, day) —
 *            enforced here as the DB-level backstop
 *
 * TRAI compliance: never more than 2 messages to the same phone in any
 * rolling 24h window. Opted-out numbers (replied STOP) never receive
 * anything, ever, checked first.
 */
export class NotificationService {
  private readonly repo = new NotificationRepository();

  async queueWhatsApp(params: QueueWhatsAppParams): Promise<{ sent: boolean; reason?: string }> {
    const phone = canonicalPhone(params.phone);

    if (await this.repo.isOptedOut(phone)) {
      logger.info({ templateId: params.templateId }, 'WhatsApp send skipped — recipient opted out');
      return { sent: false, reason: 'opted_out' };
    }

    if (!params.skipSameDayDedup && (await this.repo.wasSentToday(phone, params.templateId))) {
      return { sent: false, reason: 'dedup_layer3_already_sent_today' };
    }

    const sentInLast24h = await this.repo.countSentInLast24h(phone);
    if (sentInLast24h >= MAX_MESSAGES_PER_24H) {
      logger.warn({ templateId: params.templateId }, 'WhatsApp send blocked — TRAI 24h cap reached');
      return { sent: false, reason: 'trai_24h_cap' };
    }

    const result = await sendWhatsAppTemplate(phone, params.templateId, params.variables);

    await this.repo.logSend({
      workshopId: params.workshopId,
      templateId: params.templateId,
      phone,
      status: result.success ? 'sent' : 'failed',
      watiMsgId: result.watiMessageId,
      metadata: { variables: params.variables, ...(params.metadata ?? {}) },
    });

    return result.success ? { sent: true } : { sent: false, reason: result.failureReason };
  }

  async handleInboundStop(phone: string): Promise<void> {
    await this.repo.optOut(phone, 'User replied STOP');
  }

  async handleDeliveryWebhook(watiMsgId: string, status: 'delivered' | 'read'): Promise<void> {
    await this.repo.updateDeliveryStatus(watiMsgId, status);
  }
}
