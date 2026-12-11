/**
 * The outbox (owner 07.12.): the pause start and end points, the status position and the movement report are kept on
 * the phone when a send fails, and sent again when the connection is back — on the return to the app, when a
 * tracking task wakes (at most every OUTBOX_FLUSH_GAP_MS) and after the background check of the server. Each keeps
 * its original body and time. Cleared with the tracking store when the session ends. Holds coordinates: never logged.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Api } from '@/api/Api';
import { ApiError, type ErrorCode } from '@/api/errors';
import { endSession } from '@/api/session';
import type { Coords, MovementReport, PausePoint, Ulid } from '@/api/types';
import { log } from '@/log/logger';

const KEY = 'tracking-outbox';
export const OUTBOX_MAX_ITEMS = 20;
export const OUTBOX_MAX_AGE_MS = 24 * 60 * 60_000;
/** The background task tries at most this often (the server allows 30 tracking calls a minute). */
export const OUTBOX_FLUSH_GAP_MS = 30_000;

export type NewOutboxItem =
  | { kind: 'pause_location'; tripUlid: Ulid; pauseUlid: Ulid; point: PausePoint; coords: Coords }
  | { kind: 'status_location'; tripUlid: Ulid; statusUlid: Ulid; coords: Coords }
  | { kind: 'movement'; tripUlid: Ulid; pauseUlid: Ulid; report: MovementReport };

/** `createdAt`: when it was first put in (ms), for the 24 h limit. */
export type OutboxItem = NewOutboxItem & { createdAt: number };

/** `sent`: done. `kept`: tried again later. `dropped`: a final answer, never sent again. `session_ended`: the session is over. */
export type SendResult = 'sent' | 'kept' | 'dropped' | 'session_ended';
export interface SendOutcome { item: NewOutboxItem; result: SendResult; code?: ErrorCode }

interface Stored { items: OutboxItem[]; triedAt: number | null }

/** The server's answers after which a send is never worth repeating. */
const FINAL: readonly ErrorCode[] = ['pause.none_running', 'pause.no_movement_alerts', 'validation.invalid', 'forbidden', 'not_found'];

/** Log area per kind (as before the outbox). */
const AREA: Record<NewOutboxItem['kind'], string> = {
  pause_location: 'pause.location',
  status_location: 'trip.status_location',
  movement: 'tracking.movement',
};

/** At most one item per kind, ids and point. */
function keyOf(item: NewOutboxItem): string {
  switch (item.kind) {
    case 'pause_location':
      return `pause_location|${item.tripUlid}|${item.pauseUlid}|${item.point}`;
    case 'status_location':
      return `status_location|${item.tripUlid}|${item.statusUlid}`;
    case 'movement':
      return `movement|${item.tripUlid}|${item.pauseUlid}`;
  }
}

/** One storage change at a time, in call order (a screen and a task may both use it). */
let queue: Promise<unknown> = Promise.resolve();

function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

async function read(): Promise<Stored> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Stored) : { items: [], triedAt: null };
  } catch (e) {
    log.error({ source: 'os', area: 'tracking.outbox', message: 'outbox could not be read', cause: e });
    return { items: [], triedAt: null };
  }
}

async function write(stored: Stored): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(stored));
  } catch (e) {
    log.error({ source: 'os', area: 'tracking.outbox', message: 'outbox could not be written', cause: e });
  }
}

/** Items older than OUTBOX_MAX_AGE_MS go unsent (logged with their number only). */
function withoutExpired(items: OutboxItem[], now: number): OutboxItem[] {
  const fresh = items.filter((item) => now - item.createdAt <= OUTBOX_MAX_AGE_MS);
  if (fresh.length < items.length) {
    log.info({ source: 'os', area: 'tracking.outbox', message: 'unsent items older than 24 h dropped', attributes: { count: items.length - fresh.length } });
  }
  return fresh;
}

function send(api: Api, item: NewOutboxItem): Promise<void> {
  switch (item.kind) {
    case 'pause_location':
      return api.sendPauseLocation(item.tripUlid, item.pauseUlid, item.point, item.coords);
    case 'status_location':
      return api.sendStatusLocation(item.tripUlid, item.statusUlid, item.coords);
    case 'movement':
      return api.reportMovement(item.tripUlid, item.pauseUlid, item.report);
  }
}

/**
 * One attempt. An `end` point is put in only after the end call resolved, so the server saying the pause still runs
 * is final for it; for a start point it is not.
 */
async function attempt(api: Api, item: NewOutboxItem): Promise<SendOutcome> {
  const area = AREA[item.kind];
  try {
    await send(api, item);
    log.info({ source: 'os', area, message: `${item.kind} sent` });
    return { item, result: 'sent' };
  } catch (e) {
    if (!(e instanceof ApiError)) {
      log.error({ source: 'os', area, message: `${item.kind} could not be sent: kept for later`, cause: e });
      return { item, result: 'kept' };
    }
    if (e.code === 'auth.expired') {
      log.warn({ source: 'os', area, message: 'session ended: tracking stops', cause: e });
      return { item, result: 'session_ended', code: e.code };
    }
    const final = FINAL.includes(e.code) || (e.code === 'pause.still_running' && item.kind === 'pause_location' && item.point === 'end');
    log.warn({ source: 'os', area, message: final ? `${item.kind} refused by the server: dropped` : `${item.kind} not sent: kept for later`, cause: e });
    return { item, result: final ? 'dropped' : 'kept', code: e.code };
  }
}

