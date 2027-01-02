import React, { useEffect, useRef, useState } from 'react';
import { Alert, View, StyleSheet, ScrollView, Pressable, type LayoutChangeEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, TextField, Card, Chip } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { ta } from '../../i18n/ta';
import { useCreateJobCard } from '../../api/hooks/useJobCards';
import { useCustomers, useCustomer } from '../../api/hooks/useCustomers';
import { useVehiclesForCustomer } from '../../api/hooks/useVehicles';
import { apiErrorMessage } from '../../api/error-messages';
import { useNetworkStatus } from '../../offline/useNetworkStatus';
import { toList } from '../../utils/to-list';
import { isValidRate, isValidQuantity } from '../../utils/money';

interface LineItemDraft {
  item_type: 'labour' | 'part';
  description: string;
  quantity: string;
  rate: string;
}

interface CustomerRow {
  id: string;
  name: string;
  phone: string;
}

type Section = 'customer' | 'vehicle' | 'jobType' | 'items';
type FormErrors = Partial<Record<Section | 'form', string>>;

const SECTION_ORDER: Section[] = ['customer', 'vehicle', 'jobType', 'items'];

const JOB_TYPE_CHIPS = [
  { key: 'general', label: ta.job.types.general },
  { key: 'oil', label: ta.job.types.oil },
  { key: 'tyre', label: ta.job.types.tyre },
  { key: 'brake', label: ta.job.types.brake },
  { key: 'electrical', label: ta.job.types.electrical },
  { key: 'other', label: ta.job.types.other },
];

const emptyItem = (): LineItemDraft => ({ item_type: 'labour', description: '', quantity: '1', rate: '' });

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <TamilText variant="body2" color={Colors.error} style={styles.fieldError}>
      {message}
    </TamilText>
  );
}

