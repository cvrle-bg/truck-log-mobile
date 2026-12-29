import type { Cabin, Coords, Tracking } from '../../../api/types';
import {
  MAX_FIXES,
  MAX_PLAUSIBLE_KMH,
  ZONE_M,
  PRECISE_FIX_M,
  STANDING_STATUSES,
  distanceMeters,
  evaluateSample,
  initialState,
  neededMeters,
  needsLocationUpdates,
  onZoneExit,
  syncState,
  regionsFor,
  targetAfterCabin,
  watchKeyOf,
  watchOf,
  type Action,
  type Sample,
  type TrackingState,
  type TrackingTarget,
} from '../rules';

/** 30 km/h over 3 min: 1500 m. */
const TRACKING: Tracking = { pause_speed_kmh: 30, pause_sustain_min: 3, driver_repeat_min: 5, owner_after_min: 10, static_fence_m: 500 };
/** The owner's value from 12.12.: 15 km/h over 3 min, 750 m. */
const TRACKING_15: Tracking = { ...TRACKING, pause_speed_kmh: 15 };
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

/** `meters` north of Belgrade. */
const north = (meters: number): Coords => ({ lat: BELGRADE.lat + meters / 111_195, lng: BELGRADE.lng });

/** A fix at `min` minutes, `meters` north of Belgrade; the device's own speed is never used. */
function at(min: number, meters = 0, accuracyM: number | null = PRECISE_M, speedKmh: number | null = null): Sample {
  return { at: min * MIN, coords: north(meters), speedMps: speedKmh === null ? null : speedKmh / 3.6, accuracyM };
}

/** One fix every `stepS` seconds from `fromMin` to `toMin`, the truck going north at `kmh` from `startM`. */
function driving(kmh: number, fromMin: number, toMin: number, { stepS = 30, startM = 0, accuracyM = PRECISE_M as number | null } = {}): Sample[] {
  const samples: Sample[] = [];
  for (let s = 0; fromMin * 60 + s <= toMin * 60; s += stepS) {
    samples.push(at(fromMin + s / 60, startM + (kmh / 3.6) * s, accuracyM));
  }
  return samples;
}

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

const firstAlert = (all: Action[][]): number => all.findIndex((actions) => actions.some((a) => a.type === 'alert_driver'));

describe('constants', () => {
  it('has the standing statuses, the zone radius and the precision a fix needs', () => {
    expect(STANDING_STATUSES).toEqual(['awaiting_loading', 'loading', 'at_border', 'awaiting_unloading', 'unloading']);
    expect(ZONE_M).toBe(300);
    expect(PRECISE_FIX_M).toBe(100);
  });

  it('driving needs pause_speed_kmh on average over pause_sustain_min', () => {
    expect(neededMeters(TRACKING)).toBe(1500);
    expect(neededMeters(TRACKING_15)).toBe(750);
  });
});

describe('distanceMeters', () => {
  it('Belgrade to Novi Sad is about 70 km (72 km as the crow flies between the city centers)', () => {
    expect(Math.abs(distanceMeters(BELGRADE, NOVI_SAD) - 72_000)).toBeLessThan(1_000);
  });
});

/** A standing status marked at `center`, watched with no pause. */
const statusOnly = (center: Coords = BELGRADE, statusUlid = 'S1') => target({ pause: null, fence: { statusUlid, center } });

describe('what is watched: the pause, else the standing status (owner 18.12.: never mixed)', () => {
  it('the pause when one is watched, also while a standing status is current', () => {
    expect(watchOf(target({ fence: { statusUlid: 'S1', center: NOVI_SAD } }))).toEqual({ kind: 'pause', ulid: 'P1', center: BELGRADE });
  });

  it('the standing status when no pause is', () => {
    expect(watchOf(statusOnly(NOVI_SAD))).toEqual({ kind: 'status', ulid: 'S1', center: NOVI_SAD });
  });

  it('nothing without either', () => {
    expect(watchOf(target({ pause: null }))).toBeNull();
  });

  it('a pause keeps the key older versions stored; a status key is marked, so the same ulid never matches a pause', () => {
    expect(watchKeyOf(target())).toBe('T1|P1');
    expect(watchKeyOf(statusOnly(BELGRADE, 'P1'))).toBe('T1|status:P1');
    expect(watchKeyOf(target({ pause: null }))).toBe('T1|');
  });
});

