import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { AppState, type AppStateStatus } from 'react-native';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';
import { createTestQueryClient, providersWrapper } from '@/test/renderWithProviders';

import { LOCATION_TASK, ZONE_TASK, resetTrackingPermissionMemory, stopTracking } from '../controller';
import { outboxItems, sendNow } from '../outbox';
import { loadFencePoint, loadPendingFence, loadState, savePausePoint, savePendingFence, saveState } from '../store';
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

  it('a standing status still waiting for a centre: tried again at start and back in the app, then its zone starts', async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() };
    });
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    // „Na granici” (at the border): a standing status.
    const current = (await api.cabin()).active!.current_status_ulid!;
    await savePendingFence(current);
    const vague = { coords: { latitude: 44.9, longitude: 20.5, accuracy: 400 }, timestamp: Date.now() } as never;
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(vague);

    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });
    await waitFor(() => expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(await loadFencePoint()).toBeNull();
    expect(Location.startGeofencingAsync).not.toHaveBeenCalled();

    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce({ coords: { latitude: 44.8125, longitude: 20.4012, accuracy: 15 }, timestamp: Date.now() } as never);
    await act(() => listeners.forEach((listener) => listener('active')));

    await waitFor(async () => expect(await loadFencePoint()).toEqual({ statusUlid: current, coords: { lat: 44.8125, lng: 20.4012 } }));
    expect(await loadPendingFence()).toBeNull();
    await waitFor(() => expect(Location.startGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK, [expect.objectContaining({ identifier: `status:${current}` })]));
  });

  it('a status waiting for a centre that is no longer the current standing one: forgotten, no reading', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    const cabin = jest.spyOn(api, 'cabin');
    await savePendingFence('S-OLD');

    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(cabin).toHaveBeenCalled());
    await waitFor(async () => expect(await loadPendingFence()).toBeNull());
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('a cabin that still shows the previous status does not drop the new status’s wait (no reading either)', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    const cabin = jest.spyOn(api, 'cabin');
    // Marked on the phone; this cabin is from before the refetch, so the status is not reached in it yet.
    const marked = (await api.cabin()).active!.next_status_ulid!;
    await savePendingFence(marked);

    await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });

    await waitFor(() => expect(cabin).toHaveBeenCalledTimes(2));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(await loadPendingFence()).toBe(marked);
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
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

  it('logs why the cabin asks to watch what it does, once per change', async () => {
    const events: LogEvent[] = [];
    const remove = addSink({ write: (event) => void events.push(event) });
    try {
      const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
      await renderHook(() => useTracking(), { wrapper: providersWrapper(api, createTestQueryClient()) });

      await waitFor(() => expect(events.some((e) => e.area === 'tracking.watch')).toBe(true));
      const watch = events.filter((e) => e.area === 'tracking.watch');
      expect(watch).toHaveLength(1);
      expect(watch[0]).toMatchObject({ severity: 'info', attributes: { trip_active: true, pause_open: true, pause_kind_alerts: true, pause_has_start_point: false } });
    } finally {
      remove();
    }
  });
});
