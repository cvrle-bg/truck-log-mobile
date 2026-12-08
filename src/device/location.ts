import * as Location from 'expo-location';

import type { Coords } from '@/api/types';
import { log } from '@/log/logger';

const POSITION_TIMEOUT_MS = 10_000;
/** A last known fix older than this, or vaguer, is not where the driver is now (it may be this morning's city). */
const LAST_KNOWN_MAX_AGE_MS = 5 * 60_000;
const LAST_KNOWN_REQUIRED_ACCURACY_M = 1000;

let permissionAsked = false;

/** Foreground permission, asked at most once per app run; `false` when denied or the system cannot say. */
async function hasForegroundPermission(): Promise<boolean> {
  const current = await Location.getForegroundPermissionsAsync();
  if (current.granted) {
    return true;
  }
  if (permissionAsked || !current.canAskAgain) {
    logPermissionRefused();
    return false;
  }
  permissionAsked = true;
  const granted = (await Location.requestForegroundPermissionsAsync()).granted;
  if (!granted) {
    logPermissionRefused();
  }
  return granted;
}

function logPermissionRefused(): void {
  log.warn({ source: 'os', area: 'location.permission', message: 'location permission refused' });
}

/** One reading: where, how vague (meters; `null` = the system gave none) and when (ms). Holds a position: never logged. */
export interface PositionFix { coords: Coords; accuracyM: number | null; at: number }

/** A zone's centre must be this fresh and this precise (owner 07.12.). */
export const ZONE_CENTRE_MAX_AGE_MS = 60_000;
export const ZONE_CENTRE_MAX_ACCURACY_M = 100;
/** The fresh precise reading for a zone's centre gives up after this. */
export const FRESH_FIX_TIMEOUT_MS = 15_000;

const toCoords = (position: Location.LocationObject | null): Coords | null =>
  position ? { lat: position.coords.latitude, lng: position.coords.longitude } : null;

const toFix = (position: Location.LocationObject | null): PositionFix | null =>
  position ? { coords: { lat: position.coords.latitude, lng: position.coords.longitude }, accuracyM: position.coords.accuracy, at: position.timestamp } : null;

/** The system's last fix, only when it is recent (≤ 5 min) and precise enough (≤ 1 km). */
async function recentLastKnown(): Promise<PositionFix | null> {
  const position = await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS, requiredAccuracy: LAST_KNOWN_REQUIRED_ACCURACY_M });
  if (!position || Date.now() - position.timestamp > LAST_KNOWN_MAX_AGE_MS) {
    return null;
  }
  return toFix(position);
}

/** One current reading at `accuracy`, or `null` after `timeoutMs`. */
async function currentReading(accuracy: Location.Accuracy, timeoutMs: number): Promise<PositionFix | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    return toFix(await Promise.race([Location.getCurrentPositionAsync({ accuracy }), timeout]));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One position reading, never a track: a recent last known fix when the system has one, otherwise a single
 * balanced-accuracy reading that gives up after 10 s. Returns `null` (and never throws) when permission is
 * denied, location is off or the reading fails — callers treat the position as a bonus.
 */
export async function getQuickFix(): Promise<PositionFix | null> {
  try {
    if (!(await hasForegroundPermission())) {
      return null;
    }
    return (await recentLastKnown()) ?? (await currentReading(Location.Accuracy.Balanced, POSITION_TIMEOUT_MS));
  } catch (e) {
    log.error({ source: 'os', area: 'location.position', message: 'position could not be read', cause: e });
    return null;
  }
}

/** getQuickFix's coordinates only. */
export async function getQuickPosition(): Promise<Coords | null> {
  return (await getQuickFix())?.coords ?? null;
}

const goodCentre = (fix: PositionFix | null, now: number): fix is PositionFix =>
  fix !== null && fix.accuracyM !== null && fix.accuracyM <= ZONE_CENTRE_MAX_ACCURACY_M && now - fix.at <= ZONE_CENTRE_MAX_AGE_MS;

/**
 * The centre for a tracking zone: `quick` when it is at most 60 s old and 100 m vague, otherwise one fresh
 * high-accuracy reading (at most 15 s; only with the permission already granted — it never prompts) when that one
 * is. `null` when neither is good: no zone rather than a zone in the wrong place. Never throws.
 */
export async function zoneCentre(quick: PositionFix | null): Promise<Coords | null> {
  if (goodCentre(quick, Date.now())) {
    return quick.coords;
  }
  try {
    if (!(await Location.getForegroundPermissionsAsync()).granted) {
      return null;
    }
    const fresh = await currentReading(Location.Accuracy.High, FRESH_FIX_TIMEOUT_MS);
    return goodCentre(fresh, Date.now()) ? fresh.coords : null;
  } catch (e) {
    log.error({ source: 'os', area: 'location.position', message: 'precise position could not be read', cause: e });
    return null;
  }
}

/** The last known fix when permission is already granted — never prompts, for showing distances on screen. */
export async function getLastKnownCoords(): Promise<Coords | null> {
  try {
    if (!(await Location.getForegroundPermissionsAsync()).granted) {
      return null;
    }
    return toCoords(await Location.getLastKnownPositionAsync());
  } catch (e) {
    log.error({ source: 'os', area: 'location.last_known', message: 'last known position could not be read', cause: e });
    return null;
  }
}

/** Test hook: forget that the permission was already asked. */
export function resetLocationPermissionMemory(): void {
  permissionAsked = false;
}
