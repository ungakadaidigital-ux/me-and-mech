import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { TamilText } from './TamilText';
import { Colors, Spacing, Radius } from '../theme/tokens';

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected]}
      accessibilityRole="button"
      accessibilityState={{ selected }}
    >
      <TamilText variant="body2" color={selected ? Colors.onPrimary : Colors.textPrimary}>
        {label}
      </TamilText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 40,
    justifyContent: 'center',
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.full,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
    marginRight: Spacing.sm,
    marginBottom: Spacing.sm,
  },
  chipSelected: { backgroundColor: Colors.primary, borderColor: Colors.primary },
});
