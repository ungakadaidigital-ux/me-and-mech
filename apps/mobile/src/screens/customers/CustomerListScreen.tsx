import React, { useState } from 'react';
import { StyleSheet, ScrollView, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, TextField, Card } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { useCustomers } from '../../api/hooks/useCustomers';

function toList(data: unknown): any[] {
  if (Array.isArray(data)) return data;
  const d = data as any;
  return d?.items ?? d?.data ?? d?.results ?? [];
}

export function CustomerListScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [search, setSearch] = useState('');
  const { data } = useCustomers(search.trim() || undefined);
  const customers = toList(data);

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TextField label="தேடு (பெயர் / எண்)" value={search} onChangeText={setSearch} />
        <Button label="+ புதிய வாடிக்கையாளர்" onPress={() => navigation.navigate('NewCustomer')} fullWidth />
        {customers.length === 0 ? (
          <TamilText variant="body2" style={styles.empty}>
            வாடிக்கையாளர்கள் இல்லை
          </TamilText>
        ) : null}
        {customers.map((c) => (
          <Pressable key={c.id} onPress={() => navigation.navigate('CustomerDetail', { customerId: c.id })}>
            <Card style={styles.card}>
              <TamilText variant="body2">{`${c.name} (${c.phone})`}</TamilText>
            </Card>
          </Pressable>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md },
  card: { marginTop: Spacing.sm },
  empty: { marginTop: Spacing.md, color: Colors.textSecondary },
});
