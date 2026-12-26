import React, { useState } from 'react';
import { StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, TextField } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { ta } from '../../i18n/ta';
import { ApiError } from '../../api/client';
import { apiErrorMessage } from '../../api/error-messages';
import { useCreateVehicle } from '../../api/hooks/useVehicles';
import { useNetworkStatus } from '../../offline/useNetworkStatus';
import { canonicalVehicleNumber, vehicleNumberStatus } from '../../utils/vehicle-number';

export function NewVehicleScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<any>();
  const { customerId } = route.params as { customerId: string };
  const { isOffline } = useNetworkStatus();
  const createVehicle = useCreateVehicle();

  const [number, setNumber] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [numberError, setNumberError] = useState<string | undefined>();
  const [numberWarning, setNumberWarning] = useState<string | undefined>();
  const [confirmedUnusual, setConfirmedUnusual] = useState(false);
  const [formError, setFormError] = useState<string | undefined>();

  // Any edit clears the old error/warning, so a corrected number never stays flagged.
  const onNumberChange = (text: string) => {
    setNumber(canonicalVehicleNumber(text));
    setNumberError(undefined);
    setNumberWarning(undefined);
    setConfirmedUnusual(false);
    setFormError(undefined);
  };

  const handleSave = async () => {
    setFormError(undefined);
    const canonical = canonicalVehicleNumber(number);
    const status = vehicleNumberStatus(canonical);

    if (status === 'empty') {
      setNumberError(ta.vehicle.numberRequired);
      return;
    }
    if (status === 'invalid') {
      setNumberError(ta.vehicle.numberInvalid);
      return;
    }
    if (status === 'unusual' && !confirmedUnusual) {
      // First press: warn. Pressing "save" again with the same number saves it.
      setNumberWarning(ta.vehicle.numberUnusual);
      setConfirmedUnusual(true);
      return;
    }

    try {
      await createVehicle.mutateAsync({
        customer_id: customerId,
        vehicle_number: canonical,
        make: make.trim() || undefined,
        model: model.trim() || undefined,
      });
      navigation.goBack();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ERR_VALIDATION_FAILED') {
        setNumberError(ta.vehicle.numberInvalid);
      } else {
        setFormError(apiErrorMessage(err, ta.customer.vehicleSaveFailed));
      }
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TextField
          label={ta.vehicle.number}
          value={number}
          onChangeText={onNumberChange}
          placeholder={ta.vehicle.numberHint}
          maxLength={12}
          error={numberError}
        />
        {numberWarning ? (
          <TamilText variant="body2" color={Colors.warning} style={styles.message}>
            {numberWarning}
          </TamilText>
        ) : null}

        <TextField
          label={ta.vehicle.make}
          value={make}
          onChangeText={setMake}
          placeholder={ta.vehicle.makePlaceholder}
          maxLength={40}
        />
        <TextField
          label={ta.vehicle.model}
          value={model}
          onChangeText={setModel}
          placeholder={ta.vehicle.modelPlaceholder}
          maxLength={40}
        />

        {formError ? (
          <TamilText variant="body2" color={Colors.error} style={styles.message}>
            {formError}
          </TamilText>
        ) : null}
        {isOffline ? (
          <TamilText variant="body2" color={Colors.textSecondary} style={styles.message}>
            {ta.vehicle.needsInternet}
          </TamilText>
        ) : null}

        <Button label={ta.common.save} onPress={handleSave} loading={createVehicle.isPending} disabled={isOffline} fullWidth />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md },
  message: { marginBottom: Spacing.md },
});