describe('initialState and the target key', () => {
  it('starts empty, keyed by what is watched', () => {
    const s = initialState(target({ fence: { statusUlid: 'S1', center: BELGRADE } }));
    expect(s).toEqual({
      watchKey: 'T1|P1',
      leftZone: false,
      fixes: [],
      lastDriverAlertAt: null,
      movement: null,
      movementSent: false,
      serverCheckAt: null,
    });
  });

  it('a new pause ulid resets the state', () => {
    const t1 = target();
    const moved = run(t1, initialState(t1), driving(50, 0, 1)).state;
    expect(moved.fixes.length).toBeGreaterThan(0);
    const t2 = target({ pause: { ulid: 'P2', startedAt: '2026-12-05T11:00:00Z', center: BELGRADE } });
    const r = evaluateSample(t2, moved, at(1.5, 1300));
    expect(r.state.watchKey).toBe('T1|P2');
    expect(r.state.fixes).toHaveLength(1);
    expect(r.actions).toEqual([]);
  });
});

describe('regionsFor', () => {
  it('draws the pause zone only while a pause is watched, not the status zone too', () => {
    const t = target({ fence: { statusUlid: 'S1', center: NOVI_SAD } });
    expect(regionsFor(t)).toEqual([
      { identifier: 'pause:P1', latitude: BELGRADE.lat, longitude: BELGRADE.lng, radius: 300, notifyOnEnter: false, notifyOnExit: true },
    ]);
  });

  it(`draws a status zone of ${ZONE_M} m (no longer static_fence_m) when only the status is watched`, () => {
    expect(regionsFor(statusOnly(NOVI_SAD))).toEqual([
      { identifier: 'status:S1', latitude: NOVI_SAD.lat, longitude: NOVI_SAD.lng, radius: 300, notifyOnEnter: false, notifyOnExit: true },
    ]);
  });

  it('draws no pause zone without a center, and no status zone in its place', () => {
    const t = target({ pause: { ulid: 'P1', startedAt: '2026-12-05T10:00:00Z', center: null }, fence: { statusUlid: 'S1', center: NOVI_SAD } });
    expect(regionsFor(t)).toEqual([]);
  });
});

describe('zones', () => {
  it('a status exit starts location updates, as a pause exit does (no quiet reminder any more)', () => {
    const t = statusOnly();
    const s0 = initialState(t);
    expect(needsLocationUpdates(t, s0)).toBe(false);
    const r = onZoneExit(t, s0, 'status:S1');
    expect(r.actions).toEqual([{ type: 'start_location' }]);
    expect(r.state.leftZone).toBe(true);
    expect(needsLocationUpdates(t, r.state)).toBe(true);
  });

  it('a pause exit starts location updates', () => {
    const t = target();
    const s0 = initialState(t);
    expect(needsLocationUpdates(t, s0)).toBe(false);
    const r = onZoneExit(t, s0, 'pause:P1');
    expect(r.actions).toEqual([{ type: 'start_location' }]);
    expect(r.state.leftZone).toBe(true);
    expect(needsLocationUpdates(t, r.state)).toBe(true);
  });

  it('a stale zone of another target does nothing; neither does the status zone while a pause is watched', () => {
    const t = target({ fence: { statusUlid: 'S1', center: BELGRADE } });
    const s0 = initialState(t);
    expect(onZoneExit(t, s0, 'pause:OLD')).toEqual({ state: s0, actions: [] });
    expect(onZoneExit(t, s0, 'status:OLD')).toEqual({ state: s0, actions: [] });
    expect(onZoneExit(t, s0, 'status:S1')).toEqual({ state: s0, actions: [] });
  });

  it('a status zone never counts for a pause of the same ulid, nor the other way round', () => {
    const pause = target();
    expect(onZoneExit(pause, initialState(pause), 'status:P1').actions).toEqual([]);
    const status = statusOnly(BELGRADE, 'P1');
    expect(onZoneExit(status, initialState(status), 'pause:P1').actions).toEqual([]);
  });

  it('a pause without a center needs location updates from the start', () => {
    const t = target({ pause: { ulid: 'P1', startedAt: '2026-12-05T10:00:00Z', center: null } });
    expect(needsLocationUpdates(t, initialState(t))).toBe(true);
  });
});

