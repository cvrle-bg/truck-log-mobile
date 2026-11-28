import { useState } from 'react';
import { RefreshControl } from 'react-native';

import { useRefreshAll } from '@/api/queries';

/**
 * Pull to refresh (decided 28.11.): the `refreshControl` for a scroll view or list. Pulling refreshes everything the app
 * shows; the spinner turns only for the driver's own pull, not for refetches in the background.
 */
export function useRefreshControl() {
  const refreshAll = useRefreshAll();
  const [refreshing, setRefreshing] = useState(false);

  function onRefresh(): void {
    setRefreshing(true);
    void refreshAll().finally(() => setRefreshing(false));
  }

  return <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />;
}
