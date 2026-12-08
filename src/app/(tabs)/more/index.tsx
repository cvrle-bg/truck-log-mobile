import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useRef } from 'react';

import { useApiMutation, useNotifications, useRequests } from '@/api/queries';
import { signOutLocally } from '@/api/session';
import { useT } from '@/i18n/useT';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';

/** The More tab: company, vehicles, requests, notifications, settings and log out. */
export default function MoreScreen() {
  const t = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: requests } = useRequests();
  const { data: notifications } = useNotifications();
  const requestCount = requests?.length ?? 0;
  const unreadCount = notifications?.filter((notification) => notification.read_at === null).length ?? 0;

  const loggingOut = useRef(false);

  /**
   * Everything cached belonged to the driver who left, so it goes, with the pause reminder; `me` becomes empty and
   * the root layout shows login. Also when the call failed: the phone forgets the driver either way.
   */
  function onLoggedOut(): void {
    void signOutLocally(queryClient);
  }

  const logout = useApiMutation((_: void, api) => api.logout(), { invalidate: [], area: 'auth.logout', onSuccess: onLoggedOut, onError: onLoggedOut });

  function pressLogout(): void {
    if (loggingOut.current) {
      return;
    }
    loggingOut.current = true;
    logout.mutate(undefined, { onSettled: () => (loggingOut.current = false) });
  }

  return (
    <Screen title={t('More')}>
      <ListSection>
        <ListRow testID="more-company" icon="building" title={t('Company')} onPress={() => router.push('/more/company')} />
        <ListRow testID="more-vehicles" icon="truck" title={t('Vehicles')} onPress={() => router.push('/more/vehicles')} />
        <ListRow
          testID="more-requests"
          icon="inbox"
          title={t('My requests')}
          value={requestCount > 0 ? String(requestCount) : undefined}
          onPress={() => router.push('/more/requests')}
        />
      </ListSection>
      <ListSection>
        <ListRow
          testID="more-notifications"
          icon="bell"
          title={t('Notifications')}
          value={unreadCount > 0 ? String(unreadCount) : undefined}
          onPress={() => router.push('/more/notifications')}
        />
        <ListRow testID="more-settings" icon="gear" title={t('Settings')} onPress={() => router.push('/more/settings')} />
      </ListSection>
      <ListSection>
        <ListRow testID="more-logout" chevron={false} title={t('Log out')} tone="danger" disabled={logout.isPending} onPress={pressLogout} />
      </ListSection>
    </Screen>
  );
}
