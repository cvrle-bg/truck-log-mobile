import type { Cabin, Coords, Iso, StatusKindCode, Tracking, Ulid } from '../../api/types';

/** What to watch, from the cabin. */
export interface TrackingTarget {
  tripUlid: Ulid;
  /** Only a pause whose kind has alerts_on_movement; center = where it started. */
  pause: { ulid: Ulid; startedAt: Iso; center: Coords | null } | null;
  /**
   * Only a standing status (loading, at the border, …) with a recorded point; center = where it was marked. The name
   * `fence` stays from the old status circle: phones keep this target stored between task runs.
   */
  fence: { statusUlid: Ulid; center: Coords } | null;
  tracking: Tracking;
}

/**
 * What the movement rule watches, by kind (owner 18.12.: a pause and a status must never mix). The pause when one is
 * watched; the standing status only when no pause is (a running pause holds the trip, and one drive gets one alert).
 * Both share only the measuring and the repeat; the alert text, the report and what ends the watch differ by kind.
 */
export type Watch =
  | { kind: 'pause'; ulid: Ulid; center: Coords | null }
  | { kind: 'status'; ulid: Ulid; center: Coords };

export function watchOf(target: TrackingTarget): Watch | null {
  if (target.pause) return { kind: 'pause', ulid: target.pause.ulid, center: target.pause.center };
  if (target.fence) return { kind: 'status', ulid: target.fence.statusUlid, center: target.fence.center };
  return null;
}

/** `accuracyM`: the fix's radius of uncertainty in meters; null = the system gave none. */
export interface Sample { at: number; coords: Coords; speedMps: number | null; accuracyM: number | null }

/** A recent precise fix kept to measure the distance against. It holds a position: never logged. */
export interface Fix { at: number; lat: number; lng: number; accuracyM: number | null }

/** The state of one watch: a change of what is watched (watchKey) resets all of it. */
export interface TrackingState {
  /** `watchKeyOf(target)`: the trip and the pause or the status; a change resets the fields below. */
  watchKey: string;
  /** The phone left the watch's zone: location updates run from then on. */
  leftZone: boolean;
  /** Recent precise fixes (at most MAX_FIXES, none older than pause_sustain_min), oldest first. */
  fixes: Fix[];
  lastDriverAlertAt: number | null;
  /** The report to send; only a pause has one (a status's event waits for the server, TL-019). */
  movement: { detectedAt: number; coords: Coords; speedKmh: number } | null;
  /** Set by the caller once the report was handed to the outbox (which sends and retries it); the rules never set it. */
  movementSent: boolean;
  /** When the location task last asked the server whether the watch still holds (ms); the rules never set it. */
  serverCheckAt: number | null;
}

export interface Region { identifier: string; latitude: number; longitude: number; radius: number; notifyOnEnter: false; notifyOnExit: true }

/** `first`: the watch's first alert (the server is asked before it whether it still holds); `watch`: whose alert it is. */
export type Action = { type: 'alert_driver'; first: boolean; watch: Watch['kind'] } | { type: 'report_movement' } | { type: 'start_location' };

export const STANDING_STATUSES: StatusKindCode[] = ['awaiting_loading', 'loading', 'at_border', 'awaiting_unloading', 'unloading'];

/**
 * The zone around where the pause started or the status was marked: large enough for the system to see a crossing
 * reliably, small enough to notice a truck that drives off. Leaving it only starts the location updates; the distance
 * rule decides. (The status's own `static_fence_m` circle is gone, owner 14.12.: a yard or a queue must not alert.)
 */
export const ZONE_M = 300;

const MIN_MS = 60_000;
/** Only a fix at least this precise counts: a coarse Wi-Fi or cell fix jumps hundreds of meters while the truck stands. */
export const PRECISE_FIX_M = 100;
/** Fixes kept to measure against: at most this many, spread about evenly over pause_sustain_min. */
export const MAX_FIXES = 10;
/** A move faster than this (a truck cannot) is an outlier: it proves nothing. */
export const MAX_PLAUSIBLE_KMH = 160;
/** The server takes a movement report with a speed up to this (`between:<threshold>,1000`). */
export const MAX_REPORT_SPEED_KMH = 1000;
const EARTH_RADIUS_M = 6_371_000;

