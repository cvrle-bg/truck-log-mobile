import type { Cabin, Coords, Tracking } from '../../../api/types';
import {
  DEVICE_SPEED_MAX_ACCURACY_M,
  MAX_PLAUSIBLE_KMH,
  MAX_REPORT_SPEED_KMH,
  MAX_SAMPLE_GAP_MS,
  PAUSE_ZONE_M,
  STANDING_STATUSES,
  distanceMeters,
  evaluateSample,
  initialState,
  needsLocationUpdates,
  onZoneExit,
  syncState,
  regionsFor,
  targetAfterCabin,
  type Action,
  type Sample,
  type TrackingState,
  type TrackingTarget,
} from '../rules';

const TRACKING: Tracking = { pause_speed_kmh: 30, pause_sustain_min: 3, driver_repeat_min: 5, owner_after_min: 10, static_fence_m: 500 };
const MIN = 60_000;
const BELGRADE: Coords = { lat: 44.7866, lng: 20.4489 };
const NOVI_SAD: Coords = { lat: 45.2671, lng: 19.8335 };

function target(over: Partial<TrackingTarget> = {}): TrackingTarget {
  return {
    tripUlid: 'T1',
    pause: { ulid: 'P1', startedAt: '2026-12-05T10:00:00Z', center: BELGRADE },
    fence: null,
    tracking: TRACKING,
    ...over,
  };
}

/** A precise fix (10 m) by default. */
const PRECISE_M = 10;

/** A sample reporting `kmh` by the device's own speed. */
function at(min: number, kmh: number | null, coords: Coords = BELGRADE, accuracyM: number | null = PRECISE_M): Sample {
  return { at: min * MIN, coords, speedMps: kmh === null ? null : kmh / 3.6, accuracyM };
}

/** `meters` north of Belgrade. */
const north = (meters: number): Coords => ({ lat: BELGRADE.lat + meters / 111_195, lng: BELGRADE.lng });

function run(t: TrackingTarget, state: TrackingState, samples: Sample[]) {
  const all: Action[][] = [];
  let s = state;
  for (const sample of samples) {
    const r = evaluateSample(t, s, sample);
    s = r.state;
    all.push(r.actions);
  }
  return { state: s, all };
}

describe('constants', () => {
  it('has the standing statuses and the pause zone radius', () => {
    expect(STANDING_STATUSES).toEqual(['awaiting_loading', 'loading', 'at_border', 'awaiting_unloading', 'unloading']);
    expect(PAUSE_ZONE_M).toBe(300);
  });
});

describe('distanceMeters', () => {
  it('Belgrade to Novi Sad is about 70 km (72 km as the crow flies between the city centers)', () => {
    expect(Math.abs(distanceMeters(BELGRADE, NOVI_SAD) - 72_000)).toBeLessThan(1_000);
  });
});

describe('initialState and the target key', () => {
  it('starts empty, keyed by trip, pause and fence', () => {
    const s = initialState(target({ fence: { statusUlid: 'S1', center: BELGRADE } }));
    expect(s).toEqual({
      pauseKey: 'T1|P1',
      fenceKey: 'T1|S1',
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
    });
  });

  it('a new pause ulid resets the state', () => {
    const t1 = target();
    const moved = run(t1, initialState(t1), [at(0, 50), at(1, 50)]).state;
    expect(moved.movingSince).toBe(0);
    const t2 = target({ pause: { ulid: 'P2', startedAt: '2026-12-05T11:00:00Z', center: BELGRADE } });
    const r = evaluateSample(t2, moved, at(2, 10));
    expect(r.state.pauseKey).toBe('T1|P2');
    expect(r.state.fenceKey).toBe('T1|');
    expect(r.state.movingSince).toBeNull();
    expect(r.actions).toEqual([]);
  });
});

