import type { Trip } from '@/api/types';
import type { T } from '@/i18n/t';

/** "Vehicle: BG 1234-AB · Trailer: BG 567-PR"; a trip the server has no truck for (`vehicle: null`) reads "Vehicle: None". */
export function vehicleLine(trip: Pick<Trip, 'vehicle' | 'trailer'>, t: T): string {
  const truck = `${t('Vehicle')}: ${trip.vehicle?.registration_plate ?? t('None')}`;
  return trip.trailer ? `${truck} · ${t('Trailer')}: ${trip.trailer.registration_plate}` : truck;
}
