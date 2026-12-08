/**
 * The two background tasks. `defineTask` must run when the bundle loads, before any screen: the system may start the
 * app in the background (iOS on a zone event, Android while the location service runs or after it restarted a killed
 * process) with no screen mounted. The app's entry (`index.ts`) imports this module before Expo Router, because a
 * route module, the root layout included, is loaded only when a screen renders. Coordinates, the target and the
 * state are never logged.
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { api } from '@/api';
import type { ErrorCode } from '@/api/errors';
import { log } from '@/log/logger';

import { countFixAccuracy } from './accuracyLog';
import { fenceReminder, movementAlert } from './alerts';
import { LOCATION_TASK, ZONE_TASK, startLocationUpdates, stopLocationUpdates, stopZones } from './controller';
import { flushOutbox, sendNow, type SendOutcome } from './outbox';
import { evaluateSample, initialState, onZoneExit, regionsFor, syncState, type Sample, type TrackingState, type TrackingTarget } from './rules';
import { forgetTarget, loadState, loadTarget, saveState, saveTarget } from './store';

export { LOCATION_TASK, ZONE_TASK };

/** Final refusals of a movement report that say the pause is over or not ours: it stops being watched. */
const PAUSE_OVER: readonly ErrorCode[] = ['pause.none_running', 'forbidden', 'not_found'];

interface ZoneData { eventType: Location.GeofencingEventType; region: Location.LocationRegion }
interface LocationData { locations: Location.LocationObject[] }

/** Task runs one at a time, so two batches never read the same state and write over each other. */
let running: Promise<unknown> = Promise.resolve();

function serial(run: () => Promise<void>): Promise<void> {
  const next = running.then(run);
  running = next;
  return next;
}

function logTaskError(task: string, error: TaskManager.TaskManagerError): void {
  log.error({
    source: 'os', area: 'tracking.task', message: `${task} task reported an error`,
    error: { type: 'TaskManagerError', message: error.message, code: String(error.code) },
  });
}

async function current(): Promise<{ target: TrackingTarget; state: TrackingState } | null> {
  const target = await loadTarget();
  if (!target) {
    return null;
  }
  const stored = await loadState();
  return { target, state: stored ? syncState(target, stored) : initialState(target) };
}

/**
 * A device speed of 0 is often „no speed” (Android sends 0 when the fix has none), so it counts as unknown and the
 * rules derive the speed from the distance to an earlier sample instead. The accuracy goes along: the rules ignore
 * the speed of a coarse fix.
 */
function toSample(location: Location.LocationObject): Sample {
  const { speed, accuracy } = location.coords;
  return {
    at: location.timestamp,
    coords: { lat: location.coords.latitude, lng: location.coords.longitude },
    speedMps: speed !== null && speed > 0 ? speed : null,
    accuracyM: accuracy,
  };
}

/** A movement report of this pause was refused because the pause is over (or not ours). */
function pauseOver(outcomes: SendOutcome[], target: TrackingTarget): boolean {
  return outcomes.some(
    ({ item, result, code }) =>
      item.kind === 'movement' && result === 'dropped' && code !== undefined && PAUSE_OVER.includes(code) && item.pauseUlid === target.pause?.ulid,
  );
}

/**
 * Hands the pause's movement report to the outbox (which tries it at once and keeps it after a failure), or — with
 * none to hand over — lets the outbox send what waits, at most every 30 s. Resolves what the answers say: the session
 * ended (already ended by the outbox), the pause is over, or nothing.
 */
async function report(target: TrackingTarget, state: TrackingState): Promise<{ state: TrackingState; end?: 'session' | 'pause' }> {
  let outcomes: SendOutcome[];
  let next = state;
  if (target.pause && state.movement && !state.movementSent) {
    next = { ...state, movementSent: true };
    await saveState(next);
    const { detectedAt, coords, speedKmh } = state.movement;
    const report = { detectedAt: new Date(detectedAt).toISOString(), coords, speedKmh };
    outcomes = [await sendNow(api, { kind: 'movement', tripUlid: target.tripUlid, pauseUlid: target.pause.ulid, report })];
  } else {
    outcomes = await flushOutbox(api, { paced: true });
  }
  if (outcomes.some((o) => o.result === 'session_ended')) return { state: next, end: 'session' };
  if (pauseOver(outcomes, target)) return { state: next, end: 'pause' };
  return { state: next };
}

/** The pause is over (or not ours): location updates stop; a standing status still watched keeps only its zone. */
async function endPause(target: TrackingTarget, state: TrackingState): Promise<void> {
  await stopLocationUpdates();
  const next: TrackingTarget = { ...target, pause: null };
  if (!next.fence) {
    await stopZones();
    await forgetTarget();
    return;
  }
  await saveTarget(next);
  await saveState(syncState(next, state));
  await Location.startGeofencingAsync(ZONE_TASK, regionsFor(next));
}

async function onZone(data: ZoneData): Promise<void> {
  const now = await current();
  if (!now) {
    // Nothing to watch (the session or the pause ended while the app was closed): the zones stop.
    await stopZones();
    return;
  }
  // Only leaving counts; entering (also the „inside” state the system reports when the zone starts) is ignored.
  if (data.eventType !== Location.GeofencingEventType.Exit || !data.region.identifier) {
    return;
  }
  const { state, actions } = onZoneExit(now.target, now.state, data.region.identifier);
  await saveState(state);
  for (const action of actions) {
    if (action.type === 'fence_reminder') await fenceReminder();
    if (action.type === 'start_location') await startLocationFromZone();
  }
  // Awake anyway: what waits in the outbox is tried (at most every 30 s).
  await flushOutbox(api, { paced: true });
}

/**
 * iOS starts the location updates here. Android never does: it forbids starting the location service from the
 * background (expo-location throws), so the app starts them at the pause start and again when it is opened.
 */
async function startLocationFromZone(): Promise<void> {
  if (Platform.OS !== 'android') {
    await startLocationUpdates();
    return;
  }
  if (!(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK))) {
    log.info({ source: 'os', area: 'tracking.location', message: 'pause zone left; location updates start when the app opens' });
  }
}

async function onLocations(data: LocationData): Promise<void> {
  const now = await current();
  if (!now) {
    await stopLocationUpdates();
    return;
  }
  const locations = data.locations ?? [];
  await countFixAccuracy(locations.map((location) => location.coords.accuracy), Date.now());
  let state = now.state;
  // Each location is its own sample, with its own time (a batch can hold a minute of them).
  for (const location of locations) {
    const result = evaluateSample(now.target, state, toSample(location));
    state = result.state;
    for (const action of result.actions) {
      if (action.type === 'alert_driver') await movementAlert(action.loud);
    }
  }
  await saveState(state);
  // The report goes to the outbox once; what waits there is tried again at most every 30 s.
  const outcome = await report(now.target, state);
  if (outcome.end === 'pause') {
    await endPause(now.target, outcome.state);
  }
}

function handler<T>(task: string, run: (data: T) => Promise<void>): TaskManager.TaskManagerTaskExecutor<T> {
  return ({ data, error }) =>
    serial(async () => {
      try {
        if (error) {
          logTaskError(task, error);
          return;
        }
        await run(data);
      } catch (e) {
        log.error({ source: 'os', area: 'tracking.task', message: `${task} task failed`, cause: e });
      }
    });
}

TaskManager.defineTask<ZoneData>(ZONE_TASK, handler('zone', onZone));
TaskManager.defineTask<LocationData>(LOCATION_TASK, handler('location', onLocations));
