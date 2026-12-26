import type { Trip } from '@/api/types';

/** The parts of a trip that name it. */
export type References = Pick<Trip, 'reference' | 'client_reference'>;

/**
 * The forwarder's order number (`client_reference`, e.g. TEU "Reference No: 6046059"), or null when the trip has
 * none: a trip without an order ("own transport"), a blank number, or a server that does not send the field yet.
 * People know a trip by this number better than by our TR number, so it comes first wherever it exists. The app does
 * not parse answers, so anything but text (a number, say) counts as none rather than breaking the trip screen.
 */
export function clientReference(trip: References): string | null {
  const value: unknown = trip.client_reference;
  return typeof value === 'string' ? value.trim() || null : null;
}

/** "6046059 · TR-2612-1004", or "TR-2612-1004" without an order number. No brackets: the texts around it have their own. */
export function referenceLabel(trip: References): string {
  const order = clientReference(trip);
  return order ? `${order} · ${trip.reference}` : trip.reference;
}