describe('evaluateSample: driving is a distance within pause_sustain_min', () => {
  it('50 km/h: a loud alert and one report once 1500 m beyond both errors are proven (at 2:00, not at 1:30)', () => {
    const t = target();
    const samples = driving(50, 0, 3);
    const { all, state } = run(t, initialState(t), samples);
    expect(firstAlert(all)).toBe(4);
    expect(all[4]).toEqual([{ type: 'alert_driver', first: true, watch: 'pause' }, { type: 'report_movement' }]);
    // From the fix the move started at, at its average speed: (1667 − 20) m / 120 s = 49 km/h.
    expect(state.movement).toEqual({ detectedAt: 0, coords: samples[4].coords, speedKmh: 49 });
    expect(state.lastDriverAlertAt).toBe(2 * MIN);
  });

  it('the reported speed is never below the threshold the server checks', () => {
    const t = target();
    const { state } = run(t, initialState(t), driving(31, 0, 4));
    expect(state.movement?.speedKmh).toBeGreaterThanOrEqual(30);
  });

  it('every alert is loud, the first one too (owner 12.12.); the repeat comes driver_repeat_min after the last, then again', () => {
    const t = target();
    const { all } = run(t, initialState(t), driving(50, 0, 13, { stepS: 60 }));
    const alerts = all.map((actions, m) => actions.filter((a) => a.type === 'alert_driver').map((a) => [m, a.type === 'alert_driver' && a.first]));
    expect(alerts.flat()).toEqual([[2, true], [7, false], [12, false]]);
  });

  it('stopped after the alert and driving again before driver_repeat_min: no alert; after it: alerts again', () => {
    const t = target();
    const first = run(t, initialState(t), driving(50, 0, 2)).state; // first alert at 2:00
    const parked = run(t, first, Array.from({ length: 3 }, (_, i) => at(3 + i, 1667))).state;
    const early = run(t, parked, driving(50, 5, 6.5, { startM: 1667 }));
    expect(early.all.flat().filter((a) => a.type === 'alert_driver')).toEqual([]);
    const late = run(t, early.state, driving(50, 7, 9, { startM: 1667 + (50 / 3.6) * 90 }));
    expect(late.all.flat().filter((a) => a.type === 'alert_driver')).toEqual([{ type: 'alert_driver', first: false, watch: 'pause' }]);
  });

  it('keeps asking to report until the caller marks it sent, then stops; also once the truck stopped', () => {
    const t = target();
    const first = run(t, initialState(t), driving(50, 0, 2));
    const stopped = evaluateSample(t, first.state, at(2.5, 1667));
    expect(stopped.actions).toEqual([{ type: 'report_movement' }]);
    const sent = evaluateSample(t, { ...stopped.state, movementSent: true }, at(3, 1667));
    expect(sent.actions).toEqual([]);
  });

  it('with movementSent already true the first alert has no report', () => {
    const t = target();
    const { all } = run(t, { ...initialState(t), movementSent: true }, driving(50, 0, 2));
    expect(all[4]).toEqual([{ type: 'alert_driver', first: true, watch: 'pause' }]);
  });

  it('with nothing watched nothing is judged', () => {
    const t = target({ pause: null });
    expect(run(t, initialState(t), driving(90, 0, 10)).all.flat()).toEqual([]);
  });

  it('the device speed alone proves nothing: a precise fix saying 100 km/h on the spot never alerts', () => {
    const t = target();
    const { all } = run(t, initialState(t), Array.from({ length: 20 }, (_, i) => at(i / 2, 0, PRECISE_M, 100)));
    expect(all.flat()).toEqual([]);
  });
});

