import AsyncStorage from '@react-native-async-storage/async-storage';
import { waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Alert, type AlertButton } from 'react-native';

import { MockApi } from '@/api/mock/MockApi';
import { signOutLocally } from '@/api/session';
import type { Cabin, Coords, PauseKind, StatusKindCode, Tracking } from '@/api/types';
import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';
import { createTestQueryClient } from '@/test/renderWithProviders';

import { LOCATION_TASK, ZONE_TASK, resetTrackingPermissionMemory, stopTracking, syncTracking, targetFromCabin } from '../controller';
import { PAUSE_ZONE_M, type TrackingTarget } from '../rules';
import { loadFencePoint, loadPausePoint, loadState, loadTarget, saveFencePoint, savePausePoint, saveState } from '../store';

const TRACKING: Tracking = { pause_speed_kmh: 30, pause_sustain_min: 3, driver_repeat_min: 5, owner_after_min: 10, static_fence_m: 500 };
const HERE: Coords = { lat: 44.7866, lng: 20.4489 };
const notAllowed = { status: 'undetermined', granted: false, canAskAgain: true, expires: 'never' };
const denied = { status: 'denied', granted: false, canAskAgain: true, expires: 'never' };

/** The mock's cabin with a trip on the road, its current status of `kind` and the given open pause kind (or none). */
async function cabinWith(kind: StatusKindCode, pauseKind: PauseKind['code'] | null): Promise<Cabin> {
  const cabin = await new MockApi({ scenario: 'on_the_road', latencyMs: 0 }).cabin();
  const trip = cabin.active!;
  trip.statuses[0].kind_code = kind;
  trip.current_status_ulid = trip.statuses[0].ulid;
  trip.open_pause = pauseKind === null ? null : { ulid: 'P1', kind_code: pauseKind, started_at: '2026-12-05T10:00:00Z', ended_at: null, limit_minutes: null };
  return { ...cabin, tracking: TRACKING };
}

const KINDS: PauseKind[] = [
  { code: 'break', name: 'Pauza', limit_minutes: 45, alerts_on_movement: true },
  { code: 'towed', name: 'Na šlepu', limit_minutes: null, alerts_on_movement: false },
];

const pauseTarget = (center: Coords | null): TrackingTarget => ({
  tripUlid: 'T1', pause: { ulid: 'P1', startedAt: '2026-12-05T10:00:00Z', center }, fence: null, tracking: TRACKING,
});

/** Answers the explanation Alert by pressing the button with this label. */
function answerAlert(label: 'Not now' | 'Continue') {
  return jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons?: AlertButton[]) => {
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
}

let events: LogEvent[];
let removeSink: () => void;

beforeEach(async () => {
  await AsyncStorage.clear();
  resetTrackingPermissionMemory();
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});

afterEach(() => removeSink());

describe('targetFromCabin', () => {
  it('a pause of a kind without movement alerts (towed) is not watched', async () => {
    const cabin = await cabinWith('in_transit', 'towed');

    expect(targetFromCabin(cabin, KINDS, null, { pauseUlid: 'P1', coords: HERE })).toBeNull();
  });

  it('a break with alerts and its saved start point: a pause target with that center', async () => {
    const cabin = await cabinWith('in_transit', 'break');

    expect(targetFromCabin(cabin, KINDS, null, { pauseUlid: 'P1', coords: HERE })).toEqual({
      tripUlid: cabin.active!.ulid,
      pause: { ulid: 'P1', startedAt: '2026-12-05T10:00:00Z', center: HERE },
      fence: null,
      tracking: TRACKING,
    });
  });

  it('a break whose saved point belongs to another pause, or with no point: no center', async () => {
    const cabin = await cabinWith('in_transit', 'break');

    expect(targetFromCabin(cabin, KINDS, null, { pauseUlid: 'P0', coords: HERE })?.pause?.center).toBeNull();
    expect(targetFromCabin(cabin, KINDS, null, null)?.pause?.center).toBeNull();
  });

  it('kinds not known yet: no pause target', async () => {
    const cabin = await cabinWith('in_transit', 'break');

    expect(targetFromCabin(cabin, undefined, null, null)).toBeNull();
  });

  it('a loading status with its saved point: a fence', async () => {
    const cabin = await cabinWith('loading', null);
    const statusUlid = cabin.active!.current_status_ulid!;

    expect(targetFromCabin(cabin, KINDS, { statusUlid, coords: HERE }, null)).toEqual({
      tripUlid: cabin.active!.ulid, pause: null, fence: { statusUlid, center: HERE }, tracking: TRACKING,
    });
    expect(targetFromCabin(cabin, KINDS, { statusUlid: 'OTHER', coords: HERE }, null)).toBeNull();
  });

  it('in transit: nothing to watch', async () => {
    const cabin = await cabinWith('in_transit', null);

    expect(targetFromCabin(cabin, KINDS, { statusUlid: cabin.active!.current_status_ulid!, coords: HERE }, null)).toBeNull();
  });

  it('no trip on the road: nothing', async () => {
    const cabin = await new MockApi({ scenario: 'no_trip', latencyMs: 0 }).cabin();

    expect(targetFromCabin(cabin, KINDS, null, null)).toBeNull();
  });
});

