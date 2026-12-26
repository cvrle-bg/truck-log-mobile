import AsyncStorage from '@react-native-async-storage/async-storage';
import { waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Alert, AppState, Linking, Platform, type AlertButton } from 'react-native';

import { MockApi } from '@/api/mock/MockApi';
import { signOutLocally } from '@/api/session';
import type { Cabin, Coords, PauseKind, StatusKindCode, Tracking } from '@/api/types';
import { addSink } from '@/log/logger';
import { setLocale } from '@/i18n/t';
import type { LogEvent } from '@/log/types';
import { createTestQueryClient } from '@/test/renderWithProviders';

import { LOCATION_TASK, ZONE_TASK, resetTrackingPermissionMemory, stopTracking, syncTracking, targetFromCabin, watchAttributes } from '../controller';
import { ZONE_M, watchOf, type TrackingState, type TrackingTarget } from '../rules';
import { loadFencePoint, loadPausePoint, loadState, loadTarget, saveFencePoint, savePausePoint, saveState, saveTarget } from '../store';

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

/** Answers every Alert by pressing the button with this label. */
function answerAlert(label: string) {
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

  it('a towed pause during a loading status: nothing is watched (a pause is one thing, the status another)', async () => {
    const cabin = await cabinWith('loading', 'towed');
    const statusUlid = cabin.active!.current_status_ulid!;

    expect(targetFromCabin(cabin, KINDS, { statusUlid, coords: HERE }, { pauseUlid: 'P1', coords: HERE })).toBeNull();
  });

  it('a break during a loading status: the pause is watched, the status kept beside it only to take over later', async () => {
    const cabin = await cabinWith('loading', 'break');
    const statusUlid = cabin.active!.current_status_ulid!;
    const target = targetFromCabin(cabin, KINDS, { statusUlid, coords: HERE }, { pauseUlid: 'P1', coords: HERE });

    expect(target?.fence).toEqual({ statusUlid, center: HERE });
    expect(watchOf(target!)?.kind).toBe('pause');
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

describe('watchAttributes: why the cabin asks to watch what it does (for the log)', () => {
  it('a towed pause is open but its kind has no movement alerts', async () => {
    const cabin = await cabinWith('in_transit', 'towed');

    expect(watchAttributes(cabin, KINDS, null, { pauseUlid: 'P1', coords: HERE })).toEqual({
      trip_active: true, pause_open: true, pause_kind: 'towed', pause_kind_alerts: false, pause_has_start_point: true, standing_status: false,
    });
  });

  it('a break with no start point; a loading status without its point; never an id or a position', async () => {
    const cabin = await cabinWith('loading', 'break');
    const attributes = watchAttributes(cabin, KINDS, null, null);

    expect(attributes).toEqual({
      trip_active: true, pause_open: true, pause_kind: 'break', pause_kind_alerts: true, pause_has_start_point: false, standing_status: true, status_has_point: false,
    });
    expect(JSON.stringify(attributes)).not.toContain('P1');
  });
});

describe('syncTracking: the log', () => {
  it('one line per sync with what is watched, what was done and the permissions; no position', async () => {
    await syncTracking(pauseTarget(HERE));

    const line = events.find((e) => e.area === 'tracking.sync' && e.message === 'tracking synced');
    expect(line).toMatchObject({
      severity: 'info',
      attributes: {
        watch: 'pause', pause_has_start_point: true, standing_status: false, left_zone: false,
        zones: 'started', location_updates: 'not_needed', location_always: true, notifications: 'granted',
      },
    });
    expect(JSON.stringify(events)).not.toContain(String(HERE.lat));
  });

  it('no background permission: a warning that tracking is off', async () => {
    jest.mocked(Location.getBackgroundPermissionsAsync).mockResolvedValueOnce({ ...denied, canAskAgain: false } as never);

    await syncTracking(pauseTarget(HERE));

    expect(events.find((e) => e.area === 'tracking.sync' && e.severity === 'warn')).toMatchObject({ message: 'tracking off: no background location permission' });
    expect(events.some((e) => e.message === 'tracking synced')).toBe(false);
  });

  it('the sign-out is logged', async () => {
    await stopTracking();
    expect(events.find((e) => e.area === 'tracking.sync')).toMatchObject({ severity: 'info', message: 'session over: tracking stops and its store is cleared' });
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
      { identifier: 'pause:P1', latitude: HERE.lat, longitude: HERE.lng, radius: ZONE_M, notifyOnEnter: false, notifyOnExit: true },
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

  it('a standing status during a pause: only the pause zone stays, nothing restarts (one watch at a time)', async () => {
    await syncTracking(pauseTarget(HERE));
    await syncTracking({ ...pauseTarget(HERE), fence: { statusUlid: 'S1', center: HERE } });

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
    expect(jest.mocked(Location.startGeofencingAsync).mock.calls[0][1]?.map((region) => region.identifier)).toEqual(['pause:P1']);
  });

  it('a standing status alone: its zone of 300 m, no location updates until it is left', async () => {
    await syncTracking({ ...pauseTarget(HERE), pause: null, fence: { statusUlid: 'S1', center: HERE } });

    expect(Location.startGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK, [
      { identifier: 'status:S1', latitude: HERE.lat, longitude: HERE.lng, radius: ZONE_M, notifyOnEnter: false, notifyOnExit: true },
    ]);
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('updated during a status: the old version\'s zone (static_fence_m) is drawn again once at 300 m, then kept', async () => {
    const status = { ...pauseTarget(HERE), pause: null, fence: { statusUlid: 'S1', center: HERE } };
    await saveTarget(status);
    // As the version before TM-009 stored it: the status circle already left, its reminder shown.
    await saveState({ pauseKey: 'T1|', pauseLeftZone: false, fenceKey: 'T1|S1', fenceReminded: true, fixes: [], lastDriverAlertAt: null, movement: null, movementSent: false } as unknown as TrackingState);
    await Location.startGeofencingAsync(ZONE_TASK, [{ identifier: 'status:S1', latitude: HERE.lat, longitude: HERE.lng, radius: 500, notifyOnEnter: false, notifyOnExit: true }]);
    jest.mocked(Location.startGeofencingAsync).mockClear();

    await syncTracking(status);
    await syncTracking(status);

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
    expect(Location.startGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK, [
      { identifier: 'status:S1', latitude: HERE.lat, longitude: HERE.lng, radius: ZONE_M, notifyOnEnter: false, notifyOnExit: true },
    ]);
  });

  it('the pause ends while the status stands: the status zone takes over, from fresh', async () => {
    const withFence = { ...pauseTarget(HERE), fence: { statusUlid: 'S1', center: HERE } };
    await syncTracking(withFence);
    await saveState({ ...(await loadState())!, leftZone: true, lastDriverAlertAt: 1 });

    await syncTracking({ ...withFence, pause: null });

    expect(jest.mocked(Location.startGeofencingAsync).mock.calls.at(-1)?.[1]?.map((region) => region.identifier)).toEqual(['status:S1']);
    expect(await loadState()).toMatchObject({ watchKey: 'T1|status:S1', leftZone: false, lastDriverAlertAt: null });
  });

  it('a status change during a pause keeps the pause state (the zone already left)', async () => {
    const withFence = { ...pauseTarget(HERE), fence: { statusUlid: 'S1', center: HERE } };
    await syncTracking(withFence);
    await saveState({ ...(await loadState())!, leftZone: true });

    await syncTracking({ ...withFence, fence: null });

    expect((await loadState())?.leftZone).toBe(true);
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

    expect(events.filter((e) => e.area === 'tracking.sync' && e.severity !== 'info')).toMatchObject([{ severity: 'error' }]);
    expect(JSON.stringify(events)).not.toContain('44.7866');
  });
});

describe('Android: location updates from the pause start', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  it('a pause with a center: location updates start at once (the zone is kept too)', async () => {
    answerAlert('Not now');

    await syncTracking(pauseTarget(HERE));

    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK, expect.objectContaining({
      foregroundService: { notificationTitle: 'Toura watches whether the truck moves', notificationBody: 'You are warned only if the truck starts to drive.', killServiceOnDestroy: false },
    }));
    expect(Location.startGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK, [expect.objectContaining({ identifier: 'pause:P1' })]);
  });

  it('in the background: never starts the location service (Android forbids it), no offer, one info line; the return to the app starts it', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    AppState.currentState = 'background';

    await syncTracking(pauseTarget(HERE));
    await syncTracking({ ...pauseTarget(HERE), fence: { statusUlid: 'S1', center: HERE } });

    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(events.filter((e) => e.severity === 'error')).toEqual([]);
    expect(events.filter((e) => e.area === 'tracking.location')).toMatchObject([{ severity: 'info', source: 'os' }]);
    expect(Location.startGeofencingAsync).toHaveBeenCalled();

    AppState.currentState = 'active';
    await syncTracking({ ...pauseTarget(HERE), fence: { statusUlid: 'S1', center: HERE } });

    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(true);
  });

  it('a standing status alone: location updates from its start too, as for a pause (TM-009)', async () => {
    await syncTracking({ ...pauseTarget(HERE), pause: null, fence: { statusUlid: 'S1', center: HERE } });

    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  });

  it('the battery offer: once ever, after the updates started; not for the next sync, the next pause or after a sign-out', async () => {
    const alert = answerAlert('Not now');

    await syncTracking(pauseTarget(HERE));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0][0]).toBe('So tracking does not stop');
    expect(alert.mock.calls[0][1]).toBe("Android may stop tracking to save battery. In Toura's settings, choose Battery → Unrestricted.");
    expect(alert.mock.calls[0][2]?.map((button) => button.text)).toEqual(['Not now', 'Open settings']);
    expect(jest.mocked(Location.startLocationUpdatesAsync).mock.invocationCallOrder[0]).toBeLessThan(alert.mock.invocationCallOrder[0]);

    await syncTracking(pauseTarget(HERE));
    await syncTracking({ ...pauseTarget(HERE), pause: { ulid: 'P2', startedAt: '2026-12-05T12:00:00Z', center: HERE } });
    await stopTracking();
    await syncTracking(pauseTarget(HERE));
    resetTrackingPermissionMemory();
    await syncTracking(pauseTarget(HERE));

    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('an offer never answered (the app killed while it was open) comes back at the next app run, once per run', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

    await syncTracking(pauseTarget(HERE));
    await syncTracking({ ...pauseTarget(HERE), pause: { ulid: 'P2', startedAt: '2026-12-05T12:00:00Z', center: HERE } });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem('tracking-battery-offered')).toBeNull();

    resetTrackingPermissionMemory();
    await syncTracking(pauseTarget(HERE));

    expect(alert).toHaveBeenCalledTimes(2);
  });

  it('either answer is remembered', async () => {
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    answerAlert('Open settings');

    await syncTracking(pauseTarget(HERE));

    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(await AsyncStorage.getItem('tracking-battery-offered')).not.toBeNull();
  });

  it('„Open settings” opens Toura’s settings', async () => {
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    answerAlert('Open settings');

    await syncTracking(pauseTarget(HERE));

    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  });

  it('the offer never blocks tracking: an unanswered offer leaves the next sync free', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

    await syncTracking(pauseTarget(HERE));
    await syncTracking({ ...pauseTarget(HERE), pause: { ulid: 'P2', startedAt: '2026-12-05T12:00:00Z', center: HERE } });

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(2);
  });

  it('no offer when the location permission was refused', async () => {
    jest.mocked(Location.getBackgroundPermissionsAsync).mockResolvedValueOnce(notAllowed as never);
    const alert = answerAlert('Not now');

    await syncTracking(pauseTarget(HERE));

    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe('Location while the app is closed');
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('in Serbian', async () => {
    setLocale('sr');
    await AsyncStorage.setItem('language-choice', 'sr');
    const alert = answerAlert('Ne sada');

    await syncTracking(pauseTarget(HERE));

    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0][0]).toBe('Da praćenje ne stane');
    expect(alert.mock.calls[0][1]).toBe('Android može da ugasi praćenje radi štednje baterije. U podešavanjima Toure izaberite Baterija → Bez ograničenja.');
    expect(alert.mock.calls[0][2]?.map((button) => button.text)).toEqual(['Ne sada', 'Otvori podešavanja']);
    expect(jest.mocked(Location.startLocationUpdatesAsync).mock.calls[0][1]?.foregroundService).toEqual({
      notificationTitle: 'Toura prati da li se kamion kreće', notificationBody: 'Upozorenje stiže samo ako kamion krene.', killServiceOnDestroy: false,
    });
  });
});

describe('iOS: zones first', () => {
  it('a pause with a center: only the zone, and never the battery offer', async () => {
    const alert = jest.spyOn(Alert, 'alert');

    await syncTracking(pauseTarget(HERE));
    await syncTracking(pauseTarget(null));

    expect(Location.startGeofencingAsync).toHaveBeenCalledTimes(1);
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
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

  it('a sync blocked on the explanation: the tasks stop at once, and nothing is left running once it is answered', async () => {
    await Location.startGeofencingAsync(ZONE_TASK, []);
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    jest.mocked(Location.getBackgroundPermissionsAsync).mockResolvedValueOnce(notAllowed as never);
    let buttons: AlertButton[] = [];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, shown?: AlertButton[]) => {
      buttons = shown ?? [];
    });
    const sync = syncTracking(pauseTarget(null));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));

    const stop = stopTracking();

    await waitFor(() => expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK));
    await waitFor(() => expect(Location.stopGeofencingAsync).toHaveBeenCalledWith(ZONE_TASK));
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);

    buttons.find((button) => button.text === 'Continue')?.onPress?.();
    await Promise.all([sync, stop]);

    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(2);
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
    expect(await Location.hasStartedGeofencingAsync(ZONE_TASK)).toBe(false);
    expect(await loadTarget()).toBeNull();
    expect(events.filter((e) => e.severity === 'error')).toEqual([]);
  });

  it('two stops at once (Android): each stop tolerates a task the other already stopped; no error logged', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await Location.startGeofencingAsync(ZONE_TASK, []);
    await Location.startLocationUpdatesAsync(LOCATION_TASK);

    await Promise.all([stopTracking(), stopTracking()]);

    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
    expect(await Location.hasStartedGeofencingAsync(ZONE_TASK)).toBe(false);
    expect(events.filter((e) => e.severity === 'error')).toEqual([]);
  });

  it('a stop that fails while the task still runs is still logged', async () => {
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    jest.mocked(Location.stopLocationUpdatesAsync).mockRejectedValueOnce(new Error('location service busy'));

    await stopTracking();

    expect(events.filter((e) => e.area === 'tracking.sync' && e.severity !== 'info')).toMatchObject([{ severity: 'error' }]);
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