/**
 * What a target watches, as a key: the same key means the same watch (its centre may differ). A pause keeps the key
 * older app versions stored (`trip|pause`), so an update during a pause keeps its state; a status's key is marked.
 */
export function watchKeyOf(target: TrackingTarget): string {
  const watch = watchOf(target);
  if (!watch) return `${target.tripUlid}|`;
  return watch.kind === 'pause' ? `${target.tripUlid}|${watch.ulid}` : `${target.tripUlid}|status:${watch.ulid}`;
}

const zoneIdOf = (watch: Watch): string => `${watch.kind}:${watch.ulid}`;

const EMPTY_STATE: TrackingState = {
  watchKey: '',
  leftZone: false,
  fixes: [],
  lastDriverAlertAt: null,
  movement: null,
  movementSent: false,
  serverCheckAt: null,
};

/** A state as older app versions stored it: pause fields, and a status reminder that is gone. */
type LegacyState = Partial<TrackingState> & { pauseKey?: string; pauseLeftZone?: boolean; fenceKey?: string; fenceReminded?: boolean };

/** A state stored by an app version before TM-009 (it has no watchKey). */
export function isLegacyState(state: TrackingState): boolean {
  return typeof (state as LegacyState).watchKey !== 'string';
}

/** A stored state read as this version's, whichever version stored it (a pause's key and zone flag carry over). */
function fromStored(state: TrackingState): TrackingState {
  if (!isLegacyState(state)) return state;
  const { pauseKey, pauseLeftZone, fenceKey: _fenceKey, fenceReminded: _fenceReminded, ...rest } = state as LegacyState;
  return { ...EMPTY_STATE, ...rest, watchKey: pauseKey ?? '', leftZone: pauseLeftZone ?? false };
}

/** The state for what `target` watches: kept while it watches the same thing, otherwise reset (owner 18.12.: nothing carries over between a pause and a status). */
export function syncState(target: TrackingTarget, state: TrackingState): TrackingState {
  const current = fromStored(state);
  const watchKey = watchKeyOf(target);
  return current.watchKey === watchKey ? current : { ...EMPTY_STATE, watchKey };
}

export function initialState(target: TrackingTarget): TrackingState {
  return syncState(target, EMPTY_STATE);
}

/**
 * Whether the trip's standing status may be watched: a pause is one thing, the time in a status another (owner
 * 20.12.), so only when no pause is open, or the open one is the pause watched (the status waits beside it to take over
 * once it ends). A pause without movement alerts (towed) is never watched, so its status is not either.
 */
export function statusWatchable(openPause: { ulid: Ulid } | null | undefined, watchedPause: { ulid: Ulid } | null): boolean {
  return openPause == null || openPause.ulid === watchedPause?.ulid;
}

/**
 * What of the target the server still confirms: the pause only while it is the trip's open pause, the fence only
 * while its status is the trip's current one, nothing when the trip is no longer the active one. `null` when nothing
 * is left to watch. A new pause or status is not picked up here (the app does that when it opens).
 */
export function targetAfterCabin(target: TrackingTarget, cabin: Cabin): TrackingTarget | null {
  const trip = cabin.active;
  if (!trip || trip.ulid !== target.tripUlid) {
    return null;
  }
  const pause = target.pause && trip.open_pause?.ulid === target.pause.ulid ? target.pause : null;
  const fence = statusWatchable(trip.open_pause, pause) && target.fence && trip.current_status_ulid === target.fence.statusUlid ? target.fence : null;
  if (!pause && !fence) {
    return null;
  }
  return pause === target.pause && fence === target.fence ? target : { ...target, pause, fence };
}

