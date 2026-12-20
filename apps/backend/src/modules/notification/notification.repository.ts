import { getAdminClient } from '../../db/admin-client';
import { rowToCamel } from '../../lib/case-mapping';
import { canonicalPhone, phoneVariants } from '../../lib/phone';

/**
 * notification_log and whatsapp_opt_out have zero client RLS policies —
 * this repository always uses the admin client, never a user-scoped one.
 * There is no "attachRepositories" equivalent for this module; every
 * caller (webhooks, cron triggers, the invoice send-whatsapp route) goes
 * through NotificationService, which owns this repository internally.
 *
 * Phones are stored canonical (+91XXXXXXXXXX); reads match every legacy
 * spelling (phoneVariants) so an opt-out can never be missed by format.
 */
export class NotificationRepository {
  private get client() {
    return getAdminClient();
  }

  async wasSentToday(phone: string, templateId: string): Promise<boolean> {
    const today = new Date().toISOString().slice(0, 10);
    const { data, error } = await this.client
      .from('notification_log')
      .select('id')
      .in('phone', phoneVariants(phone))
      .eq('template_id', templateId)
      .gte('sent_at', `${today}T00:00:00.000Z`)
      .limit(1);
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  }

  async countSentInLast24h(phone: string): Promise<number> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count, error } = await this.client
      .from('notification_log')
      .select('id', { count: 'exact', head: true })
      .in('phone', phoneVariants(phone))
      .gte('sent_at', since);
    if (error) throw error;
    return count ?? 0;
  }

  async isOptedOut(phone: string): Promise<boolean> {
    const { data, error } = await this.client
      .from('whatsapp_opt_out')
      .select('phone')
      .in('phone', phoneVariants(phone))
      .limit(1);
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  }

  async optOut(phone: string, reason: string): Promise<void> {
    const { error } = await this.client.from('whatsapp_opt_out').insert({ phone: canonicalPhone(phone), reason });
    if (error && error.code !== '23505') throw error; // 23505 = already opted out
  }

  async logSend(params: {
    workshopId: string;
    templateId: string;
    phone: string;
    status: 'queued' | 'sent' | 'failed';
    watiMsgId?: string | null;
    metadata?: Record<string, unknown>;
  }) {
    const { data, error } = await this.client
      .from('notification_log')
      .insert({
        workshop_id: params.workshopId,
        template_id: params.templateId,
        phone: canonicalPhone(params.phone),
        status: params.status,
        wati_msg_id: params.watiMsgId,
        metadata: params.metadata,
      })
      .select()
      .single();
    if (error) throw error;
    return rowToCamel(data);
  }

  async updateDeliveryStatus(watiMsgId: string, status: 'delivered' | 'read'): Promise<void> {
    const field = status === 'delivered' ? 'delivered_at' : 'read_at';
    await this.client.from('notification_log').update({ status, [field]: new Date().toISOString() }).eq('wati_msg_id', watiMsgId);
  }
}
