import { renderHook, waitFor } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';

import { MockApi } from '@/api/mock/MockApi';
import { createTestQueryClient, providersWrapper } from '@/test/renderWithProviders';

import { usePauseReminderSync } from '../usePauseReminderSync';

/** A running „Pauza” (45 min limit) that started `minutes` ago. */
async function apiWithPauseStartedAgo(minutes: number) {
  const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
  const cabin = await api.cabin();
  const pause = { ...cabin.active!.open_pause!, started_at: new Date(Date.now() - minutes * 60_000).toISOString() };
  jest.spyOn(api, 'cabin').mockResolvedValue({ ...cabin, active: { ...cabin.active!, open_pause: pause } });
  return { api, pause };
}

describe('usePauseReminderSync', () => {
  it('on open with a running pause that has a limit, schedules the reminder at start + limit - 10 min', async () => {
    const { api, pause } = await apiWithPauseStartedAgo(20);

    await renderHook(() => usePauseReminderSync(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(Notifications.scheduleNotificationAsync).toHaveBeenCalled());
    const request = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0];
    expect(request.identifier).toBe('pause-reminder');
    expect(request.content.body).toBe('Pauza: 10 minutes left.');
    expect((request.trigger as { date: Date }).date.toISOString()).toBe(new Date(new Date(pause.started_at).getTime() + 35 * 60_000).toISOString());
  });

  it('schedules nothing when the reminder time has already passed (38 of 45 minutes gone)', async () => {
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });

    await renderHook(() => usePauseReminderSync(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(api.cabin).toBeDefined());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('cancels the reminder when no pause is running', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });

    await renderHook(() => usePauseReminderSync(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder'));
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('cancels the reminder when there is no trip on the road', async () => {
    const api = new MockApi({ scenario: 'no_trip', latencyMs: 0 });

    await renderHook(() => usePauseReminderSync(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder'));
  });
});