describe('syncTracking', () => {
  it('null stops the zones and the location updates and forgets the target', async () => {
    await syncTracking(pauseTarget(HERE));
    await Location.startLocationUpdatesAsync(LOCATION_TASK);

    await syncTracking(null);

    expect(Location.stopGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK);
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
    expect(await loadTarget()).toBeNull();
    expect(await loadState()).toBeNull();
  });

  it('null with nothing started stops nothing', async () => {
    await syncTracking(null);

    expect(Location.stopGeofencingAsync).not.toHaveBeenCalled();
    expect(Location.stopLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('a pause with a center: only the pause zone, no location updates', async () => {
    await syncTracking(pauseTarget(HERE));

    expect(Location.startGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK, [
      { identifier: 'pause:P1', latitude: HERE.lat, longitude: HERE.lng, radius: PAUSE_ZONE_M, notifyOnEnter: false, notifyOnExit: true },
    ]);
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(await loadTarget()).toEqual(pauseTarget(HERE));
  });

  it('a pause without a center: location updates at once, no zone', async () => {
    await syncTracking(pauseTarget(null));

    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK, expect.objectContaining({ distanceInterval: 50 }));
    expect(Location.startGeofencingAsync).not.toHaveBeenCalled();
  });

  it('the center arriving later: the zone starts and the location updates stop', async () => {
    await syncTracking(pauseTarget(null));
    await syncTracking(pauseTarget(HERE));

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
  });

  it('the same target twice: started once', async () => {
    await syncTracking(pauseTarget(HERE));
    await syncTracking(pauseTarget(HERE));

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
  });

  it('calls made together run one after the other: started once', async () => {
    await Promise.all([syncTracking(pauseTarget(HERE)), syncTracking(pauseTarget(HERE))]);

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
  });

  it('a fence added to the pause: the zones start again with both regions', async () => {
    await syncTracking(pauseTarget(HERE));
    await syncTracking({ ...pauseTarget(HERE), fence: { statusUlid: 'S1', center: HERE } });

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(2);
    expect(jest.mocked(Location.startGeofencingAsync).mock.calls[1][1]?.map((region) => region.identifier)).toEqual(['pause:P1', 'status:S1']);
  });

  it('a status change during a pause keeps the pause state (the zone already left)', async () => {
    const withFence = { ...pauseTarget(HERE), fence: { statusUlid: 'S1', center: HERE } };
    await syncTracking(withFence);
    await saveState({ ...(await loadState())!, pauseLeftZone: true });

    await syncTracking({ ...withFence, fence: null });

    expect((await loadState())?.pauseLeftZone).toBe(true);
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  });

  it('permission already granted: no explanation, no prompt', async () => {
    const alert = jest.spyOn(Alert, 'alert');

    await syncTracking(pauseTarget(HERE));

    expect(alert).not.toHaveBeenCalled();
    expect(Location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('„Not now” at the explanation: nothing starts, no system prompt, asked only once this run', async () => {
    jest.mocked(Location.getBackgroundPermissionsAsync).mockResolvedValueOnce(notAllowed as never).mockResolvedValueOnce(notAllowed as never);
    const alert = answerAlert('Not now');

    await syncTracking(pauseTarget(null));
    await syncTracking({ ...pauseTarget(null), fence: { statusUlid: 'S1', center: HERE } });

    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe('Location while the app is closed');
    expect(alert.mock.calls[0][1]).toBe('During a pause and at a stop, Toura checks whether the truck moves, also when the app is closed. Your route is not sent — only where the truck started to drive during a pause.');
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.startGeofencingAsync).not.toHaveBeenCalled();
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(events.filter((e) => e.area === 'tracking.permission')).toMatchObject([{ severity: 'warn' }]);
  });

  it('„Continue”: foreground, then background permission, then tracking starts', async () => {
    jest.mocked(Location.getBackgroundPermissionsAsync).mockResolvedValueOnce(notAllowed as never);
    answerAlert('Continue');

    await syncTracking(pauseTarget(HERE));

    const foreground = jest.mocked(Location.requestForegroundPermissionsAsync).mock.invocationCallOrder[0];
    const background = jest.mocked(Location.requestBackgroundPermissionsAsync).mock.invocationCallOrder[0];
    const start = jest.mocked(Location.startGeofencingAsync).mock.invocationCallOrder[0];
    expect(foreground).toBeLessThan(background);
    expect(background).toBeLessThan(start);
  });

  it('„Continue” also asks for notifications, after the location requests (no second explanation)', async () => {
    jest.mocked(Location.getBackgroundPermissionsAsync).mockResolvedValueOnce(notAllowed as never);
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(notAllowed as never);
    const alert = answerAlert('Continue');

    await syncTracking(pauseTarget(HERE));

    expect(alert).toHaveBeenCalledTimes(1);
    const background = jest.mocked(Location.requestBackgroundPermissionsAsync).mock.invocationCallOrder[0];
    const notifications = jest.mocked(Notifications.requestPermissionsAsync).mock.invocationCallOrder[0];
    expect(background).toBeLessThan(notifications);
    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
  });

  it('notifications refused: tracking still runs, logged as a warning', async () => {
    jest.mocked(Location.getBackgroundPermissionsAsync).mockResolvedValueOnce(notAllowed as never);
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(notAllowed as never);
    jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce(denied as never);
    answerAlert('Continue');

    await syncTracking(pauseTarget(HERE));

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
    expect(events.filter((e) => e.severity === 'warn' && e.area === 'notifications.permission')).toHaveLength(1);
  });

  it('background permission already granted: notifications are not asked from here', async () => {
    await syncTracking(pauseTarget(HERE));

    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('background permission refused by the system: nothing starts, logged as a warning', async () => {
    jest.mocked(Location.getBackgroundPermissionsAsync).mockResolvedValueOnce(notAllowed as never);
    jest.mocked(Location.requestBackgroundPermissionsAsync).mockResolvedValueOnce(denied as never);
    answerAlert('Continue');

    await syncTracking(pauseTarget(HERE));

    expect(Location.startGeofencingAsync).not.toHaveBeenCalled();
    expect(events.filter((e) => e.area === 'tracking.permission')).toMatchObject([{ severity: 'warn' }]);
  });

  it('never throws and never logs a coordinate when the system fails', async () => {
    jest.mocked(Location.startGeofencingAsync).mockRejectedValueOnce(new Error('geofencing unavailable'));

    await expect(syncTracking(pauseTarget(HERE))).resolves.toBeUndefined();

    expect(events.filter((e) => e.area === 'tracking.sync')).toMatchObject([{ severity: 'error' }]);
    expect(JSON.stringify(events)).not.toContain('44.7866');
  });
});

describe('stopTracking', () => {
  it('waits for a sync in flight, so nothing runs at the end', async () => {
    const sync = syncTracking(pauseTarget(null));
    const stop = stopTracking();

    await Promise.all([sync, stop]);

    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
    expect(await Location.hasStartedGeofencingAsync(ZONE_TASK)).toBe(false);
    expect(await loadTarget()).toBeNull();
  });

  it('a sync after the stop still runs (the next driver)', async () => {
    await stopTracking();
    await syncTracking(pauseTarget(HERE));

    expect(await Location.hasStartedGeofencingAsync(ZONE_TASK)).toBe(true);
  });
});

describe('signing out', () => {
  it('stops the zones and the location updates and clears the store', async () => {
    await syncTracking(pauseTarget(HERE));
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    await saveFencePoint('S1', HERE);
    await savePausePoint('P1', HERE);

    const queryClient = createTestQueryClient();
    signOutLocally(queryClient);

    await waitFor(() => expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK));
    await waitFor(() => expect(Location.stopGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK));
    await waitFor(() => expect(AsyncStorage.removeItem).toHaveBeenCalledWith('tracking'));
    expect(await loadTarget()).toBeNull();
    expect(await loadFencePoint()).toBeNull();
    expect(await loadPausePoint()).toBeNull();
    queryClient.clear();
  });
});
