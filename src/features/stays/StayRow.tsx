import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { EuStay } from '@/api/types';
import type { T } from '@/i18n/t';
import { useT } from '@/i18n/useT';
import { PlatformIcon } from '@/ui/PlatformIcon';
import { useColors } from '@/ui/theme';

import { stayLabel } from './rules';

interface StayRowProps {
  stay: EuStay;
  /** `YYYY` of the server's today: a day of another year shows its year. */
  currentYear: string;
  busy: boolean;
  onEdit: (stay: EuStay) => void;
  onRemove: (stay: EuStay) => void;
}

/** "· 7 days" as the server counts them; Serbian says "1 dan", "21 dan", "7 dana". */
function daysText(days: number, t: T): string {
  const one = t.locale === 'sr' ? days % 10 === 1 && days % 100 !== 11 : days === 1;
  return t(one ? ':days day' : ':days days', { days });
}

/** One stay in the list: its days, the pencil and the trash only where the server allows them. */
export function StayRow({ stay, currentYear, busy, onEdit, onRemove }: StayRowProps) {
  const t = useT();
  const colors = useColors();
  const label = stayLabel(stay, currentYear, t('still in the EU'));
  const text = stay.days === null ? label : `${label} · ${daysText(stay.days, t)}`;
  const button = (testID: string, name: 'pencil' | 'trash', a11y: string, onPress: () => void) => (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      hitSlop={8}
      style={[styles.icon, { opacity: busy ? 0.4 : 1 }]}
    >
      <PlatformIcon name={name} size={22} color={colors.text} />
    </Pressable>
  );
  return (
    <View testID={`stay-${stay.ulid}`} style={[styles.row, { backgroundColor: colors.card, borderColor: colors.separator }]}>
      <Text testID={`stay-text-${stay.ulid}`} style={[styles.text, { color: stay.past_window ? colors.secondaryText : colors.text }]}>
        {text}
      </Text>
      {stay.can_change_entry || stay.can_change_exit
        ? button(`edit-${stay.ulid}`, 'pencil', t('Change the stay :stay', { stay: label }), () => onEdit(stay))
        : null}
      {stay.can_remove ? button(`remove-${stay.ulid}`, 'trash', t('Remove the stay :stay', { stay: label }), () => onRemove(stay)) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  text: { flex: 1, fontSize: 17, fontVariant: ['tabular-nums'] },
  icon: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
