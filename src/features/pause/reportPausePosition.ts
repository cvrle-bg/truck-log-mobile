import type { Api } from '@/api/Api';
import type { PausePoint, Ulid } from '@/api/types';
import { getQuickFix, zoneCentre, type PositionFix } from '@/device/location';
import { sendNow } from '@/features/tracking/outbox';
import { savePausePoint } from '@/features/tracking/store';

/**
 * Where a pause started or ended: one position reading, sent through the outbox (kept and sent again when the send
 * fails). Resolves the reading (also when the send failed, so the caller can derive the start point from it), or
 * `null` when there was no position. Never throws: the pause is already saved, the position is a bonus. Coordinates
 * are never logged.
 */
export async function reportPausePosition(api: Api, tripUlid: Ulid, pauseUlid: Ulid, point: PausePoint): Promise<PositionFix | null> {
  const fix = await getQuickFix();
  if (!fix) {
    return null;
  }
  await sendNow(api, { kind: 'pause_location', tripUlid, pauseUlid, point, coords: fix.coords });
  return fix;
}

/**
 * The pause started: its position is sent as read, and kept as the center of the pause's tracking zone only when it
 * is fresh and precise (or one fresh precise reading is); otherwise the pause has no center and the location updates
 * watch it from the start. Never throws.
 */
export async function reportPauseStart(api: Api, tripUlid: Ulid, pauseUlid: Ulid): Promise<void> {
  const fix = await reportPausePosition(api, tripUlid, pauseUlid, 'start');
  const centre = fix ? await zoneCentre(fix) : null;
  if (centre) {
    await savePausePoint(pauseUlid, centre);
  }
}