describe('evaluateSample: a standing status (TM-009, the same rule as a pause)', () => {
  it('driving 1500 m within 3 min during „Loading”: the status alert at the same moment a pause would alert, and its report (TM-012)', () => {
    const t = statusOnly();
    const { all, state } = run(t, initialState(t), driving(50, 0, 3));
    expect(firstAlert(all)).toBe(4);
    expect(all[4]).toEqual([{ type: 'alert_driver', first: true, watch: 'status' }, { type: 'report_movement' }]);
    expect(state.movement).toMatchObject({ speedKmh: expect.any(Number) });
    expect(state.movement!.speedKmh).toBeGreaterThanOrEqual(30);
  });

  it('a repeated status alert makes no new report once the first was handed over', () => {
    const t = statusOnly();
    const first = run(t, initialState(t), driving(50, 0, 3));
    const sent = { ...first.state, movementSent: true };
    const { all } = run(t, sent, driving(50, 3, 13, { stepS: 60, startM: (50 / 3.6) * 180 }));
    expect(all.flat().filter((a) => a.type === 'alert_driver').length).toBeGreaterThan(0);
    expect(all.flat().some((a) => a.type === 'report_movement')).toBe(false);
  });

  it('after a pause the same status starts fresh: a new drive makes a new report', () => {
    const status = statusOnly();
    const pause = target({ fence: status.fence });
    const before = { ...run(status, initialState(status), driving(50, 0, 3)).state, movementSent: true };
    const during = syncState(pause, before);
    const after = syncState(status, during);
    expect(after.movement).toBeNull();
    expect(after.movementSent).toBe(false);
    expect(run(status, after, driving(50, 60, 63)).all.flat()).toContainEqual({ type: 'report_movement' });
  });

  it('repeats every driver_repeat_min while it drives, like a pause', () => {
    const t = statusOnly();
    const { all } = run(t, initialState(t), driving(50, 0, 13, { stepS: 60 }));
    const alerts = all.flatMap((actions, m) => actions.filter((a) => a.type === 'alert_driver').map((a) => [m, a]));
    expect(alerts).toEqual([
      [2, { type: 'alert_driver', first: true, watch: 'status' }],
      [7, { type: 'alert_driver', first: false, watch: 'status' }],
      [12, { type: 'alert_driver', first: false, watch: 'status' }],
    ]);
  });

  it('a queue at the border (2 min at 8 km/h, then standing, again and again) never alerts at 15 km/h', () => {
    const t = target({ pause: null, fence: { statusUlid: 'S1', center: BELGRADE }, tracking: TRACKING_15 });
    const samples: Sample[] = [];
    let meters = 0;
    for (let s = 0; s <= 60 * 60; s += 30) {
      if (s % 300 < 120 && s > 0) meters += (8 / 3.6) * 30;
      samples.push(at(s / 60, meters));
    }
    expect(run(t, initialState(t), samples).all.flat()).toEqual([]);
  });

  it('moving around a yard (a few hundred meters back and forth at 20 km/h) never alerts', () => {
    const t = target({ pause: null, fence: { statusUlid: 'S1', center: BELGRADE }, tracking: TRACKING_15 });
    const samples = Array.from({ length: 121 }, (_, i) => at(i / 4, [0, 150, 300, 150][i % 4]));
    expect(run(t, initialState(t), samples).all.flat()).toEqual([]);
  });

  it('a pause running during a standing status: only the pause alerts and reports, once per drive', () => {
    const t = target({ fence: { statusUlid: 'S1', center: BELGRADE } });
    const { all } = run(t, initialState(t), driving(50, 0, 3));
    expect(all.flat().filter((a) => a.type === 'alert_driver')).toEqual([{ type: 'alert_driver', first: true, watch: 'pause' }]);
    expect(all.flat().filter((a) => a.type === 'report_movement').length).toBeGreaterThan(0);
  });
});

