import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';

import { ApiError } from '@/api/errors';
import type { TripPause } from '@/api/types';
import { resetLocationPermissionMemory } from '@/device/location';
import { sendNow } from '@/features/tracking/outbox';
import { loadPausePoint } from '@/features/tracking/store';
import { setLocale } from '@/i18n/t';
import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';
import { keepStatusReport } from '@/test/keepStatusReport';
import { headerTitles, renderWithProviders } from '@/test/renderWithProviders';

import PauseScreen from '@/app/(tabs)/pause/index';

beforeEach(async () => {
  await AsyncStorage.clear();
  resetLocationPermissionMemory();
});

const denied = { status: 'denied', granted: false, canAskAgain: false, expires: 'never' };

async function renderPause(scenario: Parameters<typeof renderWithProviders>[1] extends infer O ? (O extends { scenario?: infer S } ? S : never) : never = 'on_the_road') {
  const view = await renderWithProviders(<PauseScreen />, { scenario });
  await waitFor(() => expect(screen.queryByTestId('pause-loading')).toBeNull());
  return view;
}

describe('pause: no pause running', () => {
  it('lists the kinds the server gave, with the limit in brackets, and only the name when there is none', async () => {
    await renderPause();

    expect(headerTitles()).toContain('Pause');
    expect(screen.getByText(/^what kind of pause\?$/i)).toBeOnTheScreen();
    expect(await screen.findByText('Pauza (45 min)')).toBeOnTheScreen();
    expect(screen.getByText('Dnevni odmor (11 h)')).toBeOnTheScreen();
    expect(screen.getByText('Nedeljni odmor (45 h)')).toBeOnTheScreen();
    expect(screen.getByText('Gorivo / hrana (30 min)')).toBeOnTheScreen();
    expect(screen.getByText('Kvar')).toBeOnTheScreen();
    expect(screen.getByText('Na šlepu')).toBeOnTheScreen();
    // A kind starts the pause at once: no submenu, so no chevron.
    expect(screen.queryByText('›')).toBeNull();
  });

  it('starts the pause once on a double tap, and schedules the reminder at start + limit - 10 min', async () => {
    const { api } = await renderPause();
    const original = api.startPause.bind(api);
    const start = jest.spyOn(api, 'startPause').mockImplementation(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return original(...args);
    });
    const kind = await screen.findByTestId('pause-kind-break');

    await fireEvent.press(kind);
    await fireEvent.press(kind);

    await waitFor(() => expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1));
    expect(start).toHaveBeenCalledTimes(1);
    const trip = (await api.cabin()).active!;
    expect(start).toHaveBeenCalledWith(trip.ulid, 'break');
    const pause: TripPause = await start.mock.results[0].value;
    const request = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0];
    expect(request.identifier).toBe('pause-reminder');
    expect(request.content).toEqual({ title: 'Pause ends soon', body: 'Pauza: 10 minutes left.' });
    expect((request.trigger as { date: Date }).date.toISOString()).toBe(new Date(new Date(pause.started_at).getTime() + 35 * 60_000).toISOString());
    expect(await screen.findByTestId('end-pause')).toBeOnTheScreen();
  });

  it('a status movement report still waiting in the outbox goes out before the pause starts (TM-012)', async () => {
    const { api } = await renderPause();
    const order = await keepStatusReport(api, 'startPause');

    await fireEvent.press(await screen.findByTestId('pause-kind-break'));

    await waitFor(() => expect(order).toEqual(['movement', 'startPause']));
    expect(await screen.findByText('Pause started.')).toBeOnTheScreen();
  });

  it('shows the success toast after starting', async () => {
    await renderPause();

    await fireEvent.press(await screen.findByTestId('pause-kind-break'));

    expect(await screen.findByText('Pause started.')).toBeOnTheScreen();
  });

  it('sends the start position with the new pause ulid, and the toast still says it started', async () => {
    const { api } = await renderPause();
    const send = jest.spyOn(api, 'sendPauseLocation');
    const start = jest.spyOn(api, 'startPause');

    await fireEvent.press(await screen.findByTestId('pause-kind-break'));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const pause: TripPause = await start.mock.results[0].value;
    expect(send).toHaveBeenCalledWith((await api.cabin()).active!.ulid, pause.ulid, 'start', { lat: 44.8125, lng: 20.4012 });
    expect(await screen.findByText('Pause started.')).toBeOnTheScreen();
  });

  it('saves the start point for that pause, for the tracking zone (also when sending it failed)', async () => {
    const { api } = await renderPause();
    jest.spyOn(api, 'sendPauseLocation').mockRejectedValue(new ApiError('network'));
    const start = jest.spyOn(api, 'startPause');

    await fireEvent.press(await screen.findByTestId('pause-kind-break'));

    await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledWith('tracking', expect.any(String)));
    const pause: TripPause = await start.mock.results[0].value;
    expect(await loadPausePoint()).toEqual({ pauseUlid: pause.ulid, coords: { lat: 44.8125, lng: 20.4012 } });
  });

  it('sends no start position when there is none (permission denied)', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce(denied as never);
    const { api } = await renderPause();
    const send = jest.spyOn(api, 'sendPauseLocation');

    await fireEvent.press(await screen.findByTestId('pause-kind-break'));

    expect(await screen.findByText('Pause started.')).toBeOnTheScreen();
    expect(send).not.toHaveBeenCalled();
  });

  it('a failing start position upload shows nothing but the success toast, and is logged as a warning without coordinates', async () => {
    const events: LogEvent[] = [];
    const removeSink = addSink({ write: (event) => void events.push(event) });
    const { api } = await renderPause();
    const send = jest.spyOn(api, 'sendPauseLocation').mockRejectedValue(new ApiError('network'));

    await fireEvent.press(await screen.findByTestId('pause-kind-break'));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(await screen.findByText('Pause started.')).toBeOnTheScreen();
    expect(screen.queryByText('No connection. Try again.')).toBeNull();
    await waitFor(() => expect(events.filter((e) => e.area === 'pause.location')).toMatchObject([{ severity: 'warn' }]));
    expect(JSON.stringify(events)).not.toContain('44.8125');
    removeSink();
  });

  it('still starts the pause when notification permission is denied: nothing is scheduled, no error shown', async () => {
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(denied as never);
    const { api } = await renderPause();
    const start = jest.spyOn(api, 'startPause');

    await fireEvent.press(await screen.findByTestId('pause-kind-break'));

    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('end-pause')).toBeOnTheScreen();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(screen.queryByText('Something went wrong. Try again.')).toBeNull();
  });

  it('starts a kind without a limit (breakdown) with no reminder', async () => {
    const { api } = await renderPause();
    const start = jest.spyOn(api, 'startPause');

    await fireEvent.press(await screen.findByTestId('pause-kind-breakdown'));

    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][1]).toBe('breakdown');
    expect(await screen.findByTestId('end-pause')).toBeOnTheScreen();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it('starts the towed pause (no limit) with no reminder', async () => {
    const { api } = await renderPause();
    const start = jest.spyOn(api, 'startPause');

    await fireEvent.press(await screen.findByTestId('pause-kind-towed'));

    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][1]).toBe('towed');
    expect(await screen.findByTestId('end-pause')).toBeOnTheScreen();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('shows the translated server error when starting is refused, and stays on the kinds', async () => {
    const { api } = await renderPause();
    jest.spyOn(api, 'startPause').mockRejectedValue(new ApiError('pause.not_allowed'));

    await fireEvent.press(await screen.findByTestId('pause-kind-break'));

    expect(await screen.findByText('A pause is already running, or the trip is not on the road.')).toBeOnTheScreen();
    expect(screen.getByTestId('pause-kind-break')).toBeOnTheScreen();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('shows the error text with a retry when the kinds cannot load', async () => {
    const view = await renderWithProviders(<PauseScreen />, { scenario: 'on_the_road' });
    jest.spyOn(view.api, 'pauseKinds').mockRejectedValue(new ApiError('network'));
    view.queryClient.removeQueries({ queryKey: ['cabin', 'pauseKinds'] });
    await view.queryClient.invalidateQueries({ queryKey: ['cabin', 'pauseKinds'] });

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
  });

  it('is in Serbian when the locale is sr', async () => {
    setLocale('sr');
    await renderPause();

    expect(await screen.findByText(/^kakva pauza\?$/i)).toBeOnTheScreen();
    expect(headerTitles()).toContain('Pauza');
  });
});

