import { Stack } from 'expo-router';

import { SchengenBadge } from './SchengenBadge';

/** The native stack inside each tab: iOS large titles, the Schengen counter on the right of every header. */
export function TabStack() {
  return <Stack screenOptions={{ headerLargeTitleEnabled: true, headerLargeTitleShadowVisible: false, headerRight: () => <SchengenBadge /> }} />;
}
