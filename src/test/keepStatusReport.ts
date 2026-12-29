import { ApiError } from '@/api/errors';
import type { MockApi } from '@/api/mock/MockApi';
import { sendNow } from '@/features/tracking/outbox';

/** A press that changes the trip, so the server refuses a report of the status that was current before it. */
export type TripChange = 'advanceStatus' | 'startPause' | 'completeTrip';

/**
 * Keeps a movement report of the active trip's current status in the outbox (its first send fails), and records the
 * order in which the report and `change` then reach the server: `['movement', change]` when the report goes first.
 */
export async function keepStatusReport(api: MockApi, change: TripChange): Promise<string[]> {
  const trip = (await api.cabin()).active!;
  const order: string[] = [];
  jest.spyOn(api, 'reportStatusMovement').mockRejectedValueOnce(new ApiError('network')).mockImplementation(async () => void order.push('movement'));
  const original = (api[change] as (...args: unknown[]) => Promise<unknown>).bind(api);
  jest.spyOn(api, change).mockImplementation((async (...args: unknown[]) => {
    order.push(change);
    return original(...args);
  }) as never);
  const report = { detectedAt: '2026-12-05T09:57:00.000Z', coords: { lat: 44.8125, lng: 20.4012 }, speedKmh: 50 };
  await sendNow(api, { kind: 'status_movement', tripUlid: trip.ulid, statusUlid: trip.current_status_ulid!, report });
  return order;
}