export function NewJobCardScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<any>();
  const routeParams = route.params as { customerId?: string; vehicleId?: string } | undefined;
  const { isOffline } = useNetworkStatus();

  const [customerId, setCustomerId] = useState<string | undefined>(routeParams?.customerId);
  const [vehicleId, setVehicleId] = useState<string | undefined>(routeParams?.vehicleId);
  const [search, setSearch] = useState('');
  const [jobTypeKey, setJobTypeKey] = useState<string>(JOB_TYPE_CHIPS[0].key);
  const [otherJobType, setOtherJobType] = useState('');
  const [notes, setNotes] = useState('');
  const [km, setKm] = useState('');
  const [items, setItems] = useState<LineItemDraft[]>([]);
  const [errors, setErrors] = useState<FormErrors>({});

  const scrollRef = useRef<ScrollView>(null);
  const sectionY = useRef<Partial<Record<Section, number>>>({});

  const debouncedSearch = useDebounced(search, 300);
  const createJobCard = useCreateJobCard();
  const customersQuery = useCustomers(debouncedSearch.trim() || undefined);
  const customerQuery = useCustomer(customerId);
  const vehiclesQuery = useVehiclesForCustomer(customerId);

  const selectedCustomer = customerQuery.data;
  const customers = toList<CustomerRow>(customersQuery.data);
  const vehicleList = Array.isArray(vehiclesQuery.data) ? vehiclesQuery.data : [];

  // Returning from "new customer" / deep links hands us new params; useState only reads them once.
  useEffect(() => {
    if (routeParams?.customerId) {
      setCustomerId(routeParams.customerId);
      setVehicleId(routeParams.vehicleId);
    }
  }, [routeParams?.customerId, routeParams?.vehicleId]);

  // One vehicle on the customer: pick it automatically.
  useEffect(() => {
    if (!customerId || vehicleId) return;
    const list = Array.isArray(vehiclesQuery.data) ? vehiclesQuery.data : [];
    if (list.length === 1) setVehicleId(list[0].id);
  }, [customerId, vehicleId, vehiclesQuery.data]);

  const onSectionLayout = (section: Section) => (e: LayoutChangeEvent) => {
    sectionY.current[section] = e.nativeEvent.layout.y;
  };

  const scrollToSection = (section: Section) => {
    const y = sectionY.current[section];
    if (y !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, y - Spacing.md), animated: true });
  };

  const pickCustomer = (id: string) => {
    setCustomerId(id);
    setVehicleId(undefined);
    setErrors((prev) => ({ ...prev, customer: undefined }));
  };
  const clearCustomer = () => {
    setCustomerId(undefined);
    setVehicleId(undefined);
  };

  const updateItem = (index: number, patch: Partial<LineItemDraft>) => {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  };
  const removeItem = (index: number) => setItems((prev) => prev.filter((_, i) => i !== index));

  const resolveJobType = (): string => {
    if (jobTypeKey === 'other') return otherJobType.trim();
    return JOB_TYPE_CHIPS.find((c) => c.key === jobTypeKey)?.label ?? '';
  };

  const vehicleLoadMessage = isOffline ? ta.job.noCachedVehicles : ta.job.loadFailed;

  const validate = (): FormErrors => {
    const next: FormErrors = {};
    if (!customerId) next.customer = ta.job.selectCustomer;
    else if (!vehicleId) next.vehicle = vehiclesQuery.isError ? vehicleLoadMessage : ta.job.selectVehicle;
    if (resolveJobType().length < 2) next.jobType = ta.job.jobTypeRequired;

    for (const it of items.filter((row) => row.description.trim() || row.rate.trim())) {
      if (!it.description.trim() || !it.rate.trim()) {
        next.items = ta.job.itemPartialError;
        break;
      }
      if (!isValidRate(it.rate)) {
        next.items = ta.job.itemPriceError;
        break;
      }
      if (!isValidQuantity(it.quantity)) {
        next.items = ta.job.itemQuantityError;
        break;
      }
    }
    return next;
  };

  const handleSave = async () => {
    const next = validate();
    setErrors(next);
    const firstBad = SECTION_ORDER.find((s) => next[s]);
    if (firstBad) {
      scrollToSection(firstBad);
      return;
    }

    const filledItems = items.filter((row) => row.description.trim() && row.rate.trim());
    try {
      const jobCard = await createJobCard.mutateAsync({
        customer_id: customerId as string,
        vehicle_id: vehicleId as string,
        job_type: resolveJobType(),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(km ? { km: Number(km) } : {}),
        items: filledItems.map((it) => ({
          item_type: it.item_type,
          description: it.description.trim(),
          quantity: Number(it.quantity),
          rate: it.rate.trim(),
        })),
      });

      if (jobCard.id.startsWith('local_')) {
        // Saved offline: there is no server record to open yet.
        Alert.alert(ta.job.savedOfflineTitle, ta.job.savedOfflineBody);
        navigation.popToTop();
        return;
      }
      navigation.replace('JobCardDetail', { jobCardId: jobCard.id });
    } catch (err) {
      setErrors({ form: apiErrorMessage(err, ta.job.saveFailed) });
    }
  };

  const customerCardName = selectedCustomer
    ? selectedCustomer.name
    : customerQuery.isLoading
      ? ta.common.loading
      : ta.job.selectedCustomerFallback;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView ref={scrollRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {isOffline ? (
          <Card style={styles.notice}>
            <TamilText variant="body2" color={Colors.textSecondary}>
              {ta.job.offlineNotice}
            </TamilText>
          </Card>
        ) : null}

        <Button label={ta.job.voiceButton} onPress={() => navigation.navigate('VoiceBilling')} variant="ghost" />

        <View onLayout={onSectionLayout('customer')}>
          <TamilText variant="heading2" style={styles.sectionTitle}>
            {ta.job.customer}
          </TamilText>
          {customerId ? (
            <Card style={styles.itemCard}>
              <TamilText variant="body1">{customerCardName}</TamilText>
              {selectedCustomer ? (
                <TamilText variant="caption" color={Colors.textSecondary}>
                  {selectedCustomer.phone}
                </TamilText>
              ) : null}
              <Button label={ta.job.changeCustomer} onPress={clearCustomer} variant="ghost" />
            </Card>
          ) : (
            <>
              <TextField label={ta.customer.search} value={search} onChangeText={setSearch} />
              {customers.slice(0, 8).map((c) => (
                <Pressable key={c.id} onPress={() => pickCustomer(c.id)}>
                  <Card style={styles.itemCard}>
                    <TamilText variant="body1">{c.name}</TamilText>
                    <TamilText variant="caption" color={Colors.textSecondary}>
                      {c.phone}
                    </TamilText>
                  </Card>
                </Pressable>
              ))}
              {customersQuery.isFetching ? (
                <TamilText variant="caption" color={Colors.textSecondary}>
                  {ta.common.loading}
                </TamilText>
              ) : null}
              {customersQuery.isError ? (
                <>
                  <TamilText variant="body2" color={Colors.error} style={styles.fieldError}>
                    {ta.job.loadFailed}
                  </TamilText>
                  <Button label={ta.common.retry} onPress={() => customersQuery.refetch()} variant="secondary" />
                </>
              ) : null}
              {!customersQuery.isFetching && !customersQuery.isError && customers.length === 0 && debouncedSearch.trim() ? (
                <TamilText variant="body2" color={Colors.textSecondary}>
                  {ta.job.searchNoResult}
                </TamilText>
              ) : null}
              <Button
                label={ta.customer.newWithVehicle}
                onPress={() => navigation.navigate('NewCustomer', { returnToJob: true })}
                variant="secondary"
                fullWidth
                disabled={isOffline}
                style={styles.newCustomerButton}
              />
            </>
          )}
          <FieldError message={errors.customer} />
        </View>

        {customerId ? (
          <View onLayout={onSectionLayout('vehicle')}>
            <TamilText variant="heading2" style={styles.sectionTitle}>
              {ta.job.vehicle}
            </TamilText>
            {vehiclesQuery.isLoading ? (
              <TamilText variant="body2" color={Colors.textSecondary}>
                {ta.common.loading}
              </TamilText>
            ) : null}
            {vehicleList.map((v) => {
              const selected = v.id === vehicleId;
              return (
                <Pressable
                  key={v.id}
                  onPress={() => {
                    setVehicleId(v.id);
                    setErrors((prev) => ({ ...prev, vehicle: undefined }));
                  }}
                >
                  <Card style={[styles.itemCard, selected && styles.selectedBorder]}>
                    <TamilText variant="body1">{selected ? `✓ ${v.vehicleNumber}` : v.vehicleNumber}</TamilText>
                    <TamilText variant="caption" color={Colors.textSecondary}>
                      {v.make} {v.model}
                    </TamilText>
                  </Card>
                </Pressable>
              );
            })}
            {vehiclesQuery.isError ? (
              <>
                <TamilText variant="body2" color={Colors.error} style={styles.fieldError}>
                  {vehicleLoadMessage}
                </TamilText>
                <Button label={ta.common.retry} onPress={() => vehiclesQuery.refetch()} variant="secondary" />
              </>
            ) : null}
            {!vehiclesQuery.isLoading && !vehiclesQuery.isError && vehicleList.length === 0 ? (
              <TamilText variant="body2" color={Colors.textSecondary}>
                {ta.job.noVehicles}
              </TamilText>
            ) : null}
            <Button
              label={ta.customer.newVehicle}
              onPress={() => navigation.navigate('NewVehicle', { customerId })}
              variant="ghost"
              disabled={isOffline}
            />
            <FieldError message={errors.vehicle} />
          </View>
        ) : null}

        <View onLayout={onSectionLayout('jobType')}>
          <TamilText variant="heading2" style={styles.sectionTitle}>
            {ta.job.jobType}
          </TamilText>
          <View style={styles.chipRow}>
            {JOB_TYPE_CHIPS.map((c) => (
              <Chip
                key={c.key}
                label={c.label}
                selected={jobTypeKey === c.key}
                onPress={() => {
                  setJobTypeKey(c.key);
                  setErrors((prev) => ({ ...prev, jobType: undefined }));
                }}
              />
            ))}
          </View>
          {jobTypeKey === 'other' ? (
            <TextField label={ta.job.jobType} value={otherJobType} onChangeText={setOtherJobType} placeholder={ta.job.otherPlaceholder} />
          ) : null}
          <FieldError message={errors.jobType} />
        </View>

        <TextField label={ta.job.notes} value={notes} onChangeText={setNotes} multiline />
        <TextField
          label={ta.job.km}
          value={km}
          onChangeText={(t) => setKm(t.replace(/\D/g, '').slice(0, 7))}
          keyboardType="number-pad"
        />

        <View onLayout={onSectionLayout('items')}>
          <TamilText variant="heading2" style={styles.sectionTitle}>
            {ta.job.items}
          </TamilText>
          <TamilText variant="caption" color={Colors.textSecondary} style={styles.hint}>
            {ta.job.itemsHint}
          </TamilText>
          {items.map((item, index) => (
            <Card key={index} style={styles.itemCard}>
              <View style={styles.chipRow}>
                <Chip label={ta.job.labour} selected={item.item_type === 'labour'} onPress={() => updateItem(index, { item_type: 'labour' })} />
                <Chip label={ta.job.part} selected={item.item_type === 'part'} onPress={() => updateItem(index, { item_type: 'part' })} />
              </View>
              <TextField
                label={ta.job.itemDescription}
                value={item.description}
                onChangeText={(t) => updateItem(index, { description: t })}
                placeholder={ta.job.itemExample}
              />
              <View style={styles.itemRow}>
                <View style={styles.itemRowField}>
                  <TextField
                    label={ta.job.itemQuantity}
                    value={item.quantity}
                    onChangeText={(t) => updateItem(index, { quantity: t })}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={styles.itemRowField}>
                  <TextField
                    label={ta.job.itemPrice}
                    value={item.rate}
                    onChangeText={(t) => updateItem(index, { rate: t })}
                    keyboardType="decimal-pad"
                  />
                </View>
              </View>
              <Button label={ta.common.remove} onPress={() => removeItem(index)} variant="ghost" />
            </Card>
          ))}
          <Button label={ta.job.addItem} onPress={() => setItems((prev) => [...prev, emptyItem()])} variant="ghost" style={styles.addItemButton} />
          <FieldError message={errors.items} />
        </View>

        <FieldError message={errors.form} />
        <Button label={ta.job.save} onPress={handleSave} loading={createJobCard.isPending} fullWidth />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md },
  notice: { marginBottom: Spacing.md, backgroundColor: Colors.surfaceTint },
  sectionTitle: { marginVertical: Spacing.sm },
  hint: { marginBottom: Spacing.sm },
  itemCard: { marginBottom: Spacing.sm },
  selectedBorder: { borderWidth: 2, borderColor: Colors.primary },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap' },
  itemRow: { flexDirection: 'row', gap: Spacing.sm },
  itemRowField: { flex: 1 },
  addItemButton: { marginBottom: Spacing.sm },
  newCustomerButton: { marginTop: Spacing.sm },
  fieldError: { marginBottom: Spacing.sm },
});
