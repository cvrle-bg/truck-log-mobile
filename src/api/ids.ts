import type { Ulid } from './types';

/**
 * Whether a value from outside the app (a route param, a link) has the shape of a server id: 26 letters or
 * digits. Anything else — `../company/leave?x=`, an empty param — never reaches an API path.
 */
export function isUlid(value: unknown): value is Ulid {
  return typeof value === 'string' && /^[0-9A-Za-z]{26}$/.test(value);
}