describe('regionsFor', () => {
  it('draws a pause zone and a status zone', () => {
    const t = target({ fence: { statusUlid: 'S1', center: NOVI_SAD } });
    expect(regionsFor(t)).toEqual([
      { identifier: 'pause:P1', latitude: BELGRADE.lat, longitude: BELGRADE.lng, radius: 300, notifyOnEnter: false, notifyOnExit: true },
      { identifier: 'status:S1', latitude: NOVI_SAD.lat, longitude: NOVI_SAD.lng, radius: 500, notifyOnEnter: false, notifyOnExit: true },
    ]);
  });

  it('draws no pause zone without a center', () => {
    const t = target({ pause: { ulid: 'P1', startedAt: '2026-12-05T10:00:00Z', center: null } });
    expect(regionsFor(t)).toEqual([]);
  });
});

describe('zones', () => {
  it('a status exit gives one reminder, the second gives nothing', () => {
    const t = target({ pause: null, fence: { statusUlid: 'S1', center: BELGRADE } });
    const first = onZoneExit(t, initialState(t), 'status:S1');
    expect(first.actions).toEqual([{ type: 'fence_reminder' }]);
    expect(first.state.fenceReminded).toBe(true);
    expect(onZoneExit(t, first.state, 'status:S1').actions).toEqual([]);
  });

  it('a pause exit starts location updates', () => {
    const t = target();
    const s0 = initialState(t);
    expect(needsLocationUpdates(t, s0)).toBe(false);
    const r = onZoneExit(t, s0, 'pause:P1');
    expect(r.actions).toEqual([{ type: 'start_location' }]);
    expect(r.state.pauseLeftZone).toBe(true);
    expect(needsLocationUpdates(t, r.state)).toBe(true);
  });

  it('a stale zone of another target does nothing', () => {
    const t = target({ fence: { statusUlid: 'S1', center: BELGRADE } });
    const s0 = initialState(t);
    expect(onZoneExit(t, s0, 'pause:OLD')).toEqual({ state: s0, actions: [] });
    expect(onZoneExit(t, s0, 'status:OLD')).toEqual({ state: s0, actions: [] });
  });

  it('a pause without a center needs location updates from the start', () => {
    const t = target({ pause: { ulid: 'P1', startedAt: '2026-12-05T10:00:00Z', center: null } });
    expect(needsLocationUpdates(t, initialState(t))).toBe(true);
  });

  it('a fence-only target does not need location updates', () => {
    const t = target({ pause: null, fence: { statusUlid: 'S1', center: BELGRADE } });
    expect(needsLocationUpdates(t, initialState(t))).toBe(false);
  });
});

