import React, { useState } from 'react';
import { View, StyleSheet, ScrollView, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, TextField, Card } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { useCreateJobCard } from '../../api/hooks/useJobCards';
import { useCustomers } from '../../api/hooks/useCustomers';
import { useVehiclesForCustomer } from '../../api/hooks/useVehicles';

interface LineItemDraft {
  item_type: 'labour' | 'part';
  description: string;
  quantity: string;
  rate: string;
}

function toList(data: unknown): any[] {
  if (Array.isArray(data)) return data;
  const d = data as any;
  return d?.items ?? d?.data ?? d?.results ?? [];
}

export function NewJobCardScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<any>();

  const [customerId, setCustomerId] = useState<string | undefined>(route.params?.customerId);
  const [vehicleId, setVehicleId] = useState<string | undefined>(route.params?.vehicleId);
  const [search, setSearch] = useState('');
  const [jobType, setJobType] = useState('');
  const [items, setItems] = useState<LineItemDraft[]>([{ item_type: 'labour', description: '', quantity: '1', rate: '' }]);
  const [error, setError] = useState<string | undefined>();

  const createJobCard = useCreateJobCard();
  const customersQuery = useCustomers(search.trim() || undefined);
  const vehiclesQuery = useVehiclesForCustomer(customerId);

  const customers = toList(customersQuery.data);
  const vehicles = toList(vehiclesQuery.data);
  const selectedCustomer = customers.find((c) => c.id === customerId);

  const updateItem = (index: number, patch: Partial<LineItemDraft>) => {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  };
  const addItem = () => setItems((prev) => [...prev, { item_type: 'labour', description: '', quantity: '1', rate: '' }]);

  const pickCustomer = (id: string) => {
    setCustomerId(id);
    setVehicleId(undefined);
  };
  const clearCustomer = () => {
    setCustomerId(undefined);
    setVehicleId(undefined);
  };

  const handleSave = async () => {
    setError(undefined);
    if (!customerId) {
      setError('வாடிக்கையாளரைத் தேர்ந்தெடுக்கவும்');
      return;
    }
    if (!vehicleId) {
      setError('வண்டியைத் தேர்ந்தெடுக்கவும்');
      return;
    }
    if (!jobType.trim()) {
      setError('வேலை வகையை உள்ளிடவும்');
      return;
    }
    const validItems = items.filter((it) => it.description.trim() && it.rate.trim());
    if (validItems.length === 0) {
      setError('குறைந்தபட்சம் ஒரு பொருள் / சேவை வேண்டும்');
      return;
    }

    try {
      const jobCard = await createJobCard.mutateAsync({
        customer_id: customerId,
        vehicle_id: vehicleId,
        job_type: jobType.trim(),
        items: validItems.map((it) => ({
          item_type: it.item_type,
          description: it.description.trim(),
          quantity: Number(it.quantity) || 1,
          rate: it.rate.trim(),
        })),
      });
      navigation.replace('JobCardDetail', { jobCardId: jobCard.id });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'வேலை அட்டை உருவாக்க முடியவில்லை');
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Button label="🎙️ குரலில் சொல்லுங்கள்" onPress={() => navigation.navigate('VoiceBilling')} variant="ghost" />
          <TamilText variant="heading2" style={styles.sectionTitle}>
          வாடிக்கையாளர்
        </TamilText>
        {customerId ? (
          <Card style={styles.selectedCard}>
            <TamilText variant="body2">
              {selectedCustomer ? `${selectedCustomer.name} (${selectedCustomer.phone})` : 'தேர்ந்தெடுக்கப்பட்டது'}
            </TamilText>
            <Button label="மாற்று" onPress={clearCustomer} variant="ghost" />
          </Card>
        ) : (
          <>
            <TextField label="தேடு (பெயர் / எண்)" value={search} onChangeText={setSearch} />
            {customers.slice(0, 8).map((c) => (
              <Pressable key={c.id} onPress={() => pickCustomer(c.id)}>
                <Card style={styles.itemCard}>
                  <TamilText variant="body2">{`${c.name} (${c.phone})`}</TamilText>
                </Card>
              </Pressable>
            ))}
            <Button label="+ புதிய வாடிக்கையாளர்" onPress={() => navigation.navigate('NewCustomer')} variant="ghost" />
          </>
        )}

        {customerId ? (
          <>
            <TamilText variant="heading2" style={styles.sectionTitle}>
              வண்டி
            </TamilText>
            {vehicles.map((v) => {
              const number = v.vehicleNumber ?? v.vehicle_number ?? '';
              const selected = v.id === vehicleId;
              return (
                <Pressable key={v.id} onPress={() => setVehicleId(v.id)}>
                  <Card style={[styles.itemCard, selected && styles.selectedBorder]}>
                    <TamilText variant="body2">{selected ? `✓ ${number}` : number}</TamilText>
                  </Card>
                </Pressable>
              );
            })}
            <Button label="+ புதிய வண்டி" onPress={() => navigation.navigate('NewVehicle', { customerId })} variant="ghost" />
          </>
        ) : null}

        <TextField label="வேலை வகை" value={jobType} onChangeText={setJobType} placeholder="பொது சேவை" />

        <TamilText variant="heading2" style={styles.sectionTitle}>
          பொருட்கள் / சேவைகள்
        </TamilText>
        {items.map((item, index) => (
          <Card key={index} style={styles.itemCard}>
            <TextField label="விவரம்" value={item.description} onChangeText={(t) => updateItem(index, { description: t })} placeholder="என்ஜின் ஆயில் மாற்றம்" />
            <View style={styles.itemRow}>
              <View style={styles.itemRowField}>
                <TextField label="எண்ணிக்கை" value={item.quantity} onChangeText={(t) => updateItem(index, { quantity: t })} keyboardType="numeric" />
              </View>
              <View style={styles.itemRowField}>
                <TextField label="விலை (₹)" value={item.rate} onChangeText={(t) => updateItem(index, { rate: t })} keyboardType="numeric" />
              </View>
            </View>
          </Card>
        ))}
        <Button label="+ இன்னொரு பொருள்" onPress={addItem} variant="ghost" style={styles.addItemButton} />

        {error ? (
          <TamilText variant="body2" color={Colors.error} style={styles.error}>
            {error}
          </TamilText>
        ) : null}

        <Button label="வேலை அட்டையைச் சேமி" onPress={handleSave} loading={createJobCard.isPending} fullWidth />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md },
  sectionTitle: { marginVertical: Spacing.sm },
  itemCard: { marginBottom: Spacing.sm },
  selectedCard: { marginBottom: Spacing.sm },
  selectedBorder: { borderWidth: 2, borderColor: Colors.primary },
  itemRow: { flexDirection: 'row', gap: Spacing.sm },
  itemRowField: { flex: 1 },
  addItemButton: { marginBottom: Spacing.md },
  error: { marginBottom: Spacing.md },
});
