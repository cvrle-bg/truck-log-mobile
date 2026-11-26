import type { Href } from 'expo-router';

import type { AppNotification } from '@/api/types';

/**
 * Where a notification's `target` opens, or `null` for a target this app version does not know
 * (a newer server may send new screens): the tap then only marks it read.
 */
export function notificationHref(target: AppNotification['target'] | undefined): Href | null {
  switch (target?.screen) {
    case 'trip':
      return '/trip';
    case 'planned':
      return target.trip_ulid ? { pathname: '/planned/[ulid]', params: { ulid: target.trip_ulid } } : '/planned';
    case 'requests':
      return '/more/requests';
    case 'vehicles':
      return '/more/vehicles';
    default:
      return null;
  }
}
