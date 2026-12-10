import type { Api } from '@/api/Api';
import type { Ulid } from '@/api/types';
import { getQuickFix, zoneCentre } from '@/device/location';
import { sendNow } from '@/features/tracking/outbox';
import { saveFencePoint, savePendingFence } from '@/features/tracking/store';

/**
 * After a status is marked: the one position reading, sent as read through the outbox (kept and sent again on
 * failure); `onSent` runs once the server has it (it names the place from it). Only for a `standing` status (loading,
 * at the border, …) the center of its zone is kept apart and only when fresh and precise — the quick reading or one
 * fresh precise reading; without one the status waits for it (the app tries again when it comes to the front). The
 * position sent to the server is never changed. Coordinates are never logged.
 */
export async function reportStatusPosition(api: Api, tripUlid: Ulid, statusUlid: Ulid, standing: boolean, onSent: () => void): Promise<void> {
  const fix = await getQuickFix();
  if (fix && (await sendNow(api, { kind: 'status_location', tripUlid, statusUlid, coords: fix.coords })).result === 'sent') {
    onSent();
  }
  if (!standing) return;
  const centre = await zoneCentre(fix);
  await (centre ? saveFencePoint(statusUlid, centre) : savePendingFence(statusUlid));
}