describe('evaluateSample: movement during a pause', () => {
  it('2 min at 50 km/h does nothing', () => {
    const t = target();
    const { all } = run(t, initialState(t), [at(0, 50), at(1, 50), at(2, 50)]);
    expect(all.flat()).toEqual([]);
  });

  it('3 min alerts quietly and reports once', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), [at(0, 50), at(1, 50), at(2, 50), at(3, 50)]);
    expect(all[3]).toEqual([{ type: 'alert_driver', loud: false }, { type: 'report_movement' }]);
    expect(state.lastDriverAlertAt).toBe(3 * MIN);
    expect(state.movement).toEqual({ detectedAt: 0, coords: BELGRADE, speedKmh: 50 });
  });

  it('8 min gives the loud repeat, 5 min after the first', () => {
    const t = target();
    const samples = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((m) => at(m, 50));
    const { all } = run(t, initialState(t), samples);
    expect(all[7].some((a) => a.type === 'alert_driver')).toBe(false);
    expect(all[8].filter((a) => a.type === 'alert_driver')).toEqual([{ type: 'alert_driver', loud: true }]);
  });

  it('a stop at 2 min resets the sustain', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), [at(0, 50), at(1, 50), at(2, 0), at(3, 50), at(4, 50), at(5, 50)]);
    expect(all.flat()).toEqual([]);
    expect(state.movingSince).toBe(3 * MIN);
  });

  it('rounds the reported speed', () => {
    const t = target();
    const { state } = run(t, initialState(t), [at(0, 50.4), at(1, 50.4), at(2, 50.4), at(3, 50.4)]);
    expect(state.movement?.speedKmh).toBe(50);
  });

  it('with no speed from the GPS derives it from two samples 60 s apart', () => {
    const t = target();
    // 1 km north in 60 s = 60 km/h
    const s0 = evaluateSample(t, initialState(t), { at: 0, coords: BELGRADE, speedMps: null, accuracyM: PRECISE_M }).state;
    const s1 = evaluateSample(t, s0, { at: 60_000, coords: north(1000), speedMps: -1, accuracyM: PRECISE_M }).state;
    expect(s1.movingSince).toBe(60_000);
  });

  it('one fast sample then a stop never alerts', () => {
    const t = target();
    const { all } = run(t, initialState(t), [at(0, 200), at(1, 0), at(5, 0)]);
    expect(all.flat()).toEqual([]);
  });

  it('samples 5 s apart with no GPS speed give an unknown speed (not moving)', () => {
    const t = target();
    const far: Coords = { lat: BELGRADE.lat + 0.01, lng: BELGRADE.lng };
    const s0 = evaluateSample(t, initialState(t), { at: 0, coords: BELGRADE, speedMps: null, accuracyM: PRECISE_M }).state;
    const s1 = evaluateSample(t, s0, { at: 5_000, coords: far, speedMps: null, accuracyM: PRECISE_M }).state;
    expect(s1.movingSince).toBeNull();
  });

  it('keeps asking to report until the caller marks it sent, then stops', () => {
    const t = target();
    const first = run(t, initialState(t), [at(0, 50), at(1, 50), at(2, 50), at(3, 50)]);
    const again = evaluateSample(t, first.state, at(4, 50));
    expect(again.actions).toContainEqual({ type: 'report_movement' });
    const sent = evaluateSample(t, { ...again.state, movementSent: true }, at(5, 50));
    expect(sent.actions).not.toContainEqual({ type: 'report_movement' });
    expect(sent.state.movementSent).toBe(true);
  });

  it('keeps the report pending even when the truck has stopped', () => {
    const t = target();
    const first = run(t, initialState(t), [at(0, 50), at(1, 50), at(2, 50), at(3, 50)]);
    const stopped = evaluateSample(t, first.state, at(4, 0));
    expect(stopped.actions).toEqual([{ type: 'report_movement' }]);
  });

  it('with movementSent already true the first alert has no report', () => {
    const t = target();
    const s = { ...initialState(t), movementSent: true };
    const { all } = run(t, s, [at(0, 50), at(1, 50), at(2, 50), at(3, 50)]);
    expect(all[3]).toEqual([{ type: 'alert_driver', loud: false }]);
  });

  it('without a pause target speed never alerts', () => {
    const t = target({ pause: null, fence: { statusUlid: 'S1', center: BELGRADE } });
    const { all } = run(t, initialState(t), [at(0, 90), at(5, 90), at(10, 90)]);
    expect(all.flat()).toEqual([]);
  });

  it('samples never trigger the fence', () => {
    const t = target({ fence: { statusUlid: 'S1', center: BELGRADE } });
    const far: Coords = { lat: BELGRADE.lat + 1, lng: BELGRADE.lng };
    const r = evaluateSample(t, initialState(t), { at: 0, coords: far, speedMps: 0, accuracyM: PRECISE_M });
    expect(r.actions).toEqual([]);
  });
});

