import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

import { SchengenBadge } from './SchengenBadge';

/**
 * The native stack inside each tab: iOS large titles, the Schengen counter on the right of every header.
 * `children` are the stack's own `<Stack.Screen>` options (e.g. a form sheet).
 */
export function TabStack({ children }: { children?: ReactNode }) {
  return (
    <Stack screenOptions={{ headerLargeTitleEnabled: true, headerLargeTitleShadowVisible: false, headerRight: () => <SchengenBadge /> }}>
      {children}
    </Stack>
  );
}
