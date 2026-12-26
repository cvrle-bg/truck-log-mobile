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
import { ApiError, type ErrorCode } from '@/api/errors';
import { endSession } from '@/api/session';
import type { Cabin } from '@/api/types';
import { flushLogs, log } from '@/log/logger';

import { countFixAccuracy } from './accuracyLog';
import { movementAlert } from './alerts';
import { LOCATION_TASK, ZONE_TASK, startLocationUpdates, stopLocationUpdates, stopZones, wantsLocationUpdates } from './controller';
import { flushOutbox, sendNow, type SendOutcome } from './outbox';
import {
  evaluateSample,
  initialState,
  onZoneExit,
  regionsFor,
  syncState,
  targetAfterCabin,
  watchKeyOf,
  watchOf,
  type Sample,
  type SampleNote,
  type TrackingState,
  type TrackingTarget,
  type Watch,
} from './rules';
import { isTarget, loadState, loadTarget, replaceTargetIf, saveStateIfTarget } from './store';
import { batchAttributes, batchMessage, logsBatch, targetAttributes } from './trackingLog';

export { LOCATION_TASK, ZONE_TASK };

/** Android: the location task asks the server at most this often whether the pause still runs (the status is still current). */
export const SERVER_CHECK_EVERY_MS = 10 * 60_000;
/** The check before the first alert waits at most this long; then the alert goes out anyway. */
export const SERVER_CHECK_TIMEOUT_MS = 10_000;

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
 * Lets the outbox send what waits — at once after a server check that worked (`checked`), otherwise at most every
 * 30 s and only when no report is handed over now — then hands the pause's movement report to the outbox (which
 * tries it at once and keeps it after a failure). Resolves what the answers say: the session ended (already ended by
 * the outbox), the pause is over, or nothing.
 */
async function report(target: TrackingTarget, state: TrackingState, checked: boolean): Promise<{ state: TrackingState; end?: 'session' | 'pause' }> {
  const outcomes: SendOutcome[] = [];
  const handOver = target.pause !== null && state.movement !== null && !state.movementSent;
  if (checked || !handOver) {
    outcomes.push(...(await flushOutbox(api, { paced: !checked })));
  }
  const ended = () => outcomes.some((o) => o.result === 'session_ended');
  let next = state;
  if (!ended() && handOver && target.pause && state.movement) {
    // Compare-and-set: a target the app changed meanwhile (or a session that ended) is not written over nor reported.
    const sent = { ...state, movementSent: true };
    if (!(await saveStateIfTarget(target, sent))) {
      return { state };
    }
    next = sent;
    log.info({ source: 'os', area: 'tracking.movement', message: 'movement report handed to the outbox', attributes: { speed_kmh: state.movement.speedKmh } });
    const { detectedAt, coords, speedKmh } = state.movement;
    const report = { detectedAt: new Date(detectedAt).toISOString(), coords, speedKmh };
    outcomes.push(await sendNow(api, { kind: 'movement', tripUlid: target.tripUlid, pauseUlid: target.pause.ulid, report }));
  }
  if (ended()) return { state: next, end: 'session' };
  if (pauseOver(outcomes, target)) return { state: next, end: 'pause' };
  return { state: next };
}

/**
 * Watches `next` instead of `target`: nothing left stops both and forgets the target; a watch that needs no location
 * updates now (a status taking over from a pause on iOS: its zone first) stops them; the zones follow what is left.
 * Compare-and-set: only while `target` is still what is watched (the app may have moved to another pause, or the
 * session ended, meanwhile); otherwise nothing is changed or stopped. Resolves whether it was applied.
 */