describe('evaluateSample: fix accuracy', () => {
  /** One fix every 30 s for `minutes`, alternating between Belgrade and 500 m north, with no device speed. */
  function jumpy(minutes: number, accuracyM: number | null): Sample[] {
    return Array.from({ length: minutes * 2 + 1 }, (_, i) => at(i / 2, null, i % 2 === 0 ? BELGRADE : north(500), accuracyM));
  }

  it('the device speed counts only for a fix of 100 m or better', () => {
    expect(DEVICE_SPEED_MAX_ACCURACY_M).toBe(100);
  });

  it('a parked truck with jumpy 300 m fixes far apart never alerts and never reports', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), jumpy(10, 300));
    expect(all.flat()).toEqual([]);
    expect(state.movingSince).toBeNull();
    expect(state.movement).toBeNull();
  });

  it('the same jumps with precise (20 m) fixes: each pair says 60 km/h, but back and forth goes nowhere: no alert', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), jumpy(10, 20));
    expect(all.flat()).toEqual([]);
    expect(state.movement).toBeNull();
  });

  it('precise fixes (20 m) at 50 km/h for 3 min alert as before', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), [0, 1, 2, 3].map((m) => at(m, 50, BELGRADE, 20)));
    expect(all[3]).toEqual([{ type: 'alert_driver', loud: false }, { type: 'report_movement' }]);
    expect(state.movement).toEqual({ detectedAt: 0, coords: BELGRADE, speedKmh: 50 });
  });

  it('a device speed of a fix worse than 100 m is not used (the parked truck stays still)', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), [0, 1, 2, 3, 4].map((m) => at(m, 50, BELGRADE, 150)));
    expect(all.flat()).toEqual([]);
    expect(state.movingSince).toBeNull();
  });

  it('a device speed of a fix without an accuracy is not used', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), [0, 1, 2, 3, 4].map((m) => at(m, 50, BELGRADE, null)));
    expect(all.flat()).toEqual([]);
    expect(state.movingSince).toBeNull();
  });

  it('exactly 100 m still counts', () => {
    const t = target();
    const r = evaluateSample(t, initialState(t), at(0, 50, BELGRADE, DEVICE_SPEED_MAX_ACCURACY_M));
    expect(r.state.movingSince).toBe(0);
  });
});

