import { existsSync } from 'fs';
import { join } from 'path';

import appJson from '../../app.json';

type PluginEntry = string | [string, Record<string, unknown>];

/** The options a config plugin gets in app.json (`{}` when listed bare). */
function pluginOptions(name: string): Record<string, unknown> {
  const entry = (appJson.expo.plugins as PluginEntry[]).find((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === name);
  expect(entry).toBeDefined();
  return Array.isArray(entry) ? entry[1] : {};
}

/**
 * Native builds get only the permissions the app uses: the plugins add the rest by default (microphone, motion,
 * Face ID). Location in the background (task 19b: zones and movement during a pause) has its own text.
 */
describe('app.json permissions', () => {
  it('location: "when in use" and "always" with our own texts, background on both platforms', () => {
    expect(pluginOptions('expo-location')).toEqual({
      locationWhenInUsePermission: expect.stringContaining('Toura'),
      locationAlwaysAndWhenInUsePermission: 'Toura checks whether the truck moves during a pause or at a stop, also when the app is closed. Your route is not sent.',
      locationAlwaysPermission: false,
      motionUsagePermission: false,
      locationFullAccuracyPermission: false,
      isIosBackgroundLocationEnabled: true,
      isAndroidBackgroundLocationEnabled: true,
      isAndroidForegroundServiceEnabled: true,
    });
  });

  it('image picker: camera and photos, no microphone', () => {
    expect(pluginOptions('expo-image-picker')).toEqual({
      cameraPermission: expect.stringContaining('CMR'),
      photosPermission: expect.stringContaining('CMR'),
      microphonePermission: false,
    });
  });

  it('secure store: no Face ID text until Face ID exists', () => {
    expect(pluginOptions('expo-secure-store')).toEqual({ faceIDPermission: false });
  });

  it('notifications: local reminders only until there is a paid Apple account (a free team cannot sign push)', () => {
    expect(pluginOptions('expo-notifications')).toEqual({ enableRemoteNotifications: false });
  });
});

/**
 * iOS honours a notification's `timeSensitive` interruption level (the loud movement alert, so Driving Focus does not
 * hold it back) only with the Time Sensitive Notifications entitlement; owner 07.12.
 */
describe('app.json iOS entitlements', () => {
  it('has Time Sensitive Notifications and nothing else', () => {
    const ios = appJson.expo.ios as { entitlements?: Record<string, unknown> };

    expect(ios.entitlements).toEqual({ 'com.apple.developer.usernotifications.time-sensitive': true });
  });
});

/** app.config.js: app.json as it is; a build signed with a free Apple account drops only Time Sensitive (owner 10.12.). */
describe('app.config.js', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- the CommonJS config Expo loads
  const { appConfig } = require('../../app.config') as { appConfig: (config: unknown, env: Record<string, string | undefined>) => typeof appJson.expo };

  it('without TOURA_FREE_SIGNING the config is app.json, Time Sensitive included', () => {
    expect(appConfig(appJson.expo, {})).toBe(appJson.expo);
    expect(appConfig(appJson.expo, { TOURA_FREE_SIGNING: '0' })).toBe(appJson.expo);
  });

  it('with TOURA_FREE_SIGNING=1 only the Time Sensitive entitlement is gone; everything else stays', () => {
    const free = appConfig(appJson.expo, { TOURA_FREE_SIGNING: '1' });

    expect(free.ios.entitlements).toEqual({});
    const { entitlements: _entitlements, ...iosRest } = free.ios;
    const { entitlements: _original, ...appIosRest } = appJson.expo.ios;
    expect(iosRest).toEqual(appIosRest);
    expect({ ...free, ios: undefined }).toEqual({ ...appJson.expo, ios: undefined });
    // app.json itself is not changed.
    expect(appJson.expo.ios.entitlements).toEqual({ 'com.apple.developer.usernotifications.time-sensitive': true });
  });
});

/** The splash, seen only in a real build (Expo Go shows the app icon): the vertical logo, decided 28.11. */
describe('app.json splash', () => {
  it('shows the vertical logo, light and dark, 160 wide (the whole logo fits the Android 12+ circle)', () => {
    const splash = pluginOptions('expo-splash-screen') as { image: string; imageWidth: number; dark: { image: string } };

    expect(splash).toMatchObject({ image: './assets/images/splash-logo.png', imageWidth: 160, dark: { image: './assets/images/splash-logo-dark.png' } });
    for (const image of [splash.image, splash.dark.image]) {
      expect(existsSync(join(__dirname, '../..', image))).toBe(true);
    }
  });
});