/** Removes what was sent or refused for good (by key, from the stored list as it is now). */
function settle(outcomes: SendOutcome[]): Promise<void> {
  const done = new Set(outcomes.filter((o) => o.result === 'sent' || o.result === 'dropped').map((o) => keyOf(o.item)));
  if (done.size === 0) {
    return Promise.resolve();
  }
  return serial(async () => {
    const stored = await read();
    await write({ ...stored, items: stored.items.filter((item) => !done.has(keyOf(item))) });
  });
}

/**
 * Puts the item in (unless one with the same kind, ids and point is waiting already: that one, with its original body,
 * stays) and tries it at once. `session_ended` has already ended the session. Never throws.
 */
export async function sendNow(api: Api, item: NewOutboxItem): Promise<SendOutcome> {
  const now = Date.now();
  const key = keyOf(item);
  const waiting = await serial(async () => {
    const stored = await read();
    const items = withoutExpired(stored.items, now);
    const existing = items.find((i) => keyOf(i) === key);
    if (existing) {
      await write({ items, triedAt: now });
      return existing;
    }
    const added = [...items, { ...item, createdAt: now }];
    if (added.length > OUTBOX_MAX_ITEMS) {
      log.info({ source: 'os', area: 'tracking.outbox', message: 'outbox full: oldest items dropped', attributes: { count: added.length - OUTBOX_MAX_ITEMS } });
    }
    await write({ items: added.slice(-OUTBOX_MAX_ITEMS), triedAt: now });
    return item;
  });
  const { createdAt: _createdAt, ...body } = waiting as OutboxItem;
  const outcome = await attempt(api, body as NewOutboxItem);
  if (outcome.result === 'session_ended') {
    await endSession();
    return outcome;
  }
  await settle([outcome]);
  return outcome;
}

let flushing: Promise<SendOutcome[]> | null = null;

/**
 * Sends what is waiting, one after the other, oldest first. `paced`: skipped when the last attempt was less than
 * OUTBOX_FLUSH_GAP_MS ago (the background task). One flush at a time. Stops at a session end (already ended). Never throws.
 */
export function flushOutbox(api: Api, options: { paced?: boolean } = {}): Promise<SendOutcome[]> {
  flushing ??= runFlush(api, options.paced === true).finally(() => {
    flushing = null;
  });
  return flushing;
}

async function runFlush(api: Api, paced: boolean): Promise<SendOutcome[]> {
  const now = Date.now();
  const due = await serial(async () => {
    const stored = await read();
    const items = withoutExpired(stored.items, now);
    if (items.length === 0) {
      if (stored.items.length > 0) await write({ items, triedAt: stored.triedAt });
      return [];
    }
    if (paced && stored.triedAt !== null && now - stored.triedAt < OUTBOX_FLUSH_GAP_MS) {
      return [];
    }
    await write({ items, triedAt: now });
    return items;
  });
  const outcomes: SendOutcome[] = [];
  for (const { createdAt: _createdAt, ...item } of due) {
    const outcome = await attempt(api, item as NewOutboxItem);
    outcomes.push(outcome);
    if (outcome.result === 'session_ended') {
      await endSession();
      return outcomes;
    }
  }
  await settle(outcomes);
  return outcomes;
}

/** `flushPauseItems` waits at most this long, so a send without an answer never holds the pause end. */
export const PAUSE_FLUSH_BEFORE_END_MS = 5_000;

const ofPause = (item: NewOutboxItem, pauseUlid: Ulid): boolean => item.kind !== 'status_location' && item.pauseUlid === pauseUlid;

/**
 * Before the pause ends: what waits for this pause (its movement report, its points) is sent, oldest first, so the
 * server still has the pause running when it gets them. Waits at most PAUSE_FLUSH_BEFORE_END_MS; a send still
 * running then goes on alone. Never throws.
 */
export async function flushPauseItems(api: Api, pauseUlid: Ulid): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PAUSE_FLUSH_BEFORE_END_MS);
  });
  try {
    await Promise.race([runPauseFlush(api, pauseUlid), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function runPauseFlush(api: Api, pauseUlid: Ulid): Promise<void> {
  const now = Date.now();
  const due = await serial(async () => withoutExpired((await read()).items, now).filter((item) => ofPause(item, pauseUlid)));
  const outcomes: SendOutcome[] = [];
  for (const { createdAt: _createdAt, ...item } of due) {
    const outcome = await attempt(api, item as NewOutboxItem);
    outcomes.push(outcome);
    if (outcome.result === 'session_ended') {
      await endSession();
      return;
    }
  }
  await settle(outcomes);
}

/** What is waiting (oldest first). */
export function outboxItems(): Promise<OutboxItem[]> {
  return serial(async () => (await read()).items);
}

/** Forgets everything waiting (the session ended). Never throws. */
export function clearOutbox(): Promise<void> {
  return serial(async () => {
    try {
      await AsyncStorage.removeItem(KEY);
    } catch (e) {
      log.error({ source: 'os', area: 'tracking.outbox', message: 'outbox could not be cleared', cause: e });
    }
  });
}
