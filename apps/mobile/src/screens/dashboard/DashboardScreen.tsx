import React, { useCallback, useEffect, useRef } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, Card, AmountDisplay, LoadingSkeleton, OfflineBanner } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { useWorkshop, useRegisterPushToken } from '../../api/hooks/useWorkshop';
import { useJobCards } from '../../api/hooks/useJobCards';
import { useDashboardSummary } from '../../api/hooks/useDashboard';
import { useNetworkStatus } from '../../offline/useNetworkStatus';
import { getPendingCount } from '../../offline/sync';
import { getPushToken } from '../../push/registerPush';
import { JobCardRow } from '../jobs/JobCardRow';

const UI_TEXT = {
  brandLine: 'Me & Mech · Workshop OS',
  trialBanner: '30 நாள் சிறப்பு இலவச அனுபவம் — எல்லா வசதிகளையும் பயன்படுத்துங்கள்',
  pendingSync: (count: number) => `${count} மாற்றங்கள் இணையத்தில் சேரக் காத்திருக்கின்றன`,
  todayJobs: 'இன்றைய வேலைகள்',
  openJobs: 'நிலுவையில் உள்ளவை',
  completedToday: 'இன்று முடிந்தவை',
  collectionToday: 'இன்றைய வசூல்',
  dues: 'வர வேண்டிய தொகை',
  billsUnit: 'பில்',
  newJobCard: '+ புதிய வேலை அட்டை',
  recentJobs: 'சமீபத்திய வேலை அட்டைகள்',
  noRecentJobs: 'இன்னும் வேலைகள் இல்லை',
  newCustomerVehicle: '+ புதிய வாடிக்கையாளர் / வண்டி',
  voiceHint: 'பேசி வேலை அட்டை உருவாக்கவும்',
  unavailable: '—',
} as const;

type Tone = 'normal' | 'warning' | 'highlight';

function MetricCard({ label, tone = 'normal', children }: { label: string; tone?: Tone; children: React.ReactNode }) {
  return (
    <Card style={[styles.metricCard, tone === 'warning' && styles.metricWarning, tone === 'highlight' && styles.metricHighlight]}>
      <TamilText variant="caption" color={tone === 'warning' ? Colors.warning : Colors.textSecondary}>
        {label}
      </TamilText>
      {children}
    </Card>
  );
}

