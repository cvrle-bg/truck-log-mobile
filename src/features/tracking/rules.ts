import type { Cabin, Coords, Iso, StatusKindCode, Tracking, Ulid } from '../../api/types';

/** What to watch, from the cabin. */
export interface TrackingTarget {
  tripUlid: Ulid;
  /** Only a pause whose kind has alerts_on_movement; center = where it started. */
  pause: { ulid: Ulid; startedAt: Iso; center: Coords | null } | null;
  /** Only a standing status with a recorded point. */
  fence: { statusUlid: Ulid; center: Coords } | null;
  tracking: Tracking;
}

/** `accuracyM`: the fix's radius of uncertainty in meters; null = the system gave none. */
export interface Sample { at: number; coords: Coords; speedMps: number | null; accuracyM: number | null }

/** A recent precise fix kept to measure the distance against. It holds a position: never logged. */
export interface Fix { at: number; lat: number; lng: number; accuracyM: number | null }

export interface TrackingState {
  /** `${tripUlid}|${pause?.ulid ?? ''}`; a change resets the pause fields below. */
  pauseKey: string;
  /** `${tripUlid}|${fence?.statusUlid ?? ''}`; a change resets only `fenceReminded`. */
  fenceKey: string;
  /** The phone left the pause's zone: location updates run from then on. */
  pauseLeftZone: boolean;
  /** Recent precise fixes (at most MAX_FIXES, none older than pause_sustain_min), oldest first. */
  fixes: Fix[];
  lastDriverAlertAt: number | null;
  /** The report to send. */
  movement: { detectedAt: number; coords: Coords; speedKmh: number } | null;
  /** Set by the caller once the report was handed to the outbox (which sends and retries it); the rules never set it. */
  movementSent: boolean;
  fenceReminded: boolean;
  /** When the location task last asked the server whether the pause still runs (ms); the rules never set it. */
  serverCheckAt: number | null;
}

export interface Region { identifier: string; latitude: number; longitude: number; radius: number; notifyOnEnter: false; notifyOnExit: true }

/** `first`: the pause's first alert (the server is asked before it whether the pause still runs). */
export type Action = { type: 'alert_driver'; first: boolean } | { type: 'report_movement' } | { type: 'fence_reminder' } | { type: 'start_location' };

export const STANDING_STATUSES: StatusKindCode[] = ['awaiting_loading', 'loading', 'at_border', 'awaiting_unloading', 'unloading'];

/** The pause zone's radius: large enough for the system to see a crossing reliably, small enough to notice a truck that drives off. */
export const PAUSE_ZONE_M = 300;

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

/** The trip and pause a target watches: the same key means the same pause (its centre or the status may differ). */
export const pauseKeyOf = (t: TrackingTarget): string => `${t.tripUlid}|${t.pause?.ulid ?? ''}`;
const fenceKeyOf = (t: TrackingTarget): string => `${t.tripUlid}|${t.fence?.statusUlid ?? ''}`;

const EMPTY_STATE: TrackingState = {
  pauseKey: '',
  fenceKey: '',
  pauseLeftZone: false,
  fixes: [],
  lastDriverAlertAt: null,
  movement: null,
  movementSent: false,
  fenceReminded: false,
  serverCheckAt: null,
};

/** The state with the parts whose key changed reset: a new pause resets the pause fields, a new fence only `fenceReminded`. */
export function syncState(target: TrackingTarget, state: TrackingState): TrackingState {
  const pauseKey = pauseKeyOf(target);
  const fenceKey = fenceKeyOf(target);
  let next = state;
  if (state.pauseKey !== pauseKey) {
    next = {
      ...next,
      pauseKey,
      pauseLeftZone: false,
      fixes: [],
      lastDriverAlertAt: null,
      movement: null,
      movementSent: false,
      serverCheckAt: null,
    };
  }
  if (state.fenceKey !== fenceKey) next = { ...next, fenceKey, fenceReminded: false };
  return next;
}

export function initialState(target: TrackingTarget): TrackingState {
  return syncState(target, EMPTY_STATE);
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
  const fence = target.fence && trip.current_status_ulid === target.fence.statusUlid ? target.fence : null;
  if (!pause && !fence) {
    return null;
  }
  return pause === target.pause && fence === target.fence ? target : { ...target, pause, fence };
}

/** `pause:<ulid>` (PAUSE_ZONE_M around pause.center, when there is one) and `status:<ulid>` (static_fence_m around fence.center). */
export function regionsFor(target: TrackingTarget): Region[] {
  const regions: Region[] = [];
  if (target.pause?.center) {
    const { lat, lng } = target.pause.center;
    regions.push({ identifier: `pause:${target.pause.ulid}`, latitude: lat, longitude: lng, radius: PAUSE_ZONE_M, notifyOnEnter: false, notifyOnExit: true });
  }
  if (target.fence) {
    const { lat, lng } = target.fence.center;
    regions.push({ identifier: `status:${target.fence.statusUlid}`, latitude: lat, longitude: lng, radius: target.tracking.static_fence_m, notifyOnEnter: false, notifyOnExit: true });
  }
  return regions;
}

/** The system saw the phone leave a zone. */
export function onZoneExit(target: TrackingTarget, state: TrackingState, identifier: string): { state: TrackingState; actions: Action[] } {
  const current = syncState(target, state);
  if (target.fence && identifier === `status:${target.fence.statusUlid}` && !current.fenceReminded) {
    return { state: { ...current, fenceReminded: true }, actions: [{ type: 'fence_reminder' }] };
  }
  if (target.pause && identifier === `pause:${target.pause.ulid}`) {
    return { state: { ...current, pauseLeftZone: true }, actions: [{ type: 'start_location' }] };
  }
  return { state: current, actions: [] };
}

/** Location updates run only for a pause target whose zone was left, or that has no center to draw a zone around. */
export function needsLocationUpdates(target: TrackingTarget, state: TrackingState): boolean {
  if (!target.pause) return false;
  return state.pauseLeftZone || target.pause.center === null;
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
  | 'no_pause' // only a standing status is watched: samples are not judged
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
 * The first time: a loud alert (owner 12.12.: a quiet one went unnoticed, and the rule no longer alerts by mistake)
 * and the movement report (from the move's start, at its average speed); then again whenever it drives
 * driver_repeat_min after the last alert.
 */
export function evaluateSample(target: TrackingTarget, state: TrackingState, sample: Sample): { state: TrackingState; actions: Action[]; note: SampleNote } {
  const base = syncState(target, state);
  const empty = { accuracyM: sample.accuracyM, movedM: null, overS: null, kmh: null };
  if (!target.pause) {
    return { state: base, actions: [], note: { ...empty, reason: 'no_pause' } };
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
      actions.push({ type: 'alert_driver', first: true });
      next.lastDriverAlertAt = sample.at;
      next.movement = { detectedAt: move.fromAt, coords: sample.coords, speedKmh: Math.min(MAX_REPORT_SPEED_KMH, Math.round(kmhOf(move))) };
    } else if (sample.at - base.lastDriverAlertAt >= tracking.driver_repeat_min * MIN_MS) {
      actions.push({ type: 'alert_driver', first: false });
      next.lastDriverAlertAt = sample.at;
    }
  }
  if (next.movement && !next.movementSent) actions.push({ type: 'report_movement' });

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
