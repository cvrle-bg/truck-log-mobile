import { Stack } from 'expo-router';

import { TabStack } from '@/ui/TabStack';

/** The cabin's header is small, titled „Toura” by the screen: no large title, so the trip's name below leads. */
export default function Layout() {
  return (
    <TabStack>
      <Stack.Screen name="index" options={{ headerLargeTitleEnabled: false }} />
    </TabStack>
  );
}
