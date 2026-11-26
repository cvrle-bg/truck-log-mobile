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

  it('the pause_running scenario (30 of 45 minutes gone) gets its reminder 5 minutes from now', async () => {
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
    const before = Date.now();

    await renderHook(() => usePauseReminderSync(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1));
    const at = (jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0].trigger as { date: Date }).date.getTime();
    expect(at - before).toBeGreaterThan(4.9 * 60_000);
    expect(at - before).toBeLessThanOrEqual(5 * 60_000);
  });

  it('schedules nothing, and cancels an earlier reminder, when the reminder time has already passed (38 of 45 minutes gone)', async () => {
    const { api } = await apiWithPauseStartedAgo(38);

    await renderHook(() => usePauseReminderSync(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder'));
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('never asks for the permission: with an undetermined one it schedules nothing and shows no prompt', async () => {
    const undetermined = { status: 'undetermined', granted: false, canAskAgain: true, expires: 'never' };
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(undetermined as never);
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });

    await renderHook(() => usePauseReminderSync(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(Notifications.getPermissionsAsync).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('a running pause without a limit (breakdown) clears an earlier reminder', async () => {
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
    const cabin = await api.cabin();
    const pause = { ...cabin.active!.open_pause!, kind_code: 'breakdown' as const, limit_minutes: null };
    jest.spyOn(api, 'cabin').mockResolvedValue({ ...cabin, active: { ...cabin.active!, open_pause: pause } });

    await renderHook(() => usePauseReminderSync(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder'));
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