/** One zone, ZONE_M around the watch's centre: `pause:<ulid>` or `status:<ulid>`; none for a pause without a centre. */
export function regionsFor(target: TrackingTarget): Region[] {
  const watch = watchOf(target);
  if (!watch?.center) return [];
  const { lat, lng } = watch.center;
  return [{ identifier: zoneIdOf(watch), latitude: lat, longitude: lng, radius: ZONE_M, notifyOnEnter: false, notifyOnExit: true }];
}

/** The system saw the phone leave a zone: the watch's own zone starts the location updates; any other zone is stale. */
export function onZoneExit(target: TrackingTarget, state: TrackingState, identifier: string): { state: TrackingState; actions: Action[] } {
  const current = syncState(target, state);
  const watch = watchOf(target);
  if (watch && identifier === zoneIdOf(watch)) {
    return { state: { ...current, leftZone: true }, actions: [{ type: 'start_location' }] };
  }
  return { state: current, actions: [] };
}

/** Location updates run only once the watch's zone was left, or for a pause that has no centre to draw a zone around. */
export function needsLocationUpdates(target: TrackingTarget, state: TrackingState): boolean {
  const watch = watchOf(target);
  if (!watch) return false;
  return syncState(target, state).leftZone || watch.center === null;
}

export function distanceMeters(a: Coords, b: Coords): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const isPrecise = (accuracyM: number | null): accuracyM is number => accuracyM !== null && accuracyM <= PRECISE_FIX_M;

/** How far the truck must get within pause_sustain_min to count as driving: pause_speed_kmh kept up on average. */
export function neededMeters(tracking: Tracking): number {
  return (tracking.pause_speed_kmh / 3.6) * tracking.pause_sustain_min * 60;
}

/** A move the fixes prove: from a kept fix (`fromAt`) to the sample, `meters` beyond both fixes' errors. */
interface Move { fromAt: number; meters: number; seconds: number }

const kmhOf = (move: Move): number => (move.meters / move.seconds) * 3.6;

/**
 * The longest move from a kept precise fix no older than `windowMs` to this precise sample. The distance counts only
 * beyond both fixes' errors, so a standing phone never moves; a move faster than MAX_PLAUSIBLE_KMH is an outlier.
 * Being a net distance, a stop at a traffic light only slows it, and walking or running never gets far enough.
 */
function longestMove(fixes: Fix[], sample: Sample & { accuracyM: number }, windowMs: number): Move | null {
  let best: Move | null = null;
  for (const fix of fixes) {
    const ms = sample.at - fix.at;
    if (ms <= 0 || ms > windowMs || !isPrecise(fix.accuracyM)) continue;
    const meters = distanceMeters({ lat: fix.lat, lng: fix.lng }, sample.coords) - fix.accuracyM - sample.accuracyM;
    if (meters <= 0) continue;
    const move: Move = { fromAt: fix.at, meters, seconds: ms / 1000 };
    if (kmhOf(move) > MAX_PLAUSIBLE_KMH) continue;
    if (best === null || move.meters > best.meters) best = move;
  }
  return best;
}

/**
 * The kept fixes after this sample: precise ones only, none older than `windowMs` (nor from the future), at most
 * MAX_FIXES, about windowMs / MAX_FIXES apart so they span the whole window however often fixes come; a sample closer
 * than that to the newest kept fix replaces it only when it is more precise.
 */
function keepFix(fixes: Fix[], sample: Sample, windowMs: number): Fix[] {
  const recent = fixes.filter((f) => isPrecise(f.accuracyM) && f.at <= sample.at && sample.at - f.at <= windowMs);
  if (!isPrecise(sample.accuracyM)) return recent;
  const fix: Fix = { at: sample.at, lat: sample.coords.lat, lng: sample.coords.lng, accuracyM: sample.accuracyM };
  const newest = recent[recent.length - 1];
  if (newest === undefined || sample.at - newest.at >= windowMs / MAX_FIXES) {
    return [...recent, fix].slice(-MAX_FIXES);
  }
  return sample.accuracyM < (newest.accuracyM ?? Infinity) ? [...recent.slice(0, -1), fix] : recent;
}

