import type { Coords } from '@/api/types';
import type { T } from '@/i18n/t';

const EARTH_RADIUS_KM = 6371;

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Great-circle ("air") distance between two points in km. For display only — never a route length. */
export function haversineKm(a: Coords, b: Coords): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** „~420 km”, in the language of `t`. */
export function airDistanceLabel(km: number, t: T): string {
  return t('~:km km', { km: Math.round(km) });
}