describe('pause: no trip on the road', () => {
  it.each(['no_trip', 'no_company'] as const)('%s: only explains, with no kinds and no buttons', async (scenario) => {
    await renderPause(scenario);

    expect(await screen.findByTestId('pause-no-trip')).toBeOnTheScreen();
    expect(screen.getByText('A pause starts on a trip that is on the road.')).toBeOnTheScreen();
    expect(screen.queryByTestId('pause-kind-break')).toBeNull();
    expect(screen.queryByTestId('end-pause')).toBeNull();
  });
});

describe('pause: running (pause_running)', () => {
  it('shows the kind, since time and elapsed duration', async () => {
    await renderPause('pause_running');

    const row = await screen.findByTestId('pause-running');
    expect(row).toBeOnTheScreen();
    expect(screen.getByText('Pauza')).toBeOnTheScreen();
    expect(screen.getByText(/^since \d{2}:\d{2} · 30 min$/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'End pause' })).toBeOnTheScreen();
    expect(screen.queryByTestId('pause-kind-break')).toBeNull();
  });

  describe('re-render', () => {
    beforeEach(() => jest.useFakeTimers({ advanceTimers: true }));
    afterEach(() => jest.useRealTimers());

    it('keeps the elapsed time current: five minutes later it reads 35 min', async () => {
      await renderPause('pause_running');
      expect(await screen.findByText(/· 30 min$/)).toBeOnTheScreen();

      await act(() => jest.advanceTimersByTime(5 * 60_000));

      expect(screen.getByText(/· 35 min$/)).toBeOnTheScreen();
    });
  });

  it('ends the pause once on a double tap and cancels the reminder', async () => {
    const { api } = await renderPause('pause_running');
    const original = api.endPause.bind(api);
    const end = jest.spyOn(api, 'endPause').mockImplementation(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return original(...args);
    });
    const button = await screen.findByTestId('end-pause');

    await fireEvent.press(button);
    await fireEvent.press(button);

    await waitFor(() => expect(end).toHaveBeenCalledTimes(1));
    expect(end).toHaveBeenCalledWith((await api.cabin()).active!.ulid);
    await waitFor(() => expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder'));
    expect(await screen.findByText(/^what kind of pause\?$/i)).toBeOnTheScreen();
    expect(screen.getByText('Pause ended.')).toBeOnTheScreen();
  });

  it('sends the end position with the running pause ulid only after the end call resolved', async () => {
    const { api } = await renderPause('pause_running');
    const order: string[] = [];
    const original = api.endPause.bind(api);
    jest.spyOn(api, 'endPause').mockImplementation(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      await original(...args);
      order.push('end resolved');
    });
    const send = jest.spyOn(api, 'sendPauseLocation').mockImplementation(async () => void order.push('location'));
    const cabin = (await api.cabin()).active!;

    await fireEvent.press(await screen.findByTestId('end-pause'));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith(cabin.ulid, cabin.open_pause!.ulid, 'end', { lat: 44.8125, lng: 20.4012 });
    expect(order).toEqual(['end resolved', 'location']);
    expect(await screen.findByText('Pause ended.')).toBeOnTheScreen();
  });

  it('a movement report of this pause still waiting in the outbox goes out before the end call', async () => {
    const { api } = await renderPause('pause_running');
    const cabin = (await api.cabin()).active!;
    const order: string[] = [];
    const report = jest.spyOn(api, 'reportMovement').mockRejectedValueOnce(new ApiError('network')).mockImplementation(async () => void order.push('movement'));
    const original = api.endPause.bind(api);
    jest.spyOn(api, 'endPause').mockImplementation(async (...args) => {
      order.push('end');
      await original(...args);
    });
    const kept = { detectedAt: '2026-12-05T09:57:00.000Z', coords: { lat: 44.8125, lng: 20.4012 }, speedKmh: 50 };
    await sendNow(api, { kind: 'movement', tripUlid: cabin.ulid, pauseUlid: cabin.open_pause!.ulid, report: kept });

    await fireEvent.press(await screen.findByTestId('end-pause'));

    await waitFor(() => expect(order).toEqual(['movement', 'end']));
    expect(report).toHaveBeenLastCalledWith(cabin.ulid, cabin.open_pause!.ulid, kept);
    expect(await screen.findByText('Pause ended.')).toBeOnTheScreen();
  });

  it('sends no end position when ending is refused', async () => {
    const { api } = await renderPause('pause_running');
    jest.spyOn(api, 'endPause').mockRejectedValue(new ApiError('pause.none_running'));
    const send = jest.spyOn(api, 'sendPauseLocation');

    await fireEvent.press(await screen.findByTestId('end-pause'));

    expect(await screen.findByText('No pause is running.')).toBeOnTheScreen();
    expect(send).not.toHaveBeenCalled();
  });

  it('a failing end position upload shows only the success toast', async () => {
    const { api } = await renderPause('pause_running');
    const send = jest.spyOn(api, 'sendPauseLocation').mockRejectedValue(new ApiError('network'));

    await fireEvent.press(await screen.findByTestId('end-pause'));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(await screen.findByText('Pause ended.')).toBeOnTheScreen();
    expect(screen.queryByText('No connection. Try again.')).toBeNull();
  });

  it('shows the translated error when ending is refused, and does not cancel the reminder', async () => {
    const { api } = await renderPause('pause_running');
    jest.spyOn(api, 'endPause').mockRejectedValue(new ApiError('pause.none_running'));

    await fireEvent.press(await screen.findByTestId('end-pause'));

    expect(await screen.findByText('No pause is running.')).toBeOnTheScreen();
    expect(Notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
  });
});

describe('pause: other scenarios', () => {
  it('schengen_tight: a trip on the road offers the kinds like on_the_road', async () => {
    await renderPause('schengen_tight');

    expect(await screen.findByText('Pauza (45 min)')).toBeOnTheScreen();
  });
});
