import { Children, Fragment, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { useColors } from './theme';

interface ListSectionProps {
  /** Small caption above the group (already translated). */
  header?: string;
  /** Hint below the group (already translated). */
  footer?: string;
  children: ReactNode;
}

/** A grouped list section — inset rounded group on iOS, a flat Material list on Android — of `ListRow`s. */
export function ListSection({ header, footer, children }: ListSectionProps) {
  const colors = useColors();
  const rows = Children.toArray(children);
  return (
    <View style={styles.section}>
      {header ? (
        <Text accessibilityRole="header" style={[styles.header, { color: colors.secondaryText }]}>
          {Platform.OS === 'ios' ? header.toUpperCase() : header}
        </Text>
      ) : null}
      <View style={[styles.group, { backgroundColor: colors.card }]}>
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index > 0 ? <View style={[styles.separator, { backgroundColor: colors.separator }]} /> : null}
            {row}
          </Fragment>
        ))}
      </View>
      {footer ? <Text style={[styles.footer, { color: colors.secondaryText }]}>{footer}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 6 },
  header: { marginHorizontal: 32, fontSize: 13 },
  group: Platform.select({
    ios: { marginHorizontal: 16, borderRadius: 12, overflow: 'hidden' as const },
    default: { marginHorizontal: 16, borderRadius: 16, overflow: 'hidden' as const },
  }),
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  footer: { marginHorizontal: 32, fontSize: 13 },
});
