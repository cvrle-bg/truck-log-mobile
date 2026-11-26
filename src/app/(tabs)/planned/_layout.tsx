import { Stack } from 'expo-router';

import { TabStack } from '@/ui/TabStack';

export default function Layout() {
  return (
    <TabStack>
      <Stack.Screen name="reject" options={{ presentation: 'formSheet', sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true, headerLargeTitleEnabled: false, headerRight: () => null }} />
    </TabStack>
  );
}
