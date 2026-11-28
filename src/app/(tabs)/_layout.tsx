import { NativeTabs } from 'expo-router/native-tabs';

import { useRefreshAll } from '@/api/queries';
import { usePauseReminderSync } from '@/features/pause/usePauseReminderSync';
import { icons } from '@/ui/icons';
import { useTabState } from '@/ui/useTabState';

/** System tab bar (iOS UITabBar, Android Material bottom navigation); each tab holds its own native stack. */
export default function TabsLayout() {
  const tabs = useTabState();
  const refreshAll = useRefreshAll();
  usePauseReminderSync();
  return (
    <NativeTabs
      screenListeners={({ navigation }) => ({
        // A second tap on the open tab refreshes it (decided 28.11.). The tab bar reports it before navigating, so the
        // tab is still the focused one; the native back-to-the-list and scroll-to-top stay.
        tabPress: () => {
          if (navigation.isFocused()) {
            void refreshAll();
          }
        },
      })}
    >
      <NativeTabs.Trigger name="trip">
        <NativeTabs.Trigger.Label>{tabs.tripLabel}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={icons.truck.ios} md={icons.truck.android} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="planned">
        <NativeTabs.Trigger.Label>{tabs.plannedLabel}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={icons.calendar.ios} md={icons.calendar.android} />
        {tabs.plannedBadge ? <NativeTabs.Trigger.Badge>{tabs.plannedBadge}</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="pause">
        <NativeTabs.Trigger.Label>{tabs.pauseLabel}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={icons.pause.ios} md={icons.pause.android} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="more">
        <NativeTabs.Trigger.Label>{tabs.moreLabel}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={icons.more.ios} md={icons.more.android} />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
