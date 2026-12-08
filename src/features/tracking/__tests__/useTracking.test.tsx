import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { AppState, type AppStateStatus } from 'react-native';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { createTestQueryClient, providersWrapper } from '@/test/renderWithProviders';

import { LOCATION_TASK, ZONE_TASK, resetTrackingPermissionMemory, stopTracking } from '../controller';
import { outboxItems, sendNow } from '../outbox';
import { loadState, savePausePoint, saveState } from '../store';
import { useTracking } from '../useTracking';

const HERE = { lat: 44.7866, lng: 20.4489 };

beforeEach(async () => {
  await AsyncStorage.clear();
  resetTrackingPermissionMemory();
});

describe('useTracking', () => {
  it('a running pause with alerts and no start point: location updates start at once', async () => {
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });

    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(Location.startLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK, expect.any(Object)));
    expect(Location.startGeofencingAsync).not.toHaveBeenCalled();
  });

  it('the start point saved later: the pause zone starts and the location updates stop', async () => {
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
    const pause = (await api.cabin()).active!.open_pause!;
    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });
    await waitFor(() => expect(Location.startLocationUpdatesAsync).toHaveBeenCalled());

    await act(() => savePausePoint(pause.ulid, HERE));

    await waitFor(() => expect(Location.startGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK, [expect.objectContaining({ identifier: `pause:${pause.ulid}` })]));
    await waitFor(() => expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK));
  });

  it('a pause already started from its saved point: only the zone', async () => {
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
    const pause = (await api.cabin()).active!.open_pause!;
    await savePausePoint(pause.ulid, HERE);

    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1));
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('back in the app: syncs again, so what the background could not start runs now', async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() };
    });
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
    const pause = (await api.cabin()).active!.open_pause!;
    await savePausePoint(pause.ulid, HERE);
    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });
    await waitFor(() => expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1));
    // The zone task saw the exit, but could not start the location updates in the background.
    await saveState({ ...(await loadState())!, pauseLeftZone: true });

    await act(() => listeners.forEach((listener) => listener('background')));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();

    await act(() => listeners.forEach((listener) => listener('active')));

    await waitFor(() => expect(Location.startLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK, expect.any(Object)));
    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
  });

  it('the store cleared by a session end while still mounted: nothing starts again, also not on return to the app', async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: () => listeners.splice(listeners.indexOf(listener as (state: AppStateStatus) => void), 1) };
    });
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
    const pause = (await api.cabin()).active!.open_pause!;
    await savePausePoint(pause.ulid, HERE);
    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });
    await waitFor(() => expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1));

    await act(() => stopTracking());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(() => listeners.forEach((listener) => listener('active')));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(await Location.hasStartedGeofencingAsync(ZONE_TASK)).toBe(false);
  });

  it('at start and back in the app: what the outbox kept is sent', async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() };
    });
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    const send = jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    const item = { kind: 'status_location', tripUlid: 'T1', statusUlid: 'S1', coords: HERE } as const;
    await sendNow(api, item);
    expect(send).toHaveBeenCalledTimes(1);

    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));

    send.mockResolvedValue();
    await act(() => listeners.forEach((listener) => listener('active')));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenLastCalledWith('T1', 'S1', HERE);
    await waitFor(async () => expect(await outboxItems()).toEqual([]));
  });

  it('a trip with nothing to watch starts nothing', async () => {
    const api = new MockApi({ scenario: 'no_trip', latencyMs: 0 });
    const cabin = jest.spyOn(api, 'cabin');

    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(cabin).toHaveBeenCalled());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(Location.startGeofencingAsync).not.toHaveBeenCalled();
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });
});
