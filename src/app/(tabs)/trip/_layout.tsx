import { Stack } from 'expo-router';

import { TabStack } from '@/ui/TabStack';

/**
 * The cabin has no header title: the trip's name below is its heading. The large title is off too, or iOS keeps an
 * empty band for it; the header stays for the Schengen counter.
 */
export default function Layout() {
  return (
    <TabStack>
      <Stack.Screen name="index" options={{ title: '', headerLargeTitleEnabled: false }} />
    </TabStack>
  );
}
