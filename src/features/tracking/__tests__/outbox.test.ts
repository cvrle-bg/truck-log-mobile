import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { registerSessionClient, signOutLocally } from '@/api/session';
import type { Coords } from '@/api/types';
import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';
import { createTestQueryClient } from '@/test/renderWithProviders';

import { LOCATION_TASK, stopTracking } from '../controller';
import {
  OUTBOX_FLUSH_GAP_MS,
  OUTBOX_MAX_AGE_MS,
  OUTBOX_MAX_ITEMS,
  FLUSH_BEFORE_CHANGE_MS,
  clearOutbox,
  flushOutbox,
  flushPauseItems,
  flushStatusItems,
  outboxItems,
  sendNow,
} from '../outbox';

const HERE: Coords = { lat: 44.7866123, lng: 20.4489 };
const T0 = Date.parse('2026-12-05T10:00:00Z');
const START = { kind: 'pause_location', tripUlid: 'T1', pauseUlid: 'P1', point: 'start', coords: HERE } as const;
const END = { kind: 'pause_location', tripUlid: 'T1', pauseUlid: 'P1', point: 'end', coords: HERE } as const;
const STATUS = { kind: 'status_location', tripUlid: 'T1', statusUlid: 'S1', coords: HERE } as const;
const MOVEMENT = { kind: 'movement', tripUlid: 'T1', pauseUlid: 'P1', report: { detectedAt: '2026-12-05T09:57:00.000Z', coords: HERE, speedKmh: 50 } } as const;
const STATUS_MOVEMENT = { kind: 'status_movement', tripUlid: 'T1', statusUlid: 'S1', report: { detectedAt: '2026-12-05T09:57:00.000Z', coords: HERE, speedKmh: 50 } } as const;

let api: MockApi;
let events: LogEvent[];
let removeSink: () => void;

beforeEach(async () => {
  jest.useFakeTimers({ now: T0, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  await AsyncStorage.clear();
  api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});

afterEach(() => {
  removeSink();
  jest.useRealTimers();
});

describe('outbox: send now', () => {
  it('a send that works leaves nothing behind', async () => {
    const send = jest.spyOn(api, 'sendPauseLocation').mockResolvedValue();

    expect((await sendNow(api, START)).result).toBe('sent');

    expect(send).toHaveBeenCalledWith('T1', 'P1', 'start', HERE);
    expect(await outboxItems()).toEqual([]);
  });

  it.each(['network', 'unknown', 'server.error', 'auth.throttled'] as const)('%s: kept for later, with its original time', async (code) => {
    jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError(code));

    expect((await sendNow(api, STATUS)).result).toBe('kept');

    expect(await outboxItems()).toEqual([{ ...STATUS, createdAt: T0 }]);
  });

  it.each(['pause.none_running', 'pause.no_movement_alerts', 'validation.invalid', 'forbidden', 'not_found'] as const)(
    'a final answer (%s) removes it',
    async (code) => {
      jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError(code));

      expect(await sendNow(api, MOVEMENT)).toMatchObject({ result: 'dropped', code });

      expect(await outboxItems()).toEqual([]);
    },
  );

  it('pause.still_running is final only for an end point (sent after the end call resolved); a start point is kept', async () => {
    jest.spyOn(api, 'sendPauseLocation').mockRejectedValue(new ApiError('pause.still_running'));

    expect((await sendNow(api, END)).result).toBe('dropped');
    expect((await sendNow(api, START)).result).toBe('kept');

    expect(await outboxItems()).toEqual([{ ...START, createdAt: T0 }]);
  });

  it('auth.expired ends the session: signed out on the screens, tracking stopped, the outbox cleared', async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(['me'], { ulid: 'D1' });
    const unregister = registerSessionClient(queryClient);
    await Location.startLocationUpdatesAsync(LOCATION_TASK);
    jest.spyOn(api, 'sendPauseLocation').mockRejectedValue(new ApiError('auth.expired'));

    expect((await sendNow(api, START)).result).toBe('session_ended');

    expect(queryClient.getQueryData(['me'])).toBeNull();
    expect(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)).toBe(false);
    expect(await outboxItems()).toEqual([]);
    unregister();
    queryClient.clear();
  });

  it('one item per kind, ids and point: the first (with its original body and time) stays', async () => {
    const send = jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError('network'));

    await sendNow(api, MOVEMENT);
    jest.setSystemTime(T0 + 60_000);
    await sendNow(api, { ...MOVEMENT, report: { ...MOVEMENT.report, detectedAt: '2026-12-05T09:59:00.000Z', speedKmh: 70 } });

    expect(await outboxItems()).toEqual([{ ...MOVEMENT, createdAt: T0 }]);
    expect(send.mock.calls[1][2]).toEqual(MOVEMENT.report);
  });

  it('a status movement report goes to the status route', async () => {
    const send = jest.spyOn(api, 'reportStatusMovement').mockResolvedValue();

    expect((await sendNow(api, STATUS_MOVEMENT)).result).toBe('sent');

    expect(send).toHaveBeenCalledWith('T1', 'S1', STATUS_MOVEMENT.report);
    expect(await outboxItems()).toEqual([]);
  });

  it.each(['trip.status_not_current', 'trip.status_no_movement_alerts', 'trip.pause_running', 'trip.not_active', 'validation.invalid', 'forbidden', 'not_found'] as const)(
    'a final answer to a status movement report (%s) removes it',
    async (code) => {
      jest.spyOn(api, 'reportStatusMovement').mockRejectedValue(new ApiError(code));

      expect(await sendNow(api, STATUS_MOVEMENT)).toMatchObject({ result: 'dropped', code });

      expect(await outboxItems()).toEqual([]);
    },
  );

  it('trip.* refusals of a status report stay retried for the other kinds, as before', async () => {
    jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('trip.not_active'));

    expect((await sendNow(api, STATUS)).result).toBe('kept');
  });

  it('status movement reports of one status with another start are both kept, in order (a new drive after a pause)', async () => {
    const send = jest.spyOn(api, 'reportStatusMovement').mockRejectedValue(new ApiError('network'));
    const later = { ...STATUS_MOVEMENT, report: { ...STATUS_MOVEMENT.report, detectedAt: '2026-12-05T11:30:00.000Z' } };

    await sendNow(api, STATUS_MOVEMENT);
    jest.setSystemTime(T0 + 60_000);
    await sendNow(api, later);
    await sendNow(api, later);

    expect(await outboxItems()).toEqual([{ ...STATUS_MOVEMENT, createdAt: T0 }, { ...later, createdAt: T0 + 60_000 }]);
    send.mockResolvedValue();
    await flushOutbox(api);
    expect(send.mock.calls.slice(-2).map((call) => call[2].detectedAt)).toEqual(['2026-12-05T09:57:00.000Z', '2026-12-05T11:30:00.000Z']);
    expect(await outboxItems()).toEqual([]);
  });

  it(`keeps at most ${OUTBOX_MAX_ITEMS} items, the oldest go first`, async () => {
    jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));

    for (let i = 0; i < 22; i += 1) {
      jest.setSystemTime(T0 + i * 1000);
      await sendNow(api, { ...STATUS, statusUlid: `S${i}` });
    }

    const items = await outboxItems();
    expect(OUTBOX_MAX_ITEMS).toBe(20);
    expect(items).toHaveLength(20);
    expect(items[0]).toMatchObject({ statusUlid: 'S2' });
  });

  it('never logs a coordinate', async () => {
    jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError('validation.invalid'));
    jest.spyOn(api, 'reportStatusMovement').mockRejectedValueOnce(new ApiError('network')).mockRejectedValue(new ApiError('trip.status_not_current'));

    await sendNow(api, STATUS);
    await sendNow(api, MOVEMENT);
    await sendNow(api, STATUS_MOVEMENT);
    await flushOutbox(api);

    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain('44.78');
  });
});

