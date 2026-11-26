import * as Notifications from 'expo-notifications';

import type { TripPause } from '@/api/types';

import { pauseReminderAt, scheduleReminderForPause } from '../reminder';

const pauseStartedAgo = (minutes: number, limit: number | null): TripPause => ({
  ulid: '01PAUS', kind_code: 'break', started_at: new Date(Date.now() - minutes * 60_000).toISOString(), ended_at: null, limit_minutes: limit,
});

describe('pauseReminderAt', () => {
  it('is the start plus the limit minus 10 minutes', () => {
    expect(pauseReminderAt({ started_at: '2026-11-26T10:00:00.000Z', limit_minutes: 45 })?.toISOString()).toBe('2026-11-26T10:35:00.000Z');
  });

  it('is null without a limit', () => {
    expect(pauseReminderAt({ started_at: '2026-11-26T10:00:00.000Z', limit_minutes: null })).toBeNull();
  });
});

describe('scheduleReminderForPause', () => {
  it('schedules a translated reminder for a pause that is still before its reminder time', async () => {
    await scheduleReminderForPause(pauseStartedAgo(5, 45), 'Pauza');

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({ identifier: 'pause-reminder', content: { title: 'Pause ends soon', body: 'Pauza: 10 minutes left.' } }),
    );
  });

  it('does not even ask for permission when the time is past or the kind has no limit', async () => {
    await scheduleReminderForPause(pauseStartedAgo(38, 45), 'Pauza');
    await scheduleReminderForPause(pauseStartedAgo(5, null), 'Kvar');

    expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('schedules nothing when permission is denied', async () => {
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: false, expires: 'never' } as never);

    await scheduleReminderForPause(pauseStartedAgo(5, 45), 'Pauza');

    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});