describe('evaluateSample: walking, running and the city (owner 12.12., 15 km/h over 3 min)', () => {
  const t = target({ tracking: TRACKING_15 });

  it('walking at 5 km/h for an hour never alerts', () => {
    expect(run(t, initialState(t), driving(5, 0, 60)).all.flat()).toEqual([]);
  });

  it('running at 12 km/h for an hour never alerts', () => {
    expect(run(t, initialState(t), driving(12, 0, 60)).all.flat()).toEqual([]);
  });

  it('city driving: 40 km/h for a minute, then 40 s at a light, again and again: alerts within 3 min', () => {
    const samples: Sample[] = [];
    let meters = 0;
    for (let s = 0; s <= 10 * 60; s += 10) {
      if (s % 100 < 60 && s > 0) meters += (40 / 3.6) * 10;
      samples.push(at(s / 60, meters));
    }
    const { all, state } = run(t, initialState(t), samples);
    expect(samples[firstAlert(all)].at).toBeLessThanOrEqual(3 * MIN);
    expect(state.movement?.speedKmh).toBeGreaterThanOrEqual(15);
  });

  it("the owner's drive of 12.12. (300 m at the zone exit, 1050 m 65 s later, 1410 m at 135 s, 11–40 m fixes) alerts", () => {
    const samples = [at(0, 300, 20), at(65 / 60, 1050, 35), at(100 / 60, 1200, 11), at(135 / 60, 1410, 12)];
    const { all } = run(t, initialState(t), samples);
    expect(firstAlert(all)).toBeGreaterThan(0);
    expect(samples[firstAlert(all)].at).toBeLessThanOrEqual(135_000);
  });
});

