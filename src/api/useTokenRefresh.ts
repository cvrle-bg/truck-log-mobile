import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useApi } from './ApiContext';
import { isSessionEnded, signOutLocally } from './session';

/**
 * Keeps the token fresh: asks the API to refresh it (when due) on mount and whenever the app comes back to the
 * foreground. A failure is already logged by the API and changes nothing, except „session ended”, which signs the
 * driver out on this phone. Mount only while logged in. A launch in the background (iOS on a zone event) does not
 * refresh on mount: the system may suspend the app after the server swapped the token but before the new one is
 * stored, and the driver would be signed out. It refreshes once the app becomes active.
 */
export function useTokenRefresh(): void {
  const api = useApi();
  const queryClient = useQueryClient();
  useEffect(() => {
    const refresh = (): void => {
      api.refreshTokenIfDue().catch((e: unknown) => {
        if (isSessionEnded(e)) {
          void signOutLocally(queryClient);
        }
      });
    };
    if (AppState.currentState === 'active') {
      refresh();
    }
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') {
        refresh();
      }
    });
    return () => subscription.remove();
  }, [api, queryClient]);
}
