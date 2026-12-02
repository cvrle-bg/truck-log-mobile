import { ActionSheetIOS, Linking, Platform } from 'react-native';

import type { TripStop } from '@/api/types';
import { t } from '@/i18n/t';

import { openUrl } from './links';

type MapApp = 'apple' | 'google' | 'waze';

const APP_LABELS: Record<MapApp, string> = { apple: 'Apple Maps', google: 'Google Maps', waze: 'Waze' };

/** Street address as one line — the fallback destination when a stop has no coordinates. */
function addressLine(stop: TripStop): string {
  return [stop.address, stop.city, stop.country].filter(Boolean).join(', ');
}

function destinationUrl(app: MapApp, stop: TripStop): string {
  const { coords } = stop;
  const point = coords ? `${coords.lat},${coords.lng}` : null;
  const address = encodeURIComponent(addressLine(stop));
  switch (app) {
    case 'google':
      return `comgooglemaps://?daddr=${point ?? address}&directionsmode=driving`;
    case 'waze':
      return point ? `waze://?ll=${point}&navigate=yes` : `waze://?q=${address}&navigate=yes`;
    case 'apple':
      return `https://maps.apple.com/?daddr=${point ?? address}&dirflg=d`;
  }
}

function androidUrl(stop: TripStop): string {
  const { coords } = stop;
  if (coords) {
    return `geo:${coords.lat},${coords.lng}?q=${coords.lat},${coords.lng}(${encodeURIComponent(stop.company)})`;
  }
  return `geo:0,0?q=${encodeURIComponent(addressLine(stop))}`;
}

async function chooseMapApp(apps: MapApp[]): Promise<MapApp | null> {
  const options = [...apps.map((app) => APP_LABELS[app]), t('Cancel')];
  return new Promise((resolve) => {
    ActionSheetIOS.showActionSheetWithOptions({ options, cancelButtonIndex: options.length - 1, title: t('Navigate') }, (index) =>
      resolve(index < apps.length ? apps[index] : null),
    );
  });
}

/**
 * Opens turn-by-turn navigation to a stop in a maps app — no embedded map.
 * iOS: an action sheet with Apple Maps plus Google Maps / Waze when `canOpenURL` confirms they are installed
 * (straight to Apple Maps when only it is). Android: a `geo:` intent, so the system offers its chooser.
 * Uses the address when the stop has no coordinates.
 */
export async function openNavigation(stop: TripStop): Promise<void> {
  if (Platform.OS === 'android') {
    await openUrl(androidUrl(stop));
    return;
  }
  const apps: MapApp[] = ['apple'];
  if (await Linking.canOpenURL('comgooglemaps://')) {
    apps.push('google');
  }
  if (await Linking.canOpenURL('waze://')) {
    apps.push('waze');
  }
  const app = apps.length === 1 ? 'apple' : await chooseMapApp(apps);
  if (app) {
    await openUrl(destinationUrl(app, stop));
  }
}
