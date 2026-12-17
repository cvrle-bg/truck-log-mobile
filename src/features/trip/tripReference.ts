import type { Trip } from '@/api/types';

type References = Pick<Trip, 'reference' | 'client_reference'>;

/**
 * The forwarder's order number (`client_reference`, e.g. TEU "Reference No: 6046059"), or null when the trip has
 * none: a trip without an order ("own transport"), a blank number, or a server that does not send the field yet.
 * People know a trip by this number better than by our TR number, so it comes first wherever it exists.
 */
export function clientReference(trip: References): string | null {
  return trip.client_reference?.trim() || null;
}

/** The order number (when there is one) and our number, in that order, for a "·"-joined line. */
export function referenceParts(trip: References): string[] {
  const order = clientReference(trip);
  return order ? [order, trip.reference] : [trip.reference];
}

/** "6046059 · TR-2612-1004", or "TR-2612-1004" without an order number. No brackets: the texts around it have their own. */
export function referenceLabel(trip: References): string {
  return referenceParts(trip).join(' · ');
}
