import AsyncStorage from '@react-native-async-storage/async-storage';

import { log } from '@/log/logger';

/**
 * How precise the background fixes are, for the drive test (owner 07.12.): counts per accuracy bucket only — no
 * coordinate, no time. Kept under its own key, because the next delivery may run in a fresh JS context.
 */
const KEY = 'tracking-accuracy';
/** While the updates run, the counts are logged at most this often. */
export const ACCURACY_LOG_EVERY_MS = 30 * 60_000;

interface Counts { le_20m: number; le_100m: number; le_500m: number; over_500m: number; no_accuracy: number }
interface Stored { since: number; counts: Counts }

const EMPTY: Counts = { le_20m: 0, le_100m: 0, le_500m: 0, over_500m: 0, no_accuracy: 0 };

function bucket(accuracyM: number | null): keyof Counts {
  if (accuracyM === null) return 'no_accuracy';
  if (accuracyM <= 20) return 'le_20m';
  if (accuracyM <= 100) return 'le_100m';
  if (accuracyM <= 500) return 'le_500m';
  return 'over_500m';
}

async function read(): Promise<Stored | null> {
  const raw = await AsyncStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as Stored) : null;
}

function logCounts(counts: Counts): void {
  log.info({ source: 'os', area: 'tracking.accuracy', message: 'location fix accuracy counts', attributes: { ...counts } });
}

/** Adds one delivery's fixes; logs and starts afresh once ACCURACY_LOG_EVERY_MS have passed. Never throws. */
export async function countFixAccuracy(accuracies: (number | null)[], now: number): Promise<void> {
  try {
    const stored = (await read()) ?? { since: now, counts: { ...EMPTY } };
    const counts = { ...stored.counts };
    for (const accuracy of accuracies) counts[bucket(accuracy)] += 1;
    if (now - stored.since >= ACCURACY_LOG_EVERY_MS) {
      logCounts(counts);
      await AsyncStorage.setItem(KEY, JSON.stringify({ since: now, counts: { ...EMPTY } }));
      return;
    }
    await AsyncStorage.setItem(KEY, JSON.stringify({ since: stored.since, counts }));
  } catch (e) {
    log.error({ source: 'os', area: 'tracking.accuracy', message: 'accuracy counts could not be kept', cause: e });
  }
}

/** The location updates stopped: logs what was counted since the last line (if anything) and starts afresh. Never throws. */
export async function flushFixAccuracy(): Promise<void> {
  try {
    const stored = await read();
    await AsyncStorage.removeItem(KEY);
    if (stored && Object.values(stored.counts).some((n) => n > 0)) {
      logCounts(stored.counts);
    }
  } catch (e) {
    log.error({ source: 'os', area: 'tracking.accuracy', message: 'accuracy counts could not be logged', cause: e });
  }
}
