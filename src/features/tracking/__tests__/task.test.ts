import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { api } from '@/api';
import { ApiError } from '@/api/errors';
import { registerSessionClient } from '@/api/session';
import type { Cabin, Coords, Tracking } from '@/api/types';
import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';
import { createTestQueryClient } from '@/test/renderWithProviders';

import * as accuracyLog from '../accuracyLog';
import { stopLocationUpdates, stopTracking, syncTracking } from '../controller';
import { flushOutbox, outboxItems, sendNow } from '../outbox';
import { initialState, syncState, type TrackingTarget } from '../rules';
import { loadState, loadTarget, saveState, saveTarget } from '../store';
import { LOCATION_TASK, SERVER_CHECK_EVERY_MS, SERVER_CHECK_TIMEOUT_MS, ZONE_TASK } from '../task';

type Executor = (body: unknown) => Promise<unknown>;
const { executors } = jest.requireMock<{ executors: Map<string, Executor> }>('expo-task-manager');

const TRACKING: Tracking = { pause_speed_kmh: 30, pause_sustain_min: 3, driver_repeat_min: 5, owner_after_min: 10, static_fence_m: 500 };
const LAT = 44.7866123;
const BELGRADE: Coords = { lat: LAT, lng: 20.4489 };
const T0 = Date.parse('2026-12-05T10:00:00Z');
const MIN = 60_000;

const PAUSE_TARGET: TrackingTarget = {
  tripUlid: 'T1',
  pause: { ulid: 'P1', startedAt: '2026-12-05T09:50:00Z', center: BELGRADE },
  fence: null,
  tracking: TRACKING,
};
const FENCE_TARGET: TrackingTarget = { tripUlid: 'T1', pause: null, fence: { statusUlid: 'S1', center: BELGRADE }, tracking: TRACKING };

function body(data: unknown, error: { code: string; message: string } | null = null) {
  return { data, error, executionInfo: { eventId: 'e1', taskName: 'x' } };
}

const zone = (eventType: number, identifier: string) =>
  executors.get(ZONE_TASK)!(body({ eventType, region: { identifier, latitude: LAT, longitude: 20.4489, radius: 300, state: eventType === 2 ? 2 : 1 } }));

/**
 * Where the truck is at `at`, driving north at `kmh` since T0. The tests drive at 33 km/h: with 20 m fixes the
 * 1500 m driving needs (30 km/h over 3 min) is proven at 3:00 (1650 − 40 m), not at 2:30 (1375 − 40 m).
 */
const latAt = (at: number, kmh: number): number => LAT + ((kmh / 3.6) * ((at - T0) / 1000)) / 111_195;
const coordsAt = (at: number, kmh: number): Coords => ({ lat: latAt(at, kmh), lng: 20.4489 });

/** One location every 30 s at `kmh`, from `fromMin` to `toMin` (both included), each delivered on its own at its own time. */
async function drive(fromMin: number, toMin: number, kmh: number): Promise<void> {
  for (let at = T0 + fromMin * MIN; at <= T0 + toMin * MIN; at += 30_000) {
    await deliverAt(at, kmh);
  }
}

/** One location delivered at `at` (the phone's clock is set to it). */
async function deliverAt(at: number, kmh: number): Promise<void> {
  jest.setSystemTime(at);
  await executors.get(LOCATION_TASK)!(body({ locations: [location(at, kmh)] }));
}

function location(at: number, kmh: number) {
  return { coords: { latitude: latAt(at, kmh), longitude: 20.4489, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: kmh / 3.6 }, timestamp: at };
}

const notificationIds = () => jest.mocked(Notifications.scheduleNotificationAsync).mock.calls.map(([request]) => request.identifier);

let events: LogEvent[];
let removeSink: () => void;

