import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import * as Location from 'expo-location';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { AppState, type AppStateStatus } from 'react-native';

import { mock } from '@/api';
import { ApiError } from '@/api/errors';
import { appQueryClient } from '@/api/queryClient';
import { MockApi } from '@/api/mock/MockApi';
import { loadTarget, saveTarget } from '@/features/tracking/store';
// The app's entry defines the background tasks before the root layout loads; the whole-app tests do the same.
import '@/features/tracking/task';

import TabsLayout from '@/app/(tabs)/_layout';
import MoreStack from '@/app/(tabs)/more/_layout';
import MoreScreen from '@/app/(tabs)/more/index';
import PauseStack from '@/app/(tabs)/pause/_layout';
import PauseScreen from '@/app/(tabs)/pause/index';
import PlannedStack from '@/app/(tabs)/planned/_layout';
import PlannedScreen from '@/app/(tabs)/planned/index';
import TripStack from '@/app/(tabs)/trip/_layout';
import TripScreen from '@/app/(tabs)/trip/index';
import RootLayout from '@/app/_layout';
import CrossingsScreen from '@/app/crossings';
import Index from '@/app/index';
import LoginScreen from '@/app/login';

const scenarioApi = mock as MockApi;
const { executors } = jest.requireMock<{ executors: Map<string, (body: unknown) => Promise<unknown>> }>('expo-task-manager');
const SLOW = { timeout: 4000 };

/** The whole app: real root layout (with the app's own MockApi), login, tabs and modal. */
function renderApp(initialUrl = '/') {
  return renderRouter(
    {
      _layout: RootLayout,
      index: Index,
      login: LoginScreen,
      crossings: CrossingsScreen,
      '(tabs)/_layout': TabsLayout,
      '(tabs)/trip/_layout': TripStack,
      '(tabs)/trip/index': TripScreen,
      '(tabs)/planned/_layout': PlannedStack,
      '(tabs)/planned/index': PlannedScreen,
      '(tabs)/pause/_layout': PauseStack,
      '(tabs)/pause/index': PauseScreen,
      '(tabs)/more/_layout': MoreStack,
      '(tabs)/more/index': MoreScreen,
    },
    { initialUrl },
  );
}

