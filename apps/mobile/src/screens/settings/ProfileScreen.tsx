import React, { useState, useEffect } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TamilText, Button, TextField, Card } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { useWorkshop, useUpdateWorkshop } from '../../api/hooks/useWorkshop';

export function ProfileScreen() {
  const { data: workshop } = useWorkshop();
  const updateWorkshop = useUpdateWorkshop();
  const [shopName, setShopName] = useState('');
  const [address, setAddress] = useState('');
  const [upiId, setUpiId] = useState('');
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | undefined>();

  useEffect(() => {
    if (workshop) {
      setShopName(workshop.shopName);
      setAddress(workshop.address ?? '');
      setUpiId(workshop.upiId ?? '');
    }
  }, [workshop]);

  const handleSave = async () => {
    setMessage(undefined);
    try {
      await updateWorkshop.mutateAsync({
        shop_name: shopName.trim(),
        address: address.trim(),
        upi_id: upiId.trim(),
      });
      setMessage({ type: 'ok', text: 'சேமிக்கப்பட்டது' });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'சேமிக்க முடியவில்லை' });
    }
  };

  const showOneTimeOffer = workshop?.subscriptionStatus === 'trial' && !workshop?.offerShown;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {showOneTimeOffer && (
          <Card style={styles.offerCard}>
            <TamilText variant="body1" color="#FFFFFF">
              🎁 1 மாதம் இலவசம் — இந்த offer உங்களுக்கு மட்டுமே
            </TamilText>
          </Card>
        )}

        <TextField label="கடை பெயர்" value={shopName} onChangeText={setShopName} />
        <TextField label="முகவரி" value={address} onChangeText={setAddress} multiline />
        <TextField label="UPI ID" value={upiId} onChangeText={setUpiId} placeholder="yourname@upi" />

        {message ? (
          <TamilText
            variant="body2"
            color={message.type === 'ok' ? Colors.primary : Colors.error}
            style={styles.message}
          >
            {message.text}
          </TamilText>
        ) : null}

        <Button label="சேமி" onPress={handleSave} loading={updateWorkshop.isPending} fullWidth />

        <View style={styles.subscriptionInfo}>
          <TamilText variant="caption" color={Colors.textSecondary}>
            Subscription: {workshop?.subscriptionStatus}
          </TamilText>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md },
  offerCard: { backgroundColor: Colors.primary, marginBottom: Spacing.md, alignItems: 'center' },
  message: { marginBottom: Spacing.md },
  subscriptionInfo: { marginTop: Spacing.md, alignItems: 'center' },
});
