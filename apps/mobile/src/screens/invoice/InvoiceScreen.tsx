import React, { useState } from 'react';
import { Alert, View, StyleSheet, ScrollView, Share } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import { TamilText, Button, Card, StatusBadge, AmountDisplay, LoadingSkeleton } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { ta } from '../../i18n/ta';
import { useInvoice, useMarkInvoicePaid, useSendInvoiceWhatsApp, useInvoicePdfUrl } from '../../api/hooks/useInvoices';
import { useJobCard } from '../../api/hooks/useJobCards';
import { useCustomer } from '../../api/hooks/useCustomers';
import { useVehicle } from '../../api/hooks/useVehicles';
import { useNetworkStatus } from '../../offline/useNetworkStatus';
import { ApiError } from '../../api/client';
import { apiErrorMessage } from '../../api/error-messages';
import { INVOICE_MESSAGES, messageForReason, shareText } from './invoice-messages';

export function InvoiceScreen() {
  const route = useRoute<any>();
  const { invoiceId } = route.params;
  const { data: invoice, isLoading } = useInvoice(invoiceId);

  // The invoice row has no total or line items: they come from the job card it was generated from.
  const jobCardRef = invoice ? (invoice as unknown as { jobCardId?: string }).jobCardId : undefined;
  const { data: jobCard } = useJobCard(jobCardRef);
  const { data: customer } = useCustomer(jobCard?.customerId);
  const { data: vehicle } = useVehicle(jobCard?.vehicleId);

  const markPaid = useMarkInvoicePaid();
  const sendWhatsApp = useSendInvoiceWhatsApp();
  const pdfUrl = useInvoicePdfUrl();
  const { isOffline } = useNetworkStatus();
  const [sendResult, setSendResult] = useState<{ ok: boolean; text: string } | undefined>();
  const [shareError, setShareError] = useState<string | undefined>();
  const [payError, setPayError] = useState<string | undefined>();

  if (isLoading || !invoice) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.content}>
          <LoadingSkeleton width="100%" height={200} />
        </View>
      </SafeAreaView>
    );
  }

  const lineItems = jobCard?.items ?? [];
  const total = lineItems.reduce((sum, item) => sum + Number(item.amount ?? Number(item.rate) * item.quantity), 0);
  const vehicleLabel = [vehicle?.make, vehicle?.model].filter(Boolean).join(' ');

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

  const handleMarkPaid = () => {
    Alert.alert(ta.invoice.markPaidConfirmTitle, ta.invoice.markPaidConfirmBody(String(total)), [
      { text: ta.common.cancel, style: 'cancel' },
      {
        text: ta.common.confirm,
        onPress: () => {
          setPayError(undefined);
          markPaid.mutate(invoice.id, {
            onError: (err) => setPayError(apiErrorMessage(err, ta.invoice.markPaidFailed)),
          });
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Card style={styles.headerCard}>
          <View style={styles.headerRow}>
            <TamilText variant="heading2">{invoice.invoiceNumber}</TamilText>
            <StatusBadge status={invoice.paymentStatus} />
          </View>
          {customer ? (
            <TamilText variant="body2" color={Colors.textSecondary}>
              {`${ta.invoice.customer}: ${customer.name} · ${customer.phone}`}
            </TamilText>
          ) : null}
          {vehicle ? (
            <TamilText variant="body2" color={Colors.textSecondary}>
              {`${ta.invoice.vehicle}: ${vehicle.vehicleNumber}${vehicleLabel ? ` · ${vehicleLabel}` : ''}`}
            </TamilText>
          ) : null}
        </Card>

        <TamilText variant="heading2" style={styles.sectionTitle}>
          {ta.invoice.items}
        </TamilText>
        {!jobCard ? (
          <LoadingSkeleton width="100%" height={80} />
        ) : (
          lineItems.map((item) => (
            <Card key={item.id} style={styles.itemCard}>
              <View style={styles.headerRow}>
                <TamilText variant="body1">{item.description}</TamilText>
                <AmountDisplay amount={item.amount ?? String(Number(item.rate) * item.quantity)} size="small" />
              </View>
              <TamilText variant="caption" color={Colors.textSecondary}>
                {item.quantity} × ₹{item.rate}
              </TamilText>
            </Card>
          ))
        )}

        <Card style={styles.totalCard}>
          <TamilText variant="body1">{ta.invoice.total}</TamilText>
          <AmountDisplay amount={String(total)} />
        </Card>

        {invoice.paymentStatus !== 'PAID' && (
          <>
            <Button
              label={ta.invoice.sendWhatsApp}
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
                style={styles.note}
              >
                {sendResult.text}
              </TamilText>
            )}
            {isOffline && (
              <TamilText variant="caption" color={Colors.textSecondary} style={styles.note}>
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
          <TamilText variant="caption" color={Colors.error} style={styles.note}>
            {shareError}
          </TamilText>
        )}
        {isOffline && (
          <TamilText variant="caption" color={Colors.textSecondary} style={styles.note}>
            {INVOICE_MESSAGES.offlineShare}
          </TamilText>
        )}

        {invoice.paymentStatus !== 'PAID' && (
          <>
            <Button
              label={ta.invoice.markPaid}
              onPress={handleMarkPaid}
              loading={markPaid.isPending}
              disabled={isOffline}
              fullWidth
              style={styles.actionButton}
            />
            {payError && (
              <TamilText variant="caption" color={Colors.error} style={styles.note}>
                {payError}
              </TamilText>
            )}
            {isOffline && (
              <TamilText variant="caption" color={Colors.textSecondary} style={styles.note}>
                {INVOICE_MESSAGES.offlinePay}
              </TamilText>
            )}
          </>
        )}

        {invoice.paymentStatus === 'PAID' && (
          <Card style={styles.paidCard}>
            <TamilText variant="heading2" color={Colors.success}>
              {ta.invoice.paidDone}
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
  headerCard: { marginBottom: Spacing.md },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { marginBottom: Spacing.sm },
  itemCard: { marginBottom: Spacing.sm },
  totalCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: Spacing.md,
    backgroundColor: '#FFF3E0',
  },
  actionButton: { marginTop: Spacing.sm },
  note: { marginTop: Spacing.xs, textAlign: 'center' },
  paidCard: { alignItems: 'center', paddingVertical: Spacing.lg },
});