async function retarget(target: TrackingTarget, next: TrackingTarget | null, state: TrackingState): Promise<boolean> {
  const left = next && watchOf(next) ? next : null;
  const leftState = left ? syncState(left, state) : null;
  if (!(await replaceTargetIf(target, left, leftState))) {
    log.info({ source: 'os', area: 'tracking.task', message: 'what is watched changed meanwhile: left alone' });
    return false;
  }
  log.info({ source: 'os', area: 'tracking.task', message: left ? 'now watched' : 'nothing left to watch: tracking stops', attributes: targetAttributes(left) });
  if (!left || !leftState) {
    await stopLocationUpdates();
    await stopZones();
    return true;
  }
  if (!wantsLocationUpdates(left, leftState)) {
    await stopLocationUpdates();
  }
  const regions = regionsFor(left);
  if (regions.length > 0) {
    await Location.startGeofencingAsync(ZONE_TASK, regions);
  } else {
    await stopZones();
  }
  return true;
}

/** The pause is over (or not ours): a standing status still current is watched in its place, from fresh. */
async function endPause(target: TrackingTarget, state: TrackingState): Promise<void> {
  await retarget(target, { ...target, pause: null }, state);
}

type ServerAnswer = { kind: 'cabin'; cabin: Cabin } | { kind: 'session_ended' } | { kind: 'failed' };

