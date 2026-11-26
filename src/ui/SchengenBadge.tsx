import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { useSchengen } from '@/api/queries';
import { useT } from '@/i18n/useT';

import { PlatformIcon } from './PlatformIcon';
import { useColors } from './theme';

/**
 * Header counter of days in the EU, e.g. „78/90”. Neutral, red only when the server says `tight` or `over`.
 * Opens the EU crossings modal.
 */
export function SchengenBadge() {
  const { data } = useSchengen();
  const router = useRouter();
  const t = useT();
  const colors = useColors();
  if (!data) {
    return null;
  }
  const alarming = data.level === 'tight' || data.level === 'over';
  const color = alarming ? colors.danger : colors.text;
  const value = `${data.days_used}/${data.limit_days}`;
  return (
    <Pressable
      testID="schengen-badge"
      onPress={() => router.push('/crossings')}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={`${t('Days in the EU, last 180 days')}: ${value}`}
      style={[styles.badge, { borderColor: alarming ? colors.danger : colors.border }]}
    >
      <PlatformIcon name="eu" size={16} color={color} />
      <Text testID="schengen-badge-text" style={[styles.text, { color }]}>
        {value}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  text: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
