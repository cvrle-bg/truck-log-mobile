import type { Api } from '@/api/Api';
import type { Coords, PausePoint, Ulid } from '@/api/types';
import { getQuickPosition } from '@/device/location';
import { sendNow } from '@/features/tracking/outbox';

/**
 * Where a pause started or ended: one position reading, sent through the outbox (kept and sent again when the send
 * fails). Resolves the coordinates it read (also when the send failed, so the caller can keep the start point), or
 * `null` when there was no position. Never throws: the pause is already saved, the position is a bonus. Coordinates
 * are never logged.
 */
export async function reportPausePosition(api: Api, tripUlid: Ulid, pauseUlid: Ulid, point: PausePoint): Promise<Coords | null> {
  const coords = await getQuickPosition();
  if (!coords) {
    return null;
  }
  await sendNow(api, { kind: 'pause_location', tripUlid, pauseUlid, point, coords });
  return coords;
}