describe('outbox: flush', () => {
  it('sends what was kept, with the original body, and removes it', async () => {
    const send = jest.spyOn(api, 'reportMovement').mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();
    await sendNow(api, MOVEMENT);
    jest.setSystemTime(T0 + 10 * 60_000);

    const outcomes = await flushOutbox(api);

    expect(outcomes).toMatchObject([{ result: 'sent' }]);
    expect(send).toHaveBeenLastCalledWith('T1', 'P1', MOVEMENT.report);
    expect(await outboxItems()).toEqual([]);
  });

  it('a final refusal on a flush removes it too; a failure keeps it', async () => {
    jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    jest.spyOn(api, 'sendPauseLocation').mockRejectedValueOnce(new ApiError('network')).mockRejectedValue(new ApiError('not_found'));
    await sendNow(api, STATUS);
    await sendNow(api, START);

    await flushOutbox(api);

    expect(await outboxItems()).toEqual([{ ...STATUS, createdAt: T0 }]);
  });

  it('an item older than 24 h is dropped unsent, and that is logged', async () => {
    const send = jest.spyOn(api, 'sendStatusLocation').mockRejectedValueOnce(new ApiError('network'));
    await sendNow(api, STATUS);
    jest.setSystemTime(T0 + OUTBOX_MAX_AGE_MS + 1);

    expect(await flushOutbox(api)).toEqual([]);

    expect(send).toHaveBeenCalledTimes(1);
    expect(await outboxItems()).toEqual([]);
    expect(events.filter((e) => e.area === 'tracking.outbox')).toMatchObject([{ severity: 'info' }]);
  });

  it('paced (the background task): at most once per 30 s, counting the last attempt', async () => {
    const send = jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    await sendNow(api, STATUS);

    jest.setSystemTime(T0 + OUTBOX_FLUSH_GAP_MS - 1);
    await flushOutbox(api, { paced: true });
    expect(send).toHaveBeenCalledTimes(1);

    jest.setSystemTime(T0 + OUTBOX_FLUSH_GAP_MS);
    await flushOutbox(api, { paced: true });
    expect(send).toHaveBeenCalledTimes(2);

    // Not paced (the app came to the front): at once.
    await flushOutbox(api);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('an empty outbox sends nothing', async () => {
    const send = jest.spyOn(api, 'sendStatusLocation');

    expect(await flushOutbox(api)).toEqual([]);

    expect(send).not.toHaveBeenCalled();
  });

  it('auth.expired on a flush ends the session and stops the flush', async () => {
    jest.spyOn(api, 'sendStatusLocation').mockRejectedValueOnce(new ApiError('network')).mockRejectedValue(new ApiError('auth.expired'));
    const pause = jest.spyOn(api, 'sendPauseLocation').mockRejectedValueOnce(new ApiError('network'));
    await sendNow(api, STATUS);
    await sendNow(api, START);

    expect(await flushOutbox(api)).toMatchObject([{ result: 'session_ended' }]);

    expect(pause).toHaveBeenCalledTimes(1);
    expect(await outboxItems()).toEqual([]);
  });
});

describe('outbox: before a pause ends', () => {
  it('sends only the waiting items of that pause', async () => {
    const movement = jest.spyOn(api, 'reportMovement').mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();
    const status = jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    const other = jest.spyOn(api, 'sendPauseLocation').mockRejectedValueOnce(new ApiError('network'));
    const statusMovement = jest.spyOn(api, 'reportStatusMovement').mockRejectedValue(new ApiError('network'));
    await sendNow(api, MOVEMENT);
    await sendNow(api, STATUS);
    await sendNow(api, { ...START, pauseUlid: 'P0' });
    await sendNow(api, STATUS_MOVEMENT);

    await flushPauseItems(api, 'P1');

    expect(movement).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(1);
    expect(statusMovement).toHaveBeenCalledTimes(1);
    expect((await outboxItems()).map((item) => item.kind)).toEqual(['status_location', 'pause_location', 'status_movement']);
  });

});

describe('outbox: before the status changes (TM-012)', () => {
  it('sends only the waiting status movement reports of that trip', async () => {
    const statusMovement = jest.spyOn(api, 'reportStatusMovement').mockRejectedValueOnce(new ApiError('network')).mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();
    const status = jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    const movement = jest.spyOn(api, 'reportMovement').mockRejectedValue(new ApiError('network'));
    await sendNow(api, STATUS_MOVEMENT);
    await sendNow(api, { ...STATUS_MOVEMENT, tripUlid: 'T0' });
    await sendNow(api, STATUS);
    await sendNow(api, MOVEMENT);

    await flushStatusItems(api, 'T1');

    expect(statusMovement).toHaveBeenCalledTimes(3);
    expect(statusMovement).toHaveBeenLastCalledWith('T1', 'S1', STATUS_MOVEMENT.report);
    expect(status).toHaveBeenCalledTimes(1);
    expect(movement).toHaveBeenCalledTimes(1);
    expect((await outboxItems()).map((item) => `${item.kind}:${item.tripUlid}`)).toEqual(['status_movement:T0', 'status_location:T1', 'movement:T1']);
  });

});

describe('outbox: a flush before the trip changes', () => {
  it.each([
    ['flushPauseItems', () => flushPauseItems(api, 'P1'), 'reportMovement', MOVEMENT],
    ['flushStatusItems', () => flushStatusItems(api, 'T1'), 'reportStatusMovement', STATUS_MOVEMENT],
  ] as const)(`%s waits at most ${FLUSH_BEFORE_CHANGE_MS / 1000} s, so a send without an answer never holds the button`, async (_name, flush, method, item) => {
    jest.spyOn(api, method).mockRejectedValueOnce(new ApiError('network')).mockImplementation(() => new Promise(() => undefined));
    await sendNow(api, item);
    let done = false;

    const flushing = flush().then(() => (done = true));
    await jest.advanceTimersByTimeAsync(FLUSH_BEFORE_CHANGE_MS - 1);
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await flushing;

    expect(FLUSH_BEFORE_CHANGE_MS).toBe(5_000);
    expect(done).toBe(true);
  });
});

describe('outbox: cleared with the session', () => {
  it('signing out clears it', async () => {
    jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    await sendNow(api, STATUS);
    const queryClient = createTestQueryClient();

    await signOutLocally(queryClient);

    expect(await outboxItems()).toEqual([]);
    queryClient.clear();
  });

  it('stopTracking (session end, logged-out start) clears it; clearOutbox does too', async () => {
    jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    await sendNow(api, STATUS);
    await stopTracking();
    expect(await outboxItems()).toEqual([]);

    await sendNow(api, STATUS);
    await clearOutbox();
    expect(await outboxItems()).toEqual([]);
  });
});
