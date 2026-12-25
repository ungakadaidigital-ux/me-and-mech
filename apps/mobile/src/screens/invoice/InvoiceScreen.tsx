import React, { useState } from 'react';
import { View, StyleSheet, ScrollView, Share } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import { TamilText, Button, Card, StatusBadge, LoadingSkeleton } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { useInvoice, useMarkInvoicePaid, useSendInvoiceWhatsApp, useInvoicePdfUrl } from '../../api/hooks/useInvoices';
import { useNetworkStatus } from '../../offline/useNetworkStatus';
import { ApiError } from '../../api/client';
import { INVOICE_MESSAGES, messageForReason, shareText } from './invoice-messages';

export function InvoiceScreen() {
  const route = useRoute<any>();
  const { invoiceId } = route.params;
  const { data: invoice, isLoading } = useInvoice(invoiceId);
  const markPaid = useMarkInvoicePaid();
  const sendWhatsApp = useSendInvoiceWhatsApp();
  const pdfUrl = useInvoicePdfUrl();
  const { isOffline } = useNetworkStatus();
  const [sendResult, setSendResult] = useState<{ ok: boolean; text: string } | undefined>();
  const [shareError, setShareError] = useState<string | undefined>();

  if (isLoading || !invoice) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.content}>
          <LoadingSkeleton width="100%" height={200} />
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

  const handleSharePdf = async () => {
    setShareError(undefined);
    try {
      const { url } = await pdfUrl.mutateAsync(invoice.id);
      await Share.share({ message: shareText(invoice.invoiceNumber, url) });
    } catch {
      setShareError(INVOICE_MESSAGES.pdfFailed);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Card style={styles.headerCard}>
          <TamilText variant="heading2">{invoice.invoiceNumber}</TamilText>
          <StatusBadge status={invoice.paymentStatus} />
        </Card>

        {invoice.paymentStatus !== 'PAID' && (
          <>
            <Button
              label="WhatsApp-ல் அனுப்பு"
              onPress={handleSendWhatsApp}
              loading={sendWhatsApp.isPending}
              disabled={isOffline}
              fullWidth
              variant="secondary"
              style={styles.actionButton}
            />
            {sendResult && (
              <TamilText
                variant="caption"
                color={sendResult.ok ? Colors.success : Colors.error}
                style={styles.offlineNote}
              >
                {sendResult.text}
              </TamilText>
            )}
            {isOffline && (
              <TamilText variant="caption" color={Colors.textSecondary} style={styles.offlineNote}>
                {INVOICE_MESSAGES.offlineSend}
              </TamilText>
            )}
          </>
        )}

        <Button
          label={INVOICE_MESSAGES.sharePdf}
          onPress={handleSharePdf}
          loading={pdfUrl.isPending}
          disabled={isOffline}
          fullWidth
          variant="secondary"
          style={styles.actionButton}
        />
        {shareError && (
          <TamilText variant="caption" color={Colors.error} style={styles.offlineNote}>
            {shareError}
          </TamilText>
        )}
        {isOffline && (
          <TamilText variant="caption" color={Colors.textSecondary} style={styles.offlineNote}>
            {INVOICE_MESSAGES.offlineShare}
          </TamilText>
        )}

        {invoice.paymentStatus !== 'PAID' && (
          <>
            <Button
              label="பணம் பெற்றேன் — PAID ஆக மாற்று"
              onPress={() => markPaid.mutate(invoice.id)}
              loading={markPaid.isPending}
              disabled={isOffline}
              fullWidth
              style={styles.actionButton}
            />
            {isOffline && (
              <TamilText variant="caption" color={Colors.textSecondary} style={styles.offlineNote}>
                {INVOICE_MESSAGES.offlinePay}
              </TamilText>
            )}
          </>
        )}

        {invoice.paymentStatus === 'PAID' && (
          <Card style={styles.paidCard}>
            <TamilText variant="heading2" color={Colors.success}>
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
