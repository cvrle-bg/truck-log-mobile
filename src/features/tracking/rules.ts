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

/** A recent fix kept to measure the distance against. It holds a position: never logged. */
export interface Fix { at: number; lat: number; lng: number; accuracyM: number | null }

export interface TrackingState {
  /** `${tripUlid}|${pause?.ulid ?? ''}`; a change resets the pause fields below. */
  pauseKey: string;
  /** `${tripUlid}|${fence?.statusUlid ?? ''}`; a change resets only `fenceReminded`. */
  fenceKey: string;
  /** The phone left the pause's zone: location updates run from then on. */
  pauseLeftZone: boolean;
  /** Recent fixes (at most MAX_FIXES, none older than FIX_WINDOW_MS), oldest first. */
  fixes: Fix[];
  /**
   * Time of the last sample that proved something (moving or standing), for spotting a gap that must restart the
   * sustain. A sample that proves nothing leaves it, so a run of them longer than MAX_SAMPLE_GAP_MS restarts the count.
   */
  prevSampleAt: number | null;
  /** Start of the current proven run of movement (the report's `detected_at`). */
  movingSince: number | null;
  /** The fix of the sample that started the run: at alert time the net distance from it must prove the speed. */
  runStart: Fix | null;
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

export type Action = { type: 'alert_driver'; loud: boolean } | { type: 'report_movement' } | { type: 'fence_reminder' } | { type: 'start_location' };

export const STANDING_STATUSES: StatusKindCode[] = ['awaiting_loading', 'loading', 'at_border', 'awaiting_unloading', 'unloading'];

/** The pause zone's radius: large enough for the system to see a crossing reliably, small enough to notice a truck that drives off. */
export const PAUSE_ZONE_M = 300;

const MIN_MS = 60_000;
/** Samples this far apart (or more) cannot extend the sustain: it restarts. */
export const MAX_SAMPLE_GAP_MS = 2 * 60_000;
/** The device's own speed counts only for a fix at least this precise; a coarse Wi-Fi or cell fix's speed is noise. */
export const DEVICE_SPEED_MAX_ACCURACY_M = 100;
/** A fix without an accuracy counts as this vague. */
export const UNKNOWN_ACCURACY_M = 1000;
/** Fixes kept to measure against: none older than this, at most MAX_FIXES, spread about evenly. */
export const FIX_WINDOW_MS = 3 * 60_000;
export const MAX_FIXES = 10;
const FIX_SPACING_MS = FIX_WINDOW_MS / MAX_FIXES;
/** A speed from two fixes needs them at least this far apart. */
export const PAIR_MIN_GAP_MS = 20_000;
/** A pair of fixes proving more than this (a truck cannot) is an outlier, e.g. a cell tower switch: it proves nothing. */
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
  prevSampleAt: null,
  movingSince: null,
  runStart: null,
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
      prevSampleAt: null,
      movingSince: null,
      runStart: null,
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

const errorOf = (accuracyM: number | null): number => accuracyM ?? UNKNOWN_ACCURACY_M;

/**
 * Whether a sample proves the truck moves (with the speed it proves; `byDevice`: proven by a precise fix's own
 * speed, not by distances), proves it stands, or proves neither.
 */
export type Verdict = { kind: 'moving'; kmh: number; byDevice: boolean } | { kind: 'standing' } | { kind: 'unknown' };

/** The lowest speed (km/h) the two fixes prove: their distance beyond both errors, over the time between them. */
function lowerKmh(fix: Fix, sample: Sample): number {
  const seconds = (sample.at - fix.at) / 1000;
  if (seconds <= 0) return 0;
  const meters = distanceMeters({ lat: fix.lat, lng: fix.lng }, sample.coords);
  return (Math.max(0, meters - errorOf(sample.accuracyM) - errorOf(fix.accuracyM)) / seconds) * 3.6;
}

/**
 * The error-aware verdict. Against each kept fix at least PAIR_MIN_GAP_MS older, the distance counts only beyond both
 * fixes' errors (`lower`) or with them added (`upper`); a pair whose `lower` is above MAX_PLAUSIBLE_KMH is an outlier
 * and proves nothing. The device's speed counts only for a precise fix. Moving: the device speed or some `lower` is
 * above the threshold. Standing: a known device speed at or below it, or every pair's `upper` at or below it.
 * Anything else proves nothing.
 */
export function judgeSample(fixes: Fix[], sample: Sample, thresholdKmh: number): Verdict {
  const precise = sample.accuracyM !== null && sample.accuracyM <= DEVICE_SPEED_MAX_ACCURACY_M;
  const device = precise && sample.speedMps !== null && sample.speedMps >= 0 ? sample.speedMps * 3.6 : null;
  let pairs = 0;
  let maxLower = 0;
  let allUpperStill = true;
  for (const fix of fixes) {
    const seconds = (sample.at - fix.at) / 1000;
    if (seconds * 1000 < PAIR_MIN_GAP_MS) continue;
    pairs += 1;
    const meters = distanceMeters({ lat: fix.lat, lng: fix.lng }, sample.coords);
    const error = errorOf(sample.accuracyM) + errorOf(fix.accuracyM);
    if (((meters + error) / seconds) * 3.6 > thresholdKmh) allUpperStill = false;
    const lower = lowerKmh(fix, sample);
    if (lower <= MAX_PLAUSIBLE_KMH) maxLower = Math.max(maxLower, lower);
  }
  if (device !== null && device > thresholdKmh) return { kind: 'moving', kmh: device, byDevice: true };
  if (maxLower > thresholdKmh) return { kind: 'moving', kmh: maxLower, byDevice: false };
  if (device !== null || (pairs > 0 && allUpperStill)) return { kind: 'standing' };
  return { kind: 'unknown' };
}

/**
 * The kept fixes after this sample: none older than FIX_WINDOW_MS (nor from the future), at most MAX_FIXES, about
 * FIX_SPACING_MS apart so they span the whole window however often fixes come; a sample closer than that to the newest
 * kept fix replaces it only when it is more precise.
 */
function keepFix(fixes: Fix[], sample: Sample): Fix[] {
  const fix: Fix = { at: sample.at, lat: sample.coords.lat, lng: sample.coords.lng, accuracyM: sample.accuracyM };
  const recent = fixes.filter((f) => f.at <= sample.at && sample.at - f.at <= FIX_WINDOW_MS);
  const newest = recent[recent.length - 1];
  if (newest === undefined || sample.at - newest.at >= FIX_SPACING_MS) {
    return [...recent, fix].slice(-MAX_FIXES);
  }
  return errorOf(fix.accuracyM) < errorOf(newest.accuracyM) ? [...recent.slice(0, -1), fix] : recent;
}

/**
 * Why a sample did or did not alert, for the log (owner 11.12.: every step of the movement check must be traceable).
 * Holds no position: speeds, times and the fix's accuracy only.
 */
export type SampleReason =
  | 'no_pause' // only a standing status is watched: samples are not judged
  | 'proves_nothing' // too coarse, or no kept fix far enough back to measure against
  | 'standing'
  | 'moving_not_long_enough' // moving, but not for pause_sustain_min yet
  | 'moving_distance_unproven' // moving long enough, but the net distance since the run started does not prove the speed
  | 'alerted_repeat_not_due' // already alerted; the loud repeat waits for driver_repeat_min
  | 'alert_silent'
  | 'alert_loud';

export interface SampleNote {
  verdict: Verdict['kind'];
  /** The speed the verdict proves (km/h, rounded); null unless moving. */
  kmh: number | null;
  byDevice: boolean;
  accuracyM: number | null;
  /** How long the current run of movement lasts (s); null without one. */
  movingForS: number | null;
  /** The lowest speed the net distance since the run started proves (km/h, rounded); null without a run. */
  runNetKmh: number | null;
  reason: SampleReason;
}

export function evaluateSample(target: TrackingTarget, state: TrackingState, sample: Sample): { state: TrackingState; actions: Action[]; note: SampleNote } {
  const base = syncState(target, state);
  if (!target.pause) {
    const note: SampleNote = { verdict: 'unknown', kmh: null, byDevice: false, accuracyM: sample.accuracyM, movingForS: null, runNetKmh: null, reason: 'no_pause' };
    return { state: base, actions: [], note };
  }

  const { pause_speed_kmh, pause_sustain_min, driver_repeat_min } = target.tracking;
  // A state saved by an older app version has no fixes yet.
  const fixes = base.fixes ?? [];
  const verdict = judgeSample(fixes, sample, pause_speed_kmh);

  const next: TrackingState = { ...base, fixes: keepFix(fixes, sample) };
  const actions: Action[] = [];

  // A sample that proves nothing changes nothing (not even prevSampleAt). A proven stop resets the count. A moving
  // sample continues the run, unless more than MAX_SAMPLE_GAP_MS passed since the last proven sample: then a new run
  // starts here. After a stop movingSince is null and lastDriverAlertAt is kept, so the next sustained movement
  // alerts loud once driver_repeat_min has passed since the last alert (and waits until then).
  if (verdict.kind === 'standing') {
    next.prevSampleAt = sample.at;
    next.movingSince = null;
    next.runStart = null;
  } else if (verdict.kind === 'moving') {
    const gap = base.prevSampleAt !== null && sample.at - base.prevSampleAt > MAX_SAMPLE_GAP_MS;
    const continues = !gap && base.movingSince !== null;
    const fix: Fix = { at: sample.at, lat: sample.coords.lat, lng: sample.coords.lng, accuracyM: sample.accuracyM };
    next.prevSampleAt = sample.at;
    next.movingSince = continues ? base.movingSince : sample.at;
    // A state saved by an older app version has no run start: the run's distance is counted from here.
    next.runStart = continues ? (base.runStart ?? fix) : fix;
  }

  // Sustained: moving for pause_sustain_min, and — unless a precise fix's own speed proves it — the net distance from
  // where the run started proves the speed too (cell outliers and tower ping-pong go back and forth, a truck does not).
  const sustained =
    verdict.kind === 'moving' &&
    next.movingSince !== null &&
    sample.at - next.movingSince >= pause_sustain_min * MIN_MS &&
    (verdict.byDevice || (next.runStart !== null && lowerKmh(next.runStart, sample) > pause_speed_kmh));

  if (verdict.kind === 'moving' && next.movingSince !== null && sustained) {
    if (base.lastDriverAlertAt === null) {
      actions.push({ type: 'alert_driver', loud: false });
      next.lastDriverAlertAt = sample.at;
      const speedKmh = Math.min(MAX_REPORT_SPEED_KMH, Math.round(verdict.kmh));
      next.movement = { detectedAt: next.movingSince, coords: sample.coords, speedKmh };
    } else if (sample.at - base.lastDriverAlertAt >= driver_repeat_min * MIN_MS) {
      actions.push({ type: 'alert_driver', loud: true });
      next.lastDriverAlertAt = sample.at;
    }
  }

  if (next.movement && !next.movementSent) actions.push({ type: 'report_movement' });

  const alert = actions.find((a): a is Extract<Action, { type: 'alert_driver' }> => a.type === 'alert_driver');
  const longEnough = next.movingSince !== null && sample.at - next.movingSince >= pause_sustain_min * MIN_MS;
  let reason: SampleReason;
  if (alert) reason = alert.loud ? 'alert_loud' : 'alert_silent';
  else if (verdict.kind === 'unknown') reason = 'proves_nothing';
  else if (verdict.kind === 'standing') reason = 'standing';
  else if (!longEnough) reason = 'moving_not_long_enough';
  else if (!sustained) reason = 'moving_distance_unproven';
  else reason = 'alerted_repeat_not_due';
  const note: SampleNote = {
    verdict: verdict.kind,
    kmh: verdict.kind === 'moving' ? Math.round(verdict.kmh) : null,
    byDevice: verdict.kind === 'moving' && verdict.byDevice,
    accuracyM: sample.accuracyM,
    movingForS: next.movingSince === null ? null : Math.round((sample.at - next.movingSince) / 1000),
    runNetKmh: next.runStart === null ? null : Math.round(lowerKmh(next.runStart, sample)),
    reason,
  };
  return { state: next, actions, note };
}