describe('evaluateSample: error-aware speed', () => {
  /** `northM` north and `eastM` east of Belgrade. */
  const offset = (northM: number, eastM: number): Coords => ({
    lat: BELGRADE.lat + northM / 111_195,
    lng: BELGRADE.lng + eastM / (111_195 * Math.cos((BELGRADE.lat * Math.PI) / 180)),
  });
  /** Cell jitter: up to 500 m from the truck, in every direction. */
  const JITTER: Coords[] = [offset(500, 0), offset(-500, 0), offset(0, 500), offset(0, -500), offset(350, 350), offset(-350, -350), BELGRADE];

  /** A truck parked at Belgrade for 20 min, one cell fix every 30 s, jumping up to 500 m around, accuracy `accuracyM`. */
  const parked = (accuracyM: number | null): Sample[] =>
    Array.from({ length: 41 }, (_, i) => at(i / 2, null, JITTER[i % JITTER.length], accuracyM));

  /** A truck driving north at `kmh` for `minutes`, one fix every 30 s without a device speed, accuracies in turn. */
  const driving = (kmh: number, minutes: number, accuracies: (number | null)[]): Sample[] =>
    Array.from({ length: minutes * 2 + 1 }, (_, i) => at(i / 2, null, north((kmh / 3.6) * 30 * i), accuracies[i % accuracies.length]));

  it('a parked phone with ±500 m cell jitter every 30 s for 20 min: no alert', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), parked(500));
    expect(all.flat()).toEqual([]);
    expect(state.movingSince).toBeNull();
    expect(state.movement).toBeNull();
  });

  it('a parked phone with ±500 m jitter and no accuracy at all (counted as 1000 m): no alert', () => {
    const t = target();
    expect(run(t, initialState(t), parked(null)).all.flat()).toEqual([]);
  });

  it('coarse fixes (300–800 m) of a truck at 80 km/h: the alert comes within 6 min', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), driving(80, 6, [300, 500, 800, 400, 600, 700]));
    const alertAt = all.findIndex((actions) => actions.some((a) => a.type === 'alert_driver'));
    expect(alertAt).toBeGreaterThan(0);
    expect(all[alertAt]).toEqual([{ type: 'alert_driver', loud: false }, { type: 'report_movement' }]);
    // Reported: when the count started, and a speed the fixes prove (above the threshold, at most the real 80 km/h).
    expect(state.movement?.detectedAt).toBe(alertAt * 30_000 - 3 * MIN);
    expect(state.movement?.speedKmh).toBeGreaterThan(30);
    expect(state.movement?.speedKmh).toBeLessThanOrEqual(80);
  });

  it('fixes without an accuracy (counted as 1000 m) of a truck at 80 km/h still alert within 6 min', () => {
    const t = target();
    const { all } = run(t, initialState(t), driving(80, 6, [null]));
    expect(all.flat()).toContainEqual({ type: 'alert_driver', loud: false });
  });

  it('precise fixes without a device speed at 50 km/h: alert after 3 min', () => {
    const t = target();
    const { all } = run(t, initialState(t), driving(50, 4, [10]));
    // Moving from the first pair (30 s), so 3 min later at 3:30.
    expect(all.findIndex((actions) => actions.some((a) => a.type === 'alert_driver'))).toBe(7);
  });

  it('unknown samples between moving ones do not reset the count', () => {
    const t = target();
    const along = (min: number) => north((50 / 3.6) * 60 * min);
    // Device speed at 0, 1 and 3 min; between them vague fixes that prove nothing either way.
    const unknown = (min: number): Sample => ({ at: min * MIN, coords: along(min), speedMps: null, accuracyM: null });
    const { all, state } = run(t, initialState(t), [at(0, 50, along(0)), at(1, 50, along(1)), unknown(1.5), unknown(2), unknown(2.5), at(3, 50, along(3))]);
    expect(all.slice(2, 5).flat()).toEqual([]);
    expect(all[5]).toEqual([{ type: 'alert_driver', loud: false }, { type: 'report_movement' }]);
    expect(state.movement?.detectedAt).toBe(0);
  });

  it('a known stop resets the count', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), [at(0, 50), at(1, 50), at(1.5, 10), at(2, 50), at(3, 50)]);
    expect(all.flat()).toEqual([]);
    expect(state.movingSince).toBe(2 * MIN);
  });

  it('every pair proving a speed at or below the threshold is a stop', () => {
    const t = target();
    // No device speed; 30 s apart, 10 m accuracy, the same place: at most (0 + 20 m) / 30 s = 2.4 km/h.
    const { state } = run(t, initialState(t), [at(0, 50), at(1, 50), at(1.5, null), at(2, null)]);
    expect(state.movingSince).toBeNull();
  });

  it('a gap over 2 min resets the count, also when an unknown sample comes first', () => {
    const t = target();
    // 2 km from the last fix in 3 min, with 1 km of doubt: neither proven moving nor proven still.
    const unknown: Sample = { at: 5 * MIN, coords: north(2000), speedMps: null, accuracyM: null };
    const { all, state } = run(t, initialState(t), [at(0, 50), at(1, 50), at(2, 50), unknown, at(5.5, 50), at(6, 50)]);
    expect(all.flat()).toEqual([]);
    expect(state.movingSince).toBe(5.5 * MIN);
  });

  it('the reported speed is clamped to 1000 km/h (the server refuses more)', () => {
    const t = target();
    const { state } = run(t, initialState(t), [0, 1, 2, 3].map((m) => at(m, 1500)));
    expect(MAX_REPORT_SPEED_KMH).toBe(1000);
    expect(state.movement?.speedKmh).toBe(1000);
  });

  /** A parked phone at Belgrade, one 500 m cell fix every 30 s for `minutes`, with the fixes at `outliers` (minutes) `meters` north. */
  const parkedWithOutliers = (minutes: number, outliers: Record<number, number>): Sample[] =>
    Array.from({ length: minutes * 2 + 1 }, (_, i) => at(i / 2, null, north(outliers[i / 2] ?? 0), 500));

  it('a parked phone at 500 m with two 1.4 km outliers 10 min apart: no alert, no report', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), parkedWithOutliers(20, { 2: 1400, 12: 1400 }));
    expect(all.flat()).toEqual([]);
    expect(state.movement).toBeNull();
  });

  it('ping-pong between two towers 1.6 km apart every 1–4 min for an hour: no alert', () => {
    const t = target();
    const stays = [1, 4, 2, 3, 1.5, 1, 2.5, 4, 1, 3.5];
    const samples: Sample[] = [];
    let tower = 0;
    let next = stays[0];
    for (let i = 0, k = 0; i <= 120; i += 1) {
      const min = i / 2;
      if (min >= next) {
        tower = 1 - tower;
        k += 1;
        next += stays[k % stays.length];
      }
      samples.push(at(min, null, north(tower * 1600), 500));
    }
    const { all, state } = run(t, initialState(t), samples);
    expect(all.flat()).toEqual([]);
    expect(state.movement).toBeNull();
  });

  it('an outlier at minute 0, a real drive from minute 40: detected at 40 or later, alerted only after 3 min of driving', () => {
    const t = target();
    const parked = parkedWithOutliers(40, { 0: 1400 }).slice(0, 80);
    // From minute 40: 80 km/h north, 500 m fixes every 30 s.
    const drive = Array.from({ length: 21 }, (_, i) => at(40 + i / 2, null, north((80 / 3.6) * 30 * i), 500));
    const samples = [...parked, ...drive];
    const { all, state } = run(t, initialState(t), samples);
    const alertAt = all.findIndex((actions) => actions.some((a) => a.type === 'alert_driver'));
    expect(alertAt).toBeGreaterThan(0);
    expect(state.movement!.detectedAt).toBeGreaterThanOrEqual(40 * MIN);
    expect(samples[alertAt].at - state.movement!.detectedAt).toBeGreaterThanOrEqual(3 * MIN);
    expect(samples[alertAt].at).toBeGreaterThanOrEqual(43 * MIN);
  });

  it(`a pair faster than ${MAX_PLAUSIBLE_KMH} km/h is an outlier: it proves nothing`, () => {
    expect(MAX_PLAUSIBLE_KMH).toBe(160);
    const t = target();
    // 1.4 km in 30 s with 10 m fixes: (1400 − 20) m / 30 s = 166 km/h.
    const { state } = run(t, initialState(t), [at(0, null, BELGRADE), at(0.5, null, north(1400))]);
    expect(state.movingSince).toBeNull();
  });

  it('keeps at most 10 recent fixes, none older than 3 min, about evenly spread', () => {
    const t = target();
    const samples = Array.from({ length: 200 }, (_, i): Sample => ({ at: i * 2_000, coords: BELGRADE, speedMps: null, accuracyM: 10 }));
    const { state } = run(t, initialState(t), samples);
    expect(state.fixes.length).toBeLessThanOrEqual(10);
    expect(state.fixes.length).toBeGreaterThanOrEqual(9);
    const last = samples[samples.length - 1].at;
    expect(state.fixes.every((fix) => last - fix.at <= 3 * MIN)).toBe(true);
    expect(last - state.fixes[0].at).toBeGreaterThanOrEqual(2.5 * MIN);
  });
});

