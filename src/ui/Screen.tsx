import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useColors } from './theme';

interface ScreenProps {
  /** Header title (iOS large title in tab stacks). Leave it out to keep what the stack layout set for the route. */
  title?: string;
  children: ReactNode;
  /**
   * `true` (default) wraps the content in a ScrollView with automatic insets (large title collapse, tab bar).
   * Pass `false` when the screen brings its own `FlatList` / `SectionList`; give that list
   * `contentInsetAdjustmentBehavior="automatic"`.
   */
  scroll?: boolean;
}

/** A screen in a native stack: sets the header title (when given) and lays content on the grouped system background. */
export function Screen({ title, children, scroll = true }: ScreenProps) {
  const colors = useColors();
  return (
    <>
      {/* No `title: undefined` here: it would replace the layout's title with the route's name. */}
      {title === undefined ? null : <Stack.Screen options={{ title }} />}
      {scroll ? (
        <ScrollView
          style={{ backgroundColor: colors.groupedBackground }}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.fill, { backgroundColor: colors.groupedBackground }]}>{children}</View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingVertical: 16, gap: 24 },
});
