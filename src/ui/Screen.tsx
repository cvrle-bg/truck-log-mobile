import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useColors } from './theme';
import { useRefreshControl } from './useRefreshControl';

interface ScreenProps {
  /** Header title (iOS large title in tab stacks). */
  title: string;
  children: ReactNode;
  /**
   * `true` (default) wraps the content in a ScrollView with automatic insets (large title collapse, tab bar).
   * Pass `false` when the screen brings its own `FlatList` / `SectionList`; give that list
   * `contentInsetAdjustmentBehavior="automatic"`.
   */
  scroll?: boolean;
  /** `true` (default): the scroll view can be pulled down to refresh. `false` for forms and screens without server data. A list brings its own (`useRefreshControl`). */
  refreshable?: boolean;
}

/** A screen in a native stack: sets the header title and lays content on the grouped system background. */
export function Screen({ title, children, scroll = true, refreshable = true }: ScreenProps) {
  const colors = useColors();
  const refreshControl = useRefreshControl();
  return (
    <>
      <Stack.Screen options={{ title }} />
      {scroll ? (
        <ScrollView
          style={{ backgroundColor: colors.groupedBackground }}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={refreshable ? refreshControl : undefined}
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