describe('evaluateSample: the note for the log', () => {
  function notes(t: TrackingTarget, samples: Sample[]) {
    let s = initialState(t);
    return samples.map((sample) => {
      const r = evaluateSample(t, s, sample);
      s = r.state;
      return r.note;
    });
  }

  it('moving by the device speed: not long enough, then the quiet alert, then waiting for the loud repeat, then loud', () => {
    // One sample a minute (a longer gap than MAX_SAMPLE_GAP_MS would start a new run).
    const reasons = notes(target(), [0, 1, 2, 3, 4, 5, 6, 7, 8].map((min) => at(min, 50))).map((n) => n.reason);
    expect(reasons).toEqual([
      'moving_not_long_enough', 'moving_not_long_enough', 'moving_not_long_enough', 'alert_silent',
      'alerted_repeat_not_due', 'alerted_repeat_not_due', 'alerted_repeat_not_due', 'alerted_repeat_not_due', 'alert_loud',
    ]);
  });

  it('carries the proven speed, how long the run lasts and the net speed since it started', () => {
    const [first, , third] = notes(target(), [at(0, 50, BELGRADE), at(1, 50, north(1000)), at(3, 50, north(3000))]);
    expect(first).toMatchObject({ verdict: 'moving', kmh: 50, byDevice: true, movingForS: 0, runNetKmh: 0, accuracyM: PRECISE_M });
    expect(third).toMatchObject({ verdict: 'moving', movingForS: 180, reason: 'alert_silent' });
    expect(third.runNetKmh).toBeGreaterThan(50);
  });

  it('a precise fix at a standstill is standing; a coarse fix with no earlier one proves nothing', () => {
    expect(notes(target(), [at(0, 0)])[0]).toMatchObject({ verdict: 'standing', reason: 'standing', kmh: null, movingForS: null, runNetKmh: null });
    expect(notes(target(), [at(0, null, BELGRADE, 800)])[0]).toMatchObject({ verdict: 'unknown', reason: 'proves_nothing', accuracyM: 800 });
  });

  it('moving long enough by distance pairs, but the net distance since the run started does not prove the speed', () => {
    // Coarse fixes with no device speed bouncing 1.2 km back and forth: each pair is fast, the net distance is not.
    const far = north(1200);
    const samples = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((min, i) => at(min, null, i % 2 === 0 ? BELGRADE : far, 50));
    const last = notes(target(), samples).pop();
    expect(last).toMatchObject({ verdict: 'moving', byDevice: false, reason: 'moving_distance_unproven' });
  });

  it('only a status zone watched: samples are not judged', () => {
    expect(notes(target({ pause: null, fence: { statusUlid: 'S1', center: BELGRADE } }), [at(0, 50)])[0]).toMatchObject({ reason: 'no_pause' });
  });
});

