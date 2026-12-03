import { Platform, Pressable, StyleSheet, Text, View, type ColorValue } from 'react-native';

import type { IconName } from './icons';
import { PlatformIcon } from './PlatformIcon';
import { useColors } from './theme';

export type RowTone = 'default' | 'success' | 'danger';

interface ListRowProps {
  /** Already translated. */
  title: string;
  subtitle?: string;
  /** Right-hand value text, e.g. a count or a plate. */
  value?: string;
  icon?: IconName;
  /** Color of the icon only (default: the neutral icon color); the title keeps its own color. */
  iconColor?: ColorValue;
  onPress?: () => void;
  /** `false` for a row that acts on the spot (e.g. starts a pause) instead of opening a screen: no chevron. */
  chevron?: boolean;
  /** Semantic color for the title (green complete, red decline / leave). */
  tone?: RowTone;
  disabled?: boolean;
  testID?: string;
}

/** One row in a `ListSection`. Pressable rows show a chevron (iOS, unless `chevron={false}`) and a ripple (Android); min height 52 for gloved fingers. */
export function ListRow({ title, subtitle, value, icon, iconColor, onPress, chevron = true, tone = 'default', disabled = false, testID }: ListRowProps) {
  const colors = useColors();
  const titleColor = tone === 'success' ? colors.success : tone === 'danger' ? colors.danger : colors.text;
  const content = (
    <View style={[styles.row, disabled && styles.disabled]}>
      {icon ? <PlatformIcon name={icon} color={iconColor} /> : null}
      <View style={styles.texts}>
        <Text style={[styles.title, { color: titleColor }]}>{title}</Text>
        {subtitle ? <Text style={[styles.subtitle, { color: colors.secondaryText }]}>{subtitle}</Text> : null}
      </View>
      {value ? <Text style={[styles.value, { color: colors.secondaryText }]}>{value}</Text> : null}
      {onPress && chevron && Platform.OS === 'ios' ? <Text style={[styles.chevron, { color: colors.separator }]}>›</Text> : null}
    </View>
  );
  if (!onPress) {
    return (
      <View testID={testID} accessible accessibilityLabel={[title, subtitle, value].filter(Boolean).join(', ')}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      android_ripple={{ color: colors.separator }}
      style={({ pressed }) => (pressed && Platform.OS === 'ios' ? { backgroundColor: colors.separator } : null)}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  disabled: { opacity: 0.4 },
  texts: { flex: 1, gap: 2 },
  title: { fontSize: 17 },
  subtitle: { fontSize: 14 },
  value: { fontSize: 17, flexShrink: 1, textAlign: 'right' },
  chevron: { fontSize: 24, marginTop: -2 },
});
