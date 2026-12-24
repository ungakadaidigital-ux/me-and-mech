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
import { ta, type JobStatusKey } from '../../../i18n/ta';


export function DashboardScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { isOffline } = useNetworkStatus();
  const { data: workshop, isLoading: workshopLoading, refetch: refetchWorkshop } = useWorkshop();
  const { data: jobCards, isLoading: jobsLoading, refetch: refetchJobs } = useJobCards();
  const { data: revenue, refetch: refetchRevenue } = useRevenueReport(30);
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
  const pendingInvoices = jobCards?.items.filter((j) => j.status === 'invoiced').length ?? 0;
  const recentJobs = jobCards?.items.slice(0, 5) ?? [];

  const onRefresh = () => {
    refetchWorkshop();
    refetchJobs();
    refetchRevenue();
  };

  const getStatusLabel = (status: string) => {
    if (status in ta.status) {
      return ta.status[status as JobStatusKey];
    }
    return status;
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <OfflineBanner visible={isOffline} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={false} onRefresh={onRefresh} />}
      >
        <View style={styles.headerBlock}>
          <TamilText variant="caption" color={Colors.textSecondary}>
            {ta.brand.name} · {ta.brand.product}
          </TamilText>
          {workshopLoading ? (
            <LoadingSkeleton width="70%" height={28} />
          ) : (
            <>
              <TamilText variant="heading1" style={styles.greeting}>
                {ta.home.greeting(workshop?.ownerName ?? '')}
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
              {ta.home.trialBanner}
            </TamilText>
          </Card>
        )}

        {pendingCount > 0 && (
          <Card style={styles.syncCard}>
            <TamilText variant="caption" color={Colors.warning}>
              {pendingCount} மாற்றங்கள் இணையத்தில் சேரக் காத்திருக்கின்றன
            </TamilText>
          </Card>
        )}

        <View style={styles.statsRow}>
          <Card style={styles.statCard}>
            <TamilText variant="caption" color={Colors.textSecondary}>
              {ta.home.pendingBills}
            </TamilText>
            {jobsLoading ? (
              <LoadingSkeleton width={60} height={24} />
            ) : (
              <TamilText variant="heading2">{pendingInvoices}</TamilText>
            )}
          </Card>
          <Card style={styles.statCard}>
            <TamilText variant="caption" color={Colors.textSecondary}>
              {ta.home.revenue30Days}
            </TamilText>
            {revenue ? (
              <AmountDisplay amount={revenue.paidCount * 500} size="small" />
            ) : (
              <LoadingSkeleton width={60} height={24} />
            )}
          </Card>
        </View>

        <Button
          label={ta.home.newJobCard}
          onPress={() => navigation.navigate('NewJobCard')}
          fullWidth
          style={styles.newJobButton}
        />

        <TamilText variant="heading2" style={styles.sectionTitle}>
          {ta.home.recentJobs}
        </TamilText>
        {jobsLoading ? (
          <LoadingSkeleton width="100%" height={80} />
        ) : recentJobs.length === 0 ? (
          <Card style={styles.emptyCard}>
            <TamilText variant="body2" color={Colors.textSecondary} style={styles.emptyText}>
              {ta.home.noRecentJobs}
            </TamilText>
            <Button
              label={ta.home.newCustomerVehicle}
              onPress={() => navigation.navigate('NewJobCard')}
              fullWidth
            />
          </Card>
        ) : (
          recentJobs.map((job) => (
            <Card key={job.id} style={styles.jobCard}>
              <TamilText variant="body1">{job.jobType}</TamilText>
              <TamilText variant="caption" color={Colors.textSecondary}>
                {getStatusLabel(job.status)}
              </TamilText>
            </Card>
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
  jobCard: { marginBottom: Spacing.sm },
});
