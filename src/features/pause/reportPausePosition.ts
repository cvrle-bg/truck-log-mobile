import type { Api } from '@/api/Api';
import type { Coords, PausePoint, Ulid } from '@/api/types';
import { getQuickPosition } from '@/device/location';
import { log } from '@/log/logger';

/**
 * Where a pause started or ended: one position reading, sent in the background. Resolves the coordinates it read
 * (also when the send failed, so the caller can keep the start point), or `null` when there was no position. Never
 * throws: the pause is already saved, the position is a bonus. Coordinates are never logged.
 */
export async function reportPausePosition(api: Api, tripUlid: Ulid, pauseUlid: Ulid, point: PausePoint): Promise<Coords | null> {
  const coords = await getQuickPosition();
  if (!coords) {
    return null;
  }
  try {
    await api.sendPauseLocation(tripUlid, pauseUlid, point, coords);
  } catch (e) {
    log.warn({ source: 'os', area: 'pause.location', message: `pause ${point} position could not be sent`, cause: e });
  }
  return coords;
}
