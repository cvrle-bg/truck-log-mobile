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