describe('targetAfterCabin: what the server still confirms', () => {
  const withFence = () => target({ fence: { statusUlid: 'S1', center: BELGRADE } });
  /** The parts of a cabin the check reads. */
  const cabin = (active: { ulid: string; open_pause: { ulid: string } | null; current_status_ulid: string | null } | null) =>
    ({ active }) as unknown as Cabin;

  it('the same trip, pause and status: unchanged', () => {
    expect(targetAfterCabin(withFence(), cabin({ ulid: 'T1', open_pause: { ulid: 'P1' }, current_status_ulid: 'S1' }))).toEqual(withFence());
  });

  it('the pause ended: only the fence stays', () => {
    expect(targetAfterCabin(withFence(), cabin({ ulid: 'T1', open_pause: null, current_status_ulid: 'S1' }))).toEqual({ ...withFence(), pause: null });
  });

  it('another pause runs now: the old one is not watched', () => {
    expect(targetAfterCabin(target(), cabin({ ulid: 'T1', open_pause: { ulid: 'P2' }, current_status_ulid: null }))).toBeNull();
  });

  it('the status moved on: only the pause stays', () => {
    expect(targetAfterCabin(withFence(), cabin({ ulid: 'T1', open_pause: { ulid: 'P1' }, current_status_ulid: 'S2' }))).toEqual({ ...withFence(), fence: null });
  });

  it('the trip was completed (no active trip) or another trip is active: nothing', () => {
    expect(targetAfterCabin(withFence(), cabin(null))).toBeNull();
    expect(targetAfterCabin(withFence(), cabin({ ulid: 'T2', open_pause: { ulid: 'P1' }, current_status_ulid: 'S1' }))).toBeNull();
  });
});

