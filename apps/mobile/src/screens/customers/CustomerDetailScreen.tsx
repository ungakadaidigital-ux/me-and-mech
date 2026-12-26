import React from 'react';
import { View, StyleSheet, ScrollView, Pressable, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, Card, LoadingSkeleton } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { ta } from '../../i18n/ta';
import { useCustomer } from '../../api/hooks/useCustomers';
import { useVehiclesForCustomer } from '../../api/hooks/useVehicles';

export function CustomerDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<any>();
  const { customerId } = route.params;

  const { data: customer, isLoading: customerLoading } = useCustomer(customerId);
  const { data: vehicles, isLoading: vehiclesLoading } = useVehiclesForCustomer(customerId);

  const callCustomer = () => {
    if (customer?.phone) Linking.openURL(`tel:${customer.phone}`).catch(() => undefined);
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        {customerLoading ? (
          <LoadingSkeleton width="60%" height={28} />
        ) : (
          <>
            <TamilText variant="heading1">{customer?.name}</TamilText>
            <View style={styles.phoneRow}>
              <TamilText variant="body2" color={Colors.textSecondary}>
                {customer?.phone}
              </TamilText>
              <Button label={ta.common.call} onPress={callCustomer} variant="ghost" />
            </View>
          </>
        )}

        <Button
          label={ta.customer.newJob}
          onPress={() => navigation.navigate('NewJobCard', { customerId })}
          fullWidth
          style={styles.newJobButton}
        />

        <TamilText variant="heading2" style={styles.sectionTitle}>
          {ta.customer.vehicles}
        </TamilText>
        {vehiclesLoading ? (
          <LoadingSkeleton width="100%" height={60} />
        ) : vehicles && vehicles.length > 0 ? (
          vehicles.map((vehicle) => (
            <Pressable
              key={vehicle.id}
              onPress={() => navigation.navigate('NewJobCard', { customerId, vehicleId: vehicle.id })}
            >
              <Card style={styles.vehicleCard}>
                <TamilText variant="body1">{vehicle.vehicleNumber}</TamilText>
                <TamilText variant="caption" color={Colors.textSecondary}>
                  {vehicle.make} {vehicle.model}
                </TamilText>
              </Card>
            </Pressable>
          ))
        ) : (
          <TamilText variant="body2" color={Colors.textSecondary}>
            {ta.customer.noVehicles}
          </TamilText>
        )}
        <Button
          label={ta.customer.newVehicle}
          onPress={() => navigation.navigate('NewVehicle', { customerId })}
          variant="secondary"
          fullWidth
          style={styles.addVehicleButton}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md },
  phoneRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: Spacing.sm },
  newJobButton: { marginBottom: Spacing.md },
  sectionTitle: { marginBottom: Spacing.sm },
  vehicleCard: { marginBottom: Spacing.sm },
  addVehicleButton: { marginTop: Spacing.sm },
});
