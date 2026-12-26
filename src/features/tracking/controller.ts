import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Alert, AppState, Linking, Platform } from 'react-native';

import type { Cabin, PauseKind, Ulid } from '@/api/types';
import { ensureNotificationPermission } from '@/device/notifications';
import { t } from '@/i18n/t';
import { log } from '@/log/logger';

import { flushFixAccuracy } from './accuracyLog';
import { notificationPermissionAttributes, trackingT } from './alerts';
import { clearOutbox } from './outbox';
import { STANDING_STATUSES, initialState, isLegacyState, needsLocationUpdates, regionsFor, statusWatchable, syncState, watchOf, type Region, type TrackingState, type TrackingTarget } from './rules';
import { clearTrackingStore, forgetTarget, loadState, loadTarget, saveState, saveTarget, type SavedFencePoint, type SavedPausePoint } from './store';
import { targetAttributes } from './trackingLog';

/** The system's zone (geofencing) around the pause start or the standing status. */
export const ZONE_TASK = 'toura-zones';
/** Location updates, only after the truck left that zone (or for a pause with no start point; on Android from the start). */
export const LOCATION_TASK = 'toura-location';

/** The active trip's current status when it is a standing one (loading, at the border, …); otherwise `null`. */
export function standingStatusUlid(cabin: Cabin): Ulid | null {
  const trip = cabin.active;
  const status = trip?.statuses.find((s) => s.ulid === trip.current_status_ulid);
  return status?.kind_code != null && STANDING_STATUSES.includes(status.kind_code) ? status.ulid : null;
}

/**
 * What to watch now, from the cabin: the open pause when its kind has movement alerts (centered on its saved start
 * point, or none), and the current status when it is a standing one with its saved point, unless another pause is
 * open (`statusWatchable`). `null` = nothing.
 */
export function targetFromCabin(
  cabin: Cabin,
  kinds: PauseKind[] | undefined,
  fencePoint: SavedFencePoint | null,
  pausePoint: SavedPausePoint | null,
): TrackingTarget | null {
  const trip = cabin.active;
  if (!trip) {
    return null;
  }
  const open = trip.open_pause;
  const alerts = open !== null && kinds?.find((kind) => kind.code === open.kind_code)?.alerts_on_movement === true;
  const pause = open && alerts
    ? { ulid: open.ulid, startedAt: open.started_at, center: pausePoint?.pauseUlid === open.ulid ? pausePoint.coords : null }
    : null;
  const standing = statusWatchable(open, pause) ? standingStatusUlid(cabin) : null;
  const fence = standing !== null && fencePoint?.statusUlid === standing ? { statusUlid: standing, center: fencePoint.coords } : null;
  if (!pause && !fence) {
    return null;
  }
  return { tripUlid: trip.ulid, pause, fence, tracking: cabin.tracking };
}

/**
 * Why the cabin asks to watch what it does, for the log (owner 11.12.): a pause is watched only when its kind alerts on
 * movement, a status only when it is a standing one with a saved point. No ids, no positions.
 */
export function watchAttributes(
  cabin: Cabin,
  kinds: PauseKind[] | undefined,
  fencePoint: SavedFencePoint | null,
  pausePoint: SavedPausePoint | null,
): Record<string, string | boolean> {
  const open = cabin.active?.open_pause ?? null;
  const standing = standingStatusUlid(cabin);
  return {
    trip_active: cabin.active !== null,
    pause_open: open !== null,
    ...(open ? {
      pause_kind: open.kind_code,
      pause_kind_alerts: kinds?.find((kind) => kind.code === open.kind_code)?.alerts_on_movement === true,
      pause_has_start_point: pausePoint?.pauseUlid === open.ulid,
    } : {}),
    standing_status: standing !== null,
    ...(standing !== null ? { status_has_point: fencePoint?.statusUlid === standing } : {}),
  };
}

/** The one ask of this app run (explanation, then the system prompts); its answer holds until the app restarts. */
let asking: Promise<boolean> | null = null;

/** Test hook: a fresh app run that has not asked yet (nor shown the battery offer). */
export function resetTrackingPermissionMemory(): void {
  asking = null;
  batteryOfferShown = false;
  backgroundStartLogged = false;
}

function logRefused(message: string): false {
  log.warn({ source: 'os', area: 'tracking.permission', message });
  return false;
}

