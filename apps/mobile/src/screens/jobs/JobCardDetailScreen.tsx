import React, { useState } from 'react';
import { Alert, Linking, View, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, Card, Chip, StatusBadge, AmountDisplay, LoadingSkeleton, TextField } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { ta } from '../../i18n/ta';
import {
  useJobCard,
  useUpdateJobCardStatus,
  useAddJobCardItem,
  useRemoveJobCardItem,
} from '../../api/hooks/useJobCards';
import { useGenerateInvoice } from '../../api/hooks/useInvoices';
import { useCustomer } from '../../api/hooks/useCustomers';
import { useVehicle } from '../../api/hooks/useVehicles';
import { apiErrorMessage } from '../../api/error-messages';
import { isValidRate, isValidQuantity } from '../../utils/money';

export function JobCardDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<any>();
  const { jobCardId } = route.params as { jobCardId: string };
  const isLocal = jobCardId.startsWith('local_');

  const { data: jobCard, isLoading } = useJobCard(isLocal ? undefined : jobCardId);
  const { data: customer } = useCustomer(jobCard?.customerId);
  const { data: vehicle } = useVehicle(jobCard?.vehicleId);
  const updateStatus = useUpdateJobCardStatus();
  const generateInvoice = useGenerateInvoice();
  const addItem = useAddJobCardItem();
  const removeItem = useRemoveJobCardItem();

  const [itemType, setItemType] = useState<'labour' | 'part'>('labour');
  const [desc, setDesc] = useState('');
  const [qty, setQty] = useState('1');
  const [rate, setRate] = useState('');
  const [itemError, setItemError] = useState<string | undefined>();
  const [actionError, setActionError] = useState<string | undefined>();

  if (isLocal) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.content}>
          <TamilText variant="body1">{ta.job.pendingSync}</TamilText>
        </View>
      </SafeAreaView>
    );
  }

  if (isLoading || !jobCard) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.content}>
          <LoadingSkeleton width="100%" height={200} />
        </View>
      </SafeAreaView>
    );
  }

  const total = jobCard.items.reduce((sum, item) => sum + Number(item.amount ?? Number(item.rate) * item.quantity), 0);
  const canEditItems = jobCard.status === 'draft' || jobCard.status === 'in_progress';
  const canGenerate = jobCard.items.length > 0 && total > 0;
  const invoiceId = (jobCard as unknown as { invoiceId?: string | null }).invoiceId ?? undefined;
  const notes = (jobCard as unknown as { notes?: string | null }).notes;
  const vehicleLabel = [vehicle?.make, vehicle?.model].filter(Boolean).join(' ');

  const handleStartWork = async () => {
    setActionError(undefined);
    try {
      await updateStatus.mutateAsync({ id: jobCard.id, status: 'in_progress' });
    } catch (err) {
      setActionError(apiErrorMessage(err, ta.job.startFailed));
    }
  };

  const handleGenerateInvoice = async () => {
    setActionError(undefined);
    try {
      const invoice = await generateInvoice.mutateAsync(jobCard.id);
      navigation.navigate('Invoice', { invoiceId: invoice.id });
    } catch (err) {
      setActionError(apiErrorMessage(err, ta.invoice.generateFailed));
    }
  };

  const handleViewInvoice = () => {
    if (invoiceId) {
      navigation.navigate('Invoice', { invoiceId });
    } else {
      setActionError(ta.job.invoiceNotFound);
    }
  };

  const handleAddItem = async () => {
    setItemError(undefined);
    if (!desc.trim() || !rate.trim()) {
      setItemError(ta.job.itemPartialError);
      return;
    }
    if (!isValidRate(rate)) {
      setItemError(ta.job.itemPriceError);
      return;
    }
    if (!isValidQuantity(qty)) {
      setItemError(ta.job.itemQuantityError);
      return;
    }
    try {
      await addItem.mutateAsync({
        jobCardId: jobCard.id,
        item: { item_type: itemType, description: desc.trim(), quantity: Number(qty), rate: rate.trim() },
      });
      setDesc('');
      setQty('1');
      setRate('');
    } catch (err) {
      setItemError(apiErrorMessage(err, ta.job.itemSaveFailed));
    }
  };

  const confirmRemoveItem = (itemId: string) => {
    Alert.alert(ta.job.removeConfirm, undefined, [
      { text: ta.common.cancel, style: 'cancel' },
      {
        text: ta.common.remove,
        style: 'destructive',
        onPress: () => {
          removeItem.mutate(
            { jobCardId: jobCard.id, itemId },
            { onError: (err) => setItemError(apiErrorMessage(err, ta.job.removeFailed)) },
          );
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card style={styles.headerCard}>
          <View style={styles.headerRow}>
            <TamilText variant="heading2">{jobCard.jobType}</TamilText>
            <StatusBadge status={jobCard.status} />
          </View>
          {vehicle ? (
            <TamilText variant="body1">
              {vehicle.vehicleNumber}
              {vehicleLabel ? ` · ${vehicleLabel}` : ''}
            </TamilText>
          ) : null}
          {customer ? (
            <View style={styles.headerRow}>
              <TamilText variant="body2" color={Colors.textSecondary}>
                {customer.name} · {customer.phone}
              </TamilText>
              <Button
                label={ta.common.call}
                onPress={() => Linking.openURL(`tel:${customer.phone}`).catch(() => undefined)}
                variant="ghost"
              />
            </View>
          ) : null}
          {notes ? (
            <TamilText variant="body2" color={Colors.textSecondary}>
              {`${ta.job.notesLabel}: ${notes}`}
            </TamilText>
          ) : null}
        </Card>

        <TamilText variant="heading2" style={styles.sectionTitle}>
          {ta.job.items}
        </TamilText>
        {jobCard.items.map((item) => (
          <Card key={item.id} style={styles.itemCard}>
            <View style={styles.itemRow}>
              <TamilText variant="body1">{item.description}</TamilText>
              <AmountDisplay amount={item.amount ?? String(Number(item.rate) * item.quantity)} size="small" />
            </View>
            <View style={styles.itemRow}>
              <TamilText variant="caption" color={Colors.textSecondary}>
                {item.quantity} × ₹{item.rate}
              </TamilText>
              {canEditItems ? (
                <Button label={ta.common.remove} onPress={() => confirmRemoveItem(item.id)} variant="ghost" />
              ) : null}
            </View>
          </Card>
        ))}

        <Card style={styles.totalCard}>
          <TamilText variant="body1">{ta.job.total}</TamilText>
          <AmountDisplay amount={String(total)} />
        </Card>

        {canEditItems ? (
          <Card style={styles.itemCard}>
            <TamilText variant="heading2" style={styles.sectionTitle}>
              {ta.job.addItemTitle}
            </TamilText>
            <View style={styles.chipRow}>
              <Chip label={ta.job.labour} selected={itemType === 'labour'} onPress={() => setItemType('labour')} />
              <Chip label={ta.job.part} selected={itemType === 'part'} onPress={() => setItemType('part')} />
            </View>
            <TextField label={ta.job.itemDescription} value={desc} onChangeText={setDesc} placeholder={ta.job.itemExample} />
            <View style={styles.itemRow}>
              <View style={styles.itemRowField}>
                <TextField label={ta.job.itemQuantity} value={qty} onChangeText={setQty} keyboardType="decimal-pad" />
              </View>
              <View style={styles.itemRowField}>
                <TextField label={ta.job.itemPrice} value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
              </View>
            </View>
            {itemError ? (
              <TamilText variant="body2" color={Colors.error} style={styles.error}>
                {itemError}
              </TamilText>
            ) : null}
            <Button label={ta.job.addItemButton} onPress={handleAddItem} loading={addItem.isPending} variant="secondary" fullWidth />
          </Card>
        ) : null}

        {actionError ? (
          <TamilText variant="body2" color={Colors.error} style={styles.error}>
            {actionError}
          </TamilText>
        ) : null}

        {jobCard.status === 'draft' && (
          <Button label={ta.job.start} onPress={handleStartWork} loading={updateStatus.isPending} fullWidth />
        )}
        {jobCard.status === 'in_progress' && (
          <>
            <Button
              label={ta.job.generateInvoice}
              onPress={handleGenerateInvoice}
              loading={generateInvoice.isPending}
              disabled={!canGenerate}
              fullWidth
            />
            {!canGenerate ? (
              <TamilText variant="caption" color={Colors.textSecondary} style={styles.hint}>
                {ta.job.invoiceNeedsItems}
              </TamilText>
            ) : null}
          </>
        )}
        {(jobCard.status === 'invoiced' || jobCard.status === 'paid') && (
          <Button label={ta.job.viewInvoice} onPress={handleViewInvoice} fullWidth />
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
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Spacing.sm },
  itemRowField: { flex: 1 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap' },
  totalCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: Spacing.md,
    backgroundColor: '#FFF3E0',
  },
  error: { marginBottom: Spacing.sm },
  hint: { marginTop: Spacing.xs, textAlign: 'center' },
});