describe('root layout', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  afterEach(() => {
    appQueryClient.clear();
  });

  it('restores the saved demo scenario before anything renders', async () => {
    await AsyncStorage.setItem('mock-scenario', 'no_company');
    const reset = jest.spyOn(scenarioApi, 'reset');

    const app = await renderApp();

    await waitFor(() => expect(app.getPathname()).toBe('/trip'), SLOW);
    expect(reset).toHaveBeenCalledWith('no_company');
  });

  it('renders nothing (the splash stays) until the scenario is loaded', async () => {
    jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(new Promise(() => undefined));
    const me = jest.spyOn(scenarioApi, 'me');

    await renderApp();

    expect(screen.toJSON()).toBeNull();
    expect(me).not.toHaveBeenCalled();
  });

  it('shows login in Serbian when the phone is in Serbian', async () => {
    jest.mocked(getLocales).mockReturnValue([{ languageTag: 'sr-RS', languageCode: 'sr', regionCode: 'RS', textDirection: 'ltr' } as ReturnType<typeof getLocales>[number]]);
    jest.spyOn(scenarioApi, 'me').mockResolvedValueOnce(null);
    const app = await renderApp();

    await waitFor(() => expect(app.getPathname()).toBe('/login'), SLOW);
    expect(await screen.findByRole('header', { name: 'Prijavite se na svoj nalog' }, SLOW)).toBeOnTheScreen();
  });

  it('a saved English choice wins over a Serbian phone', async () => {
    await AsyncStorage.setItem('language-choice', 'en');
    jest.mocked(getLocales).mockReturnValue([{ languageTag: 'sr-RS', languageCode: 'sr', regionCode: 'RS', textDirection: 'ltr' } as ReturnType<typeof getLocales>[number]]);
    jest.spyOn(scenarioApi, 'me').mockResolvedValueOnce(null);
    const app = await renderApp();

    await waitFor(() => expect(app.getPathname()).toBe('/login'), SLOW);
    expect(await screen.findByRole('header', { name: 'Log in to your account' }, SLOW)).toBeOnTheScreen();
  });

  it('opens the Trip tab for a logged-in driver, in the language saved in Settings', async () => {
    await AsyncStorage.setItem('language-choice', 'sr');
    const app = await renderApp();

    await waitFor(() => expect(app.getPathname()).toBe('/trip'), SLOW);
    expect((await screen.findAllByText('Beograd → München', {}, SLOW)).length).toBeGreaterThan(0);
    expect(screen.getByText('Sledeći status')).toBeOnTheScreen();
  });

  it('sends a logged-out driver to login, in the phone’s language, and to the tabs after logging in', async () => {
    jest.spyOn(scenarioApi, 'me').mockResolvedValueOnce(null);
    const app = await renderApp();

    await waitFor(() => expect(app.getPathname()).toBe('/login'), SLOW);
    expect(screen.getByRole('header', { name: 'Log in to your account' })).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByTestId('login-email'), 'marko.petrovic@petrovic-transport.rs');
    await fireEvent.changeText(screen.getByTestId('login-password'), 'secret');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(app.getPathname()).toBe('/trip'), SLOW);
    expect(screen.queryByTestId('login-email')).toBeNull();
  });

  it('a session that ended without a sign-out (no token at start): tracking left running is stopped and forgotten', async () => {
    await saveTarget({ tripUlid: 'T1', pause: { ulid: 'P1', startedAt: '2026-12-05T10:00:00Z', center: null }, fence: null, tracking: { pause_speed_kmh: 30, pause_sustain_min: 3, driver_repeat_min: 5, owner_after_min: 10, static_fence_m: 500 } });
    await Location.startGeofencingAsync('toura-zones', []);
    await Location.startLocationUpdatesAsync('toura-location');
    jest.spyOn(scenarioApi, 'me').mockResolvedValueOnce(null);

    const app = await renderApp();

    await waitFor(() => expect(app.getPathname()).toBe('/login'), SLOW);
    await waitFor(() => expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith('toura-location'));
    await waitFor(() => expect(Location.stopGeofencingAsync).toHaveBeenCalledWith('toura-zones'));
    await waitFor(() => expect(AsyncStorage.removeItem).toHaveBeenCalledWith('tracking'));
    expect(await loadTarget()).toBeNull();
  });

  it('a session ended by the location task while the app runs: signed out, and tracking does not start again', async () => {
    const now = Date.now();
    const cabin = scenarioApi.cabin.bind(scenarioApi);
    jest.spyOn(scenarioApi, 'cabin').mockImplementation(async () => {
      const c = await cabin();
      return { ...c, active: c.active && { ...c.active, open_pause: { ulid: 'P1', kind_code: 'break', started_at: new Date(now - 10 * 60_000).toISOString(), ended_at: null, limit_minutes: 45 } } };
    });
    jest.spyOn(scenarioApi, 'reportMovement').mockRejectedValue(new ApiError('auth.expired'));
    const app = await renderApp();
    await waitFor(() => expect(app.getPathname()).toBe('/trip'), SLOW);
    // No saved start point: the pause is watched with location updates at once.
    await waitFor(() => expect(Location.startLocationUpdatesAsync).toHaveBeenCalledWith('toura-location', expect.anything()), SLOW);

    // Driving north at 50 km/h (about 417 m per 30 s): far beyond the 1500 m driving needs within 3 min.
    const locations = Array.from({ length: 9 }, (_, i) => ({
      coords: { latitude: 44.78 + (i * 417) / 111_195, longitude: 20.44, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: 50 / 3.6 },
      timestamp: now - (8 - i) * 30_000,
    }));
    // Not awaited here: before the first alert the task asks the server for the cabin, and the mock answers after its
    // latency timer, which runs while waitFor moves the clock.
    const delivered = executors.get('toura-location')!({ data: { locations }, error: null, executionInfo: { eventId: 'e1', taskName: 'toura-location' } });

    await waitFor(() => expect(app.getPathname()).toBe('/login'), SLOW);
    await act(() => delivered);
    expect(appQueryClient.getQueryData(['me'])).toBeNull();
    await waitFor(() => expect(AsyncStorage.removeItem).toHaveBeenCalledWith('tracking'));
    // Let any late reload or sync run.
    for (let i = 0; i < 20; i += 1) {
      await act(() => Promise.resolve());
    }
    const lastStop = Math.max(...jest.mocked(Location.stopLocationUpdatesAsync).mock.invocationCallOrder);
    const starts = [...jest.mocked(Location.startLocationUpdatesAsync).mock.invocationCallOrder, ...jest.mocked(Location.startGeofencingAsync).mock.invocationCallOrder];
    expect(starts.every((order) => order < lastStop)).toBe(true);
    expect(await Location.hasStartedLocationUpdatesAsync('toura-location')).toBe(false);
    expect(await Location.hasStartedGeofencingAsync('toura-zones')).toBe(false);
  });

  it('a logged-in driver keeps the saved tracking points at start', async () => {
    const app = await renderApp();

    await waitFor(() => expect(app.getPathname()).toBe('/trip'), SLOW);
    expect((await screen.findAllByText('Beograd → München', {}, SLOW)).length).toBeGreaterThan(0);
    expect(AsyncStorage.removeItem).not.toHaveBeenCalledWith('tracking');
  });

  it('stays on login after a wrong password', async () => {
    jest.spyOn(scenarioApi, 'me').mockResolvedValueOnce(null);
    const app = await renderApp();
    await waitFor(() => expect(app.getPathname()).toBe('/login'), SLOW);

    await fireEvent.changeText(screen.getByTestId('login-email'), 'marko.petrovic@petrovic-transport.rs');
    await fireEvent.changeText(screen.getByTestId('login-password'), 'wrong');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByText('These credentials do not match our records.', {}, SLOW)).toBeOnTheScreen();
    expect(app.getPathname()).toBe('/login');
  });

  it('sends the driver back to login once logged out', async () => {
    const app = await renderApp();
    await waitFor(() => expect(app.getPathname()).toBe('/trip'), SLOW);

    await act(() => appQueryClient.setQueryData(['me'], null));

    await waitFor(() => expect(app.getPathname()).toBe('/login'), SLOW);
  });

  it('refreshes the token once on mount and again whenever the app becomes active', async () => {
    const refresh = jest.spyOn(scenarioApi, 'refreshTokenIfDue');
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() };
    });
    const app = await renderApp();
    await waitFor(() => expect(app.getPathname()).toBe('/trip'), SLOW);
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(() => listeners.forEach((listener) => listener('background')));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(() => listeners.forEach((listener) => listener('active')));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('a launch in the background (a zone event) does not refresh the token until the app becomes active', async () => {
    AppState.currentState = 'background';
    const refresh = jest.spyOn(scenarioApi, 'refreshTokenIfDue');
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() };
    });
    const app = await renderApp();
    await waitFor(() => expect(app.getPathname()).toBe('/trip'), SLOW);
    expect((await screen.findAllByText('Beograd → München', {}, SLOW)).length).toBeGreaterThan(0);
    expect(refresh).not.toHaveBeenCalled();

    await act(() => {
      AppState.currentState = 'active';
      listeners.forEach((listener) => listener('active'));
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('shows login when the refresh says the session ended', async () => {
    jest.spyOn(scenarioApi, 'refreshTokenIfDue').mockRejectedValue(new ApiError('auth.expired'));
    const app = await renderApp();

    await waitFor(() => expect(app.getPathname()).toBe('/login'), SLOW);
  });

  it('keeps the driver signed in when the refresh fails for another reason', async () => {
    jest.spyOn(scenarioApi, 'refreshTokenIfDue').mockRejectedValue(new ApiError('network'));
    const app = await renderApp();

    await waitFor(() => expect(app.getPathname()).toBe('/trip'), SLOW);
  });

  it('keeps a logged-out driver out of the tabs and the crossings modal', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(scenarioApi, 'me').mockResolvedValue(null);
    const app = await renderApp('/crossings');

    await waitFor(() => expect(app.getPathname()).toBe('/login'), SLOW);
  });
});
