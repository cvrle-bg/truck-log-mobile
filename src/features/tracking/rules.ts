import type { Coords, Iso, StatusKindCode, Tracking, Ulid } from '../../api/types';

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

export interface TrackingState {
  /** `${tripUlid}|${pause?.ulid ?? ''}`; a change resets the pause fields below. */
  pauseKey: string;
  /** `${tripUlid}|${fence?.statusUlid ?? ''}`; a change resets only `fenceReminded`. */
  fenceKey: string;
  /** The phone left the pause's zone: location updates run from then on. */
  pauseLeftZone: boolean;
  last: Sample | null;
  /** Time of the previous sample, for spotting a gap that must restart the sustain. */
  prevSampleAt: number | null;
  movingSince: number | null;
  lastDriverAlertAt: number | null;
  /** The report to send. */
  movement: { detectedAt: number; coords: Coords; speedKmh: number } | null;
  /** Set by the caller once the server answered; the rules never set it. */
  movementSent: boolean;
  /** When the caller last tried to send the report (ms), to pace the retries; the rules never set it. */
  reportAttemptAt: number | null;
  fenceReminded: boolean;
}

export interface Region { identifier: string; latitude: number; longitude: number; radius: number; notifyOnEnter: false; notifyOnExit: true }

export type Action = { type: 'alert_driver'; loud: boolean } | { type: 'report_movement' } | { type: 'fence_reminder' } | { type: 'start_location' };

export const STANDING_STATUSES: StatusKindCode[] = ['awaiting_loading', 'loading', 'at_border', 'awaiting_unloading', 'unloading'];

/** The pause zone's radius: large enough for the system to see a crossing reliably, small enough to notice a truck that drives off. */
export const PAUSE_ZONE_M = 300;

const MIN_MS = 60_000;
/** A moving sample this far after the previous one cannot extend the sustain: it restarts it. */
export const MAX_SAMPLE_GAP_MS = 2 * 60_000;
/** A speed derived from two samples needs them at least this far apart. */
const DERIVE_MIN_GAP_MS = 10_000;
/**
 * A fix vaguer than this (or with no accuracy) has an unknown speed and never anchors a derived speed: coarse Wi-Fi or
 * cell fixes jump hundreds of meters, so a parked truck would seem to drive. It still counts as a sample for the gap.
 */
export const MAX_SAMPLE_ACCURACY_M = 100;
const EARTH_RADIUS_M = 6_371_000;

const pauseKeyOf = (t: TrackingTarget): string => `${t.tripUlid}|${t.pause?.ulid ?? ''}`;
const fenceKeyOf = (t: TrackingTarget): string => `${t.tripUlid}|${t.fence?.statusUlid ?? ''}`;

const EMPTY_STATE: TrackingState = {
  pauseKey: '',
  fenceKey: '',
  pauseLeftZone: false,
  last: null,
  prevSampleAt: null,
  movingSince: null,
  lastDriverAlertAt: null,
  movement: null,
  movementSent: false,
  reportAttemptAt: null,
  fenceReminded: false,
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
      last: null,
      prevSampleAt: null,
      movingSince: null,
      lastDriverAlertAt: null,
      movement: null,
      movementSent: false,
      reportAttemptAt: null,
    };
  }
  if (state.fenceKey !== fenceKey) next = { ...next, fenceKey, fenceReminded: false };
  return next;
}

export function initialState(target: TrackingTarget): TrackingState {
  return syncState(target, EMPTY_STATE);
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

const isPrecise = (sample: Sample): boolean => sample.accuracyM !== null && sample.accuracyM <= MAX_SAMPLE_ACCURACY_M;

/** km/h from the device's speed, else from the last kept sample when it is far enough back; null = unknown (also for a coarse fix). */
function speedKmh(state: TrackingState, sample: Sample): number | null {
  if (!isPrecise(sample)) return null;
  if (sample.speedMps !== null && sample.speedMps >= 0) return sample.speedMps * 3.6;
  const last = state.last;
  if (last && sample.at - last.at >= DERIVE_MIN_GAP_MS) {
    return (distanceMeters(last.coords, sample.coords) / ((sample.at - last.at) / 1000)) * 3.6;
  }
  return null;
}

export function evaluateSample(target: TrackingTarget, state: TrackingState, sample: Sample): { state: TrackingState; actions: Action[] } {
  const base = syncState(target, state);
  if (!target.pause) return { state: base, actions: [] };

  const { pause_speed_kmh, pause_sustain_min, driver_repeat_min } = target.tracking;
  const kmh = speedKmh(base, sample);
  const moving = kmh !== null && kmh > pause_speed_kmh;
  // The anchor for a derived speed moves only once it is old enough, so samples a few seconds apart still reach the 10 s gap,
  // and only to a precise fix.
  const last = isPrecise(sample) && (base.last === null || sample.at - base.last.at >= DERIVE_MIN_GAP_MS) ? sample : base.last;

  const next: TrackingState = { ...base, last, prevSampleAt: sample.at };
  const actions: Action[] = [];

  if (!moving) {
    next.movingSince = null;
  } else {
    // A gap since the previous sample restarts the sustain; after a stop movingSince is null, lastDriverAlertAt is kept,
    // so the next sustained movement alerts loud once driver_repeat_min has passed since the last alert (and waits until then).
    const gap = base.prevSampleAt !== null && sample.at - base.prevSampleAt > MAX_SAMPLE_GAP_MS;
    next.movingSince = gap ? sample.at : (base.movingSince ?? sample.at);
    if (sample.at - next.movingSince >= pause_sustain_min * MIN_MS) {
      if (base.lastDriverAlertAt === null) {
        actions.push({ type: 'alert_driver', loud: false });
        next.lastDriverAlertAt = sample.at;
        next.movement = { detectedAt: next.movingSince, coords: sample.coords, speedKmh: Math.round(kmh) };
      } else if (sample.at - base.lastDriverAlertAt >= driver_repeat_min * MIN_MS) {
        actions.push({ type: 'alert_driver', loud: true });
        next.lastDriverAlertAt = sample.at;
      }
    }
  }

  if (next.movement && !next.movementSent) actions.push({ type: 'report_movement' });
  return { state: next, actions };
}
