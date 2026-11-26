import type { TripPause } from '@/api/types';
import { cancelPauseReminder, ensureNotificationPermission, hasNotificationPermission, schedulePauseReminder } from '@/device/notifications';
import { t } from '@/i18n/t';

const REMINDER_LEAD_MINUTES = 10;

/** When the reminder is due: `limit_minutes` after the start, minus the lead; `null` for a pause without a limit. */
export function pauseReminderAt(pause: Pick<TripPause, 'started_at' | 'limit_minutes'>): Date | null {
  if (pause.limit_minutes === null) {
    return null;
  }
  return new Date(new Date(pause.started_at).getTime() + (pause.limit_minutes - REMINDER_LEAD_MINUTES) * 60_000);
}

export interface ReminderOptions {
  /**
   * May the system permission prompt appear? Only right after the driver pressed Start pause; a resync (app
   * opened, data refreshed) only checks the permission and never asks.
   */
  ask: boolean;
}

/**
 * Sets the reminder for the running pause, replacing any earlier one. A pause without a limit, or one whose
 * reminder time has passed, has none — and any earlier reminder (another pause's) is cancelled. Without the
 * permission nothing is scheduled — silently, the pause is not affected.
 */
export async function scheduleReminderForPause(pause: TripPause, kindName: string, { ask }: ReminderOptions): Promise<void> {
  const at = pauseReminderAt(pause);
  if (at === null || at.getTime() <= Date.now()) {
    await cancelPauseReminder();
    return;
  }
  if (!(await (ask ? ensureNotificationPermission() : hasNotificationPermission()))) {
    return;
  }
  await schedulePauseReminder(
    at,
    t('Pause ends soon'),
    t(':kind: :minutes minutes left.', { kind: kindName, minutes: REMINDER_LEAD_MINUTES }),
    t('Pause'),
  );
}
