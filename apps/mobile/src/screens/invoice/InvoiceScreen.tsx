import React, { useState } from 'react';
import { View, StyleSheet, SafeAreaView, ScrollView } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { TamilText, Button, Card, StatusBadge, LoadingSkeleton } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { useInvoice, useMarkInvoicePaid, useSendInvoiceWhatsApp } from '../../api/hooks/useInvoices';
import { useNetworkStatus } from '../../offline/useNetworkStatus';
import { INVOICE_MESSAGES, messageForReason } from './invoice-messages';
import { ApiError } from '../../api/client';

export function InvoiceScreen() {
  const route = useRoute<any>();
  const { invoiceId } = route.params;
  const { data: invoice, isLoading } = useInvoice(invoiceId);
  const markPaid = useMarkInvoicePaid();
  const sendWhatsApp = useSendInvoiceWhatsApp();
  const { isOffline } = useNetworkStatus();
  const [sendResult, setSendResult] = useState<{ ok: boolean; text: string } | undefined>();

  if (isLoading || !invoice) {
    return (
      <SafeAreaView style="{styles.container}">
        <View style="{styles.content}">
          <LoadingSkeleton height="{200}" width="100%"/>
        </View>
      </SafeAreaView>
    );
  }

  const handleSendWhatsApp = async () => {
    setSendResult(undefined);
    try {
      const result = await sendWhatsApp.mutateAsync(invoice.id);
      setSendResult(
        result.sent
          ? { ok: true, text: INVOICE_MESSAGES.sent }
          : { ok: false, text: messageForReason(result.reason) },
      );
    } catch (err) {
      // 400 = the customer record has no valid mobile number (server-side check)
      const isBadPhone = err instanceof ApiError && err.statusCode === 400;
      setSendResult({
        ok: false,
        text: isBadPhone ? INVOICE_MESSAGES.badCustomerPhone : INVOICE_MESSAGES.failed,
      });
    }
  };

  return (
    <SafeAreaView style="{styles.container}">
      <ScrollView contentContainerStyle="{styles.content}">
        <Card style="{styles.headerCard}">
          <TamilText variant="heading2">{invoice.invoiceNumber}</TamilText>
          <StatusBadge status="{invoice.paymentStatus}"/>
        </Card>

        {invoice.paymentStatus !== 'PAID' && (
          <>
            <Button disabled="{isOffline}" fullWidth label="WhatsApp-ல் அனுப்பு" loading="{sendWhatsApp.isPending}" onPress="{handleSendWhatsApp}" style="{styles.actionButton}" variant="secondary"/>
            {sendResult && (
              <TamilText : ? Colors.error} Colors.success color="{sendResult.ok" style="{styles.offlineNote}" variant="caption">
                {sendResult.text}
              </TamilText>
            )}
            {isOffline && (
              <TamilText color="{Colors.textSecondary}" style="{styles.offlineNote}" variant="caption">
                {INVOICE_MESSAGES.offlineSend}
              </TamilText>
            )}

            <Button label="பணம் பெற்றேன் — PAID ஆக மாற்று" onPress="{()"> markPaid.mutate(invoice.id)}
              loading={markPaid.isPending}
              disabled={isOffline}
              fullWidth
              style={styles.actionButton}
            />
            {isOffline && (
              <TamilText color="{Colors.textSecondary}" style="{styles.offlineNote}" variant="caption">
                {INVOICE_MESSAGES.offlinePay}
              </TamilText>
            )}
          </>
        )}

        {invoice.paymentStatus === 'PAID' && (
          <Card style="{styles.paidCard}">
            <TamilText color="{Colors.success}" variant="heading2">
              ✓ செலுத்தப்பட்டது
            </TamilText>
          </Card>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md },
  headerCard: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.md },
  actionButton: { marginTop: Spacing.sm },
  offlineNote: { marginTop: Spacing.xs, textAlign: 'center' },
  paidCard: { alignItems: 'center', paddingVertical: Spacing.lg },
});
