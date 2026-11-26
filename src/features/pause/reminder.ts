import type { TripPause } from '@/api/types';
import { ensureNotificationPermission, schedulePauseReminder } from '@/device/notifications';
import { t } from '@/i18n/t';

const REMINDER_LEAD_MINUTES = 10;

/** When the reminder is due: `limit_minutes` after the start, minus the lead; `null` for a pause without a limit. */
export function pauseReminderAt(pause: Pick<TripPause, 'started_at' | 'limit_minutes'>): Date | null {
  if (pause.limit_minutes === null) {
    return null;
  }
  return new Date(new Date(pause.started_at).getTime() + (pause.limit_minutes - REMINDER_LEAD_MINUTES) * 60_000);
}

/**
 * Sets the reminder for a running pause (replacing any earlier one). Does nothing for a pause without a limit
 * or when the permission is denied — silently, the pause is not affected.
 */
export async function scheduleReminderForPause(pause: TripPause, kindName: string): Promise<void> {
  const at = pauseReminderAt(pause);
  if (at === null || at.getTime() <= Date.now() || !(await ensureNotificationPermission())) {
    return;
  }
  await schedulePauseReminder(at, t('Pause ends soon'), t(':kind: :minutes minutes left.', { kind: kindName, minutes: REMINDER_LEAD_MINUTES }));
}
