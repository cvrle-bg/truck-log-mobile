import type { Coords, Tracking } from '../../../api/types';
import {
  PAUSE_ZONE_M,
  STANDING_STATUSES,
  distanceMeters,
  evaluateSample,
  initialState,
  needsLocationUpdates,
  onZoneExit,
  regionsFor,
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

/** A sample reporting `kmh` by the device's own speed. */
function at(min: number, kmh: number | null, coords: Coords = BELGRADE): Sample {
  return { at: min * MIN, coords, speedMps: kmh === null ? null : kmh / 3.6 };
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
      targetKey: 'T1|P1|S1',
      pauseLeftZone: false,
      last: null,
      movingSince: null,
      lastDriverAlertAt: null,
      movement: null,
      movementSent: false,
      fenceReminded: false,
    });
  });

  it('a new pause ulid resets the state', () => {
    const t1 = target();
    const moved = run(t1, initialState(t1), [at(0, 50), at(1, 50)]).state;
    expect(moved.movingSince).toBe(0);
    const t2 = target({ pause: { ulid: 'P2', startedAt: '2026-12-05T11:00:00Z', center: BELGRADE } });
    const r = evaluateSample(t2, moved, at(2, 10));
    expect(r.state.targetKey).toBe('T1|P2|undefined');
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
    const { state } = run(t, initialState(t), [at(0, 50.4), at(3, 50.4)]);
    expect(state.movement?.speedKmh).toBe(50);
  });

  it('with no speed from the GPS derives it from two samples 60 s apart', () => {
    const t = target();
    // 1 km north in 60 s = 60 km/h
    const north: Coords = { lat: BELGRADE.lat + 1000 / 111_195, lng: BELGRADE.lng };
    const s0 = evaluateSample(t, initialState(t), { at: 0, coords: BELGRADE, speedMps: null }).state;
    const s1 = evaluateSample(t, s0, { at: 60_000, coords: north, speedMps: -1 }).state;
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
    const s0 = evaluateSample(t, initialState(t), { at: 0, coords: BELGRADE, speedMps: null }).state;
    const s1 = evaluateSample(t, s0, { at: 5_000, coords: far, speedMps: null }).state;
    expect(s1.movingSince).toBeNull();
  });

  it('keeps asking to report until the caller marks it sent, then stops', () => {
    const t = target();
    const first = run(t, initialState(t), [at(0, 50), at(3, 50)]);
    const again = evaluateSample(t, first.state, at(4, 50));
    expect(again.actions).toContainEqual({ type: 'report_movement' });
    const sent = evaluateSample(t, { ...again.state, movementSent: true }, at(5, 50));
    expect(sent.actions).not.toContainEqual({ type: 'report_movement' });
    expect(sent.state.movementSent).toBe(true);
  });

  it('keeps the report pending even when the truck has stopped', () => {
    const t = target();
    const first = run(t, initialState(t), [at(0, 50), at(3, 50)]);
    const stopped = evaluateSample(t, first.state, at(4, 0));
    expect(stopped.actions).toEqual([{ type: 'report_movement' }]);
  });

  it('with movementSent already true the first alert has no report', () => {
    const t = target();
    const s = { ...initialState(t), movementSent: true };
    const { all } = run(t, s, [at(0, 50), at(3, 50)]);
    expect(all[1]).toEqual([{ type: 'alert_driver', loud: false }]);
  });

  it('without a pause target speed never alerts', () => {
    const t = target({ pause: null, fence: { statusUlid: 'S1', center: BELGRADE } });
    const { all } = run(t, initialState(t), [at(0, 90), at(5, 90), at(10, 90)]);
    expect(all.flat()).toEqual([]);
  });

  it('samples never trigger the fence', () => {
    const t = target({ fence: { statusUlid: 'S1', center: BELGRADE } });
    const far: Coords = { lat: BELGRADE.lat + 1, lng: BELGRADE.lng };
    const r = evaluateSample(t, initialState(t), { at: 0, coords: far, speedMps: 0 });
    expect(r.actions).toEqual([]);
  });
});
