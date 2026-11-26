import * as Location from 'expo-location';

import type { Coords } from '@/api/types';

const POSITION_TIMEOUT_MS = 10_000;

let permissionAsked = false;

/** Foreground permission, asked at most once per app run; `false` when denied or the system cannot say. */
async function hasForegroundPermission(): Promise<boolean> {
  const current = await Location.getForegroundPermissionsAsync();
  if (current.granted) {
    return true;
  }
  if (permissionAsked || !current.canAskAgain) {
    return false;
  }
  permissionAsked = true;
  return (await Location.requestForegroundPermissionsAsync()).granted;
}

const toCoords = (position: Location.LocationObject | null): Coords | null =>
  position ? { lat: position.coords.latitude, lng: position.coords.longitude } : null;

/**
 * One position reading, never a track: the last known fix when the system has one, otherwise a single
 * balanced-accuracy reading that gives up after 10 s. Returns `null` (and never throws) when permission is
 * denied, location is off or the reading fails — callers treat the position as a bonus.
 */
export async function getQuickPosition(): Promise<Coords | null> {
  try {
    if (!(await hasForegroundPermission())) {
      return null;
    }
    const lastKnown = toCoords(await Location.getLastKnownPositionAsync());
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
  } catch {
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
  } catch {
    return null;
  }
}

/** Test hook: forget that the permission was already asked. */
export function resetLocationPermissionMemory(): void {
  permissionAsked = false;
}
