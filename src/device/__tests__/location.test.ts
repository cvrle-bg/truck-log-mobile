import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import * as Location from 'expo-location';

import {
  FRESH_FIX_TIMEOUT_MS,
  ZONE_CENTRE_MAX_ACCURACY_M,
  ZONE_CENTRE_MAX_AGE_MS,
  getLastKnownCoords,
  getQuickFix,
  getQuickPosition,
  resetLocationPermissionMemory,
  zoneCentre,
} from '../location';

const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' } as never;
const undetermined = { status: 'undetermined', granted: false, canAskAgain: true, expires: 'never' } as never;
const denied = { status: 'denied', granted: false, canAskAgain: false, expires: 'never' } as never;
const fixWith = (lat: number, lng: number, accuracy: number | null, ageMs = 0) =>
  ({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp: Date.now() - ageMs }) as never;
const fix = (lat: number, lng: number, ageMs = 0) => fixWith(lat, lng, 10, ageMs);

beforeEach(() => {
  resetLocationPermissionMemory();
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(granted);
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue(granted);
});

describe('getQuickPosition', () => {
  it('returns a recent last known fix without a fresh reading, asking the system for one at most 5 min old and 1 km vague', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(fix(45.2671, 19.8335));

    expect(await getQuickPosition()).toEqual({ lat: 45.2671, lng: 19.8335 });
    expect(Location.getLastKnownPositionAsync).toHaveBeenCalledWith({ maxAge: 5 * 60_000, requiredAccuracy: 1000 });
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('never sends an old fix (this morning in Belgrade) as the status place: it takes a fresh reading', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(fix(44.8125, 20.4612, 6 * 60 * 60_000));
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(fix(48.19, 11.59));

    expect(await getQuickPosition()).toEqual({ lat: 48.19, lng: 11.59 });
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  });

  it('takes one balanced reading when there is no last known fix', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(null);
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(fix(46.1, 19.6676));

    expect(await getQuickPosition()).toEqual({ lat: 46.1, lng: 19.6676 });
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: Location.Accuracy.Balanced });
  });

  it('gives up after 10 seconds without a reading', async () => {
    jest.useFakeTimers();
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(null);
    jest.mocked(Location.getCurrentPositionAsync).mockReturnValueOnce(new Promise(() => undefined));

    const position = getQuickPosition();
    await jest.advanceTimersByTimeAsync(10_000);

    expect(await position).toBeNull();
    jest.useRealTimers();
  });

  it('asks the permission once and returns null when it is refused, and does not ask again', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(undetermined);
    jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue(denied);

    expect(await getQuickPosition()).toBeNull();
    expect(await getQuickPosition()).toBeNull();

    expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(Location.getLastKnownPositionAsync).not.toHaveBeenCalled();
  });

  it('does not ask when the system will not show the prompt again', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(denied);

    expect(await getQuickPosition()).toBeNull();
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('never throws: a failing reading is null', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockRejectedValueOnce(new Error('location services off'));

    expect(await getQuickPosition()).toBeNull();
  });
});

describe('getQuickFix', () => {
  it('the same reading with its accuracy and time', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(fixWith(45.2671, 19.8335, 35, 20_000));

    expect(await getQuickFix()).toEqual({ coords: { lat: 45.2671, lng: 19.8335 }, accuracyM: 35, at: Date.now() - 20_000 });
  });
});

describe('zoneCentre: a centre for a zone is fresh and precise', () => {
  const quick = (accuracyM: number | null, ageMs = 0) => ({ coords: { lat: 45.2671, lng: 19.8335 }, accuracyM, at: Date.now() - ageMs });

  it(`a quick fix at most ${ZONE_CENTRE_MAX_AGE_MS / 1000} s old and ${ZONE_CENTRE_MAX_ACCURACY_M} m vague is the centre; no other reading`, async () => {
    expect(await zoneCentre(quick(100, 60_000))).toEqual({ lat: 45.2671, lng: 19.8335 });
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['older than 60 s', quick(20, 61_000)],
    ['vaguer than 100 m', quick(101)],
    ['without an accuracy', quick(null)],
    ['missing', null],
  ])('a quick fix %s: one fresh high-accuracy reading, used when it is good', async (_name, fix) => {
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(fixWith(46.1, 19.6676, 15));

    expect(await zoneCentre(fix)).toEqual({ lat: 46.1, lng: 19.6676 });
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: Location.Accuracy.High });
  });

  it('the fresh reading is vague too: no centre', async () => {
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(fixWith(46.1, 19.6676, 400));

    expect(await zoneCentre(quick(800))).toBeNull();
  });

  it('never prompts: without the permission no reading and no centre', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(undetermined);

    expect(await zoneCentre(quick(800))).toBeNull();
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it(`gives up the fresh reading after ${FRESH_FIX_TIMEOUT_MS / 1000} s`, async () => {
    jest.useFakeTimers();
    jest.mocked(Location.getCurrentPositionAsync).mockReturnValueOnce(new Promise(() => undefined));

    const centre = zoneCentre(quick(800));
    await jest.advanceTimersByTimeAsync(FRESH_FIX_TIMEOUT_MS);

    expect(await centre).toBeNull();
    jest.useRealTimers();
  });

  it('never throws: a failing reading is no centre', async () => {
    jest.mocked(Location.getCurrentPositionAsync).mockRejectedValueOnce(new Error('location off'));

    expect(await zoneCentre(quick(800))).toBeNull();
  });
});

describe('getLastKnownCoords', () => {
  it('returns the last fix when permission is already granted', async () => {
    expect(await getLastKnownCoords()).toEqual({ lat: 44.8125, lng: 20.4012 });
  });

  it('never prompts: denied or undetermined permission is null', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(undetermined);

    expect(await getLastKnownCoords()).toBeNull();
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('is null when the read fails', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockRejectedValueOnce(new Error('off'));

    expect(await getLastKnownCoords()).toBeNull();
  });
});

let events: LogEvent[] = [];
let removeSink: () => void;
beforeEach(() => {
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});
afterEach(() => removeSink());

describe('location logging', () => {
  it('getQuickPosition logs and still returns null when the reading throws', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockRejectedValueOnce(new Error('location off'));

    expect(await getQuickPosition()).toBeNull();
    expect(events).toMatchObject([{ severity: 'error', source: 'os', area: 'location.position', error: { type: 'Error', message: 'location off' } }]);
  });

  it('getLastKnownCoords logs and still returns null when the read throws', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockRejectedValueOnce(new Error('nope'));

    expect(await getLastKnownCoords()).toBeNull();
    expect(events).toMatchObject([{ severity: 'error', source: 'os', area: 'location.last_known' }]);
  });

  it('logs warn without a cause when the permission is refused', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce(denied);

    expect(await getQuickPosition()).toBeNull();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: 'warn', source: 'os', area: 'location.permission' });
    expect(events[0].error).toBeUndefined();
  });

  it('logs warn when the system is asked and the driver refuses', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce(undetermined);
    jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce(denied);

    expect(await getQuickPosition()).toBeNull();
    expect(events).toMatchObject([{ severity: 'warn', area: 'location.permission' }]);
  });
});
