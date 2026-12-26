import React, { useState } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, TextField, Card } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { ta } from '../../i18n/ta';
import { ApiError } from '../../api/client';
import { apiErrorMessage } from '../../api/error-messages';
import { useCreateCustomer } from '../../api/hooks/useCustomers';
import { useCreateVehicle } from '../../api/hooks/useVehicles';

interface FormErrors {
  name?: string;
  phone?: string;
  vehicle?: string;
  form?: string;
}

interface ExistingCustomer {
  id: string;
  name?: string;
}

/** The backend's 409 carries the already-registered customer in details.existingCustomer. */
function readExistingCustomer(details: unknown): ExistingCustomer | undefined {
  const d = details as { existingCustomer?: { id?: unknown; name?: unknown } } | null | undefined;
  const existing = d?.existingCustomer;
  if (!existing || typeof existing.id !== 'string') return undefined;
  return { id: existing.id, name: typeof existing.name === 'string' ? existing.name : undefined };
}

export function NewCustomerScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'NewCustomer'>>();
  const returnToJob = route.params?.returnToJob === true;

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [existing, setExisting] = useState<ExistingCustomer | undefined>();
  // Once the customer exists, a retry (e.g. after the vehicle step failed) must not create it again.
  const [createdCustomerId, setCreatedCustomerId] = useState<string | undefined>();

  const createCustomer = useCreateCustomer();
  const createVehicle = useCreateVehicle();
  const saving = createCustomer.isPending || createVehicle.isPending;

  const finish = (customerId: string, vehicleId?: string) => {
    if (returnToJob) {
      navigation.navigate('NewJobCard', { customerId, vehicleId });
    } else {
      navigation.replace('CustomerDetail', { customerId });
    }
  };

  const handleSave = async () => {
    setExisting(undefined);
    const next: FormErrors = {};
    if (!name.trim()) next.name = ta.customer.nameRequired;
    if (!/^[6-9]\d{9}$/.test(phone)) next.phone = ta.customer.phoneInvalid;
    const plate = vehicleNumber.trim();
    if (plate && plate.length < 6) next.vehicle = ta.customer.vehicleNumberInvalid;
    setErrors(next);
    if (next.name || next.phone || next.vehicle) return;

    let customerId = createdCustomerId;
    if (!customerId) {
      try {
        const customer = await createCustomer.mutateAsync({ name: name.trim(), phone, city: city.trim() || undefined });
        customerId = customer.id;
        setCreatedCustomerId(customer.id);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ERR_DUPLICATE_PHONE') {
          const found = readExistingCustomer(err.details);
          if (found) {
            setExisting(found);
            setErrors({ phone: ta.customer.duplicatePhone });
            return;
          }
        }
        setErrors({ form: apiErrorMessage(err, ta.customer.saveFailed) });
        return;
      }
    }

    let vehicleId: string | undefined;
    if (plate) {
      try {
        const vehicle = await createVehicle.mutateAsync({
          customer_id: customerId,
          vehicle_number: plate,
          make: make.trim() || undefined,
          model: model.trim() || undefined,
        });
        vehicleId = vehicle.id;
      } catch (err) {
        const isValidation = err instanceof ApiError && err.code === 'ERR_VALIDATION_FAILED';
        setErrors({
          vehicle: isValidation ? ta.customer.vehicleNumberInvalid : apiErrorMessage(err, ta.customer.vehicleSaveFailed),
          form: ta.customer.savedButVehicleFailed,
        });
        return;
      }
    }

    finish(customerId, vehicleId);
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TextField
          label={ta.customer.name}
          value={name}
          onChangeText={setName}
          placeholder={ta.customer.namePlaceholder}
          error={errors.name}
        />
        <TextField
          label={ta.customer.phone}
          value={phone}
          onChangeText={(t) => setPhone(t.replace(/\D/g, '').slice(0, 10))}
          keyboardType="number-pad"
          maxLength={10}
          error={errors.phone}
        />

        {existing ? (
          <Card style={styles.existingCard}>
            <TamilText variant="body2" color={Colors.textSecondary}>
              {ta.customer.existingHint}
            </TamilText>
            {existing.name ? <TamilText variant="body1">{existing.name}</TamilText> : null}
            <Button
              label={returnToJob ? ta.customer.useExisting : ta.customer.openExisting}
              onPress={() => finish(existing.id)}
              fullWidth
              style={styles.existingButton}
            />
          </Card>
        ) : null}

        <TextField label={ta.customer.city} value={city} onChangeText={setCity} />

        <TamilText variant="heading2" style={styles.sectionTitle}>
          {ta.customer.vehicleSection}
        </TamilText>
        <TextField
          label={ta.customer.vehicleNumber}
          value={vehicleNumber}
          onChangeText={(t) => setVehicleNumber(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12))}
          placeholder={ta.customer.vehicleNumberHint}
          error={errors.vehicle}
        />
        <View style={styles.row}>
          <View style={styles.rowField}>
            <TextField label={ta.customer.make} value={make} onChangeText={setMake} placeholder={ta.customer.makePlaceholder} />
          </View>
          <View style={styles.rowField}>
            <TextField label={ta.customer.model} value={model} onChangeText={setModel} placeholder={ta.customer.modelPlaceholder} />
          </View>
        </View>

        {errors.form ? (
          <TamilText variant="body2" color={Colors.error} style={styles.error}>
            {errors.form}
          </TamilText>
        ) : null}
        <Button label={ta.common.save} onPress={handleSave} loading={saving} fullWidth />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md },
  sectionTitle: { marginVertical: Spacing.sm },
  row: { flexDirection: 'row', gap: Spacing.sm },
  rowField: { flex: 1 },
  error: { marginBottom: Spacing.md },
  existingCard: { marginBottom: Spacing.md },
  existingButton: { marginTop: Spacing.sm },
});