describe('evaluateSample: fix accuracy', () => {
  it('a parked truck with jumpy coarse (300 m) fixes 500 m apart: nothing, and none of them is kept', () => {
    const t = target();
    const { all, state } = run(t, initialState(t), Array.from({ length: 41 }, (_, i) => at(i / 2, i % 2 === 0 ? 0 : 500, 300)));
    expect(all.flat()).toEqual([]);
    expect(state.fixes).toEqual([]);
    expect(state.movement).toBeNull();
  });

  it('precise fixes jumping 500 m back and forth go nowhere: no alert', () => {
    const t = target();
    const { all } = run(t, initialState(t), Array.from({ length: 41 }, (_, i) => at(i / 2, i % 2 === 0 ? 0 : 500, 20)));
    expect(all.flat()).toEqual([]);
  });

  it('a parked phone with precise fixes wandering ±40 m for an hour: no alert', () => {
    const t = target({ tracking: TRACKING_15 });
    const { all } = run(t, initialState(t), Array.from({ length: 121 }, (_, i) => at(i / 2, ((i * 37) % 80) - 40, 15)));
    expect(all.flat()).toEqual([]);
  });

  it('only coarse fixes (worse than 100 m, or none given) never alert, even at 80 km/h', () => {
    const t = target();
    expect(run(t, initialState(t), driving(80, 0, 10, { accuracyM: 150 })).all.flat()).toEqual([]);
    expect(run(t, initialState(t), driving(80, 0, 10, { accuracyM: null })).all.flat()).toEqual([]);
  });

  it('exactly 100 m still counts', () => {
    const t = target();
    const { all } = run(t, initialState(t), driving(80, 0, 3, { accuracyM: PRECISE_FIX_M }));
    expect(firstAlert(all)).toBeGreaterThan(0);
  });

  it('coarse fixes between precise ones neither help nor hurt', () => {
    const t = target();
    const samples = driving(50, 0, 3).map((s, i) => (i % 2 === 1 ? { ...s, accuracyM: 800 } : s));
    const { all } = run(t, initialState(t), samples);
    expect(firstAlert(all)).toBe(4);
  });

  it(`a move faster than ${MAX_PLAUSIBLE_KMH} km/h is an outlier: it proves nothing`, () => {
    expect(MAX_PLAUSIBLE_KMH).toBe(160);
    const t = target();
    // (1600 − 20) m in 30 s = 190 km/h.
    expect(run(t, initialState(t), [at(0, 0), at(0.5, 1600)]).all.flat()).toEqual([]);
  });

  it('a move older than pause_sustain_min does not count: 1500 m over 4 min is not driving at 30 km/h', () => {
    const t = target();
    expect(run(t, initialState(t), driving(23, 0, 10)).all.flat()).toEqual([]);
  });

  it(`keeps at most ${MAX_FIXES} recent fixes, none older than pause_sustain_min, about evenly spread`, () => {
    const t = target({ tracking: { ...TRACKING, pause_sustain_min: 5 } });
    const samples = Array.from({ length: 300 }, (_, i): Sample => ({ at: i * 2_000, coords: BELGRADE, speedMps: null, accuracyM: 10 }));
    const { state } = run(t, initialState(t), samples);
    expect(state.fixes.length).toBeLessThanOrEqual(MAX_FIXES);
    expect(state.fixes.length).toBeGreaterThanOrEqual(MAX_FIXES - 1);
    const last = samples[samples.length - 1].at;
    expect(state.fixes.every((fix) => last - fix.at <= 5 * MIN)).toBe(true);
    expect(last - state.fixes[0].at).toBeGreaterThanOrEqual(4 * MIN);
  });

  it('a coarse fix saved by an older app version is dropped', () => {
    const t = target();
    const old = { ...initialState(t), fixes: [{ at: 0, lat: BELGRADE.lat, lng: BELGRADE.lng, accuracyM: 900 }] };
    expect(evaluateSample(t, old, at(1, 0)).state.fixes.map((f) => f.accuracyM)).toEqual([PRECISE_M]);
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

  it('not far enough, then the first alert, then waiting for the repeat, then the repeat', () => {
    const reasons = notes(target(), driving(50, 0, 7, { stepS: 60 })).map((n) => n.reason);
    expect(reasons).toEqual([
      'not_far_enough', 'not_far_enough', 'alert_first', 'alerted_repeat_not_due',
      'alerted_repeat_not_due', 'alerted_repeat_not_due', 'alerted_repeat_not_due', 'alert_repeat',
    ]);
  });

  it('carries the longest move: how far, over how long, at what average speed', () => {
    const [first, second] = notes(target(), [at(0, 0), at(1, 1000)]);
    expect(first).toEqual({ accuracyM: PRECISE_M, movedM: null, overS: null, kmh: null, reason: 'not_far_enough' });
    // (1000 − 20) m in 60 s = 59 km/h.
    expect(second).toEqual({ accuracyM: PRECISE_M, movedM: 980, overS: 60, kmh: 59, reason: 'not_far_enough' });
  });

  it('a coarse fix is too coarse; nothing watched: not judged; a status is judged as a pause is', () => {
    expect(notes(target(), [at(0, 0, 800)])[0]).toMatchObject({ reason: 'too_coarse', accuracyM: 800, movedM: null });
    expect(notes(target(), [at(0, 0, null)])[0]).toMatchObject({ reason: 'too_coarse', accuracyM: null });
    expect(notes(target({ pause: null }), [at(0, 0)])[0]).toMatchObject({ reason: 'nothing_watched' });
    expect(notes(statusOnly(), [at(0, 0)])[0]).toMatchObject({ reason: 'not_far_enough' });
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

  it('another pause runs now (towed, say) while the status stands: the status is not watched either', () => {
    expect(targetAfterCabin(withFence(), cabin({ ulid: 'T1', open_pause: { ulid: 'P2' }, current_status_ulid: 'S1' }))).toBeNull();
  });

  it('the status moved on: only the pause stays', () => {
    expect(targetAfterCabin(withFence(), cabin({ ulid: 'T1', open_pause: { ulid: 'P1' }, current_status_ulid: 'S2' }))).toEqual({ ...withFence(), fence: null });
  });

  it('the trip was completed (no active trip) or another trip is active: nothing', () => {
    expect(targetAfterCabin(withFence(), cabin(null))).toBeNull();
    expect(targetAfterCabin(withFence(), cabin({ ulid: 'T2', open_pause: { ulid: 'P1' }, current_status_ulid: 'S1' }))).toBeNull();
  });
});

describe('syncState: nothing carries over between a pause and a status', () => {
  const fenceA = { statusUlid: 'S1', center: BELGRADE };
  const fenceB = { statusUlid: 'S2', center: BELGRADE };
  const FRESH = { leftZone: false, fixes: [], lastDriverAlertAt: null, movement: null, movementSent: false, serverCheckAt: null };

  it('a status change during a pause keeps the pause state', () => {
    const t1 = target({ fence: fenceA });
    const s1 = { ...run(t1, initialState(t1), driving(50, 0, 2)).state, leftZone: true, movementSent: true };
    const s2 = syncState(target({ fence: fenceB }), s1);
    expect(s2).toBe(s1);
  });

  it('a new pause starts fresh', () => {
    const t1 = target({ fence: fenceA });
    const s1 = { ...run(t1, initialState(t1), driving(50, 0, 2)).state, leftZone: true, movementSent: true };
    const t2 = target({ fence: fenceA, pause: { ulid: 'P2', startedAt: '2026-12-05T11:00:00Z', center: BELGRADE } });
    expect(syncState(t2, s1)).toEqual({ watchKey: 'T1|P2', ...FRESH });
  });

  it('the pause ends while the status stands: the status watch starts fresh (the pause alert does not hold back its first alert)', () => {
    const t1 = target({ fence: fenceA });
    const alerted = { ...run(t1, initialState(t1), driving(50, 0, 2)).state, leftZone: true, movementSent: true, serverCheckAt: 1 };
    expect(syncState(statusOnly(), alerted)).toEqual({ watchKey: 'T1|status:S1', ...FRESH });
  });

  it('a pause starts during a standing status that alerted: the pause starts fresh, its first alert and report come', () => {
    const t1 = statusOnly();
    const alerted = run(t1, initialState(t1), driving(50, 0, 2)).state;
    expect(alerted.lastDriverAlertAt).not.toBeNull();
    const t2 = target({ fence: fenceA });
    const { all } = run(t2, alerted, driving(50, 10, 13));
    expect(all.flat()).toEqual(expect.arrayContaining([{ type: 'alert_driver', first: true, watch: 'pause' }, { type: 'report_movement' }]));
  });

  it('reads a state an older version stored: a pause keeps its fixes, alert and report; the old reminder is dropped', () => {
    const t = target();
    const fix = { at: 0, lat: BELGRADE.lat, lng: BELGRADE.lng, accuracyM: 10 };
    const old = {
      pauseKey: 'T1|P1', fenceKey: 'T1|', pauseLeftZone: true, fixes: [fix], lastDriverAlertAt: 5, movement: null,
      movementSent: true, fenceReminded: true, serverCheckAt: 7,
    } as unknown as TrackingState;
    expect(syncState(t, old)).toEqual({ watchKey: 'T1|P1', leftZone: true, fixes: [fix], lastDriverAlertAt: 5, movement: null, movementSent: true, serverCheckAt: 7 });
  });

  it('an older version’s state for a status (it never measured one) starts fresh', () => {
    const old = { pauseKey: 'T1|', fenceKey: 'T1|S1', pauseLeftZone: false, fixes: [], lastDriverAlertAt: null, movement: null, movementSent: false, fenceReminded: true, serverCheckAt: null } as unknown as TrackingState;
    expect(syncState(statusOnly(), old)).toEqual({ watchKey: 'T1|status:S1', ...FRESH });
  });
});
