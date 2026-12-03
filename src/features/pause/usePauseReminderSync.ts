import { useEffect } from 'react';

import { useCabin, usePauseKinds } from '@/api/queries';
import { cancelPauseReminder } from '@/device/notifications';

import { scheduleReminderForPause } from './reminder';

/**
 * Keeps the device reminder in line with the server: a running pause with a limit has its reminder (set again
 * whenever the app opens or the cabin changes, under the same id), no running pause has none. It never asks for
 * the notification permission — that prompt belongs to the Start pause press.
 */
export function usePauseReminderSync(): void {
  const { data: cabin } = useCabin();
  const { data: kinds } = usePauseKinds(cabin?.active?.ulid ?? null);
  const pause = cabin?.active?.open_pause ?? null;
  const loaded = cabin !== undefined;
  const kindName = pause ? (kinds?.find((kind) => kind.code === pause.kind_code)?.name ?? null) : null;

  useEffect(() => {
    if (!loaded) {
      return;
    }
    if (pause === null) {
      void cancelPauseReminder();
    } else if (kindName !== null) {
      void scheduleReminderForPause(pause, kindName, { ask: false });
    }
  }, [loaded, pause, kindName]);
}
