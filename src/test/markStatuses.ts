import type { MockApi } from '@/api/mock/MockApi';

/**
 * Marks the statuses of the trip on the road in order, as its driver would, until only `leave` are left unmarked
 * (none by default). A driver completes the trip only once every status is marked (decided 28.11.).
 */
export async function markStatuses(api: MockApi, leave = 0): Promise<void> {
  let trip = (await api.cabin()).active;
  while (trip?.next_status_ulid && trip.statuses.filter((status) => status.reached_at === null).length > leave) {
    await api.advanceStatus(trip.ulid, trip.next_status_ulid);
    trip = (await api.cabin()).active;
  }
}
