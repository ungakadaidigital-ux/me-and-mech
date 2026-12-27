import React from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import { TamilText, Card, StatusBadge } from '../../components';
import { Colors, Spacing } from '../../theme/tokens';
import type { JobCardListItem } from '../../api/types';

interface Props {
  job: JobCardListItem;
  onPress?: () => void;
}

/**
 * One job card in a list: vehicle number first (how a mechanic recognises the vehicle on the floor),
 * customer name second, job type third. Missing labels degrade gracefully:
 * no vehicle number -> the customer name leads; neither (offline rows) -> the job type leads.
 */
export function JobCardRow({ job, onPress }: Props) {
  const plate = job.vehicleNumber?.trim() || null;
  const name = job.customerName?.trim() || null;
  const title = plate ?? name ?? job.jobType;
  const customerLine = plate ? name : null;
  const showJobType = title !== job.jobType;

  return (
    <Pressable onPress={onPress}>
      <Card style={styles.card}>
        <View style={styles.row}>
          <View style={styles.texts}>
            <TamilText variant="body1">{title}</TamilText>
            {customerLine ? <TamilText variant="body2">{customerLine}</TamilText> : null}
            {showJobType ? (
              <TamilText variant="caption" color={Colors.textSecondary}>
                {job.jobType}
              </TamilText>
            ) : null}
          </View>
          <StatusBadge status={job.status} />
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: Spacing.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Spacing.sm },
  texts: { flex: 1, minWidth: 0 },
});