/**
 * Why a sample did or did not alert, for the log (owner 11.12.: every step of the movement check must be traceable).
 * Holds no position: distances, times and the fix's accuracy only.
 */
export type SampleReason =
  | 'nothing_watched' // no pause and no standing status: samples are not judged
  | 'too_coarse' // the fix is worse than PRECISE_FIX_M (or has no accuracy): it proves nothing
  | 'not_far_enough' // precise, but not neededMeters within pause_sustain_min (yet)
  | 'alerted_repeat_not_due' // driving, already alerted; the loud repeat waits for driver_repeat_min
  | 'alert_first'
  | 'alert_repeat';

export interface SampleNote {
  accuracyM: number | null;
  /** The longest move the fixes prove within pause_sustain_min (m, rounded); null without one. */
  movedM: number | null;
  /** Over how long (s, rounded); null without a move. */
  overS: number | null;
  /** Its average speed (km/h, rounded); null without a move. */
  kmh: number | null;
  reason: SampleReason;
}

/**
 * The truck drives when precise fixes prove it got neededMeters (pause_speed_kmh on average over pause_sustain_min)
 * within pause_sustain_min (owner 12.12.: traffic lights must not reset it, walking or running must never count).
 * The same rule for a pause and a standing status (owner 14.12.: a yard or a queue at the border must not alert).
 * The first time: a loud alert (owner 12.12.: a quiet one went unnoticed, and the rule no longer alerts by mistake)
 * and, for a pause only, the movement report (from the move's start, at its average speed); then the alert again
 * whenever it drives driver_repeat_min after the last one.
 */
export function evaluateSample(target: TrackingTarget, state: TrackingState, sample: Sample): { state: TrackingState; actions: Action[]; note: SampleNote } {
  const base = syncState(target, state);
  const empty = { accuracyM: sample.accuracyM, movedM: null, overS: null, kmh: null };
  const watch = watchOf(target);
  if (!watch) {
    return { state: base, actions: [], note: { ...empty, reason: 'nothing_watched' } };
  }

  const { tracking } = target;
  const windowMs = tracking.pause_sustain_min * MIN_MS;
  // A state saved by an older app version may have no fixes, or coarse ones (keepFix drops those).
  const fixes = base.fixes ?? [];
  const accuracyM = sample.accuracyM;
  const move = isPrecise(accuracyM) ? longestMove(fixes, { ...sample, accuracyM }, windowMs) : null;
  const driving = move !== null && move.meters >= neededMeters(tracking);

  const next: TrackingState = { ...base, fixes: keepFix(fixes, sample, windowMs) };
  const actions: Action[] = [];
  if (driving) {
    if (base.lastDriverAlertAt === null) {
      actions.push({ type: 'alert_driver', first: true, watch: watch.kind });
      next.lastDriverAlertAt = sample.at;
      if (watch.kind === 'pause') {
        next.movement = { detectedAt: move.fromAt, coords: sample.coords, speedKmh: Math.min(MAX_REPORT_SPEED_KMH, Math.round(kmhOf(move))) };
      }
    } else if (sample.at - base.lastDriverAlertAt >= tracking.driver_repeat_min * MIN_MS) {
      actions.push({ type: 'alert_driver', first: false, watch: watch.kind });
      next.lastDriverAlertAt = sample.at;
    }
  }
  if (watch.kind === 'pause' && next.movement && !next.movementSent) actions.push({ type: 'report_movement' });

  const alert = actions.find((a): a is Extract<Action, { type: 'alert_driver' }> => a.type === 'alert_driver');
  let reason: SampleReason;
  if (alert) reason = alert.first ? 'alert_first' : 'alert_repeat';
  else if (!isPrecise(accuracyM)) reason = 'too_coarse';
  else if (!driving) reason = 'not_far_enough';
  else reason = 'alerted_repeat_not_due';
  const note: SampleNote = move
    ? { accuracyM, movedM: Math.round(move.meters), overS: Math.round(move.seconds), kmh: Math.round(kmhOf(move)), reason }
    : { ...empty, reason };
  return { state: next, actions, note };
}