export function DashboardScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { isOffline } = useNetworkStatus();
  const { data: workshop, isLoading: workshopLoading, refetch: refetchWorkshop } = useWorkshop();
  const { data: jobCards, isLoading: jobsLoading, refetch: refetchJobs } = useJobCards();
  const { data: summary, isError: summaryError, refetch: refetchSummary } = useDashboardSummary();
  const registerPushToken = useRegisterPushToken();

  useEffect(() => {
    // Register for push once per app session — PKG-032's engagement
    // triggers (pending-payment alert, daily summary) are useless without
    // a token on file. Silently no-ops on simulators/permission-denied.
    getPushToken().then((token) => {
      if (token) registerPushToken.mutate(token);
    });
  }, []);

  // Coming back to the home tab (e.g. after saving a job card) must show fresh numbers; the first
  // focus is skipped because the queries above already load on mount.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      refetchSummary();
      refetchJobs();
    }, [refetchSummary, refetchJobs]),
  );

  const pendingCount = getPendingCount();
  const recentJobs = jobCards?.items.slice(0, 5) ?? [];

  const onRefresh = () => {
    refetchWorkshop();
    refetchJobs();
    refetchSummary();
  };

  // Numbers come from the server. Until they arrive show a skeleton; if they cannot be loaded show a dash.
  const numbersLoading = !summary && !summaryError;
  const count = (value: number | undefined) => (value === undefined ? UI_TEXT.unavailable : String(value));

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <OfflineBanner visible={isOffline} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={false} onRefresh={onRefresh} />}
      >
        <Card style={styles.headerCard}>
          <TamilText variant="caption" color={Colors.primary}>
            {UI_TEXT.brandLine}
          </TamilText>
          {workshopLoading ? (
            <LoadingSkeleton width="70%" height={24} />
          ) : (
            <TamilText variant="heading2">{workshop?.shopName ?? ''}</TamilText>
          )}
        </Card>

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

        <View style={styles.grid}>
          <MetricCard label={UI_TEXT.todayJobs}>
            {numbersLoading ? <LoadingSkeleton width={40} height={28} /> : <TamilText variant="heading1">{count(summary?.todayJobs)}</TamilText>}
          </MetricCard>
          <MetricCard label={UI_TEXT.openJobs} tone="warning">
            {numbersLoading ? (
              <LoadingSkeleton width={40} height={28} />
            ) : (
              <TamilText variant="heading1" color={Colors.warning}>
                {count(summary?.openJobs)}
              </TamilText>
            )}
          </MetricCard>
          <MetricCard label={UI_TEXT.completedToday}>
            {numbersLoading ? <LoadingSkeleton width={40} height={28} /> : <TamilText variant="heading1">{count(summary?.completedToday)}</TamilText>}
          </MetricCard>
          <MetricCard label={UI_TEXT.collectionToday} tone="highlight">
            {numbersLoading ? (
              <LoadingSkeleton width={60} height={28} />
            ) : summary ? (
              <AmountDisplay amount={summary.collectionToday} size="small" />
            ) : (
              <TamilText variant="heading1">{UI_TEXT.unavailable}</TamilText>
            )}
          </MetricCard>
        </View>

        <Card style={styles.duesCard}>
          <View style={styles.duesRow}>
            <View>
              <TamilText variant="caption" color={Colors.textSecondary}>
                {UI_TEXT.dues}
              </TamilText>
              {summary ? (
                <TamilText variant="caption" color={Colors.textSecondary}>
                  {summary.pendingCount} {UI_TEXT.billsUnit}
                </TamilText>
              ) : null}
            </View>
            {numbersLoading ? (
              <LoadingSkeleton width={80} height={24} />
            ) : summary ? (
              <AmountDisplay amount={summary.pendingAmount} size="small" color={Colors.warning} />
            ) : (
              <TamilText variant="heading2">{UI_TEXT.unavailable}</TamilText>
            )}
          </View>
        </Card>

        <Button label={UI_TEXT.newJobCard} onPress={() => navigation.navigate('NewJobCard')} fullWidth style={styles.newJobButton} />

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
            <Button label={UI_TEXT.newCustomerVehicle} onPress={() => navigation.navigate('NewJobCard')} fullWidth />
          </Card>
        ) : (
          recentJobs.map((job) => (
            <JobCardRow key={job.id} job={job} onPress={() => navigation.navigate('JobCardDetail', { jobCardId: job.id })} />
          ))
        )}

        <Card style={styles.voiceBar}>
          <TamilText variant="body2" color={Colors.textSecondary} style={styles.voiceHint}>
            {UI_TEXT.voiceHint}
          </TamilText>
          <Pressable onPress={() => navigation.navigate('VoiceBilling')} style={styles.micButton} accessibilityLabel={UI_TEXT.voiceHint}>
            <TamilText variant="body1" color="#FFFFFF">
              🎙️
            </TamilText>
          </Pressable>
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.md, paddingBottom: Spacing.xl },
  headerCard: { marginBottom: Spacing.sm },
  trialCard: { backgroundColor: '#FFF3E0', marginBottom: Spacing.sm },
  syncCard: { backgroundColor: '#FFF8E1', marginBottom: Spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, marginVertical: Spacing.sm },
  metricCard: { flexBasis: '47%', flexGrow: 1 },
  metricWarning: { borderWidth: 1, borderColor: Colors.warning },
  metricHighlight: { backgroundColor: '#FFF3E0' },
  duesCard: { marginBottom: Spacing.md },
  duesRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  newJobButton: { marginBottom: Spacing.lg },
  sectionTitle: { marginBottom: Spacing.sm },
  emptyCard: { marginBottom: Spacing.sm, gap: Spacing.sm },
  emptyText: { marginBottom: Spacing.xs },
  voiceBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Spacing.sm },
  voiceHint: { flex: 1 },
  micButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
});