/** Our explanation first; `true` for „Continue”, `false` for „Not now” or a dismissed alert (Android back). */
function explain(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      t('Location while the app is closed'),
      t('During a pause and at a stop, Toura checks whether the truck moves, also when the app is closed. Your route is not sent — only where the truck started to drive during a pause.'),
      [
        { text: t('Not now'), style: 'cancel', onPress: () => resolve(false) },
        { text: t('Continue'), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

async function askOnce(canAskAgain: boolean): Promise<boolean> {
  if (!canAskAgain) {
    return logRefused('background location permission refused earlier');
  }
  if (!(await explain())) {
    return logRefused('background location explanation declined');
  }
  if (!(await Location.requestForegroundPermissionsAsync()).granted) {
    return logRefused('location permission refused');
  }
  if (!(await Location.requestBackgroundPermissionsAsync()).granted) {
    return logRefused('background location permission refused');
  }
  // The alerts need it too; asked in the same flow, no second explanation. Refused → tracking still runs (that ask
  // logs its own warning); the driver just gets no alerts.
  await ensureNotificationPermission();
  return true;
}

/** Granted already → yes, silently; otherwise asked at most once per app run. Refused → tracking stays off; nothing blocks. */
async function ensureBackgroundPermission(): Promise<boolean> {
  const current = await Location.getBackgroundPermissionsAsync();
  if (current.granted) {
    return true;
  }
  asking ??= askOnce(current.canAskAgain);
  return asking;
}

const sameRegions = (a: Region[], b: Region[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The skipped background start was logged in this app run (once is enough; reset when the updates start). */
let backgroundStartLogged = false;

/**
 * Starts the location updates unless they run already (from the zone task too, so it must not need a screen).
 * Android forbids starting the location service while the app is not in the foreground: then nothing starts (logged
 * once) and the sync on the return to the app starts it. Resolves whether the updates run.
 */
export async function startLocationUpdates(): Promise<boolean> {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    return true;
  }
  if (Platform.OS === 'android' && AppState.currentState !== 'active') {
    if (!backgroundStartLogged) {
      backgroundStartLogged = true;
      log.info({ source: 'os', area: 'tracking.location', message: 'app in the background: location updates start when it opens' });
    }
    return false;
  }
  const tr = await trackingT();
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.Balanced,
    distanceInterval: 50,
    timeInterval: 30_000,
    // expo-location holds fixes until they span this long, then hands them over at once: 60 s held the alert back
    // up to a minute (owner 12.12.); 10 s keeps the task from waking for every fix.
    deferredUpdatesInterval: 10_000,
    activityType: Location.ActivityType.AutomotiveNavigation,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: tr('Toura watches whether the truck moves'),
      notificationBody: tr('You are warned only if the truck starts to drive.'),
      killServiceOnDestroy: false,
    },
  });
  backgroundStartLogged = false;
  return true;
}

/**
 * Whether location updates should run now. iOS: zones first (the rules). Android: from the start of what is watched,
 * a pause (owner 06.12.) or a standing status (TM-009), because Android forbids starting the location service from
 * the background, so the zone task could not start it.
 */
export function wantsLocationUpdates(target: TrackingTarget, state: TrackingState): boolean {
  return needsLocationUpdates(target, state) || (Platform.OS === 'android' && watchOf(target) !== null);
}

/** Its own key, not the tracking store: signing out must not bring the offer back. */
const BATTERY_OFFER_KEY = 'tracking-battery-offered';

/** Shown in this app run (answered or not): never twice in one run. */
let batteryOfferShown = false;

function rememberBatteryAnswer(): void {
  AsyncStorage.setItem(BATTERY_OFFER_KEY, 'answered').catch((e: unknown) =>
    log.error({ source: 'os', area: 'tracking.battery', message: 'battery offer answer could not be saved', cause: e }));
}

/**
 * Android only, once ever: Android may stop the location service during a long pause or wait to save battery, so Toura's
 * settings are offered (Battery → Unrestricted). Remembered when the driver answers, so an app killed with the offer
 * open shows it again next run. Shown and left: tracking never waits for the answer. Never throws.
 */
async function offerBatterySettingsOnce(): Promise<void> {
  try {
    if (batteryOfferShown) {
      return;
    }
    if ((await AsyncStorage.getItem(BATTERY_OFFER_KEY)) !== null) {
      // Answered in an earlier run: the key is not read again in this one (a standing status syncs often on Android).
      batteryOfferShown = true;
      return;
    }
    batteryOfferShown = true;
    Alert.alert(
      t('So tracking does not stop'),
      t("Android may stop tracking to save battery. In Toura's settings, choose Battery → Unrestricted."),
      [
        { text: t('Not now'), style: 'cancel', onPress: rememberBatteryAnswer },
        {
          text: t('Open settings'),
          onPress: () => {
            rememberBatteryAnswer();
            Linking.openSettings().catch((e: unknown) => log.error({ source: 'os', area: 'tracking.battery', message: 'settings could not be opened', cause: e }));
          },
        },
      ],
    );
  } catch (e) {
    log.error({ source: 'os', area: 'tracking.battery', message: 'battery offer could not be shown', cause: e });
  }
}

/**
 * Stops a task when it runs. Two stops at once (a sign-out while a sync stops it) both see it running; the native stop
 * of the second then throws (Android: TaskNotFoundException). That is no failure as long as the task no longer runs.
 */
async function stopTask(name: string, has: (name: string) => Promise<boolean>, stop: (name: string) => Promise<void>): Promise<boolean> {
  if (!(await has(name))) {
    return false;
  }
  try {
    await stop(name);
  } catch (e) {
    if (await has(name)) throw e;
  }
  return true;
}

/** Stops the location updates when they run, then logs the accuracy counts of the fixes they delivered. */
export async function stopLocationUpdates(): Promise<void> {
  if (await stopTask(LOCATION_TASK, Location.hasStartedLocationUpdatesAsync, Location.stopLocationUpdatesAsync)) {
    await flushFixAccuracy();
  }
}

/** Stops the zones when they run. */
export async function stopZones(): Promise<void> {
  await stopTask(ZONE_TASK, Location.hasStartedGeofencingAsync, Location.stopGeofencingAsync);
}

async function stopTasks(): Promise<void> {
  await stopLocationUpdates();
  await stopZones();
}

/** What one sync did, for its log line. */
type ZonesDone = 'none' | 'started' | 'kept' | 'stopped';
type UpdatesDone = 'not_needed' | 'running' | 'waits_for_app' | 'stopped';

async function logSync(target: TrackingTarget, state: TrackingState, zones: ZonesDone, updates: UpdatesDone): Promise<void> {
  const background = await Location.getBackgroundPermissionsAsync().catch(() => null);
  log.info({
    source: 'os',
    area: 'tracking.sync',
    message: 'tracking synced',
    attributes: {
      ...targetAttributes(target),
      left_zone: state.leftZone,
      zones,
      location_updates: updates,
      location_always: background?.granted === true,
      ...(await notificationPermissionAttributes()),
    },
  });
}

async function syncNow(target: TrackingTarget | null): Promise<void> {
  try {
    if (target === null) {
      log.info({ source: 'os', area: 'tracking.sync', message: 'nothing to watch: tracking stops' });
      await stopTasks();
      await forgetTarget();
      return;
    }
    const previous = await loadTarget();
    const stored = await loadState();
    // A new watch (another pause, or a status in place of a pause and back) starts fresh; a status change during a pause keeps it.
    const state = stored ? syncState(target, stored) : initialState(target);
    if (JSON.stringify(previous) !== JSON.stringify(target)) {
      await saveTarget(target);
    }
    if (state !== stored) {
      await saveState(state);
    }
    if (!(await ensureBackgroundPermission())) {
      log.warn({ source: 'os', area: 'tracking.sync', message: 'tracking off: no background location permission', attributes: targetAttributes(target) });
      return;
    }
    const regions = regionsFor(target);
    const zonesRun = await Location.hasStartedGeofencingAsync(ZONE_TASK);
    // A state stored by an app version before TM-009 (no watchKey): the zones running were drawn by that version (a
    // status circle of static_fence_m), not the ones `regionsFor(previous)` gives now. Drawn again once.
    const olderVersion = stored !== null && isLegacyState(stored);
    let zones: ZonesDone = 'none';
    if (regions.length > 0) {
      zones = 'kept';
      if (!zonesRun || olderVersion || !sameRegions(previous ? regionsFor(previous) : [], regions)) {
        await Location.startGeofencingAsync(ZONE_TASK, regions);
        zones = 'started';
      }
    } else if (zonesRun) {
      await Location.stopGeofencingAsync(ZONE_TASK);
      zones = 'stopped';
    }
    let updates: UpdatesDone;
    if (wantsLocationUpdates(target, state)) {
      const running = await startLocationUpdates();
      updates = running ? 'running' : 'waits_for_app';
      if (running && Platform.OS === 'android') {
        // Only the flag is awaited; the driver's answer never holds up tracking or the next sync.
        await offerBatterySettingsOnce();
      }
    } else {
      await stopLocationUpdates();
      updates = 'not_needed';
    }
    await logSync(target, state, zones, updates);
  } catch (e) {
    log.error({ source: 'os', area: 'tracking.sync', message: 'tracking could not be updated', cause: e });
  }
}

let syncing: Promise<void> = Promise.resolve();

/**
 * Makes the system watch `target`: zones for its regions, location updates only when the rules need them; `null` stops
 * both. Calls run one after the other. Never throws; the target and state are never logged.
 */
export function syncTracking(target: TrackingTarget | null): Promise<void> {
  const run = syncing.then(() => syncNow(target));
  syncing = run;
  return run;
}

/**
 * The session is over (sign out, a session that ended, the server refused the token): both stopped (when started) at
 * once, then again after any sync already in flight (so that sync cannot leave a task running), and the store
 * cleared, points included, and the outbox with it. Never throws.
 */
export function stopTracking(): Promise<void> {
  log.info({ source: 'os', area: 'tracking.sync', message: 'session over: tracking stops and its store is cleared' });
  const stopTasksLogged = () =>
    stopTasks().catch((e: unknown) => log.error({ source: 'os', area: 'tracking.sync', message: 'tracking could not be stopped', cause: e }));
  // At once, outside the chain: a sync waiting on the explanation alert (whose answer may never come) must not keep
  // the tasks running.
  const now = stopTasksLogged();
  const run = syncing.then(async () => {
    await now;
    // Again in turn: a sync that resumes later may have started them meanwhile.
    await stopTasksLogged();
    await clearTrackingStore();
    // What waited to be sent belongs to the session that ended.
    await clearOutbox();
  });
  syncing = run;
  return run;
}
