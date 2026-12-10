import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Coords, Ulid } from '@/api/types';
import { log } from '@/log/logger';

import type { TrackingState, TrackingTarget } from './rules';

/** One AsyncStorage entry for everything tracking keeps on the phone. It holds coordinates: never logged. */
const KEY = 'tracking';

/** Where the current standing status was marked (the position that was sent with it). */
export interface SavedFencePoint { statusUlid: Ulid; coords: Coords }
/** Where the pause started (the position read when it started). */
export interface SavedPausePoint { pauseUlid: Ulid; coords: Coords }

interface Stored {
  target: TrackingTarget | null;
  state: TrackingState | null;
  fencePoint: SavedFencePoint | null;
  pausePoint: SavedPausePoint | null;
  /** A status marked without a good zone centre: the app tries to read one again while it is the current standing status. */
  pendingFence: Ulid | null;
}

const EMPTY: Stored = { target: null, state: null, fencePoint: null, pausePoint: null, pendingFence: null };

/** `cleared`: the whole store was cleared (the session is over), not a point saved. */
type PointsListener = (cleared: boolean) => void;

const listeners = new Set<PointsListener>();

/** The screen saves a point, the background task reads and writes the state: one write at a time, in call order. */
let queue: Promise<unknown> = Promise.resolve();

function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

async function read(): Promise<Stored> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<Stored>) } : EMPTY;
  } catch (e) {
    // Only the error goes to the log, never the stored text.
    log.error({ source: 'os', area: 'tracking.store', message: 'tracking store could not be read', cause: e });
    return EMPTY;
  }
}

function update(change: (stored: Stored) => Stored): Promise<void> {
  return serial(async () => {
    try {
      await AsyncStorage.setItem(KEY, JSON.stringify(change(await read())));
    } catch (e) {
      log.error({ source: 'os', area: 'tracking.store', message: 'tracking store could not be written', cause: e });
    }
  });
}

function get<K extends keyof Stored>(key: K): Promise<Stored[K]> {
  return serial(async () => (await read())[key]);
}

function notify(cleared = false): void {
  listeners.forEach((listener) => listener(cleared));
}

export const saveTarget = (target: TrackingTarget | null): Promise<void> => update((stored) => ({ ...stored, target }));
export const loadTarget = (): Promise<TrackingTarget | null> => get('target');
export const saveState = (state: TrackingState | null): Promise<void> => update((stored) => ({ ...stored, state }));
export const loadState = (): Promise<TrackingState | null> => get('state');
const sameTarget = (a: TrackingTarget | null, b: TrackingTarget | null): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether `target` is still what is watched (the app may have changed it, or the session ended, meanwhile). */
export const isTarget = (target: TrackingTarget): Promise<boolean> => serial(async () => sameTarget((await read()).target, target));

/** Writes `change` of the stored data only while `expected` is still what is watched; resolves whether it was written. */
function updateIfTarget(expected: TrackingTarget, change: (stored: Stored) => Stored): Promise<boolean> {
  return serial(async () => {
    const stored = await read();
    if (!sameTarget(stored.target, expected)) {
      return false;
    }
    try {
      await AsyncStorage.setItem(KEY, JSON.stringify(change(stored)));
      return true;
    } catch (e) {
      log.error({ source: 'os', area: 'tracking.store', message: 'tracking store could not be written', cause: e });
      return false;
    }
  });
}

/** Compare-and-set: saves `state` only while `target` is still what is watched; resolves whether it was saved. */
export const saveStateIfTarget = (target: TrackingTarget, state: TrackingState): Promise<boolean> =>
  updateIfTarget(target, (stored) => ({ ...stored, state }));

/**
 * Compare-and-set: watches `next` (with `state`) instead of `expected`, or nothing (`null`, the state with it), only
 * while `expected` is still what is watched; resolves whether it was replaced.
 */
export const replaceTargetIf = (expected: TrackingTarget, next: TrackingTarget | null, state: TrackingState | null): Promise<boolean> =>
  updateIfTarget(expected, (stored) => ({ ...stored, target: next, state: next === null ? null : state }));

export const loadFencePoint = (): Promise<SavedFencePoint | null> => get('fencePoint');
export const loadPausePoint = (): Promise<SavedPausePoint | null> => get('pausePoint');

export const loadPendingFence = (): Promise<Ulid | null> => get('pendingFence');

/** The zone centre of a status (a newer status's point also ends the wait of an older one). */
export async function saveFencePoint(statusUlid: Ulid, coords: Coords): Promise<void> {
  await update((stored) => ({ ...stored, fencePoint: { statusUlid, coords }, pendingFence: null }));
  notify();
}

/** Marks a status as waiting for a zone centre (`null`: nothing waits). */
export const savePendingFence = (statusUlid: Ulid | null): Promise<void> => update((stored) => ({ ...stored, pendingFence: statusUlid }));

export async function savePausePoint(pauseUlid: Ulid, coords: Coords): Promise<void> {
  await update((stored) => ({ ...stored, pausePoint: { pauseUlid, coords } }));
  notify();
}

/** Forgets what is watched (target and state) and keeps the two points: each belongs to one status or pause, so an old one is never used. */
export const forgetTarget = (): Promise<void> => update((stored) => ({ ...stored, target: null, state: null }));

/** Forgets everything (sign out). */
export async function clearTrackingStore(): Promise<void> {
  await serial(async () => {
    try {
      await AsyncStorage.removeItem(KEY);
    } catch (e) {
      log.error({ source: 'os', area: 'tracking.store', message: 'tracking store could not be cleared', cause: e });
    }
  });
  notify(true);
}

/** Called after a saved point changed (or the store was cleared); returns the function that stops listening. */
export function onPointsChange(listener: PointsListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