beforeEach(async () => {
  // A fake clock (the report pacing reads it); promises and storage still run for real.
  jest.useFakeTimers({ now: T0, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  await AsyncStorage.clear();
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});

afterEach(() => {
  removeSink();
  jest.useRealTimers();
});

describe('tracking tasks', () => {
  it('are both defined when the module loads', () => {
    expect(ZONE_TASK).toBe('toura-zones');
    expect(LOCATION_TASK).toBe('toura-location');
    expect(executors.has(ZONE_TASK)).toBe(true);
    expect(executors.has(LOCATION_TASK)).toBe(true);
  });
});

describe('zone task', () => {
  it('leaving the status zone starts the location updates once, with no alert (the distance rule decides); entering does nothing', async () => {
    await saveTarget(FENCE_TARGET);

    await zone(Location.GeofencingEventType.Enter, 'status:S1');
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();

    await zone(Location.GeofencingEventType.Exit, 'status:S1');
    await zone(Location.GeofencingEventType.Exit, 'status:S1');

    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect((await loadState())?.leftZone).toBe(true);
  });

  it('leaving the pause zone starts the location updates once', async () => {
    await saveTarget(PAUSE_TARGET);

    await zone(Location.GeofencingEventType.Exit, 'pause:P1');
    await zone(Location.GeofencingEventType.Exit, 'pause:P1');

    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK, expect.objectContaining({
      accuracy: Location.Accuracy.Balanced,
      distanceInterval: 50,
      timeInterval: 30_000,
      deferredUpdatesInterval: 10_000,
      activityType: Location.ActivityType.AutomotiveNavigation,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: { notificationTitle: 'Toura watches whether the truck moves', notificationBody: 'You are warned only if the truck starts to drive.', killServiceOnDestroy: false },
    }));
    expect((await loadState())?.leftZone).toBe(true);
  });

  it('without a target: no alert, no updates, and the zones that have nothing to watch are stopped', async () => {
    await Location.startGeofencingAsync(ZONE_TASK, []);

    await zone(Location.GeofencingEventType.Exit, 'status:S1');

    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(Location.stopGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK);
    expect(await Location.hasStartedGeofencingAsync(ZONE_TASK)).toBe(false);
  });

  it('without a target and no zones running: stops nothing', async () => {
    await zone(Location.GeofencingEventType.Exit, 'status:S1');

    expect(Location.stopGeofencingAsync).not.toHaveBeenCalled();
  });
});

describe('zone task on Android (location updates run from the pause start, started by the app)', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  it('leaving the pause zone with the updates already running: no start, no throw', async () => {
    await saveTarget(PAUSE_TARGET);
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    jest.mocked(Location.startLocationUpdatesAsync).mockClear();

    await expect(zone(Location.GeofencingEventType.Exit, 'pause:P1')).resolves.toBeUndefined();

    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect((await loadState())?.leftZone).toBe(true);
    expect(events.filter((e) => e.severity === 'error')).toEqual([]);
  });

  it('leaving the pause zone with no updates running: never a service start from the background, one info line', async () => {
    await saveTarget(PAUSE_TARGET);

    await zone(Location.GeofencingEventType.Exit, 'pause:P1');

    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(events.filter((e) => e.area === 'tracking.location')).toMatchObject([{ severity: 'info', source: 'os' }]);
  });

  it('leaving the status zone: no service start from the background either, and no alert', async () => {
    await saveTarget(FENCE_TARGET);

    await zone(Location.GeofencingEventType.Exit, 'status:S1');

    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});

describe('location task without a target', () => {
  it('stops the location updates that have nothing to watch', async () => {
    await Location.startLocationUpdatesAsync(LOCATION_TASK);

    await deliverAt(T0, 33);

    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});

/** A cabin as the server check reads it: the active trip, its open pause and its current status. */
function cabin(active: { ulid: string; open_pause: { ulid: string } | null; current_status_ulid: string | null } | null): Cabin {
  return { active, tracking: TRACKING } as unknown as Cabin;
}
const CABIN_STILL_PAUSED = cabin({ ulid: 'T1', open_pause: { ulid: 'P1' }, current_status_ulid: 'S1' });

describe('location task', () => {
  beforeEach(async () => {
    await saveTarget(PAUSE_TARGET);
    await saveState({ ...initialState(PAUSE_TARGET), leftZone: true });
    // The server still has the pause running, unless a test says otherwise.
    jest.spyOn(api, 'cabin').mockResolvedValue(CABIN_STILL_PAUSED);
  });

  it('1650 m in 3 min: one loud alert and one movement report from where the move started, at its average speed', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();

    await drive(0, 3, 33);

    expect(notificationIds()).toEqual(['movement-alert']);
    const request = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0];
    expect(request.content).toMatchObject({ title: 'The truck is moving during the pause', body: 'End the pause if you are driving.', sound: 'default', interruptionLevel: 'timeSensitive' });
    expect(request.trigger).toBeNull();
    expect(report).toHaveBeenCalledTimes(1);
    // (1650 − 40) m / 180 s = 32 km/h.
    expect(report).toHaveBeenCalledWith('T1', 'P1', { detectedAt: new Date(T0).toISOString(), coords: coordsAt(T0 + 3 * MIN, 33), speedKmh: 32 });
  });

  it('a parked truck with jumpy coarse fixes (300 m, 500 m apart, no speed): no alert, no report', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();
    const farLat = LAT + 500 / 111_195;

    for (let i = 0; i <= 20; i += 1) {
      const at = T0 + i * 30_000;
      jest.setSystemTime(at);
      const coords = { latitude: i % 2 === 0 ? LAT : farLat, longitude: 20.4489, accuracy: 300, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
      await executors.get(LOCATION_TASK)!(body({ locations: [{ coords, timestamp: at }] }));
    }

    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect((await loadState())?.fixes).toEqual([]);
  });

  /** One fix delivered on its own at `at`, with no device speed. */
  async function deliverFix(at: number, latitude: number, accuracy: number | null): Promise<void> {
    jest.setSystemTime(at);
    const coords = { latitude, longitude: 20.4489, accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
    await executors.get(LOCATION_TASK)!(body({ locations: [{ coords, timestamp: at }] }));
  }

  it('a parked phone with ±500 m cell jitter (500 m accuracy) every 30 s for 20 min: no alert, no report', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();
    const jitter = [500, -500, 250, -250, 0];

    for (let i = 0; i <= 40; i += 1) {
      await deliverFix(T0 + i * 30_000, LAT + jitter[i % jitter.length] / 111_195, 500);
    }

    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('only coarse fixes (300–800 m) prove nothing, even of a truck at 80 km/h: no alert, no report', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();
    const accuracies = [300, 500, 800, 400, 600, 700];

    for (let i = 0; i <= 12; i += 1) {
      await deliverFix(T0 + i * 30_000, LAT + ((80 / 3.6) * 30 * i) / 111_195, accuracies[i % accuracies.length]);
    }

    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('the device speed is not used: precise fixes 500 m apart every 30 s alert even when it says 0', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();

    for (let i = 0; i <= 7; i += 1) {
      jest.setSystemTime(T0 + i * 30_000);
      const coords = { latitude: LAT + (500 * i) / 111_195, longitude: 20.4489, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: 0 };
      await executors.get(LOCATION_TASK)!(body({ locations: [{ coords, timestamp: T0 + i * 30_000 }] }));
    }

    expect(notificationIds()).toEqual(['movement-alert']);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('counts fixes per accuracy and logs the counts once when the location updates stop (no coordinates)', async () => {
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    jest.spyOn(api, 'reportMovement').mockResolvedValue();
    const accuracies = [10, 20, 50, 300, 900, null];

    for (const [i, accuracy] of accuracies.entries()) {
      await deliverFix(T0 + i * 30_000, LAT, accuracy);
    }
    expect(events.filter((e) => e.area === 'tracking.accuracy')).toEqual([]);

    await stopLocationUpdates();

    const lines = events.filter((e) => e.area === 'tracking.accuracy');
    expect(lines).toMatchObject([{ severity: 'info', source: 'os', attributes: { le_20m: 2, le_100m: 1, le_500m: 1, over_500m: 1, no_accuracy: 1 } }]);
    expect(JSON.stringify(lines)).not.toContain('44.78');

    // Counted afresh after the stop: a second stop with nothing counted logs nothing.
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    await stopLocationUpdates();
    expect(events.filter((e) => e.area === 'tracking.accuracy')).toHaveLength(1);
  });

  it('while the updates run, the counts are logged at most every 30 min', async () => {
    jest.spyOn(api, 'reportMovement').mockResolvedValue();

    for (let i = 0; i <= 70; i += 1) {
      await deliverFix(T0 + i * 30_000, LAT, 20);
    }

    const lines = events.filter((e) => e.area === 'tracking.accuracy');
    expect(lines).toHaveLength(1);
    expect(lines[0].attributes).toEqual({ le_20m: 61, le_100m: 0, le_500m: 0, over_500m: 0, no_accuracy: 0 });
  });

  it('a batch of locations is evaluated sample by sample', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();
    const locations = Array.from({ length: 7 }, (_, i) => location(T0 + i * 30_000, 50));

    await executors.get(LOCATION_TASK)!(body({ locations }));

    expect(notificationIds()).toEqual(['movement-alert']);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('a report that fails for lack of signal is sent again with the next location, and never after a 204', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();

    await drive(0, 3, 33);
    expect(report).toHaveBeenCalledTimes(1);

    await drive(3.5, 3.5, 33);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls[1]).toEqual(report.mock.calls[0]);

    await drive(4, 5, 33);
    expect(report).toHaveBeenCalledTimes(2);
    expect((await loadState())?.movementSent).toBe(true);
  });

  it.each(['server.error', 'auth.throttled', 'unknown'] as const)('%s keeps the report for the next location', async (code) => {
    const report = jest.spyOn(api, 'reportMovement').mockRejectedValueOnce(new ApiError(code)).mockResolvedValue();

    await drive(0, 3.5, 33);

    expect(report).toHaveBeenCalledTimes(2);
  });

  it.each(['pause.no_movement_alerts', 'validation.invalid'] as const)('a refusal (%s) is not sent again', async (code) => {
    const report = jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError(code));

    await drive(0, 5, 33);

    expect(report).toHaveBeenCalledTimes(1);
    expect((await loadState())?.movementSent).toBe(true);
  });

  it.each(['pause.none_running', 'not_found', 'forbidden'] as const)(
    '%s: the pause is over (or not ours): no more reports, the pause leaves the target, location updates stop',
    async (code) => {
      await Location.startLocationUpdatesAsync(LOCATION_TASK);
      const report = jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError(code));

      await drive(0, 5, 33);

      expect(report).toHaveBeenCalledTimes(1);
      expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
      expect(await loadTarget()).toBeNull();
      expect(notificationIds()).toEqual(['movement-alert']);
    },
  );

  it('pause over with a standing status still watched: only the fence stays, its zone keeps running', async () => {
    await saveTarget({ ...PAUSE_TARGET, fence: { statusUlid: 'S1', center: BELGRADE } });
    await Location.startGeofencingAsync(ZONE_TASK, []);
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError('pause.none_running'));

    await drive(0, 3, 33);

    expect(await loadTarget()).toEqual({ ...PAUSE_TARGET, pause: null, fence: { statusUlid: 'S1', center: BELGRADE } });
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
    expect(Location.stopGeofencingAsync).not.toHaveBeenCalled();
  });

  it('auth.expired: the session is over, tracking stops and the store is cleared', async () => {
    await Location.startGeofencingAsync(ZONE_TASK, []);
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    const report = jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError('auth.expired'));

    await drive(0, 8, 33);

    expect(report).toHaveBeenCalledTimes(1);
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
    expect(Location.stopGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK);
    expect(await loadTarget()).toBeNull();
    expect(await loadState()).toBeNull();
    expect(notificationIds()).toEqual(['movement-alert']);
  });

  it('auth.expired with the app open: the driver is signed out there first (me empty), then tracking stops', async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(['me'], { id: 1 });
    const unregister = registerSessionClient(queryClient);
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError('auth.expired'));

    await drive(0, 3, 33);

    expect(queryClient.getQueryData(['me'])).toBeNull();
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
    expect(await loadTarget()).toBeNull();
    // One stop, not two at once (a second stop of a stopped task throws on Android).
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledTimes(1);
    expect(events.filter((e) => e.severity === 'error')).toEqual([]);
    unregister();
    queryClient.clear();
  });

  it('a report that failed waits in the outbox; a flush (the app comes to the front) sends it while the truck stands, unchanged', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();

    await drive(0, 3, 33);
    expect(report).toHaveBeenCalledTimes(1);
    expect(await outboxItems()).toHaveLength(1);

    // No more locations: the truck stands. An hour later the app comes to the front.
    jest.setSystemTime(T0 + 63 * MIN);
    await flushOutbox(api);

    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls[1]).toEqual(['T1', 'P1', { detectedAt: new Date(T0).toISOString(), coords: coordsAt(T0 + 3 * MIN, 33), speedKmh: 32 }]);
    expect(await outboxItems()).toEqual([]);
  });

  it('a pending report is still sent after the pause target is gone (the server decides)', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();
    await drive(0, 3, 33);

    await syncTracking(null);
    await flushOutbox(api);

    expect(report).toHaveBeenCalledTimes(2);
  });

  it('the task wake flushes the outbox too (at most every 30 s): a status position kept earlier goes out', async () => {
    const status = jest.spyOn(api, 'sendStatusLocation').mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();
    await sendNow(api, { kind: 'status_location', tripUlid: 'T1', statusUlid: 'S1', coords: BELGRADE });

    await deliverAt(T0 + 10_000, 0);
    expect(status).toHaveBeenCalledTimes(1);

    await deliverAt(T0 + 30_000, 0);
    expect(status).toHaveBeenCalledTimes(2);
    expect(await outboxItems()).toEqual([]);
  });

  it('retries are at least 30 s apart, by the phone clock kept on the phone', async () => {
    const report = jest.spyOn(api, 'reportMovement').mockRejectedValueOnce(new ApiError('network')).mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();

    await drive(0, 3, 33);
    expect(report).toHaveBeenCalledTimes(1);

    await deliverAt(T0 + 3 * MIN + 10_000, 33);
    await deliverAt(T0 + 3 * MIN + 20_000, 33);
    expect(report).toHaveBeenCalledTimes(1);

    await deliverAt(T0 + 3 * MIN + 30_000, 33);
    expect(report).toHaveBeenCalledTimes(2);

    await deliverAt(T0 + 3 * MIN + 45_000, 33);
    expect(report).toHaveBeenCalledTimes(2);
    await deliverAt(T0 + 4 * MIN, 33);
    expect(report).toHaveBeenCalledTimes(3);
    expect((await loadState())?.movementSent).toBe(true);
  });

  it('still moving 5 min after the first alert: alerted again, both loud', async () => {
    jest.spyOn(api, 'reportMovement').mockResolvedValue();

    await drive(0, 8, 33);

    const calls = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls.map(([request]) => request);
    expect(calls.map((request) => request.identifier)).toEqual(['movement-alert', 'movement-alert']);
    expect(calls[0].content).toMatchObject({ sound: 'default', interruptionLevel: 'timeSensitive' });
    expect(calls[1].content).toMatchObject({ sound: 'default', interruptionLevel: 'timeSensitive' });
  });

  it('a handler called with an error logs it and does not throw', async () => {
    await expect(executors.get(LOCATION_TASK)!(body(null, { code: 'E_LOCATION', message: 'location unavailable' }))).resolves.toBeUndefined();
    await expect(executors.get(ZONE_TASK)!(body(null, { code: 'E_GEOFENCING', message: 'geofencing failed' }))).resolves.toBeUndefined();

    expect(events.filter((e) => e.area === 'tracking.task')).toMatchObject([
      { severity: 'error', source: 'os' },
      { severity: 'error', source: 'os' },
    ]);
  });

  it('a failure inside the handler is logged, not thrown', async () => {
    jest.mocked(Notifications.scheduleNotificationAsync).mockRejectedValueOnce(new Error('no notifications'));
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();

    await expect(drive(0, 3, 33)).resolves.toBeUndefined();

    expect(events.filter((e) => e.area === 'tracking.alert')).toMatchObject([{ severity: 'error' }]);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('never logs a coordinate', async () => {
    jest.spyOn(api, 'reportMovement').mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();
    await executors.get(LOCATION_TASK)!(body(null, { code: 'E_LOCATION', message: 'location unavailable' }));

    await drive(0, 8, 33);
    await zone(Location.GeofencingEventType.Exit, 'pause:P1');

    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain(String(LAT));
    expect(JSON.stringify(events)).not.toContain('44.78');
    expect(JSON.stringify(events)).not.toContain('20.44');
  });

  describe('the log of every step (owner 11.12.)', () => {
    const judged = () => events.filter((e) => e.area === 'tracking.location' && e.message.startsWith('locations judged'));

    it('each delivery says in one line how far the truck got and why it did or did not alert, up to the first alert', async () => {
      jest.spyOn(api, 'reportMovement').mockResolvedValue();

      await drive(0, 3, 33);

      expect(judged()[0].message).toBe('locations judged: no move measured yet; driving needs 1500 m within 3 min: not_far_enough');
      const last = judged()[judged().length - 1];
      expect(last.message).toMatch(/^locations judged: moved 16\d\d m in 180 s \(32 km\/h\); driving needs 1500 m within 3 min: alert_first$/);
      expect(last.attributes).toMatchObject({
        samples: 1,
        reason: 'alert_first',
        over_s: 180,
        kmh: 32,
        needed_m: 1500,
        window_min: 3,
        from_pause_start_m: 1650,
        accuracy_best_m: 20,
      });
      expect(events.find((e) => e.area === 'tracking.alert')).toMatchObject({
        severity: 'info',
        message: 'movement-alert handed to the system',
        attributes: { loud: true, notifications: 'granted' },
      });
      expect(events.find((e) => e.area === 'tracking.movement')).toMatchObject({ message: 'movement report handed to the outbox', attributes: { speed_kmh: 32 } });
      expect(events.find((e) => e.area === 'tracking.server_check' && e.message === 'server answered')).toMatchObject({ attributes: { pause_open: true } });
    });

    it('a parked phone with cell jitter: every delivery says its fixes are too coarse, never an alert', async () => {
      const farLat = LAT + 500 / 111_195;
      for (let i = 0; i <= 10; i += 1) {
        const at = T0 + i * 30_000;
        jest.setSystemTime(at);
        const coords = { latitude: i % 2 === 0 ? LAT : farLat, longitude: 20.4489, accuracy: 500, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
        await executors.get(LOCATION_TASK)!(body({ locations: [{ coords, timestamp: at }] }));
      }

      const reasons = new Set(judged().map((e) => e.attributes?.reason));
      expect([...reasons]).toEqual(['too_coarse']);
      expect(judged()[0].attributes).toMatchObject({ too_coarse: 1, accuracy_worst_m: 500 });
      expect(judged()[0].message).toBe('locations judged: too coarse (500 m, needs 100 m or better); driving needs 1500 m within 3 min: too_coarse');
    });

    it('a zone event names the zone kind, never its id', async () => {
      await zone(Location.GeofencingEventType.Exit, 'pause:P1');

      expect(events.find((e) => e.area === 'tracking.zone')).toMatchObject({ message: 'zone left', attributes: { zone: 'pause' } });
      expect(JSON.stringify(events.filter((e) => e.area === 'tracking.zone'))).not.toContain('P1');
    });

    it('every task run ends by flushing the log sinks', async () => {
      const flush = jest.fn(() => Promise.resolve());
      const remove = addSink({ write: () => {}, flush });
      try {
        await deliverAt(T0, 0);
        await zone(Location.GeofencingEventType.Enter, 'pause:P1');
        expect(flush).toHaveBeenCalledTimes(2);
      } finally {
        remove();
      }
    });
  });
});

describe('location task: the server check', () => {
  beforeEach(async () => {
    await saveTarget(PAUSE_TARGET);
    await saveState({ ...initialState(PAUSE_TARGET), leftZone: true });
    await Location.startGeofencingAsync(ZONE_TASK, []);
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
  });

  it('before the first alert: the pause ended on the server → no alert, no report, tracking stopped', async () => {
    const check = jest.spyOn(api, 'cabin').mockResolvedValue(cabin({ ulid: 'T1', open_pause: null, current_status_ulid: 'S1' }));
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();

    await drive(0, 3, 33);

    expect(check).toHaveBeenCalledTimes(1);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
    expect(await Location.hasStartedGeofencingAsync(ZONE_TASK)).toBe(false);
    expect(await loadTarget()).toBeNull();
  });

  it('the pause ended but the standing status is still current: only its zone keeps running', async () => {
    const withFence = { ...PAUSE_TARGET, fence: { statusUlid: 'S1', center: BELGRADE } };
    await saveTarget(withFence);
    jest.spyOn(api, 'cabin').mockResolvedValue(cabin({ ulid: 'T1', open_pause: null, current_status_ulid: 'S1' }));

    await drive(0, 3, 33);

    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await loadTarget()).toEqual({ ...withFence, pause: null });
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
    expect(jest.mocked(Location.startGeofencingAsync).mock.calls.at(-1)?.[1]?.map((r) => r.identifier)).toEqual(['status:S1']);
  });

  it.each([['network', new ApiError('network')], ['server.error', new ApiError('server.error')], ['a TypeError', new TypeError('boom')]])(
    'the check fails (%s): the alert comes anyway, and the report',
    async (_name, error) => {
      jest.spyOn(api, 'cabin').mockRejectedValue(error);
      const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();

      await drive(0, 3, 33);

      expect(notificationIds()).toEqual(['movement-alert']);
      expect(report).toHaveBeenCalledTimes(1);
    },
  );

  it('no answer within 10 s: the alert comes anyway', async () => {
    jest.spyOn(api, 'cabin').mockImplementation(() => new Promise(() => undefined));
    jest.spyOn(api, 'reportMovement').mockResolvedValue();
    await drive(0, 2.5, 33);

    const last = deliverAt(T0 + 3 * MIN, 33);
    await jest.advanceTimersByTimeAsync(SERVER_CHECK_TIMEOUT_MS);
    await last;

    expect(notificationIds()).toEqual(['movement-alert']);
  });

  it('the pause is still running: the alert comes; checked again before each loud repeat', async () => {
    const check = jest.spyOn(api, 'cabin').mockResolvedValue(CABIN_STILL_PAUSED);
    jest.spyOn(api, 'reportMovement').mockResolvedValue();

    await drive(0, 8, 33);

    expect(notificationIds()).toEqual(['movement-alert', 'movement-alert']);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('the pause ended on the web after the first alert: no repeat, tracking stopped', async () => {
    const check = jest.spyOn(api, 'cabin').mockResolvedValueOnce(CABIN_STILL_PAUSED)
      .mockResolvedValue(cabin({ ulid: 'T1', open_pause: null, current_status_ulid: 'S1' }));
    jest.spyOn(api, 'reportMovement').mockResolvedValue();

    await drive(0, 8, 33);

    expect(notificationIds()).toEqual(['movement-alert']);
    expect(check).toHaveBeenCalledTimes(2);
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
  });

  it('auth.expired: the session ends, no alert', async () => {
    jest.spyOn(api, 'cabin').mockRejectedValue(new ApiError('auth.expired'));

    await drive(0, 3, 33);

    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await loadTarget()).toBeNull();
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
  });

  it('a check that worked flushes the outbox at once (not paced)', async () => {
    jest.spyOn(api, 'cabin').mockResolvedValue(CABIN_STILL_PAUSED);
    jest.spyOn(api, 'reportMovement').mockResolvedValue();
    const status = jest.spyOn(api, 'sendStatusLocation').mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();
    await drive(0, 2.5, 33);
    jest.setSystemTime(T0 + 2.5 * MIN + 20_000);
    await sendNow(api, { kind: 'status_location', tripUlid: 'T1', statusUlid: 'S1', coords: BELGRADE });

    await deliverAt(T0 + 3 * MIN, 33);

    expect(status).toHaveBeenCalledTimes(2);
    expect(await outboxItems()).toEqual([]);
  });

  /** Lets pending promises and storage run (setImmediate is real here). */
  async function until(condition: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !condition(); i += 1) await new Promise((resolve) => setImmediate(resolve));
  }

  /** The cabin call waits until the test answers it. */
  function heldCabin() {
    let answer: (cabin: Cabin) => void = () => undefined;
    const check = jest.spyOn(api, 'cabin').mockImplementation(() => new Promise<Cabin>((resolve) => (answer = resolve)));
    return { check, answer: (cabin: Cabin) => answer(cabin) };
  }

  it('the app moved to another pause while the check waited: the new pause is left alone (compare-and-set)', async () => {
    const { check, answer } = heldCabin();
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();
    await drive(0, 2.5, 33);
    const delivered = deliverAt(T0 + 3 * MIN, 33);
    await until(() => check.mock.calls.length === 1);

    // The driver ended pause P1 and started P2 (no start point yet: updates run from the start).
    const next: TrackingTarget = { ...PAUSE_TARGET, pause: { ulid: 'P2', startedAt: '2026-12-05T10:02:00Z', center: null } };
    await syncTracking(next);
    answer(cabin({ ulid: 'T1', open_pause: { ulid: 'P2' }, current_status_ulid: 'S1' }));
    await delivered;

    expect(await loadTarget()).toEqual(next);
    expect((await loadState())?.watchKey).toBe('T1|P2');
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(true);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('the same pause got other details while the check waited (a status zone arrived): the alert and the report still come, for the target stored now', async () => {
    const { check, answer } = heldCabin();
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();
    await drive(0, 2.5, 33);
    const delivered = deliverAt(T0 + 3 * MIN, 33);
    await until(() => check.mock.calls.length === 1);

    const withFence: TrackingTarget = { ...PAUSE_TARGET, fence: { statusUlid: 'S1', center: BELGRADE } };
    await syncTracking(withFence);
    answer(CABIN_STILL_PAUSED);
    await delivered;

    expect(notificationIds()).toEqual(['movement-alert']);
    expect(jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0].content).toMatchObject({ sound: 'default', interruptionLevel: 'timeSensitive' });
    expect(report).toHaveBeenCalledTimes(1);
    expect(await loadTarget()).toEqual(withFence);
    expect((await loadState())?.movementSent).toBe(true);
  });

  it('the session ended while the check waited: nothing is saved, alerted or queued afterwards', async () => {
    const { check, answer } = heldCabin();
    const report = jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError('network'));
    await drive(0, 2.5, 33);
    const delivered = deliverAt(T0 + 3 * MIN, 33);
    await until(() => check.mock.calls.length === 1);

    await stopTracking();
    answer(CABIN_STILL_PAUSED);
    await delivered;

    expect(await loadTarget()).toBeNull();
    expect(await loadState()).toBeNull();
    expect(await outboxItems()).toEqual([]);
    expect(report).not.toHaveBeenCalled();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('the session ended while the samples were handled: their fixes are not saved into the cleared store', async () => {
    jest.spyOn(accuracyLog, 'countFixAccuracy').mockImplementationOnce(async () => {
      await stopTracking();
    });
    const check = jest.spyOn(api, 'cabin').mockResolvedValue(CABIN_STILL_PAUSED);

    await deliverAt(T0, 33);

    expect(await loadTarget()).toBeNull();
    expect(await loadState()).toBeNull();
    expect(check).not.toHaveBeenCalled();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('a report refused as pause.none_running after the app moved to another pause: the new pause is left alone', async () => {
    jest.spyOn(api, 'cabin').mockResolvedValue(CABIN_STILL_PAUSED);
    const next: TrackingTarget = { ...PAUSE_TARGET, pause: { ulid: 'P2', startedAt: '2026-12-05T10:02:00Z', center: null } };
    // While the report is on its way the driver ends P1 and starts P2; then the server refuses the report of P1.
    jest.spyOn(api, 'reportMovement').mockImplementation(async () => {
      await syncTracking(next);
      throw new ApiError('pause.none_running');
    });

    await drive(0, 3, 33);

    expect(await loadTarget()).toEqual(next);
    expect((await loadState())?.watchKey).toBe('T1|P2');
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(true);
    expect(events.filter((e) => e.message === 'what is watched changed meanwhile: left alone')).toHaveLength(1);
  });

  it('iOS: no check while nothing alerts', async () => {
    const check = jest.spyOn(api, 'cabin').mockResolvedValue(CABIN_STILL_PAUSED);

    await drive(0, 25, 0);

    expect(check).not.toHaveBeenCalled();
  });

  describe('Android (updates run all pause)', () => {
    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'android');
    });

    it('checks at most every 10 min while the truck stands', async () => {
      const check = jest.spyOn(api, 'cabin').mockResolvedValue(CABIN_STILL_PAUSED);

      await drive(0, 25, 0);

      expect(SERVER_CHECK_EVERY_MS).toBe(10 * MIN);
      expect(check).toHaveBeenCalledTimes(3);
    });

    it('the trip was completed elsewhere: zones and updates stop, nothing is watched', async () => {
      jest.spyOn(api, 'cabin').mockResolvedValue(cabin(null));

      await deliverAt(T0, 0);

      expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
      expect(await Location.hasStartedGeofencingAsync(ZONE_TASK)).toBe(false);
      expect(await loadTarget()).toBeNull();
    });
  });
});

describe('location task: a standing status (TM-009)', () => {
  const STILL_LOADING = cabin({ ulid: 'T1', open_pause: null, current_status_ulid: 'S1' });

  beforeEach(async () => {
    await saveTarget(FENCE_TARGET);
    await saveState({ ...initialState(FENCE_TARGET), leftZone: true });
    await Location.startGeofencingAsync(ZONE_TASK, []);
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    // The mock's latency runs on the faked timers: a report nobody answers would hold the outbox.
    jest.spyOn(api, 'reportStatusMovement').mockResolvedValue();
  });

  it('1650 m in 3 min during „Loading”: one loud status alert, after the server check, and one status report (TM-012)', async () => {
    const check = jest.spyOn(api, 'cabin').mockResolvedValue(STILL_LOADING);
    const pauseReport = jest.spyOn(api, 'reportMovement').mockResolvedValue();
    const report = jest.spyOn(api, 'reportStatusMovement').mockResolvedValue();

    await drive(0, 3, 33);

    expect(check).toHaveBeenCalledTimes(1);
    expect(notificationIds()).toEqual(['status-movement-alert']);
    const request = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0];
    expect(request.content).toMatchObject({ title: 'The truck is moving, but the status has not changed', body: 'Mark the next status if you are driving.', sound: 'default', interruptionLevel: 'timeSensitive' });
    expect(pauseReport).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('T1', 'S1', { detectedAt: expect.any(String), coords: expect.any(Object), speedKmh: expect.any(Number) });
    expect(await outboxItems()).toEqual([]);
    expect((await loadState())?.movementSent).toBe(true);
  });

  it('a repeated status alert sends no second report', async () => {
    jest.spyOn(api, 'cabin').mockResolvedValue(STILL_LOADING);
    const report = jest.spyOn(api, 'reportStatusMovement').mockResolvedValue();

    await drive(0, 13, 33);

    expect(notificationIds().length).toBeGreaterThan(1);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('without signal the status report waits in the outbox and goes with a later location', async () => {
    jest.spyOn(api, 'cabin').mockResolvedValue(STILL_LOADING);
    const report = jest.spyOn(api, 'reportStatusMovement').mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();

    await drive(0, 3, 33);
    expect(await outboxItems()).toMatchObject([{ kind: 'status_movement', statusUlid: 'S1' }]);

    await drive(4, 5, 33);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls[1]).toEqual(report.mock.calls[0]);
    expect(await outboxItems()).toEqual([]);
  });

  it.each(['trip.status_not_current', 'trip.status_no_movement_alerts', 'trip.not_active', 'forbidden'] as const)(
    '%s: the status is over (or not ours): not sent again, the status leaves the target, tracking stops',
    async (code) => {
      jest.spyOn(api, 'cabin').mockResolvedValue(STILL_LOADING);
      const report = jest.spyOn(api, 'reportStatusMovement').mockRejectedValue(new ApiError(code));

      await drive(0, 5, 33);

      expect(report).toHaveBeenCalledTimes(1);
      expect(await loadTarget()).toBeNull();
      expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
      expect(notificationIds()).toEqual(['status-movement-alert']);
    },
  );

  it.each(['trip.pause_running', 'validation.invalid', 'not_found'] as const)('%s: the report is not sent again, but the status stays watched', async (code) => {
    jest.spyOn(api, 'cabin').mockResolvedValue(STILL_LOADING);
    const report = jest.spyOn(api, 'reportStatusMovement').mockRejectedValue(new ApiError(code));

    await drive(0, 5, 33);

    expect(report).toHaveBeenCalledTimes(1);
    expect(await loadTarget()).toEqual(FENCE_TARGET);
    expect((await loadState())?.movementSent).toBe(true);
  });

  it('a waiting report of an older status refused as over leaves the status watched now alone', async () => {
    jest.spyOn(api, 'cabin').mockResolvedValue(STILL_LOADING);
    const report = jest.spyOn(api, 'reportStatusMovement').mockRejectedValueOnce(new ApiError('network'))
      .mockImplementation(async (_trip, status) => {
        if (status === 'S0') throw new ApiError('trip.status_not_current');
      });
    const kept = { detectedAt: '2026-12-05T09:30:00.000Z', coords: BELGRADE, speedKmh: 40 };
    await sendNow(api, { kind: 'status_movement', tripUlid: 'T1', statusUlid: 'S0', report: kept });

    await drive(0, 3, 33);

    expect(report.mock.calls.map(([, status]) => status)).toEqual(['S0', 'S0', 'S1']);
    expect(await loadTarget()).toEqual(FENCE_TARGET);
    expect(await outboxItems()).toEqual([]);
  });

  describe('a refused status report while a pause is watched with it', () => {
    const both = { ...PAUSE_TARGET, fence: { statusUlid: 'S1', center: BELGRADE } };

    beforeEach(async () => {
      await saveTarget(both);
      await saveState({ ...initialState(both), leftZone: true });
      jest.spyOn(api, 'cabin').mockResolvedValue(CABIN_STILL_PAUSED);
      jest.spyOn(api, 'reportMovement').mockResolvedValue();
    });

    async function keptStatusReport(code: 'trip.status_not_current' | 'trip.not_active'): Promise<void> {
      jest.spyOn(api, 'reportStatusMovement').mockRejectedValueOnce(new ApiError('network')).mockRejectedValue(new ApiError(code));
      await sendNow(api, { kind: 'status_movement', tripUlid: 'T1', statusUlid: 'S1', report: { detectedAt: '2026-12-05T09:30:00.000Z', coords: BELGRADE, speedKmh: 40 } });
    }

    it('the status is over: only the status leaves, the pause stays watched', async () => {
      await keptStatusReport('trip.status_not_current');

      await drive(0, 3, 33);

      expect(await loadTarget()).toEqual({ ...both, fence: null });
    });

    it('the trip is no longer active: nothing is watched, tracking stops', async () => {
      await keptStatusReport('trip.not_active');

      await drive(0, 3, 33);

      expect(await loadTarget()).toBeNull();
      expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
    });
  });

  it('after a pause in the same status a new drive sends a new report, with a later start', async () => {
    jest.spyOn(api, 'cabin').mockResolvedValue(STILL_LOADING);
    const report = jest.spyOn(api, 'reportStatusMovement').mockResolvedValue();
    await drive(0, 3, 33);

    const both = { ...PAUSE_TARGET, fence: FENCE_TARGET.fence };
    await saveTarget(both);
    await saveState(syncState(both, (await loadState())!));
    await saveTarget(FENCE_TARGET);
    await saveState({ ...syncState(FENCE_TARGET, (await loadState())!), leftZone: true });
    await drive(60, 63, 33);

    expect(report).toHaveBeenCalledTimes(2);
    expect(Date.parse(report.mock.calls[1][2].detectedAt)).toBeGreaterThan(Date.parse(report.mock.calls[0][2].detectedAt));
  });

  it('the status was moved on before the first alert: no alert, tracking stops', async () => {
    jest.spyOn(api, 'cabin').mockResolvedValue(cabin({ ulid: 'T1', open_pause: null, current_status_ulid: 'S2' }));

    await drive(0, 3, 33);

    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await loadTarget()).toBeNull();
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
  });

  it('the log names what is watched and measures from where the status was marked', async () => {
    jest.spyOn(api, 'cabin').mockResolvedValue(STILL_LOADING);

    await drive(0, 3, 33);

    const judged = events.filter((e) => e.area === 'tracking.location' && e.message.startsWith('locations judged'));
    expect(judged.at(-1)?.attributes).toMatchObject({ watch: 'status', reason: 'alert_first', from_status_point_m: 1650 });
    expect(judged.at(-1)?.attributes).not.toHaveProperty('from_pause_start_m');
  });

  it('a slow queue (not far enough) logs no batch for a status; a pause still logs each one', async () => {
    jest.spyOn(api, 'cabin').mockResolvedValue(STILL_LOADING);
    const judged = () => events.filter((e) => e.area === 'tracking.location' && e.message.startsWith('locations judged'));

    await drive(0, 3, 5);
    expect(judged()).toEqual([]);

    await saveTarget(PAUSE_TARGET);
    await saveState({ ...initialState(PAUSE_TARGET), leftZone: true });
    await drive(4, 5, 5);
    expect(judged().length).toBeGreaterThan(0);
  });

  it('a pause running during the status: the pause alert only, and its report', async () => {
    const both = { ...PAUSE_TARGET, fence: { statusUlid: 'S1', center: BELGRADE } };
    await saveTarget(both);
    await saveState({ ...initialState(both), leftZone: true });
    jest.spyOn(api, 'cabin').mockResolvedValue(CABIN_STILL_PAUSED);
    const report = jest.spyOn(api, 'reportMovement').mockResolvedValue();

    await drive(0, 3, 33);

    expect(notificationIds()).toEqual(['movement-alert']);
    expect(report).toHaveBeenCalledTimes(1);
  });
});