/** The cabin, or why not: the session ended, or no answer (no signal, an error, nothing within SERVER_CHECK_TIMEOUT_MS). */
async function checkServer(): Promise<ServerAnswer> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${SERVER_CHECK_TIMEOUT_MS} ms`)), SERVER_CHECK_TIMEOUT_MS);
  });
  try {
    const cabin = await Promise.race([api.cabin(), timeout]);
    log.info({ source: 'os', area: 'tracking.server_check', message: 'server answered', attributes: { pause_open: cabin.active?.open_pause != null } });
    return { kind: 'cabin', cabin };
  } catch (e) {
    if (e instanceof ApiError && e.code === 'auth.expired') {
      log.warn({ source: 'os', area: 'tracking.server_check', message: 'session ended: tracking stops', cause: e });
      return { kind: 'session_ended' };
    }
    log.warn({ source: 'os', area: 'tracking.server_check', message: 'server check failed: tracking goes on as it is', cause: e });
    return { kind: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}

async function onZone(data: ZoneData): Promise<void> {
  const exit = data.eventType === Location.GeofencingEventType.Exit;
  // The zone's kind only (`pause` / `status`), never its id.
  const zone = data.region?.identifier?.split(':')[0] ?? 'unknown';
  log.info({ source: 'os', area: 'tracking.zone', message: exit ? 'zone left' : 'zone entered', attributes: { zone } });
  const now = await current();
  if (!now) {
    // Nothing to watch (the session or the pause ended while the app was closed): the zones stop.
    log.info({ source: 'os', area: 'tracking.zone', message: 'nothing watched: zones stop' });
    await stopZones();
    return;
  }
  // Only leaving counts; entering (also the „inside” state the system reports when the zone starts) is ignored.
  if (!exit || !data.region.identifier) {
    return;
  }
  const { state, actions } = onZoneExit(now.target, now.state, data.region.identifier);
  // Compare-and-set: a target the app changed meanwhile (or a session that ended) is left alone.
  if (!(await saveStateIfTarget(now.target, state))) {
    log.info({ source: 'os', area: 'tracking.zone', message: 'what is watched changed meanwhile: left alone' });
    return;
  }
  if (actions.length === 0) {
    log.info({ source: 'os', area: 'tracking.zone', message: 'zone left: nothing to do', attributes: { zone } });
  }
  for (const action of actions) {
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
    log.info({ source: 'os', area: 'tracking.location', message: 'zone left; location updates start when the app opens' });
  }
}

async function onLocations(data: LocationData): Promise<void> {
  const now = await current();
  if (!now) {
    log.info({ source: 'os', area: 'tracking.location', message: 'nothing watched: location updates stop' });
    await stopLocationUpdates();
    return;
  }
  const locations = data.locations ?? [];
  await countFixAccuracy(locations.map((location) => location.coords.accuracy), Date.now());
  let target = now.target;
  let state = now.state;
  // Each location is its own sample, with its own time (a batch can hold a minute of them). The alerts wait for the
  // server check below.
  const alerts: Watch['kind'][] = [];
  const samples = locations.map(toSample);
  const notes: SampleNote[] = [];
  for (const sample of samples) {
    const result = evaluateSample(target, state, sample);
    state = result.state;
    notes.push(result.note);
    for (const action of result.actions) {
      if (action.type === 'alert_driver') alerts.push(action.watch);
    }
  }
  if (logsBatch(target, notes)) {
    log.info({ source: 'os', area: 'tracking.location', message: batchMessage(target, notes), attributes: batchAttributes(target, samples, notes) });
  }
  // Compare-and-set: the fixes are saved only for the target they were read for; a target the app changed meanwhile
  // (or a session that ended, whose store was cleared) is left alone.
  if (!(await saveStateIfTarget(target, state))) {
    log.info({ source: 'os', area: 'tracking.location', message: 'what is watched changed meanwhile: left alone' });
    return;
  }

  // Before every alert (the first and each repeat, owner 20.12.: a status changed or a trip completed on the web must
  // not keep alerting until the app opens), and on Android (updates run the whole watch) every SERVER_CHECK_EVERY_MS:
  // does the server still have this pause running (this status current)? One ended elsewhere stops being watched,
  // without an alert. No answer: the alert goes out anyway.
  const at = Date.now();
  const lastCheck = state.serverCheckAt ?? null;
  const due = Platform.OS === 'android' && (lastCheck === null || at - lastCheck >= SERVER_CHECK_EVERY_MS);
  let checked = false;
  if (alerts.length > 0 || due) {
    state = { ...state, serverCheckAt: at };
    if (!(await saveStateIfTarget(target, state))) {
      return;
    }
    const answer = await checkServer();
    if (answer.kind === 'session_ended') {
      await endSession();
      return;
    }
    // The check can take SERVER_CHECK_TIMEOUT_MS: meanwhile the app may have moved to another pause or status, or the
    // session may have ended. Then what it watches now is left alone: no retarget, no alert, no report. The same watch
    // with other details (its centre arrived, the status moved on during a pause) goes on with what is stored now.
    if (!(await isTarget(target))) {
      const stored = await loadTarget();
      if (!stored || watchKeyOf(stored) !== watchKeyOf(target)) {
        log.info({ source: 'os', area: 'tracking.server_check', message: 'what is watched changed during the check: left alone' });
        return;
      }
      target = stored;
      state = syncState(stored, (await loadState()) ?? state);
    }
    if (answer.kind === 'cabin') {
      checked = true;
      const next = targetAfterCabin(target, answer.cabin);
      if (next !== target) {
        // What alerted is over when the watch changed: the pause ended (a status may be watched now, from fresh), or the
        // status moved on. A status that moved on during a pause leaves the pause's watch as it is.
        const over = next === null || watchKeyOf(next) !== watchKeyOf(target);
        const kind = watchOf(target)?.kind;
        log.info({
          source: 'os', area: 'tracking.server_check',
          message: !over ? 'status moved on during the pause: the pause is still watched' : kind === 'pause' ? 'pause no longer running: no longer watched' : 'status moved on: no longer watched',
        });
        if (!(await retarget(target, next, state))) {
          return;
        }
        if (over) {
          await flushOutbox(api);
          return;
        }
        target = next;
        state = syncState(next, state);
      }
    }
  }

  for (const kind of alerts) await movementAlert(kind);
  // The report goes to the outbox once; what waits there is tried again at most every 30 s (at once after a check).
  const outcome = await report(target, state, checked);
  if (outcome.end === 'pause') {
    log.info({ source: 'os', area: 'tracking.movement', message: 'movement report refused: the pause is over, no longer watched' });
    await endPause(target, outcome.state);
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
      } finally {
        // The system may suspend the app as soon as the task ends: what the log sinks still hold goes out now.
        await flushLogs();
      }
    });
}

TaskManager.defineTask<ZoneData>(ZONE_TASK, handler('zone', onZone));
TaskManager.defineTask<LocationData>(LOCATION_TASK, handler('location', onLocations));
