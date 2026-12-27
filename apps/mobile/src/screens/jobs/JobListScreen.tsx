import React, { useState } from 'react';
import { View, StyleSheet, FlatList, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { TamilText, Button, TextField, LoadingSkeleton } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import { ta } from '../../i18n/ta';
import { useJobCards } from '../../api/hooks/useJobCards';
import type { JobCardListItem } from '../../api/types';
import { canonicalVehicleNumber } from '../../utils/vehicle-number';
import { JobCardRow } from './JobCardRow';

const FILTERS = ['all', 'draft', 'in_progress', 'invoiced', 'paid'] as const;

function matchesSearch(job: JobCardListItem, term: string): boolean {
  const text = term.trim().toLowerCase();
  if (!text) return true;
  const plateTerm = canonicalVehicleNumber(term);
  const plate = job.vehicleNumber ? canonicalVehicleNumber(job.vehicleNumber) : '';
  if (plateTerm && plate.includes(plateTerm)) return true;
  return [job.customerName, job.jobType].some((v) => (v ?? '').toLowerCase().includes(text));
}

export function JobListScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { data, isLoading } = useJobCards();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [search, setSearch] = useState('');

  const filtered = (data?.items ?? []).filter((j) => (filter === 'all' || j.status === filter) && matchesSearch(j, search));

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TamilText variant="heading1">{ta.nav.jobs}</TamilText>
        <Button label="+ புதிது" onPress={() => navigation.navigate('NewJobCard')} />
      </View>

      <View style={styles.searchWrap}>
        <TextField label={ta.customer.search} value={search} onChangeText={setSearch} />
      </View>

      <View style={styles.filterRow}>
        {FILTERS.map((f) => (
          <Pressable key={f} onPress={() => setFilter(f)} style={[styles.filterChip, filter === f && styles.filterChipActive]}>
            <TamilText variant="caption" color={filter === f ? '#FFFFFF' : Colors.textSecondary}>
              {f === 'all' ? 'அனைத்தும்' : ta.status[f]}
            </TamilText>
          </Pressable>
        ))}
      </View>

      {isLoading ? (
        <View style={styles.content}>
          <LoadingSkeleton width="100%" height={80} />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <JobCardRow job={item} onPress={() => navigation.navigate('JobCardDetail', { jobCardId: item.id })} />
          )}
          ListEmptyComponent={
            <TamilText variant="body2" color={Colors.textSecondary} style={styles.empty}>
              {ta.job.emptyTitle}
            </TamilText>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: Spacing.md },
  searchWrap: { paddingHorizontal: Spacing.md },
  filterRow: { flexDirection: 'row', gap: Spacing.xs, paddingHorizontal: Spacing.md, marginBottom: Spacing.sm, flexWrap: 'wrap' },
  filterChip: { paddingVertical: Spacing.xs, paddingHorizontal: Spacing.sm, borderRadius: 999, backgroundColor: Colors.border },
  filterChipActive: { backgroundColor: Colors.primary },
  content: { padding: Spacing.md },
  empty: { textAlign: 'center', marginTop: Spacing.xl },
});
