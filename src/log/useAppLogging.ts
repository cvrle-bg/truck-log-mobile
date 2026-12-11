import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { useSegments } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { log } from '@/log/logger';

/**
 * The route template of the screen shown, as its file path: `/(tabs)/trip/[ulid]`, never the concrete ids (Expo Router's
 * segments are not normalized).
 */
export function routeTemplate(segments: readonly string[]): string {
  return `/${segments.join('/')}`;
}

/** The location and notification permissions as the system has them now, for the log. Never throws. */
async function permissionAttributes(): Promise<Record<string, string | boolean>> {
  const [foreground, background, notifications] = await Promise.all([
    Location.getForegroundPermissionsAsync().catch(() => null),
    Location.getBackgroundPermissionsAsync().catch(() => null),
    Notifications.getPermissionsAsync().catch(() => null),
  ]);
  return {
    location: foreground?.status ?? 'unknown',
    location_always: background?.granted === true,
    notifications: notifications?.status ?? 'unknown',
  };
}

/**
 * The app-wide part of the Release log (owner 11.12.: the whole flow of use must be traceable): every screen shown,
 * and every move to the front or the background, with the permissions as they are on each return to the front (the
 * driver may have changed them in Settings meanwhile).
 */
export function useAppLogging(): void {
  const route = routeTemplate(useSegments());

  useEffect(() => {
    log.info({ source: 'ui', area: 'app.navigate', message: 'screen shown', attributes: { route } });
  }, [route]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        log.info({ source: 'app', area: 'app.state', message: `app in the ${state}`, attributes: { state } });
        return;
      }
      void permissionAttributes().then((attributes) =>
        log.info({ source: 'app', area: 'app.state', message: 'app in the front', attributes: { state, ...attributes } }));
    });
    return () => subscription.remove();
  }, []);
}
