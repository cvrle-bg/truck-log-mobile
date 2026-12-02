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

const toCoords = (position: Location.LocationObject | null): Coords | null =>
  position ? { lat: position.coords.latitude, lng: position.coords.longitude } : null;

/** The system's last fix, only when it is recent (≤ 5 min) and precise enough (≤ 1 km). */
async function recentLastKnown(): Promise<Coords | null> {
  const position = await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS, requiredAccuracy: LAST_KNOWN_REQUIRED_ACCURACY_M });
  if (!position || Date.now() - position.timestamp > LAST_KNOWN_MAX_AGE_MS) {
    return null;
  }
  return toCoords(position);
}

/**
 * One position reading, never a track: a recent last known fix when the system has one, otherwise a single
 * balanced-accuracy reading that gives up after 10 s. Returns `null` (and never throws) when permission is
 * denied, location is off or the reading fails — callers treat the position as a bonus.
 */
export async function getQuickPosition(): Promise<Coords | null> {
  try {
    if (!(await hasForegroundPermission())) {
      return null;
    }
    const lastKnown = await recentLastKnown();
    if (lastKnown) {
      return lastKnown;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), POSITION_TIMEOUT_MS);
    });
    try {
      return toCoords(await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), timeout]));
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    log.error({ source: 'os', area: 'location.position', message: 'position could not be read', cause: e });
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
