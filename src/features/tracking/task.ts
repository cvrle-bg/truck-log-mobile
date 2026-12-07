/**
 * The two background tasks. `defineTask` must run when the bundle loads, before any screen: the system may start the
 * app in the background (iOS on a zone event, Android while the location service runs) with no screen mounted. The
 * root layout imports this module first. Coordinates, the target and the state are never logged.
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { api } from '@/api';
import { ApiError, type ErrorCode } from '@/api/errors';
import { log } from '@/log/logger';

import { fenceReminder, movementAlert } from './alerts';
import { LOCATION_TASK, ZONE_TASK, startLocationUpdates } from './controller';
import { evaluateSample, initialState, onZoneExit, syncState, type Sample, type TrackingState, type TrackingTarget } from './rules';
import { loadState, loadTarget, saveState } from './store';

export { LOCATION_TASK, ZONE_TASK };

/** The server's answers that mean „nothing to retry”: the report is done with. Any other failure keeps it for the next location. */
const REFUSALS: readonly ErrorCode[] = ['pause.none_running', 'pause.no_movement_alerts', 'validation.invalid', 'forbidden', 'not_found'];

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
 * rules derive the speed from the distance to an earlier sample instead.
 */
function toSample(location: Location.LocationObject): Sample {
  const speed = location.coords.speed;
  return { at: location.timestamp, coords: { lat: location.coords.latitude, lng: location.coords.longitude }, speedMps: speed !== null && speed > 0 ? speed : null };
}

/** Sends the pause's movement report; the state says whether it is done (sent, or refused by the server). */
async function report(target: TrackingTarget, state: TrackingState): Promise<TrackingState> {
  if (!target.pause || !state.movement || state.movementSent) {
    return state;
  }
  const { detectedAt, coords, speedKmh } = state.movement;
  try {
    await api.reportMovement(target.tripUlid, target.pause.ulid, { detectedAt: new Date(detectedAt).toISOString(), coords, speedKmh });
    return { ...state, movementSent: true };
  } catch (e) {
    if (e instanceof ApiError && REFUSALS.includes(e.code)) {
      log.warn({ source: 'os', area: 'tracking.movement', message: 'movement report refused by the server', cause: e });
      return { ...state, movementSent: true };
    }
    log.warn({ source: 'os', area: 'tracking.movement', message: 'movement report kept for the next location', cause: e });
    return state;
  }
}

async function onZone(data: ZoneData): Promise<void> {
  // Only leaving counts; entering (also the „inside” state the system reports when the zone starts) is ignored.
  if (data.eventType !== Location.GeofencingEventType.Exit || !data.region.identifier) {
    return;
  }
  const now = await current();
  if (!now) {
    return;
  }
  const { state, actions } = onZoneExit(now.target, now.state, data.region.identifier);
  await saveState(state);
  for (const action of actions) {
    if (action.type === 'fence_reminder') await fenceReminder();
    if (action.type === 'start_location') await startLocationUpdates();
  }
}

async function onLocations(data: LocationData): Promise<void> {
  const now = await current();
  if (!now) {
    return;
  }
  let state = now.state;
  let wantsReport = false;
  // Each location is its own sample, with its own time (a batch can hold a minute of them).
  for (const location of data.locations ?? []) {
    const result = evaluateSample(now.target, state, toSample(location));
    state = result.state;
    for (const action of result.actions) {
      if (action.type === 'alert_driver') await movementAlert(action.loud);
      if (action.type === 'report_movement') wantsReport = true;
    }
  }
  await saveState(state);
  // At most one attempt per delivery: a failed one is tried again with the next delivery.
  if (wantsReport) {
    await saveState(await report(now.target, state));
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
