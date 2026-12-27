import React, { useEffect } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, Card, AmountDisplay, LoadingSkeleton, OfflineBanner } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { useWorkshop, useRevenueReport, useRegisterPushToken } from '../../api/hooks/useWorkshop';
import { useJobCards } from '../../api/hooks/useJobCards';
import { useNetworkStatus } from '../../offline/useNetworkStatus';
import { getPendingCount } from '../../offline/sync';
import { getPushToken } from '../../push/registerPush';
import { JobCardRow } from '../jobs/JobCardRow';

const UI_TEXT = {
  brandLine: 'Me & Mech · Workshop OS',
  greeting: (ownerName: string) => `வணக்கம், ${ownerName}`,
  trialBanner: '30 நாள் சிறப்பு இலவச அனுபவம் — எல்லா வசதிகளையும் பயன்படுத்துங்கள்',
  pendingSync: (count: number) => `${count} மாற்றங்கள் இணையத்தில் சேரக் காத்திருக்கின்றன`,
  pendingBills: 'நிலுவை பில்கள்',
  billsUnit: 'பில்',
  revenue30Days: '30 நாள் வருமானம்',
  newJobCard: '+ புதிய வேலை அட்டை',
  recentJobs: 'சமீபத்திய வேலைகள்',
  noRecentJobs: 'இன்னும் வேலைகள் இல்லை',
  newCustomerVehicle: '+ புதிய வாடிக்கையாளர் / வண்டி',
  unavailable: '—',
} as const;

export function DashboardScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { isOffline } = useNetworkStatus();
  const { data: workshop, isLoading: workshopLoading, refetch: refetchWorkshop } = useWorkshop();
  const { data: jobCards, isLoading: jobsLoading, refetch: refetchJobs } = useJobCards();
  const { data: revenue, isError: revenueError, refetch: refetchRevenue } = useRevenueReport(30);
  const registerPushToken = useRegisterPushToken();

  useEffect(() => {
    // Register for push once per app session — PKG-032's engagement
    // triggers (pending-payment alert, daily summary) are useless without
    // a token on file. Silently no-ops on simulators/permission-denied.
    getPushToken().then((token) => {
      if (token) registerPushToken.mutate(token);
    });
  }, []);

  const pendingCount = getPendingCount();
  const recentJobs = jobCards?.items.slice(0, 5) ?? [];

  const onRefresh = () => {
    refetchWorkshop();
    refetchJobs();
    refetchRevenue();
  };

  // The numbers come from the server (real invoice totals). Until they arrive show a skeleton,
  // and if they cannot be loaded show a dash instead of a spinner that never ends.
  const moneyLoading = !revenue && !revenueError;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <OfflineBanner visible={isOffline} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={false} onRefresh={onRefresh} />}
      >
        <View style={styles.headerBlock}>
          <TamilText variant="caption" color={Colors.textSecondary}>
            {UI_TEXT.brandLine}
          </TamilText>
          {workshopLoading ? (
            <LoadingSkeleton width="70%" height={28} />
          ) : (
            <>
              <TamilText variant="heading1" style={styles.greeting}>
                {UI_TEXT.greeting(workshop?.ownerName ?? '')}
              </TamilText>
              {workshop?.shopName ? (
                <TamilText variant="body2" color={Colors.textSecondary}>
                  {workshop.shopName}
                </TamilText>
              ) : null}
            </>
          )}
        </View>

        {workshop?.subscriptionStatus === 'trial' && (
          <Card style={styles.trialCard}>
            <TamilText variant="body2" color={Colors.primaryDark}>
              {UI_TEXT.trialBanner}
            </TamilText>
          </Card>
        )}

        {pendingCount > 0 && (
          <Card style={styles.syncCard}>
            <TamilText variant="caption" color={Colors.warning}>
              {UI_TEXT.pendingSync(pendingCount)}
            </TamilText>
          </Card>
        )}

        <View style={styles.statsRow}>
          <Card style={styles.statCard}>
            <TamilText variant="caption" color={Colors.textSecondary}>
              {UI_TEXT.pendingBills}
            </TamilText>
            {moneyLoading ? (
              <LoadingSkeleton width={60} height={24} />
            ) : revenue ? (
              <>
                <TamilText variant="heading2">
                  {revenue.pendingCount} {UI_TEXT.billsUnit}
                </TamilText>
                {revenue.pendingAmount !== undefined ? (
                  <AmountDisplay amount={revenue.pendingAmount} size="small" color={Colors.warning} />
                ) : null}
              </>
            ) : (
              <TamilText variant="heading2">{UI_TEXT.unavailable}</TamilText>
            )}
          </Card>
          <Card style={styles.statCard}>
            <TamilText variant="caption" color={Colors.textSecondary}>
              {UI_TEXT.revenue30Days}
            </TamilText>
            {moneyLoading ? (
              <LoadingSkeleton width={60} height={24} />
            ) : revenue?.revenueAmount !== undefined ? (
              <AmountDisplay amount={revenue.revenueAmount} size="small" />
            ) : (
              <TamilText variant="heading2">{UI_TEXT.unavailable}</TamilText>
            )}
          </Card>
        </View>

        <Button
          label={UI_TEXT.newJobCard}
          onPress={() => navigation.navigate('NewJobCard')}
          fullWidth
          style={styles.newJobButton}
        />

        <TamilText variant="heading2" style={styles.sectionTitle}>
          {UI_TEXT.recentJobs}
        </TamilText>
        {jobsLoading ? (
          <LoadingSkeleton width="100%" height={80} />
        ) : recentJobs.length === 0 ? (
          <Card style={styles.emptyCard}>
            <TamilText variant="body2" color={Colors.textSecondary} style={styles.emptyText}>
              {UI_TEXT.noRecentJobs}
            </TamilText>
            <Button
              label={UI_TEXT.newCustomerVehicle}
              onPress={() => navigation.navigate('NewJobCard')}
              fullWidth
            />
          </Card>
        ) : (
          recentJobs.map((job) => (
            <JobCardRow key={job.id} job={job} onPress={() => navigation.navigate('JobCardDetail', { jobCardId: job.id })} />
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md, paddingBottom: Spacing.xl },
  headerBlock: { marginBottom: Spacing.md },
  greeting: { marginTop: 2 },
  trialCard: { backgroundColor: '#FFF3E0', marginBottom: Spacing.sm },
  syncCard: { backgroundColor: '#FFF8E1', marginBottom: Spacing.sm },
  statsRow: { flexDirection: 'row', gap: Spacing.sm, marginVertical: Spacing.md },
  statCard: { flex: 1 },
  newJobButton: { marginBottom: Spacing.lg },
  sectionTitle: { marginBottom: Spacing.sm },
  emptyCard: { marginBottom: Spacing.sm, gap: Spacing.sm },
  emptyText: { marginBottom: Spacing.xs },
});
