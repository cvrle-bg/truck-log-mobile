import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import { ActionSheetIOS, Linking, Platform } from 'react-native';

import type { TripStop } from '@/api/types';

import { callNumber, openLink } from '../links';
import { openNavigation } from '../maps';

const stop: TripStop = {
  ulid: 'S1', type: 'dropoff', sequence: 2, company: 'Bayerische Motoren Teile GmbH', country: 'Nemačka', city: 'München',
  address: 'Lilienthalallee 40', appointment_at: null, timezone: 'Europe/Berlin', coords: { lat: 48.19, lng: 11.59 },
};
const withoutCoords: TripStop = { ...stop, coords: null };

function installed(...schemes: string[]): void {
  jest.mocked(Linking.canOpenURL).mockImplementation((url) => Promise.resolve(schemes.some((scheme) => url.startsWith(scheme))));
}

function chooseSheetButton(index: number) {
  return jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_options, callback) => callback(index));
}

describe('openNavigation on iOS', () => {
  it('goes straight to Apple Maps when neither Google Maps nor Waze is installed', async () => {
    installed();
    const sheet = chooseSheetButton(0);

    await openNavigation(stop);

    expect(sheet).not.toHaveBeenCalled();
    expect(Linking.openURL).toHaveBeenCalledWith('https://maps.apple.com/?daddr=48.19,11.59&dirflg=d');
  });

  it('offers exactly the installed apps in an action sheet', async () => {
    installed('comgooglemaps', 'waze');
    const sheet = chooseSheetButton(2);

    await openNavigation(stop);

    expect(sheet.mock.calls[0][0].options).toEqual(['Apple Maps', 'Google Maps', 'Waze', 'Cancel']);
    expect(Linking.openURL).toHaveBeenCalledWith('waze://?ll=48.19,11.59&navigate=yes');
  });

  it('offers Google Maps only when only it is installed, and opens it', async () => {
    installed('comgooglemaps');
    const sheet = chooseSheetButton(1);

    await openNavigation(stop);

    expect(sheet.mock.calls[0][0].options).toEqual(['Apple Maps', 'Google Maps', 'Cancel']);
    expect(Linking.openURL).toHaveBeenCalledWith('comgooglemaps://?daddr=48.19,11.59&directionsmode=driving');
  });

  it('opens nothing when the sheet is cancelled', async () => {
    installed('comgooglemaps', 'waze');
    chooseSheetButton(3);

    await openNavigation(stop);

    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('uses the address when the stop has no coordinates', async () => {
    installed('comgooglemaps', 'waze');
    const sheet = chooseSheetButton(0);

    await openNavigation(withoutCoords);
    chooseSheetButton(1);
    await openNavigation(withoutCoords);
    chooseSheetButton(2);
    await openNavigation(withoutCoords);

    expect(sheet).toHaveBeenCalled();
    const address = encodeURIComponent('Lilienthalallee 40, München, Nemačka');
    expect(Linking.openURL).toHaveBeenNthCalledWith(1, `https://maps.apple.com/?daddr=${address}&dirflg=d`);
    expect(Linking.openURL).toHaveBeenNthCalledWith(2, `comgooglemaps://?daddr=${address}&directionsmode=driving`);
    expect(Linking.openURL).toHaveBeenNthCalledWith(3, `waze://?q=${address}&navigate=yes`);
  });
});

describe('openNavigation on Android', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  it('fires a geo: intent so the system offers its chooser', async () => {
    await openNavigation(stop);

    expect(Linking.openURL).toHaveBeenCalledWith(`geo:48.19,11.59?q=48.19,11.59(${encodeURIComponent('Bayerische Motoren Teile GmbH')})`);
  });

  it('searches the address when the stop has no coordinates', async () => {
    await openNavigation(withoutCoords);

    expect(Linking.openURL).toHaveBeenCalledWith(`geo:0,0?q=${encodeURIComponent('Lilienthalallee 40, München, Nemačka')}`);
  });
});

describe('links', () => {
  it('callNumber opens tel: with the spaces taken out', async () => {
    await callNumber('+381 11 123 4567');

    expect(Linking.openURL).toHaveBeenCalledWith('tel:+381111234567');
  });

  it('openLink opens the url', async () => {
    await openLink('https://example.com/cmr.pdf');

    expect(Linking.openURL).toHaveBeenCalledWith('https://example.com/cmr.pdf');
  });
});

let events: LogEvent[] = [];
let removeSink: () => void;
beforeEach(() => {
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});
afterEach(() => removeSink());

describe('openNavigation failures', () => {
  it('openNavigation failure carries no coordinates', async () => {
    jest.mocked(Linking.canOpenURL).mockResolvedValue(false);
    jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('cannot open https://maps.apple.com/?daddr=48.19,11.59'));

    const error = await openNavigation(stop).catch((e: unknown) => e);

    expect((error as Error).name).toBe('LinkOpenError');
    expect((error as Error).message).toBe('Could not open a https link');
    expect(events).toMatchObject([{ severity: 'error', area: 'device.link', attributes: { scheme: 'https' } }]);
    expect(JSON.stringify(events)).not.toContain('48.19');
    expect(JSON.stringify(error)).not.toContain('48.19');
  });

  it('logs the geo scheme on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('x'));

    await expect(openNavigation(stop)).rejects.toThrow('Could not open a geo link');
    expect(events[0].attributes).toEqual({ scheme: 'geo' });
  });
});