describe('syncState: two keys', () => {
  const fenceA = { statusUlid: 'S1', center: BELGRADE };
  const fenceB = { statusUlid: 'S2', center: BELGRADE };

  it('a fence change during a pause keeps the pause state and resets fenceReminded', () => {
    const t1 = target({ fence: fenceA });
    const s1 = {
      ...run(t1, initialState(t1), [at(0, 50), at(1, 50), at(2, 50), at(3, 50)]).state,
      pauseLeftZone: true,
      movementSent: true,
      fenceReminded: true,
    };
    const t2 = target({ fence: fenceB });
    const s2 = syncState(t2, s1);
    expect(s2.fenceKey).toBe('T1|S2');
    expect(s2.fenceReminded).toBe(false);
    expect(s2.pauseLeftZone).toBe(true);
    expect(s2.movementSent).toBe(true);
    expect(s2.lastDriverAlertAt).toBe(3 * MIN);
    expect(s2.movement).not.toBeNull();
  });

  it('a new pause resets the pause fields and keeps fenceReminded for the same fence', () => {
    const t1 = target({ fence: fenceA });
    const s1 = { ...run(t1, initialState(t1), [at(0, 50), at(1, 50), at(2, 50), at(3, 50)]).state, pauseLeftZone: true, movementSent: true, fenceReminded: true };
    const t2 = target({ fence: fenceA, pause: { ulid: 'P2', startedAt: '2026-12-05T11:00:00Z', center: BELGRADE } });
    const s2 = syncState(t2, s1);
    expect(s2).toMatchObject({ pauseKey: 'T1|P2', pauseLeftZone: false, fixes: [], movingSince: null, lastDriverAlertAt: null, movement: null, movementSent: false, fenceReminded: true });
  });
});

describe('evaluateSample: gaps and restarts', () => {
  it('a gap over 2 min restarts the sustain', () => {
    expect(MAX_SAMPLE_GAP_MS).toBe(2 * MIN);
    const t = target();
    const samples = [at(0, 50), at(10, 50)];
    for (let m = 10.5; m <= 13; m += 0.5) samples.push(at(m, 50));
    const { all } = run(t, initialState(t), samples);
    expect(all.slice(0, 2).flat()).toEqual([]);
    expect(all.slice(2, -1).flat()).toEqual([]);
    expect(all[all.length - 1]).toEqual([{ type: 'alert_driver', loud: false }, { type: 'report_movement' }]);
  });

  it('a noisy fast sample then a real one 5 min later does not alert', () => {
    const t = target();
    const { all } = run(t, initialState(t), [at(0, 200), at(5, 50)]);
    expect(all.flat()).toEqual([]);
  });

  it('repeats loud at 8 and 13 min of continuous movement', () => {
    const t = target();
    const { all } = run(t, initialState(t), Array.from({ length: 14 }, (_, m) => at(m, 50)));
    const loud = all.map((a, m) => (a.some((x) => x.type === 'alert_driver' && x.loud) ? m : -1)).filter((m) => m >= 0);
    expect(loud).toEqual([8, 13]);
    expect(all[3][0]).toEqual({ type: 'alert_driver', loud: false });
  });

  it('after a stop, the next sustained movement waits for driver_repeat_min since the last alert', () => {
    const t = target();
    const first = run(t, initialState(t), [at(0, 50), at(1, 50), at(2, 50), at(3, 50)]).state; // alert at 3
    const stopped = evaluateSample(t, first, at(4, 0));
    expect(stopped.state.movingSince).toBeNull();
    expect(stopped.state.lastDriverAlertAt).toBe(3 * MIN);
    // moving again from 5; sustained at 8 and 5 min since the alert -> loud
    const { all } = run(t, stopped.state, [at(5, 50), at(6, 50), at(7, 50), at(8, 50)]);
    expect(all[2].some((a) => a.type === 'alert_driver')).toBe(false);
    expect(all[3].filter((a) => a.type === 'alert_driver')).toEqual([{ type: 'alert_driver', loud: true }]);
  });

  it('after a stop, sustained movement before driver_repeat_min has passed stays quiet', () => {
    const t = target();
    const s = { ...initialState(t), lastDriverAlertAt: 3 * MIN, movementSent: true };
    const { all } = run(t, s, [at(4, 50), at(5, 50), at(6, 50), at(7, 50)]);
    expect(all.flat()).toEqual([]);
  });
});

